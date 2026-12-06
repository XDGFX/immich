<script lang="ts">
  // Immich fork: a running sync's status line with Cancel; once it ends, a toast with Undo that
  // dismisses itself.
  import type { ClientSyncStatus } from '#lib/darkroom/sync.svelte.ts';
  import { t } from 'svelte-i18n';

  let {
    status,
    done,
    total,
    oncancel,
    onundo,
    ondismiss,
  }: {
    status: ClientSyncStatus;
    done: number;
    total: number;
    oncancel: () => void;
    /** Absent when this sync has no Undo here. */
    onundo?: () => void;
    ondismiss: () => void;
  } = $props();

  /** How long an ended sync's toast stays, and an undone one's. */
  const TOAST_MS = 12_000;
  const UNDONE_MS = 4000;

  $effect(() => {
    if (status === 'idle' || status === 'running') {
      return;
    }
    const timer = setTimeout(ondismiss, status === 'undone' ? UNDONE_MS : TOAST_MS);
    return () => clearTimeout(timer);
  });
</script>

{#if status === 'running'}
  <div class="status" role="status" data-testid="darkroom-sync-status" data-done={done} data-total={total}>
    <div class="bar"><span style:width={`${total ? (done / total) * 100 : 0}%`}></span></div>
    <span class="line">{$t('darkroom_sync_progress', { values: { done, total } })}</span>
    <button type="button" onclick={oncancel}>{$t('darkroom_sync_cancel')}</button>
  </div>
{:else if status !== 'idle'}
  <div
    class="status toast"
    role="status"
    data-testid="darkroom-sync-toast"
    data-status={status}
    data-done={done}
    data-total={total}
  >
    <span class="line">
      {#if status === 'finished'}
        {$t('darkroom_sync_finished', { values: { count: done } })}
      {:else if status === 'cancelled'}
        {$t('darkroom_sync_cancelled', { values: { done, total } })}
      {:else}
        {$t('darkroom_sync_undone')}
      {/if}
    </span>
    {#if status !== 'undone' && onundo}
      <button type="button" class="undo" onclick={onundo}>{$t('darkroom_sync_undo')}</button>
    {/if}
    <button type="button" onclick={ondismiss} aria-label={$t('darkroom_sync_dismiss')}>×</button>
  </div>
{/if}

<style>
  /* Sits in the strip's bar, above the thumbnails it describes. */
  .status {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    padding: 3px 10px;
    border-radius: var(--r-sm);
    font-size: 12.5px;
  }
  .toast {
    background: var(--raised);
    border: 1px solid var(--line-strong);
    animation: arrive var(--t-fade) var(--ease-out);
  }
  @keyframes arrive {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }
  .bar {
    width: 80px;
    height: 2px;
    background: var(--line);
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width var(--t-fade) ease-out;
  }
  .line {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button {
    color: var(--muted) !important;
  }
  button:hover {
    color: var(--ink) !important;
  }
  .undo {
    color: var(--ink) !important;
    text-decoration: underline;
    text-decoration-color: var(--accent);
  }
</style>
