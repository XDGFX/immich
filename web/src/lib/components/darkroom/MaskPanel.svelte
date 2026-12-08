<script lang="ts">
  // Immich fork: masking mode's panel. One row of tools that always work on the selected mask, the
  // tool in hand's settings under it, the masks with the selected one's components nested beneath,
  // then that mask's Amount and local sliders. Buttons carry their key; there is no hint text.
  import { type Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { AMOUNT_CONTROL, LOCAL_CONTROLS } from '#lib/darkroom/mask-controls.ts';
  import { rasterView } from '#lib/darkroom/mask-paint.ts';
  import { cropOf } from '#lib/darkroom/mask-view.ts';
  import { type MaskSession, type MaskTool } from '#lib/darkroom/masks.svelte.ts';
  import {
    BRUSH_FIELDS,
    MASK_LIMITS,
    RADIAL_FEATHER,
    localValue,
    type BrushSettings,
    type Mask,
    type MaskKind,
    type MaskLimit,
    type MaskOp,
  } from '@immich/edit-model';
  import {
    mdiBrush,
    mdiCircleOpacity,
    mdiDotsHorizontal,
    mdiEraser,
    mdiEyeOffOutline,
    mdiEyeOutline,
    mdiGradientVertical,
    mdiPlus,
  } from '@mdi/js';
  import { t, type Translations } from 'svelte-i18n';
  import CuratedSlider from './CuratedSlider.svelte';
  import DarkroomIcon from './DarkroomIcon.svelte';
  import MaskThumb from './MaskThumb.svelte';

  let {
    darkroom,
    masking,
    aspect,
  }: {
    darkroom: Darkroom;
    masking: MaskSession;
    /** The frame's shape, width over height, for the thumbnails. */
    aspect: number;
  } = $props();

  const TOOLS: { tool: MaskTool; icon: string; label: Translations; key: string }[] = [
    { tool: 'brush', icon: mdiBrush, label: 'darkroom_mask_tool_brush', key: 'K' },
    { tool: 'eraser', icon: mdiEraser, label: 'darkroom_mask_tool_eraser', key: 'E' },
    { tool: 'linear', icon: mdiGradientVertical, label: 'darkroom_mask_tool_linear', key: 'M' },
    { tool: 'radial', icon: mdiCircleOpacity, label: 'darkroom_mask_tool_radial', key: '⇧M' },
  ];
  const KIND_ICONS: Record<MaskKind, string> = {
    brush: mdiBrush,
    linear: mdiGradientVertical,
    radial: mdiCircleOpacity,
  };
  const KIND_LABELS: Record<MaskKind, Translations> = {
    brush: 'darkroom_mask_tool_brush',
    linear: 'darkroom_mask_tool_linear',
    radial: 'darkroom_mask_tool_radial',
  };
  /** What to say when the masks have all the engine can render of something. */
  const LIMIT_TEXT: Record<MaskLimit, { key: Translations; count?: number }> = {
    masks: { key: 'darkroom_mask_limit_masks', count: MASK_LIMITS.masks },
    comps: { key: 'darkroom_mask_limit_comps', count: MASK_LIMITS.comps },
    strokes: { key: 'darkroom_mask_limit_strokes' },
    points: { key: 'darkroom_mask_limit_points' },
  };
  /** Masks from an import or a sync that are past a limit already: sent thinned (the edit model's toEngineMasks). */
  const over = $derived(masking.overLimit);
  const limit = $derived(masking.limitHit ?? over);
  const OP_MARKS: Record<MaskOp, string> = { add: '+', subtract: '−', intersect: '∩' };
  const OP_LABELS: Record<MaskOp, Translations> = {
    add: 'darkroom_mask_op_add',
    subtract: 'darkroom_mask_op_subtract',
    intersect: 'darkroom_mask_op_intersect',
  };
  /** The brush's size is its own scale (Lightroom's has none either); the rest are shares. */
  const BRUSH_SLIDERS: { key: keyof BrushSettings; label: Translations; unit: string }[] = [
    { key: 'size', label: 'darkroom_control_size', unit: '' },
    { key: 'feather', label: 'darkroom_mask_feather', unit: ' %' },
    { key: 'flow', label: 'darkroom_mask_flow', unit: ' %' },
    { key: 'density', label: 'darkroom_mask_density', unit: ' %' },
  ];

  let renaming = $state<string | null>(null);
  let menu = $state<string | null>(null);

  const raster = $derived(rasterView(cropOf(darkroom.edit), aspect));

  const selected = $derived(masking.mask);
  const comp = $derived(masking.comp);
  /** The brush's settings show with either brush in hand, or with a brush component selected. */
  const showBrush = $derived(masking.brushing || (masking.tool === null && comp?.kind === 'brush'));

  const finishRename = (mask: Mask, input: HTMLInputElement) => {
    if (renaming !== mask.id) {
      return;
    }
    renaming = null;
    if (input.value.trim() && input.value.trim() !== mask.name) {
      masking.rename(mask.id, input.value);
    }
  };

  const act = (run: () => void) => {
    menu = null;
    run();
  };
</script>

{#snippet toolSlider(
  name: string,
  label: Translations,
  value: number,
  field: { min: number; max: number; step: number },
  oninput: (value: number) => void,
  onchange?: () => void,
  unit = '',
)}
  <label class="tool-slider">
    <span class="tool-name">{$t(label)}</span>
    <input
      type="range"
      min={field.min}
      max={field.max}
      step={field.step}
      {value}
      aria-label={$t(label)}
      data-setting={name}
      style:--at={`${((value - field.min) / (field.max - field.min)) * 100}%`}
      oninput={(event) => oninput(Number(event.currentTarget.value))}
      onchange={() => onchange?.()}
    />
    <span class="tool-value">{Math.round(value * 10) / 10}{unit}</span>
  </label>
{/snippet}

<section class="masks" data-testid="darkroom-masks" aria-label={$t('darkroom_mode_masks')}>
  <header>
    <h2 class="title">{$t('darkroom_mode_masks')}</h2>
    <button
      type="button"
      class="new"
      title={$t('darkroom_mask_new')}
      aria-label={$t('darkroom_mask_new')}
      onclick={() => masking.newMask()}><DarkroomIcon path={mdiPlus} size={14} /><kbd>N</kbd></button
    >
  </header>

  <div class="tools" role="toolbar" aria-label={$t('darkroom_mask_tools')}>
    {#each TOOLS as item (item.tool)}
      <button
        type="button"
        class="tool"
        class:on={masking.shownTool === item.tool}
        title={$t(item.label)}
        aria-label={$t(item.label)}
        aria-pressed={masking.shownTool === item.tool}
        data-tool={item.tool}
        onclick={() => masking.pick(item.tool)}
      >
        <DarkroomIcon path={item.icon} size={16} />
        <kbd>{item.key}</kbd>
      </button>
    {/each}
  </div>
  {#if limit}
    <p class="limit" role="status" data-testid="darkroom-mask-limit" data-limit={limit} data-over={over !== null}>
      {over && !masking.limitHit
        ? $t('darkroom_mask_over_limit')
        : $t(LIMIT_TEXT[limit].key, { values: { count: LIMIT_TEXT[limit].count ?? 0 } })}
    </p>
  {/if}

  <!-- The settings of the tool in hand sit with the tools, so they never read as develop sliders. -->
  {#if showBrush}
    <div class="settings" data-testid="darkroom-mask-settings" data-settings={masking.erasing ? 'eraser' : 'brush'}>
      {#each BRUSH_SLIDERS as slider (slider.key)}
        {@render toolSlider(
          slider.key,
          slider.label,
          masking.settings[slider.key],
          BRUSH_FIELDS[slider.key],
          (value) => masking.setBrush(slider.key, value),
          undefined,
          slider.unit,
        )}
      {/each}
    </div>
  {:else if masking.tool === null && comp && comp.kind !== 'brush'}
    <div class="settings" data-testid="darkroom-mask-settings" data-settings={comp.kind}>
      {#if comp.kind === 'radial'}
        {@render toolSlider(
          'feather',
          'darkroom_mask_feather',
          comp.feather,
          RADIAL_FEATHER,
          (value) => masking.setRadialFeather(value),
          () => masking.commitSlider({ key: 'darkroom_step_mask_feather' }),
          ' %',
        )}
      {/if}
      <label class="tool-slider check">
        <span class="tool-name"
          >{$t('darkroom_mask_invert_comp', { values: { kind: $t(KIND_LABELS[comp.kind]).toLowerCase() } })}</span
        >
        <input
          type="checkbox"
          checked={comp.invert}
          data-testid="darkroom-mask-invert-comp"
          onchange={() => masking.invertComp(comp.id)}
        />
      </label>
    </div>
  {/if}

  {#if masking.masks.length === 0}
    <p class="hint" data-testid="darkroom-mask-hint">{$t('darkroom_mask_empty_hint')}</p>
  {/if}
  {#if masking.masks.length > 0}
    <ul class="list" data-testid="darkroom-mask-list">
      {#each masking.masks as mask (mask.id)}
        <li class="mask" class:on={mask.id === masking.selectedMask} data-mask={mask.id} data-visible={mask.visible}>
          <div class="row">
            <button type="button" class="pick" onclick={() => masking.select(mask.id)}>
              <span
                class="thumb"
                role="presentation"
                data-testid="darkroom-mask-thumb"
                onpointerenter={() => (masking.hoverMask = mask.id)}
                onpointerleave={() => (masking.hoverMask = null)}><MaskThumb {mask} {raster} /></span
              >
              {#if renaming !== mask.id}
                <span class="name" role="presentation" ondblclick={() => (renaming = mask.id)}>{mask.name}</span>
              {/if}
            </button>
            {#if renaming === mask.id}
              <!-- The editor takes every key at the window, so Enter submits the form rather than reaching a key handler. -->
              <form
                class="rename-form"
                onsubmit={(event) => {
                  event.preventDefault();
                  finishRename(mask, event.currentTarget.elements[0] as HTMLInputElement);
                }}
              >
                <!-- svelte-ignore a11y_autofocus -->
                <input
                  class="rename"
                  autofocus
                  value={mask.name}
                  aria-label={$t('darkroom_mask_rename')}
                  onblur={(event) => finishRename(mask, event.currentTarget)}
                />
              </form>
            {/if}
            <button
              type="button"
              class="icon"
              class:off={!mask.visible}
              role="switch"
              aria-checked={mask.visible}
              aria-label={$t('darkroom_mask_show')}
              title={$t('darkroom_mask_show')}
              onclick={() => masking.toggleVisible(mask.id)}
              ><DarkroomIcon path={mask.visible ? mdiEyeOutline : mdiEyeOffOutline} size={14} /></button
            >
            <button
              type="button"
              class="icon"
              aria-label={$t('darkroom_mask_menu')}
              title={$t('darkroom_mask_menu')}
              aria-haspopup="menu"
              aria-expanded={menu === mask.id}
              onclick={() => (menu = menu === mask.id ? null : mask.id)}
              ><DarkroomIcon path={mdiDotsHorizontal} size={14} /></button
            >
            {#if menu === mask.id}
              <div class="menu" role="menu">
                <button type="button" role="menuitem" onclick={() => act(() => (renaming = mask.id))}
                  >{$t('darkroom_mask_rename')}</button
                >
                <button type="button" role="menuitem" onclick={() => act(() => masking.duplicate(mask.id))}
                  >{$t('darkroom_mask_duplicate')}</button
                >
                <button type="button" role="menuitem" onclick={() => act(() => masking.invert(mask.id))}
                  >{$t('darkroom_mask_invert')}</button
                >
                <button
                  type="button"
                  role="menuitem"
                  class="danger"
                  onclick={() => act(() => masking.deleteMask(mask.id))}>{$t('darkroom_mask_delete')}</button
                >
              </div>
            {/if}
          </div>
          {#if mask.id === masking.selectedMask && mask.comps.length > 0}
            <ul class="comps" data-testid="darkroom-mask-components">
              {#each mask.comps as item, index (item.id)}
                <li
                  class:on={item.id === masking.selectedComp}
                  data-component={item.id}
                  data-kind={item.kind}
                  data-operation={index === 0 ? 'add' : item.op}
                  data-inverted={item.invert}
                >
                  {#if index === 0}
                    <span class="op first">{OP_MARKS.add}</span>
                  {:else}
                    <button
                      type="button"
                      class="op"
                      title={$t(OP_LABELS[item.op])}
                      aria-label={$t(OP_LABELS[item.op])}
                      data-testid="darkroom-mask-operation"
                      onclick={() => masking.cycleOp(item.id)}>{OP_MARKS[item.op]}</button
                    >
                  {/if}
                  <button type="button" class="comp" onclick={() => masking.select(mask.id, item.id)}>
                    <DarkroomIcon path={KIND_ICONS[item.kind]} size={14} />
                    <span class="name">{$t(KIND_LABELS[item.kind])}</span>
                    {#if item.invert}<span class="inverted" title={$t('darkroom_mask_invert')}>⊘</span>{/if}
                  </button>
                  <button
                    type="button"
                    class="icon"
                    title={$t('darkroom_mask_delete_component')}
                    aria-label={$t('darkroom_mask_delete_component')}
                    onclick={() => masking.deleteComp(item.id)}>×</button
                  >
                </li>
              {/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <button
    type="button"
    class="overlay-switch"
    role="switch"
    aria-checked={masking.overlayOn}
    aria-label={$t('darkroom_mask_overlay')}
    onclick={() => masking.toggleOverlay()}
  >
    <span>{$t('darkroom_mask_overlay')}</span>
    <kbd>O</kbd>
    <span class="switch" class:on={masking.overlayOn}><span class="knob"></span></span>
  </button>

  {#if selected}
    <div class="adjust" data-testid="darkroom-mask-sliders">
      <CuratedSlider
        control={AMOUNT_CONTROL}
        value={selected.amount}
        oninput={(value) => masking.setAmount(value)}
        onchange={() =>
          masking.commitSlider({
            key: 'darkroom_step_slider',
            values: { panel: selected.name },
            terms: { control: AMOUNT_CONTROL.label },
          })}
      />
      {#each LOCAL_CONTROLS as group (group.group)}
        <h3 class="group" data-group={group.group}>{$t(group.label)}</h3>
        {#each group.controls as control (control.key)}
          <CuratedSlider
            {control}
            value={localValue(selected, control.key)}
            oninput={(value) => masking.setAdjustment(control.key, value)}
            onchange={() =>
              masking.commitSlider({
                key: 'darkroom_step_slider',
                values: { panel: selected.name },
                terms: { control: control.label },
              })}
          />
        {/each}
      {/each}
    </div>
  {/if}
</section>

<style>
  .masks {
    padding: 14px var(--pad) 22px;
  }
  button {
    color: inherit;
    font: inherit;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }
  .title {
    margin: 0;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  /* Key labels: quiet, in the button's corner. */
  kbd {
    font: inherit;
    font-size: 10px;
    line-height: 1;
    color: var(--muted);
    opacity: 0.7;
  }
  .new {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    border-radius: var(--r-sm);
    color: var(--muted);
  }
  .new:hover {
    color: var(--ink);
  }
  .tools {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
  }
  .limit {
    margin: 8px 0 0;
    color: var(--muted);
    font-size: 12.5px;
  }
  .hint {
    margin: 12px 0 0;
    color: var(--muted);
    font-size: 12.5px;
  }
  /* Square option buttons: lifted faintly on hover, raised when chosen. */
  .tool {
    position: relative;
    display: grid;
    place-items: center;
    height: 36px;
    border-radius: var(--r-sm);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    color: var(--muted);
    transition:
      color var(--t-fade) ease-out,
      background var(--t-fade) ease-out,
      box-shadow var(--t-fade) ease-out;
  }
  .tool kbd {
    position: absolute;
    right: 4px;
    bottom: 3px;
  }
  .tool:hover {
    color: var(--ink);
    background: rgb(255 255 255 / 0.04);
  }
  .tool.on {
    color: var(--ink);
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .settings {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 8px;
  }
  .tool-slider {
    display: grid;
    grid-template-columns: 64px 1fr 34px;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .tool-slider.check {
    grid-template-columns: auto auto;
    justify-content: start;
    gap: 8px;
    padding-top: 4px;
  }
  .tool-slider.check input {
    accent-color: var(--accent);
  }
  .tool-value {
    text-align: right;
    color: var(--ink);
  }
  .tool-slider input[type='range'] {
    appearance: none;
    height: 14px;
    background: linear-gradient(90deg, var(--ink) var(--at), var(--line-strong) var(--at)) center / 100% 1px no-repeat;
  }
  .tool-slider input[type='range']::-webkit-slider-thumb {
    appearance: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--ink);
  }
  .tool-slider input[type='range']::-moz-range-thumb {
    width: 10px;
    height: 10px;
    border: 0;
    border-radius: 50%;
    background: var(--ink);
  }
  .list,
  .comps {
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 2px;
    border-radius: var(--r-sm);
  }
  .mask.on > .row {
    background: var(--raised);
  }
  .pick,
  .comp {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 9px;
    min-width: 0;
    padding: 5px 6px;
    text-align: left;
  }
  .thumb {
    flex: none;
    width: 36px;
    height: 26px;
    overflow: hidden;
    border-radius: var(--r-xs);
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rename-form {
    display: flex;
    flex: 1;
    min-width: 0;
  }
  .mask:has(.rename-form) .pick {
    flex: none;
  }
  .rename {
    flex: 1;
    min-width: 0;
    padding: 1px 4px;
    border-radius: var(--r-xs);
    background: #000;
    box-shadow: inset 0 0 0 1px var(--line-strong);
    color: var(--ink);
    font: inherit;
  }
  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: var(--r-sm);
    color: var(--muted);
  }
  .icon:hover {
    color: var(--ink);
  }
  .icon.off {
    opacity: 0.5;
  }
  .menu {
    position: absolute;
    top: 100%;
    right: 0;
    z-index: 2;
    display: grid;
    min-width: 140px;
    padding: 4px;
    border-radius: var(--r-md);
    background: var(--raised);
    box-shadow:
      0 0 0 1px var(--line-strong),
      0 8px 24px rgb(0 0 0 / 0.6);
  }
  .menu button {
    padding: 6px 10px;
    border-radius: var(--r-sm);
    text-align: left;
  }
  .menu button:hover {
    background: rgb(255 255 255 / 0.06);
  }
  .menu .danger {
    color: var(--accent);
  }
  .comps {
    margin: 2px 0 6px 20px;
  }
  .comps li {
    display: flex;
    align-items: center;
    gap: 2px;
    border-radius: var(--r-sm);
    color: var(--muted);
    font-size: 13px;
  }
  .comps li.on {
    color: var(--ink);
  }
  .op {
    display: grid;
    flex: none;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: var(--r-xs);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    font-size: 13px;
  }
  .op.first {
    box-shadow: none;
    opacity: 0.5;
  }
  button.op:hover {
    color: var(--ink);
    background: rgb(255 255 255 / 0.06);
  }
  .inverted {
    color: var(--muted);
  }
  .overlay-switch {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    margin-top: 12px;
    padding: 6px 0;
    color: var(--muted);
    font-size: 13px;
  }
  .overlay-switch .switch {
    position: relative;
    width: 26px;
    height: 14px;
    margin-left: auto;
    border-radius: 7px;
    background: var(--line-strong);
    transition: background var(--t-fade) ease-out;
  }
  .overlay-switch .switch.on {
    background: var(--accent);
  }
  .overlay-switch .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--ink);
    transition: transform var(--t-fade) var(--ease-out);
  }
  .overlay-switch .switch.on .knob {
    transform: translateX(12px);
  }
  .adjust {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
  .group {
    margin: 12px 0 0;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
  }
</style>
