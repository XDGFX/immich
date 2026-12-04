<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#21), variant C: every edit of this original as a small print,
  // between the photo and the filmstrip. V shows or hides it. Click a print to make it current.
  // Updating an old print adds a new one beside it; the old one stays.
  import type { AssetResponseDto } from '@immich/sdk';
  import { CURRENT_PROCESS, edits, processFilter } from './edits-state.svelte.ts';
  import { thumbUrl } from './media.ts';

  let { asset }: { asset: AssetResponseDto } = $props();
  const thumb = $derived(thumbUrl(asset));

  function onkeydown(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t.closest('input[type=text], textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) {
      return;
    }
    if (e.key.toLowerCase() === 'v') {
      edits.stripOpen = !edits.stripOpen;
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="fold" class:open={edits.stripOpen} inert={!edits.stripOpen}>
  <div class="fold-inner">
    <div class="prints">
      <span class="label">Edits <kbd>V</kbd></span>
      {#each edits.entries as e (e.id)}
        {@const old = e.process !== null && e.process < CURRENT_PROCESS}
        <div class="print" class:on={e.id === edits.currentId}>
          <button type="button" class="pic" onclick={() => edits.choose(e.id)} title={`${e.name}, ${e.when}`}>
            <img src={thumb} alt="" style:filter={processFilter(e.snap, e.process)} />
            {#if old}<span class="pv">P{e.process}</span>{/if}
            {#if e.kind !== 'saved'}<span class="unsaved" title="Not stored; read from the photo and its sidecar"
              ></span>{/if}
          </button>
          <span class="cap">{e.name}</span>
          <span class="sub"
            >{#if old}<button
                type="button"
                class="upd"
                onclick={() => {
                  edits.choose(e.id);
                  edits.comparing = true;
                }}>Update…</button
              >{:else}{e.when}{/if}</span
          >
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .fold {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows var(--t-fold-exit) var(--ease-in-out);
    border-top: 1px solid var(--line);
  }
  .fold.open {
    grid-template-rows: 1fr;
    transition-duration: var(--t-fold);
    transition-timing-function: var(--ease-out);
  }
  .fold-inner {
    min-height: 0;
    overflow: hidden;
  }
  .prints {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 12px var(--pad);
    overflow-x: auto;
  }
  .label {
    flex: none;
    width: 64px;
    padding-top: 4px;
    font-size: 13px;
    color: var(--muted);
  }
  kbd {
    font-size: 11px;
    color: var(--muted);
    margin-left: 4px;
  }
  .print {
    flex: none;
    width: 96px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    animation: arrive var(--t-layout) var(--ease-out);
  }
  @keyframes arrive {
    from {
      opacity: 0;
      transform: translateX(-12px);
    }
  }
  .pic {
    position: relative;
    aspect-ratio: 3 / 2;
    border-radius: var(--r-sm);
    overflow: hidden;
    outline: 1px solid var(--line);
    outline-offset: 0;
  }
  .print.on .pic {
    outline: 1.5px solid var(--accent);
    outline-offset: 2px;
  }
  .pic img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .pv {
    position: absolute;
    top: 4px;
    right: 4px;
    padding: 0 4px;
    border-radius: var(--r-xs);
    background: var(--accent);
    color: #000;
    font-size: 10px;
    line-height: 14px;
    font-weight: 600;
  }
  .unsaved {
    position: absolute;
    inset: 0;
    border: 1px dashed rgb(255 255 255 / 0.5);
    border-radius: inherit;
  }
  .cap {
    margin-top: 4px;
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .print:not(.on) .cap {
    color: var(--muted);
  }
  .sub {
    font-size: 11px;
    color: var(--muted);
  }
  .upd {
    color: var(--accent);
    font-size: 11px;
  }
</style>
