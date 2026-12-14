<script lang="ts">
  // Small time-series line chart: shared time axis, one y axis, a crosshair
  // with a tooltip. Series colours come from the fixed --ser-N order.
  import type { ChartSeries } from '../lib/apmon';
  type Series = ChartSeries;

  export let series: Series[] = [];
  export let from = 0;                 // epoch seconds, left edge
  export let to = 0;                   // right edge
  export let fmt: (v: number) => string = (v) => String(Math.round(v));
  export let height = 150;
  export let domain: [number, number] | null = null;   // fixed y range (default: 0..nice max)
  export let step = false;             // draw as steps (counts)
  export let fill = true;              // wash under the line when there is one series
  export let label = '';               // accessible name

  export let pad = 46;                 // room for the y labels

  const PR = 8, PT = 8, PB = 20;
  $: PL = pad;
  let w = 0;

  function niceStep(raw: number): number {
    if (!(raw > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }

  $: all = series.flatMap((s) => s.points.map((p) => p[1]).filter((v): v is number => v != null));
  $: hasData = all.length > 0;
  $: [y0, y1, yStep] = ((): [number, number, number] => {
    if (domain) return [domain[0], domain[1], niceStep((domain[1] - domain[0]) / 3)];
    const max = all.length ? Math.max(...all) : 1;
    const st = niceStep((max || 1) / 3);
    return [0, Math.max(st, Math.ceil(max / st) * st), st];
  })();
  $: yTicks = ((): number[] => {
    const out: number[] = [];
    for (let v = Math.ceil(y0 / yStep) * yStep; v <= y1 + yStep * 1e-6; v += yStep) out.push(+v.toPrecision(12));
    return out;
  })();

  $: ph = height - PT - PB;
  $: pw = Math.max(10, w - PL - PR);
  $: x = (t: number) => PL + ((t - from) / Math.max(1, to - from)) * pw;
  $: y = (v: number) => PT + (1 - (Math.min(y1, Math.max(y0, v)) - y0) / (y1 - y0 || 1)) * ph;

  // time ticks on round local-clock boundaries
  $: xTicks = ((): { t: number; label: string }[] => {
    const span = to - from;
    if (span <= 0 || w <= 0) return [];
    const every = [300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200].find((s) => span / s <= Math.max(2, Math.floor(pw / 70))) ?? 86400;
    const off = new Date(from * 1000).getTimezoneOffset() * 60;
    const out: { t: number; label: string }[] = [];
    for (let t = Math.ceil((from - off) / every) * every + off; t <= to; t += every) {
      const d = new Date(t * 1000);
      out.push({ t, label: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` });
    }
    return out;
  })();

  function path(points: [number, number | null][]): { line: string; area: string } {
    let line = '', area = '', pen = false, startX = 0, lastX = 0, lastY = 0;
    const base = y(y0);
    const close = () => { if (pen) area += `L${lastX.toFixed(1)},${base}L${startX.toFixed(1)},${base}Z`; pen = false; };
    for (const [t, v] of points) {
      if (v == null || t < from) { close(); continue; }
      const px = x(t), py = y(v);
      if (!pen) { line += `M${px.toFixed(1)},${py.toFixed(1)}`; area += `M${px.toFixed(1)},${py.toFixed(1)}`; startX = px; pen = true; }
      else if (step) { const seg = `L${px.toFixed(1)},${lastY.toFixed(1)}L${px.toFixed(1)},${py.toFixed(1)}`; line += seg; area += seg; }
      else { const seg = `L${px.toFixed(1)},${py.toFixed(1)}`; line += seg; area += seg; }
      lastX = px; lastY = py;
    }
    close();
    return { line, area };
  }
  $: drawn = w > 0 ? series.map((s) => ({ s, ...path(s.points) })) : [];

  // ---- hover: nearest sample in time
  let hover: { t: number; px: number; rows: { name: string; slot: number; v: number | null; py: number | null }[] } | null = null;
  let svgEl: SVGSVGElement;
  function move(e: PointerEvent) {
    const b = svgEl.getBoundingClientRect();
    const t = from + ((e.clientX - b.left - PL) / pw) * (to - from);
    let best: number | null = null;
    for (const s of series) for (const p of s.points) {
      if (p[0] < from) continue;
      if (best == null || Math.abs(p[0] - t) < Math.abs(best - t)) best = p[0];
    }
    if (best == null) { hover = null; return; }
    hover = {
      t: best, px: x(best),
      rows: series.map((s) => {
        const p = s.points.find((q) => q[0] === best);
        const v = p ? p[1] : null;
        return { name: s.name, slot: s.slot, v, py: v != null ? y(v) : null };
      })
    };
  }
  const clock = (t: number) => { const d = new Date(t * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  $: tipLeft = hover ? (hover.px > w - 170 ? hover.px - 158 : hover.px + 12) : 0;
</script>

<div class="tc" bind:clientWidth={w} style="height:{height}px">
  {#if w > 0}
    <svg bind:this={svgEl} width={w} {height} role="img" aria-label={label}
      on:pointermove={move} on:pointerleave={() => (hover = null)}>
      {#each yTicks as t}
        <line class="grid" x1={PL} x2={w - PR} y1={y(t)} y2={y(t)} />
        <text class="ylab" x={PL - 8} y={y(t)} dy="0.35em">{fmt(t)}</text>
      {/each}
      {#each xTicks as t}<text class="xlab" x={x(t.t)} y={height - 5}>{t.label}</text>{/each}
      {#each drawn as d}
        {#if fill && series.length === 1 && d.area}<path class="area" style="--c:var(--ser-{d.s.slot})" d={d.area} />{/if}
        {#if d.line}<path class="line" style="--c:var(--ser-{d.s.slot})" d={d.line} />{/if}
      {/each}
      {#if hover}
        <line class="cross" x1={hover.px} x2={hover.px} y1={PT} y2={PT + ph} />
        {#each hover.rows as r}{#if r.py != null}<circle class="dot" style="--c:var(--ser-{r.slot})" cx={hover.px} cy={r.py} r="4" />{/if}{/each}
      {/if}
      {#if !hasData}<text class="empty" x={PL + pw / 2} y={PT + ph / 2}>Collecting data…</text>{/if}
    </svg>
    {#if hover}
      <div class="tt" style="left:{tipLeft}px">
        <div class="tt-t">{clock(hover.t)}</div>
        {#each hover.rows as r}
          <div class="tt-r"><i style="background:var(--ser-{r.slot})"></i><span>{r.name}</span><b>{r.v != null ? fmt(r.v) : '—'}</b></div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .tc { position: relative; width: 100%; }
  svg { display: block; touch-action: pan-y; }
  .grid { stroke: var(--line); stroke-width: 1; }
  .ylab { font-size: 10.5px; fill: var(--muted); text-anchor: end; font-variant-numeric: tabular-nums; }
  .xlab { font-size: 10.5px; fill: var(--muted); text-anchor: middle; font-variant-numeric: tabular-nums; }
  .line { fill: none; stroke: var(--c); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
  .area { fill: var(--c); fill-opacity: .1; stroke: none; }
  .cross { stroke: var(--line-strong); stroke-width: 1; }
  .dot { fill: var(--c); stroke: var(--panel); stroke-width: 2; }
  .empty { font-size: 12px; fill: var(--muted); text-anchor: middle; }
  .tt {
    position: absolute; top: 4px; z-index: 5; min-width: 132px; pointer-events: none;
    background: var(--panel); border: 1px solid var(--line-strong); border-radius: 6px;
    box-shadow: var(--shadow-float); padding: 6px 9px; font-size: 12px;
  }
  .tt-t { color: var(--muted); font-variant-numeric: tabular-nums; margin-bottom: 2px; }
  .tt-r { display: flex; align-items: center; gap: 6px; line-height: 1.6; color: var(--ink-dim); white-space: nowrap; }
  .tt-r i { width: 8px; height: 8px; border-radius: 2px; flex: none; }
  .tt-r b { margin-left: auto; padding-left: 12px; color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
</style>
