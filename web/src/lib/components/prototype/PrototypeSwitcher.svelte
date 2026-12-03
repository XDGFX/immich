<script lang="ts">
  // PROTOTYPE, throwaway: floating variant switcher. Dev builds only.
  import { goto } from '$app/navigation';

  let {
    variants,
    current = $bindable(),
  }: { variants: { key: string; name: string }[]; current: string } = $props();

  const index = $derived(Math.max(0, variants.findIndex((v) => v.key === current)));

  function go(delta: number) {
    current = variants[(index + delta + variants.length) % variants.length].key;
    const url = new URL(window.location.href);
    url.searchParams.set('variant', current);
    void goto(url, { state: {}, shallow: true, replaceState: true });
  }

  function onkeydown(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, [contenteditable]') || !e.altKey) {
      return;
    }
    if (e.key === 'ArrowLeft') {
      go(-1);
    } else if (e.key === 'ArrowRight') {
      go(1);
    }
  }
</script>

<svelte:window {onkeydown} />

{#if import.meta.env.DEV}
  <div class="fixed bottom-4 left-1/2 z-[2000] flex -translate-x-1/2 items-center gap-3 rounded-full bg-yellow-300 px-3 py-1.5 text-sm font-medium text-black shadow-xl ring-2 ring-black">
    <button type="button" onclick={() => go(-1)} aria-label="Previous variant">◀</button>
    <span>{variants[index].key} ({variants[index].name})</span>
    <button type="button" onclick={() => go(1)} aria-label="Next variant">▶</button>
    <span class="text-xs opacity-60">⌥← ⌥→</span>
  </div>
{/if}
