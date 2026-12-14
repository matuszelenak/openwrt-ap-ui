<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import {
    loadAp, loadClients, disconnectClient, setAlias, blockOnSsid, ssidOfIfname, fmtRate, fmtDuration, fmtBytes, signalBars, BAND_CLASS,
    loadAliases, loadLearned, BAND_LABEL,
    type ApSnapshot, type ApClient, type Alias, type Learned, type KnownDevice
  } from '../lib/ap';
  import { loadSeen, forgetDevice, ago, type SeenDevice } from '../lib/apmon';
  import { loadOui, vendorOf } from '../lib/oui';
  import ClientDetail from '../components/ClientDetail.svelte';
  import { focusMac } from '../lib/stores';
  import { toast } from '../lib/toast';
  import { startRollbackConfirm } from '../lib/confirm';

  let snap: ApSnapshot | null = null;
  let clients: ApClient[] = [];
  let error = '';
  let filter = '';
  let busy = '';
  let timer: ReturnType<typeof setInterval> | undefined;

  // Everything known about devices that are not connected right now.
  let tab: 'online' | 'all' = 'online';
  let aliases = new Map<string, Alias>();
  let learned: Record<string, Learned> = {};
  let seen: Record<string, SeenDevice> = {};
  let apNow = Math.floor(Date.now() / 1000);
  let hasSeen = true;
  let oui = false;
  let selected = '';                   // MAC (upper case) shown in the side panel
  let tick = 0;

  async function refreshKnown() {
    const [a, l, s] = await Promise.all([loadAliases().catch(() => aliases), loadLearned(), loadSeen()]);
    aliases = a; learned = l; hasSeen = !!s;
    if (s) { seen = s.devices; apNow = s.now; }
  }
  async function refresh() {
    try {
      if (!snap) snap = await loadAp();
      clients = await loadClients(snap);
      error = '';
    } catch {
      error = 'Could not read the client list.';
    }
    if (tick++ % 4 === 0) await refreshKnown().catch(() => {});
  }
  onMount(() => {
    refresh(); timer = setInterval(refresh, 5000); loadOui().then(() => (oui = true));
    if ($focusMac) { selected = $focusMac; tab = 'all'; focusMac.set(''); }
  });

  $: devices = ((): KnownDevice[] => {
    void oui;
    const macs = new Set<string>([...clients.map((c) => c.mac.toLowerCase()), ...aliases.keys(), ...Object.keys(seen)]);
    return [...macs].map((m): KnownDevice => {
      const MAC = m.toUpperCase();
      const online = clients.find((c) => c.mac === MAC) ?? null;
      const a = aliases.get(m), l = learned[m] ?? {}, s = seen[m] ?? {};
      return {
        mac: MAC, alias: a?.name ?? '', aliasId: a?.id ?? null, hostname: l.hostname ?? '', name: a?.name || l.hostname || '',
        dhcpVendor: l.vendor ?? '', vendor: vendorOf(MAC), ip: online?.ip || l.ip || '',
        random: (parseInt(MAC.slice(0, 2), 16) & 0x02) === 0x02, online,
        first: s.first, last: online ? apNow : s.last, ssid: online?.ssid ?? s.ssid, band: online?.band ?? s.band
      };
    });
  })();
  $: byMac = new Map(devices.map((d) => [d.mac, d]));
  $: sel = selected ? byMac.get(selected) ?? null : null;
  $: allShown = devices
    .filter((d) => !q || [d.mac, d.ip, d.name, d.hostname, d.vendor, d.ssid ?? ''].some((x) => x.toLowerCase().includes(q)))
    .sort((a, b) => (a.online ? 0 : 1) - (b.online ? 0 : 1) || (a.online
      ? (a.name ? 0 : 1) - (b.name ? 0 : 1) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.mac.localeCompare(b.mac)
      : (b.last ?? 0) - (a.last ?? 0) || a.mac.localeCompare(b.mac)));

  async function renameDevice(d: KnownDevice, name: string) {
    try {
      await setAlias(d.mac, name, d.aliasId);
      toast(name ? `Named ${d.mac} “${name}”` : `Removed the name for ${d.mac}`);
      await Promise.all([refresh(), refreshKnown()]);
    } catch (e) { toast(`Could not save the name: ${(e as Error).message}`); }
  }
  async function forget(d: KnownDevice) {
    if (!confirm(`Forget ${d.name || d.mac}? This removes its name and history. It shows up again if it reconnects.`)) return;
    busy = d.mac;
    try {
      if (d.aliasId) await setAlias(d.mac, '', d.aliasId);
      await forgetDevice(d.mac).catch(() => {});
      if (selected === d.mac) selected = '';
      await refreshKnown();
    } catch (e) { toast(`Could not forget the device: ${(e as Error).message}`); }
    finally { busy = ''; }
  }
  onDestroy(() => clearInterval(timer));

  // Inline rename
  let editing = '';
  let draft = '';
  function startRename(c: ApClient) { editing = c.ifname + c.mac; draft = c.alias || c.hostname; }
  async function saveRename(c: ApClient) {
    // Enter saves and removes the input, which can also fire blur: save once.
    if (editing !== c.ifname + c.mac) return;
    const name = draft.trim();
    editing = '';
    if (name === c.alias) return;
    if (!c.alias && name === c.hostname) return;   // left the suggested hostname as is
    try {
      await setAlias(c.mac, name, c.aliasId);
      toast(name ? `Named ${c.mac} “${name}”` : `Removed the name for ${c.mac}`);
      await refresh();
    } catch (e) {
      toast(`Could not save the name: ${(e as Error).message}`);
    }
  }
  function renameKey(e: KeyboardEvent, c: ApClient) {
    if (e.key === 'Enter') saveRename(c);
    else if (e.key === 'Escape') editing = '';
  }
  function focusEl(el: HTMLInputElement) { el.focus(); el.select(); }

  async function block(c: ApClient) {
    if (!snap) return;
    const g = ssidOfIfname(snap, c.ifname);
    if (!g) { toast('Could not find the SSID for this device.'); return; }
    const who = c.name || c.mac;
    const how = g.macfilter === 'allow' ? `take ${who} off the allow list of “${g.ssid}”` : `add ${who} to the block list of “${g.ssid}”`;
    if (!confirm(`Block ${who}? This will ${how} (both bands) and disconnect it. Unblock it on the SSIDs page.`)) return;
    busy = c.mac;
    try {
      await blockOnSsid(g, c.mac);
      await disconnectClient(c.ifname, c.mac).catch(() => {});
      snap = null;
      startRollbackConfirm(`Blocking ${who}`, { onKeep: refresh, onRevert: () => { snap = null; refresh(); } });
      await refresh();
    } catch (e) {
      toast(`Could not block: ${(e as Error).message}`);
    } finally { busy = ''; }
  }

  async function kick(c: ApClient) {
    if (!confirm(`Disconnect ${c.name || c.mac} from “${c.ssid}”? It may reconnect right away.`)) return;
    busy = c.mac;
    try { await disconnectClient(c.ifname, c.mac); toast(`Disconnected ${c.mac}`); await refresh(); }
    catch (e) { toast(`Could not disconnect: ${(e as Error).message}`); }
    finally { busy = ''; }
  }

  // Stable order so rows don't jump on every refresh: named devices A–Z,
  // then unnamed ones by MAC.
  const byName = (a: ApClient, b: ApClient) =>
    (a.name ? 0 : 1) - (b.name ? 0 : 1) ||
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) ||
    a.mac.localeCompare(b.mac);

  $: q = filter.trim().toLowerCase();
  $: shown = q ? clients.filter((c) => [c.mac, c.ip, c.ssid, c.network, c.alias, c.hostname, c.vendor].some((x) => x.toLowerCase().includes(q))) : clients;
  $: groups = (snap?.ssids ?? [])
    .map((s) => ({ s, rows: shown.filter((c) => c.ssid === s.ssid && c.network === s.network).sort(byName) }))
    .filter((g) => g.rows.length || !q);
  const vlanOf = (id: string) => snap?.networks.find((n) => n.id === id)?.vlan;
</script>

<div class="page-head">
  <div><div class="breadcrumb">Access point</div><h1>Clients</h1><p>{tab === 'online' ? 'Devices connected right now, per SSID. Refreshes every 5 seconds.' : 'Every device this AP has seen or that you have named.'}</p></div>
  <input class="tsearch" type="search" placeholder="Filter by name, MAC, IP, SSID…" bind:value={filter} />
</div>
<div class="seg" role="tablist">
  <button class:active={tab === 'online'} on:click={() => (tab = 'online')}>Connected <span class="cnt">{clients.length}</span></button>
  <button class:active={tab === 'all'} on:click={() => (tab = 'all')}>All devices <span class="cnt">{devices.length}</span></button>
</div>

{#if error && !clients.length}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={refresh}>Retry</button></div></div>
{:else if !snap}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading clients…</div></div>
{:else if tab === 'all'}
  <div class="panel">
    <div class="tw">
      <table class="clients ct at">
        <thead><tr><th class="c-dev">Device</th><th class="a-st">Status</th><th class="a-net">Last network</th><th class="a-ip">IP address</th><th class="a-first">First seen</th><th class="a-act"></th></tr></thead>
        <tbody>
          {#each allShown as d (d.mac)}
            <tr class="rowlink" class:sel={selected === d.mac} class:offline={!d.online} on:click={() => (selected = d.mac)}>
              <td class="c-dev">
                <span class="nm" class:mono={!d.name}>{d.name || d.mac}</span>
                {#if d.random}<span class="tag" title="Randomized (private) MAC: the device uses a different one per network">private</span>{/if}
                <div class="sub2 mono">{#if d.name}<span>{d.mac}</span>{/if}{#if d.vendor}<span class="vend">{d.vendor}</span>{/if}</div>
              </td>
              <td class="a-st">{#if d.online}<span class="statechip st-ok" style="margin-left:0">Online</span>{:else}<span class="hint">{d.last ? ago(apNow, d.last) : 'not seen yet'}</span>{/if}</td>
              <td class="a-net">{#if d.ssid}{d.ssid}{#if d.band} <span class="bandchip {BAND_CLASS[d.band]}">{d.band === '24' ? '2.4' : d.band} GHz</span>{/if}{:else}<span class="hint">—</span>{/if}</td>
              <td class="a-ip mono">{d.ip || '—'}</td>
              <td class="a-first hint">{d.first ? new Date(d.first * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
              <td class="a-act">{#if !d.online}<button class="btn sm ghost blk" disabled={busy === d.mac} on:click|stopPropagation={() => forget(d)}>Forget</button>{/if}</td>
            </tr>
          {/each}
          {#if !allShown.length}<tr><td colspan="6" class="hint" style="padding:24px 16px">{q ? 'Nothing matches the filter.' : 'No devices yet.'}</td></tr>{/if}
        </tbody>
      </table>
    </div>
  </div>
  {#if !hasSeen}<p class="hint">Last-seen times need the <span class="mono">apmon</span> service on the AP (installed by <span class="mono">scripts/deploy-ap.sh</span>). Without it this lists connected and named devices only.</p>{/if}
{:else}
  {#each groups as { s, rows } (s.key)}
    <div class="panel" class:empty={!rows.length}>
      <div class="panel-h">
        <h2>{s.ssid}</h2>
        <span class="sub">{s.network}{vlanOf(s.network) != null ? ` · VLAN ${vlanOf(s.network)}` : ''} · {rows.length} {rows.length === 1 ? 'client' : 'clients'}</span>
      </div>
      {#if rows.length}
        <div class="tw">
          <table class="clients ct">
            <thead>
              <tr>
                <th class="c-dev">Device</th>
                <th class="c-band">Band</th>
                <th class="c-sig">Signal</th>
                <th class="c-rate" title="Current PHY rates. ↓ = AP to device (its download), ↑ = device to AP. Not throughput.">Link rate</th>
                <th class="c-phy" title="Channel width, modulation (MCS) and spatial streams of the last frame sent to the device.">PHY</th>
                <th class="c-conn">Connected</th>
                <th class="c-traf" title="Data since it connected. ↓ = sent to the device, ↑ = received from it.">Traffic</th>
                <th class="c-act"></th>
              </tr>
            </thead>
            <tbody>
              {#each rows as c (c.ifname + c.mac)}
                <tr class="rowlink" class:sel={selected === c.mac} on:click={() => (selected = c.mac)}>
                  <td class="c-dev">
                    {#if editing === c.ifname + c.mac}
                      <input class="rename" type="text" bind:value={draft} maxlength="64" placeholder={c.hostname || 'Name this device'}
                        use:focusEl on:click|stopPropagation on:keydown={(e) => renameKey(e, c)} on:blur={() => saveRename(c)} />
                      <div class="sub2">Enter saves · Esc cancels · empty removes</div>
                    {:else}
                      <button class="namebtn" title={c.alias && c.hostname && c.hostname !== c.alias ? `Rename (announces itself as “${c.hostname}”)` : 'Rename'} on:click|stopPropagation={() => startRename(c)}>
                        <span class="nm" class:mono={!c.name}>{c.name || c.mac}</span><span class="pencil" aria-hidden="true">✎</span>
                      </button>
                      {#if c.randomMac}<span class="tag" title="Randomized (private) MAC: the device uses a different one per network">private</span>{/if}
                      <div class="sub2 mono" title={c.vendor ? `DHCP vendor class: ${c.vendor}` : ''}>
                        {#if c.ip}<span>{c.ip}</span>{/if}
                        {#if c.name}<span>{c.mac}</span>{/if}
                        {#if oui && vendorOf(c.mac)}<span class="vend">{vendorOf(c.mac)}</span>{/if}
                      </div>
                    {/if}
                  </td>
                  <td class="c-band"><span class="bandchip {BAND_CLASS[c.band]}" title={c.ifname}>{c.band === '24' ? '2.4' : c.band} GHz</span></td>
                  <td class="c-sig mono"><span class="bars b{signalBars(c.signal)}"><i></i><i></i><i></i><i></i></span>{c.signal ? `${c.signal} dBm` : '—'}</td>
                  <td class="c-rate mono"><div>↓ {fmtRate(c.txKbps)}</div><div class="sub2">↑ {fmtRate(c.rxKbps)}</div></td>
                  <td class="c-phy"><div>{c.txMhz ? `${c.txMhz} MHz` : '—'}</div><div class="sub2">{c.txDesc}</div></td>
                  <td class="c-conn mono">{fmtDuration(c.connectedSec)}</td>
                  <td class="c-traf mono"><div>↓ {fmtBytes(c.txBytes)}</div><div class="sub2">↑ {fmtBytes(c.rxBytes)}</div></td>
                  <td class="c-act">
                    <button class="btn sm" on:click|stopPropagation={() => kick(c)} disabled={busy === c.mac} title="Disconnect; it may reconnect right away">Disconnect</button>
                    <button class="btn sm ghost blk" on:click|stopPropagation={() => block(c)} disabled={busy === c.mac} title="Keep this device off this SSID">Block</button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/each}
  <p class="hint" style="max-width:780px">Click a device for its details and history. Names: the one you set (click the name to rename it), else the hostname the device announced when it last asked for an IP address.
    Hostnames and IPs on the bridged VLANs are learned by watching DHCP on the uplink, so a newly connected device shows them after its next lease renewal.
    Phones without a hostname (most iPhones and recent Pixels) need a name from you. Private MACs are per network, so the same phone can need naming once per SSID.</p>
{/if}

{#if sel}
  <ClientDetail dev={sel} busy={busy === sel.mac}
    on:close={() => (selected = '')}
    on:rename={(e) => sel && renameDevice(sel, e.detail)}
    on:kick={() => sel?.online && kick(sel.online)}
    on:block={() => sel?.online && block(sel.online)}
    on:forget={() => sel && forget(sel)} />
{/if}

<style>
  .page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
  .tsearch { min-width: 240px; }
  .panel { margin-bottom: 18px; }
  .panel.empty .panel-h { border-bottom: 0; }
  .panel.empty h2 { color: var(--muted); }

  /* One fixed column grid for every SSID's table, so columns line up from
     panel to panel; lower-priority columns drop out as the panel narrows. */
  .tw { container-type: inline-size; }
  .ct { width: 100%; table-layout: fixed; border-collapse: collapse; }
  .ct th, .ct td { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
  .ct td { padding-top: 10px; padding-bottom: 10px; font-variant-numeric: tabular-nums; }
  .ct th[title] { cursor: help; text-decoration: underline dotted; text-underline-offset: 3px; }
  .c-band { width: 104px; }
  .c-sig  { width: 112px; }
  .c-rate { width: 136px; }
  .c-phy  { width: 150px; }
  .c-conn { width: 100px; }
  .c-traf { width: 112px; }
  .c-act  { width: 176px; text-align: right; text-overflow: clip !important; }
  .blk { margin-left: 4px; color: var(--crit); }
  /* Fixed columns add up to ~890px; the device column needs ~230px for a
     name and MAC, so each column goes before the names get squeezed. */
  @container (max-width: 1130px) { .c-phy { display: none; } }
  @container (max-width: 980px)  { .c-conn { display: none; } }
  @container (max-width: 870px)  { .c-traf { display: none; } }
  @container (max-width: 760px)  { .c-band { display: none; } }
  /* Phone: each client becomes a two-line card — name / band + signal, with
     the button on the right. */
  @container (max-width: 660px) {
    .ct, .ct tbody { display: block; }
    .ct thead { display: none; }
    .ct tr { display: grid; grid-template-columns: auto 1fr auto; grid-template-areas: "dev dev act" "band sig act";
             column-gap: 12px; row-gap: 6px; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--line-soft); }
    .ct tr:last-child { border-bottom: 0; }
    .ct td { display: none; padding: 0; border: 0; }
    .ct td.c-dev { display: block; grid-area: dev; min-width: 0; }
    .ct td.c-band, .ct th.c-band { display: block; grid-area: band; width: auto; }
    .ct td.c-sig { display: block; grid-area: sig; width: auto; }
    .ct td.c-act { display: block; grid-area: act; width: auto; }
  }

  .cnt { margin-left: 4px; font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .seg button.active .cnt { color: inherit; opacity: .75; }
  .rowlink { cursor: pointer; }
  .vend { font-family: var(--font-body); overflow: hidden; text-overflow: ellipsis; }
  .nm { font-weight: 500; }
  tr.offline .nm { font-weight: 400; }
  .a-st { width: 130px; } .a-net { width: 230px; } .a-ip { width: 130px; } .a-first { width: 120px; } .a-act { width: 90px; text-align: right; }
  @container (max-width: 980px) { .a-first { display: none; } }
  @container (max-width: 860px) { .a-ip { display: none; } }
  @container (max-width: 700px) { .a-net { display: none; } }
  @container (max-width: 660px) {
    .at tr { grid-template-areas: "dev dev act" "st st act" !important; }
    .at td.a-st { display: block; grid-area: st; width: auto; }
    .at td.a-act { display: block; grid-area: act; width: auto; }
  }

  .sub2 { font-size: 11.5px; color: var(--muted); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; }
  .sub2.mono { display: flex; gap: 10px; align-items: center; }
  .tag { font-family: inherit; font-size: 11px; font-weight: 500;
         color: var(--warn, #b45309); border: 0; background: var(--warn-soft); border-radius: var(--r-ctl); padding: 0 6px; line-height: 18px; margin-left: 8px; vertical-align: 1px; }

  .namebtn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; max-width: 100%; }
  .namebtn .nm { font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
  .namebtn .pencil { opacity: 0; font-size: 12px; color: var(--muted); flex: none; }
  .namebtn:hover .pencil, .namebtn:focus-visible .pencil { opacity: 1; }
  .namebtn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
  .rename { width: 100%; max-width: 280px; box-sizing: border-box; }

  .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; margin-right: 6px; vertical-align: -1px; }
  .bars i { width: 3px; background: var(--line); border-radius: 1px; }
  .bars i:nth-child(1) { height: 4px; } .bars i:nth-child(2) { height: 6px; } .bars i:nth-child(3) { height: 9px; } .bars i:nth-child(4) { height: 12px; }
  .bars.b1 i:nth-child(-n+1), .bars.b2 i:nth-child(-n+2), .bars.b3 i:nth-child(-n+3), .bars.b4 i:nth-child(-n+4) { background: var(--accent); }
</style>
