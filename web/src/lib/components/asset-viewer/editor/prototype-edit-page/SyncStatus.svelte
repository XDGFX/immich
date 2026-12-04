<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // The running job's status line with Cancel, then a toast with Undo. `phone` draws a
  // progress bar along the bottom and a snackbar instead.
  import { job } from './sync-state.svelte.ts';

  let { phone = false }: { phone?: boolean } = $props();

  const pct = $derived(job.targets.length ? (job.done / job.targets.length) * 100 : 0);
</script>

{#if job.status === 'running'}
  <div class={['status', phone && 'phone']} role="status">
    <div class="bar"><span style:width={`${pct}%`}></span></div>
    <span class="line">{job.statusLine}</span>
    <button type="button" onclick={() => job.cancel()}>cancel</button>
  </div>
{:else if job.status !== 'idle'}
  <div class={['status toast', phone && 'phone']} role="status">
    <span class="line">{job.statusLine}</span>
    {#if job.status !== 'undone'}<button type="button" class="undo" onclick={() => job.undo()}>undo</button>{/if}
    <button type="button" onclick={() => job.dismiss()} aria-label="Dismiss">✕</button>
  </div>
{/if}

<style>
  .status {
    position: fixed;
    right: 20px;
    bottom: 64px;
    z-index: 1400;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 14px;
    max-width: 440px;
    padding: 10px 14px;
    background: var(--bench);
    border: 1px solid var(--line);
    color: var(--ink);
    font-size: 14px;
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.5);
  }
  .bar {
    flex: 1 0 100%;
    height: 3px;
    background: var(--line);
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--safe);
    transition: width 50ms linear;
  }
  .line {
    flex: 1;
  }
  button {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 15px;
    color: var(--muted);
  }
  button:hover {
    color: var(--ink);
  }
  .undo {
    color: var(--ink);
    text-decoration: underline;
    text-decoration-color: var(--safe);
  }
  /* Phone: a snackbar above the tool row, with the bar along its bottom edge. */
  .phone {
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: 84px;
    max-width: none;
    border-radius: 10px;
  }
  .phone .bar {
    order: 3;
  }
</style>
