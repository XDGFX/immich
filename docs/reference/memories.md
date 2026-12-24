# Memory cards

How this fork makes memories. The rules for each card are in issue #117.

## Flow

The nightly `MemoryGenerate` job (`server/src/services/memory.service.ts`) runs for each user:

1. Load every timeline photo as a `MemoryPhoto`, one for each stack or shot (`memories/library.ts`).
2. Work out which places were familiar, and when (`memories/familiar-places.ts`).
3. For each day from three days ago to three days ahead, ask every kind in `memories/kinds/index.ts` for
   cards that would start on that day. A kind with `daysAhead` is not asked earlier than that.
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

## Recaps

- **Year:** starts on 27 December and shows until 5 January, as one card. It covers 1 January to 26 December.
- **Season:** shows for the last three days of February, May, August and November, and covers the three months up to
  the day before it starts.

Recaps are made on the day they first show (`daysAhead: 0`), so that they include the days just before. That day is
counted by the server's own calendar (`TZ`), like the nightly job's start time. With the job at midnight, the card is
there from the first minute in the server's zone and in zones behind it. Zones ahead get it late by the difference: 10
hours in Brisbane with a UTC server, 18 with one in Los Angeles. In zones behind, the last covered day has only the photos taken so far.
A run in the three days after still makes a missed card, with the same days covered.

Once made, a card doesn't change, and later uploads don't make another. A recap ignores photos shared with cards already
on show; any other card is dropped for that.

A recap takes at most one photo a day, five from a trip, and two a week for a year or three for a season. It is skipped
with fewer than 15 photos left for a year, or 10 for a season.

The season is named for the hemisphere of the most weeks that have a located photo. With none, or a tie, the last photo
taken at home decides. With no located photo at all, the title is only the months.
