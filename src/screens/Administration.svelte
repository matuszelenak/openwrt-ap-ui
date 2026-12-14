<script lang="ts">
  import { onMount } from 'svelte';
  import Help from '../components/Help.svelte';
  import {
    loadSystem, saveSystem, setPassword, reboot, TIMEZONES, type SysCfg,
    loadRebootSchedule, saveRebootSchedule, type RebootSchedule,
    loadDefaultPage, setDefaultPage,
    loadSshKeys, saveSshKeys, parseSshKey, sshFingerprint, loadSshCfg, setSshPasswordAuth, type SshKey, type SshCfg
  } from '../lib/system';
  import { loadLed, setLed, locate, type LedState } from '../lib/apmon';
  import { toast } from '../lib/toast';

  let cfg: SysCfg | null = null;
  let orig = '';
  let loading = true;
  let error = '';
  let busy = false;

  let pw1 = '';
  let pw2 = '';
  let confirmReboot = false;

  let sched: RebootSchedule = { enabled: false, hour: 4, minute: 0, day: '*' };
  let schedBusy = false;
  const DOW = [
    { v: '*', label: 'Every day' },
    { v: '1', label: 'Monday' }, { v: '2', label: 'Tuesday' }, { v: '3', label: 'Wednesday' },
    { v: '4', label: 'Thursday' }, { v: '5', label: 'Friday' }, { v: '6', label: 'Saturday' },
    { v: '0', label: 'Sunday' }
  ];
  // Bridge the schedule to an <input type="time"> value (HH:MM).
  $: schedTime =
    String(sched.hour).padStart(2, '0') + ':' + String(sched.minute).padStart(2, '0');
  function onSchedTime(e: Event) {
    const [h, m] = (e.target as HTMLInputElement).value.split(':');
    sched.hour = Math.min(23, Math.max(0, +h || 0));
    sched.minute = Math.min(59, Math.max(0, +m || 0));
  }

  async function load() {
    loading = true;
    try {
      cfg = await loadSystem();
      orig = JSON.stringify(cfg);
      sched = await loadRebootSchedule().catch(() => sched);
      home = await loadDefaultPage().catch(() => false);
      error = '';
    }
    catch { error = 'Could not read the system configuration.'; }
    finally { loading = false; }
  }
  onMount(load);

  // Default page: does "/" open this UI? Also show an escape hatch to LuCI when it exists.
  let home = false;
  let homeBusy = false;
  let hasLuci = false;
  fetch('/cgi-bin/luci', { method: 'HEAD' }).then((r) => (hasLuci = r.ok)).catch(() => {});
  async function toggleHome(e: Event) {
    const el = e.target as HTMLInputElement;
    homeBusy = true;
    try { await setDefaultPage(el.checked); home = el.checked; toast(home ? 'This UI is now the default page' : 'Default page restored'); }
    catch { el.checked = home; toast('Could not change the default page'); }
    finally { homeBusy = false; }
  }

  // ---- status LED (apmon service)
  let led: LedState | null = null;
  let ledBusy = false;
  let locTimer: ReturnType<typeof setTimeout> | undefined;
  loadLed().then((l) => (led = l));
  async function toggleLed(e: Event) {
    const el = e.target as HTMLInputElement;
    ledBusy = true;
    try { led = await setLed(el.checked); toast(led.on ? 'Status LED on' : 'Status LED off'); }
    catch { el.checked = !!led?.on; toast('Could not change the LED'); }
    finally { ledBusy = false; }
  }
  async function doLocate() {
    try {
      led = await locate(led?.locating ? 0 : 30);
      clearTimeout(locTimer);
      if (led.locating) locTimer = setTimeout(() => loadLed().then((l) => (led = l)), 31000);
    } catch { toast('Could not blink the LED'); }
  }

  // ---- SSH access
  let keys: SshKey[] = [];
  let keyOther: string[] = [];
  let prints: Record<string, string> = {};
  let ssh: SshCfg | null = null;
  let sshErr = '';
  let newKey = '';
  let sshBusy = false;
  async function loadSsh() {
    try {
      const k = await loadSshKeys();
      keys = k.keys; keyOther = k.other; sshErr = '';
      for (const key of keys) sshFingerprint(key).then((f) => (prints = { ...prints, [key.blob]: f }));
    } catch { sshErr = 'Could not read the SSH keys.'; }
    ssh = await loadSshCfg();
  }
  loadSsh();
  async function addKey() {
    const k = parseSshKey(newKey);
    if (!k) { toast('That does not look like a public key. Paste the line from your .pub file.'); return; }
    if (keys.some((x) => x.blob === k.blob)) { toast('That key is already on the list.'); return; }
    sshBusy = true;
    try { await saveSshKeys([...keys, k], keyOther); newKey = ''; toast('Key added'); await loadSsh(); }
    catch (e) { toast(`Could not save the key: ${(e as Error).message}`); }
    finally { sshBusy = false; }
  }
  async function removeKey(k: SshKey) {
    const last = keys.length === 1;
    if (last && ssh && !ssh.passwordAuth) { toast('This is the only key and password login is off: removing it would lock SSH. Turn password login on first.'); return; }
    if (!confirm(`Remove the key “${k.comment || k.type}”?`)) return;
    sshBusy = true;
    try { await saveSshKeys(keys.filter((x) => x.blob !== k.blob), keyOther); toast('Key removed'); await loadSsh(); }
    catch (e) { toast(`Could not remove the key: ${(e as Error).message}`); }
    finally { sshBusy = false; }
  }
  async function togglePwAuth(e: Event) {
    const el = e.target as HTMLInputElement;
    if (!ssh) return;
    if (!el.checked && !keys.length) { el.checked = true; toast('Add an SSH key first, or nobody could log in over SSH.'); return; }
    sshBusy = true;
    try { await setSshPasswordAuth(ssh.section, el.checked); ssh = { ...ssh, passwordAuth: el.checked }; toast(el.checked ? 'Password login over SSH allowed' : 'SSH now accepts keys only'); }
    catch { el.checked = ssh.passwordAuth; toast('Could not change the SSH setting'); }
    finally { sshBusy = false; }
  }

  async function applySchedule() {
    schedBusy = true;
    try {
      await saveRebootSchedule(sched);
      toast(sched.enabled ? 'Scheduled reboot saved' : 'Scheduled reboot turned off');
    } catch { toast('Could not save the schedule'); }
    finally { schedBusy = false; }
  }
  $: dirty = cfg ? JSON.stringify(cfg) !== orig : false;

  function onZone(e: Event) {
    const zn = (e.target as HTMLSelectElement).value;
    const tz = TIMEZONES.find((t) => t.zonename === zn);
    if (cfg && tz) { cfg.zonename = tz.zonename; cfg.timezone = tz.timezone; }
  }
  async function applySystem() {
    if (!cfg) return; busy = true;
    try { await saveSystem(cfg); orig = JSON.stringify(cfg); toast('System settings applied'); }
    catch { toast('Could not apply changes'); }
    finally { busy = false; }
  }
  async function changePassword() {
    if (pw1.length < 5) { toast('Choose a longer password'); return; }
    if (pw1 !== pw2) { toast('Passwords do not match'); return; }
    busy = true;
    try { await setPassword(pw1); pw1 = pw2 = ''; toast('Password changed'); }
    catch { toast('Could not change password (needs rpcd-mod-luci)'); }
    finally { busy = false; }
  }
  async function doReboot() {
    confirmReboot = false; busy = true;
    try { await reboot(); toast('Rebooting…'); }
    catch { toast('Could not reboot'); }
    finally { busy = false; }
  }
</script>

<div class="page-head"><div><div class="breadcrumb">System</div><h1>Administration</h1><p>Name, time, LED, access, and power.</p></div></div>

{#if loading}
  <div class="panel"><div class="panel-b" style="color:var(--muted);text-align:center;padding:44px">Reading configuration…</div></div>
{:else if error || !cfg}
  <div class="panel"><div class="panel-b" style="text-align:center;padding:40px"><p style="color:var(--crit);margin:0 0 14px">{error}</p><button class="btn primary" on:click={load}>Retry</button></div></div>
{:else}
  <div class="panel" style="max-width:720px;margin-bottom:18px">
    <div class="panel-h"><h2>General</h2></div>
    <div class="panel-b">
      <div class="form-row"><div class="lbl">Device name<Help text="The hostname shown on your network and in the title bar." /></div><div class="ctl"><input type="text" bind:value={cfg.hostname} /></div></div>
      <div class="form-row"><div class="lbl">Time zone<Help text="Sets the clock used for logs and schedules (like parental controls)." /></div>
        <div class="ctl"><select value={cfg.zonename} on:change={onZone}>{#each TIMEZONES as t}<option value={t.zonename}>{t.zonename}</option>{/each}</select></div></div>
      <div class="form-actions"><button class="btn primary" on:click={applySystem} disabled={!dirty || busy}>Apply</button></div>
    </div>
  </div>

  {#if led && led.leds.length}
    <div class="panel" style="max-width:720px;margin-bottom:18px">
      <div class="panel-h"><h2>Status LED</h2></div>
      <div class="panel-b">
        <div class="form-row"><div class="lbl">LED on<Help text="Turn the light on the access point off, for a bedroom for example. The setting survives a reboot; the LED still shows while the device starts up." /></div>
          <div class="ctl"><label class="toggle"><input type="checkbox" checked={led.on} disabled={ledBusy} on:change={toggleLed} /><span class="track"></span><span class="knob"></span></label></div></div>
        <div class="form-row"><div class="lbl">Find this AP<Help text="Blinks the LED for 30 seconds so you can tell which device this is." /></div>
          <div class="ctl"><button class="btn" on:click={doLocate}>{led.locating ? 'Stop blinking' : 'Blink for 30 seconds'}</button></div></div>
      </div>
    </div>
  {/if}

  <div class="panel" style="max-width:720px;margin-bottom:18px">
    <div class="panel-h"><h2>Default page</h2></div>
    <div class="panel-b">
      <div class="form-row"><div class="lbl">Open this UI at the device's address<Help text="Makes this UI the page you land on when you type this device's address. LuCI, if installed, keeps working at /cgi-bin/luci — nothing is removed, and you can switch back any time." /></div>
        <div class="ctl"><label class="toggle"><input type="checkbox" checked={home} disabled={homeBusy} on:change={toggleHome} /><span class="track"></span><span class="knob"></span></label>
          {#if hasLuci}<a class="hint" href="/cgi-bin/luci" target="_blank" rel="noopener">Open LuCI</a>{/if}</div></div>
    </div>
  </div>

  <div class="panel" style="max-width:720px;margin-bottom:18px">
    <div class="panel-h"><h2>Password</h2></div>
    <div class="panel-b">
      <div class="form-row"><div class="lbl">New password</div><div class="ctl"><input type="password" bind:value={pw1} /></div></div>
      <div class="form-row"><div class="lbl">Confirm</div><div class="ctl"><input type="password" bind:value={pw2} /></div></div>
      <div class="form-actions"><button class="btn primary" on:click={changePassword} disabled={busy || !pw1}>Change password</button></div>
    </div>
  </div>

  <div class="panel" style="max-width:720px;margin-bottom:18px">
    <div class="panel-h"><h2>SSH access</h2>{#if ssh}<span class="sub">port {ssh.port}</span>{/if}</div>
    <div class="panel-b">
      {#if sshErr}<p class="hint" style="color:var(--crit)">{sshErr}</p>{/if}
      {#if keys.length}
        <ul class="keys">
          {#each keys as k (k.blob)}
            <li>
              <div class="kmain"><b>{k.comment || '(no comment)'}</b><span class="hint">{k.type}</span></div>
              <div class="kfp mono hint">{prints[k.blob] || `…${k.blob.slice(-16)}`}</div>
              <button class="btn sm ghost" style="color:var(--crit)" disabled={sshBusy} on:click={() => removeKey(k)}>Remove</button>
            </li>
          {/each}
        </ul>
      {:else if !sshErr}
        <p class="hint" style="margin-top:0">No keys yet. With a key you can log in without typing the password.</p>
      {/if}
      <div class="form-row"><div class="lbl">Add a public key<Help text="Paste the single line from your public key file, for example ~/.ssh/id_ed25519.pub. Never paste a private key." /></div>
        <div class="ctl" style="flex:1"><input type="text" class="mono" style="flex:1;min-width:0" placeholder="ssh-ed25519 AAAA… you@laptop" bind:value={newKey} on:keydown={(e) => e.key === 'Enter' && addKey()} />
          <button class="btn" disabled={sshBusy || !newKey.trim()} on:click={addKey}>Add</button></div></div>
      {#if ssh}
        <div class="form-row"><div class="lbl">Allow password login<Help text="Off means SSH accepts keys only, which stops password guessing. This page keeps working with the password either way." /></div>
          <div class="ctl"><label class="toggle"><input type="checkbox" checked={ssh.passwordAuth} disabled={sshBusy} on:change={togglePwAuth} /><span class="track"></span><span class="knob"></span></label></div></div>
      {/if}
    </div>
  </div>

  <div class="panel" style="max-width:720px;margin-bottom:18px">
    <div class="panel-h"><h2>Scheduled reboot</h2><span class="sub">optional</span></div>
    <div class="panel-b">
      <div class="form-row"><div class="lbl">Reboot automatically<Help text="Restart the device on a regular schedule — a simple way to keep it fresh. The network drops for about a minute when it runs." /></div>
        <div class="ctl"><label class="toggle"><input type="checkbox" bind:checked={sched.enabled} /><span class="track"></span><span class="knob"></span></label></div></div>
      {#if sched.enabled}
        <div class="form-row"><div class="lbl">When</div>
          <div class="ctl">
            <select bind:value={sched.day}>{#each DOW as d}<option value={d.v}>{d.label}</option>{/each}</select>
            <span class="hint">at</span>
            <input type="time" value={schedTime} on:change={onSchedTime} />
          </div></div>
      {/if}
      <div class="form-actions"><button class="btn primary" on:click={applySchedule} disabled={schedBusy}>{schedBusy ? 'Saving…' : 'Save schedule'}</button></div>
    </div>
  </div>

  <div class="panel" style="max-width:720px">
    <div class="panel-h"><h2>Power</h2></div>
    <div class="panel-b">
      {#if confirmReboot}
        <p style="margin:0 0 14px">The device will restart and the network will drop for about a minute.</p>
        <div style="display:flex;gap:10px"><button class="btn" on:click={() => (confirmReboot = false)}>Cancel</button><button class="btn primary" on:click={doReboot} disabled={busy}>Reboot now</button></div>
      {:else}
        <button class="btn" on:click={() => (confirmReboot = true)}>Reboot</button>
      {/if}
    </div>
  </div>
{/if}

<style>
  .keys { list-style: none; margin: 0 0 12px; padding: 0; border: 1px solid var(--line); border-radius: var(--radius-sm); }
  .keys li { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "main act" "fp act"; gap: 2px 12px; align-items: center; padding: 8px 12px; }
  .keys li + li { border-top: 1px solid var(--line-soft); }
  .kmain { grid-area: main; display: flex; gap: 8px; align-items: baseline; min-width: 0; }
  .kmain b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kfp { grid-area: fp; font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .keys button { grid-area: act; }
</style>
