// Immich fork: a region of the full-size frame, as the 1:1 view and a zoomed preview draw it. While a
// grid stage (clarity, dehaze, halation) is on, the engine cannot pass a region alone; the region is
// then drawn from the frame rendered whole at `fallbackEdge`, scaled up, and says so (`scaled`),
// until the engine has built the grids from the whole frame (`ready`).
import type { Engine, EngineRegion, EngineRender } from '#lib/engine/engine.ts';
import type { EngineRequest } from '@immich/edit-model';

/** `ready`, on a scaled region: resolves once the engine has built what the region needs, to ask again. */
export type RegionRender = EngineRender & { scaled: boolean; ready?: Promise<unknown> };

/** The engine's refusal of a region its grid stages need the whole frame for. */
export const needsWholeFrame = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { wholeFrame?: unknown }).wholeFrame === true;

export const renderRegion = async (
  engine: Pick<Engine, 'render' | 'frameSize'>,
  session: unknown,
  image: unknown,
  request: EngineRequest,
  region: EngineRegion,
  fallbackEdge: number,
  /** The region is of the frame at this scale of full size. */
  scale = 1,
): Promise<RegionRender> => {
  let ready: Promise<unknown> | undefined;
  try {
    return { ...(await engine.render(session, image, request, { region, scale })), scaled: false };
  } catch (error) {
    if (!needsWholeFrame(error)) {
      throw error;
    }
    ready = (error as { ready?: Promise<unknown> | null }).ready ?? undefined;
  }
  const whole = await engine.render(session, image, request, { maxEdge: fallbackEdge });
  const frame = engine.frameSize(image, request);
  const sx = whole.width / (frame.width * scale);
  const sy = whole.height / (frame.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = region.width;
  canvas.height = region.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(
    whole.canvas,
    region.x * sx,
    region.y * sy,
    region.width * sx,
    region.height * sy,
    0,
    0,
    region.width,
    region.height,
  );
  const pixels = context.getImageData(0, 0, region.width, region.height).data;
  return { ...whole, canvas, pixels, width: region.width, height: region.height, scaled: true, ready };
};
