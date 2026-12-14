<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { loadAliases, loadLearned, BAND_LABEL, type Alias, type Learned, type Band } from '../lib/ap';
  import { loadEvents, eventText, EVENT_KIND, type ApEvent } from '../lib/apmon';
  import { loadOui, vendorOf } from '../lib/oui';
  import { go, focusMac } from '../lib/stores';

  let events: ApEvent[] = [];
  let now = Math.floor(Date.now() / 1000);
  let total = 0;
  let available = true;
  let loading = true;
  let aliases = new Map<string, Alias>();
  let learned: Record<string, Learned> = {};
  let oui = false;
  let kind: 'all' | 'client' | 'security' | 'radio' = 'all';
  let filter = '';
  let timer: ReturnType<typeof setInterval> | undefined;

  async function refresh() {
    const r = await loadEvents(600);
    available = !!r;
    if (r) { events = r.events; now = r.now; total = r.total; }
    loading = false;
  }
  onMount(() => {
    refresh(); timer = setInterval(refresh, 10000);
    loadAliases().then((a) => (aliases = a)).catch(() => {});
    loadLearned().then((l) => (learned = l));
    loadOui().then(() => (oui = true));
  });
  onDestroy(() => clearInterval(timer));

  // reactive, so names fill in when the alias and vendor tables arrive
  $: nameOf = (mac: string, _oui: boolean = oui) => aliases.get(mac)?.name || learned[mac]?.hostname || (vendorOf(mac) ? `${vendorOf(mac)} device` : '');

  // A device hopping between bands shows up as a connect on one interface and
  // a disconnect on the other within seconds: show that as one "moved" line.
  interface Row extends ApEvent { kind: 'client' | 'security' | 'radio'; text: string; from?: ApEvent; }
  $: rows = ((): Row[] => {
    const used = new Set<number>();
    const out: Row[] = [];
    for (let i = 0; i < events.length; i++) {
      if (used.has(i)) continue;
      const e = events[i];
      let row: Row = { ...e, kind: EVENT_KIND[e.type] ?? 'radio', text: eventText(e) };
      if (e.mac && (e.type === 'connect' || e.type === 'disconnect')) {
        const want = e.type === 'connect' ? 'disconnect' : 'connect';
        for (let j = i + 1; j < Math.min(events.length, i + 8); j++) {
          const o = events[j];
          if (used.has(j) || o.mac !== e.mac || o.type !== want || o.ifname === e.ifname || Math.abs(o.t - e.t) > 12) continue;
          used.add(j);
          const conn = e.type === 'connect' ? e : o, disc = e.type === 'connect' ? o : e;
          const b = (x: ApEvent) => (x.band ? BAND_LABEL[x.band as Band] : x.ifname);
          row = { ...conn, t: Math.max(e.t, o.t), kind: 'client', from: disc,
            text: conn.ssid === disc.ssid ? `Moved from ${b(disc)} to ${b(conn)} on “${conn.ssid}”` : `Moved from “${disc.ssid}” to “${conn.ssid}” (${b(conn)})` };
          break;
        }
      }
      out.push(row);
    }
    return out;
  })();

  $: q = filter.trim().toLowerCase();
  $: shown = rows.filter((r) => (kind === 'all' || r.kind === kind) &&
    (!q || [r.mac ?? '', r.ssid ?? '', r.text, r.mac ? nameOf(r.mac, oui) : ''].some((x) => x.toLowerCase().includes(q))));
  const dayOf = (t: number) => {
    const d = new Date(t * 1000), today = new Date(now * 1000);
    const diff = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
    return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  };
  $: days = shown.reduce<{ day: string; rows: Row[] }[]>((acc, r) => {
    const day = dayOf(r.t);
    if (acc.length && acc[acc.length - 1].day === day) acc[acc.length - 1].rows.push(r); else acc.push({ day, rows: [r] });
    return acc;
  }, []);
  const hms = (t: number) => { const d = new Date(t * 1000); return [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(':'); };
  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  function open(mac: string) { focusMac.set(mac.toUpperCase()); go('clients'); }
  $: counts = { client: rows.filter((r) => r.kind === 'client').length, security: rows.filter((r) => r.kind === 'security').length, radio: rows.filter((r) => r.kind === 'radio').length };
</script>

<div class="page-head">
  <div><div class="breadcrumb">Access point</div><h1>Events</h1><p>Who connected and left, wrong passwords, and what the radios did.</p></div>
  <input class="tsearch" type="search" placeholder="Filter by device, MAC, SSID…" bind:value={filter} />
</div>

{#if loading}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading events…</div></div>
{:else if !available}
  <div class="panel"><div class="panel-b hint">Events need the <span class="mono">apmon</span> service on the AP. Run <span class="mono">scripts/deploy-ap.sh</span> to install it.</div></div>
{:else}
  <div class="seg" role="tablist">
    <button class:active={kind === 'all'} on:click={() => (kind = 'all')}>All <span class="cnt">{rows.length}</span></button>
    <button class:active={kind === 'client'} on:click={() => (kind = 'client')}>Clients <span class="cnt">{counts.client}</span></button>
    <button class:active={kind === 'security'} on:click={() => (kind = 'security')}>Wrong password <span class="cnt">{counts.security}</span></button>
    <button class:active={kind === 'radio'} on:click={() => (kind = 'radio')}>Radio <span class="cnt">{counts.radio}</span></button>
  </div>

  {#each days as d (d.day)}
    <div class="panel">
      <div class="panel-h"><h2>{d.day}</h2><span class="sub">{d.rows.length} {d.rows.length === 1 ? 'event' : 'events'}</span></div>
      <ul class="evl">
        {#each d.rows as r}
          <li class={r.kind}>
            <span class="t mono">{hms(r.t)}</span>
            <span class="mark {r.from ? 'move' : r.type}" aria-hidden="true"></span>
            <span class="what">
              {#if r.mac}
                <button class="dev" class:mono={!nameOf(r.mac, oui)} on:click={() => r.mac && open(r.mac)} title={r.mac.toUpperCase()}>{nameOf(r.mac, oui) || r.mac.toUpperCase()}</button>
                {lower(r.text)}
              {:else}{r.text}{/if}
            </span>
          </li>
        {/each}
      </ul>
    </div>
  {/each}
  {#if !days.length}
    <div class="panel"><div class="panel-b hint">{q || kind !== 'all' ? 'Nothing matches.' : 'Nothing has happened yet.'}</div></div>
  {/if}
  <p class="hint" style="max-width:780px">The AP keeps the latest 1000 events, {total} so far; the newest 300 survive a reboot. Wrong passwords are reported for WPA2 connections; WPA3 does not tell the AP why a login failed.</p>
{/if}

<style>
  .page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
  .tsearch { min-width: 240px; }
  .panel { margin-bottom: 16px; }
  .cnt { margin-left: 4px; font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .seg button.active .cnt { color: inherit; opacity: .75; }
  .evl { list-style: none; margin: 0; padding: 4px 0; }
  .evl li { display: flex; align-items: baseline; gap: 12px; padding: 6px 16px; font-size: 13px; color: var(--ink-dim); }
  .evl li:hover { background: var(--panel-2); }
  .t { color: var(--muted); flex: none; font-size: 12px; }
  .mark { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--line-strong); align-self: center; }
  .mark.connect { background: var(--good); }
  .mark.disconnect { background: none; box-shadow: inset 0 0 0 2px var(--line-strong); }
  .mark.move { background: var(--accent); }
  .mark.badkey, .mark.radar { background: var(--crit); border-radius: 2px; }
  .mark.channel, .mark.cac-start, .mark.cac-done, .mark.up, .mark.down { background: var(--warn); border-radius: 2px; }
  li.security .what { color: var(--crit); }
  .what { min-width: 0; }
  .dev { all: unset; cursor: pointer; color: var(--ink); font-weight: 500; }
  .dev:hover { color: var(--accent); text-decoration: underline; }
  .dev:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 3px; }
  @media (max-width: 700px) { .page-head { flex-direction: column; align-items: stretch; } }
</style>
