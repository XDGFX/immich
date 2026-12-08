<script lang="ts">
  // Immich fork: the Lens panel's body, after Lightroom's Lens Corrections profile tab. Make, Model
  // and Profile menus, with no Profile / Manual tab: the panel's own switch is Enable Profile
  // Corrections, and Lightroom's manual distortion and vignetting are sliders below the profile,
  // applied on top of it. The Model field shows the lens the original records beside the lens
  // chosen, and the Profile menu lists sources in the order a new edit chooses in.
  import { LENS_GROUPS } from '#lib/darkroom/controls.ts';
  import type { Darkroom, StepLabel } from '#lib/darkroom/darkroom.svelte.ts';
  import { getEngine } from '#lib/darkroom/engine-instance.ts';
  import {
    chosenProfileId,
    lensMakers,
    lensModels,
    lensScalesInUse,
    pickProfile,
    plainMaker,
    profileChoices,
    profileForModel,
    shownLens,
    spellingsOf,
    type LensModel,
    type LensfunCatalogue,
    type ProfileChoice,
  } from '#lib/darkroom/lens.ts';
  import { lensfunLenses, lensfunMakers } from '#lib/engine/lens.ts';
  import { toRequestLens, uncorrectedLens, type LensPart, type OriginalLens } from '@immich/edit-model';
  import { mdiChevronDown } from '@mdi/js';
  import { onMount } from 'svelte';
  import { t } from 'svelte-i18n';
  import CuratedSlider from './CuratedSlider.svelte';
  import DarkroomIcon from './DarkroomIcon.svelte';

  let {
    room,
    original,
  }: {
    room: Darkroom;
    /** What immich-render says of the original's lens; null when it could not be asked. */
    original: OriginalLens | null;
  } = $props();

  const lens = $derived(room.edit.parts.lens);
  /** Lensfun's makers and, per maker opened, its lenses: the bundle's own catalogue. */
  let catalogueMakers = $state.raw<string[]>([]);
  let catalogue = $state.raw<LensfunCatalogue>({});
  /** A maker picked in the Make menu, until one of its lenses is picked. */
  let browsing = $state<string | null>(null);
  let open = $state(false);
  let menu = $state<HTMLElement>();

  const chosen = $derived(shownLens(lens, original));
  const maker = $derived(browsing ?? chosen?.maker ?? null);
  const makers = $derived(lensMakers(original, catalogueMakers, chosen));
  const models = $derived(maker ? lensModels(original, maker, catalogue) : []);
  const isChosen = (model: LensModel) =>
    browsing === null && chosen !== null && model.model.toLowerCase() === chosen.model.toLowerCase();
  const shown = $derived(browsing === null ? (models.find((model) => isChosen(model)) ?? chosen) : null);
  const choices = $derived(profileChoices(lens, original, shown));
  const chosenId = $derived(chosenProfileId(lens, original));
  const request = $derived(toRequestLens(lens));
  /** Lightroom's scales act on a correction in use, and only on what its data carries. */
  const scales = $derived(lensScalesInUse(lens, original));
  const correcting = $derived(request.builtIn || request.profile !== null);
  /** Why nothing corrects the detected lens, while nothing does. */
  const uncorrected = $derived(correcting ? null : uncorrectedLens(original));

  onMount(() => {
    void getEngine()
      .then((engine) => lensfunMakers(engine))
      .then((found) => (catalogueMakers = found))
      .catch(() => {});
    const close = (event: PointerEvent) => {
      if (open && menu && !menu.contains(event.target as Node)) {
        open = false;
      }
    };
    addEventListener('pointerdown', close);
    return () => removeEventListener('pointerdown', close);
  });

  // A maker's Lensfun lenses are loaded the first time the Model menu needs them.
  $effect(() => {
    // The bundle finds a maker only by Lensfun's own spellings of it, of which there may be several.
    const wanted = maker ? spellingsOf(maker, catalogueMakers).filter((name) => !Object.hasOwn(catalogue, name)) : [];
    for (const name of wanted) {
      void getEngine()
        .then((engine) => lensfunLenses(engine, name))
        .then((lenses) => (catalogue = { ...catalogue, [name]: lenses }))
        .catch(() => {});
    }
  });

  const choiceLabel = (choice: ProfileChoice) => {
    switch (choice.kind) {
      case 'built-in': {
        return $t('darkroom_lens_profile_built_in');
      }
      case 'none': {
        return $t('darkroom_lens_profile_none');
      }
      case 'lensfun': {
        return $t('darkroom_lens_profile_lensfun', { values: { model: choice.profile.model } });
      }
      case 'adobe': {
        const name = choice.profile.name ?? choice.profile.file ?? choice.profile.digest ?? '';
        return choice.available ? name : $t('darkroom_lens_profile_unavailable', { values: { profile: name } });
      }
    }
  };

  /** One change to the lens part, recorded as one history step. */
  const apply = (next: LensPart, label: StepLabel) => {
    for (const [key, value] of Object.entries(next)) {
      room.set('lens', key as never, value as never);
    }
    room.commit(label, 'profile');
  };

  const pick = (choice: ProfileChoice) => {
    browsing = null;
    open = false;
    apply(pickProfile(lens, choice, original), {
      key: 'darkroom_step_lens_profile',
      values: { profile: choiceLabel(choice) },
    });
  };

  const pickModel = (model: LensModel) => {
    const profile = profileForModel(original, model);
    if (profile) {
      pick(
        profile.source === 'adobe'
          ? { id: '', kind: 'adobe', profile, available: true }
          : { id: '', kind: 'lensfun', profile, available: true },
      );
    }
  };

  const pickMaker = (next: string) => {
    browsing = next === '' || next.toLowerCase() === chosen?.maker.toLowerCase() ? null : next;
    open = browsing !== null;
  };
</script>

<div class="lens" data-testid="darkroom-lens" data-profile={chosenId} data-built-in={request.builtIn}>
  <div class="grid" class:dim={!lens.enabled}>
    <span class="k">{$t('darkroom_lens_make')}</span>
    <select
      aria-label={$t('darkroom_lens_make')}
      data-testid="darkroom-lens-make"
      value={maker ? plainMaker(maker) : ''}
      disabled={!lens.enabled}
      onchange={(event) => pickMaker(event.currentTarget.value)}
    >
      {#if maker === null}<option value="">{$t('darkroom_lens_choose')}</option>{/if}
      {#each makers as name (name)}
        <option value={name}>{name}</option>
      {/each}
    </select>

    <span class="k">{$t('darkroom_lens_model')}</span>
    <div class="menu" bind:this={menu}>
      <button
        type="button"
        class="field"
        disabled={!lens.enabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid="darkroom-lens-model"
        data-model={shown?.model ?? ''}
        onclick={() => (open = !open)}
      >
        <span class="txt">
          <span class="chosen">{shown?.model ?? $t('darkroom_lens_choose')}</span>
          <!-- That the photo records no lens is said until a make is chosen; after, it reads as this menu's state. -->
          {#if original?.model || maker === null}
            <span class="sub" data-testid="darkroom-lens-detected" data-lens={original?.model ?? ''}>
              {original?.model
                ? $t('darkroom_lens_detected', { values: { lens: original.model } })
                : $t('darkroom_lens_not_detected')}
            </span>
          {/if}
        </span>
        <span class="chev" class:open aria-hidden="true"><DarkroomIcon path={mdiChevronDown} size={14} /></span>
      </button>
      {#if open}
        <ul class="list" role="listbox" aria-label={$t('darkroom_lens_model')} data-testid="darkroom-lens-models">
          {#each models as model (model.model)}
            <li role="option" aria-selected={isChosen(model)} data-detected={model.detected}>
              <button type="button" class:on={isChosen(model)} onclick={() => pickModel(model)}>
                <span>{model.model}</span>
                <span class="sub">
                  {model.sources.map((source) => $t(`darkroom_lens_source_${source}`)).join(' · ')}{#if model.detected}
                    · {$t('darkroom_lens_detected_mark')}{/if}
                </span>
              </button>
            </li>
          {:else}
            <li class="empty">{$t('darkroom_lens_no_models')}</li>
          {/each}
        </ul>
      {/if}
    </div>

    <span class="k">{$t('darkroom_lens_profile')}</span>
    <select
      aria-label={$t('darkroom_lens_profile')}
      data-testid="darkroom-lens-profile"
      value={chosenId}
      disabled={!lens.enabled}
      onchange={(event) => {
        const { value } = event.currentTarget;
        const choice = choices.find((item) => item.id === value);
        if (choice) {
          pick(choice);
        }
      }}
    >
      {#each choices as choice (choice.id)}
        <option value={choice.id} data-kind={choice.kind}>{choiceLabel(choice)}</option>
      {/each}
    </select>
  </div>

  {#if request.builtIn}
    <p class="note" data-testid="darkroom-lens-built-in">{$t('darkroom_lens_built_in_applied')}</p>
  {/if}
  {#if lens.enabled && !correcting && !uncorrected}
    <p class="note" data-testid="darkroom-lens-none">{$t('darkroom_lens_correcting_nothing')}</p>
  {/if}
  {#if uncorrected}
    <p class="note" data-testid="darkroom-lens-uncorrected" data-reason={uncorrected}>
      {$t(
        uncorrected === 'no-focal-length'
          ? 'darkroom_lens_uncorrected_no_focal_length'
          : 'darkroom_lens_uncorrected_no_profile',
      )}
    </p>
  {/if}

  {#each [LENS_GROUPS.scales, LENS_GROUPS.manual] as group (group.label)}
    <h3 class="group">{$t(group.label)}</h3>
    {#if group === LENS_GROUPS.scales && correcting && Object.values(scales).includes(false)}
      <p class="note" data-testid="darkroom-lens-scales-note">{$t('darkroom_lens_scales_note')}</p>
    {/if}
    {#each group.controls as control (control.key)}
      <CuratedSlider
        {control}
        value={lens[control.key as keyof LensPart] as number}
        disabled={group === LENS_GROUPS.scales && !scales[control.key as keyof typeof scales]}
        oninput={(value) => room.set('lens', control.key as never, value as never)}
        onchange={() =>
          room.commit({
            key: 'darkroom_step_slider',
            terms: { panel: 'darkroom_panel_lens', control: control.label },
          })}
      />
    {/each}
  {/each}
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 8px 12px;
    margin: 2px 0 10px;
    transition: opacity var(--t-fade) ease-out;
  }
  .grid.dim {
    opacity: 0.5;
  }
  .k {
    align-self: start;
    padding-top: 7px;
    font-size: 12.5px;
    color: var(--muted);
  }
  select,
  .field {
    width: 100%;
    min-width: 0;
    min-height: 30px;
    padding: 4px 8px;
    border-radius: var(--r-sm);
    background: var(--raised);
    color: var(--ink);
    font-size: 13px;
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .menu {
    min-width: 0;
  }
  .field {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    text-align: left;
  }
  .txt {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .chosen,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    font-size: 11px;
    color: var(--muted);
  }
  /* The chevron turns with the fade; the list drops with the fold. */
  .chev {
    display: inline-grid;
    flex: none;
    color: var(--muted);
    transition: transform var(--t-fade) var(--ease-out);
  }
  .chev.open {
    transform: rotate(180deg);
  }
  /* In the panel's flow, not over it: the panel's fold clips whatever leaves its box. */
  .list {
    max-height: 260px;
    margin-top: 6px;
    padding: 4px;
    overflow-y: auto;
    border-radius: var(--r-md);
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    animation: drop var(--t-fold) var(--ease-out);
  }
  @keyframes drop {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  .list button {
    display: flex;
    flex-direction: column;
    gap: 1px;
    width: 100%;
    padding: 6px;
    border-radius: var(--r-sm);
    text-align: left;
    font-size: 13px;
  }
  .list button:hover {
    background: rgb(255 255 255 / 0.06);
  }
  /* The chosen lens is state, so it takes the accent. */
  .list button.on {
    color: var(--accent);
  }
  .empty {
    padding: 6px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .note {
    margin: 4px 0 6px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .group {
    margin: 10px 0 0;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
  }
</style>
