<script lang="ts">
  import { onMount } from 'svelte';
  import Help from '../components/Help.svelte';
  import {
    loadAp, saveRadio, channelOptions, htmodeOptions, htmodeSupported, BAND_CLASS,
    type Radio, type ChannelOpt
  } from '../lib/ap';
  import { toast } from '../lib/toast';
  import { startRollbackConfirm } from '../lib/confirm';

  let radios: Radio[] = [];
  let originals: Radio[] = [];
  let channels: Record<string, ChannelOpt[]> = {};
  let sel = 0;
  let loading = true;
  let error = '';
  let busy = false;

  async function load() {
    loading = true;
    try {
      const snap = await loadAp();
      radios = snap.radios.map((r) => ({ ...r }));
      originals = snap.radios.map((r) => ({ ...r }));
      error = radios.length ? '' : 'No Wi-Fi radios found on this device.';
      const lists = await Promise.all(radios.map((r) => channelOptions(r)));
      channels = Object.fromEntries(radios.map((r, i) => [r.id, lists[i]]));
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
</script>

<div class="page-head"><div><div class="breadcrumb">Access Point</div><h1>Radios</h1><p>Channel, width and power per band. These apply to every SSID on the radio.</p></div></div>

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
{/if}

<style>
  /* one control width for the whole form */
  .ctl > input[type=text], .ctl > select { width: 280px; max-width: 100%; box-sizing: border-box; }
</style>
