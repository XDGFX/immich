<script lang="ts" generics="T extends string">
  // PROTOTYPE, throwaway (XDGFX/immich#17): one segmented control for the editor's either-or switches
  // (Develop / Crop / Masks, Edit / Split / Side by side). A dark track, equal segments, and a lighter
  // thumb that slides to the chosen segment rather than jumping.
  import StudioIcon from './StudioIcon.svelte';

  type Option = { value: T; label: string; icon?: Parameters<typeof StudioIcon>[1]['name']; title?: string };
  let {
    options,
    value,
    onchange,
    label,
    size = 'md',
  }: { options: Option[]; value: T; onchange: (v: T) => void; label: string; size?: 'sm' | 'md' } = $props();

  const index = $derived(
    Math.max(
      0,
      options.findIndex((o) => o.value === value),
    ),
  );
</script>

<div class={['seg', size, options.some((o) => !o.icon) && 'words']} role="radiogroup" aria-label={label} style:--n={options.length} style:--i={index}>
  <span class="thumb" aria-hidden="true"></span>
  {#each options as o (o.value)}
    <button
      type="button"
      role="radio"
      aria-checked={o.value === value}
      aria-label={o.label}
      title={o.title ?? o.label}
      class:on={o.value === value}
      onclick={() => onchange(o.value)}>{#if o.icon}<StudioIcon name={o.icon} />{:else}<span class="text">{o.label}</span>{/if}</button
    >
  {/each}
</div>

<style>
  .text {
    font-size: 12px;
  }
  .seg {
    --w: 46px;
    --h: 30px;
    position: relative;
    display: grid;
    grid-template-columns: repeat(var(--n), var(--w));
    padding: 2px;
    border-radius: var(--r-md, 6px);
    background: var(--raised, rgb(255 255 255 / 0.06));
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .seg.sm {
    --w: 34px;
    --h: 26px;
  }
  /* Words fill the row in equal segments instead of fixed icon cells. */
  .seg.words {
    grid-template-columns: repeat(var(--n), minmax(0, 1fr));
  }
  .seg.words .thumb {
    width: calc((100% - 4px) / var(--n));
    transform: translateX(calc(var(--i) * 100%));
  }
  .seg.words .text {
    padding: 0 10px;
  }
  /* The thumb travels to the chosen segment on the editor's arrival curve. */
  .thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: var(--w);
    height: var(--h);
    border-radius: var(--r-sm, 4px);
    background: var(--line-strong);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.5);
    transform: translateX(calc(var(--i) * var(--w)));
    transition: transform var(--t-fold, 300ms) var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1));
  }
  button {
    position: relative;
    display: grid;
    place-items: center;
    height: var(--h);
    color: var(--muted);
    transition: color var(--t-fade, 180ms) ease-out;
  }
  button:hover,
  button.on {
    color: var(--ink);
  }
  button:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
    border-radius: var(--r-sm, 4px);
  }
  @media (prefers-reduced-motion: reduce) {
    .thumb {
      transition: none;
    }
  }
</style>
