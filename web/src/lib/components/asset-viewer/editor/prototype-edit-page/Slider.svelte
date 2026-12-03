<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#9). Double-click resets; release records one history step.
  import { protoEdit, type Control } from './prototype-state.svelte.ts';

  let { control, compact = false }: { control: Control; compact?: boolean } = $props();
  const value = $derived(protoEdit.current.values[control.key]);
</script>

<label class={['block select-none', compact ? 'py-0.5' : 'py-1']} ondblclick={() => protoEdit.reset(control.key)}>
  <div class="flex justify-between text-xs text-gray-300">
    <span>{control.label}</span>
    <span class="tabular-nums text-gray-400">{protoEdit.fmt(value)}</span>
  </div>
  <input
    type="range"
    class="w-full accent-immich-dark-primary"
    min={control.min}
    max={control.max}
    step={control.step ?? 1}
    {value}
    oninput={(e) => protoEdit.set(control.key, Number(e.currentTarget.value))}
    onchange={() => protoEdit.done(control.key)}
  />
</label>
