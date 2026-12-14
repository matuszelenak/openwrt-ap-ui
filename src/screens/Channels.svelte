<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import Help from '../components/Help.svelte';
  import {
    loadAp, survey, busyBetween, busyOfDwell, mhzToChannel, scan, signalBars, BAND_CLASS,
    type Radio, type SurveyPoint, type Neighbour
  } from '../lib/ap';
  import { toast } from '../lib/toast';

  let radios: Radio[] = [];
  let sel = 0;
  let error = '';
  let loading = true;

  // live load on the channel in use, per radio
  let prev: Record<string, SurveyPoint[]> = {};
  let liveBusy: Record<string, number | null> = {};
  let timer: ReturnType<typeof setInterval> | undefined;

  // scan results per radio (kept while the page is open)
  type ScanResult = { at: number; nets: Neighbour[]; dwell: SurveyPoint[] };
  let scans: Record<string, ScanResult> = {};
  let scanning = '';

  async function load() {
    loading = true;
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
      scans[r.id] = { at: Date.now(), nets: nets.sort((a, b) => b.signal - a.signal), dwell };
      prev[r.id] = dwell;  // the scan moved the counters; restart the live delta
    } catch (e) {
      toast(`Scan failed: ${(e as Error).message}`);
    } finally { scanning = ''; }
  }

  $: r = radios[sel];
  $: res = r ? scans[r.id] : undefined;

  // One bar per channel the radio can use: busy % from the scan dwell (or the
  // live figure for our own channel) and how many networks sit on it.
  interface Col { ch: number; busy: number | null; nets: number; strongest: number | null; mine: boolean; }
  $: cols = ((): Col[] => {
    if (!r || !res) return [];
    const chans = [...new Set(res.dwell.map((p) => mhzToChannel(p.mhz)))].filter((c) => Number.isInteger(c) && c > 0).sort((a, b) => a - b);
    return chans.map((ch) => {
      const here = res!.nets.filter((n) => n.channel === ch);
      const p = res!.dwell.find((x) => mhzToChannel(x.mhz) === ch);
      const mine = ch === r.liveChannel;
      return {
        ch, mine,
        busy: mine ? (liveBusy[r.id] ?? null) : p ? busyOfDwell(p) : null,
        nets: here.length,
        strongest: here.length ? Math.max(...here.map((n) => n.signal)) : null
      };
    });
  })();

  // 2.4 GHz: suggest the quietest of the non-overlapping channels 1/6/11.
  $: suggestion = ((): string => {
    if (!r || r.band !== '24' || !res) return '';
    const score = (ch: number) =>
      res!.nets.filter((n) => Math.abs(n.channel - ch) < 5)
        .reduce((s, n) => s + Math.pow(10, (n.signal + 100) / 20) / (1 + Math.abs(n.channel - ch)), 0);
    const best = [1, 6, 11].map((ch) => ({ ch, s: score(ch) })).sort((a, b) => a.s - b.s)[0];
    if (!best) return '';
    return best.ch === r.liveChannel
      ? `Channel ${best.ch}, which you are on, looks like the least crowded of 1, 6 and 11.`
      : `Channel ${best.ch} looks less crowded than ${r.liveChannel} (weighing neighbours by signal strength). Change it on the Radios page.`;
  })();

  const ago = (t: number) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`; };
</script>

<div class="page-head"><div><div class="breadcrumb">Access Point</div><h1>Channels</h1>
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
      <div class="hint">{r.htmode}{r.channel === 'auto' ? ' · picked automatically' : ''}</div>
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
      <h2><span class="bandchip {BAND_CLASS[r.band]}">{r.bandLabel}</span> Neighbouring networks</h2>
      <button class="btn primary sm" on:click={() => runScan(r)} disabled={!!scanning}>{scanning === r.id ? 'Scanning…' : res ? 'Scan again' : 'Scan'}</button>
    </div>
    <div class="panel-b">
      {#if !res}
        <p class="hint" style="margin:0">A scan takes this radio off its channel for about 5 seconds to listen on every other one. Devices
          connected on {r.bandLabel} may stall briefly while it runs.</p>
      {:else}
        {#if suggestion}<p class="suggest">{suggestion}</p>{/if}

        <figure class="chart" aria-label="Channel load per channel">
          <figcaption class="hint">Air busy per channel (%), during the scan. The bar for your channel is the live figure.</figcaption>
          <div class="plot">
            <div class="grid"><span style="bottom:50%"></span><span style="bottom:100%"></span></div>
            <div class="yax"><span style="bottom:100%">100</span><span style="bottom:50%">50</span><span style="bottom:0">0</span></div>
            <div class="cols" style="--n:{cols.length}">
              {#each cols as c (c.ch)}
                <div class="col" class:mine={c.mine}
                  title={`Channel ${c.ch}${c.mine ? ' (yours)' : ''}: ${c.busy != null ? `${c.busy}% busy` : 'no reading'}, ${c.nets} network${c.nets === 1 ? '' : 's'}${c.strongest != null ? `, strongest ${c.strongest} dBm` : ''}`}>
                  <div class="barwrap">
                    {#if c.busy != null}<i class="bar" style="height:{Math.max(c.busy, 1)}%"></i>{:else}<i class="nobar"></i>{/if}
                  </div>
                </div>
              {/each}
            </div>
          </div>
          <div class="xlab" style="--n:{cols.length}">
            {#each cols as c (c.ch)}
              <div class:mine={c.mine}><b>{c.ch}</b><span>{c.nets || ''}</span></div>
            {/each}
          </div>
          <div class="hint xcap">channel · <span class="netsk">networks</span> · <b class="minek">yours</b></div>
        </figure>

        <div style="overflow-x:auto;margin-top:16px">
          <table class="clients nt">
            <thead><tr><th>Network</th><th>Channel</th><th>Width</th><th>Signal</th><th>Security</th><th>BSSID</th></tr></thead>
            <tbody>
              {#each res.nets as n (n.bssid)}
                <tr class:same={n.channel === r.liveChannel}>
                  <td>{#if n.ssid}<b>{n.ssid}</b>{:else}<span class="hint">(hidden)</span>{/if}</td>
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
  .suggest { margin: 0 0 14px; font-weight: 600; }

  .chart { margin: 0; }
  .chart figcaption { margin-bottom: 10px; }
  .plot { position: relative; height: 150px; margin-left: 30px; }
  .grid span { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--line); }
  .yax span { position: absolute; left: -30px; width: 24px; text-align: right; font-size: 10px; color: var(--muted); transform: translateY(50%); }
  .cols, .xlab { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 2px; }
  .cols { position: absolute; inset: 0; border-bottom: 1px solid var(--line); }
  .col { position: relative; cursor: default; }
  .col:hover { background: var(--panel-2); border-radius: 4px 4px 0 0; }
  .barwrap { position: absolute; left: 22%; right: 22%; bottom: 0; top: 0; display: flex; align-items: flex-end; }
  .bar { display: block; width: 100%; background: var(--accent); opacity: .55; border-radius: 4px 4px 0 0; }
  .col.mine .bar { opacity: 1; }
  .nobar { display: block; width: 100%; height: 2px; background: var(--line); }
  .xlab { margin-left: 30px; margin-top: 6px; }
  .xlab div { display: flex; flex-direction: column; align-items: center; font-size: 11px; color: var(--muted); line-height: 1.3; }
  .xlab b { font-weight: 600; color: var(--ink-dim); font-variant-numeric: tabular-nums; }
  .xlab span { font-size: 10px; min-height: 13px; }
  .xlab .mine b { color: var(--accent); font-weight: 800; }
  .xcap { margin: 6px 0 0 30px; font-size: 11px; }
  .netsk { font-size: 10px; }
  .minek { color: var(--accent); }

  .nt td { white-space: nowrap; }
  .nt tr.same td { background: color-mix(in srgb, var(--accent) 6%, transparent); }
  .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; margin-right: 6px; vertical-align: -1px; }
  .bars i { width: 3px; background: var(--line); border-radius: 1px; }
  .bars i:nth-child(1) { height: 4px; } .bars i:nth-child(2) { height: 6px; } .bars i:nth-child(3) { height: 9px; } .bars i:nth-child(4) { height: 12px; }
  .bars.b1 i:nth-child(-n+1), .bars.b2 i:nth-child(-n+2), .bars.b3 i:nth-child(-n+3), .bars.b4 i:nth-child(-n+4) { background: var(--accent); }
</style>
