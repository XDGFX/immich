export type EncodeText = (text: string) => Promise<string>;

/** long enough for the server to load the model */
const TIMEOUT_MS = 60 * 1000;

/** One after another, so that machine learning is never given more than one at a time. */
export const encodeAll = async (encode: EncodeText, texts: string[]) => {
  const embeddings: number[][] = [];
  for (const text of texts) {
    embeddings.push(JSON.parse(await encode(text)) as number[]);
  }
  return embeddings;
};

/** Never rejects or hangs: when machine learning fails or takes too long, the answer is `fallback`. */
export const orElse = async <T>(work: Promise<T>, fallback: T, onFailure: (error: unknown) => void): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Machine learning took too long')), TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } catch (error) {
    onFailure(error);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
};
