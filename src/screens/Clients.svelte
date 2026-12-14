<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import Help from '../components/Help.svelte';
  import {
    loadAp, loadClients, disconnectClient, setAlias, fmtRate, fmtDuration, fmtBytes, signalBars, BAND_CLASS,
    type ApSnapshot, type ApClient
  } from '../lib/ap';
  import { toast } from '../lib/toast';

  let snap: ApSnapshot | null = null;
  let clients: ApClient[] = [];
  let error = '';
  let filter = '';
  let busy = '';
  let timer: ReturnType<typeof setInterval> | undefined;

  async function refresh() {
    try {
      if (!snap) snap = await loadAp();
      clients = await loadClients(snap);
      error = '';
    } catch {
      error = 'Could not read the client list.';
    }
  }
  onMount(() => { refresh(); timer = setInterval(refresh, 5000); });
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

  async function kick(c: ApClient) {
    if (!confirm(`Disconnect ${c.name || c.mac} from “${c.ssid}”? It may reconnect right away.`)) return;
    busy = c.mac;
    try { await disconnectClient(c.ifname, c.mac); toast(`Disconnected ${c.mac}`); await refresh(); }
    catch (e) { toast(`Could not disconnect: ${(e as Error).message}`); }
    finally { busy = ''; }
  }

  $: q = filter.trim().toLowerCase();
  $: shown = q ? clients.filter((c) => [c.mac, c.ip, c.ssid, c.network, c.alias, c.hostname, c.vendor].some((x) => x.toLowerCase().includes(q))) : clients;
  $: groups = (snap?.ssids ?? [])
    .map((s) => ({ s, rows: shown.filter((c) => c.ssid === s.ssid && c.network === s.network).sort((a, b) => b.signal - a.signal) }))
    .filter((g) => g.rows.length || !q);
  const vlanOf = (id: string) => snap?.networks.find((n) => n.id === id)?.vlan;
</script>

<div class="page-head">
  <div><div class="breadcrumb">Access Point</div><h1>Clients</h1><p>Devices associated right now, per SSID. Refreshes every 5 seconds.</p></div>
  <input class="tsearch" type="search" placeholder="Filter by MAC, IP, SSID…" bind:value={filter} />
</div>

{#if error && !clients.length}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={refresh}>Retry</button></div></div>
{:else if !snap}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading clients…</div></div>
{:else}
  {#each groups as { s, rows } (s.key)}
    <div class="panel">
      <div class="panel-h">
        <h2>{s.ssid}</h2>
        <span class="sub">{s.network}{vlanOf(s.network) != null ? ` · VLAN ${vlanOf(s.network)}` : ''} · {rows.length} {rows.length === 1 ? 'client' : 'clients'}</span>
      </div>
      {#if rows.length}
        <div style="overflow-x:auto">
          <table class="clients">
            <thead>
              <tr>
                <th>Device</th>
                <th>Band</th>
                <th>Signal</th>
                <th>To client<Help text="The AP's current transmit rate to this device (PHY rate, not throughput)." /></th>
                <th>From client</th>
                <th>Connected</th>
                <th>Traffic<Help text="Bytes sent to / received from this device since it associated." /></th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {#each rows as c (c.ifname + c.mac)}
                <tr>
                  <td class="dev">
                    {#if editing === c.ifname + c.mac}
                      <input class="rename" type="text" bind:value={draft} maxlength="64" placeholder={c.hostname || 'Name this device'}
                        use:focusEl on:keydown={(e) => renameKey(e, c)} on:blur={() => saveRename(c)} />
                      <div class="hint">Enter to save · Esc to cancel · empty to remove</div>
                    {:else}
                      <button class="namebtn" title="Rename" on:click={() => startRename(c)}>
                        {#if c.name}<b>{c.name}</b>{:else}<b class="mono">{c.mac}</b>{/if}
                        <span class="pencil">✎</span>
                      </button>
                      {#if c.alias && c.hostname && c.hostname !== c.alias}<span class="hint" title="Name the device announced over DHCP">({c.hostname})</span>{/if}
                      {#if c.randomMac}<span class="statechip st-sched" title="Locally administered (randomized/private) MAC">private MAC</span>{/if}
                      <div class="hint mono">{#if c.name}{c.mac}{/if}{#if c.name && c.ip} · {/if}{c.ip}</div>
                      {#if c.vendor}<div class="hint" title="DHCP vendor class">{c.vendor}</div>{/if}
                    {/if}
                  </td>
                  <td><span class="bandchip {BAND_CLASS[c.band]}">{c.band === '24' ? '2.4' : c.band} GHz</span><div class="hint mono">{c.ifname}</div></td>
                  <td class="mono"><span class="bars b{signalBars(c.signal)}"><i></i><i></i><i></i><i></i></span> {c.signal ? `${c.signal} dBm` : '—'}</td>
                  <td class="mono">{fmtRate(c.txKbps)}<div class="hint">{[c.txMhz ? `${c.txMhz} MHz` : '', c.txDesc].filter(Boolean).join(' · ')}</div></td>
                  <td class="mono">{fmtRate(c.rxKbps)}</td>
                  <td class="mono">{fmtDuration(c.connectedSec)}</td>
                  <td class="mono">↓ {fmtBytes(c.txBytes)}<div class="hint">↑ {fmtBytes(c.rxBytes)}</div></td>
                  <td style="text-align:right"><button class="btn sm" on:click={() => kick(c)} disabled={busy === c.mac}>Disconnect</button></td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <div class="panel-b hint">Nobody connected.</div>
      {/if}
    </div>
  {/each}
  <p class="hint" style="max-width:780px">Names: the one you set (click a device to rename it), else the hostname the device announced when it last asked for an IP address.
    Hostnames and IPs on the bridged VLANs are learned by watching DHCP on the uplink, so a newly connected device shows them after its next lease renewal.
    Phones without a hostname (most iPhones and recent Pixels) need a name from you. Private MACs are per network, so the same phone can need naming once per SSID.</p>
{/if}

<style>
  .page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
  .tsearch { min-width: 240px; }
  td .statechip { margin-left: 6px; }
  .namebtn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .namebtn .pencil { opacity: 0; font-size: 12px; color: var(--muted); }
  .namebtn:hover .pencil, .namebtn:focus-visible .pencil { opacity: 1; }
  .namebtn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
  .rename { min-width: 200px; }
  .dev { min-width: 190px; }
  .panel { margin-bottom: 18px; }
  .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; margin-right: 4px; vertical-align: -1px; }
  .bars i { width: 3px; background: var(--line); border-radius: 1px; }
  .bars i:nth-child(1) { height: 4px; } .bars i:nth-child(2) { height: 6px; } .bars i:nth-child(3) { height: 9px; } .bars i:nth-child(4) { height: 12px; }
  .bars.b1 i:nth-child(-n+1), .bars.b2 i:nth-child(-n+2), .bars.b3 i:nth-child(-n+3), .bars.b4 i:nth-child(-n+4) { background: var(--accent); }
</style>
