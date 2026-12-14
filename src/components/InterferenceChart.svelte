<script lang="ts">
  // Channel interference graph: every network heard in a scan drawn as a
  // trapezoid over the block of spectrum it occupies, as high as its signal.
  // The radio's own block is shaded; per-channel air busy sits under the axis.
  import type { Band, Neighbour } from '../lib/ap';

  export let nets: Neighbour[] = [];
  export let band: Band = '24';
  export let channels: number[] = [];           // channels the radio can use
  export let own: { center: number; width: number } | null = null;
  export let mine: number | null = null;          // the radio's primary channel
  export let busy: Record<number, number | null> = {};
  export let slotOf: (n: Neighbour) => number | null = () => null; // 1..8 or null (grey)
  export let keyOf: (n: Neighbour) => string = (n) => n.bssid;
  export let hl: string | null = null;            // highlighted group (bindable)

  const FLOOR = -100;
  let w = 0;

  $: step = band === '24' ? 1 : 4;
  $: chs = (channels.length ? channels : [...new Set(nets.map((n) => n.channel))]).filter((c) => c > 0).sort((a, b) => a - b);

  // Contiguous runs of channels become segments; gaps between the 5 GHz
  // sub-bands are collapsed so the graph does not waste half its width.
  interface Seg { lo: number; hi: number; x0: number; k: number; }
  const PAD_R = 10, GAP = 18, PT = 14, PH = 240;
  $: compact = w < 560;
  $: PAD_L = compact ? 34 : 46;
  $: segs = ((): Seg[] => {
    if (!chs.length || w <= 0) return [];
    const runs: [number, number][] = [];
    for (const c of chs) {
      const last = runs[runs.length - 1];
      if (last && c - last[1] <= step + 1) last[1] = c; else runs.push([c, c]);
    }
    const doms = runs.map(([a, b]) => [a - 2, b + 2] as [number, number]); // ±10 MHz around the outer channels
    const total = doms.reduce((s, [a, b]) => s + (b - a), 0);
    const avail = Math.max(120, w - PAD_L - PAD_R - GAP * (doms.length - 1));
    let x = PAD_L;
    return doms.map(([lo, hi]) => { const k = avail / total; const s = { lo, hi, x0: x, k }; x += (hi - lo) * k + GAP; return s; });
  })();
  const segFor = (u: number) => segs.reduce((best, s) => {
    const d = u < s.lo ? s.lo - u : u > s.hi ? u - s.hi : 0;
    const bd = u < best.lo ? best.lo - u : u > best.hi ? u - best.hi : 0;
    return d < bd ? s : best;
  }, segs[0]);
  const xIn = (s: Seg, u: number) => s.x0 + (Math.min(s.hi, Math.max(s.lo, u)) - s.lo) * s.k;

  // dBm scale: -100 at the bottom, at least -20 at the top
  $: strongest = nets.length ? Math.max(...nets.map((n) => n.signal)) : -60;
  $: rawTop = Math.min(0, Math.max(-40, Math.ceil((strongest + 8) / 10) * 10));
  $: yStep = rawTop - FLOOR > 90 ? 20 : 10;
  $: top = FLOOR + Math.ceil((rawTop - FLOOR) / yStep) * yStep;
  $: yTicks = Array.from({ length: Math.floor((top - FLOOR) / yStep) + 1 }, (_, i) => FLOOR + i * yStep);
  $: y = (dbm: number) => PT + ((top - Math.max(FLOOR, Math.min(top, dbm))) / (top - FLOOR)) * PH;

  interface Shape { n: Neighbour; key: string; slot: number | null; x1: number; x2: number; x3: number; x4: number; yt: number; d: string; }
  $: shapes = ((): Shape[] => {
    if (!segs.length) return [];
    const yb = y(FLOOR);
    return nets.map((n) => {
      const hw = n.width / 10;               // half the block, in 5 MHz channel units
      const s = segFor(n.center);
      const x1 = xIn(s, n.center - hw), x2 = xIn(s, n.center - hw + 1), x3 = xIn(s, n.center + hw - 1), x4 = xIn(s, n.center + hw);
      const yt = y(Math.max(n.signal, FLOOR + 2));
      return { n, key: keyOf(n), slot: slotOf(n), x1, x2, x3, x4, yt, d: `M${x1},${yb}L${x2},${yt}L${x3},${yt}L${x4},${yb}Z` };
    }).sort((a, b) => (a.slot == null ? 0 : 1) - (b.slot == null ? 0 : 1) || a.n.signal - b.n.signal);
  })();

  $: ownBox = own && segs.length ? (() => {
    const s = segFor(own.center), hw = own.width / 10;
    return { x: xIn(s, own.center - hw), w: xIn(s, own.center + hw) - xIn(s, own.center - hw) };
  })() : null;

  // channel labels: every 20 MHz channel; thin them out when crowded
  $: tickEvery = segs.length && segs[0].k * step < 24 ? 2 : 1;
  $: xTicks = !segs.length ? [] : chs.map((c, i) => ({ c, x: xIn(segFor(c), c), show: i % tickEvery === 0 || c === mine }));

  $: yAxis = PT + PH;
  $: busyY = yAxis + 24;
  $: hasBusy = chs.some((c) => busy[c] != null);
  $: height = busyY + (hasBusy ? 22 : 0) + 22;
  $: cellW = Math.max(4, (segs[0]?.k ?? 10) * step - 2);

  // ---- hover --------------------------------------------------------------
  let tip: { s: Shape; x: number; y: number } | null = null;
  let svgEl: SVGSVGElement;
  const topAt = (s: Shape, px: number) =>
    px < s.x2 ? s.yt + (y(FLOOR) - s.yt) * ((s.x2 - px) / Math.max(1, s.x2 - s.x1))
    : px > s.x3 ? s.yt + (y(FLOOR) - s.yt) * ((px - s.x3) / Math.max(1, s.x4 - s.x3))
    : s.yt;
  function move(e: PointerEvent) {
    const b = svgEl.getBoundingClientRect();
    const px = e.clientX - b.left, py = e.clientY - b.top;
    let best: Shape | null = null, bd = Infinity;
    if (py <= yAxis + 2) for (const s of shapes) {
      if (px < s.x1 || px > s.x4) continue;
      const t = topAt(s, px);
      if (py < t - 12) continue;              // well above this one
      const d = Math.abs(py - t);
      if (d < bd) { bd = d; best = s; }
    }
    tip = best ? { s: best, x: px, y: py } : null;
    hl = best ? best.key : null;
  }
  function leave() { tip = null; hl = null; }

  const fmtW = (n: Neighbour) => {
    if (n.width === 20) return '20 MHz';
    const hw = n.width / 10 - 2;               // outermost 20 MHz channels
    return `${n.width} MHz (${n.center - hw}–${n.center + hw})`;
  };
  $: tipLeft = tip ? Math.min(Math.max(8, tip.x + 14), w - 268) : 0;
  $: tipTop = tip ? (tip.y > 110 ? tip.y - 96 : tip.y + 16) : 0;
</script>

<div class="ic" bind:clientWidth={w}>
  {#if w > 0 && segs.length}
    <svg bind:this={svgEl} width={w} {height} role="img" aria-label="Signal of nearby networks across channels"
      on:pointermove={move} on:pointerleave={leave} class:hasHl={hl != null}>
      <!-- y grid + labels -->
      {#each yTicks as t}
        <line class="grid" x1={PAD_L} x2={w - PAD_R} y1={y(t)} y2={y(t)} />
        <text class="ylab" x={PAD_L - 8} y={y(t)} dy="0.35em">{t}{compact && t !== top ? '' : ' dBm'}</text>
      {/each}
      <!-- vertical channel grid, per segment -->
      {#each xTicks as t}<line class="vgrid" x1={t.x} x2={t.x} y1={PT} y2={yAxis} />{/each}

      {#if ownBox}
        <rect class="own" x={ownBox.x} y={PT} width={ownBox.w} height={PH} />
        <line class="ownedge" x1={ownBox.x} x2={ownBox.x} y1={PT} y2={yAxis} />
        <line class="ownedge" x1={ownBox.x + ownBox.w} x2={ownBox.x + ownBox.w} y1={PT} y2={yAxis} />
        <text class="ownlab" x={ownBox.x + ownBox.w / 2} y={PT + 14}>This AP</text>
      {/if}

      {#each shapes as s (s.n.bssid)}
        <path class="net" class:grey={s.slot == null} class:on={hl === s.key} class:tipped={tip?.s === s}
          style={s.slot != null ? `--c:var(--ser-${s.slot})` : ''} d={s.d} />
      {/each}

      <!-- x axis -->
      {#each segs as s}<line class="axis" x1={s.x0} x2={s.x0 + (s.hi - s.lo) * s.k} y1={yAxis} y2={yAxis} />{/each}
      {#each xTicks as t}
        {#if t.show}<text class="xlab" class:mine={t.c === mine} x={t.x} y={yAxis + 15}>{t.c}</text>{/if}
      {/each}

      {#if hasBusy}
        <text class="ylab" x={PAD_L - 8} y={busyY + 9} dy="0.35em">Busy</text>
        {#each chs as c}
          {@const v = busy[c]}
          <g>
            <title>Channel {c}: {v == null ? 'no reading' : `air busy ${v}%`}</title>
            <rect class="cell" class:none={v == null} x={xIn(segFor(c), c) - cellW / 2} y={busyY} width={cellW} height={18} rx="3"
              style={v != null ? `fill-opacity:${0.08 + (v / 100) * 0.85}` : ''} />
            {#if v != null && cellW >= 18}<text class="cellv" class:inv={v >= 45} x={xIn(segFor(c), c)} y={busyY + 9} dy="0.35em">{v}</text>{/if}
          </g>
        {/each}
      {/if}
      <text class="xcap" x={PAD_L + (w - PAD_L - PAD_R) / 2} y={height - 4}>Channel</text>
    </svg>

    {#if tip}
      <div class="tt" style="left:{tipLeft}px;top:{tipTop}px">
        <div class="tt-h">
          {#if tip.s.slot != null}<i style="background:var(--ser-{tip.s.slot})"></i>{:else}<i class="g"></i>{/if}
          <b>{tip.s.n.ssid || '(hidden network)'}</b>
        </div>
        <div><span>Signal</span>{tip.s.n.signal} dBm</div>
        <div><span>Channel</span>{tip.s.n.channel}</div>
        <div><span>Width</span>{fmtW(tip.s.n)}</div>
        <div><span>Security</span>{tip.s.n.security}</div>
        <div class="mono"><span>BSSID</span>{tip.s.n.bssid}</div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .ic {
    position: relative; width: 100%;
  }
  svg { display: block; overflow: visible; touch-action: pan-y; }
  .grid { stroke: var(--line); stroke-width: 1; }
  .vgrid { stroke: var(--line); stroke-width: 1; opacity: .5; }
  .axis { stroke: var(--line-strong); stroke-width: 1; }
  .ylab { font-size: 10.5px; fill: var(--muted); text-anchor: end; font-variant-numeric: tabular-nums; }
  .xlab { font-size: 11px; fill: var(--ink-dim); text-anchor: middle; font-variant-numeric: tabular-nums; }
  .xlab.mine { fill: var(--accent); font-weight: 600; }
  .xcap { font-size: 11px; fill: var(--muted); text-anchor: middle; }

  .own { fill: var(--accent); fill-opacity: .06; }
  .ownedge { stroke: var(--accent); stroke-width: 1; stroke-dasharray: 3 3; opacity: .7; }
  .ownlab { font-size: 10.5px; font-weight: 600; fill: var(--accent); text-anchor: middle; }

  .net {
    fill: var(--c); fill-opacity: .1; stroke: var(--c); stroke-width: 1.5; stroke-linejoin: round;
    paint-order: stroke; transition: fill-opacity .12s, stroke-opacity .12s, opacity .12s;
  }
  .net.grey { --c: var(--muted); fill-opacity: .035; stroke-opacity: .45; stroke-width: 1; }
  .hasHl .net { opacity: .22; }
  .hasHl .net.on { opacity: 1; fill-opacity: .24; stroke-width: 2.25; stroke-opacity: 1; }
  .net.tipped { fill-opacity: .3; }

  .cell { fill: var(--accent); }
  .cell.none { fill: var(--line); fill-opacity: .6; }
  .cellv { font-size: 10px; text-anchor: middle; fill: var(--ink-dim); font-variant-numeric: tabular-nums; pointer-events: none; }
  .cellv.inv { fill: #fff; }

  .tt {
    position: absolute; z-index: 5; width: max-content; max-width: 260px; pointer-events: none;
    background: var(--panel); border: 1px solid var(--line-strong); border-radius: 6px;
    box-shadow: var(--shadow-float); padding: 8px 10px; font-size: 12px; color: var(--ink);
  }
  .tt-h { display: flex; align-items: center; gap: 7px; margin-bottom: 5px; min-width: 0; }
  .tt-h b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .tt-h i { flex: none; width: 10px; height: 10px; border-radius: 2px; }
  .tt-h i.g { background: var(--muted); opacity: .6; }
  .tt div:not(.tt-h) { display: flex; gap: 8px; line-height: 1.6; color: var(--ink-dim); white-space: nowrap; }
  .tt span { width: 58px; flex: none; color: var(--muted); }
  .tt .mono { font-variant-numeric: tabular-nums; }
</style>
