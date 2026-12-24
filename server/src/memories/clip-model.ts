import { cleanModelName } from 'src/utils/misc.js';

/** The one search model that the memory cards' prompts, margins and distances were measured on. */
export const MEMORY_MODEL = 'ViT-B-16-SigLIP2__webli';

export const isMemoryModel = (modelName: string) => cleanModelName(modelName) === MEMORY_MODEL;
