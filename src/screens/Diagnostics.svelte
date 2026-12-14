<script lang="ts">
  // Reachability checks run on the AP itself (so they test the AP's own
  // management network, not the network of the device you are browsing from).
  import { call } from '../lib/ubus';

  type Tool = 'ping' | 'trace' | 'dns';
  const TOOLS: Record<Tool, { label: string; verb: string; busy: string; blurb: string }> = {
    ping: { label: 'Ping', verb: 'Ping', busy: 'Pinging', blurb: 'Sends three echo requests and reports whether the host answers and how fast.' },
    trace: { label: 'Traceroute', verb: 'Trace', busy: 'Tracing the route to', blurb: 'Lists each router on the way to the host. Can take up to 40 seconds.' },
    dns: { label: 'DNS lookup', verb: 'Look up', busy: 'Looking up', blurb: 'Asks the AP\'s DNS server for the addresses of a name.' }
  };
  let tool: Tool = 'ping';
  let host = 'openwrt.org';
  let out = '';
  let running = false;

  const ok = (h: string) => /^[A-Za-z0-9][A-Za-z0-9._:-]{0,252}$/.test(h);
  async function run() {
    const target = host.trim();
    if (!ok(target)) { out = 'Enter a host name or an IP address.'; return; }
    running = true;
    out = `${TOOLS[tool].busy} ${target}…`;
    const cmd: Record<Tool, { command: string; params: string[] }> = {
      ping: { command: 'ping', params: ['-c', '3', '-w', '5', target] },
      trace: { command: 'traceroute', params: ['-n', '-w', '2', '-q', '1', '-m', '20', target] },
      dns: { command: 'nslookup', params: [target] }
    };
    try {
      const r = await call<any>('file', 'exec', cmd[tool]);
      out = String(r?.stdout || r?.stderr || 'No output.').trim();
    } catch (e) {
      out = `Failed: ${(e as Error).message}`;
    } finally { running = false; }
  }
</script>

<div class="page-head"><div><div class="breadcrumb">System</div><h1>Diagnostics</h1>
  <p>Checks run from the access point, over its management network.</p></div></div>

<div class="seg" role="tablist">
  {#each Object.entries(TOOLS) as [id, t]}<button class:active={tool === id} on:click={() => { tool = id as Tool; out = ''; }}>{t.label}</button>{/each}
</div>

<div class="panel" style="max-width:760px"><div class="panel-b">
  <p class="hint" style="margin:0 0 12px">{TOOLS[tool].blurb}</p>
  <div class="row">
    <input type="text" bind:value={host} placeholder="host name or IP address" on:keydown={(e) => e.key === 'Enter' && !running && run()} />
    <button class="btn primary" on:click={run} disabled={running}>{running ? 'Running…' : TOOLS[tool].verb}</button>
  </div>
  {#if out}<pre class="out mono">{out}</pre>{/if}
</div></div>

<style>
  .row { display: flex; gap: 8px; }
  .row input { flex: 1; min-width: 0; max-width: 360px; }
  .out { white-space: pre-wrap; word-break: break-word; background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--radius-sm);
    padding: 12px 14px; margin: 14px 0 0; font-size: 12.5px; line-height: 1.55; color: var(--ink); font-family: var(--font-mono); }
</style>
