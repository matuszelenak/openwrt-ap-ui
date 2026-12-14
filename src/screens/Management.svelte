<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import Help from '../components/Help.svelte';
  import {
    loadMgmtIfaces, mgmtProblem, applyMgmt, addressAnswers, handoffUrl, ROLLBACK_SECONDS,
    type MgmtIface, type MgmtCfg
  } from '../lib/mgmt';
  import { toast } from '../lib/toast';
  import { startRollbackConfirm } from '../lib/confirm';

  let ifaces: MgmtIface[] = [];
  let sel = 0;
  let cfg: MgmtCfg | null = null;
  let orig = '';
  let loading = true;
  let error = '';
  let busy = false;
  let moving: { url: string; host: string; seconds: number } | null = null;
  let moveTimer: ReturnType<typeof setInterval> | undefined;

  async function load() {
    loading = true;
    try {
      ifaces = await loadMgmtIfaces();
      pick(Math.min(sel, Math.max(0, ifaces.length - 1)));
      error = ifaces.length ? '' : 'No interface with a static or DHCP address was found.';
    } catch { error = 'Could not read the network configuration.'; }
    finally { loading = false; }
  }
  function pick(i: number) {
    sel = i;
    cfg = ifaces[i] ? { ...ifaces[i].cfg } : null;
    orig = JSON.stringify(cfg);
  }
  onMount(load);
  onDestroy(() => clearInterval(moveTimer));

  $: cur = ifaces[sel];
  $: dirty = cfg ? JSON.stringify(cfg) !== orig : false;
  $: usingThis = !!cur && cur.live.ip === location.hostname;

  async function apply() {
    if (!cfg || !cur) return;
    const bad = mgmtProblem(cfg);
    if (bad) { toast(bad); return; }
    const addrChanges = cfg.proto === 'static' && cfg.ipaddr !== (cur.live.ip ?? cur.cfg.ipaddr);

    if (cfg.proto === 'dhcp') {
      if (!confirm('Switch to DHCP? The AP takes whatever address your router hands out, so this cannot be confirmed from here and has no automatic rollback. Find the new address in your router\'s DHCP leases.')) return;
    }
    busy = true;
    try {
      if (addrChanges && (await addressAnswers(cfg.ipaddr))) {
        if (!confirm(`Something already answers at ${cfg.ipaddr}. Using it would cause an address conflict. Continue anyway?`)) return;
      }

      if (cfg.proto === 'dhcp') {
        await applyMgmt(cfg, false);
        toast('Switched to DHCP. Reconnect at the address your router assigns.');
        return;
      }

      if (addrChanges && usingThis) {
        // This page is about to lose its address: hand the session to the new one.
        await applyMgmt(cfg, true);
        const deadline = Date.now() + ROLLBACK_SECONDS * 1000;
        const host = cfg.ipaddr;
        moving = { url: handoffUrl(host, deadline), host, seconds: 6 };
        moveTimer = setInterval(() => {
          if (!moving) return;
          moving.seconds -= 1;
          if (moving.seconds <= 0) { clearInterval(moveTimer); location.href = moving.url; }
        }, 1000);
        return;
      }

      await applyMgmt(cfg, true);
      const snap = JSON.stringify(cfg);
      startRollbackConfirm('Management settings', { onKeep: () => { orig = snap; load(); }, onRevert: load });
    } catch (e) {
      toast(`Could not apply: ${(e as Error).message}`);
    } finally { busy = false; }
  }
</script>

<div class="page-head"><div><div class="breadcrumb">System</div><h1>Management IP</h1><p>The address the AP itself uses — for this page, SSH, NTP and updates. The VLANs it bridges need no address on the AP.</p></div></div>

{#if moving}
  <div class="panel" style="max-width:720px"><div class="panel-b" style="padding:28px">
    <h2 style="margin:0 0 10px">Moving to {moving.host}…</h2>
    <p>The AP is switching addresses. This page opens at the new address in <b>{Math.max(0, moving.seconds)}s</b> and asks you to keep the change there.</p>
    <p>If your browser warns about the certificate at the new address, accept it — the rollback window is {ROLLBACK_SECONDS / 60} minutes. If you never confirm, the AP returns to <span class="mono">{location.hostname}</span> by itself.</p>
    <a class="btn primary" href={moving.url}>Open {moving.host} now</a>
  </div></div>
{:else if loading && !cfg}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading configuration…</div></div>
{:else if error || !cfg || !cur}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={load}>Retry</button></div></div>
{:else}
  {#if ifaces.length > 1}
    <div class="seg" role="tablist">
      {#each ifaces as f, i}<button class:active={i === sel} on:click={() => pick(i)}>{f.cfg.iface}</button>{/each}
    </div>
  {/if}

  <div class="panel" style="max-width:720px">
    <div class="panel-h">
      <h2>{cfg.iface} <span class="chip">{cfg.device}</span></h2>
      <span class="sub">{cur.live.up ? `now ${cur.live.ip ?? 'no address'}${cur.live.prefix != null ? `/${cur.live.prefix}` : ''}` : 'down'}{usingThis ? ' · you are connected through this' : ''}</span>
    </div>
    <div class="panel-b">
      <div class="form-row">
        <div class="lbl">Addressing</div>
        <div class="ctl">
          <div class="seg" style="margin:0">
            <button class:active={cfg.proto === 'static'} on:click={() => cfg && (cfg.proto = 'static')}>Static</button>
            <button class:active={cfg.proto === 'dhcp'} on:click={() => cfg && (cfg.proto = 'dhcp')}>DHCP</button>
          </div>
        </div>
      </div>

      {#if cfg.proto === 'static'}
        <div class="form-row">
          <div class="lbl">Address<Help text="Pick an address outside your router's DHCP pool, or reserve it there for the AP's MAC address." /></div>
          <div class="ctl"><input type="text" bind:value={cfg.ipaddr} spellcheck="false" /></div>
        </div>
        <div class="form-row">
          <div class="lbl">Subnet mask</div>
          <div class="ctl"><input type="text" bind:value={cfg.netmask} spellcheck="false" /></div>
        </div>
        <div class="form-row">
          <div class="lbl">Gateway<Help text="Your router on this subnet. Needed for NTP, package updates and reaching the AP from other subnets." /></div>
          <div class="ctl"><input type="text" bind:value={cfg.gateway} placeholder="none" spellcheck="false" /></div>
        </div>
        <div class="form-row" style="border:0">
          <div class="lbl">DNS servers<Help text="Space-separated. Usually the router's address." /></div>
          <div class="ctl"><input type="text" bind:value={cfg.dns} placeholder="none" spellcheck="false" /></div>
        </div>
      {:else}
        <div class="caution" style="margin-top:12px">With DHCP the AP's address is whatever your router hands out. This page cannot follow it, so there is no automatic rollback.</div>
      {/if}

      <div class="form-actions">
        <button class="btn" type="button" on:click={() => pick(sel)} disabled={!dirty || busy}>Revert</button>
        <button class="btn primary" type="button" on:click={apply} disabled={!dirty || busy}>{busy ? 'Applying…' : 'Apply'}</button>
      </div>
    </div>
  </div>

  <details class="adv" style="max-width:720px"><summary>How changing the address works</summary><div class="advb hint">
    The change is applied with a {ROLLBACK_SECONDS / 60}-minute rollback timer. If it changes the address you are using, this page sends you to the new address
    with your session, where you press Keep. If the new address is unreachable or you do nothing, the AP restores the old settings by itself.
  </div></details>
{/if}

<style>
  /* one control width for the whole form */
  .ctl > input[type=text] { width: 280px; max-width: 100%; box-sizing: border-box; }
</style>
