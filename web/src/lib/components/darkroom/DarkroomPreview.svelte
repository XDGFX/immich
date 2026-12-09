<script lang="ts">
  // Immich fork: the photo, drawn live by the browser engine at FIT_RESOLUTION of the screen's pixels
  // (PreviewRenderer drops to half while a slider is dragged and a frame misses its budget), with compare: before in
  // place, a draggable split, or side by side. `\` lays the before view over any of them. Without an
  // engine bundle it shows Immich's preview, unedited, so the editor still works.
  import { type Darkroom } from '#lib/darkroom/darkroom.svelte.ts';
  import { hasP3Canvas } from '#lib/darkroom/display-pixels.ts';
  import { getEngine } from '#lib/darkroom/engine-instance.ts';
  import { FrameVersions } from '#lib/darkroom/frame-versions.ts';
  import { PreviewRenderer, fitEdge, type Resolution } from '#lib/darkroom/preview-renderer.ts';
  import type { PreviewSource } from '#lib/darkroom/preview-source.ts';
  import { renderRegion } from '#lib/darkroom/region-render.ts';
  import { ScopeSamples } from '#lib/darkroom/scope-samples.ts';
  import type { Pixels } from '#lib/darkroom/scopes.ts';
  import { mark } from '#lib/darkroom/timing.ts';
  import {
    FIT,
    HOLD_MS,
    PRESS_SLOP,
    fitZoom,
    framePoint,
    panned,
    placement,
    pressKind,
    toggled,
    viewRegion,
    zoomedTo,
    type Region,
    type Size,
  } from '#lib/darkroom/zoom.ts';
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
    defaultParts,
    lensProfileInUse,
    lensProfileOf,
    lensToRender,
    toEngineRequest,
    type Edit,
    type EngineRequest,
    type LensPart,
    type LensProfile,
    type OriginalLens,
  } from '@immich/edit-model';
  import { AssetMediaSize, type AssetResponseDto } from '@immich/sdk';
  import { onDestroy, onMount, untrack, type Snippet } from 'svelte';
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
  /** The GPU canvas's context: each presented frame is shown whole on it. */
  let shownBitmaps: ImageBitmapRenderingContext | null = null;
  /** Each request's edit version: a frame older than the last drawn is never drawn. */
  const versions = new FrameVersions();
  /** Presented frames' scope samples, which come after their frames, newest only. */
  const samples = new ScopeSamples();
  /** The colour space of the last presented frame, which its sample is in. */
  let colorSpace: EngineRender['colorSpace'];
  /**
  This photo's preview has gone (another photo, or the darkroom closed): its sessions are ended,
  as the engine frees one only then, and a session opened after it is ended at once.
  */
  let gone = false;
  const ended = (done: unknown) => {
    if (done && engine) {
      void engine.disposeSession(done).catch(() => {});
    }
  };
  onDestroy(() => {
    gone = true;
    for (const each of [session, zoomSession, uneditedSession]) {
      ended(each);
    }
  });
  /** The engine draws frames into the after view's GPU canvas (presentTo took it). */
  let presenting = false;
  /** The last frame went to the GPU canvas, which shows; otherwise the 2D canvas shows. */
  let presented = $state(false);
  /** Counts the session's GPU warming up: the preview is drawn again then. */
  let gpuReady = $state(0);
  /** Counts the GPU canvases handed to the engine: the preview is drawn again on each. */
  let canvasesGiven = $state(0);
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
  /** The sharpening and noise reduction the preview last drew. */
  let lastDetail: string | undefined;

  /** A change that has not drawn after this long shows the busy mark on the photo. */
  const BUSY_AFTER_MS = 150;
  let busy = $state(false);
  let busyTimer: ReturnType<typeof setTimeout> | undefined;

  /** Where opening has got to, shown over the photo until the GPU has taken over (or will not). */
  type Opening = 'fetching' | 'decoding' | 'developing' | 'gpu' | 'done';
  const OPENING_STEPS = ['fetching', 'decoding', 'developing', 'gpu'] as const;
  let opening = $state<Opening>('fetching');
  /** The share of the current step done, where it is known (the download, the GPU's warm-up). */
  let openingProgress = $state<number | null>(null);
  /** The GPU's warm-up has ended, either way. */
  let gpuSettled = false;

  /** The response's bytes, telling `onShare` the share read so far when its length is known. */
  const withProgress = async (response: Response, onShare: (share: number) => void) => {
    const total = Number(response.headers.get('content-length')) || 0;
    if (!response.body || total === 0) {
      return response.blob();
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let read = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      chunks.push(value);
      read += value.length;
      onShare(Math.min(1, read / total));
    }
    return new Blob(chunks as BlobPart[]);
  };

  onMount(async () => {
    // The latency readout times the GPU taking over from here.
    mark('opened');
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
      const bytes = await withProgress(response, (share) => (openingProgress = share));
      opening = 'decoding';
      openingProgress = null;
      image = await engine.openOriginal(new File([bytes], asset.originalFileName));
      opening = 'developing';
      onprofile({ engine: supportsCameraProfiles(engine), failed: false });
      if (gone) {
        return;
      }
      session = engine.createSession({
        onGpuReady: () => {
          gpuReady += 1;
          gpuSettled = true;
          if (opening === 'gpu') {
            opening = 'done';
          }
        },
        onGpuProgress: ({ completed, total }) => {
          if (opening === 'gpu' && total > 0) {
            openingProgress = completed / total;
          }
        },
        // A presented frame's sample comes after the frame: the scopes take it unless a newer one came first.
        onSample: (sample) => {
          const taken = samples.take(sample.tag);
          if (taken) {
            onframe({ pixels: sample.pixels, width: sample.width, height: sample.height, colorSpace }, taken.whole);
          }
        },
      });
      renderer = new PreviewRenderer<(EngineRender | EnginePresented) & { whole: boolean }>({
        render: async (request, maxEdge, dragging) => {
          // Sharpening and noise reduction show at one to one: a change of them is drawn in the
          // loupe first, then here.
          const detail = JSON.stringify([request.sharpening, request.noiseReduction]);
          if (detail !== lastDetail) {
            lastDetail = detail;
            await darkroom.loupeFirst(JSON.stringify(request));
          }
          mark('preview:render', { maxEdge });
          // Drawn on the GPU canvas where it can be, except in crop mode: the crop overlay paints
          // the whole frame's own pixels, not a sample of them.
          const result =
            presenting && darkroom.mode !== 'crop'
              ? await engine!.render(session, image, request, {
                  maxEdge,
                  present: true,
                  sample: !dragging,
                  drag: dragging,
                })
              : await engine!.render(session, image, request, { maxEdge });
          mark('preview:rendered');
          return { ...result, whole: !('crop' in request) };
        },
        fullEdge,
        onFrame: (result, drawn, version) => {
          if (!versions.draw(version)) {
            return;
          }
          resolution = drawn;
          backend = result.backend;
          frames += 1;
          if (opening === 'developing') {
            opening = gpuSettled ? 'done' : 'gpu';
          }
          presented = result.canvas === null;
          if (result.canvas === null && result.bitmap) {
            shownBitmaps?.transferFromImageBitmap(result.bitmap);
          }
          // Each render's canvas is its own, so it is drawn on the stage as it is, not copied first.
          if (result.canvas) {
            after = result.canvas;
          }
          // A frame on the GPU canvas brings no pixels: its sample comes later (onSample).
          if (result.canvas) {
            onframe(
              { pixels: result.pixels, width: result.width, height: result.height, colorSpace: result.colorSpace },
              result.whole,
            );
          } else {
            colorSpace = result.colorSpace;
            samples.frame(result.sampleTag, result.whole);
          }
          const size = result.canvas ? result : result.presented;
          mark('preview:frame', { width: size.width, height: size.height, backend: result.backend });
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
    // Drawn again once the GPU is warm (the frame drawn on the CPU before then would stay), and on
    // each GPU canvas handed to the engine.
    void gpuReady;
    void canvasesGiven;
    if (status === 'ready' && renderer) {
      darkroom.previewing = true;
      const drawn = renderer.request(request, dragging, versions.next());
      // A change that has not drawn within BUSY_AFTER_MS says so on the photo.
      clearTimeout(busyTimer);
      busyTimer = setTimeout(() => (busy = true), BUSY_AFTER_MS);
      void drawn
        .finally(() => {
          darkroom.previewing = false;
          clearTimeout(busyTimer);
          busy = false;
        })
        .catch(() => {});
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

  // Zoom (zoom.ts). Only the plain edit view in develop mode zooms; crop and masking keep their own
  // pointers. A zoomed view shows the fitted frame scaled, and over it the region it shows developed
  // at its scale, once the view has rested PAN_REST_MS.
  const PAN_REST_MS = 120;
  let viewport = $state<HTMLElement>();
  let stageSize = $state.raw<Size>({ width: 0, height: 0 });
  const ratio = () => globalThis.devicePixelRatio || 1;
  const zoomable = $derived(
    status === 'ready' && darkroom.mode === 'develop' && darkroom.compare === 'edit' && !darkroom.showingBefore,
  );
  /** The full-size frame the edit renders: what the zoom is of. */
  const fullFrame = $derived(
    status === 'ready' && engine ? engine.frameSize(image, requestFor($state.snapshot(darkroom.edit))) : undefined,
  );
  const zoomed = $derived(zoomable && darkroom.view.zoom !== null && !!fullFrame && stageSize.width > 0);
  /** The frame's box on the stage while zoomed, CSS pixels. */
  const box = $derived.by(() => {
    if (!zoomed) {
      return null;
    }
    const placed = placement(darkroom.view, stageSize, fullFrame!);
    return {
      left: placed.left / ratio(),
      top: placed.top / ratio(),
      width: placed.width / ratio(),
      height: placed.height / ratio(),
    };
  });
  const wantedRegion = $derived(zoomed ? viewRegion(darkroom.view, stageSize, fullFrame!) : null);
  /**
  The fitted photo's size on the stage, CSS pixels: the box the photo keeps in the single view,
  whatever size of frame is drawn into it (a drag's are smaller). The mask overlay measures this same
  canvas, so it and the photo cannot disagree. Not while zoomed (the frame box places it), comparing
  or cropping (each lays the photo out itself).
  */
  const fitted = $derived.by(() => {
    if (zoomed || !fullFrame || stageSize.width <= 0 || darkroom.compare !== 'edit' || darkroom.mode === 'crop') {
      return null;
    }
    const placed = placement(FIT, stageSize, fullFrame);
    return { width: placed.width / ratio(), height: placed.height / ratio() };
  });

  $effect(() => {
    if (!viewport) {
      return;
    }
    const element = viewport;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      stageSize = { width: rect.width * ratio(), height: rect.height * ratio() };
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  });

  $effect(() => {
    darkroom.zoomSpace = fullFrame && stageSize.width > 0 ? { stage: stageSize, frame: fullFrame } : null;
  });

  $effect(() => {
    if (!zoomable && untrack(() => darkroom.view) !== FIT) {
      darkroom.view = FIT;
    }
  });

  /** A session of its own: renders on one session overtake each other. */
  let zoomSession: unknown;
  /** Counts the grids built for a scaled region: the region is drawn again then. */
  let gridsBuilt = $state(0);
  let regionCanvas = $state<HTMLCanvasElement>();
  let regionDrawn = $state.raw<{ region: Region; scale: number; scaled: boolean }>();
  let regionAsked = 0;
  const regionShown = $derived(
    !!wantedRegion && !!regionDrawn && regionDrawn.scale === wantedRegion.scale && !darkroom.comparing,
  );

  const renderAt = async (on: unknown, request: EngineRequest, wanted: { region: Region; scale: number }) =>
    renderRegion(engine!, on, image, request, wanted.region, fullEdge(), wanted.scale);

  $effect(() => {
    const wanted = wantedRegion;
    const request = requestFor($state.snapshot(darkroom.hover ?? darkroom.edit));
    void gpuReady;
    void gridsBuilt;
    if (!wanted || status !== 'ready') {
      return;
    }
    const timer = setTimeout(() => {
      const asked = ++regionAsked;
      zoomSession ??= engine!.createSession({ onGpuReady: () => (gpuReady += 1) });
      mark('zoom:render', { ...wanted.region, scale: wanted.scale });
      renderAt(zoomSession, request, wanted)
        .then((result) => {
          mark('zoom:rendered');
          if (asked !== regionAsked || !regionCanvas) {
            return;
          }
          regionCanvas.width = result.width;
          regionCanvas.height = result.height;
          regionCanvas
            .getContext('2d', hasP3Canvas() ? { colorSpace: 'display-p3' } : undefined)
            ?.drawImage(result.canvas, 0, 0);
          regionDrawn = { ...wanted, scaled: result.scaled };
          // Drawn again at its scale once the engine has the grids.
          void result.ready?.then(() => (gridsBuilt += 1));
        })
        .catch((error: unknown) => {
          if (!(error as { superseded?: boolean })?.superseded) {
            console.warn('[darkroom] the zoomed view failed', error);
          }
        });
    }, PAN_REST_MS);
    return () => clearTimeout(timer);
  });

  /** Where a drawn region sits in the frame's box, as percentages. */
  const regionPlace = (drawn: { region: Region; scale: number }) => {
    const width = fullFrame!.width * drawn.scale;
    const height = fullFrame!.height * drawn.scale;
    return {
      left: `${(drawn.region.x / width) * 100}%`,
      top: `${(drawn.region.y / height) * 100}%`,
      width: `${(drawn.region.width / width) * 100}%`,
      height: `${(drawn.region.height / height) * 100}%`,
    };
  };

  // Compare (a press held, or Space): the photo unedited, its crop, turns and lens kept so the pixels
  // line up, every other part at its default. Developed ahead, once for each view and zoom, and kept.
  const UNEDITED_AHEAD_MS = 300;
  let uneditedSession: unknown;
  let unedited = $state.raw<{ key: string; canvas: HTMLCanvasElement }>();
  let uneditedRegion = $state.raw<{ key: string; canvas: HTMLCanvasElement; region: Region; scale: number }>();
  const uneditedOf = (edit: Edit): Edit => ({
    ...edit,
    parts: { ...defaultParts(), crop: edit.parts.crop, lens: edit.parts.lens },
  });

  $effect(() => {
    const request = requestFor(uneditedOf($state.snapshot(darkroom.edit) as Edit));
    const wanted = wantedRegion;
    const comparing = darkroom.comparing;
    if (status !== 'ready' || darkroom.dragging || !zoomable) {
      return;
    }
    const fitKey = JSON.stringify([request, fullEdge()]);
    const regionKey = wanted ? JSON.stringify([request, wanted]) : null;
    const due = untrack(() => unedited?.key !== fitKey || (regionKey !== null && uneditedRegion?.key !== regionKey));
    if (!due) {
      return;
    }
    const develop = async () => {
      uneditedSession ??= engine!.createSession();
      if (untrack(() => unedited?.key) !== fitKey) {
        const result = await engine!.render(uneditedSession, image, request, { maxEdge: fullEdge() });
        unedited = { key: fitKey, canvas: result.canvas };
      }
      if (wanted && regionKey && untrack(() => uneditedRegion?.key) !== regionKey) {
        const result = await renderAt(uneditedSession, request, wanted);
        uneditedRegion = { key: regionKey, canvas: result.canvas, ...wanted };
      }
    };
    const timer = setTimeout(
      () => {
        develop().catch((error: unknown) => {
          if (!(error as { superseded?: boolean })?.superseded) {
            console.warn('[darkroom] the unedited view failed', error);
          }
        });
      },
      comparing ? 0 : UNEDITED_AHEAD_MS,
    );
    return () => clearTimeout(timer);
  });

  const showUnedited = $derived(zoomable && darkroom.comparing && !!unedited);

  // A press on the photo: a click toggles fit and 100% at the point, a drag pans a zoomed view, and a
  // press held HOLD_MS without moving compares until it is let go (and does not zoom).
  const pointAt = (event: { clientX: number; clientY: number }) => {
    const rect = viewport!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * ratio(), y: (event.clientY - rect.top) * ratio() };
  };

  const press = (event: PointerEvent) => {
    if (!zoomable || !fullFrame || event.button !== 0) {
      return;
    }
    event.preventDefault();
    // The photo takes the keys back (zoom, the next photo) from the slider last used, which the
    // prevented default would leave focused.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const started = performance.now();
    const start = { x: event.clientX, y: event.clientY };
    let last = start;
    let moved = 0;
    let held = false;
    const hold = setTimeout(() => {
      held = true;
      darkroom.comparing = true;
    }, HOLD_MS);
    const move = (moveEvent: PointerEvent) => {
      moved = Math.max(moved, Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y));
      if (moved >= PRESS_SLOP) {
        clearTimeout(hold);
        if (!held) {
          darkroom.view = panned(
            darkroom.view,
            (moveEvent.clientX - last.x) * ratio(),
            (moveEvent.clientY - last.y) * ratio(),
            stageSize,
            fullFrame!,
          );
        }
      }
      last = { x: moveEvent.clientX, y: moveEvent.clientY };
    };
    const end = (endEvent: PointerEvent) => {
      clearTimeout(hold);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      if (held) {
        darkroom.comparing = false;
      } else if (endEvent.type === 'pointerup' && pressKind(performance.now() - started, moved) === 'click') {
        darkroom.view = toggled(darkroom.view, pointAt(endEvent), stageSize, fullFrame!);
      }
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };

  /** Where the loupe looks, on the photo as it is shown (CSS pixels in the stage). */
  const marker = $derived.by(() => {
    if (!zoomable || !darkroom.loupe.open || !fullFrame || stageSize.width === 0) {
      return null;
    }
    const placed = placement(darkroom.view, stageSize, fullFrame);
    return {
      x: (placed.left + darkroom.loupe.centre.x * placed.width) / ratio(),
      y: (placed.top + darkroom.loupe.centre.y * placed.height) / ratio(),
    };
  });

  /** Dragging the marker places the loupe on the photo. */
  const placeLoupe = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const follow = (moveEvent: PointerEvent) => {
      const point = framePoint(darkroom.view, pointAt(moveEvent), stageSize, fullFrame!);
      darkroom.loupe.centre = { x: Math.min(1, Math.max(0, point.x)), y: Math.min(1, Math.max(0, point.y)) };
    };
    const stop = () => {
      removeEventListener('pointermove', follow);
      removeEventListener('pointerup', stop);
    };
    addEventListener('pointermove', follow);
    addEventListener('pointerup', stop);
  };

  /** Pinch (a wheel with Ctrl) or ⌘, Ctrl or Alt with the wheel zooms about the pointer; a plain wheel pans a zoomed view. */
  const wheel = (element: HTMLElement) => {
    const onwheel = (event: WheelEvent) => {
      if (!zoomable || !fullFrame) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        event.preventDefault();
        // A pinch's deltas are small, a wheel's with a key held large: Fotufilm's /300 for those.
        const factor = Math.exp(-event.deltaY / (event.ctrlKey && !event.metaKey ? 100 : 300));
        const zoom = (darkroom.view.zoom ?? fitZoom(stageSize, fullFrame)) * factor;
        darkroom.view = zoomedTo(darkroom.view, zoom, pointAt(event), stageSize, fullFrame);
      } else if (darkroom.view.zoom !== null) {
        event.preventDefault();
        darkroom.view = panned(darkroom.view, -event.deltaX * ratio(), -event.deltaY * ratio(), stageSize, fullFrame);
      }
    };
    element.addEventListener('wheel', onwheel, { passive: false });
    return { destroy: () => element.removeEventListener('wheel', onwheel) };
  };

  $effect(() => {
    const opened = darkroom.opened;
    if (status !== 'ready' || beforeOf === opened || (!darkroom.showingBefore && darkroom.compare === 'edit')) {
      return;
    }
    beforeOf = opened;
    const session = engine!.createSession();
    void engine!
      .render(session, image, requestFor(darkroom.opened), { maxEdge: fullEdge() })
      .then((result) => (before = result.canvas))
      .finally(() => ended(session));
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

  /**
  Firefox (and Zen, which reports itself as Firefox) composited the GPU canvas from a reused texture
  before the new frame was drawn into it, so an older frame flashed up between newer ones. There the
  engine draws on a canvas of its own and hands each frame over whole, as an ImageBitmap the GPU
  canvas shows at once. Elsewhere it draws into the GPU canvas directly: handing frames over cost
  Chromium a third of its frame rate. No feature test tells the two apart.
  */
  const handsOverFrames = /\bFirefox\//.test(globalThis.navigator?.userAgent ?? '');

  /** Hands the after view's GPU canvas to the engine, which draws frames into it, or hands them over. */
  const presentHere = (canvas: HTMLCanvasElement) => {
    if (!engine?.presentTo || !session) {
      return;
    }
    let given: Promise<boolean>;
    if (handsOverFrames) {
      shownBitmaps = canvas.getContext('bitmaprenderer');
      if (!shownBitmaps) {
        return;
      }
      given = engine.presentTo(session);
    } else {
      if (typeof canvas.transferControlToOffscreen !== 'function') {
        return;
      }
      given = engine.presentTo(session, canvas.transferControlToOffscreen());
    }
    void given.then((took) => {
      presenting = took;
      // A canvas made again (compare shown and left) is empty until something is drawn on it.
      canvasesGiven += 1;
    });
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
    <canvas
      class="photo"
      class:hidden={!presented || showUnedited}
      data-view={presented ? 'after' : 'after-gpu'}
      style:width={fitted ? `${fitted.width}px` : undefined}
      style:height={fitted ? `${fitted.height}px` : undefined}
      use:presentHere
    ></canvas>
    <canvas
      class="photo"
      class:hidden={presented || showUnedited}
      data-view={presented ? 'after-2d' : 'after'}
      style:width={fitted ? `${fitted.width}px` : undefined}
      style:height={fitted ? `${fitted.height}px` : undefined}
      use:paint={after}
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
  data-asset={asset.id}
  data-engine={status}
  data-compare={darkroom.compare}
  data-showing={darkroom.showingBefore ? 'before' : 'after'}
  data-resolution={resolution}
  data-backend={backend}
  data-frames={frames}
  data-profile={cameraProfile && given.includes(cameraProfile) ? cameraProfile : ''}
  data-profile-failed={profileFailed}
  data-process-preview={darkroom.processPreview ?? ''}
  data-opening={opening}
  aria-busy={busy}
>
  {#if !['missing', 'wrong-version', 'insecure', 'failed'].includes(status) && opening !== 'done'}
    <p class="opening" role="status" data-testid="darkroom-opening" data-step={opening}>
      {$t(`darkroom_opening_${opening}`)}
      <span class="step"
        >{$t('darkroom_opening_step', {
          values: { step: OPENING_STEPS.indexOf(opening) + 1, total: OPENING_STEPS.length },
        })}</span
      >
      {#if openingProgress !== null}
        <span class="bar"><span style:width={`${Math.round(openingProgress * 100)}%`}></span></span>
      {/if}
    </p>
  {:else if busy}
    <span class="busy" role="status" aria-label={$t('darkroom_busy')} data-testid="darkroom-busy"></span>
  {/if}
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
    <div
      class="single"
      class:zoomable
      class:zoomed
      bind:this={viewport}
      role="presentation"
      data-testid="darkroom-viewport"
      data-zoom={zoomable ? (darkroom.view.zoom ?? 'fit') : ''}
      data-comparing={showUnedited}
      data-region={regionShown && regionDrawn
        ? `${regionDrawn.region.x},${regionDrawn.region.y},${regionDrawn.region.width},${regionDrawn.region.height}@${regionDrawn.scale}`
        : ''}
      onpointerdown={press}
      use:wheel
    >
      {#if zoomable && darkroom.view.zoom !== null}
        <span class="zoom-level" data-testid="darkroom-zoom-level">{Math.round(darkroom.view.zoom * 100)} %</span>
      {/if}
      <div
        class="frame-box"
        class:placed={!!box}
        style:left={box ? `${box.left}px` : null}
        style:top={box ? `${box.top}px` : null}
        style:width={box ? `${box.width}px` : null}
        style:height={box ? `${box.height}px` : null}
      >
        {@render view('after')}
        {#if showUnedited}
          <canvas class="photo" data-view="unedited" use:paint={unedited?.canvas}></canvas>
        {/if}
        {#if box}
          <canvas
            class="region"
            class:hidden={!regionShown}
            bind:this={regionCanvas}
            style:left={regionDrawn ? regionPlace(regionDrawn).left : null}
            style:top={regionDrawn ? regionPlace(regionDrawn).top : null}
            style:width={regionDrawn ? regionPlace(regionDrawn).width : null}
            style:height={regionDrawn ? regionPlace(regionDrawn).height : null}
          ></canvas>
          {#if showUnedited && uneditedRegion && uneditedRegion.scale === wantedRegion?.scale}
            <canvas
              class="region"
              data-view="unedited-region"
              use:paint={uneditedRegion.canvas}
              style:left={regionPlace(uneditedRegion).left}
              style:top={regionPlace(uneditedRegion).top}
              style:width={regionPlace(uneditedRegion).width}
              style:height={regionPlace(uneditedRegion).height}
            ></canvas>
          {/if}
        {/if}
      </div>
      {@render overlay?.()}
      {#if marker}
        <button
          type="button"
          class="marker"
          style:left={`${marker.x}px`}
          style:top={`${marker.y}px`}
          aria-label={$t('darkroom_loupe_marker')}
          data-testid="darkroom-loupe-marker"
          onpointerdown={placeLoupe}
        ></button>
      {/if}
      {#if showUnedited}
        <span class="tag left">{$t('darkroom_unedited')}</span>
      {/if}
      {#if regionShown && regionDrawn?.scaled}
        <p class="notice">{$t('darkroom_zoom_scaled')}</p>
      {/if}
    </div>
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
  /* The zoom while zoomed in, where the photo's own corner would be under the panels' edge. */
  .zoom-level {
    position: absolute;
    top: 6px;
    left: 6px;
    z-index: 2;
    padding: 2px 6px;
    border-radius: var(--r-sm);
    background: rgb(0 0 0 / 0.55);
    color: var(--ink);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .photo {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
  /* Centred in its box by position, where a grid row's height would not hold max-height. */
  .single .photo,
  .layer .photo {
    position: absolute;
    inset: 0;
    margin: auto;
  }
  .photo.hidden,
  .region.hidden {
    display: none;
  }
  .zoomable {
    cursor: zoom-in;
  }
  .zoomable.zoomed {
    overflow: hidden;
    cursor: grab;
  }
  .zoomable.zoomed:active {
    cursor: grabbing;
  }
  /* At fit the box is not there and the photo lays out as before; zoomed, it is the frame at its zoom. */
  .frame-box {
    display: contents;
  }
  .frame-box.placed {
    position: absolute;
    display: block;
  }
  .frame-box.placed .photo {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
  }
  .region {
    position: absolute;
  }
  /* What opening is doing, out of the way of editing: it takes no pointer. */
  .opening {
    position: absolute;
    left: 50%;
    bottom: 24px;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 5px 12px;
    transform: translateX(-50%);
    border-radius: var(--r-sm);
    background: rgb(0 0 0 / 0.6);
    color: var(--ink);
    font-size: 12.5px;
    pointer-events: none;
  }
  .opening .step {
    color: var(--muted);
  }
  .opening .bar {
    width: 64px;
    height: 3px;
    border-radius: 2px;
    background: rgb(255 255 255 / 0.15);
    overflow: hidden;
  }
  .opening .bar span {
    display: block;
    height: 100%;
    background: var(--ink);
  }
  /* A change still developing: a small ring at the photo's corner. */
  .busy {
    position: absolute;
    top: 26px;
    right: 26px;
    z-index: 2;
    width: 16px;
    height: 16px;
    border: 2px solid rgb(255 255 255 / 0.25);
    border-top-color: var(--ink);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
    pointer-events: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .busy {
      animation: none;
      border-color: var(--ink);
    }
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .marker {
    position: absolute;
    z-index: 1;
    width: 22px;
    height: 22px;
    margin: -11px 0 0 -11px;
    border-radius: 50%;
    box-shadow:
      0 0 0 2px var(--ink),
      0 0 0 3px rgb(0 0 0 / 0.6);
    cursor: move;
    touch-action: none;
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
