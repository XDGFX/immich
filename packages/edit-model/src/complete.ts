// An edit stored as JSON (the server's cache) keeps the shape of the build that stored it. A later
// build adds parts and fields; reading a sidecar gives each its default, and this does the same for
// an edit that did not come through the sidecar codec.

import { defaultPart, PART_NAMES, type Edit, type Parts } from './edit.js';

/** The edit with every part and field this build knows: what it lacks is at its default. */
export const completeEdit = (edit: Edit): Edit => ({
  ...edit,
  parts: {
    ...(Object.fromEntries(
      PART_NAMES.map((name) => [name, { ...defaultPart(name), ...(edit.parts as Partial<Parts>)[name] }]),
    ) as Parts),
    masks: (edit.parts as Partial<Parts>).masks ?? [],
  },
});
