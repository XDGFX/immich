<script lang="ts">
  // Immich fork: one develop panel. Its title folds it, interruptibly; its switch turns the panel's
  // part of the edit off and on, which is also how to compare that panel's contribution.
  import { mdiChevronRight } from '@mdi/js';
  import type { Snippet } from 'svelte';
  import { t, type Translations } from 'svelte-i18n';
  import DarkroomIcon from './DarkroomIcon.svelte';

  let {
    name,
    label,
    icon,
    open,
    enabled,
    summary,
    switchLabel,
    dimBody = true,
    onfold,
    ontoggle,
    children,
  }: {
    name: string;
    label: Translations;
    icon: string;
    open: boolean;
    enabled: boolean;
    /** Shown beside the title: the film, or how many values moved. */
    summary?: string;
    /** What the switch is called, when it stands for something narrower than the whole panel. */
    switchLabel?: Translations;
    /** Whether the body dims while the switch is off: false when the switch turns off only part of it. */
    dimBody?: boolean;
    onfold: () => void;
    ontoggle: () => void;
    children: Snippet;
  } = $props();
</script>

<section class="panel" class:off={!enabled} data-panel={name} aria-label={$t(label)}>
  <div class="head">
    <button type="button" class="title-button" onclick={onfold} aria-expanded={open}>
      <span class="chev" class:open><DarkroomIcon path={mdiChevronRight} size={14} /></span>
      <span class="icon"><DarkroomIcon path={icon} size={16} /></span>
      <span class="title">{$t(label)}</span>
      {#if summary}<span class="summary">{summary}</span>{/if}
    </button>
    <button
      type="button"
      class="switch"
      class:on={enabled}
      role="switch"
      aria-checked={enabled}
      aria-label={switchLabel ? $t(switchLabel) : $t('darkroom_panel_on', { values: { panel: $t(label) } })}
      title={switchLabel
        ? $t(switchLabel)
        : $t(enabled ? 'darkroom_panel_turn_off' : 'darkroom_panel_turn_on', { values: { panel: $t(label) } })}
      onclick={ontoggle}><span class="knob"></span></button
    >
  </div>
  <div class="fold" class:open inert={!open}>
    <div class="fold-inner">
      <div class="body" class:lit={!dimBody}>{@render children()}</div>
    </div>
  </div>
</section>

<style>
  .panel {
    border-bottom: 1px solid var(--line);
  }
  .head {
    display: flex;
    align-items: center;
    padding: 0 var(--pad) 0 calc(var(--pad) - 14px);
  }
  .title-button {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    padding: 12px 0 10px;
    text-align: left;
  }
  .chev {
    display: inline-grid;
    color: var(--muted);
    transition: transform var(--t-fold) var(--ease-out);
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .icon {
    display: inline-grid;
    color: var(--muted);
  }
  .title {
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .off .title {
    color: var(--muted);
  }
  .summary {
    margin-left: 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .switch {
    position: relative;
    flex: none;
    width: 26px;
    height: 14px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    transition:
      background-color var(--t-fade) ease-out,
      border-color var(--t-fade) ease-out;
  }
  .switch .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--muted);
    transition:
      transform var(--t-fold) var(--ease-out),
      background-color var(--t-fade) ease-out;
  }
  /* A switch that is on is state, so it takes the accent. */
  .switch.on {
    border-color: var(--accent);
  }
  .switch.on .knob {
    transform: translateX(12px);
    background: var(--accent);
  }
  .fold {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows var(--t-fold-exit) var(--ease-in-out);
  }
  .fold.open {
    grid-template-rows: 1fr;
    transition: grid-template-rows var(--t-fold) var(--ease-out);
  }
  .fold-inner {
    min-height: 0;
    overflow: hidden;
  }
  .fold-inner > * {
    opacity: 0;
    transform: translateY(-6px);
    transition:
      opacity var(--t-fade-exit) ease-in,
      transform var(--t-fold-exit) var(--ease-in-out);
  }
  .fold.open .fold-inner > * {
    opacity: 1;
    transform: none;
    transition:
      opacity var(--t-fade) ease-out 60ms,
      transform var(--t-fold) var(--ease-out);
  }
  .body {
    padding: 0 var(--pad) 14px;
  }
  .off .body:not(.lit) {
    opacity: 0.5;
  }
</style>
