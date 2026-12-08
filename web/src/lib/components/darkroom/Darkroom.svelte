<script lang="ts">
  // Immich fork: the editor, in the Safelight style. Presets and history on the left, the photo and
  // its shoot's filmstrip in the centre, scopes and the develop panels in engine order on the right.
  // It replaces Immich's crop/rotate/mirror editor (AssetViewer.svelte).
  import { previewProfile } from '#lib/darkroom/camera-profile.ts';
  import { type Control } from '#lib/darkroom/controls.ts';
  import { CropSession } from '#lib/darkroom/crop-mode.svelte.ts';
  import { applyCull, cullForKey, type CullChange } from '#lib/darkroom/culling.ts';
  import {
    Darkroom,
    type CompareMode,
    type DarkroomMode,
    type StepKind,
    type StepLabel,
  } from '#lib/darkroom/darkroom.svelte.ts';
  import {
    DEVELOP_PANELS as PANELS,
    changedCount,
    nameRepeats,
    needsAFilm,
    offered,
    waitsFor,
  } from '#lib/darkroom/develop-controls.ts';
  import { withStock } from '#lib/darkroom/film-browser.ts';
  import { pickFrames, selectOnly, type FilmstripSelection } from '#lib/darkroom/filmstrip-selection.ts';
  import { automaticLensPart, toggleProfile, withLensToSave } from '#lib/darkroom/lens.ts';
  import { MaskSession } from '#lib/darkroom/masks.svelte.ts';
  import { appliedPresetName, defaultPresetFor, presetStep, withPreset } from '#lib/darkroom/presets.ts';
  import type { PreviewSource } from '#lib/darkroom/preview-source.ts';
  import type { Pixels } from '#lib/darkroom/scopes.ts';
  import {
    editForEntry,
    editToSave,
    importFlagsFor,
    openingEntry,
    versionEntries,
    type VersionEntry,
    type VersionsInput,
  } from '#lib/darkroom/versions.ts';
  import { FIT } from '#lib/darkroom/zoom.ts';
  import DarkroomUnsavedModal from '#lib/modals/DarkroomUnsavedModal.svelte';
  import { executeMutation, queryClient } from '#lib/queries/client.ts';
  import { getFotufilmPresetsQuery } from '#lib/queries/fotufilm-preset.query.ts';
  import {
    getFotufilmEditsQuery,
    getFotufilmOriginalQuery,
    renameFotufilmEditMutation,
    saveFotufilmEditMutation,
    seeFotufilmLightroomEditMutation,
  } from '#lib/queries/fotufilm.query.ts';
  import { getServerErrorMessage } from '#lib/utils/handle-error.ts';
  import { randomId } from '#lib/utils/random-id.ts';
  import '@fontsource-variable/hanken-grotesk';
  import {
    EDITOR_HEARTBEAT_MS,
    STOCKS,
    editName,
    isOldProcess,
    lensToRender,
    needsAsShotWhite,
    needsOriginalLens,
    updatedProcess,
    type CrsSettings,
    type Edit,
    type OriginalLens,
    type PanelPartName as PartName,
  } from '@immich/edit-model';
  import {
    isHttpError,
    markFotufilmEditorPresent,
    type AssetResponseDto,
    type FotufilmEditsResponseDto,
    type FotufilmOriginalResponseDto,
  } from '@immich/sdk';
  import { modalManager } from '@immich/ui';
  import {
    mdiCameraIris,
    mdiCircleDouble,
    mdiClose,
    mdiCompare,
    mdiCreationOutline,
    mdiCrop,
    mdiFilmstrip,
    mdiGrain,
    mdiImageFilterBlackWhite,
    mdiImageFilterCenterFocus,
    mdiImageOutline,
    mdiLayersOutline,
    mdiPalette,
    mdiPaletteSwatchOutline,
    mdiRestore,
    mdiSelectionEllipse,
    mdiStar,
    mdiSync,
    mdiToggleSwitchOutline,
    mdiTune,
    mdiTuneVertical,
    mdiViewSplitVertical,
    mdiWhiteBalanceSunny,
  } from '@mdi/js';
  import { onMount, untrack } from 'svelte';
  import { t } from 'svelte-i18n';
  import CameraProfilePicker from './CameraProfilePicker.svelte';
  import CropOverlay from './CropOverlay.svelte';
  import CropPanel from './CropPanel.svelte';
  import CuratedSlider from './CuratedSlider.svelte';
  import DarkroomIcon from './DarkroomIcon.svelte';
  import DarkroomPresets from './DarkroomPresets.svelte';
  import DarkroomPreview from './DarkroomPreview.svelte';
  import DarkroomStatus from './DarkroomStatus.svelte';
  import DarkroomSync from './DarkroomSync.svelte';
  import DarkroomVersions from './DarkroomVersions.svelte';
  import DetailLoupe from './DetailLoupe.svelte';
  import DevelopGroupEditor from './DevelopGroupEditor.svelte';
  import FilmBrowser from './FilmBrowser.svelte';
  import FilmCurrent from './FilmCurrent.svelte';
  import Filmstrip from './Filmstrip.svelte';
  import LatencyReadout from './LatencyReadout.svelte';
  import LensPanel from './LensPanel.svelte';
  import MaskPanel from './MaskPanel.svelte';
  import MaskStage from './MaskStage.svelte';
  import PanelSection from './PanelSection.svelte';
  import Scopes from './Scopes.svelte';
  import SegControl from './SegControl.svelte';

  let {
    asset: opened,
    onClose,
  }: { asset: AssetResponseDto; onClose: (photo: AssetResponseDto, saved: boolean) => void } = $props();

  /** The error body's code when a save is refused because the sidecar cannot be parsed. */
  const SIDECAR_UNREADABLE = 'fotufilm-sidecar-unreadable';

  // svelte-ignore state_referenced_locally
  let asset = $state(opened);
  let frames = $state<AssetResponseDto[]>([]);
  let darkroom = $state<Darkroom>();
  /** The edits this session created: the only ones its saves may change. */
  let createdInSession = $state.raw<ReadonlySet<string>>(new Set());
  let savedAny = $state(false);
  /** Resolves once the save in flight has finished, either way. */
  let saveInFlight: Promise<void> = Promise.resolve();
  let response = $state<FotufilmEditsResponseDto>();
  /** immich-render's description of the original; null when it could not be had. */
  let original = $state<FotufilmOriginalResponseDto | null>(null);
  /** immich-render has not answered yet: a Lightroom edit that needs the as-shot white waits for it. */
  let originalPending = $state(false);
  // Raw: entries are replaced whole, never changed in place, and a saved edit is cloned from them.
  let entries = $state.raw<VersionEntry[]>([]);
  /** Whether the preview's engine renders camera profiles; undefined until it has loaded. */
  let engineProfiles = $state<boolean>();
  let profileFailed = $state(false);
  /** An Adobe lens profile the preview's engine could not be given, so the preview shows the photo without it. */
  /** The lens correction the engine refused: a profile's name, or null for the file's built-in correction. */
  let lensFailed = $state<{ profile: string | null } | null>(null);
  let versionsOpen = $state(false);
  let statusOpen = $state(false);
  let saving = $state(false);
  let saveError = $state<string>();
  let unreadable = $state<string | null>(null);
  /** Why the server last could not render this original's edit into Immich's files. */
  let renderFailure = $state<{ code: string; message: string } | null>(null);
  let copyFailure = $state<{ code: string; message: string } | null>(null);
  let frame = $state.raw<Pixels>();
  /** The original as the preview opened it, for the Detail panel's 1:1 view. */
  let source = $state.raw<PreviewSource>();
  /** The film browser is open over the right-hand column. */
  let browsing = $state(false);
  /** A preset's menu or the save-preset dialog is open. */
  let presetsOpen = $state(false);
  let historyOpen = $state(false);
  /** Crop mode's ratio and "Keep photo in frame", made each time crop mode opens. */
  let cropSession = $state<CropSession>();
  /** The preview's last frame when it is the whole photograph, which crop mode draws its frame over. */
  let wholeFrame = $state.raw<Pixels>();
  const toggleCrop = () => setMode(darkroom?.mode === 'crop' ? 'develop' : 'crop');
  // svelte-ignore state_referenced_locally
  let selection = $state.raw<FilmstripSelection>(selectOnly(opened.id));
  let syncDialogOpen = $state(false);
  let sync = $state<DarkroomSync>();
  let filmstrip = $state<Filmstrip>();

  const ICONS: Record<PartName, string> = {
    film: mdiFilmstrip,
    lens: mdiCircleDouble,
    light: mdiWhiteBalanceSunny,
    colour: mdiPalette,
    detail: mdiImageFilterCenterFocus,
    grade: mdiImageFilterBlackWhite,
    grain: mdiGrain,
    effects: mdiCreationOutline,
  };
  const STEP_ICONS: Record<StepKind, string> = {
    slider: mdiTuneVertical,
    switch: mdiToggleSwitchOutline,
    film: mdiFilmstrip,
    reset: mdiRestore,
    profile: mdiCameraIris,
    version: mdiLayersOutline,
    cull: mdiStar,
    mask: mdiSelectionEllipse,
    crop: mdiCrop,
    preset: mdiPaletteSwatchOutline,
    sync: mdiSync,
  };

  /** Files Lightroom keeps non-raw white balance for (a relative offset, not kelvin). */
  const NOT_RAW = /\.(jpe?g|tiff?|png|heic|heif|webp|avif|gif)$/i;
  const isRaw = () => !NOT_RAW.test(asset.originalFileName);

  const currentProcess = $derived(response?.processVersion ?? 1);
  /** The version shown, as the menu lists it. */
  const loaded = $derived(darkroom ? entries.find((entry) => entry.key === darkroom!.loaded.key) : undefined);
  /** What immich-render says of the original's lens; null while it has not, or could not. */
  const originalLens = $derived((original && !original.problem ? original.lens : null) as OriginalLens | null);
  /** The Lightroom edit on show, as its source records it. */
  const loadedSettings = $derived(
    loaded?.kind === 'lightroom'
      ? (response?.lightroom.find((item) => item.source === loaded.source)?.settings as CrsSettings | undefined)
      : undefined,
  );
  /**
  A Lightroom edit whose white balance cannot be converted, or whose lens profile cannot be looked
  for, until immich-render answers: not saved before.
  */
  const waitingForWhite = $derived(
    originalPending &&
      loadedSettings !== undefined &&
      (needsAsShotWhite(loadedSettings, { raw: isRaw() }) || needsOriginalLens(loadedSettings)),
  );
  /** The lens the preview renders in place of an Adobe profile the profiles folder lacks. */
  const lensFallback = $derived(
    darkroom
      ? (lensToRender(darkroom.edit.parts.lens, originalLens).fallback ??
          (lensFailed === null ? null : { profile: lensFailed.profile, used: 'none' as const, usedName: null }))
      : null,
  );
  const preview = $derived(
    darkroom
      ? previewProfile(darkroom.edit.parts.cameraProfile.name, {
          available: original && !original.problem ? original.cameraProfiles : null,
          engine: engineProfiles,
          failed: profileFailed,
        })
      : { render: null, fallback: null },
  );
  const imports = $derived(loaded ? importFlagsFor(loaded, entries) : { flags: [], stale: false });

  /**
  The photograph as the engine decodes it, before any crop or turn of the edit's: immich-render's
  word, else the bundle's. Never the asset's width and height, which are the last render's.
  */
  const photograph = $derived.by(() => {
    if (original?.width && original.height) {
      return { width: original.width, height: original.height };
    }
    return source ? source.engine.frameSize(source.image) : null;
  });

  const toEntries = (edits: FotufilmEditsResponseDto) =>
    versionEntries(edits as unknown as VersionsInput, {
      raw: isRaw(),
      asShotWhite: original?.asShotWhite ?? null,
      lens: originalLens,
      photo: photograph,
      // The orientation the engine's decode applied: immich-render's word, else the bundle's. Never
      // the asset's own, which a Lightroom sidecar's tag overrides.
      cameraOrientation: original?.orientation ?? source?.engine.orientation?.(source.image) ?? null,
    });

  /** Masking mode's state, for as long as this photo's session lasts. */
  const masking = $derived(
    darkroom
      ? new MaskSession(darkroom, {
          maskName: (count) => $t('darkroom_mask_name', { values: { count } }),
          copyName: (name) => $t('darkroom_mask_copy_name', { values: { name } }),
        })
      : undefined,
  );
  /** The shape of the photo on show, for the masks' thumbnails. */
  const frameAspect = $derived(
    frame ? frame.width / frame.height : asset.width && asset.height ? asset.width / asset.height : 1.5,
  );

  /** The photograph's width ÷ height before the crop's own turns; a guess until the engine has said. */
  const photoAspect = $derived(photograph ? photograph.width / photograph.height : 1.5);
  $effect(() => {
    if (cropSession && photograph) {
      cropSession.photoAspect = photoAspect;
    }
  });

  /** The lens correction crop mode's frame must stay inside, as the bundle is asked for it; null with none. */
  const lensInCrop = $derived.by(() => {
    if (darkroom?.mode !== 'crop' || !source) {
      return null;
    }
    const { lens } = source.requestFor($state.snapshot(darkroom.edit) as Edit);
    return lens ? JSON.stringify(lens) : null;
  });
  // Lens correction leaves the photograph's edges without pixels: the bundle says where they are,
  // again whenever the lens changes, and an answer for a lens since changed is dropped.
  $effect(() => {
    const session = cropSession;
    const opened = source;
    if (!session) {
      return;
    }
    if (!lensInCrop || !opened || !darkroom) {
      session.valid = null;
      return;
    }
    let current = true;
    const request = untrack(() => opened.requestFor($state.snapshot(darkroom!.edit) as Edit));
    opened.engine
      .validRegion(opened.image, request)
      .then((polygon) => current && (session.valid = polygon))
      // A lens the bundle refuses is not rendered either, so the whole photograph has pixels.
      .catch(() => current && (session.valid = null));
    return () => {
      current = false;
    };
  });

  /**
  One mode at a time. Crop mode starts a session on the photograph's own shape; masks are drawn on
  the edit alone, so masking mode leaves compare.
  */
  const setMode = (mode: DarkroomMode) => {
    if (!darkroom || darkroom.mode === mode) {
      return;
    }
    if (mode === 'crop') {
      const keepInFrame = cropSession?.keepInFrame ?? true;
      cropSession = new CropSession(darkroom, photoAspect);
      cropSession.keepInFrame = keepInFrame;
    }
    darkroom.mode = mode;
    if (mode === 'masks') {
      darkroom.compare = 'edit';
      darkroom.showingBefore = false;
    }
  };

  const applyResponse = (next: FotufilmEditsResponseDto) => {
    response = next;
    unreadable = next.unreadableReason;
    renderFailure = next.renderFailure;
    copyFailure = next.renderedCopyFailure;
    entries = toEntries(next);
  };

  const stepLabel = (entry: VersionEntry): StepLabel =>
    entry.kind === 'saved'
      ? { key: 'darkroom_step_version', values: { name: entry.edit.name } }
      : {
          key: 'darkroom_step_version',
          terms: { name: entry.kind === 'original' ? 'darkroom_version_original' : 'darkroom_version_lightroom' },
        };

  /** Shows a version. Picking one is a step in the history; only Save makes it current. */
  const show = (entry: VersionEntry) => {
    const newId = randomId();
    const edit = editForEntry(entry, { newId, processVersion: currentProcess });
    if (entry.kind === 'original') {
      edit.parts.lens = automaticLensPart(originalLens);
    }
    if (darkroom) {
      darkroom.pick(edit, { key: entry.key, newId }, stepLabel(entry));
    } else {
      darkroom = new Darkroom(edit, { key: entry.key, newId });
    }
  };

  const pick = (entry: VersionEntry) => {
    show(entry);
    if (entry.kind === 'lightroom' && entry.changed) {
      void executeMutation(
        seeFotufilmLightroomEditMutation,
        [{ id: asset.id, fotufilmLightroomSeenDto: { source: entry.source } }],
        { onSuccess: applyResponse },
      );
    }
  };

  const rename = async (editId: string, name: string) => {
    await executeMutation(renameFotufilmEditMutation, [{ id: asset.id, editId, fotufilmEditRenameDto: { name } }], {
      onSuccess: (next) => {
        applyResponse(next);
        if (darkroom?.edit.id === editId) {
          darkroom.edit.name = name;
        }
      },
    });
  };

  /**
  immich-render's answer about the original, whenever it comes. The Lightroom edits are imported
  again with its as-shot white, its lens, its size and the orientation its decode applied; a
  Lightroom edit on show takes the converted white balance, and its crop and masks as now placed.
  */
  const describe = async (photo: AssetResponseDto) => {
    originalPending = true;
    const described = await queryClient.fetchQuery(getFotufilmOriginalQuery(photo.id)).catch(() => null);
    if (photo.id !== asset.id) {
      return;
    }
    // The lens a new edit was shown with before immich-render answered: untouched, it takes the choice made now.
    const lensBefore = loaded?.kind === 'lightroom' ? loaded.imported.parts.lens : automaticLensPart(originalLens);
    // A Lightroom edit as it was imported before immich-render said how the photograph is turned.
    const importedBefore = loaded?.kind === 'lightroom' ? loaded.imported.parts : undefined;
    original = described;
    originalPending = false;
    if (!response) {
      return;
    }
    entries = toEntries(response);
    const shown = loaded;
    if (darkroom && shown?.kind === 'lightroom') {
      darkroom.edit.parts.light.temperature = shown.imported.parts.light.temperature;
      darkroom.edit.parts.light.tint = shown.imported.parts.light.tint;
      // Its crop and masks are placed by the orientation and size now known, unless touched since.
      for (const part of ['crop', 'masks'] as const) {
        const untouched =
          JSON.stringify($state.snapshot(darkroom.edit.parts[part])) === JSON.stringify(importedBefore?.[part]);
        if (untouched) {
          (darkroom.edit.parts[part] as unknown) = structuredClone(shown.imported.parts[part]);
        }
      }
    }
    if (
      darkroom &&
      shown &&
      shown.kind !== 'saved' &&
      JSON.stringify($state.snapshot(darkroom.edit.parts.lens)) === JSON.stringify(lensBefore)
    ) {
      darkroom.edit.parts.lens =
        shown.kind === 'lightroom' ? structuredClone(shown.imported.parts.lens) : automaticLensPart(originalLens);
    }
  };

  const stockName = (id: string | null) => (id ? (STOCKS[id]?.name ?? id) : undefined);

  const labelText = ({ key, values, terms }: StepLabel) =>
    $t(key, {
      values: { ...values, ...Object.fromEntries(Object.entries(terms ?? {}).map(([name, term]) => [name, $t(term)])) },
    });

  /** Opens a photo on its current edit, else its Lightroom edit, else Camera original. */
  const open = async (photo: AssetResponseDto) => {
    asset = photo;
    darkroom = undefined;
    frame = undefined;
    source = undefined;
    saveError = undefined;
    createdInSession = new Set();
    original = null;
    engineProfiles = undefined;
    profileFailed = false;
    lensFailed = null;
    versionsOpen = false;
    statusOpen = false;
    browsing = false;
    presetsOpen = false;
    void describe(photo);
    const presets = queryClient.fetchQuery(getFotufilmPresetsQuery()).catch(() => []);
    const edits = await queryClient.fetchQuery(getFotufilmEditsQuery(photo.id));
    const defaultPreset = defaultPresetFor(toEntries(edits), await presets);
    if (photo.id !== asset.id) {
      return;
    }
    applyResponse(edits);
    show(openingEntry(entries));
    // An original with no edit of any kind opens on Camera original with the default preset as the
    // first step: unsaved until Save, and undo goes back to Camera original.
    // Set by show() and describe() since this function reset them, which TypeScript cannot see.
    const room = darkroom as Darkroom | undefined;
    const described = original as FotufilmOriginalResponseDto | null;
    if (defaultPreset && room) {
      const profiles = described && !described.problem ? described.cameraProfiles : null;
      room.replace(
        withPreset($state.snapshot(room.edit) as Edit, defaultPreset, {
          cameraProfiles: profiles,
          lens: described && !described.problem ? (described.lens as OriginalLens | null) : null,
        }),
        presetStep(defaultPreset.name, { isDefault: true }),
        'preset',
      );
      // Opening again applies it again: leaving loses nothing.
      room.markSaved();
    }
  };

  /** A modal over the editor, or a popup that closes itself on Escape (`data-own-escape`). */
  const OVER_THE_EDITOR = '[aria-modal="true"]:not([data-testid="darkroom"]), [data-own-escape]';
  /**
  When the film browser, a panel's popover or a menu last closed: an Escape this soon after does not
  close the editor as well (a second press, meant for what was just closed).
  */
  let dismissedAt = -Infinity;
  const DISMISS_GRACE_MS = 600;

  const closeBrowser = () => {
    dismissedAt = performance.now();
    browsing = false;
    if (darkroom) {
      darkroom.hover = null;
    }
  };

  onMount(() => {
    void open(asset);
  });

  /**
  One session for as long as the editor is open, moving along the filmstrip included: the server holds
  back the rendered copy of every original the session has had open.
  */
  const presenceSession = randomId();
  $effect(() => {
    const id = asset.id;
    // A missed heartbeat only lets a rendered copy be written sooner.
    const beat = () =>
      void markFotufilmEditorPresent({ id, fotufilmEditorPresenceDto: { session: presenceSession } }).catch(() => {});
    beat();
    const timer = setInterval(beat, EDITOR_HEARTBEAT_MS);
    return () => clearInterval(timer);
  });

  /**
  Saves an edit and makes it current. `created` says it is a new edit of this session's, which the
  session may change from then on; `load` shows it as a version step, keeping unsaved work in history.
  */
  const persist = async (edit: Edit, { created, load = false }: { created: boolean; load?: boolean }) => {
    if (!darkroom || saving) {
      return;
    }
    saving = true;
    saveError = undefined;
    const room = darkroom;
    let saved!: () => void;
    saveInFlight = new Promise((resolve) => (saved = resolve));
    await executeMutation(saveFotufilmEditMutation, [{ id: asset.id, fotufilmEditSaveDto: { edit: edit as never } }], {
      onSuccess: (next) => {
        if (created) {
          createdInSession = new Set([...createdInSession, edit.id]);
        }
        savedAny = true;
        applyResponse(next);
        const key = `saved:${edit.id}`;
        if (load) {
          room.pick(edit, { key, newId: randomId() }, stepLabel({ kind: 'saved', key, edit, current: true }));
        } else {
          room.edit.id = edit.id;
          room.edit.name = edit.name;
          room.loaded = { key, newId: randomId() };
        }
        room.markSaved();
      },
      onError: (error) => {
        const reason = getServerErrorMessage(error) ?? String(error);
        saveError = $t('darkroom_save_failed', { values: { reason } });
        const data = isHttpError(error) ? (error.data as { code?: string } | undefined) : undefined;
        if (data?.code === SIDECAR_UNREADABLE) {
          unreadable = reason;
        }
      },
    });
    saving = false;
    saved();
  };

  const save = () => {
    if (!darkroom || !loaded || waitingForWhite) {
      return;
    }
    const edit = withLensToSave($state.snapshot(darkroom.edit) as Edit, {
      fresh: loaded.kind === 'original',
      original: originalLens,
    });
    // A fresh id that an earlier save of this session has already used is not fresh any more.
    const used = entries.some((entry) => entry.key === `saved:${darkroom!.loaded.newId}`);
    const newId = used ? randomId() : darkroom.loaded.newId;
    const toSave = editToSave(edit, {
      loaded,
      newId,
      createdInSession,
      presetName: appliedPresetName(darkroom.steps),
      filmName: edit.parts.film.enabled ? stockName(edit.parts.film.stock) : undefined,
      now: new Date(),
    });
    return persist(toSave, { created: toSave.id === newId });
  };

  /**
  Update to current process: the saved edit on show, moved to the current process version, saved as
  a new edit named for today; the old edit is kept. Unsaved changes stay in history, not in the update.
  */
  const updateProcess = () => {
    if (!darkroom || !loaded) {
      return;
    }
    darkroom.processPreview = null;
    const base = loaded.kind === 'saved' ? structuredClone(loaded.edit) : ($state.snapshot(darkroom.edit) as Edit);
    const updated = updatedProcess(base, { id: randomId(), current: currentProcess });
    updated.name = editName({
      film: updated.parts.film.enabled ? stockName(updated.parts.film.stock) : undefined,
      date: new Date(),
    });
    return persist(updated, { created: true, load: true });
  };

  /** Whether the photo may be left: at once with nothing unsaved, else as Save, Discard or Cancel says. */
  const mayLeave = async () => {
    // A save on its way decides it: leaving just after Save does not ask.
    if (saving) {
      await saveInFlight;
    }
    if (!darkroom?.unsaved) {
      return true;
    }
    const choice = await modalManager.show(DarkroomUnsavedModal, {});
    if (choice === 'discard') {
      return true;
    }
    if (choice === 'save') {
      await save();
      return !darkroom?.unsaved;
    }
    return false;
  };

  const close = async () => {
    if (await mayLeave()) {
      onClose(asset, savedAny);
    }
  };

  const select = async (photo: AssetResponseDto) => {
    if (photo.id !== asset.id && (await mayLeave())) {
      void open(photo);
    }
  };

  const step = (offset: number) => {
    const index = frames.findIndex((photo) => photo.id === asset.id);
    const next = frames[index + offset];
    if (next) {
      void select(next);
    }
  };

  const applyChange = (id: string, change: CullChange) => {
    frames = frames.map((photo) =>
      photo.id === id
        ? {
            ...photo,
            isFavorite: change.isFavorite ?? photo.isFavorite,
            isTrashed: change.isTrashed ?? photo.isTrashed,
            exifInfo: 'rating' in change ? { ...photo.exifInfo, rating: change.rating ?? null } : photo.exifInfo,
          }
        : photo,
    );
  };

  const cull = async (key: string) => {
    const action = cullForKey(key);
    if (!action || !darkroom) {
      return;
    }
    const target = frames.find((photo) => photo.id === asset.id) ?? asset;
    const room = darkroom;
    try {
      const result = await applyCull(target, action, (change) => applyChange(target.id, change));
      room.recordCull(result.label, result.undo, result.redo);
    } catch {
      // The mutation cache has reported the failure; nothing changed, so nothing is recorded.
    }
  };

  const setCompare = (mode: CompareMode) => {
    if (darkroom) {
      darkroom.compare = mode;
    }
  };

  const toggleCompare = (shift: boolean) => {
    if (!darkroom) {
      return;
    }
    if (shift) {
      setCompare(darkroom.compare === 'split' ? 'edit' : 'split');
    } else {
      setCompare(darkroom.compare === 'side' ? 'edit' : 'side');
    }
  };

  const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLInputElement && target.type !== 'range'));

  /** What a key does in the editor, or undefined when it does nothing here. */
  const actionFor = (event: KeyboardEvent): (() => void) | undefined => {
    const room = darkroom!;
    const key = event.key;
    const inInput = event.target instanceof HTMLInputElement;
    if (event.metaKey || event.ctrlKey) {
      switch (key.toLowerCase()) {
        case 'z': {
          return () => void (event.shiftKey ? room.redo() : room.undo());
        }
        // Fotufilm's 0 to fit, with ⌘ or Ctrl: 0 alone clears the rating, as in Lightroom.
        case '0': {
          return () => (room.view = FIT);
        }
        case 's': {
          return event.shiftKey ? () => sync?.openDialog() : () => void save();
        }
        case 'a': {
          return event.shiftKey ? undefined : () => (selection = pickFrames(selection, frames, 'all', asset.id));
        }
      }
      return;
    }
    if (event.altKey) {
      return;
    }
    const maskKey =
      versionsOpen || statusOpen
        ? undefined
        : masking?.keyAction(event, { masking: room.mode === 'masks', enter: () => setMode('masks') });
    if (maskKey) {
      return maskKey;
    }
    switch (key) {
      case 'r':
      case 'R': {
        return toggleCrop;
      }
      case 'Escape': {
        return () => {
          if (versionsOpen || statusOpen) {
            dismissedAt = performance.now();
            versionsOpen = false;
            statusOpen = false;
          } else if (presetsOpen) {
            dismissedAt = performance.now();
            presetsOpen = false;
          } else if (browsing) {
            closeBrowser();
          } else if (!room.leaveMode() && performance.now() - dismissedAt > DISMISS_GRACE_MS) {
            void close();
          }
        };
      }
      case '\\': {
        return () => (room.showingBefore = !room.showingBefore);
      }
      // Shift+L, which neither Firefox nor Zen takes: the latency readout.
      case 'L': {
        return () => room.toggleLatency();
      }
      case '+':
      case '=': {
        return inInput ? undefined : () => room.zoomStep(1);
      }
      case '-': {
        return inInput ? undefined : () => room.zoomStep(-1);
      }
      // Held, the photo shows unedited (Fotufilm's Space); keyup lets go.
      case ' ': {
        return event.repeat || room.mode !== 'develop' ? undefined : () => (room.comparing = true);
      }
      case 'y':
      case 'Y': {
        return () => toggleCompare(event.shiftKey);
      }
      case 'Tab': {
        return () => (room.panelsHidden = !room.panelsHidden);
      }
      case 'F6': {
        return () => (room.filmstripHidden = !room.filmstripHidden);
      }
      case 'ArrowLeft':
      case 'ArrowRight': {
        return inInput ? undefined : () => step(key === 'ArrowLeft' ? -1 : 1);
      }
    }
    if (cullForKey(key) && !inInput) {
      return () => void cull(key);
    }
  };

  /** Lightroom's shortcuts. Every key stops here, so the viewer behind the editor never acts on one. */
  const onkeydown = (event: KeyboardEvent) => {
    // A control that takes keys for itself (a curve point's arrows) lists them in data-keys and stops them there.
    const own = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-keys]') : null;
    if (own?.dataset.keys?.split(' ').includes(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      return;
    }
    // A menu, list or dialog over the editor (the filmstrip's Select menu, the unsaved-edit question)
    // takes its own Escape, and closing it is all that Escape does.
    if (event.key === 'Escape' && !syncDialogOpen && document.querySelector(OVER_THE_EDITOR)) {
      dismissedAt = performance.now();
      return;
    }
    event.stopPropagation();
    // The sync dialog takes every key but Escape, which closes it.
    if (syncDialogOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        syncDialogOpen = false;
      }
      return;
    }
    if (isTyping(event.target)) {
      // Esc in the film browser's search or a preset's name field closes them all the same.
      if (event.key === 'Escape' && (browsing || presetsOpen)) {
        event.preventDefault();
        presetsOpen = false;
        closeBrowser();
      }
      return;
    }
    // While the next photo loads, only moving on and closing work.
    if (!darkroom) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        step(event.key === 'ArrowLeft' ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        void close();
      }
      return;
    }
    const action = actionFor(event);
    if (action) {
      event.preventDefault();
      action();
    }
  };

  const changedIn = (part: PartName) => (darkroom ? changedCount(part, darkroom.edit.parts) : 0);

  /** The Lens panel's switch: Enable Profile Corrections, which takes the automatic profile when none is chosen. */
  const toggleLens = (room: Darkroom) => {
    const next = toggleProfile($state.snapshot(room.edit.parts.lens), originalLens);
    for (const [key, value] of Object.entries(next)) {
      room.set('lens', key as never, value as never);
    }
    room.commit(
      { key: 'darkroom_step_switch', values: { enabled: next.enabled }, terms: { panel: 'darkroom_panel_lens' } },
      'switch',
    );
  };

  const valueOf = (control: Control) =>
    (darkroom!.edit.parts[control.part] as Record<string, unknown>)[control.key] as number;
</script>

<svelte:window
  onkeydowncapture={onkeydown}
  onkeyupcapture={(event) => {
    if (event.key === ' ' && darkroom?.comparing) {
      event.preventDefault();
      darkroom.comparing = false;
    }
  }}
/>

{#snippet maskStage()}
  {#if darkroom && masking}<MaskStage {darkroom} {masking} />{/if}
{/snippet}

<div
  class="darkroom"
  data-testid="darkroom"
  data-ready={!!darkroom}
  role="dialog"
  aria-label={$t('darkroom_editor')}
  aria-modal="true"
>
  <header class="top">
    <button type="button" class="ghost icon" onclick={() => void close()} aria-label={$t('darkroom_close')}
      ><DarkroomIcon path={mdiClose} /></button
    >
    <span class="file">{asset.originalFileName}</span>
    {#if darkroom && loaded}
      <DarkroomVersions
        {entries}
        {loaded}
        onpick={pick}
        onrename={rename}
        bind:open={versionsOpen}
        unsaved={darkroom?.unsaved ?? false}
      />
    {/if}
    <span class="spacer"></span>
    {#if darkroom}
      <SegControl
        label={$t('darkroom_mode')}
        value={darkroom.mode}
        onchange={setMode}
        options={[
          { value: 'develop', label: $t('darkroom_develop'), icon: mdiTune },
          { value: 'crop', label: $t('darkroom_crop_mode'), icon: mdiCrop, key: 'R' },
          { value: 'masks', label: $t('darkroom_mode_masks'), icon: mdiSelectionEllipse, key: 'K / M' },
        ]}
      />
    {/if}
    {#if darkroom}
      <SegControl
        label={$t('darkroom_compare')}
        value={darkroom.compare}
        onchange={setCompare}
        options={[
          {
            value: 'edit',
            label: $t('darkroom_compare_edit'),
            icon: mdiImageOutline,
            hint: $t('darkroom_compare_before_hint'),
          },
          { value: 'split', label: $t('darkroom_compare_split'), icon: mdiViewSplitVertical, key: '⇧Y' },
          { value: 'side', label: $t('darkroom_compare_side'), icon: mdiCompare, key: 'Y' },
        ]}
      />
    {/if}
    {#if darkroom && loaded}
      <DarkroomStatus
        {unreadable}
        {renderFailure}
        {copyFailure}
        followFailure={response?.followFailure ?? null}
        copyFallback={response?.renderedCopyProfileFallback ?? null}
        serverFallback={response?.profileFallback ?? null}
        process={isOldProcess(darkroom.edit, currentProcess)
          ? { version: darkroom.edit.processVersion, current: currentProcess }
          : null}
        previewFallback={preview.fallback
          ? { profile: darkroom.edit.parts.cameraProfile.name ?? '', reason: preview.fallback }
          : null}
        {lensFallback}
        serverLensFallback={response?.lensFallback ?? null}
        copyLensFallback={response?.renderedCopyLensFallback ?? null}
        flags={imports.flags}
        importStale={imports.stale}
        onhold={(holding) => darkroom && (darkroom.processPreview = holding ? currentProcess : null)}
        onupdate={() => void updateProcess()}
        bind:open={statusOpen}
      />
    {/if}
    {#if saveError}<span class="save-error" role="alert" title={saveError} data-testid="darkroom-save-error"
        >{saveError}</span
      >{/if}
    {#if waitingForWhite}<span class="waiting" data-testid="darkroom-waiting-white">{$t('darkroom_waiting_white')}</span
      >{/if}
    <button
      type="button"
      class="save"
      class:unsaved={darkroom?.unsaved}
      data-unsaved={darkroom?.unsaved ?? false}
      onclick={save}
      disabled={!darkroom || saving || waitingForWhite}>{$t('darkroom_save')}</button
    >
  </header>

  <div class="body">
    <aside class="left" class:gone={darkroom?.panelsHidden} aria-label={$t('darkroom_presets')}>
      <div class="pane">
        <h2 class="section">{$t('darkroom_presets')}</h2>
        {#if darkroom}
          <DarkroomPresets
            {darkroom}
            assetId={asset.id}
            cameraProfiles={original && !original.problem ? original.cameraProfiles : null}
            lens={originalLens}
            bind:open={presetsOpen}
          />
        {/if}
        <button
          type="button"
          class="history-head"
          onclick={() => (historyOpen = !historyOpen)}
          aria-expanded={historyOpen}
        >
          <span class="section">{$t('darkroom_history')}</span>
          {#if darkroom?.steps.length}<span class="count">{darkroom.steps.length}</span>{/if}
        </button>
        <div class="fold" class:open={historyOpen} inert={!historyOpen}>
          <div class="fold-inner">
            <ol class="history" data-testid="darkroom-history">
              <li data-kind="opened">
                <button type="button" onclick={() => darkroom?.goTo(0)}
                  ><DarkroomIcon path={mdiTune} size={14} />{$t('darkroom_history_opened')}</button
                >
              </li>
              {#each darkroom?.steps ?? [] as entry, index (index)}
                <li data-kind={entry.kind}>
                  <button type="button" onclick={() => darkroom?.goTo(index + 1)}>
                    <DarkroomIcon path={STEP_ICONS[entry.kind]} size={14} />{labelText(entry.label)}
                  </button>
                </li>
              {/each}
            </ol>
          </div>
        </div>
      </div>
    </aside>

    <main class="centre">
      {#if darkroom}
        <div class="stage-wrap">
          {#key asset.id}
            <DarkroomPreview
              {asset}
              {darkroom}
              cameraProfile={preview.render}
              {originalLens}
              overlay={darkroom.mode === 'masks' ? maskStage : undefined}
              onframe={(pixels, whole) => {
                frame = pixels;
                wholeFrame = whole ? pixels : undefined;
              }}
              onsource={(opened) => (source = opened)}
              onprofile={(state) => {
                engineProfiles = state.engine;
                profileFailed = state.failed;
              }}
              onlensfailed={(profile) => (lensFailed = { profile })}
            />
          {/key}
          {#if darkroom.mode === 'crop' && cropSession}
            <CropOverlay {asset} session={cropSession} pixels={wholeFrame} />
          {/if}
          <!-- Out of the way of a compare view, and back after it. -->
          {#if darkroom.mode === 'develop' && darkroom.compare === 'edit' && !darkroom.showingBefore}
            <DetailLoupe room={darkroom} {source} />
          {/if}
          <LatencyReadout room={darkroom} />
        </div>
      {:else}
        <div class="stage-placeholder"></div>
      {/if}
      <div class="strip-bar">
        <DarkroomSync
          bind:this={sync}
          bind:dialogOpen={syncDialogOpen}
          {darkroom}
          {asset}
          {frames}
          {selection}
          onsettle={() => void filmstrip?.reload()}
        />
        <button
          type="button"
          class="ghost small"
          onclick={() => darkroom && (darkroom.filmstripHidden = !darkroom.filmstripHidden)}
          >{$t(darkroom?.filmstripHidden ? 'darkroom_filmstrip_show' : 'darkroom_filmstrip_hide')}</button
        >
      </div>
      <div class="fold" class:open={!darkroom?.filmstripHidden} inert={darkroom?.filmstripHidden}>
        <div class="fold-inner">
          <Filmstrip
            bind:this={filmstrip}
            {asset}
            bind:frames
            bind:selection
            progress={sync?.job.progress ?? new Map()}
            canSync={sync?.canSync() ?? false}
            onselect={select}
            onsync={() => sync?.openDialog()}
          />
        </div>
      </div>
    </main>

    <aside
      class="right"
      class:gone={darkroom?.panelsHidden || darkroom?.mode !== 'masks'}
      aria-label={$t('darkroom_mode_masks')}
    >
      <div class="pane">
        {#if darkroom && masking && darkroom.mode === 'masks'}
          <Scopes {frame} />
          <MaskPanel {darkroom} {masking} aspect={frameAspect} />
        {/if}
      </div>
    </aside>

    <aside
      class="right"
      class:gone={darkroom?.panelsHidden || darkroom?.mode === 'masks'}
      aria-label={$t('darkroom_develop')}
    >
      <div class="pane">
        <Scopes {frame} />
        {#if darkroom?.mode === 'crop' && cropSession}
          <CropPanel session={cropSession} ondone={toggleCrop} />
        {:else if darkroom}
          {const room = darkroom}
          <!-- A camera profile reads a raw; a rendered photo has none, unless its edit keeps one. -->
          {#if isRaw() || room.edit.parts.cameraProfile.name !== null}
            <CameraProfilePicker
              profile={room.edit.parts.cameraProfile.name}
              available={original?.cameraProfiles ?? []}
              fallback={preview.fallback !== null}
              onchange={(name) =>
                room.change(
                  'cameraProfile',
                  'name',
                  name,
                  name
                    ? { key: 'darkroom_step_profile', values: { profile: name } }
                    : { key: 'darkroom_step_profile', terms: { profile: 'darkroom_camera_default' } },
                  'profile',
                )}
            />
          {/if}
          {#each PANELS as panel (panel.part)}
            {const part = $derived(room.edit.parts[panel.part])}
            {const changed = $derived(changedIn(panel.part))}
            <PanelSection
              name={panel.part}
              label={panel.label}
              icon={ICONS[panel.part]}
              open={room.open[panel.part]}
              enabled={part.enabled}
              summary={panel.part === 'film' && !room.open.film
                ? (stockName(room.edit.parts.film.stock) ?? $t('darkroom_no_film'))
                : changed
                  ? String(changed)
                  : undefined}
              switchLabel={panel.part === 'lens' ? 'darkroom_lens_enable' : undefined}
              dimBody={panel.part !== 'lens'}
              onfold={() => (room.open[panel.part] = !room.open[panel.part])}
              ontoggle={() => (panel.part === 'lens' ? toggleLens(room) : room.toggle(panel.part, panel.label))}
            >
              {#if panel.part === 'lens'}
                <LensPanel {room} original={originalLens} />
              {/if}
              {#if panel.part === 'film'}
                <FilmCurrent
                  stock={room.edit.parts.film.stock}
                  onopen={() => (browsing = true)}
                  onchange={(stock) =>
                    room.replace(
                      withStock($state.snapshot(room.edit) as Edit, stock),
                      stock
                        ? { key: 'darkroom_step_film', values: { stock: stockName(stock)! } }
                        : { key: 'darkroom_step_film', terms: { stock: 'darkroom_no_film' } },
                      'film',
                    )}
                />
              {/if}
              {#each panel.groups as group, index (index)}
                {#if group.label}<h3 class="group">{$t(group.label)}</h3>{/if}
                {#if group.editor}
                  <DevelopGroupEditor editor={group.editor} {room} {source} disabled={!part.enabled} />
                {/if}
                <div>
                  {#each group.controls.filter((each) => offered(each, room.edit.parts)) as control (control.key)}
                    <CuratedSlider
                      {control}
                      group={nameRepeats(panel.part, control.label, $t) ? (group.label ?? panel.label) : undefined}
                      waiting={waitsFor(control, room.edit.parts)}
                      value={valueOf(control)}
                      disabled={!part.enabled ||
                        !room.edit.parts[control.part].enabled ||
                        needsAFilm(control, room.edit.parts)}
                      oninput={(value) =>
                        room.set(
                          control.part,
                          control.key as never,
                          (control.limit?.(value, room.edit.parts) ?? value) as never,
                        )}
                      onchange={() =>
                        room.commit({
                          key: 'darkroom_step_slider',
                          terms: { panel: group.label ?? panel.label, control: control.label },
                        })}
                    />
                  {/each}
                </div>
              {/each}
            </PanelSection>
          {/each}
        {/if}
      </div>
    </aside>
    {#if darkroom && browsing && !darkroom.panelsHidden}
      <FilmBrowser {darkroom} assetId={asset.id} onclose={closeBrowser} />
    {/if}
  </div>
</div>

<style>
  /* Safelight: true black, one red accent used only for state, Hanken Grotesk in sentence case. */
  .darkroom {
    --r-xs: 3px;
    --r-sm: 4px;
    --r-md: 6px;
    --r-lg: 8px;
    --bg: #000;
    --panel: #000;
    --stage: #000;
    --raised: #161616;
    --line: rgb(255 255 255 / 0.08);
    --line-strong: rgb(255 255 255 / 0.17);
    --ink: #ececec;
    --muted: #8e8e8e;
    --accent: #e0533d;
    --on-accent: #000;
    --pad: 22px;
    --title-size: 15px;
    --title-weight: 600;
    --body-size: 14px;
    --right-w: 340px;
    --left-w: 252px;
    /* Motion: arrivals decelerate long and soft; exits are shorter, so leaving never holds you up. */
    --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
    --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);
    --t-fade: 180ms;
    --t-fade-exit: 120ms;
    --t-fold: 340ms;
    --t-fold-exit: 220ms;
    --t-layout: 420ms;
    --t-layout-exit: 280ms;

    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--ink);
    font-family: 'Hanken Grotesk Variable', sans-serif;
    font-size: var(--body-size);
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
    caret-color: var(--accent);
  }
  @media (prefers-reduced-motion: reduce) {
    .darkroom {
      --t-fade: 1ms;
      --t-fade-exit: 1ms;
      --t-fold: 1ms;
      --t-fold-exit: 1ms;
      --t-layout: 1ms;
      --t-layout-exit: 1ms;
    }
  }
  .darkroom :global(button) {
    color: inherit;
  }
  .darkroom :global(button:focus-visible) {
    outline: 1px solid var(--accent);
    outline-offset: 2px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 48px;
    padding: 0 var(--pad);
    border-bottom: 1px solid var(--line);
  }
  .file {
    color: var(--muted);
  }
  .spacer {
    flex: 1;
  }
  .ghost {
    padding: 4px 8px;
    color: var(--muted);
    border-radius: var(--r-sm);
  }
  .ghost:hover {
    color: var(--ink);
  }
  .ghost.icon {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
  }
  .ghost.small {
    font-size: 12px;
  }
  /* Quiet with nothing to save; full once there is. */
  .save {
    margin-left: 8px;
    padding: 5px 18px;
    border-radius: var(--r-md);
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--line-strong);
    color: var(--ink) !important;
    font-weight: 500;
  }
  .save.unsaved {
    background: var(--ink);
    box-shadow: none;
    color: var(--bg) !important;
  }
  .save:disabled {
    opacity: 0.5;
  }
  .body {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }
  /* Side panels close to nothing on Tab; the pane inside keeps its width, so the content slides out
     whole instead of rewrapping. */
  .left,
  .right {
    flex: none;
    overflow: hidden auto;
    background: var(--panel);
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
    transition:
      width var(--t-layout) var(--ease-out),
      opacity var(--t-fade) ease-out,
      border-color var(--t-fade) ease-out;
  }
  .left {
    width: var(--left-w);
    border-right: 1px solid var(--line);
  }
  .right {
    width: var(--right-w);
    border-left: 1px solid var(--line);
  }
  /* Each pane is its panel's width less the panel's 1 px border, or it scrolls sideways by that pixel. */
  .left .pane {
    width: calc(var(--left-w) - 1px);
    padding: var(--pad);
  }
  .right .pane {
    width: calc(var(--right-w) - 1px);
  }
  .left.gone,
  .right.gone {
    width: 0;
    opacity: 0;
    border-color: transparent;
    transition:
      width var(--t-layout-exit) var(--ease-in-out),
      opacity var(--t-fade-exit) ease-in,
      border-color var(--t-fade-exit) ease-in;
  }
  .centre {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .stage-placeholder {
    flex: 1;
  }
  .stage-wrap {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .strip-bar {
    display: flex;
    justify-content: flex-end;
    padding: 0 var(--pad);
  }
  .section {
    margin: 0;
    font-size: var(--title-size);
    font-weight: var(--title-weight);
  }
  .count {
    color: var(--muted);
  }
  .history-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    padding: 8px 0;
    text-align: left;
  }
  .history {
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  .history button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 5px 0;
    color: var(--muted);
    font-size: 13px;
    text-align: left;
  }
  .history button:hover {
    color: var(--ink);
  }
  .history li:last-child button {
    color: var(--ink);
  }
  .fold {
    display: grid;
    grid-template-rows: 0fr;
    transition: grid-template-rows var(--t-fold-exit) var(--ease-in-out);
  }
  .fold.open {
    grid-template-rows: 1fr;
    transition: grid-template-rows var(--t-fold) var(--ease-out);
  }
  .fold-inner {
    min-height: 0;
    overflow: hidden;
  }
  .group {
    margin: 10px 0 0;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
  }
  .waiting {
    color: var(--muted);
    font-size: 12.5px;
  }
  .save-error {
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--accent);
    font-size: 12.5px;
  }
</style>
