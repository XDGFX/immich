import { toEngineRequest, type Edit } from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';

export type RenderRequest = { originalPath: string; edit: Edit };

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

/**
Immich fork: the render seam. The only code that talks to `immich-render`
(engine/request/README.md), which renders one image at a time, so renders are sent one after
another whatever the editor queue's concurrency. To be redone when upstream's sharp replacement
ships.
*/
@Injectable()
export class FotufilmRenderRepository {
  private tail: Promise<unknown> = Promise.resolve();

  /** A lossless 16-bit Display P3 PNG of the original with the edit applied, upright and full size. */
  render(request: RenderRequest): Promise<Buffer> {
    const result = this.tail.then(() => this.renderNow(request));
    this.tail = result.catch(() => {});
    return result;
  }

  /**
  How often, and how far apart, a starting or restarting container is asked again. The budget is
  their product, a minute: a busy container's Retry-After is waited out only within it.
  */
  retry = { attempts: 30, waitMs: 2000 };

  private async renderNow({ originalPath, edit }: RenderRequest): Promise<Buffer> {
    const body = JSON.stringify({ original: toRenderPath(originalPath), request: toEngineRequest(edit) });
    const deadline = Date.now() + this.retry.attempts * this.retry.waitMs;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.post(body);
      } catch (error) {
        if (!(error instanceof RenderError) || !error.retryable || attempt >= this.retry.attempts) {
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
    let response: Response;
    let image: ArrayBuffer | undefined;
    try {
      response = await fetch(`${renderUrl()}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
      });
      if (response.ok && response.headers.get('content-type') === 'image/png') {
        image = await response.arrayBuffer();
      }
    } catch (error) {
      throw new RenderError('unreachable', `no answer from ${renderUrl()}`, undefined, { cause: error });
    }
    if (image) {
      return Buffer.from(image);
    }
    const text = await response.text().catch(() => '');
    let parsed: { error?: unknown; message?: unknown } = {};
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      // Not the contract's JSON error body.
    }
    if (!response.ok && isRenderErrorCode(parsed.error)) {
      throw new RenderError(parsed.error, String(parsed.message ?? response.statusText), response.status, {
        retryAfterMs: retryAfterMs(response.headers.get('retry-after')),
      });
    }
    throw new RenderError(
      'unexpected-response',
      `${response.status} ${response.headers.get('content-type') ?? ''}: ${text.slice(0, 200)}`,
      response.status,
    );
  }
}
