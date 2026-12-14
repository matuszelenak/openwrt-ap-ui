<script lang="ts">
  import Icon from './Icon.svelte';
  import { nav } from '../lib/nav';
  import { plugins, buildNav } from '../lib/plugins';
  import { route, go } from '../lib/stores';

  export let open: boolean = false;
  export let onNavigate: () => void = () => {};

  // Icon rail, UniFi style: the access-point pages at the top, everything else
  // (system pages, plugins) pinned to the bottom. Labels show as tooltips; on
  // phones the rail turns into a drawer and the labels sit next to the icons.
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
</nav>
