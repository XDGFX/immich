<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // The one dialog behind "Sync…", "Copy edit…" and "Paste edit": what goes where.
  import PartsPicker from './PartsPicker.svelte';
  import type { Parts } from './sync-state.svelte.ts';

  let {
    title,
    intro,
    parts,
    fixedParts,
    editedLine,
    confirm,
    onConfirm,
    onCancel,
  }: {
    title: string;
    intro?: string;
    /** Editable parts; or `fixedParts`, a read-only summary. */
    parts?: Parts;
    fixedParts?: string;
    editedLine?: string;
    confirm: string;
    onConfirm: () => void;
    onCancel: () => void;
  } = $props();
</script>

<div class="scrim" role="presentation" onclick={onCancel}>
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-label={title}
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => e.stopPropagation()}
  >
    <h2>{title}</h2>
    {#if intro}<p class="intro">{intro}</p>{/if}
    {#if parts}
      <PartsPicker {parts} />
    {:else if fixedParts}
      <p class="fixed"><span>parts</span>{fixedParts}</p>
    {/if}
    {#if editedLine}<p class="edited">{editedLine}</p>{/if}
    <div class="buttons">
      <button type="button" class="cancel" onclick={onCancel}>cancel</button>
      <button type="button" class="go" onclick={onConfirm}>{confirm}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 1500;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.55);
  }
  .dialog {
    width: min(440px, calc(100vw - 32px));
    max-height: calc(100vh - 80px);
    overflow-y: auto;
    padding: 18px 22px;
    background: var(--bench);
    border: 1px solid var(--line);
    color: var(--ink);
    box-shadow: 0 20px 60px rgb(0 0 0 / 0.6);
  }
  h2 {
    margin: 0 0 6px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 20px;
    font-weight: 500;
  }
  .intro,
  .edited {
    font-size: 14px;
    color: var(--muted);
    margin: 0 0 12px;
  }
  .edited {
    margin: 12px 0 0;
    padding-left: 8px;
    box-shadow: inset 2px 0 var(--safe);
    color: var(--ink);
  }
  .fixed {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 16px;
  }
  .fixed span {
    margin-right: 8px;
    color: var(--muted);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 12px;
    margin-top: 18px;
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 16px;
  }
  .cancel {
    color: var(--muted);
  }
  .go {
    padding: 2px 16px;
    background: var(--ink);
    color: var(--bench);
  }
</style>
