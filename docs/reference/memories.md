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

## Random picks

A kind in the `RandomPick` lane offers every card it could show, and `selectMemories` draws from them all.
At most two are on show on any day, however many kinds there are. They are counted from the history, where a
random pick also stores its last day on show (`randomUntil`), so running the job again adds none and a card the
user deletes is not replaced until its days are over. The draw is shuffled by user and day, the same on every
run. A card comes back 186 days after it started (`RANDOM_PICK_REPEAT_DAYS`), which is at least six months
after a three-day card went away. When every card is waiting, there is no random pick.

## Themes

`memories/themes.ts` holds the built-in list. A photo belongs to a theme when it is among the photos closest to
the theme's prompt, and is closer to it than to every "confuser" (something the theme gets mixed up with) by
the theme's margin. "Closest" means the nearest 200, or the nearest 1% in a library of under 20,000 photos.
Near-duplicates go next, and a theme with photos from fewer than 15 days has no card. Videos are left out, as
the margins were not checked on them.

**The list belongs to one CLIP model, `ViT-B-32__openai`.** The margins were tuned by eye on the same photos they
were tested on, so expect results to be somewhat worse on others. Another model scores photos differently and
needs the prompts, confusers and margins chosen again. Until `themes.ts` is redone and `THEME_MODEL` changed, a
server on any other model makes no theme cards. It makes none either when smart search is off, photos have no
embeddings yet, or machine learning can't be reached. Other cards carry on as normal.
