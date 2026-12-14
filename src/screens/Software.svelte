<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { getFirmware, listPackages, type FwInfo, type SoftwareList } from '../lib/software';

  let fw: FwInfo | null = null;
  let list: SoftwareList = { available: false, managed: false, packages: [] };
  let loading = true;
  let q = '';

  async function load() {
    loading = true;
    try { [fw, list] = await Promise.all([getFirmware().catch(() => null), listPackages()]); }
    finally { loading = false; }
  }
  onMount(load);

  $: filtered = list.packages.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()));
  const appVersion = __APP_VERSION__;
</script>

<div class="page-head"><div><div class="breadcrumb">System</div><h1>Software</h1><p>Firmware and packages — all on the device, no cloud account.</p></div></div>

{#if loading}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading…</div></div>
{:else}
  <div class="panel" style="margin-bottom:18px"><div class="panel-b" style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
    <div class="devicon" style="width:52px;height:52px"><Icon name="i-pkg" size={24} /></div>
    <div style="flex:1;min-width:200px">
      <div style="font-size:15px;font-weight:700">Firmware · {fw?.firmware ?? 'OpenWRT'}</div>
      <div class="hint mono">{fw?.target ?? ''} · {fw?.kernel ?? ''}</div>
    </div>
  </div></div>

  <div class="panel" style="margin-bottom:18px">
    <div class="panel-h"><h2>OpenWRT-AP-UI</h2><span class="sub">installed {appVersion}</span></div>
    <div class="panel-b"><span class="hint">Install and upgrade it from the release feed with
      <span class="mono">apk add --upgrade openwrt-ap-ui</span>, or from a checkout with <span class="mono">scripts/deploy-ap.sh</span>.</span>
      <p class="hint" style="margin:10px 0 0">Source: <a href="https://github.com/matuszelenak/openwrt-ap-ui" target="_blank" rel="noopener">github.com/matuszelenak/openwrt-ap-ui</a></p></div>
  </div>

  {#if !list.managed}
    <div class="panel"><div class="panel-b">
      <div class="caution"><Icon name="i-pkg" size={20} /><span>{list.message}</span></div>
    </div></div>
  {:else}
    <div class="panel">
      <div class="panel-h"><h2>Packages</h2><span class="sub">{list.available ? 'manageable' : `${list.packages.length} installed`}</span></div>
      {#if !list.available && list.message}
        <div class="panel-b" style="padding-bottom:0"><p class="hint" style="margin:0 0 10px">{list.message}</p></div>
      {/if}
      <div class="panel-b" style="padding-bottom:0"><input type="text" bind:value={q} placeholder="Search packages…" style="width:100%;margin-bottom:12px" /></div>
      <div style="overflow-x:auto"><table class="clients">
        <thead><tr><th>Package</th><th>Version</th></tr></thead>
        <tbody>
          {#each filtered as p}
            <tr style="cursor:default">
              <td>
                <b style="font-weight:600">{p.name}</b>
              </td>
              <td class="mono">{p.version}</td>
            </tr>
          {/each}
          {#if !filtered.length}<tr><td colspan="2" style="color:var(--muted);padding:22px">No packages.</td></tr>{/if}
        </tbody>
      </table></div>
    </div>
  {/if}
{/if}
