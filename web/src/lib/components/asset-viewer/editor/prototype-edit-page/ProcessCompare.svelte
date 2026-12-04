<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21): an edit on its own process version against the same edit
  // on the current one, over the photo. `split` drags a divider and asks Keep / Update; `hold` shows
  // one or the other while a button is held elsewhere.
  import type { AssetResponseDto } from '@immich/sdk';
  import { CURRENT_PROCESS, edits, processFilter } from './edits-state.svelte.ts';
  import { previewUrl } from './media.ts';

  let {
    asset,
    mode = 'split',
    showNew = false,
  }: { asset: AssetResponseDto; mode?: 'split' | 'hold'; showNew?: boolean } = $props();

  const src = $derived(previewUrl(asset));
  const e = $derived(edits.current);
  let split = $state(50);
  let box = $state<HTMLDivElement>();
  let dragging = false;

  function move(ev: PointerEvent) {
    if (dragging && box) {
      const r = box.getBoundingClientRect();
      split = Math.min(100, Math.max(0, ((ev.clientX - r.left) / r.width) * 100));
    }
  }
</script>

<div class="pc" role="presentation">
  {#if mode === 'hold'}
    <img {src} alt="" style:filter={processFilter(e.snap, showNew ? CURRENT_PROCESS : e.process)} />
    <span class="tag">{showNew ? `Process ${CURRENT_PROCESS}` : `Process ${e.process}, as saved`}</span>
  {:else}
    <div
      class="stage"
      bind:this={box}
      role="presentation"
      onpointermove={move}
      onpointerup={() => (dragging = false)}
      onpointerleave={() => (dragging = false)}
    >
      <img {src} alt="" style:filter={processFilter(e.snap, CURRENT_PROCESS)} />
      <img
        {src}
        alt=""
        class="over"
        style:clip-path={`inset(0 ${100 - split}% 0 0)`}
        style:filter={processFilter(e.snap, e.process)}
      />
      <button
        type="button"
        class="handle"
        aria-label="Drag to compare"
        style:left={`${split}%`}
        onpointerdown={() => (dragging = true)}><i></i></button
      >
      <span class="tag l">Process {e.process}, as saved</span>
      <span class="tag r">Process {CURRENT_PROCESS}</span>
    </div>
    <div class="bar">
      <span class="what"
        >Updating keeps this edit as it is and saves a copy on process {CURRENT_PROCESS} as the current edit.</span
      >
      <button type="button" class="btn" onclick={() => (edits.comparing = false)}>Keep process {e.process}</button>
      <button type="button" class="btn primary" onclick={() => edits.updateProcess()}>Update</button>
    </div>
  {/if}
</div>

<style>
  .pc {
    position: absolute;
    inset: 28px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    background: var(--stage);
    z-index: 3;
    animation: in var(--t-fade) ease-out;
  }
  @keyframes in {
    from {
      opacity: 0;
    }
  }
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    touch-action: none;
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    user-select: none;
    pointer-events: none;
  }
  .pc > img {
    position: absolute;
  }
  .handle {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 24px;
    transform: translateX(-50%);
    cursor: ew-resize;
  }
  .handle i {
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--ink);
  }
  .tag {
    position: absolute;
    top: 10px;
    left: 10px;
    padding: 3px 8px;
    border-radius: var(--r-sm);
    background: rgb(0 0 0 / 0.65);
    font-size: 12px;
    color: var(--ink);
  }
  .tag.r {
    left: auto;
    right: 10px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }
  .what {
    flex: 1;
    color: var(--muted);
    font-size: 13px;
  }
  .btn {
    height: 30px;
    padding: 0 14px;
    border-radius: var(--r-md);
    border: 1px solid var(--line-strong);
    font-size: 13px;
  }
  .btn:hover {
    background: var(--raised);
  }
  .btn.primary {
    border-color: var(--ink);
    background: var(--ink);
    color: #000;
  }
</style>
