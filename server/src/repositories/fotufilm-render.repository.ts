import { toEngineRequest, type Edit } from '@immich/edit-model';
import { Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';

export type RenderRequest = { originalPath: string; edit: Edit };

export class RenderError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`immich-render: ${code}: ${message}`);
    this.name = 'RenderError';
  }
}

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
const STARTING_RETRIES = 30;
const STARTING_WAIT_MS = 2000;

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

  private async renderNow({ originalPath, edit }: RenderRequest): Promise<Buffer> {
    const body = JSON.stringify({ original: toRenderPath(originalPath), request: toEngineRequest(edit) });
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${renderUrl()}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
      });
      if (response.ok) {
        return Buffer.from(await response.arrayBuffer());
      }
      const { error, message } = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
      if (response.status === 503 && attempt < STARTING_RETRIES) {
        await sleep(STARTING_WAIT_MS);
        continue;
      }
      throw new RenderError(error ?? String(response.status), message ?? response.statusText);
    }
  }
}
