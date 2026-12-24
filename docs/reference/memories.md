# Memory cards

How this fork makes memories. The rules for each card are in issue #117.

## Flow

The nightly `MemoryGenerate` job (`server/src/services/memory.service.ts`) runs for each user:

1. Load every timeline photo as a `MemoryPhoto`, one for each stack or shot (`memories/library.ts`).
2. Work out which places were familiar, and when (`memories/familiar-places.ts`).
3. For each day from three days ago to three days ahead, ask every kind in `memories/kinds/index.ts` for
   cards that would start on that day.
4. `selectMemories` drops cards that repeat too soon, fail their kind's bar, or use photos already on show.
5. Save the rest as `collection` memories, with title, lane position and cover in `data`.

Birthdays are still Immich's own memories, made by the same job.

## Days

A memory's `showAt` and `hideAt` are wall-clock times held as UTC. A client compares them with its own
calendar day, so a card shows on the same date in every time zone. Capture days come from
`asset.localDateTime`, the time where the photo was taken. The job runs three days ahead so that zones
ahead of UTC always have their day ready.

## Away

A place is familiar in a month if the year around it has photos there in at least six weeks and four
different months. There can be several at once. A photo is away when it is more than 100 km from all of
them. A holiday of up to two months never becomes familiar, even if it is repeated every year. Doubt
counts as familiar: gaps of up to a year are filled in, and with no familiar place nothing is away. All of
this comes from each user's own photos, and there is nothing to configure.

## Repeats

Memories are deleted after 30 days, so what has been shown is kept in `system_metadata` under
`memories-history`: for each user, the card's key and the day it last started. Running the job again adds
only cards that are new. A card the user deleted stays away until its repeat gap has passed.
