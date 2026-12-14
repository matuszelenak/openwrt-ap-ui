<script lang="ts">
  import { onMount } from 'svelte';
  import Help from '../components/Help.svelte';
  import {
    loadAp, saveRadio, channelOptions, htmodeOptions, htmodeSupported, BAND_CLASS,
    type Radio, type ChannelOpt
  } from '../lib/ap';
  import { toast } from '../lib/toast';
  import { startRollbackConfirm } from '../lib/confirm';
  import { loadChannels, phyOfRadio, type ChanInfo } from '../lib/apmon';
  import { loadSteering, saveSteering, steeringProblem, type Steering } from '../lib/steering';
  import type { Ssid } from '../lib/ap';

  let radios: Radio[] = [];
  let originals: Radio[] = [];
  let channels: Record<string, ChannelOpt[]> = {};
  let sel = 0;
  let loading = true;
  let error = '';
  let busy = false;
  let chanInfo: Record<string, ChanInfo[]> = {};
  let dualSsids: Ssid[] = [];

  async function load() {
    loading = true;
    try {
      const [snap, info] = await Promise.all([loadAp(), loadChannels()]);
      chanInfo = info;
      radios = snap.radios.map((r) => ({ ...r }));
      originals = snap.radios.map((r) => ({ ...r }));
      dualSsids = snap.ssids.filter((g) => new Set(g.members.map((m) => m.band)).size > 1);
      error = radios.length ? '' : 'No Wi-Fi radios found on this device.';
      const lists = await Promise.all(radios.map((r) => channelOptions(r, info[phyOfRadio(r)])));
      channels = Object.fromEntries(radios.map((r, i) => [r.id, lists[i]]));
      loadSteer();
    } catch {
      error = 'Could not read the wireless configuration.';
    } finally {
      loading = false;
    }
  }
  onMount(load);

  $: r = radios[sel];
  const editable = (x: Radio) => JSON.stringify([x.disabled, x.channel, x.htmode, x.country, x.txpower, x.cellDensity, x.legacyRates]);
  $: dirty = r && originals[sel] ? editable(r) !== editable(originals[sel]) : false;

  async function apply() {
    if (!r) return;
    if (r.country.trim() && !/^[A-Za-z]{2}$/.test(r.country.trim())) { toast('Country is a two-letter code, e.g. SK or DE.'); return; }
    if (r.txpower.trim() && !/^\d{1,2}$/.test(r.txpower.trim())) { toast('TX power is a whole number of dBm, or empty for the maximum.'); return; }
    busy = true;
    try {
      await saveRadio(r);
      startRollbackConfirm(`${r.bandLabel} radio settings`, { onKeep: load, onRevert: load });
    } catch (e) {
      toast(`Could not apply: ${(e as Error).message}`);
    } finally { busy = false; }
  }
  function revert() { radios[sel] = { ...originals[sel] }; radios = radios; }

  // The radar-channel facts for whatever channel is picked in the form.
  $: picked = r && r.channel !== 'auto' ? (chanInfo[phyOfRadio(r)] ?? []).find((c) => String(c.channel) === r.channel) : undefined;

  // ---- band steering (usteer)
  let steer: Steering | null = null;
  let sEnabled = false;
  let sMin = -60;
  let sSsids: string[] = [];        // [] = all
  let sBusy = false;
  async function loadSteer() {
    try {
      steer = await loadSteering();
      sEnabled = steer.enabled; sMin = steer.minSignal; sSsids = [...steer.ssids];
    } catch { steer = null; }
  }
  $: sReady = !!steer && steer.usteer && steer.wpadFull && !!steer.section;
  $: sDirty = !!steer && (sEnabled !== steer.enabled || sMin !== steer.minSignal || [...sSsids].sort().join('\n') !== [...steer.ssids].sort().join('\n'));
  const steered = (ssid: string, listed: string[]) => !listed.length || listed.includes(ssid);
  function toggleSsid(ssid: string, on: boolean) {
    const all = dualSsids.map((g) => g.ssid);
    let cur = sSsids.length ? sSsids : all;
    cur = on ? [...new Set([...cur, ssid])] : cur.filter((x) => x !== ssid);
    sSsids = all.every((x) => cur.includes(x)) ? [] : cur;
  }
  async function applySteer() {
    if (!steer) return;
    const p = steeringProblem(sMin);
    if (p) { toast(p); return; }
    if (sEnabled && sSsids.length === 0 && !dualSsids.length) { toast('No SSID is on both bands, so there is nothing to steer.'); return; }
    sBusy = true;
    try {
      const wifi = await saveSteering(steer, { enabled: sEnabled, minSignal: sMin, ssids: sSsids });
      startRollbackConfirm(wifi ? 'Band steering (Wi-Fi restarts)' : 'Band steering', { onKeep: loadSteer, onRevert: loadSteer });
    } catch (e) { toast(`Could not apply: ${(e as Error).message}`); }
    finally { sBusy = false; }
  }
</script>

<div class="page-head"><div><div class="breadcrumb">Wi-Fi</div><h1>Radios</h1><p>Channel, width and power per band. These apply to every SSID on the radio.</p></div></div>

{#if loading && !radios.length}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading radios…</div></div>
{:else if error}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={load}>Retry</button></div></div>
{:else if r}
  <div class="seg" role="tablist">
    {#each radios as rr, i}<button class:active={i === sel} on:click={() => (sel = i)}>{rr.bandLabel}</button>{/each}
  </div>

  <div class="panel" style="max-width:780px">
    <div class="panel-h">
      <h2><span class="bandchip {BAND_CLASS[r.band]}">{r.bandLabel}</span> {r.hardware || r.id}</h2>
      <span class="sub">{r.id} · {r.up ? `on channel ${r.liveChannel ?? '?'}, ${r.liveTxpower ?? '?'} dBm` : r.disabled ? 'off' : 'not running'}</span>
    </div>
    <div class="panel-b">
      {#if !htmodeSupported(originals[sel])}
        <div class="caution">This radio is set to <b class="mono">{originals[sel].htmode}</b>, which its driver does not support ({r.htmodes.join(', ')}). It runs in the closest mode it can; pick a supported width to make the config match.</div>
      {/if}

      <div class="form-row">
        <div class="lbl">Enable radio<Help text="Turning a radio off drops every SSID on that band." /></div>
        <div class="ctl"><label class="toggle"><input type="checkbox" checked={!r.disabled} on:change={(e) => (radios[sel].disabled = !e.currentTarget.checked)} /><span class="track"></span><span class="knob"></span></label></div>
      </div>

      <div class="form-row">
        <div class="lbl">Channel<Help text="Channels allowed for the configured country. DFS channels (5 GHz 52–144) need a radar check (about 1 minute) whenever the radio starts, and the AP has to leave if it detects radar." /></div>
        <div class="ctl">
          <select bind:value={radios[sel].channel}>
            {#each channels[r.id] ?? [{ v: r.channel, label: r.channel }] as c}<option value={c.v}>{c.label}</option>{/each}
          </select>
        </div>
      </div>
      {#if picked?.radar}
        <div class="caution" style="margin:0 0 4px">
          Channel {picked.channel} is a radar (DFS) channel.
          {#if picked.state === 'unavailable'}Radar was seen on it recently, so it is blocked for 30 minutes and the radio would pick another channel.
          {:else}When the radio starts on it, {r.bandLabel} stays silent for about {picked.cac ?? 60} seconds while the AP listens for radar. If radar shows up later, the AP has to change channel at once and devices reconnect.{/if}
        </div>
      {/if}

      <div class="form-row">
        <div class="lbl">Width / mode<Help text="HT = Wi-Fi 4, VHT = Wi-Fi 5, HE = Wi-Fi 6; the number is the channel width in MHz. Only modes this radio's driver reports are listed." /></div>
        <div class="ctl">
          <select bind:value={radios[sel].htmode}>
            {#each htmodeOptions(originals[sel]) as h}<option value={h}>{h}{r.htmodes.length && !r.htmodes.includes(h) ? ' (unsupported)' : ''}</option>{/each}
          </select>
        </div>
      </div>

      <div class="form-row">
        <div class="lbl">Country<Help text="Regulatory domain: which channels and power levels are legal. Match where the AP physically is." /></div>
        <div class="ctl"><input type="text" maxlength="2" bind:value={radios[sel].country} placeholder="SK" style="text-transform:uppercase" /></div>
      </div>

      <div class="form-row">
        <div class="lbl">TX power<Help text="In dBm. Leave empty for the maximum the regulatory domain allows. Lowering it can help when several APs overlap." /></div>
        <div class="ctl"><input type="text" bind:value={radios[sel].txpower} placeholder="max" /><span class="hint">dBm{r.liveTxpower != null ? ` · now ${r.liveTxpower} dBm` : ''}</span></div>
      </div>

      <div class="form-row">
        <div class="lbl">Minimum data rate<Help text="Cell density: stops advertising the slowest rates, so beacons and broadcasts go out faster and distant devices move to a closer AP (or a better band) sooner. Normal is safe for almost everything; High/Very high can strand far-away or very old devices." /></div>
        <div class="ctl">
          <select bind:value={radios[sel].cellDensity}>
            <option value="0">Off (all rates)</option>
            <option value="1">Normal (from 6 Mbit/s)</option>
            <option value="2">High (from 12 Mbit/s)</option>
            <option value="3">Very high (from 24 Mbit/s)</option>
          </select>
        </div>
      </div>
      {#if r.band === '24'}
        <div class="form-row">
          <div class="lbl">802.11b rates<Help text="The 1–11 Mbit/s rates of 1999-era 802.11b. Leaving them off saves a lot of 2.4 GHz airtime; only turn them on for genuinely ancient devices." /></div>
          <div class="ctl"><label class="toggle"><input type="checkbox" bind:checked={radios[sel].legacyRates} /><span class="track"></span><span class="knob"></span></label></div>
        </div>
      {/if}

      <div class="form-actions">
        <button class="btn" type="button" on:click={revert} disabled={!dirty || busy}>Revert</button>
        <button class="btn primary" type="button" on:click={apply} disabled={!dirty || busy}>{busy ? 'Applying…' : 'Apply'}</button>
      </div>
    </div>
  </div>

  {#if steer && radios.length > 1}
    <div class="panel" style="max-width:780px;margin-top:16px">
      <div class="panel-h"><h2>Band steering</h2><span class="sub">all radios</span></div>
      <div class="panel-b">
        {#if !sReady}
          <p style="margin:0 0 8px">Moves devices that can use 5 GHz off the crowded 2.4 GHz band by asking them to switch (802.11v). This AP is missing what that needs:</p>
          <ul class="need">
            {#if !steer.wpadFull}<li><b class="mono">{steer.wpad || 'hostapd'}</b> is the cut-down Wi-Fi build without 802.11v. It has to be replaced by <b class="mono">{steer.wanted || 'wpad-mbedtls'}</b>.</li>{/if}
            {#if !steer.usteer}<li>The <b class="mono">usteer</b> package, which decides when to ask a device to move, is not installed.</li>{/if}
          </ul>
          <p class="hint" style="margin:8px 0 4px">On the AP (over SSH). Replacing the Wi-Fi package restarts Wi-Fi:</p>
          <pre class="cmd mono">{!steer.wpadFull ? `apk del ${steer.wpad || 'wpad-basic-mbedtls'} && apk add ${steer.wanted || 'wpad-mbedtls'}${steer.usteer ? '' : ' usteer'} && wifi` : 'apk add usteer'}</pre>
        {:else}
          <div class="form-row">
            <div class="lbl">Steer to 5 GHz<Help text="Every two minutes the AP looks at devices on 2.4 GHz. One that is also heard well on 5 GHz is asked to move there (an 802.11v request). The device decides; nothing is kicked. Devices that do not support the request stay where they are." /></div>
            <div class="ctl"><label class="toggle"><input type="checkbox" bind:checked={sEnabled} /><span class="track"></span><span class="knob"></span></label></div>
          </div>
          {#if sEnabled}
            <div class="form-row">
              <div class="lbl">Only with a signal of at least<Help text="How strong the device must be on 5 GHz to be asked to move. 5 GHz reaches less far than 2.4 GHz, so moving a distant device would make its connection worse. -60 dBm is a good default; closer to 0 is stricter." /></div>
              <div class="ctl"><input type="number" min="-90" max="-30" step="1" bind:value={sMin} style="width:110px" /><span class="hint">dBm</span></div>
            </div>
            <div class="form-row">
              <div class="lbl">On these SSIDs<Help text="Only SSIDs broadcast on more than one band can be steered. The first time an SSID is included it starts advertising 802.11k/v, which restarts Wi-Fi once." /></div>
              <div class="ctl" style="flex-wrap:wrap;gap:6px 16px">
                {#each dualSsids as g (g.key)}
                  <label class="ck"><input type="checkbox" checked={steered(g.ssid, sSsids)} on:change={(e) => toggleSsid(g.ssid, e.currentTarget.checked)} /> {g.ssid}</label>
                {/each}
                {#if !dualSsids.length}<span class="hint">No SSID is on both bands.</span>{/if}
              </div>
            </div>
          {/if}
          <div class="form-actions">
            <button class="btn" type="button" on:click={loadSteer} disabled={!sDirty || sBusy}>Revert</button>
            <button class="btn primary" type="button" on:click={applySteer} disabled={!sDirty || sBusy}>{sBusy ? 'Applying…' : 'Apply'}</button>
          </div>
        {/if}
      </div>
    </div>
  {/if}
{/if}

<style>
  .need { margin: 0; padding-left: 18px; }
  .need li { margin: 2px 0; }
  .cmd { margin: 0; padding: 10px 12px; background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--radius-sm); font-family: var(--font-mono); font-size: 12.5px; white-space: pre-wrap; word-break: break-all; user-select: all; }
  .ck { display: inline-flex; align-items: center; gap: 6px; }
  /* one control width for the whole form */
  .ctl > input[type=text], .ctl > select { width: 280px; max-width: 100%; box-sizing: border-box; }
</style>
