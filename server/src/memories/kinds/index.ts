import { onThisDay } from 'src/memories/kinds/on-this-day.js';
import { theme } from 'src/memories/kinds/theme.js';
import { trip } from 'src/memories/kinds/trip.js';
import type { MemoryKind } from 'src/memories/memory-kind.js';

/** Every kind of card. Adding one here is all it takes to show it. */
export const memoryKinds: MemoryKind[] = [onThisDay, theme, trip];
