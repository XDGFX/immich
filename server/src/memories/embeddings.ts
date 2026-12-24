export const cosineSimilarity = (a: number[], b: number[]) => {
  let dot = 0;
  let lengthA = 0;
  let lengthB = 0;
  for (const [index, value] of a.entries()) {
    dot += value * b[index];
    lengthA += value * value;
    lengthB += b[index] * b[index];
  }
  return dot / Math.sqrt(lengthA * lengthB);
};

export const closest = (embedding: number[], others: number[][]) =>
  Math.max(...others.map((other) => cosineSimilarity(embedding, other)));
