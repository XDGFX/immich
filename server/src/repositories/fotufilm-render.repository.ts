import {
  lensRefusalSteps,
  readOriginalLens,
  toEngineRequest,
  type Edit,
  type EngineRequestOptions,
  type LensRefusalStep,
  type OriginalLens,
} from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';

export type RenderRequest = { originalPath: string; edit: Edit };

/** The camera profile an edit asked for and the render could not use, and why: Camera default was rendered. */
export type ProfileFallback = { profile: string; code: RenderErrorCode; reason: string };

/**
The lens correction an edit asked for and immich-render refused, what was rendered in its place, and
why. `profile` is the lens profile asked for, or null when it was the original's own correction data.
*/
export type LensFallback = LensRefusalStep['fallback'] & { code: RenderErrorCode; reason: string };

/** `lensFallback` is there only when the lens correction fell back. */
export type RenderResult = { image: Buffer; profileFallback: ProfileFallback | null; lensFallback?: LensFallback };

/**
The largest `POST /render` body immich-render takes (engine/request/README.md): a request at the
masks' limits is megabytes. The API takes as much, so an edit that can be rendered can be saved.
*/
export const RENDER_BODY_LIMIT_BYTES = 16 * 1024 * 1024;

/** What immich-render reports about an original (`GET /original`). */
export type OriginalInfo = {
  width: number;
  height: number;
  asShotWhite: { x: number; y: number } | null;
  /** The camera's model as the profiles are matched to it; null for a non-raw or none recorded. */
  cameraModel: string | null;
  /** Adobe's camera profiles available for this original's camera; [] with no profiles folder. */
  cameraProfiles: string[];
  /** The original's lens, its built-in correction and the lens profiles for it; null from a container that reports none. */
  lens: OriginalLens | null;
  /**
  The EXIF orientation (1–8) immich-render's decode applied to make its photograph, which `width` and
  `height` are of; null from a container that does not report it.
  */
  orientation: number | null;
};

/** The contract's error codes (engine/request/README.md), and the seam's own for what it cannot reach or read. */
export const RENDER_ERROR_CODES = [
  'invalid-body',
  'invalid-request',
  'unsupported-process-version',
  'outside-originals',
  'original-not-found',
  'undecodable-original',
  'render-failed',
  'starting',
  'busy',
  'body-too-large',
  'original-too-large',
  'profile-unavailable',
  'lens-unavailable',
  'unreachable',
  'unexpected-response',
] as const;

export type RenderErrorCode = (typeof RENDER_ERROR_CODES)[number];

/**
Codes worth asking again within the retry budget: the container is starting, restarting, or has
eight renders waiting. Every other code is final for this original and edit.
*/
const RETRYABLE: ReadonlySet<RenderErrorCode> = new Set(['starting', 'busy', 'unreachable']);

export class RenderError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly code: RenderErrorCode,
    /** What immich-render said, without this error's prefix. */
    readonly detail: string,
    readonly status?: number,
    options?: { cause?: unknown; retryAfterMs?: number },
  ) {
    super(`immich-render: ${code}: ${detail}`, options);
    this.name = 'RenderError';
    this.retryable = RETRYABLE.has(code);
    this.retryAfterMs = options?.retryAfterMs;
  }

  /** How long the container asked to be left before the next request (`Retry-After`), if it did. */
  readonly retryAfterMs?: number;
}

/** Retry-After in seconds (the container's form), as milliseconds; undefined when absent or a date. */
const retryAfterMs = (header: string | null) => {
  const seconds = header === null ? NaN : Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
};

const isRenderErrorCode = (code: unknown): code is RenderErrorCode =>
  typeof code === 'string' && (RENDER_ERROR_CODES as readonly string[]).includes(code);

/** Where immich-render listens, on the Docker network it shares with the server. */
const renderUrl = () => process.env.IMMICH_RENDER_URL ?? 'http://immich-render:3010';

/**
The originals' folder as the server sees it and as immich-render does, `server=render`, when the
two containers mount the photos at different paths. Unset when they are the same.
*/
export const toRenderPath = (originalPath: string, mapping = process.env.IMMICH_RENDER_ORIGINALS_MAP) => {
  if (!mapping) {
    return originalPath;
  }
  const [from, to] = mapping.split('=', 2);
  return originalPath.startsWith(from) ? to + originalPath.slice(from.length) : originalPath;
};

const RENDER_TIMEOUT_MS = 10 * 60 * 1000;

/** How long the editor waits for immich-render to describe an original or send a profile. */
const LOOKUP_TIMEOUT_MS = 60 * 1000;

/**
Immich fork: the render seam. The only code that talks to `immich-render`
(engine/request/README.md), which renders one image at a time, so renders are sent one after
another whatever the editor queue's concurrency. It is also the only reader of Adobe's profiles: the
server has no profiles folder of its own. To be redone when upstream's sharp replacement ships.
*/
@Injectable()
export class FotufilmRenderRepository {
  private tail: Promise<unknown> = Promise.resolve();

  /**
  A lossless 16-bit Display P3 PNG of the original with the edit applied, upright and full size. An
  edit whose camera profile immich-render cannot serve is rendered with Camera default, and one whose
  lens correction it refuses with the next it can make; the result says so: a fallback is recorded,
  never silent.
  */
  render(request: RenderRequest): Promise<RenderResult> {
    const result = this.tail.then(() => this.renderWithFallback(request));
    this.tail = result.catch(() => {});
    return result;
  }

  /**
  How often, and how far apart, a starting or restarting container is asked again. The budget is
  their product, a minute: a busy container's Retry-After is waited out only within it.
  */
  retry = { attempts: 30, waitMs: 2000 };

  /** The original's size, as-shot white and the camera profiles available for it. One attempt. */
  async original(originalPath: string): Promise<OriginalInfo> {
    const response = await this.send(`/original?path=${encodeURIComponent(toRenderPath(originalPath))}`, {
      timeoutMs: LOOKUP_TIMEOUT_MS,
    });
    const body = await this.json(response, (body) => body);
    const info = body as Partial<OriginalInfo>;
    if (typeof info.width !== 'number' || typeof info.height !== 'number') {
      throw new RenderError('unexpected-response', `GET /original: ${JSON.stringify(body).slice(0, 200)}`, 200);
    }
    return {
      width: info.width,
      height: info.height,
      asShotWhite: info.asShotWhite ?? null,
      cameraModel: typeof info.cameraModel === 'string' ? info.cameraModel : null,
      cameraProfiles: Array.isArray(info.cameraProfiles) ? info.cameraProfiles.map(String) : [],
      lens: readOriginalLens(info.lens),
      orientation:
        Number.isInteger(info.orientation) && info.orientation! >= 1 && info.orientation! <= 8
          ? info.orientation!
          : null,
    };
  }

  /**
  One of Adobe's lens profiles from the profiles folder, by its file's name, its MD5, or both, as
  the browser engine takes it: immich-render's own blob of its numbers, never the `.lcp`.
  */
  async lensProfile(originalPath: string, { file, digest }: { file?: string; digest?: string }): Promise<Buffer> {
    const query = [
      `path=${encodeURIComponent(toRenderPath(originalPath))}`,
      ...(file ? [`file=${encodeURIComponent(file)}`] : []),
      ...(digest ? [`digest=${encodeURIComponent(digest)}`] : []),
    ].join('&');
    const response = await this.send(`/lens-profile?${query}`, { timeoutMs: LOOKUP_TIMEOUT_MS });
    if (response.ok && response.headers.get('content-type') === 'application/octet-stream') {
      return this.bytes(response);
    }
    throw await this.errorOf(response);
  }

  /** One of Adobe's camera profiles for an original, as the browser engine takes it: an opaque blob. */
  async profile(originalPath: string, name: string): Promise<Buffer> {
    const query = `path=${encodeURIComponent(toRenderPath(originalPath))}&name=${encodeURIComponent(name)}`;
    const response = await this.send(`/profile?${query}`, { timeoutMs: LOOKUP_TIMEOUT_MS });
    if (response.ok && response.headers.get('content-type') === 'application/octet-stream') {
      return this.bytes(response);
    }
    throw await this.errorOf(response);
  }

  /**
  An edit with a camera profile is sent with it only when immich-render lists that profile for the
  original: a container without profiles, or one that does not know the field, renders Camera
  default instead, and the result says so. A lens correction is sent as the edit has it; when
  immich-render refuses it (a profile gone from its folder, built-in data the original lacks), the
  render is made with what the edit model says comes next, and the result says that too.
  */
  private async renderWithFallback({ originalPath, edit }: RenderRequest): Promise<RenderResult> {
    const profile = edit.parts.cameraProfile.name;
    let options: EngineRequestOptions = {};
    let profileFallback: ProfileFallback | null = null;
    let lensFallback: LensFallback | undefined;
    /** What to render in place of a lens correction immich-render refuses, found out when it first does. */
    let lensSteps: LensRefusalStep[] | undefined;
    let original: OriginalInfo | undefined;
    if (profile) {
      original = await this.withRetry(() => this.original(originalPath));
      if (!original.cameraProfiles.includes(profile)) {
        options = { cameraProfile: null };
        profileFallback = {
          profile,
          code: 'profile-unavailable',
          reason: `immich-render lists no ${profile} for this original`,
        };
      }
    }
    for (;;) {
      try {
        const image = await this.renderNow(originalPath, edit, options);
        return { image, profileFallback, ...(lensFallback ? { lensFallback } : {}) };
      } catch (error) {
        if (!(error instanceof RenderError)) {
          throw error;
        }
        if (error.code === 'profile-unavailable' && profile && options.cameraProfile === undefined) {
          options = { ...options, cameraProfile: null };
          profileFallback = { profile, code: error.code, reason: error.detail };
          continue;
        }
        if (error.code === 'lens-unavailable') {
          // The steps end at no correction, which needs nothing of immich-render, so a render never fails for its lens.
          lensSteps ??= lensRefusalSteps(edit.parts.lens, await this.lensOf(originalPath, original));
          const step = lensSteps.shift();
          if (step) {
            options = { ...options, lens: step.lens };
            lensFallback = { ...step.fallback, code: error.code, reason: error.detail };
            continue;
          }
        }
        throw error;
      }
    }
  }

  /** What immich-render says of the original's lens; null when it cannot say. */
  private async lensOf(originalPath: string, known: OriginalInfo | undefined): Promise<OriginalLens | null> {
    try {
      return (known ?? (await this.withRetry(() => this.original(originalPath)))).lens;
    } catch (error) {
      if (error instanceof RenderError) {
        return null;
      }
      throw error;
    }
  }

  private renderNow(originalPath: string, edit: Edit, options: EngineRequestOptions): Promise<Buffer> {
    const request = toEngineRequest(edit, options);
    const body = JSON.stringify({ original: toRenderPath(originalPath), request });
    return this.withRetry(() => this.post(body));
  }

  /** Asks again while the container is starting, restarting or busy, within the retry budget. */
  private async withRetry<T>(attempt: () => Promise<T>): Promise<T> {
    const deadline = Date.now() + this.retry.attempts * this.retry.waitMs;
    for (let tries = 1; ; tries++) {
      try {
        return await attempt();
      } catch (error) {
        if (!(error instanceof RenderError) || !error.retryable || tries >= this.retry.attempts) {
          throw error;
        }
        const wait = error.retryAfterMs ?? this.retry.waitMs;
        if (Date.now() + wait > deadline) {
          throw error;
        }
        await sleep(wait);
      }
    }
  }

  /** One request: the PNG, or a RenderError. A reset or refused connection is `unreachable`. */
  private async post(body: string): Promise<Buffer> {
    const response = await this.send('/render', {
      method: 'POST',
      body,
      timeoutMs: RENDER_TIMEOUT_MS,
    });
    if (response.ok && response.headers.get('content-type') === 'image/png') {
      return this.bytes(response);
    }
    throw await this.errorOf(response);
  }

  private async bytes(response: Response): Promise<Buffer> {
    try {
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw new RenderError('unreachable', `the answer from ${renderUrl()} broke off`, response.status, {
        cause: error,
      });
    }
  }

  private async send(
    path: string,
    { method = 'GET', body, timeoutMs }: { method?: string; body?: string; timeoutMs: number },
  ): Promise<Response> {
    try {
      return await fetch(`${renderUrl()}${path}`, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new RenderError('unreachable', `no answer from ${renderUrl()}`, undefined, { cause: error });
    }
  }

  private async json(response: Response, read: (body: unknown) => unknown) {
    if (response.ok && response.headers.get('content-type')?.startsWith('application/json')) {
      try {
        return read(await response.json());
      } catch (error) {
        throw new RenderError('unexpected-response', `${response.status}: not JSON`, response.status, {
          cause: error,
        });
      }
    }
    throw await this.errorOf(response);
  }

  /** The contract's JSON error body as a RenderError; anything else is `unexpected-response`. */
  private async errorOf(response: Response): Promise<RenderError> {
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      return new RenderError('unreachable', `the answer from ${renderUrl()} broke off`, response.status, {
        cause: error,
      });
    }
    let parsed: { error?: unknown; message?: unknown } = {};
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      // Not the contract's JSON error body.
    }
    if (!response.ok && isRenderErrorCode(parsed.error)) {
      return new RenderError(parsed.error, String(parsed.message ?? response.statusText), response.status, {
        retryAfterMs: retryAfterMs(response.headers.get('retry-after')),
      });
    }
    return new RenderError(
      'unexpected-response',
      `${response.status} ${response.headers.get('content-type') ?? ''}: ${text.slice(0, 200)}`,
      response.status,
    );
  }
}
