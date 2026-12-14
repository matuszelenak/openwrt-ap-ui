<script lang="ts">
  // "Scan to join" code for an SSID. Built in the browser; nothing is sent anywhere.
  import { createEventDispatcher, onMount } from 'svelte';

  export let ssid = '';
  export let password = '';
  export let encryption = 'psk2';
  export let hidden = false;

  const dispatch = createEventDispatcher<{ close: void }>();
  let path = '';
  let size = 0;
  let error = '';
  const QUIET = 4;

  // The Wi-Fi QR format escapes \ ; , : and " with a backslash.
  const esc = (s: string) => s.replace(/([\;,:"])/g, '\\$1');
  $: open = encryption === 'none' || encryption === 'owe';
  $: payload = `WIFI:T:${open ? 'nopass' : 'WPA'};S:${esc(ssid)};${open ? '' : `P:${esc(password)};`}${hidden ? 'H:true;' : ''};`;

  onMount(async () => {
    try {
      const qrcode = (await import('qrcode-generator')).default;
      // encode the text as UTF-8 so non-ASCII names and passwords survive
      qrcode.stringToBytes = (t: string) => [...new TextEncoder().encode(t)];
      const qr = qrcode(0, 'M');
      qr.addData(payload, 'Byte');
      qr.make();
      const n = qr.getModuleCount();
      let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + QUIET},${r + QUIET}h1v1h-1z`;
      path = d; size = n + 2 * QUIET;
    } catch (e) { error = `Could not draw the code: ${(e as Error).message}`; }
  });
  function key(e: KeyboardEvent) { if (e.key === 'Escape') dispatch('close'); }
</script>

<svelte:window on:keydown={key} />
<div class="qscrim" role="presentation" on:click|self={() => dispatch('close')}>
  <div class="qbox" role="dialog" aria-modal="true" aria-label="Wi-Fi QR code for {ssid}">
    <button class="drawer-x qx" aria-label="Close" on:click={() => dispatch('close')}>×</button>
    <h2>{ssid}</h2>
    <p class="hint">Point a phone's camera at the code to join{open ? '' : ', no typing of the password needed'}.</p>
    {#if error}<p style="color:var(--crit)">{error}</p>
    {:else if path}
      <svg class="qr" viewBox="0 0 {size} {size}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width={size} height={size} fill="#fff" /><path d={path} fill="#000" /></svg>
    {:else}<div class="qr ph"></div>{/if}
    {#if hidden}<p class="hint">This SSID is hidden; some phones need it typed in once even with the code.</p>{/if}
    <p class="hint warn">Anyone who photographs this code has the password.</p>
  </div>
</div>

<style>
  .qscrim { position: fixed; inset: 0; z-index: 60; background: rgba(20, 24, 30, .45); display: grid; place-items: center; padding: 16px; }
  .qbox { position: relative; width: min(360px, 100%); background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow-float); padding: 20px 20px 16px; text-align: center; }
  .qx { position: absolute; top: 8px; right: 8px; }
  h2 { margin: 0 24px 4px; font-size: 16px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
  .qr { display: block; width: 100%; max-width: 280px; aspect-ratio: 1; margin: 12px auto; border-radius: 6px; }
  .qr.ph { background: var(--panel-2); }
  .hint { margin: 4px 0; }
  .warn { color: var(--ink-dim); }
</style>
