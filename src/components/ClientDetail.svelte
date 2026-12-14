<script lang="ts">
  // Side panel for one device: what it is, how its link has been doing, and
  // what it did recently. Works for offline devices too (then `online` is null).
  import { createEventDispatcher, onDestroy } from 'svelte';
  import TimeChart from './TimeChart.svelte';
  import { fmtRate, fmtDuration, fmtBytes, signalBars, BAND_CLASS, BAND_LABEL, type KnownDevice, type Band } from '../lib/ap';
  import { loadClientHistory, bucket, ago, eventText, clockTime, dateTime, type ClientHistory, type ChartSeries } from '../lib/apmon';

  type Device = KnownDevice;
  export let dev: Device;
  export let busy = false;

  const dispatch = createEventDispatcher<{ close: void; rename: string; kick: void; block: void; forget: void }>();

  let hist: ClientHistory | null = null;
  let loadedFor = '';
  let timer: ReturnType<typeof setInterval> | undefined;
  async function load() { hist = await loadClientHistory(dev.mac); }
  $: if (dev.mac !== loadedFor) {
    loadedFor = dev.mac; hist = null; draft = dev.alias || dev.hostname; renaming = false;
    load();
    clearInterval(timer);
    timer = setInterval(load, 60000);
  }
  onDestroy(() => clearInterval(timer));

  let renaming = false;
  let draft = '';
  function saveName() { renaming = false; if (draft.trim() !== dev.alias) dispatch('rename', draft.trim()); }
  function focusEl(el: HTMLInputElement) { el.focus(); el.select(); }

  $: c = dev.online;
  $: now = hist?.now ?? Math.floor(Date.now() / 1000);
  $: from = now - 4 * 3600;
  $: sm = hist?.samples ?? null;
  const kb = (v: (number | null)[]) => v.map((x) => (x == null ? null : x * 1000));
  const bits = (v: (number | null)[]) => v.map((x) => (x == null ? null : x * 8));
  $: sigSeries = sm ? [{ name: 'Signal', slot: 1, points: bucket(sm.t, sm.sig, from) }] as ChartSeries[] : [];
  $: rateSeries = sm ? [
    { name: 'To device', slot: 1, points: bucket(sm.t, kb(sm.txr), from) },
    { name: 'From device', slot: 3, points: bucket(sm.t, kb(sm.rxr), from) }
  ] as ChartSeries[] : [];
  $: useSeries = sm ? [
    { name: 'Down', slot: 1, points: bucket(sm.t, bits(sm.txb), from) },
    { name: 'Up', slot: 3, points: bucket(sm.t, bits(sm.rxb), from) }
  ] as ChartSeries[] : [];
  const fmtBps = (v: number) => v >= 1e9 ? `${+(v / 1e9).toFixed(2)} Gbit/s` : v >= 1e6 ? `${+(v / 1e6).toFixed(1)} Mbit/s` : v >= 1e3 ? `${Math.round(v / 1e3)} kbit/s` : `${Math.round(v)} bit/s`;
  const pct = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toFixed(n / of < 0.1 ? 1 : 0)}%` : '—');
  $: events = [...(hist?.events ?? [])].reverse().slice(0, 30);
  $: first = hist?.seen?.first ?? dev.first;
  $: last = hist?.seen?.last ?? dev.last;
</script>

<button class="drawer-scrim" aria-label="Close details" on:click={() => dispatch('close')}></button>
<aside class="drawer" aria-label="Device details">
  <div class="drawer-h">
    <div style="min-width:0;flex:1">
      {#if renaming}
        <input type="text" bind:value={draft} maxlength="64" placeholder={dev.hostname || 'Name this device'} use:focusEl
          on:keydown={(e) => { if (e.key === 'Enter') saveName(); else if (e.key === 'Escape') renaming = false; }} on:blur={saveName} style="width:100%" />
      {:else}
        <h2 class:mono={!dev.name}>{dev.name || dev.mac}</h2>
      {/if}
      <div class="st">
        {#if c}<span class="statechip st-ok" style="margin-left:0">Online</span><span>{c.ssid} · {BAND_LABEL[c.band]}</span>
        {:else}<span class="statechip off" style="margin-left:0">Offline</span><span>last seen {ago(now, last)}</span>{/if}
      </div>
    </div>
    <button class="drawer-x" aria-label="Close" on:click={() => dispatch('close')}>×</button>
  </div>

  <div class="drawer-s acts">
    <button class="btn sm" on:click={() => { draft = dev.alias || dev.hostname; renaming = true; }}>Rename</button>
    {#if c}
      <button class="btn sm" disabled={busy} on:click={() => dispatch('kick')}>Disconnect</button>
      <button class="btn sm ghost crit" disabled={busy} on:click={() => dispatch('block')}>Block</button>
    {:else}
      <button class="btn sm ghost crit" disabled={busy} on:click={() => dispatch('forget')} title="Remove its name and history">Forget</button>
    {/if}
  </div>

  <div class="drawer-s">
    <div class="kv"><span class="l">MAC address</span><span class="r mono">{dev.mac}{#if dev.random}<span class="statechip st-sched" title="Randomised (private) address: the device uses a different one per network">private</span>{/if}</span></div>
    {#if dev.vendor}<div class="kv"><span class="l">Manufacturer</span><span class="r">{dev.vendor}</span></div>{/if}
    <div class="kv"><span class="l">IP address</span><span class="r mono">{dev.ip || '—'}</span></div>
    {#if dev.hostname}<div class="kv"><span class="l">Announces itself as</span><span class="r">{dev.hostname}</span></div>{/if}
    {#if dev.dhcpVendor}<div class="kv"><span class="l">DHCP client</span><span class="r">{dev.dhcpVendor}</span></div>{/if}
    {#if !c && (dev.ssid || hist?.seen?.ssid)}<div class="kv"><span class="l">Last network</span><span class="r">{hist?.seen?.ssid ?? dev.ssid}{(hist?.seen?.band ?? dev.band) ? ` · ${BAND_LABEL[(hist?.seen?.band ?? dev.band) as Band]}` : ''}</span></div>{/if}
    <div class="kv"><span class="l">First seen</span><span class="r">{first ? dateTime(first) : '—'}</span></div>
  </div>

  {#if c}
    <div class="drawer-s">
      <h3>Link now</h3>
      <div class="kv"><span class="l">Network</span><span class="r">{c.ssid} <span class="bandchip {BAND_CLASS[c.band]}">{BAND_LABEL[c.band]}</span></span></div>
      <div class="kv"><span class="l">Signal</span><span class="r mono"><span class="bars b{signalBars(c.signal)}"><i></i><i></i><i></i><i></i></span>{c.signal ? `${c.signal} dBm` : '—'}</span></div>
      <div class="kv"><span class="l">Link rate</span><span class="r mono">↓ {fmtRate(c.txKbps)} · ↑ {fmtRate(c.rxKbps)}</span></div>
      <div class="kv"><span class="l">PHY</span><span class="r">{c.txMhz ? `${c.txMhz} MHz` : '—'}{c.txDesc ? ` · ${c.txDesc}` : ''}</span></div>
      <div class="kv"><span class="l">Connected for</span><span class="r mono">{fmtDuration(c.connectedSec)}</span></div>
      <div class="kv"><span class="l">Traffic</span><span class="r mono">↓ {fmtBytes(c.txBytes)} · ↑ {fmtBytes(c.rxBytes)}</span></div>
      <div class="kv"><span class="l" title="Frames to the device that had to be sent again. A few percent is normal; a lot means a weak or noisy link.">Retries</span><span class="r mono">{pct(c.txRetries, c.txPackets)} <span class="hint">({c.txRetries.toLocaleString()})</span></span></div>
      <!-- some drivers (MT7915) report the retry counter as "failed" too; a real failure count is far below the retries -->
      {#if c.txFailed < c.txRetries * 0.9 || !c.txRetries}<div class="kv"><span class="l" title="Frames to the device that were given up on after all retries.">Failed</span><span class="r mono">{pct(c.txFailed, c.txPackets)} <span class="hint">({c.txFailed.toLocaleString()})</span></span></div>{/if}
    </div>
  {/if}

  {#if sm && sm.t.length > 1}
    <div class="drawer-s">
      <h3>Signal, last 4 hours</h3>
      <TimeChart series={sigSeries} {from} to={now} domain={[-95, -25]} fmt={(v) => `${Math.round(v)}`} height={120} label="Signal in dBm" pad={34} fill={false} />
    </div>
    <div class="drawer-s">
      <h3>Link rate <span class="lg"><i style="background:var(--ser-1)"></i>to device</span><span class="lg"><i style="background:var(--ser-3)"></i>from device</span></h3>
      <TimeChart series={rateSeries} {from} to={now} fmt={fmtBps} height={120} label="PHY link rate" pad={70} />
    </div>
    <div class="drawer-s">
      <h3>Traffic <span class="lg"><i style="background:var(--ser-1)"></i>down</span><span class="lg"><i style="background:var(--ser-3)"></i>up</span></h3>
      <TimeChart series={useSeries} {from} to={now} fmt={fmtBps} height={120} label="Traffic of this device" pad={70} />
    </div>
  {:else if hist && c}
    <div class="drawer-s hint">Graphs appear after a couple of minutes of data.</div>
  {/if}

  {#if events.length}
    <div class="drawer-s">
      <h3>Recent activity</h3>
      <ul class="ev">
        {#each events as e}
          <li class={e.type}><span class="t mono">{clockTime(e.t, now)}</span><span>{eventText(e)}</span></li>
        {/each}
      </ul>
    </div>
  {/if}
</aside>

<style>
  .st { display: flex; align-items: center; gap: 8px; margin-top: 5px; font-size: 12.5px; color: var(--ink-dim); }
  .statechip.off { background: var(--panel-3); color: var(--ink-dim); }
  .acts { display: flex; gap: 6px; flex-wrap: wrap; }
  .crit { color: var(--crit); }
  h3 { display: flex; align-items: center; gap: 12px; }
  .lg { display: inline-flex; align-items: center; gap: 5px; font-weight: 400; color: var(--muted); }
  .lg:first-of-type { margin-left: auto; }
  .lg i { width: 8px; height: 8px; border-radius: 2px; }
  .ev { list-style: none; margin: 0; padding: 0; font-size: 12.5px; }
  .ev li { display: flex; gap: 10px; padding: 4px 0; color: var(--ink-dim); }
  .ev .t { color: var(--muted); flex: none; min-width: 78px; }
  .ev li.badkey { color: var(--crit); }
  .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; margin-right: 6px; vertical-align: -1px; }
  .bars i { width: 3px; background: var(--line); border-radius: 1px; }
  .bars i:nth-child(1) { height: 4px; } .bars i:nth-child(2) { height: 6px; } .bars i:nth-child(3) { height: 9px; } .bars i:nth-child(4) { height: 12px; }
  .bars.b1 i:nth-child(-n+1), .bars.b2 i:nth-child(-n+2), .bars.b3 i:nth-child(-n+3), .bars.b4 i:nth-child(-n+4) { background: var(--accent); }
</style>
