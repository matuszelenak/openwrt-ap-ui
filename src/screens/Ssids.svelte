<script lang="ts">
  import { onMount } from 'svelte';
  import Help from '../components/Help.svelte';
  import WifiQr from '../components/WifiQr.svelte';
  import {
    loadAp, saveSsid, deleteSsid, ssidProblem, encOptions, PMF_OPTIONS, BAND_CLASS, loadAliases, extraKeysAllowed, MAC_RE,
    type ApSnapshot, type Ssid, type Alias
  } from '../lib/ap';
  import { pwStrength } from '../lib/wireless';
  import { toast } from '../lib/toast';
  import { startRollbackConfirm } from '../lib/confirm';

  let snap: ApSnapshot | null = null;
  let loading = true;
  let error = '';
  let busy = false;

  // editor state
  let edit: Ssid | null = null;
  let orig: Ssid | null = null;   // null while adding a new SSID
  let showKey = false;
  let qr: Ssid | null = null;       // SSID whose join code is shown

  let aliases = new Map<string, Alias>();
  let newMac = '';

  async function load() {
    loading = true;
    loadAliases().then((a) => (aliases = a)).catch(() => {});
    try { snap = await loadAp(); error = ''; }
    catch { error = 'Could not read the wireless configuration.'; }
    finally { loading = false; }
  }
  onMount(load);

  const clone = (s: Ssid): Ssid => ({
    ...s, radios: [...s.radios], members: s.members.map((m) => ({ ...m })), maclist: [...s.maclist],
    extraKeys: s.extraKeys.map((k) => ({ ...k, macs: [...k.macs] }))
  });

  // ---- access control list
  const normMac = (v: string) => v.trim().toLowerCase().replace(/-/g, ':');
  const macLabel = (m: string) => aliases.get(m)?.name ?? '';
  function addMac() {
    if (!edit) return;
    const m = normMac(newMac);
    if (!MAC_RE.test(m)) { toast('Enter a MAC address like aa:bb:cc:dd:ee:ff'); return; }
    if (!edit.maclist.includes(m)) edit.maclist = [...edit.maclist, m];
    newMac = '';
  }
  function dropMac(m: string) { if (edit) edit.maclist = edit.maclist.filter((x) => x !== m); }

  // ---- extra passwords
  function addExtraKey() {
    if (!edit) return;
    edit.extraKeys = [...edit.extraKeys, { key: genKey(), network: '', macs: [] }];
  }
  function dropExtraKey(i: number) { if (edit) edit.extraKeys = edit.extraKeys.filter((_, j) => j !== i); }
  function setKeyMacs(i: number, v: string) {
    if (!edit) return;
    edit.extraKeys[i].macs = v.split(/[\s,]+/).map(normMac).filter(Boolean);
  }

  function startEdit(s: Ssid) { orig = s; edit = clone(s); showKey = false; }
  function startAdd() {
    if (!snap) return;
    const net = snap.networks.find((n) => n.proto === 'none') ?? snap.networks[0];
    orig = null;
    edit = {
      key: '', ssid: '', network: net?.id ?? '', encryption: 'sae', psk: genKey(), pmf: '',
      hidden: false, isolate: false, enabled: true,
      radios: snap.radios.filter((r) => !r.disabled).map((r) => r.id), members: [], mixed: false,
      macfilter: '', maclist: [], mcastToUnicast: false, proxyArp: false, extraKeys: []
    };
    showKey = true;
  }
  function cancel() { edit = null; orig = null; }

  function genKey(): string {
    const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => a[n % a.length]).join('');
  }
  function toggleRadio(id: string, on: boolean) {
    if (!edit) return;
    edit.radios = on ? [...new Set([...edit.radios, id])] : edit.radios.filter((r) => r !== id);
  }

  $: dirty = !!edit && (!orig || JSON.stringify({ ...edit, members: [] }) !== JSON.stringify({ ...orig, members: [] }));
  $: strength = edit ? pwStrength(edit.psk) : { label: '', color: '' };
  $: wpa3 = !!edit && (edit.encryption === 'sae' || edit.encryption.startsWith('sae+'));

  async function save() {
    if (!snap || !edit) return;
    const bad = ssidProblem(edit, snap.ssids, orig?.key ?? null);
    if (bad) { toast(bad); return; }
    busy = true;
    try {
      await saveSsid(orig, edit, snap);
      const label = `SSID “${edit.ssid}”`;
      edit = null; orig = null;
      startRollbackConfirm(label, { onKeep: load, onRevert: load });
    } catch (e) {
      toast(`Could not apply: ${(e as Error).message}`);
      await load();
    } finally { busy = false; }
  }

  async function remove() {
    if (!orig) return;
    if (!confirm(`Delete “${orig.ssid}” from all bands? Devices on it are disconnected.`)) return;
    busy = true;
    try {
      const label = `Deleting “${orig.ssid}”`;
      await deleteSsid(orig, snap!);
      edit = null; orig = null;
      startRollbackConfirm(label, { onKeep: load, onRevert: load });
    } catch (e) {
      toast(`Could not delete: ${(e as Error).message}`);
      await load();
    } finally { busy = false; }
  }

  const netOf = (id: string) => snap?.networks.find((n) => n.id === id);
  const encLabel = (e: string) => encOptions(e).find((o) => o.v === e)?.label ?? e;
</script>

<div class="page-head">
  <div><div class="breadcrumb">Wi-Fi</div><h1>SSIDs</h1><p>Every Wi-Fi network this AP broadcasts, and the network (VLAN) each one bridges into.</p></div>
  {#if snap && !edit}<button class="btn primary" on:click={startAdd}>+ Add SSID</button>{/if}
</div>

{#if loading && !snap}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading wireless configuration…</div></div>
{:else if error || !snap}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={load}>Retry</button></div></div>
{:else if edit}
  <div class="panel" style="max-width:780px">
    <div class="panel-h"><h2>{orig ? `Edit “${orig.ssid}”` : 'New SSID'}</h2>
      {#if orig}<span class="sub mono">{orig.members.map((m) => m.section).join(', ')}</span>{/if}
    </div>
    <div class="panel-b">
      {#if orig?.mixed}
        <div class="caution">The bands of this SSID currently differ in some settings. Saving applies the values below to all of them.</div>
      {/if}

      <div class="form-row">
        <div class="lbl">Network name (SSID)<Help text="The name devices see when they scan. 1–32 bytes." /></div>
        <div class="ctl"><input type="text" bind:value={edit.ssid} maxlength="32" /></div>
      </div>

      <div class="form-row">
        <div class="lbl">Network / VLAN<Help text="The network interface this SSID is bridged into. On a VLAN-trunked AP each VLAN has its own interface (usually with no IP on the AP)." /></div>
        <div class="ctl">
          <select bind:value={edit.network}>
            {#each snap.networks as n}<option value={n.id}>{n.label}</option>{/each}
          </select>
        </div>
      </div>

      <div class="form-row">
        <div class="lbl">Bands<Help text="Broadcast this SSID on these radios. Each band is a separate wifi-iface section sharing these settings." /></div>
        <div class="ctl">
          {#each snap.radios as r}
            <label class="chk"><input type="checkbox" checked={edit.radios.includes(r.id)} on:change={(e) => toggleRadio(r.id, e.currentTarget.checked)} />
              <span class="bandchip {BAND_CLASS[r.band]}">{r.bandLabel}</span>{#if r.disabled}<span class="hint">(radio off)</span>{/if}</label>
          {/each}
        </div>
      </div>

      <div class="form-row">
        <div class="lbl">Security</div>
        <div class="ctl"><select bind:value={edit.encryption}>{#each encOptions(edit.encryption) as o}<option value={o.v}>{o.label}</option>{/each}</select></div>
      </div>

      {#if edit.encryption !== 'none'}
        <div class="form-row">
          <div class="lbl">Password</div>
          <div class="ctl">
            {#if showKey}<input type="text" bind:value={edit.psk} spellcheck="false" />
            {:else}<input type="password" bind:value={edit.psk} />{/if}
            <button class="btn" type="button" on:click={() => (showKey = !showKey)}>{showKey ? 'Hide' : 'Show'}</button>
            <button class="btn" type="button" on:click={() => { if (edit) { edit.psk = genKey(); showKey = true; } }}>Generate</button>
            <span class="strength" style="color:{strength.color}">{strength.label}</span>
          </div>
        </div>
      {/if}

      <div class="form-row">
        <div class="lbl">Protected management frames<Help text="802.11w (PMF). WPA3 requires it; WPA2/WPA3 mixed needs at least Optional. Some old WPA2 devices fail to connect when it is Required." /></div>
        <div class="ctl">
          <select bind:value={edit.pmf}>
            {#each PMF_OPTIONS as o}<option value={o.v} disabled={wpa3 && (o.v === '0' || o.v === '1')}>{o.label}</option>{/each}
          </select>
        </div>
      </div>

      <div class="form-row">
        <div class="lbl">Enabled<small>Broadcast this SSID</small></div>
        <div class="ctl"><label class="toggle"><input type="checkbox" bind:checked={edit.enabled} /><span class="track"></span><span class="knob"></span></label></div>
      </div>
      <div class="form-row">
        <div class="lbl">Hide SSID<Help text="Not broadcast in beacons; devices must enter the name. Privacy theatre more than security." /></div>
        <div class="ctl"><label class="toggle"><input type="checkbox" bind:checked={edit.hidden} /><span class="track"></span><span class="knob"></span></label></div>
      </div>
      <div class="form-row" style="border:0">
        <div class="lbl">Client isolation<Help text="Devices on this SSID cannot reach each other through the AP (they can still reach the rest of the VLAN via the uplink)." /></div>
        <div class="ctl"><label class="toggle"><input type="checkbox" bind:checked={edit.isolate} /><span class="track"></span><span class="knob"></span></label></div>
      </div>

      <h3 class="sect">Multicast</h3>
      <div class="form-row">
        <div class="lbl">Multicast to unicast<Help text="Sends multicast/broadcast frames (mDNS, SSDP, ARP…) to each device individually at its own speed instead of once at the slowest basic rate. Usually better airtime and more reliable casting/discovery with a handful of devices; worse with very many." /></div>
        <div class="ctl"><label class="toggle"><input type="checkbox" bind:checked={edit.mcastToUnicast} /><span class="track"></span><span class="knob"></span></label></div>
      </div>
      <div class="form-row">
        <div class="lbl">Proxy ARP<Help text="The AP answers ARP (and IPv6 neighbour) requests for its connected devices itself, so those broadcasts never go out over the air. Saves airtime and lets phones sleep longer." /></div>
        <div class="ctl"><label class="toggle"><input type="checkbox" bind:checked={edit.proxyArp} /><span class="track"></span><span class="knob"></span></label></div>
      </div>

      <h3 class="sect">Access control</h3>
      <div class="form-row">
        <div class="lbl">MAC filter<Help text="Allow only listed devices, or keep listed devices out. Phones with a private (randomized) MAC use a different address per network, so list the address they use on this SSID (shown on the Clients page)." /></div>
        <div class="ctl">
          <select bind:value={edit.macfilter}>
            <option value="">Off</option>
            <option value="deny">Block listed devices</option>
            <option value="allow">Allow only listed devices</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="lbl">Devices<small>{edit.macfilter === 'allow' ? 'Allowed' : edit.macfilter === 'deny' ? 'Blocked' : 'Kept for later; not used while the filter is off'}</small></div>
        <div class="ctl col">
          {#each edit.maclist as m (m)}
            <div class="macrow"><span class="mono">{m}</span>{#if macLabel(m)}<span class="hint">{macLabel(m)}</span>{/if}
              <button class="btn sm ghost" type="button" on:click={() => dropMac(m)} aria-label="Remove {m}">Remove</button></div>
          {/each}
          <div class="macadd">
            <input type="text" bind:value={newMac} placeholder="aa:bb:cc:dd:ee:ff" spellcheck="false"
              on:keydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addMac(); } }} />
            <button class="btn sm" type="button" on:click={addMac}>Add</button>
          </div>
        </div>
      </div>

      <h3 class="sect">Extra passwords</h3>
      {#if !extraKeysAllowed(edit.encryption)}
        <p class="hint sectnote">One SSID can have several passwords, each putting devices on a different network (VLAN). This needs
          <b>WPA2-Personal</b>: WPA3 cannot tell which of several passwords a device is using, and in WPA2/WPA3 mode the extra
          passwords could stop WPA3 devices from joining with the main one.
          {#if edit.extraKeys.length}<span class="warn">This SSID has {edit.extraKeys.length} extra password(s); switch security to WPA2-Personal or remove them to save.</span>{/if}</p>
      {/if}
      {#if extraKeysAllowed(edit.encryption) || edit.extraKeys.length}
        {#each edit.extraKeys as k, i}
          <div class="xkey">
            <input type="text" bind:value={k.key} spellcheck="false" aria-label="Password {i + 1}" />
            <select bind:value={k.network} aria-label="Network for password {i + 1}">
              <option value="">{edit.network} (same as main)</option>
              {#each snap.networks.filter((n) => n.id !== edit?.network) as n}<option value={n.id}>{n.label}</option>{/each}
            </select>
            <input type="text" value={k.macs.join(', ')} on:change={(e) => setKeyMacs(i, e.currentTarget.value)}
              placeholder="any device, or MACs" spellcheck="false" aria-label="Devices for password {i + 1}" />
            <button class="btn sm ghost" type="button" on:click={() => dropExtraKey(i)}>Remove</button>
          </div>
        {/each}
        {#if extraKeysAllowed(edit.encryption)}
          <div class="xadd"><button class="btn sm" type="button" on:click={addExtraKey}>+ Add password</button>
            <span class="hint">The main password above keeps its network; each extra one can lead somewhere else.</span></div>
        {/if}
      {/if}

      <div class="form-actions">
        {#if orig}<button class="btn ghost danger" type="button" on:click={remove} disabled={busy}>Delete SSID</button>{/if}
        <div style="flex:1"></div>
        <button class="btn" type="button" on:click={cancel} disabled={busy}>Cancel</button>
        <button class="btn primary" type="button" on:click={save} disabled={!dirty || busy}>{busy ? 'Applying…' : orig ? 'Apply' : 'Create'}</button>
      </div>
    </div>
  </div>
{:else}
  <div class="cardgrid">
    {#each snap.ssids as s (s.key)}
      {@const n = netOf(s.network)}
      <div class="gcard" class:off={!s.enabled}>
        <div class="gc-top">
          <b>{s.ssid}</b>
          <span class="gc-act">
            {#if s.enabled}<button class="btn sm ghost" title="Show a QR code phones can scan to join" on:click={() => (qr = s)}>QR</button>{/if}
            <button class="btn sm" on:click={() => startEdit(s)}>Edit</button>
          </span>
        </div>
        <div class="gc-meta">
          {#each s.members as m}<span class="bandchip {BAND_CLASS[m.band]}" class:dim={m.disabled}>{m.band === '24' ? '2.4 GHz' : `${m.band} GHz`}</span>{/each}
          {#if !s.enabled}<span class="statechip st-paused">disabled</span>{/if}
          {#if s.hidden}<span class="statechip st-sched">hidden</span>{/if}
          {#if s.isolate}<span class="statechip st-sched">isolated</span>{/if}
          {#if s.mixed}<span class="statechip st-sched">bands differ</span>{/if}
          {#if s.macfilter === 'deny'}<span class="statechip st-paused" title="Blocked devices">{s.maclist.length} blocked</span>{/if}
          {#if s.macfilter === 'allow'}<span class="statechip st-sched" title="Only listed devices may join">allow list · {s.maclist.length}</span>{/if}
          {#if s.extraKeys.length}<span class="statechip st-ok" title="Extra passwords">+{s.extraKeys.length} password{s.extraKeys.length === 1 ? '' : 's'}</span>{/if}
        </div>
        <div class="kv"><span class="l">Network</span><span class="r">{s.network}{n?.vlan != null ? ` · VLAN ${n.vlan}` : ''}</span></div>
        <div class="kv"><span class="l">Security</span><span class="r">{encLabel(s.encryption)}{s.pmf ? ` · PMF ${PMF_OPTIONS.find((o) => o.v === s.pmf)?.label.toLowerCase()}` : ''}</span></div>
      </div>
    {/each}
    {#if !snap.ssids.length}<p class="hint">No SSIDs yet — add one.</p>{/if}
  </div>

  {#if snap.others.length}
    <div class="panel" style="margin-top:18px">
      <div class="panel-h"><h2>Other wireless interfaces</h2><span class="sub">not access points — shown for reference</span></div>
      <div class="panel-b">
        {#each snap.others as o}<div class="kv"><span class="l">{o.section} ({o.mode} on {o.device})</span><span class="r">{o.ssid || '—'} → {o.network || '—'}</span></div>{/each}
      </div>
    </div>
  {/if}

  <details class="adv" style="max-width:780px;margin-top:18px"><summary>How SSIDs map to the config</summary><div class="advb hint">
    OpenWrt stores one <span class="mono">wifi-iface</span> section per SSID per radio. This page groups sections with the same name and network into one SSID.
    Adding a band creates a section; removing one deletes it. Every change is applied with a rollback timer, so if it cuts you off, the AP reverts by itself.
  </div></details>
{/if}

{#if qr}<WifiQr ssid={qr.ssid} password={qr.psk} encryption={qr.encryption} hidden={qr.hidden} on:close={() => (qr = null)} />{/if}

<style>
  .gc-act { display: inline-flex; gap: 4px; flex: none; }
  /* one control width for the whole form */
  .ctl > input[type=text], .ctl > input[type=password], .ctl > select { width: 280px; max-width: 100%; box-sizing: border-box; }

  .sect { margin: 22px 0 4px; padding-top: 16px; border-top: 1px solid var(--line-soft); font-size: 14px; font-weight: 600; color: var(--ink); }
  .sectnote { margin: 8px 0 4px; max-width: 640px; line-height: 1.5; }
  .sectnote .warn { display: block; margin-top: 6px; color: var(--crit); }
  .ctl.col { flex-direction: column; align-items: flex-start; gap: 6px; }
  .macrow { display: flex; align-items: center; gap: 10px; }
  .macrow .mono { font-size: 13px; }
  .macadd { display: flex; gap: 8px; align-items: center; }
  .macadd input { width: 200px; }
  .xkey { display: grid; grid-template-columns: minmax(160px, 1fr) minmax(170px, 1.2fr) minmax(160px, 1.2fr) auto; gap: 8px; align-items: center; margin: 10px 0; }
  .xkey input, .xkey select { width: 100%; box-sizing: border-box; }
  .xadd { display: flex; gap: 12px; align-items: center; margin: 10px 0 4px; }
  .chk { display: inline-flex; align-items: center; gap: 7px; margin-right: 16px; cursor: pointer; }
  .dim { opacity: .45; }
  .danger { color: var(--crit); }
  .page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
</style>
