<script lang="ts">
  // Immich fork: the photo, drawn live by the browser engine at FIT_RESOLUTION of the screen's pixels
  // (PreviewRenderer drops to half while a slider is dragged and a frame misses its budget), with compare: before in
  // place, a draggable split, or side by side. `\` lays the before view over any of them. Without an
  // engine bundle it shows Immich's preview, unedited, so the editor still works.
  import { type Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { hasP3Canvas } from '#lib/darkroom/display-pixels.ts';
  import { getEngine } from '#lib/darkroom/engine-instance.ts';
  import { PreviewRenderer, fitEdge, type Resolution } from '#lib/darkroom/preview-renderer.ts';
  import type { PreviewSource } from '#lib/darkroom/preview-source.ts';
  import type { Pixels } from '#lib/darkroom/scopes.ts';
  import { mark } from '#lib/darkroom/timing.ts';
  import { giveCameraProfile, isCameraProfileError, supportsCameraProfiles } from '#lib/engine/camera-profile.ts';
  import {
    ENGINE_API_VERSION,
    EngineInsecureContextError,
    EngineVersionError,
    type Engine,
    type EngineBackend,
    type EnginePresented,
    type EngineRender,
  } from '#lib/engine/engine.ts';
  import { giveLensProfile, isLensError, supportsLensProfiles } from '#lib/engine/lens.ts';
  import { queryClient } from '#lib/queries/client.ts';
  import { getFotufilmCameraProfileQuery, getFotufilmLensProfileQuery } from '#lib/queries/fotufilm.query.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import {
    lensProfileInUse,
    lensProfileOf,
    lensToRender,
    toEngineRequest,
    type LensPart,
    type LensProfile,
    type OriginalLens,
  } from '@immich/edit-model';
  import { AssetMediaSize, type AssetResponseDto } from '@immich/sdk';
  import { onMount, type Snippet } from 'svelte';
  import { t } from 'svelte-i18n';

  let {
    asset,
    darkroom,
    cameraProfile,
    originalLens = null,
    onframe,
    onprofile,
    onsource,
    onlensfailed,
    overlay,
  }: {
    asset: AssetResponseDto;
    darkroom: Darkroom;
    /** The camera profile to render, once immich-render has it for this original; null is Camera default. */
    cameraProfile: string | null;
    /** What immich-render says of the original's lens, which the lens to render is chosen by. */
    originalLens?: OriginalLens | null;
    /** `whole`: the frame is the whole photograph, its request having no crop. */
    onframe: (frame: Pixels, whole: boolean) => void;
    /** Whether this engine renders camera profiles, and whether the profile failed to load. */
    onprofile: (state: { engine: boolean; failed: boolean }) => void;
    /** The original, once the engine has opened it, for whatever else renders the edit (the 1:1 view). */
    onsource?: (source: PreviewSource) => void;
    /** An Adobe lens profile the engine could not be given or refused: the photo shows without it. */
    /** The lens correction the engine refused: a profile's name, or null for the file's built-in correction. */
    onlensfailed?: (profile: string | null) => void;
    /** Drawn over the edited photo when it shows alone: masking mode's stage. */
    overlay?: Snippet;
  } = $props();

  /** Profiles given to the engine for this original, so a request may name them. */
  let given = $state<string[]>([]);
  let profileFailed = $state(false);

  /** Without a version-2 bundle the photo shows unedited and saving still works (the server renders). */
  type Status = 'loading' | 'ready' | 'missing' | 'wrong-version' | 'insecure' | 'failed';
  let status = $state<Status>('loading');
  let after = $state.raw<HTMLCanvasElement>();
  let before = $state.raw<HTMLCanvasElement>();
  let stage = $state<HTMLElement>();
  let resolution = $state<Resolution>('full');
  let backend = $state<EngineBackend>();
  /** Frames drawn so far, so a test can wait for the next one. */
  let frames = $state(0);
  let foundVersion = $state<string>();
  let engine: Engine | undefined;
  let image: unknown;
  let session: unknown;
  /** The engine draws frames into the after view's GPU canvas (presentTo took it). */
  let presenting = false;
  /** The last frame went to the GPU canvas, which shows; otherwise the 2D canvas shows. */
  let presented = $state(false);
  /** Counts the session's GPU warming up: the preview is drawn again then. */
  let gpuReady = $state(0);
  /** The edit the before view was drawn from; another version picked draws it again. */
  let beforeOf: unknown;

  const fallback = $derived(
    getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Preview, cacheKey: asset.thumbhash, edited: false }),
  );

  const fullEdge = () => {
    const rect = stage?.getBoundingClientRect();
    return fitEdge(rect?.width ?? 1600, rect?.height ?? 1600, globalThis.devicePixelRatio || 1);
  };

  let renderer: PreviewRenderer<(EngineRender | EnginePresented) & { whole: boolean }> | undefined;

  onMount(async () => {
    try {
      engine = await getEngine();
    } catch (error) {
      if (error instanceof EngineVersionError) {
        foundVersion = String(error.found);
        status = 'wrong-version';
      } else if (error instanceof EngineInsecureContextError) {
        status = 'insecure';
      } else {
        status = 'missing';
      }
      console.info('[darkroom] no preview engine:', error);
      return;
    }
    try {
      const response = await fetch(getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Original }));
      if (!response.ok) {
        throw new Error(`The original could not be fetched: ${response.status}`);
      }
      image = await engine.openOriginal(new File([await response.blob()], asset.originalFileName));
      onprofile({ engine: supportsCameraProfiles(engine), failed: false });
      session = engine.createSession({ onGpuReady: () => (gpuReady += 1) });
      renderer = new PreviewRenderer<(EngineRender | EnginePresented) & { whole: boolean }>({
        render: async (request, maxEdge) => {
          mark('preview:render', { maxEdge });
          // Drawn on the GPU canvas where it can be, except in crop mode: the crop overlay paints
          // the whole frame's own pixels, not a sample of them.
          const result =
            presenting && darkroom.mode !== 'crop'
              ? await engine!.render(session, image, request, { maxEdge, present: true })
              : await engine!.render(session, image, request, { maxEdge });
          mark('preview:rendered');
          return { ...result, whole: !('crop' in request) };
        },
        fullEdge,
        onFrame: (result, drawn) => {
          resolution = drawn;
          backend = result.backend;
          frames += 1;
          presented = result.canvas === null;
          // Each render's canvas is its own, so it is drawn on the stage as it is, not copied first.
          if (result.canvas) {
            after = result.canvas;
          }
          onframe(
            { pixels: result.pixels, width: result.width, height: result.height, colorSpace: result.colorSpace },
            result.whole,
          );
          const size = result.canvas ? result : result.presented;
          mark('preview:frame', { width: size.width, height: size.height });
          requestAnimationFrame(() => mark('preview:painted'));
        },
      });
      status = 'ready';
      onsource?.({ engine, image, requestFor });
    } catch (error) {
      console.warn('[darkroom] the preview engine could not open this original:', error);
      status = 'failed';
    }
  });

  // A profile is fetched through the server and given to the engine the first time an edit wants it.
  $effect(() => {
    const name = cameraProfile;
    if (status !== 'ready' || !name || given.includes(name) || !supportsCameraProfiles(engine!)) {
      return;
    }
    void queryClient
      .fetchQuery(getFotufilmCameraProfileQuery(asset.id, name))
      .then((profile) => giveCameraProfile(engine!, image, name, profile))
      .then(() => (given = [...given, name]))
      .catch((error: unknown) => {
        console.warn(`[darkroom] ${name} could not be given to the engine`, error);
        profileFailed = true;
        onprofile({ engine: true, failed: true });
      });
  });

  /** Adobe lens profiles given to the engine for this original, and the profiles it refused or that could not be had. */
  let givenLenses = $state<string[]>([]);
  let failedLenses = $state<string[]>([]);
  /** The engine refused the edit's built-in lens correction: the file carries none it can use. */
  let builtInFailed = $state(false);
  const lensKey = (profile: LensProfile) =>
    profile.source === 'adobe'
      ? `adobe:${(profile.digest ?? profile.file ?? '').toLowerCase()}`
      : `lensfun:${profile.maker}|${profile.model}`;
  const lensName = (profile: LensProfile) =>
    profile.source === 'adobe' ? (profile.name ?? profile.file ?? '') : `${profile.maker} ${profile.model}`;
  /** The profile the lens to render for an edit corrects with, if it does. */
  const profileToRender = (lens: LensPart) => {
    const rendered = lensToRender(lens, originalLens).lens;
    return lensProfileInUse(rendered) ? lensProfileOf(rendered) : null;
  };

  /**
  The lens to render for an edit: the app's choice for this original (lensToRender). A profile is
  left switched off until the engine has been given it, and once the engine has refused it, so the
  photo shows with built-in correction or none rather than not at all; a refusal is reported.
  */
  const lensFor = (edit: typeof darkroom.edit) => {
    const rendered = lensToRender(edit.parts.lens, originalLens).lens;
    // Once the engine has found no built-in correction in the file, it is not asked for again.
    const lens = builtInFailed ? { ...rendered, builtIn: false } : rendered;
    const profile = profileToRender(edit.parts.lens);
    const waiting = profile?.source === 'adobe' && !givenLenses.includes(lensKey(profile));
    return profile && (waiting || failedLenses.includes(lensKey(profile))) ? { ...lens, enabled: false } : lens;
  };

  // An Adobe lens profile is fetched through the server and given to the engine the first time an edit wants it.
  $effect(() => {
    const profile = profileToRender($state.snapshot(darkroom.edit.parts.lens));
    if (status !== 'ready' || profile?.source !== 'adobe' || !supportsLensProfiles(engine!)) {
      return;
    }
    const key = lensKey(profile);
    if (givenLenses.includes(key) || failedLenses.includes(key)) {
      return;
    }
    void queryClient
      .fetchQuery(getFotufilmLensProfileQuery(asset.id, profile))
      .then((blob) => giveLensProfile(engine!, image, profile, blob))
      .then(() => (givenLenses = [...givenLenses, key]))
      .catch((error: unknown) => {
        console.warn(`[darkroom] the lens profile ${lensName(profile)} could not be given to the engine`, error);
        failedLenses = [...failedLenses, key];
        onlensfailed?.(lensName(profile));
      });
  });

  /** The request for an edit: its own profile once the engine has it, and the process version held for compare. */
  const requestFor = (edit: typeof darkroom.edit) => {
    const profile = cameraProfile && given.includes(cameraProfile) ? cameraProfile : null;
    const processVersion = darkroom.processPreview ?? edit.processVersion;
    return toEngineRequest(
      { ...edit, processVersion },
      // Crop mode turns and frames the whole photograph on screen itself.
      { cameraProfile: profile, lens: lensFor(edit), ...(darkroom.mode === 'crop' && { crop: false }) },
    );
  };

  $effect(() => {
    const request = requestFor($state.snapshot(darkroom.hover ?? darkroom.edit));
    const dragging = darkroom.dragging;
    // Drawn again once the GPU is warm: the frame drawn on the CPU before then would stay.
    void gpuReady;
    if (status === 'ready' && renderer) {
      darkroom.previewing = true;
      const drawn = renderer.request(request, dragging);
      void drawn.finally(() => (darkroom.previewing = false)).catch(() => {});
      drawn.catch((error: unknown) => {
        console.warn('[darkroom] preview failed', error);
        // The bundle refused the profile (profile-unavailable or profile-invalid): show Camera default and say so.
        if (isCameraProfileError(error) && request.cameraProfile) {
          given = given.filter((name) => name !== request.cameraProfile);
          profileFailed = true;
          onprofile({ engine: true, failed: true });
        }
        // The bundle refused the lens profile: stop sending it, so the photo shows without it rather than not at all.
        const refused = isLensError(error) ? profileToRender($state.snapshot(darkroom.edit.parts.lens)) : null;
        if (refused && !failedLenses.includes(lensKey(refused))) {
          failedLenses = [...failedLenses, lensKey(refused)];
          onlensfailed?.(lensName(refused));
        } else if (isLensError(error) && !refused && request.lens?.builtIn && !builtInFailed) {
          // An edit that asks for the file's built-in correction where it has none: show the photo
          // without it and say so, never a black frame.
          builtInFailed = true;
          onlensfailed?.(null);
        }
      });
    }
  });

  $effect(() => {
    const opened = darkroom.opened;
    if (status !== 'ready' || beforeOf === opened || (!darkroom.showingBefore && darkroom.compare === 'edit')) {
      return;
    }
    beforeOf = opened;
    const session = engine!.createSession();
    void engine!
      .render(session, image, requestFor(darkroom.opened), { maxEdge: fullEdge() })
      .then((result) => (before = result.canvas));
  });

  const paint = (canvas: HTMLCanvasElement, source: HTMLCanvasElement | undefined) => {
    const update = (next: HTMLCanvasElement | undefined) => {
      if (!next) {
        return;
      }
      // Resizing reallocates the canvas; a frame the same size reuses it, cleared. A Display P3
      // context where the browser has one, so a P3 render is shown in P3, not clipped to sRGB.
      const context = canvas.getContext('2d', hasP3Canvas() ? { colorSpace: 'display-p3' } : undefined);
      if (canvas.width === next.width && canvas.height === next.height) {
        context?.clearRect(0, 0, canvas.width, canvas.height);
      } else {
        canvas.width = next.width;
        canvas.height = next.height;
      }
      context?.drawImage(next, 0, 0);
    };
    update(source);
    return { update };
  };

  /** Hands the after view's GPU canvas to the engine, which draws frames into it on the GPU. */
  const presentHere = (canvas: HTMLCanvasElement) => {
    if (!engine?.presentTo || !session || typeof canvas.transferControlToOffscreen !== 'function') {
      return;
    }
    const offscreen = canvas.transferControlToOffscreen();
    void engine.presentTo(session, offscreen).then((took) => (presenting = took));
  };

  const dragSplit = (event: PointerEvent) => {
    const frame = (event.currentTarget as HTMLElement).parentElement!;
    const move = (moveEvent: PointerEvent) => {
      const rect = frame.getBoundingClientRect();
      darkroom.split = Math.min(1, Math.max(0, (moveEvent.clientX - rect.left) / rect.width));
    };
    const stop = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', stop);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
    event.preventDefault();
  };
</script>

{#snippet view(which: 'before' | 'after')}
  {#if status === 'ready' && which === 'after'}
    <!-- Frames the engine draws on the GPU go to the first; frames it reads back, to the second. -->
    <canvas class="photo" class:hidden={!presented} data-view={presented ? 'after' : 'after-gpu'} use:presentHere
    ></canvas>
    <canvas class="photo" class:hidden={presented} data-view={presented ? 'after-2d' : 'after'} use:paint={after}
    ></canvas>
  {:else if status === 'ready'}
    <canvas class="photo" data-view={which} use:paint={before}></canvas>
  {:else}
    <img class="photo" data-view={which} src={fallback} alt={asset.originalFileName} draggable="false" />
  {/if}
{/snippet}

<div
  class="stage"
  bind:this={stage}
  data-testid="darkroom-preview"
  data-engine={status}
  data-compare={darkroom.compare}
  data-showing={darkroom.showingBefore ? 'before' : 'after'}
  data-resolution={resolution}
  data-backend={backend}
  data-frames={frames}
  data-profile={cameraProfile && given.includes(cameraProfile) ? cameraProfile : ''}
  data-profile-failed={profileFailed}
  data-process-preview={darkroom.processPreview ?? ''}
>
  {#if ['missing', 'wrong-version', 'insecure', 'failed'].includes(status)}
    <p class="notice" role="status" data-testid="darkroom-engine-notice">
      {#if status === 'missing'}
        {$t('darkroom_engine_missing')}
      {:else if status === 'insecure'}
        {$t('darkroom_engine_insecure')}
      {:else if status === 'wrong-version'}
        {$t('darkroom_engine_wrong_version', { values: { found: foundVersion ?? '?', needed: ENGINE_API_VERSION } })}
      {:else}
        {$t('darkroom_engine_failed')}
      {/if}
    </p>
  {/if}
  {#if darkroom.showingBefore}
    <div class="single">{@render view('before')}</div>
    <span class="tag left">{$t('darkroom_before')}</span>
  {:else if darkroom.compare === 'side'}
    <div class="side">
      <figure>
        {@render view('before')}
        <figcaption>{$t('darkroom_before')}</figcaption>
      </figure>
      <figure>
        {@render view('after')}
        <figcaption>{$t('darkroom_after')}</figcaption>
      </figure>
    </div>
  {:else if darkroom.compare === 'split'}
    <div class="split" style:--split={`${darkroom.split * 100}%`}>
      <div class="layer">{@render view('after')}</div>
      <div class="layer before-layer">{@render view('before')}</div>
      <button
        type="button"
        class="handle"
        aria-label={$t('darkroom_drag_split')}
        onpointerdown={dragSplit}
        data-testid="darkroom-split-handle"
      ></button>
      <span class="tag left">{$t('darkroom_before')}</span>
      <span class="tag right">{$t('darkroom_after')}</span>
    </div>
  {:else}
    <div class="single">{@render view('after')}{@render overlay?.()}</div>
  {/if}
</div>

<style>
  .stage {
    position: relative;
    display: grid;
    flex: 1;
    min-height: 0;
    padding: 18px;
    background: var(--stage);
  }
  .single,
  .split,
  .side {
    position: relative;
    min-height: 0;
    min-width: 0;
  }
  .single,
  .layer {
    display: grid;
    place-items: center;
  }
  .photo {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
  .photo.hidden {
    display: none;
  }
  .split .layer {
    position: absolute;
    inset: 0;
  }
  .split .before-layer {
    clip-path: inset(0 calc(100% - var(--split)) 0 0);
  }
  .handle {
    position: absolute;
    top: 0;
    bottom: 0;
    left: var(--split);
    width: 18px;
    margin-left: -9px;
    cursor: ew-resize;
  }
  .handle::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 8px;
    width: 2px;
    background: var(--ink);
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.5);
  }
  .side {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  figure {
    display: grid;
    grid-template-rows: 1fr auto;
    place-items: center;
    min-height: 0;
    margin: 0;
  }
  figcaption,
  .tag {
    font-size: 12px;
    color: var(--muted);
  }
  .tag {
    position: absolute;
    top: 24px;
    padding: 2px 8px;
    border-radius: var(--r-sm);
    background: rgb(0 0 0 / 0.55);
    color: var(--ink);
  }
  .notice {
    position: absolute;
    left: 50%;
    bottom: 24px;
    z-index: 1;
    max-width: 520px;
    margin: 0;
    padding: 6px 12px;
    transform: translateX(-50%);
    border-radius: var(--r-sm);
    background: rgb(0 0 0 / 0.7);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    color: var(--ink);
    font-size: 12.5px;
    text-align: center;
  }
  .tag.left {
    left: 24px;
  }
  .tag.right {
    right: 24px;
  }
</style>
