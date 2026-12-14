<script lang="ts">
  import Topbar from './Topbar.svelte';
  import Sidebar from './Sidebar.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import Placeholder from '../screens/Placeholder.svelte';
  import Overview from '../screens/Overview.svelte';
  import Ssids from '../screens/Ssids.svelte';
  import Clients from '../screens/Clients.svelte';
  import Channels from '../screens/Channels.svelte';
  import Radios from '../screens/Radios.svelte';
  import Management from '../screens/Management.svelte';
  import SystemLog from '../screens/SystemLog.svelte';
  import Firmware from '../screens/Firmware.svelte';
  import Administration from '../screens/Administration.svelte';
  import Software from '../screens/Software.svelte';
  import Events from '../screens/Events.svelte';
  import Networks from '../screens/Networks.svelte';
  import Diagnostics from '../screens/Diagnostics.svelte';
  import Toasts from './Toasts.svelte';
  import ConfirmApply from './ConfirmApply.svelte';
  import PluginHost from './PluginHost.svelte';
  import { onMount } from 'svelte';
  import { route, pendingHandoff, navCollapsed } from '../lib/stores';
  import { startRollbackConfirm } from '../lib/confirm';
  import { toast } from '../lib/toast';
  import { titles } from '../lib/nav';
  import { plugins, loadPlugins } from '../lib/plugins';

  let sidebarOpen = false;
  onMount(loadPlugins);

  // Route id -> screen component. Unmapped ids fall back to Placeholder.
  // AP fork: only access-point screens are routable (see lib/nav.ts).
  const screens: Record<string, any> = {
    overview: Overview,
    map: Overview, // upstream start page; keeps old bookmarks working
    ssids: Ssids,
    clients: Clients,
    radios: Radios,
    channels: Channels,
    mgmt: Management,
    log: SystemLog,
    firmware: Firmware,
    admin: Administration,
    software: Software,
    events: Events,
    networks: Networks,
    diag: Diagnostics,
    ping: Diagnostics // the old Ping plugin's address
  };

  // Opened at a new management address: offer keep/revert for what is left of
  // the AP's rollback window (minus a margin so "Keep" lands before it fires).
  onMount(() => {
    const h = $pendingHandoff;
    if (!h) return;
    pendingHandoff.set(null);
    const left = Math.floor((h.deadline - Date.now()) / 1000) - 10;
    if (left <= 0) {
      toast('The rollback window has passed; the AP is back on its previous address.');
      return;
    }
    startRollbackConfirm('New management address', {
      timeout: left,
      onKeep: () => toast('Management address kept.'),
      onRevert: () => toast(`Reverted. The AP returns to ${h.oldHost} — open it there.`)
    });
  });
  $: Current = screens[$route];
  $: activePlugin = $plugins.find((p) => p.id === $route) || null;
</script>

<div class="app" class:nav-collapsed={$navCollapsed}>
  <Topbar onMenu={() => (sidebarOpen = !sidebarOpen)} />
  <Sidebar open={sidebarOpen} onNavigate={() => (sidebarOpen = false)} />
  {#if sidebarOpen}<button class="scrim" aria-label="Close menu" on:click={() => (sidebarOpen = false)}></button>{/if}

  <main class="main">
    {#if Current}
      <svelte:component this={Current} />
    {:else if activePlugin}
      <PluginHost plugin={activePlugin} />
    {:else}
      <Placeholder id={$route} title={titles[$route] ?? 'OpenWRT-AP-UI'} />
    {/if}
  </main>
</div>

<CommandPalette />
<Toasts />
<ConfirmApply />
