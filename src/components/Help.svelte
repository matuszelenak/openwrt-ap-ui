<script lang="ts">
  // Per-field help: a focusable "?" with a hover/focus tooltip.
  // Usage:  Enable radio <Help text="Switches this band on or off." />
  // The tip is position:fixed and clamped to the window, so it is never cut
  // off by a scrolling panel or the screen edge.
  export let text: string;

  let btn: HTMLButtonElement;
  let tip: HTMLSpanElement;
  let shown = false;
  let style = '';
  let below = false;

  function show() {
    shown = true;
    requestAnimationFrame(() => {
      if (!btn || !tip) return;
      const b = btn.getBoundingClientRect();
      const t = tip.getBoundingClientRect();
      const m = 8;
      const left = Math.min(Math.max(m, b.left + b.width / 2 - t.width / 2), window.innerWidth - t.width - m);
      below = b.top - t.height - 10 < m;
      const top = below ? b.bottom + 8 : b.top - t.height - 8;
      const arrow = Math.min(Math.max(10, b.left + b.width / 2 - left), t.width - 10);
      style = `left:${left}px;top:${top}px;--arrow:${arrow}px`;
    });
  }
  const hide = () => { shown = false; style = ''; };
</script>

<button type="button" class="help" aria-label="Help" bind:this={btn}
  on:mouseenter={show} on:mouseleave={hide} on:focus={show} on:blur={hide}
>?<span class="tip" class:on={shown && style} class:below bind:this={tip} {style} role="tooltip">{text}</span></button>
