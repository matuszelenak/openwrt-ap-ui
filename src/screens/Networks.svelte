<script lang="ts">
  import { onMount } from 'svelte';
  import Help from '../components/Help.svelte';
  import { loadVlans, vlanProblem, addVlan, removeVlan, type VlanState, type Vlan } from '../lib/mgmt';
  import { loadAp, loadUplinks, type ApSnapshot, type PortStatus } from '../lib/ap';
  import { loadLldp, type LldpNeighbor } from '../lib/apmon';
  import { startRollbackConfirm } from '../lib/confirm';
  import { toast } from '../lib/toast';
  import { go } from '../lib/stores';

  let st: VlanState | null = null;
  let snap: ApSnapshot | null = null;
  let ports: PortStatus[] = [];
  let lldp: { installed: boolean; neighbors: LldpNeighbor[] } | null = null;
  let error = '';
  let busy = false;
  let name = '';
  let vid = '';

  async function load() {
    try {
      [st, snap] = await Promise.all([loadVlans(), loadAp()]);
      error = '';
    } catch { error = 'Could not read the network configuration.'; }
    loadUplinks().then((p) => (ports = p)).catch(() => {});
    loadLldp().then((l) => (lldp = l));
  }
  onMount(load);

  // SSIDs (and extra passwords) that put devices on a network
  const usersOf = (v: Vlan, s: ApSnapshot | null): string[] => {
    const out: string[] = [];
    for (const g of s?.ssids ?? []) {
      if (g.network === v.iface) out.push(g.ssid);
      else if (g.extraKeys.some((k) => k.network === v.iface)) out.push(`${g.ssid} (extra password)`);
    }
    return out;
  };
  $: problem = st && (name || vid) ? vlanProblem(name.trim(), Number(vid), st) : '';

  async function add() {
    if (!st) return;
    const n = name.trim(), id = Number(vid);
    const p = vlanProblem(n, id, st);
    if (p) { toast(p); return; }
    if (!confirm(`Add VLAN ${id} “${n}”, tagged on ${st.bridge?.ports.join(', ')}?\n\nThe switch port the AP is plugged into must carry VLAN ${id} tagged as well. The network reloads, which can interrupt Wi-Fi for a moment.`)) return;
    busy = true;
    try {
      await addVlan(st, n, id);
      name = ''; vid = '';
      startRollbackConfirm(`Adding VLAN ${id}`, { timeout: 110, onKeep: load, onRevert: load });
      await load();
    } catch (e) { toast(`Could not add the VLAN: ${(e as Error).message}`); }
    finally { busy = false; }
  }
  async function remove(v: Vlan) {
    if (!confirm(`Remove VLAN ${v.vid} “${v.iface}” from this AP?\n\nThe network reloads, which can interrupt Wi-Fi for a moment.`)) return;
    busy = true;
    try {
      await removeVlan(v);
      startRollbackConfirm(`Removing VLAN ${v.vid}`, { timeout: 110, onKeep: load, onRevert: load });
      await load();
    } catch (e) { toast(`Could not remove the VLAN: ${(e as Error).message}`); }
    finally { busy = false; }
  }
  function linkSpeed(sp: string): string {
    const m = /^(\d+)([FH])?$/.exec(sp || '');
    if (!m) return sp || 'up';
    const mb = Number(m[1]);
    return `${mb >= 1000 ? `${mb / 1000} Gbit/s` : `${mb} Mbit/s`}${m[2] === 'H' ? ', half duplex' : ''}`;
  }
</script>

<div class="page-head"><div><div class="breadcrumb">Network</div><h1>Networks</h1>
  <p>The VLANs this AP bridges between its SSIDs and the uplink. Addresses and DHCP for them live on your router.</p></div></div>

{#if error && !st}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={load}>Retry</button></div></div>
{:else if !st}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading networks…</div></div>
{:else}
  <div class="panel" style="max-width:920px;margin-bottom:16px">
    <div class="panel-h"><h2>VLANs</h2><span class="sub">{st.bridge ? `on ${st.bridge.name}` : ''}</span></div>
    <div style="overflow-x:auto">
      <table class="clients">
        <thead><tr><th>Network</th><th>VLAN</th><th>On the uplink</th><th>Used by</th><th></th></tr></thead>
        <tbody>
          {#each st.vlans as v (v.iface)}
            {@const users = usersOf(v, snap)}
            <tr>
              <td><b style="font-weight:500">{v.iface}</b></td>
              <td class="mono">{v.vid}</td>
              <td>{v.tagging === 'untagged' ? 'Untagged (native)' : 'Tagged'} <span class="hint">· {v.ports.map((p) => p.split(':')[0]).join(', ') || '—'}</span></td>
              <td>
                {#if v.proto !== 'none'}<span>The AP's own address <span class="hint">({v.proto})</span></span>{#if users.length}, {/if}{/if}
                {#if users.length}{users.join(', ')}{:else if v.proto === 'none'}<span class="hint">No SSID</span>{/if}
              </td>
              <td style="text-align:right;white-space:nowrap">
                {#if v.proto !== 'none'}
                  <button class="btn sm" on:click={() => go('mgmt')}>Address…</button>
                {:else}
                  <button class="btn sm ghost" style="color:var(--crit)" disabled={busy || users.length > 0}
                    title={users.length ? 'Move its SSIDs to another network first' : ''} on:click={() => remove(v)}>Remove</button>
                {/if}
              </td>
            </tr>
          {/each}
          {#if !st.vlans.length}<tr><td colspan="5" class="hint">No VLAN networks found.</td></tr>{/if}
        </tbody>
      </table>
    </div>
    {#if st.aware && st.bridge}
      <div class="panel-b addrow">
        <div class="lbl">Add a VLAN<Help text="Creates a network that devices on an SSID can be bridged into. The VLAN is tagged on the uplink port, so the switch port must carry it tagged too. The AP gets no address on it." /></div>
        <input type="text" placeholder="name, e.g. iot" bind:value={name} maxlength="14" style="width:160px" />
        <input type="number" placeholder="VLAN ID" bind:value={vid} min="2" max="4094" style="width:110px" />
        <button class="btn primary" disabled={busy || !name.trim() || !vid || !!problem} on:click={add}>Add</button>
        {#if problem}<span class="hint" style="color:var(--crit);flex-basis:100%">{problem}</span>{/if}
      </div>
    {:else}
      <div class="panel-b hint">This AP's bridge is not set up with one <span class="mono">bridge-vlan</span> per VLAN, so VLANs cannot be added from here.</div>
    {/if}
  </div>

  <div class="panel" style="max-width:920px">
    <div class="panel-h"><h2>Uplink</h2></div>
    <div class="panel-b">
      {#each ports as p}
        <div class="kv"><span class="l">Port {p.name}</span><span class="r" style={p.up ? '' : 'color:var(--crit)'}>{p.up ? linkSpeed(p.speed) : 'No link'}</span></div>
      {/each}
      {#each lldp?.neighbors ?? [] as n}
        <div class="kv"><span class="l">Plugged into</span><span class="r">{n.name ?? '—'}</span></div>
        {#if n.port_id || n.port_descr}<div class="kv"><span class="l">Switch port</span><span class="r">{n.port_id ?? ''}{n.port_descr && n.port_descr !== n.port_id ? ` (${n.port_descr})` : ''}</span></div>{/if}
        {#if n.descr}<div class="kv"><span class="l">Switch</span><span class="r">{n.descr}</span></div>{/if}
        {#if n.mgmt_ip}<div class="kv"><span class="l">Switch address</span><span class="r mono">{n.mgmt_ip}</span></div>{/if}
      {/each}
      {#if lldp && !lldp.neighbors.length}
        <p class="hint" style="margin:6px 0 0">{lldp.installed
          ? 'The switch on the other end does not announce itself (LLDP), so its name and port are unknown.'
          : 'Install the lldpd package to see which switch and port the AP is plugged into.'}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  .addrow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; border-top: 1px solid var(--line-soft); }
  .addrow .lbl { display: flex; align-items: center; gap: 6px; margin-right: 8px; font-weight: 500; }
</style>
