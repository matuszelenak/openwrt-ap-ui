<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { getBoard, getSysInfo, type BoardInfo, type SysInfo } from '../lib/net';
  import {
    loadAp, loadClients, loadUplinks, BAND_CLASS, fmtDuration,
    type ApSnapshot, type ApClient, type PortStatus
  } from '../lib/ap';
  import { loadMgmtIfaces, type MgmtIface } from '../lib/mgmt';
  import { go } from '../lib/stores';

  let board: BoardInfo | null = null;
  let sys: SysInfo | null = null;
  let snap: ApSnapshot | null = null;
  let clients: ApClient[] = [];
  let ports: PortStatus[] = [];
  let mgmt: MgmtIface[] = [];
  let error = '';
  let timer: ReturnType<typeof setInterval> | undefined;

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
  });
  onDestroy(() => clearInterval(timer));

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
</script>

<div class="page-head">
  <div>
    <h1 class="model">{board?.model || 'Overview'}</h1>
    <p>{board ? [board.hostname && board.hostname !== 'OpenWrt' ? board.hostname : '', board.firmware].filter(Boolean).join(' · ') : 'Radios, networks and clients at a glance.'}</p>
  </div>
</div>

{#if error && !snap}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={refresh}>Retry</button></div></div>
{:else if !snap}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading status…</div></div>
{:else}
  <div class="tiles">
    <div class="tile">
      <div class="k"><Icon name="i-clients" size={15} /> Clients</div>
      <div class="v">{clients.length}</div>
      <div class="hint">connected now</div>
    </div>
    <div class="tile">
      <div class="k"><Icon name="i-lan" size={15} /> Uplink</div>
      {#if ports.length}
        {#each ports as p}
          <div class="v" class:down={!p.up}>{p.up ? linkSpeed(p.speed).rate : 'No link'}</div>
          <div class="hint">{p.name}{p.up && linkSpeed(p.speed).duplex ? ` · ${linkSpeed(p.speed).duplex}` : ''}</div>
        {/each}
      {:else}
        <div class="v">—</div>
      {/if}
    </div>
    <div class="tile">
      <div class="k"><Icon name="i-clock" size={15} /> Uptime</div>
      <div class="v">{sys ? fmtDuration(sys.uptimeSec) : '—'}</div>
    </div>
    <div class="tile">
      <div class="k"><Icon name="i-cpu" size={15} /> CPU</div>
      <div class="v">{#if sys?.cpuUsedPct != null}{sys.cpuUsedPct}<small>%</small>{:else}—{/if}</div>
      <div class="meter"><i style="width:{sys?.cpuUsedPct ?? 0}%"></i></div>
    </div>
    <div class="tile">
      <div class="k"><Icon name="i-mem" size={15} /> Memory</div>
      <div class="v">{sys?.memUsedPct ?? '…'}<small>%</small></div>
      <div class="meter"><i style="width:{sys?.memUsedPct ?? 0}%"></i></div>
    </div>
  </div>

  <div class="cardgrid" style="margin-bottom:18px">
    {#each snap.radios as r}
      <button class="gcard linkcard" class:off={r.disabled || !r.up} on:click={() => go('radios')}>
        <div class="gc-top">
          <b><span class="bandchip {BAND_CLASS[r.band]}">{r.bandLabel}</span> {r.hardware || r.id}</b>
          <span class="statechip {r.disabled ? 'st-paused' : r.up ? 'st-ok' : 'st-sched'}">{r.disabled ? 'off' : r.up ? 'on' : 'starting'}</span>
        </div>
        <div class="kv"><span class="l">Channel</span><span class="r">{r.liveChannel ?? r.channel}{r.channel === 'auto' ? ' (auto)' : ''}</span></div>
        <div class="kv"><span class="l">Width</span><span class="r">{r.htmode || '—'}</span></div>
        <div class="kv"><span class="l">TX power</span><span class="r">{r.liveTxpower != null ? `${r.liveTxpower} dBm` : '—'}</span></div>
        <div class="kv"><span class="l">Clients</span><span class="r">{radioClients(r.ifnames)}</span></div>
      </button>
    {/each}
    <button class="gcard linkcard" on:click={() => go('mgmt')}>
      <div class="gc-top"><b>Management</b><Icon name="i-lan" size={16} /></div>
      {#each mgmt as m}
        <div class="kv"><span class="l">{m.cfg.iface} ({m.cfg.proto})</span><span class="r">{m.live.ip ?? '—'}{m.live.prefix != null ? `/${m.live.prefix}` : ''}</span></div>
        <div class="kv"><span class="l">Gateway</span><span class="r">{m.live.gateway ?? '—'}</span></div>
      {/each}
      {#if !mgmt.length}<div class="hint">No interface with an address.</div>{/if}
    </button>
  </div>

  <div class="panel">
    <div class="panel-h"><h2>SSIDs</h2><span class="sub">{snap.ssids.length} configured</span></div>
    <div style="overflow-x:auto">
      <table class="clients">
        <thead><tr><th>Name</th><th>Network</th><th>Security</th><th>Bands</th><th style="text-align:right">Clients</th></tr></thead>
        <tbody>
          {#each snap.ssids as s (s.key)}
            <tr class:offline={!s.enabled} class="rowlink" on:click={() => go('ssids')}>
              <td>
                <b>{s.ssid}</b>
                {#if !s.enabled}<span class="statechip st-paused">off</span>{/if}
                {#if s.hidden}<span class="statechip st-sched">hidden</span>{/if}
                {#if s.isolate}<span class="statechip st-sched">isolated</span>{/if}
              </td>
              <td><span class="chip">{netLabel(s.network)}</span> <span class="hint mono">{s.network}</span></td>
              <td>{encLabel(s.encryption)}</td>
              <td>{#each s.members as m}<span class="bandchip {BAND_CLASS[m.band]}" style="margin-right:4px">{m.band === '24' ? '2.4' : m.band}</span>{/each}</td>
              <td style="text-align:right" class="mono">{s.members.reduce((n, m) => n + (perIf[m.ifname] ?? 0), 0)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>
{/if}

<style>
  .page-head h1.model { font-size: 30px; letter-spacing: -.5px; }
  .tile .v { white-space: nowrap; }
  .tile .v.down { color: var(--crit); }
  .tile .hint { margin-top: 2px; }
  .linkcard { text-align: left; cursor: pointer; font: inherit; color: inherit; }
  .linkcard:hover { border-color: var(--accent); }
  .rowlink { cursor: pointer; }
  .rowlink:hover td { background: var(--panel-2); }
  td .statechip { margin-left: 6px; }
</style>
