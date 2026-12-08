<script lang="ts" generics="T extends string">
  // Immich fork: one segmented control for the editor's either-or choices. A dark track, equal
  // segments, and a lighter thumb that slides to the chosen one.
  import DarkroomIcon from './DarkroomIcon.svelte';

  /** `key` is its keyboard shortcut, named in its tooltip; `hint` is a further word there. */
  type Option = { value: T; label: string; icon?: string; key?: string; hint?: string };
  let {
    options,
    value,
    onchange,
    label,
  }: { options: Option[]; value: T; onchange: (value: T) => void; label: string } = $props();

  const index = $derived(
    Math.max(
      0,
      options.findIndex((option) => option.value === value),
    ),
  );
</script>

<div class="seg" role="radiogroup" aria-label={label} style:--n={options.length} style:--i={index}>
  <span class="thumb" aria-hidden="true"></span>
  {#each options as option (option.value)}
    <button
      type="button"
      role="radio"
      aria-checked={option.value === value}
      aria-label={option.label}
      aria-keyshortcuts={option.key}
      title={[option.key ? `${option.label} (${option.key})` : option.label, option.hint].filter(Boolean).join(' · ')}
      class:on={option.value === value}
      onclick={() => onchange(option.value)}
    >
      {#if option.icon}<DarkroomIcon path={option.icon} />{:else}<span class="text">{option.label}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .seg {
    --w: 46px;
    --h: 30px;
    position: relative;
    display: grid;
    grid-template-columns: repeat(var(--n), var(--w));
    padding: 2px;
    border-radius: var(--r-md);
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: var(--w);
    height: var(--h);
    border-radius: var(--r-sm);
    background: var(--line-strong);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.5);
    transform: translateX(calc(var(--i) * var(--w)));
    transition: transform var(--t-fold) var(--ease-out);
  }
  button {
    position: relative;
    display: grid;
    place-items: center;
    min-width: 0;
    height: var(--h);
    color: var(--muted);
    transition: color var(--t-fade) ease-out;
  }
  button:hover,
  button.on {
    color: var(--ink);
  }
  button:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
    border-radius: var(--r-sm);
  }
  /* A label longer than its segment (a long translation) is cut, not let past the track. */
  .text {
    max-width: 100%;
    overflow: hidden;
    font-size: 12px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
