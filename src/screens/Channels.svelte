<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import Help from '../components/Help.svelte';
  import InterferenceChart from '../components/InterferenceChart.svelte';
  import {
    loadAp, survey, busyBetween, busyOfDwell, mhzToChannel, scan, signalBars, radioSpan, saveRadio, BAND_CLASS,
    type Radio, type SurveyPoint, type Neighbour
  } from '../lib/ap';
  import { toast } from '../lib/toast';
  import { startRollbackConfirm } from '../lib/confirm';
  import { loadChannels, phyOfRadio, type ChanInfo } from '../lib/apmon';

  let radios: Radio[] = [];
  let sel = 0;
  let error = '';
  let loading = true;

  // live load on the channel in use, per radio
  let prev: Record<string, SurveyPoint[]> = {};
  let liveBusy: Record<string, number | null> = {};
  let timer: ReturnType<typeof setInterval> | undefined;

  // scan results per radio (kept while the page is open)
  type ScanResult = { at: number; nets: Neighbour[]; dwell: SurveyPoint[]; own: { center: number; width: number } | null };
  let scans: Record<string, ScanResult> = {};
  let scanning = '';

  let chanInfo: Record<string, ChanInfo[]> = {};
  let switching = false;

  async function load() {
    loading = true;
    loadChannels().then((c) => (chanInfo = c));
    try {
      radios = (await loadAp()).radios.filter((r) => r.ifnames.length);
      error = radios.length ? '' : 'No running radio to measure.';
    } catch { error = 'Could not read the radios.'; }
    finally { loading = false; }
    await sample();
  }

  async function sample() {
    for (const r of radios) {
      try {
        const now = await survey(r.ifnames[0]);
        const ch = r.liveChannel;
        const at = (pts: SurveyPoint[] | undefined) => pts?.find((p) => mhzToChannel(p.mhz) === ch);
        if (prev[r.id]) liveBusy[r.id] = busyBetween(at(prev[r.id]), at(now));
        prev[r.id] = now;
      } catch { /* survey not allowed / unsupported */ }
    }
    liveBusy = liveBusy;
  }

  onMount(() => { load(); timer = setInterval(sample, 5000); });
  onDestroy(() => clearInterval(timer));

  async function runScan(r: Radio) {
    scanning = r.id;
    try {
      const nets = await scan(r.ifnames[0]);
      const dwell = await survey(r.ifnames[0]).catch(() => [] as SurveyPoint[]);
      const own = await radioSpan(r.ifnames[0]);
      scans[r.id] = { at: Date.now(), nets: nets.sort((a, b) => b.signal - a.signal), dwell, own };
      assignSlots(r.id, scans[r.id].nets);
      prev[r.id] = dwell;  // the scan moved the counters; restart the live delta
    } catch (e) {
      toast(`Scan failed: ${(e as Error).message}`);
    } finally { scanning = ''; }
  }

  $: r = radios[sel];
  $: res = r ? scans[r.id] : undefined;

  // Channels the radio listened on during the scan, and how busy each was
  // (our own channel uses the live figure: the dwell there is meaningless).
  $: chans = !res ? [] : [...new Set(res.dwell.map((p) => mhzToChannel(p.mhz)))].filter((c) => Number.isInteger(c) && c > 0).sort((a, b) => a - b);
  $: busy = ((): Record<number, number | null> => {
    const out: Record<number, number | null> = {};
    if (!r || !res) return out;
    for (const ch of chans) {
      const p = res.dwell.find((x) => mhzToChannel(x.mhz) === ch);
      out[ch] = ch === r.liveChannel ? (liveBusy[r.id] ?? null) : p ? busyOfDwell(p) : null;
    }
    return out;
  })();

  // Colour: the eight strongest networks (grouped by name, so all access
  // points of one network share a colour) get a hue each; the rest are grey.
  // A network keeps its hue across rescans while it stays in the top eight.
  const keyOf = (n: Neighbour) => n.ssid || n.bssid;
  let slots: Record<string, Record<string, number>> = {};
  function assignSlots(radio: string, nets: Neighbour[]) {
    const best = new Map<string, number>();
    for (const n of nets) best.set(keyOf(n), Math.max(best.get(keyOf(n)) ?? -999, n.signal));
    const top = [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k]) => k);
    const prevMap = slots[radio] ?? {};
    const next: Record<string, number> = {};
    for (const k of top) if (prevMap[k]) next[k] = prevMap[k];
    const used = new Set(Object.values(next));
    for (const k of top) if (!next[k]) { let s = 1; while (used.has(s)) s++; next[k] = s; used.add(s); }
    slots = { ...slots, [radio]: next };
  }
  $: slotMap = r ? slots[r.id] ?? {} : {};
  $: slotOf = (n: Neighbour): number | null => slotMap[keyOf(n)] ?? null;
  $: legend = Object.entries(slotMap).sort((a, b) => a[1] - b[1]);
  $: greyCount = res ? new Set(res.nets.filter((n) => slotOf(n) == null).map(keyOf)).size : 0;
  let hl: string | null = null;

  // 2.4 GHz: suggest the quietest of the non-overlapping channels 1/6/11.
  $: best = ((): number | null => {
    if (!r || r.band !== '24' || !res) return null;
    const score = (ch: number) =>
      res!.nets.filter((n) => Math.abs(n.channel - ch) < 5)
        .reduce((s, n) => s + Math.pow(10, (n.signal + 100) / 20) / (1 + Math.abs(n.channel - ch)), 0);
    return [1, 6, 11].map((ch) => ({ ch, s: score(ch) })).sort((a, b) => a.s - b.s)[0]?.ch ?? null;
  })();
  $: suggestion = best == null || !r ? '' : best === r.liveChannel
    ? `Channel ${best}, which you are on, looks like the least crowded of 1, 6 and 11.`
    : `Channel ${best} looks less crowded than ${r.liveChannel} (weighing neighbours by signal strength).`;

  async function useBest() {
    if (!r || best == null) return;
    if (!confirm(`Move ${r.bandLabel} to channel ${best}?\n\nDevices on ${r.bandLabel} reconnect, which takes a few seconds.${r.channel === 'auto' ? ' The channel is picked automatically now; this pins it.' : ''}`)) return;
    switching = true;
    try {
      await saveRadio({ ...r, channel: String(best) });
      delete scans[r.id]; scans = scans;
      startRollbackConfirm(`${r.bandLabel} on channel ${best}`, { onKeep: load, onRevert: load });
      setTimeout(load, 4000);
    } catch (e) { toast(`Could not change the channel: ${(e as Error).message}`); }
    finally { switching = false; }
  }

  // Radar (DFS) facts for the channel in use.
  $: dfsNow = r ? (chanInfo[phyOfRadio(r)] ?? []).find((c) => c.channel === r.liveChannel && c.radar) : undefined;
  const DFS_TEXT: Record<string, string> = { available: 'radar check passed', usable: 'radar check pending', unavailable: 'radar seen, blocked' };

  const ago = (t: number) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`; };
</script>

<div class="page-head"><div><div class="breadcrumb">Wi-Fi</div><h1>Channels</h1>
  <p>How busy the air is, and which other networks share it.</p></div></div>

{#if loading && !radios.length}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading radios…</div></div>
{:else if error}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={load}>Retry</button></div></div>
{:else if r}
  <div class="seg" role="tablist">
    {#each radios as rr, i}<button class:active={i === sel} on:click={() => (sel = i)}>{rr.bandLabel}</button>{/each}
  </div>

  <div class="tiles">
    <div class="tile">
      <div class="k">Channel</div>
      <div class="v">{r.liveChannel ?? '—'}</div>
      <div class="hint">{r.htmode}{r.channel === 'auto' ? ' · picked automatically' : ''}{dfsNow ? ` · radar channel (${DFS_TEXT[dfsNow.state ?? ''] ?? 'DFS'})` : ''}</div>
    </div>
    <div class="tile">
      <div class="k">Air busy now<Help text="Share of time the radio sensed the channel in use (by anyone: you, your clients, neighbours, interference), measured over the last 5 seconds. Above ~50% things start to feel slow." /></div>
      <div class="v">{#if liveBusy[r.id] != null}{liveBusy[r.id]}<small>%</small>{:else}—{/if}</div>
      <div class="meter"><i style="width:{liveBusy[r.id] ?? 0}%"></i></div>
    </div>
    <div class="tile">
      <div class="k">Networks on this channel</div>
      <div class="v">{res ? res.nets.filter((n) => n.channel === r.liveChannel).length : '—'}</div>
      <div class="hint">{res ? `from the scan ${ago(res.at)}` : 'scan to find out'}</div>
    </div>
  </div>

  <div class="panel">
    <div class="panel-h">
      <h2><span class="bandchip {BAND_CLASS[r.band]}">{r.bandLabel}</span> Channel interference</h2>
      <button class="btn primary sm" on:click={() => runScan(r)} disabled={!!scanning}>{scanning === r.id ? 'Scanning…' : res ? 'Scan again' : 'Scan'}</button>
    </div>
    <div class="panel-b">
      {#if !res}
        <p class="hint" style="margin:0">A scan takes this radio off its channel for about 5 seconds to listen on every other one. Devices
          connected on {r.bandLabel} may stall briefly while it runs.</p>
      {:else}
        {#if suggestion}
          <p class="suggest">{suggestion}
            {#if best != null && best !== r.liveChannel}<button class="btn sm primary" disabled={switching} on:click={useBest}>{switching ? 'Switching…' : `Switch to channel ${best}`}</button>{/if}
          </p>
        {/if}

        <InterferenceChart nets={res.nets} band={r.band} channels={chans} own={res.own} mine={r.liveChannel}
          {busy} {slotOf} {keyOf} bind:hl />
        <div class="legend">
          {#each legend as [k, slot] (k)}
            {@const n = res.nets.find((x) => keyOf(x) === k)}
            <button class="lg" class:on={hl === k} on:mouseenter={() => (hl = k)} on:mouseleave={() => (hl = null)}
              on:focus={() => (hl = k)} on:blur={() => (hl = null)}>
              <i style="background:var(--ser-{slot})"></i>{n?.ssid || '(hidden)'}
            </button>
          {/each}
          {#if greyCount}<span class="lg muted"><i class="g"></i>{greyCount} weaker network{greyCount === 1 ? '' : 's'}</span>{/if}
          <span class="lg muted"><i class="mine"></i>This AP</span>
          <Help text="Each shape is one access point heard during the scan: as wide as the block of channels it transmits on, as tall as its signal here. Overlapping shapes share airtime with each other. The Busy row is how much of the time each channel was in use while the scan listened on it." />
        </div>

        <div style="overflow-x:auto;margin-top:16px">
          <table class="clients nt">
            <thead><tr><th>Network</th><th>Channel</th><th>Width</th><th>Signal</th><th>Security</th><th>BSSID</th></tr></thead>
            <tbody>
              {#each res.nets as n (n.bssid)}
                {@const slot = slotOf(n)}
                <tr class:same={n.channel === r.liveChannel} class:hl={hl === keyOf(n)}
                  on:mouseenter={() => (hl = keyOf(n))} on:mouseleave={() => (hl = null)}>
                  <td><span class="sw" style={slot != null ? `background:var(--ser-${slot})` : ''}></span>{#if n.ssid}<b>{n.ssid}</b>{:else}<span class="hint">(hidden)</span>{/if}</td>
                  <td class="mono">{n.channel}{n.channel === r.liveChannel ? ' · yours' : ''}</td>
                  <td class="mono">{n.width} MHz</td>
                  <td class="mono"><span class="bars b{signalBars(n.signal)}"><i></i><i></i><i></i><i></i></span>{n.signal} dBm</td>
                  <td>{n.security}</td>
                  <td class="mono hint">{n.bssid}</td>
                </tr>
              {/each}
              {#if !res.nets.length}<tr><td colspan="6" class="hint">No other networks heard.</td></tr>{/if}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .panel-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .suggest { margin: 0 0 14px; font-weight: 600; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }

  .legend { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin: 10px 0 0 46px; font-size: 12px; }
  .lg { display: inline-flex; align-items: center; gap: 6px; padding: 2px 0; border: 0; background: none; color: var(--ink-dim); font: inherit; cursor: default; }
  .lg.on { color: var(--ink); }
  .lg.muted { color: var(--muted); }
  .lg i { width: 10px; height: 10px; border-radius: 2px; flex: none; }
  .lg i.g { background: var(--muted); opacity: .5; }
  .lg i.mine { background: var(--accent-soft); border: 1px dashed var(--accent); }
  .sw { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 8px; background: var(--line-strong); vertical-align: 1px; }
  .nt tr.hl td { background: var(--panel-2); }
  .nt td { white-space: nowrap; }
  .nt tr.same td { background: color-mix(in srgb, var(--accent) 6%, transparent); }
  .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; margin-right: 6px; vertical-align: -1px; }
  .bars i { width: 3px; background: var(--line); border-radius: 1px; }
  .bars i:nth-child(1) { height: 4px; } .bars i:nth-child(2) { height: 6px; } .bars i:nth-child(3) { height: 9px; } .bars i:nth-child(4) { height: 12px; }
  .bars.b1 i:nth-child(-n+1), .bars.b2 i:nth-child(-n+2), .bars.b3 i:nth-child(-n+3), .bars.b4 i:nth-child(-n+4) { background: var(--accent); }
</style>
