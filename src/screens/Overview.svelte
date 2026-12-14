<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { getBoard, getSysInfo, type BoardInfo, type SysInfo } from '../lib/net';
  import {
    loadAp, loadClients, loadUplinks, BAND_CLASS, fmtDuration, fmtBytes, type Radio,
    type ApSnapshot, type ApClient, type PortStatus
  } from '../lib/ap';
  import { loadMgmtIfaces, type MgmtIface } from '../lib/mgmt';
  import { go } from '../lib/stores';
  import TimeChart from '../components/TimeChart.svelte';
  import { loadHistory, loadLldp, bucket, type History, type LldpNeighbor, type ChartSeries } from '../lib/apmon';

  let board: BoardInfo | null = null;
  let sys: SysInfo | null = null;
  let snap: ApSnapshot | null = null;
  let clients: ApClient[] = [];
  let ports: PortStatus[] = [];
  let mgmt: MgmtIface[] = [];
  let error = '';
  let timer: ReturnType<typeof setInterval> | undefined;

  // ---- activity history (apmon service)
  let hist: History | null = null;
  let histTried = false;
  let neighbor: LldpNeighbor | null = null;
  let range = 6;                       // hours shown
  let htimer: ReturnType<typeof setInterval> | undefined;
  async function refreshHistory() { hist = await loadHistory(); histTried = true; }

  const BAND_NAME: Record<string, string> = { '24': '2.4 GHz', '5': '5 GHz', '6': '6 GHz' };
  const BAND_SLOT: Record<string, number> = { '5': 1, '24': 2, '6': 3 };
  $: hFrom = hist ? hist.now - range * 3600 : 0;
  const perBand = (h: History, prefix: string, from: number): ChartSeries[] =>
    ['5', '24', '6'].filter((b) => h.cols[prefix + b])
      .map((b) => ({ name: BAND_NAME[b], slot: BAND_SLOT[b], points: bucket(h.t, h.cols[prefix + b], from) }));
  $: clientSeries = hist ? perBand(hist, 'c_', hFrom) : [];
  $: busySeries = hist ? perBand(hist, 'b_', hFrom) : [];
  const bits = (v: (number | null)[] | undefined) => (v ?? []).map((x) => (x == null ? null : x * 8));
  $: rateSeries = hist ? [
    { name: 'Down', slot: 1, points: bucket(hist.t, bits(hist.cols.rx), hFrom) },
    { name: 'Up', slot: 3, points: bucket(hist.t, bits(hist.cols.tx), hFrom) }
  ] as ChartSeries[] : [];
  const fmtBps = (v: number) => v >= 1e9 ? `${+(v / 1e9).toFixed(2)} Gbit/s` : v >= 1e6 ? `${+(v / 1e6).toFixed(1)} Mbit/s` : v >= 1e3 ? `${Math.round(v / 1e3)} kbit/s` : `${Math.round(v)} bit/s`;

  async function refresh() {
    try {
      const s = await loadAp();
      const [c, si, p] = await Promise.all([
        loadClients(s).catch(() => [] as ApClient[]),
        getSysInfo().catch(() => null),
        loadUplinks().catch(() => [] as PortStatus[])
      ]);
      snap = s; clients = c; sys = si; ports = p; error = '';
    } catch {
      error = 'Could not read the access point status.';
    }
  }
  onMount(() => {
    getBoard().then((b) => (board = b)).catch(() => {});
    loadMgmtIfaces().then((m) => (mgmt = m)).catch(() => {});
    // CPU % needs two /proc/stat samples: take the second one quickly.
    refresh().then(() => setTimeout(refresh, 1500));
    timer = setInterval(refresh, 10000);
    refreshHistory();
    htimer = setInterval(refreshHistory, 60000);
    loadLldp().then((l) => (neighbor = l?.neighbors.find((n) => n.name || n.port_id) ?? null));
  });
  onDestroy(() => { clearInterval(timer); clearInterval(htimer); });

  const encLabel = (e: string) =>
    e === 'none' ? 'Open' : e.startsWith('sae-mixed') ? 'WPA2/WPA3' : e.startsWith('sae') ? 'WPA3' : e.startsWith('psk-mixed') ? 'WPA/WPA2' : e.startsWith('psk') ? 'WPA2' : e;
  const netLabel = (id: string) => {
    const n = snap?.networks.find((x) => x.id === id);
    return n?.vlan != null ? `VLAN ${n.vlan}` : id || '—';
  };
  $: perIf = clients.reduce<Record<string, number>>((m, c) => ((m[c.ifname] = (m[c.ifname] ?? 0) + 1), m), {});
  // "1000F" -> 1 Gbit/s, full duplex
  function linkSpeed(sp: string): { rate: string; duplex: string } {
    const m = /^(\d+)([FH])?$/.exec(sp || '');
    if (!m) return { rate: sp || 'Up', duplex: '' };
    const mb = Number(m[1]);
    return { rate: mb >= 1000 ? `${mb / 1000} Gbit/s` : `${mb} Mbit/s`, duplex: m[2] === 'H' ? 'half duplex' : m[2] === 'F' ? 'full duplex' : '' };
  }
  const radioClients = (ifnames: string[]) => ifnames.reduce((n, i) => n + (perIf[i] ?? 0), 0);

  // UniFi-style width strip: every width the band has, the configured one
  // highlighted, the ones this radio cannot do dimmed.
  const widthsOf = (r: Radio) => (r.band === '24' ? [20, 40] : [20, 40, 80, 160]);
  const widthNum = (h: string) => Number(/(\d+)/.exec(h || '')?.[1] ?? 0);
  const canDo = (r: Radio, w: number) => !r.htmodes.length || r.htmodes.some((h) => widthNum(h) === w);

  $: topClients = [...clients].sort((a, b) => b.rxBytes + b.txBytes - (a.rxBytes + a.txBytes)).slice(0, 8);
  $: fwShort = (board?.firmware ?? '').replace(/\s+r\d+-\w+$/, '');
  $: m0 = mgmt[0];
  const initials = (c: ApClient) => (c.name || c.mac).replace(/[^A-Za-z0-9]/g, '').slice(0, 2);
</script>

{#if error && !snap}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={refresh}>Retry</button></div></div>
{:else if !snap}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading status…</div></div>
{:else}
  <div class="ovwrap"><div class="ov">
    <aside class="panel dev">
      <div class="dev-h">
        <h1>{board?.model || 'Access point'}</h1>
        <div class="dev-st"><span class="dot"></span> Online{board?.hostname && board.hostname !== 'OpenWrt' ? ` · ${board.hostname}` : ''}</div>
      </div>
      <div class="dev-b">
        <div class="kv"><span class="l">Management IP</span><span class="r">{m0?.live.ip ?? '—'}</span></div>
        <div class="kv"><span class="l">Gateway</span><span class="r">{m0?.live.gateway ?? '—'}</span></div>
        {#each ports as p}
          <div class="kv"><span class="l">Uplink ({p.name})</span><span class="r" class:bad={!p.up}>{p.up ? linkSpeed(p.speed).rate : 'No link'}{p.up && linkSpeed(p.speed).duplex === 'half duplex' ? ' · half duplex' : ''}</span></div>
        {/each}
        {#if neighbor}
          <div class="kv"><span class="l">Plugged into</span><span class="r" title={neighbor.descr ?? ''}>{neighbor.name ?? 'switch'}{neighbor.port_id ? ` · ${neighbor.port_id}` : ''}</span></div>
        {/if}
        <div class="kv"><span class="l">Uptime</span><span class="r">{sys ? fmtDuration(sys.uptimeSec) : '—'}</span></div>
        <div class="kv"><span class="l">Clients</span><span class="r">{clients.length}</span></div>
        <div class="kv"><span class="l">Firmware</span><span class="r" title={board?.firmware}>{fwShort || '—'}</span></div>
      </div>
      <div class="dev-b load">
        <div class="kv"><span class="l">CPU</span><span class="r">{sys?.cpuUsedPct != null ? `${sys.cpuUsedPct}%` : '—'}</span></div>
        <div class="meter"><i style="width:{sys?.cpuUsedPct ?? 0}%"></i></div>
        <div class="kv" style="margin-top:8px"><span class="l">Memory</span><span class="r">{sys?.memUsedPct != null ? `${sys.memUsedPct}%` : '—'}</span></div>
        <div class="meter"><i style="width:{sys?.memUsedPct ?? 0}%"></i></div>
      </div>
    </aside>

    <div class="ov-main">
      {#if hist}
        <section class="panel">
          <div class="panel-h"><h2>Activity</h2>
            <div class="seg sm" role="tablist" style="margin-left:auto">
              {#each [1, 6, 24] as h}<button class:active={range === h} on:click={() => (range = h)}>{h} h</button>{/each}
            </div>
          </div>
          <div class="charts">
            <figure>
              <figcaption><b>Clients</b>{#each clientSeries as s}<span class="lg"><i style="background:var(--ser-{s.slot})"></i>{s.name}</span>{/each}</figcaption>
              <TimeChart series={clientSeries} from={hFrom} to={hist.now} step label="Connected clients per band" pad={30} />
            </figure>
            <figure>
              <figcaption><b>Throughput</b>{#each rateSeries as s}<span class="lg"><i style="background:var(--ser-{s.slot})"></i>{s.name}</span>{/each}</figcaption>
              <TimeChart series={rateSeries} from={hFrom} to={hist.now} fmt={fmtBps} label="Traffic through the uplink port" pad={70} />
            </figure>
            <figure>
              <figcaption><b>Air busy</b>{#each busySeries as s}<span class="lg"><i style="background:var(--ser-{s.slot})"></i>{s.name}</span>{/each}</figcaption>
              <TimeChart series={busySeries} from={hFrom} to={hist.now} domain={[0, 100]} fmt={(v) => `${Math.round(v)}%`} label="Share of time the channel was in use" pad={38} />
            </figure>
          </div>
        </section>
      {:else if histTried}
        <section class="panel"><div class="panel-b hint">History graphs need the <span class="mono">apmon</span> service on the AP. Run <span class="mono">scripts/deploy-ap.sh</span> to install it.</div></section>
      {/if}

      <section class="panel">
        <div class="panel-h"><h2>Radios</h2><button class="more" on:click={() => go('radios')}>Settings <span aria-hidden="true">›</span></button></div>
        <div class="radios">
          {#each snap.radios as r}
            <div class="radio" class:off={r.disabled || !r.up}>
              <div class="rh">
                <span class="bandchip {BAND_CLASS[r.band]}">{r.bandLabel}</span>
                <b>{r.hardware || r.id}</b>
                {#if r.disabled}<span class="statechip st-paused">Off</span>{:else if !r.up}<span class="statechip st-sched">Starting</span>{/if}
              </div>
              <div class="kv"><span class="l">Channel</span><span class="r">{r.liveChannel ?? r.channel}{r.channel === 'auto' ? ' (auto)' : ''}</span></div>
              <div class="kv"><span class="l">TX power</span><span class="r">{r.liveTxpower != null ? `${r.liveTxpower} dBm` : '—'}</span></div>
              <div class="kv"><span class="l">Clients</span><span class="r">{radioClients(r.ifnames)}</span></div>
              <div class="kv"><span class="l">Channel width (MHz)</span></div>
              <div class="widths">
                {#each widthsOf(r) as w}
                  <span class:cur={widthNum(r.htmode) === w} class:na={!canDo(r, w)} title={!canDo(r, w) ? 'Not available on this radio' : ''}>{w}</span>
                {/each}
              </div>
            </div>
          {/each}
        </div>
      </section>

      <section class="panel">
        <div class="panel-h"><h2>SSIDs</h2><span class="sub">{snap.ssids.length} configured</span><button class="more" on:click={() => go('ssids')}>Manage <span aria-hidden="true">›</span></button></div>
        <div style="overflow-x:auto">
          <table class="clients">
            <thead><tr><th>Name</th><th>Network</th><th>Security</th><th>Bands</th><th style="text-align:right">Clients</th></tr></thead>
            <tbody>
              {#each snap.ssids as s (s.key)}
                <tr class:offline={!s.enabled} class="rowlink" on:click={() => go('ssids')}>
                  <td>
                    <span class="sname">{s.ssid}</span>
                    {#if !s.enabled}<span class="statechip st-paused">Off</span>{/if}
                    {#if s.hidden}<span class="statechip st-sched">Hidden</span>{/if}
                    {#if s.isolate}<span class="statechip st-sched">Isolated</span>{/if}
                  </td>
                  <td>{netLabel(s.network)} <span class="hint">· {s.network}</span></td>
                  <td>{encLabel(s.encryption)}</td>
                  <td>{#each s.members as m}<span class="bandchip {BAND_CLASS[m.band]}" style="margin-right:4px">{m.band === '24' ? '2.4' : m.band}</span>{/each}</td>
                  <td style="text-align:right" class="mono">{s.members.reduce((n, m) => n + (perIf[m.ifname] ?? 0), 0)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-h"><h2>Top clients</h2><span class="sub">by traffic since connecting</span><button class="more" on:click={() => go('clients')}>All clients <span aria-hidden="true">›</span></button></div>
        {#if topClients.length}
          <div class="top">
            {#each topClients as c (c.mac)}
              <button class="tc" on:click={() => go('clients')} title={`${c.name || c.mac} · ${c.ssid} · ${fmtBytes(c.rxBytes + c.txBytes)}`}>
                <span class="tci {BAND_CLASS[c.band]}">{initials(c)}</span>
                <span class="tcn">{c.name || c.mac}</span>
                <span class="tcs">{fmtBytes(c.rxBytes + c.txBytes)}</span>
              </button>
            {/each}
          </div>
        {:else}
          <div class="panel-b hint">No clients connected.</div>
        {/if}
      </section>
    </div>
  </div></div>
{/if}

<style>
  .ovwrap { container-type: inline-size; }
  .ov { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; align-items: start; }
  .ov-main { display: grid; gap: 16px; min-width: 0; }
  .dev-h { padding: 16px 16px 12px; border-bottom: 1px solid var(--line-soft); }
  .dev-h h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -.2px; }
  .dev-st { display: flex; align-items: center; gap: 7px; margin-top: 4px; font-size: 12.5px; color: var(--good); }
  .dev-b { padding: 10px 16px; }
  .dev-b.load { border-top: 1px solid var(--line-soft); padding-bottom: 16px; }
  .dev-b .meter { margin-top: 4px; }
  .r.bad { color: var(--crit); }

  .more { margin-left: auto; border: 0; background: none; color: var(--accent); font: inherit; font-size: 13px; cursor: pointer; padding: 4px 0; }
  .panel-h .sub + .more { margin-left: 16px; }
  .more:hover { text-decoration: underline; }

  .radios { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
  .radio { padding: 12px 16px 16px; }
  .radio + .radio { border-left: 1px solid var(--line-soft); }
  .radio.off { opacity: .6; }
  .rh { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .rh b { font-weight: 500; }
  .widths { display: flex; gap: 4px; margin-top: 2px; }
  .widths span { min-width: 44px; text-align: center; font-size: 12px; line-height: 24px; border-radius: var(--r-ctl); color: var(--ink-dim); background: var(--panel-2); font-variant-numeric: tabular-nums; }
  .widths .cur { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
  .widths .na { background: none; color: var(--muted); opacity: .5; text-decoration: line-through; }

  .charts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 20px; padding: 12px 16px 14px; }
  .charts figure { margin: 0; min-width: 0; }
  .charts figcaption { display: flex; align-items: center; gap: 12px; font-size: 12px; color: var(--ink-dim); margin-bottom: 6px; min-height: 18px; }
  .charts figcaption b { font-weight: 600; color: var(--ink); font-size: 13px; margin-right: auto; }
  .lg { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
  .lg i { width: 8px; height: 8px; border-radius: 2px; }
  @container (max-width: 1100px) { .charts { grid-template-columns: minmax(0, 1fr); } }

  .sname { font-weight: 500; }
  .rowlink { cursor: pointer; }
  tr.offline td { color: var(--muted); }

  .top { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 4px; padding: 12px; }
  .tc { display: flex; flex-direction: column; align-items: center; gap: 5px; padding: 8px 4px; border: 0; background: none; border-radius: var(--radius-sm); cursor: pointer; color: inherit; font: inherit; min-width: 0; }
  .tc:hover { background: var(--panel-2); }
  .tci { width: 36px; height: 36px; border-radius: var(--radius-sm); display: grid; place-items: center; font-size: 12px; font-weight: 600; text-transform: uppercase; padding: 0; }
  .tcn { font-size: 12px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tcs { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }

  @container (max-width: 860px) { .ov { grid-template-columns: minmax(0, 1fr); } }
  @container (max-width: 560px) { .radio + .radio { border-left: 0; border-top: 1px solid var(--line-soft); } }
</style>
