<script lang="ts">
  // Immich fork: the darkroom's latency, shown over the photo with Shift+L (remembered in this
  // browser): for each change, input to its first and settled paint, the engine that drew it, the
  // frame's size and where the settled frame's time went (latency-readout.ts); and how long the GPU
  // took to take over. Each line is logged to the console as well, to copy.
  import type { Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { LatencyReadout, formatLine } from '#lib/darkroom/latency-readout.ts';
  import { onMount } from 'svelte';
  import { t } from 'svelte-i18n';

  let { room }: { room: Darkroom } = $props();

  /** The lines shown, newest first. */
  const KEPT = 8;
  let lines = $state<string[]>([]);
  let gpuAfter = $state<number | null>(null);

  onMount(() => {
    const readout = new LatencyReadout((line) => {
      const text = formatLine(line);
      lines = [text, ...lines].slice(0, KEPT);
      if (room.latencyShown) {
        console.info(`[latency] ${text}`);
      }
    });
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        readout.take({
          name: entry.name,
          at: entry.startTime,
          detail: ((entry as PerformanceMark).detail as Record<string, unknown> | null) ?? null,
        });
      }
      gpuAfter = readout.gpuAfter;
    });
    // Buffered: the preview marks its opening before this is mounted.
    observer.observe({ type: 'mark', buffered: true });
    return () => observer.disconnect();
  });
</script>

{#if room.latencyShown}
  <div class="readout" data-testid="darkroom-latency" role="status">
    <p class="gpu">
      {gpuAfter === null
        ? $t('darkroom_latency_cpu')
        : $t('darkroom_latency_gpu', { values: { seconds: (gpuAfter / 1000).toFixed(1) } })}
    </p>
    {#each lines as line, index (index)}
      <p>{line}</p>
    {/each}
  </div>
{/if}

<style>
  .readout {
    position: absolute;
    left: 24px;
    bottom: 24px;
    z-index: 2;
    max-width: min(640px, calc(100% - 48px));
    padding: 6px 10px;
    border-radius: var(--r-sm);
    background: rgb(0 0 0 / 0.72);
    color: var(--ink);
    font:
      11.5px/1.5 ui-monospace,
      monospace;
    pointer-events: none;
  }
  p {
    margin: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .gpu {
    color: var(--muted);
  }
</style>
