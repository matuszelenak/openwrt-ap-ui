<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import Help from '../components/Help.svelte';
  import {
    loadAp, loadClients, disconnectClient, fmtRate, fmtDuration, fmtBytes, signalBars, BAND_CLASS,
    type ApSnapshot, type ApClient
  } from '../lib/ap';
  import { toast } from '../lib/toast';

  let snap: ApSnapshot | null = null;
  let clients: ApClient[] = [];
  let error = '';
  let filter = '';
  let busy = '';
  let timer: ReturnType<typeof setInterval> | undefined;

  async function refresh() {
    try {
      if (!snap) snap = await loadAp();
      clients = await loadClients(snap);
      error = '';
    } catch {
      error = 'Could not read the client list.';
    }
  }
  onMount(() => { refresh(); timer = setInterval(refresh, 5000); });
  onDestroy(() => clearInterval(timer));

  async function kick(c: ApClient) {
    if (!confirm(`Disconnect ${c.mac} from “${c.ssid}”? It may reconnect right away.`)) return;
    busy = c.mac;
    try { await disconnectClient(c.ifname, c.mac); toast(`Disconnected ${c.mac}`); await refresh(); }
    catch (e) { toast(`Could not disconnect: ${(e as Error).message}`); }
    finally { busy = ''; }
  }

  $: q = filter.trim().toLowerCase();
  $: shown = q ? clients.filter((c) => [c.mac, c.ip, c.ssid, c.network].some((x) => x.toLowerCase().includes(q))) : clients;
  $: groups = (snap?.ssids ?? [])
    .map((s) => ({ s, rows: shown.filter((c) => c.ssid === s.ssid && c.network === s.network).sort((a, b) => b.signal - a.signal) }))
    .filter((g) => g.rows.length || !q);
  const vlanOf = (id: string) => snap?.networks.find((n) => n.id === id)?.vlan;
</script>

<div class="page-head">
  <div><div class="breadcrumb">Access Point</div><h1>Clients</h1><p>Devices associated right now, per SSID. Refreshes every 5 seconds.</p></div>
  <input class="tsearch" type="search" placeholder="Filter by MAC, IP, SSID…" bind:value={filter} />
</div>

{#if error && !clients.length}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={refresh}>Retry</button></div></div>
{:else if !snap}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading clients…</div></div>
{:else}
  {#each groups as { s, rows } (s.key)}
    <div class="panel">
      <div class="panel-h">
        <h2>{s.ssid}</h2>
        <span class="sub">{s.network}{vlanOf(s.network) != null ? ` · VLAN ${vlanOf(s.network)}` : ''} · {rows.length} {rows.length === 1 ? 'client' : 'clients'}</span>
      </div>
      {#if rows.length}
        <div style="overflow-x:auto">
          <table class="clients">
            <thead>
              <tr>
                <th>Device</th>
                <th>Band</th>
                <th>Signal</th>
                <th>To client<Help text="The AP's current transmit rate to this device (PHY rate, not throughput)." /></th>
                <th>From client</th>
                <th>Connected</th>
                <th>Traffic<Help text="Bytes sent to / received from this device since it associated." /></th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {#each rows as c (c.ifname + c.mac)}
                <tr>
                  <td>
                    <b class="mono">{c.mac}</b>
                    {#if c.randomMac}<span class="statechip st-sched" title="Locally administered (randomized/private) MAC">private MAC</span>{/if}
                    {#if c.ip}<div class="hint mono">{c.ip}</div>{/if}
                  </td>
                  <td><span class="bandchip {BAND_CLASS[c.band]}">{c.band === '24' ? '2.4' : c.band} GHz</span><div class="hint mono">{c.ifname}</div></td>
                  <td class="mono"><span class="bars b{signalBars(c.signal)}"><i></i><i></i><i></i><i></i></span> {c.signal ? `${c.signal} dBm` : '—'}</td>
                  <td class="mono">{fmtRate(c.txKbps)}<div class="hint">{[c.txMhz ? `${c.txMhz} MHz` : '', c.txDesc].filter(Boolean).join(' · ')}</div></td>
                  <td class="mono">{fmtRate(c.rxKbps)}</td>
                  <td class="mono">{fmtDuration(c.connectedSec)}</td>
                  <td class="mono">↓ {fmtBytes(c.txBytes)}<div class="hint">↑ {fmtBytes(c.rxBytes)}</div></td>
                  <td style="text-align:right"><button class="btn sm" on:click={() => kick(c)} disabled={busy === c.mac}>Disconnect</button></td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <div class="panel-b hint">Nobody connected.</div>
      {/if}
    </div>
  {/each}
  <p class="hint" style="max-width:780px">IP addresses only appear for devices on the AP's own management subnet; on the other VLANs the AP only bridges traffic, so your router's DHCP leases are the place to look them up.</p>
{/if}

<style>
  .page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
  .tsearch { min-width: 240px; }
  td .statechip { margin-left: 6px; }
  .panel { margin-bottom: 18px; }
  .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; margin-right: 4px; vertical-align: -1px; }
  .bars i { width: 3px; background: var(--line); border-radius: 1px; }
  .bars i:nth-child(1) { height: 4px; } .bars i:nth-child(2) { height: 6px; } .bars i:nth-child(3) { height: 9px; } .bars i:nth-child(4) { height: 12px; }
  .bars.b1 i:nth-child(-n+1), .bars.b2 i:nth-child(-n+2), .bars.b3 i:nth-child(-n+3), .bars.b4 i:nth-child(-n+4) { background: var(--accent); }
</style>
