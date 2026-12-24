import { annual } from 'src/memories/kinds/annual.js';
import { backHere } from 'src/memories/kinds/back-here.js';
import { dayIn } from 'src/memories/kinds/day-in.js';
import { event } from 'src/memories/kinds/event.js';
import { onThisDay } from 'src/memories/kinds/on-this-day.js';
import { throughTheYears, youTwo } from 'src/memories/kinds/people.js';
import { seasonRecap, yearRecap } from 'src/memories/kinds/recap.js';
import { theme } from 'src/memories/kinds/theme.js';
import { trip } from 'src/memories/kinds/trip.js';
import type { MemoryKind } from 'src/memories/memory-kind.js';

/** Every kind of card. Adding one here is all it takes to show it. */
export const memoryKinds: MemoryKind[] = [
  backHere,
  onThisDay,
  theme,
  throughTheYears,
  youTwo,
  trip,
  event,
  dayIn,
  annual,
  yearRecap,
  seasonRecap,
];
