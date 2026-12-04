// Immich fork: film signatures rendered by the browser engine, once per stock.
import { getEngine } from '#lib/darkroom/engine-instance.ts';
import { SIGNATURE_SIZE, readSignature, signatureFile, type Signature } from '#lib/darkroom/film-signature.ts';
import { renderRequest } from '#lib/darkroom/preview-engine.ts';
import { newEdit, toEngineRequest } from '@immich/edit-model';

const signatures = new Map<string, Promise<Signature>>();
let source: Promise<{ image: unknown; session: unknown }> | undefined;
/** Signatures share one engine session, so they render one at a time. */
let queue: Promise<unknown> = Promise.resolve();

const open = async () => {
  const engine = await getEngine();
  return { image: await engine.openOriginal(await signatureFile()), session: engine.createSession() };
};

/** The stock's six patches and ramp as the engine renders them; rejects without an engine. */
export const filmSignature = (stock: string) => {
  let signature = signatures.get(stock);
  if (!signature) {
    signature = queue.then(async () => {
      const engine = await getEngine();
      source ??= open();
      const { image, session } = await source;
      const edit = newEdit({ id: 'signature', name: '' });
      edit.parts.film.stock = stock;
      const frame = await renderRequest(engine, session, image, toEngineRequest(edit), SIGNATURE_SIZE.width);
      return readSignature(frame);
    });
    queue = signature.catch(() => {});
    signature.catch(() => signatures.delete(stock));
    signatures.set(stock, signature);
  }
  return signature;
};
