<script lang="ts">
  import Icon from './Icon.svelte';
  import { nav } from '../lib/nav';
  import { plugins, buildNav } from '../lib/plugins';
  import { route, go, navCollapsed } from '../lib/stores';

  export let open: boolean = false;
  export let onNavigate: () => void = () => {};

  // UniFi-style sidebar: the access-point pages at the top, everything else
  // (system pages, plugins) pinned to the bottom. Full width with labels, or
  // collapsed to an icon rail where the labels become tooltips. On phones it
  // is a drawer and always shows labels.
  $: groups = buildNav(nav, $plugins);

  function navigate(id: string) {
    go(id);
    onNavigate();
  }
</script>

<nav class="sidebar" class:open aria-label="Main navigation">
  {#each groups as group, gi}
    <div class="nav-sec" class:bottom={gi === 1}>
      <div class="nav-label">{group.label}</div>
      {#each group.items as item}
        <button class="nav-item" class:active={$route === item.id} on:click={() => navigate(item.id)} aria-label={item.label}>
          <Icon name={item.icon} />
          <span class="nl">{item.label}</span>
        </button>
      {/each}
    </div>
  {/each}
  <button class="nav-item nav-toggle" on:click={() => navCollapsed.update((c) => !c)}
    aria-label={$navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!$navCollapsed}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 17l-5-5 5-5M18 17l-5-5 5-5" /></svg>
    <span class="nl">{$navCollapsed ? 'Expand' : 'Collapse'}</span>
  </button>
</nav>
