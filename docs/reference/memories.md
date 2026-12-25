# Memory cards

How this fork makes memories. The first rules for each card are in issue #117; where this page differs, it is right.

## Flow

The nightly `MemoryGenerate` job (`server/src/services/memory.service.ts`) runs for each user:

1. Load every timeline photo as a `MemoryPhoto`, one for each stack or shot (`memories/library.ts`).
   Photos of hidden people are left out, and others from around them are marked (see "Hidden people").
2. Work out which places were familiar, and when (`memories/familiar-places.ts`).
3. For each day from three days ago to three days ahead, ask every kind in `memories/kinds/index.ts` for
   cards that would start on that day. A kind with `daysAhead` is not asked earlier than that.
   Days that have gone are caught up on by dated cards only: a random pick made for one would never be seen.
4. `selectMemories` drops cards that repeat too soon, have too little to show, fail their kind's bar, or use photos
   already on show. If fewer than five are then on show, it adds random picks (see "Random picks").
5. Save the rest as `collection` memories, with title, lane position and cover in `data`.

Before step 3, unsaved cards already made are held to the rules about hidden people, as a face may have been recognised since.
Before step 4, a card already made for days the user has since named takes the new title (`memories/rename-memories.ts`).

Birthdays are still Immich's own memories, made by the same job.

**The least a card may show.** Every card needs four photos (`MIN_PHOTOS`), and a kind can ask for more (`minPhotos`): 15 for a
year recap or a theme, 10 for a season recap, "You two" or the best of a month, 8 for a trip, a spotlight or a look back, 6 for
an annual or activity card. One card can set its own: an
"On this day" with a favourite photo needs only that one. This counts what the card would
really show: a burst, or photos that look the same, once, and at most one video for every four photos. It is checked twice.
`countShowable` goes by times alone and is cheap enough for the whole library. Only cards due that day that pass it have
their photos compared by embedding, and are then counted again. Other numbers in a kind's rules, such as the 15 of a trip,
the 30 of "A day in …" and the 100 of a person, are signs that something mattered, and count the photos taken.

**The cover** is the best photo on the card (`memories/cover.ts`): a favourite, then a high rating, then a named person with a
large face. A black or blown-out photo is used only when there is nothing else, even if it is a favourite. A dark one, or one
with a shutter slower than a tenth of a second, loses some of its worth. Contrast and colour decide between photos with nothing else to choose by. Brightness,
contrast and colour come from the stored thumbhash.

**Hidden people** (`memories/hidden-people.ts`). A photo with a hidden person's face is never on a card. That includes a face
of nobody named that is within 0.65 of the middle of their faces, if they are in ten photos or more; a face the user has
matched to a named person is never taken for theirs. But a face cut off or turned away isn't found at all, so there are
rules for the photos around theirs too:

- **Covers.** A photo of people isn't a cover if it is from the same day as one of a hidden person, or within 14 days when that
  person was seen on five days or more. A photo shows people if any face was found in it, or if it is closer to eight texts such as
  "a person seen from behind" than to 21 others (`memories/people-finder.ts`). A card with no other cover isn't made.
- **Cards about people**, the user included, leave those photos out altogether.
- **Outings.** There is no card for a trip, event, day out, look back, activity or "On this day" when half of its photos were taken
  within 12 hours of one with a hidden person. A trip or album event also goes when the same hidden person is seen on three or more days of
  it, and the time from the first of those days to the last is at least half its length: they came along, though few photos show it.
  Someone who joined for a small part of a long trip doesn't count. Nor is there a card for a single day of such a trip or event. With a smaller share
  the card stays, without the photos of people from those hours. Someone hidden in fewer than ten photos is taken for a
  stranger in the background, and doesn't count.

Only photos with a camera make in their EXIF, and videos, tell when someone was there. Messages, screenshots and saved pictures often
carry the date of an import instead, so nothing near them is marked, but they are still left out themselves. Videos keep their date, but
phones seldom write a make into them.

Best of the month, themes, recaps and annual cards leave out only the photos of hidden people, and choose a safe cover. If the texts
can't be encoded, every photo from those days is taken to show people. A model other than `MEMORY_MODEL` goes by faces alone. Photos in the
bin, the archive and the locked folder count as sightings, until they are deleted for good.

**Paperwork is left out** (`memories/paperwork.ts`): receipts, labels, screenshots, documents and the like are dropped before
the photos for a card are chosen, so they can't be the cover either. A still is paperwork when it is closer to one of four
paper texts, such as "a page of printed text", than to all of fifteen picture texts by a margin of 0.015. Favourites, videos and photos with
no embedding yet always stay. The margin was set on half of 2,016 photos labelled by eye and checked on the other half:

| Held-back photos | Left out |
|---|---|
| Clear paperwork | 106 of 120 (88%) |
| Borderline, such as a sign or a whiteboard | 53 of 137 (39%) |
| Good photos | 2 of 678 (0.3%) |

Most of that paperwork was found by searching for paperwork, so expect to catch less in practice: in a random 1,500 photos, 16
were clear paperwork and 12 of those were caught. The good photos lost were close-ups with print on them.
The 19 texts are encoded once per run, one after another, and only once a card is due. If that fails or takes over a minute, the job
logs a warning and makes the cards with nothing left out. A model other than `MEMORY_MODEL` leaves nothing out either.

**Which photos a card shows** (`memories/photo-picker.ts`, `memories/appeal.ts`). Photos are shared out between the card's moments, days or
years, favourites first, and the best of each goes in. Best means a favourite, a rating, a named person, and appeal: how good the photo looks.

- **Appeal** comes from the embedding smart search already holds, so no image is read and no score is stored. It is the photo's
  similarity to 34 texts, each with a weight: "an adventure outdoors", "a person smiling" and "a dog" count for it, "a printed document",
  "a blurry photo" and "dull undergrowth" against. Most photos score from 0 to 2. A very dark or blown-out one loses up to 0.5. The weights
  were fitted together, so one of them says little on its own: judge a change by where photos end up, not by the number.
- **Taste** (`memories/taste.ts`) bends appeal towards what each user has hearted or edited, compared with other photos of the same day.
  Photos that may show a hidden person teach it nothing. It is learned again on each run that has a card due, for each user, and nothing is stored. Edited means a photo app wrote one of the
  shot's files (`memories/edit-apps.ts`, the same list as the app's `made_by.dart`). It needs 50 liked photos from days that also hold at least three
  others taken over a minute from them; with fewer, appeal is used as it is. It changes only the order within people, within pets and within
  everything else, because people and pets are seldom edited and would otherwise lose out to scenery. It counts half as much as appeal: at full
  strength it began to favour dim, empty pictures.
- **There need not be 20.** A photo needs 0.7 to be the first of its moment, day or year, and 1 to be there beside another. With too few left,
  there is no card. Favourites and photos with no embedding are never left out for this. Nor are those of a theme or
  an activity, which were already matched to its subject: "In the workshop" would lose nearly all of its photos. A video is judged like a
  photo, by the one frame its embedding was made from.
- **What the card is about.** Christmas and New Year's Eve pass texts for what the day looks like (`about`), and photos closer to those than
  to six neutral ones gain up to about half a point. Others lose as much. An activity passes its theme's prompt, since its card also holds
  the day's looser photos and would otherwise take the prettiest as its cover, such as dinner on a day of DIY. Place names were tried for
  trips and made no difference.

The texts and weights were fitted on one library, with rules for where clear photos of each subject should land. Two checks, on the same library:

| Chance that the better of two photos scores higher | Appeal before | Appeal now | With taste |
|---|---|---|---|
| Liked and not liked, same day | 60.5% | 58.6% | 65.8% |
| Marked good and poor by eye | 99.7% | 96.4% | 96.9% |

The first row leaves out whole months in turn, and scores each with weights and taste learned from the rest. The marked photos of the second row
were used in the fitting. Appeal alone does slightly worse than before on both: it gave that up to rank trees higher and
documents, labels and receipts lower. An earlier blind comparison of whole cards (43 better, 2 worse, 6 level) was made before this change
and has not been repeated.

**Cost.** The 34 texts are encoded once per run, and 12 more for an annual card or 7 for an activity, one after another and only once a card is due. A card compares
up to 1,000 photos by embedding, about 9 KB each; from a longer list it takes every favourite and an even spread of the rest. Learning a user's taste reads up to
about 7,000 more embeddings and takes around a second; if it fails, the job logs a warning and uses appeal alone. If encoding
fails or takes over a minute, the job logs a warning and chooses without appeal. Another model than `MEMORY_MODEL` does the same.

**Photos that look the same** are compared by cosine distance between embeddings: under 0.12 within an hour, or under 0.05 at any
time, only one is shown. Both were measured again on real pairs with `ViT-B-16-SigLIP2__webli` and kept. Within an hour, over 355
pairs, 0.12 catches 85% of the pairs that show the same view and drops 4% of the clearly different ones; 0.14 catches 92% but drops 9%. Further apart, 9 of 42 pairs under 0.05 were clearly different; 0.04 did little better (5 of 28).

**Photos already on show.** A card is dropped when another on show at the same time has at least half of its photos. The
share is of its own photos, so a one-photo birthday never cancels a trip. If the later card ranks better and could show
at least half of the earlier one's photos, it takes over instead and the earlier one is deleted: a trip replaces the "On
this day" made before the rest of it was uploaded. A card the user saved and a birthday are never replaced. A random
pick never takes over and never keeps a dated card away: one that is already on show ends the day before the dated card starts.

**Photos without a location.** One rule serves trips, "Back here" and "A day in …" (`memories/unlocated.ts`): a camera photo
without a location belongs to a stay when the nearest photos that have one, before and after it, both do. "On this day" uses
the same stays, however few their photos, for a day with no location at all.

## Which apps get them

An app that doesn't know the `collection` type fails the whole sync batch, new photos included. So `/sync/stream` leaves
these memories and their photos out unless the request has `collectionMemories: true`. This fork's app always sends it,
and a stock server ignores it. Rows that were left out are behind the app's acks, so on its first sync after the update
the app drops its memory acks once (`v20261224_ResetMemoriesV2`) and gets every memory again.

Reads through the API aren't filtered. The home-screen widgets of older apps read `/memories` and need `data.year`, so
every card has one.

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

## On this day

A past year gets a card for one of these:

- **A favourite**, anywhere. One favourite photo is enough for a card, even alone. A favourite video still needs four photos.
- **A named person** other than the user, with at least four photos to show.
- **A day away**, with at least four photos to show. At least half of the day's located photos are away.

A busy day near home is not enough, so a user with nobody named and no favourites gets cards only for days away. A day with
no location counts as near home, unless it falls within a stay away of two days or more (see "Photos without a location").

## Trips

A trip is two or more days away, with at least 15 photos and videos taken and at least 8 that the card would show. Weekends at a
place the user returns to are trips too. Over two weeks, it is split by place.

## Back here

This card shows the last visit to a place when the user comes back to it. It depends on where they are now,
so it is a `todayOnly` kind: it is made only for the current day.

- **When it runs.** A photo with a location, taken in the last three days, queues `MemoryBackHere` for its
  owner once its thumbnail is made. The job waits five minutes and there is one at a time for each user, so a
  large import queues one job and old photos queue none. The nightly job makes the same card if that one is
  missed.
- **What counts as a return.** Recent photos, by capture date, away from everywhere familiar at the time.
  A former home counts. The user must have arrived within the last week, with no photos within 100 km in the year
  before that. This is what keeps a new home quiet for the months before it becomes familiar. Moving
  somewhere last visited over a year ago, or back to a former home, does make a card in the first week, as
  nothing yet tells it from a visit.
- **Which visit.** The latest one within 25 km that has four distinct moments or a favourite.
- **Former homes.** Photos somewhere familiar, no more than 28 days apart and running for longer than that,
  are living there. The card then shows only the last 28 days, "Before you left", unless a later visit is
  worth showing. If those days have too little to show, there is no card. After leaving a home for no regular
  place at all, the old home still counts as home, so there is no card until a new one is familiar.
- **Once per visit.** The history also keeps the card's place. Another card within 100 km of it counts as a
  repeat for 300 days, even if later uploads change the dates or the visit chosen.

The card starts the day before, so that it shows at once in zones behind UTC.

## Who the user is

The user's own face says nothing about a day, so the server works out which person they are, on every run and with no
setting (`memories/account-holder.ts`). It is the one visible person whose name fits the account's name: the same first name,
or one that starts with the other and has at least three letters ("Ali" and "Alice"). If both have a surname, those must
agree too. When nobody fits, or several people do, the user is unknown and every person is treated alike. The number of
photos decides nothing, as a partner or child can have the most.

When the user is known:

- "On this day" ignores their face: it doesn't pass a day, appear in a title or raise the rank.
- A recap doesn't treat them as someone seldom seen.
- Within any card, the picker still slightly prefers photos with a named person, the user included. This chooses
  photos and the cover, and doesn't affect the card's bar, title or rank.
- No event, annual, trip or "Back here" card looks at people. A saved picture of the user can still be one of its photos.

## Repeats

Memories are deleted after 30 days, so what has been shown is kept in `system_metadata` under
`memories-history`: for each user, the card's key and the day it last started. Running the job again adds
only cards that are new. A card the user deleted stays away until its repeat gap has passed. The history also holds each
card's photos, so that a random pick can show others.

A card also counts as a repeat of an earlier one of its kind when they share more than half of the days of the shorter. A
trip is keyed by its first day, which changes when an earlier day is uploaded later.

## Events

Names come only from the user's own albums. Nothing is looked up or sent anywhere.

- **Named:** an album names its days when at least 80% of its photos were taken on up to five days in a row, and they look
  like an occasion: camera stills in at least five different minutes and four different quarter-hours. Six scans of a
  passport don't. A shorter visit, still with five different minutes, counts when another album of the same name, year aside,
  is an occasion. Without one, nothing tells it from a batch of scans. Photos before 05:00 belong to the evening before.
  The card starts on the anniversary of the first day and shows only the album's photos from those days.
- **Not used:** albums owned by someone else, even when shared with the user; default or empty names; dates; and names made
  only of places and words such as "trip", "weekend" or "summer". Those are trips, and keep the trip card.
- **Titles** drop a year or date if the photos were taken in that year, so "Class of 2005 reunion" keeps its year.
- **Several years** make one card, on the anniversary of the latest. Names match without case, accents, punctuation, a leading
  "The", years and edition numbers ("91st", "#12", "vol. 3", "XIV").
- **An event speaks for a day** when at least half of that day's photos fall between the first and last of the album's. There is
  then no "On this day" or "A day in …" card for that day, and no trip card if the event has more than half the trip's days.
- **Named later:** if a card about those days was already made in the last 300 days, it is retitled and no second card is made.
- **Two albums** of the same days: same name, one event; otherwise the one with more photos wins.

**Annual** cards need stills from three earlier years. Each starts a little early and shows for three days:

| Card | Starts | Photos |
|---|---|---|
| Christmas | 24 December | 24 and 25 December |
| New Year's Eve | 30 December | 31 December from 17:00, to 05:00 |

Times are where the photo was taken. An album called just "Christmas" or "NYE" makes its own card only until the annual
one has enough years.

**A day in …** needs 30 photos within 2 km on one day, in a place with photos on at most three days ever. Trip days are
taken out first.

## Phone notification

The Android app announces at most one card a day, at 8:00 (`mobile/lib/domain/services/memory_notification.service.dart`).

- Cards reach the phone up to three days early, so each sync leaves Android an alarm for every coming morning that has a
  card. Showing it needs neither the network nor the background worker. `plan()` runs after the app syncs and in every
  run of the background worker, and brings the alarms in line with the memories then on the phone.
- A card is new from the first morning that finds it made and on show, until the next notification. The best new card by
  lane rank wins, and the others don't get another turn. "On this day" cards never count, nor do cards already opened on
  this phone.
- Random picks never ring. The server makes them with `seenAt` set, which the app takes as already opened, and nothing else
  uses it.
- The worker runs about hourly. Between 8:00 and noon it also shows today's card if its alarm has not, for a card that
  came late, such as a recap. From noon the card waits for the next morning.
- Which morning is for which card, and which cards were opened, are rows of the app's settings table.
- The alarm is inexact, as an exact one needs a permission of its own. Android aims to fire it within an hour, and gives
  no limit in Doze or battery saver. "Force stop" cancels it until the app is next opened.

## Recaps

- **Year:** starts on 27 December and shows until 5 January, as one card. It covers 1 January to 26 December.
- **Season:** shows for the last three days of February, May, August and November, and covers the three months up to
  the day before it starts.

Recaps are made on the day they first show (`daysAhead: 0`), so that they include the days just before. That day is
counted by the server's own calendar (`TZ`), like the nightly job's start time. With the job at midnight, the card is
there from the first minute in the server's zone and in zones behind it. Zones ahead get it late by the difference: 10
hours at UTC+10 with a UTC server, 18 with one at UTC-8. In zones behind, the last covered day has only the photos taken so far.
A run in the three days after still makes a missed card, with the same days covered.

Once made, a card doesn't change, and later uploads don't make another. A recap ignores photos shared with cards already
on show; any other card is dropped for that.

A recap takes at most one photo a day, five from a trip, and two a week for a year or three for a season. It is skipped
with too few left.

The season is named for the hemisphere of the most weeks that have a located photo. With none, or a tie, the last photo
taken at home decides. With no located photo at all, the title is only the months.

## Random picks

These are the fillers: cards worth seeing at any time. On a day with fewer than five cards on show (`LANE_SIZE`),
`selectMemories` starts random picks until there are five or nothing is left to show. With five dated cards it starts none.
There is no setting.

| Card | Shows |
|---|---|
| Trip to Porto, an event, a day in … | A trip, event or day out away from its anniversary (`looking-back.ts`) |
| The best of June 2019 | A month of an earlier year: favourites, high ratings, days away and named people (`best-of-month.ts`) |
| Themes and activities | See "Themes" |
| People | See "People" |

Ordinary days near home are in none of them. The best of a month takes at most two photos a day and eight from a trip.

**Which one is next.** In this order: the family of kinds with the fewest cards on show, then a card that has rested, then the year with the
fewest cards on show, then the one last shown longest ago, then a shuffle by user and day that is the same on every run. Two cards about one
person are never on show together, and two with one title, such as "Trip to New South Wales", only when nothing else is left. If a card turns out to have too little to show, the next one is tried.

Trips, events, days out and looking back at them are one family, as they look much the same in the lane, and the four cards about people
are another. Any other kind is a family of its own (`FAMILIES` in `select-memories.ts`). Dated cards count towards their family, so trips
don't fill the lane while there is anything else. The price is that cards come back sooner: on one library, replayed over a past year,
days with three or more of a kind went from 125 to 22, and the median time to a card's return from 188 days to 115.

**A little change each day.** A random pick shows for up to seven days. It ends up to four days sooner if another card on show ends
on its last day, so cards that started together, as on the first run, don't all leave together.

**Coming back.** A card rests for six months after it was last on show. One that has enough other photos may be back after three months, if
its family has fewer cards on show than the rested ones' or no rested card is left. That is settled by the photos picked: a card whose
other photos are too poor or too alike to be shown rests the full six months. The picker takes photos that no card has shown lately first, then those that other cards have shown, and last those
this card showed last time. A card with more than half of its photos on others in the last three months, such as the trip they came from,
also waits until no other is left. A small card with nothing else to show comes back with the same photos, but only after the six months and when
no other card is waiting.

**Beside dated cards.** A random pick about certain days keeps 60 days from their anniversary, on both sides, and from any other card about them
(`APART_DAYS`). So a trip shown in March still gets its card in June. A dated card is the same with random picks or without.

**Missed nights and deleted cards.** What is on show is counted afresh for each day from today to three days ahead. So running the job
again adds nothing, the first run after missed nights fills the lane, and so does the first run ever. A card the user deletes
is replaced by another on the next run.

**Is there enough?** Five a day for a year is 1,825 card-days. For one library of 42,000 photos over many years:

| | Card-days a year |
|---|---|
| Needed | 1,825 |
| Dated cards | about 430 |
| Left for random picks | about 1,400 |

| Random picks to choose from | Cards | Card-days, each shown twice a year for about 6½ days |
|---|---|---|
| Trips, events and days out | about 110 | 1,430 |
| Themes | 24 | 310 |
| The best of a month | 22 | 290 |
| People | about 15 | 200 |
| Activities | at least 4 | 50 |
| **Total** | **about 175** | **about 2,280** |

That is 1.6 times what is needed. A year simulated on that library had at least five on show every day, and still did on all but two days
with a quarter of all cards dropped.

**Smaller libraries** show what they have. `full-lane.spec.ts` runs the job every night of a year for three invented ones:

| Library | Least | Median | Most |
|---|---|---|---|
| 10 years, 8 trips a year, 6 people, all themes | 5 | 5 | 6 |
| 6 years, 5 trips a year, 4 people, 12 themes | 1 | 5 | 6 |
| 1 year with one trip and 1 person | 0 | 0 | 2 |

The middle one drops below three on about one day in eight, once it has shown everything and the cards are resting.

## People

`memories/kinds/people.ts` has four random picks, for named, visible people. A shot counts once,
whatever files it has, and so do photos that Immich matched as duplicates. Videos don't count and aren't shown.

- **Spotlight on …** shows anyone but the user, from any time. It needs photos from eight different days.
- **… in 2022** shows a person in one earlier year, the user included. It needs photos from ten different days of it.
- **Through the years** needs 100 photos, from four different years. It shows two a year, or one with more than ten years.
  The user has one too, as "You through the years": it is about the person and not the day, so their own face is the point.
- **You two** shows the user with one other person, who has the 100 photos. It uses photos in which those two are the only
  named people, from at least ten days. There is none while the user is unknown.

All take at most one photo a day and prefer large faces, by the share of the picture they fill. Immich stores nothing
about how sharp a face is.

**When people change.** The key holds the person's id, so a new name doesn't bring a card back early. Merging two
people can change the id, so if the key of a random pick is no longer on
offer and half of the photos it showed are in another card of its kind, that card counts as a repeat. Clearing a name stops new
cards, and one already made runs its few days.

**Hiding someone** changes the user's unsaved cards at once, because the phone doesn't check for hidden people. They
are held to the rules in "Hidden people": photos are taken out, a cover is changed for a safe one, and a card with none, or about
an outing with them, is deleted. A card whose title names them (`data.personId`) takes its
date for a title, or is deleted if it is about them. Memories the user saved, birthdays included, are left alone, and so
is a title that comes from the user's own album. Showing the person again doesn't bring the photos back to these cards.

## Themes

**Searching** takes 60 texts to encode and 25 exact searches, about 64 ms each with 47,000 photos. So the matches are kept for a
week for each user in `system_metadata`, under `memories-themes`, and searched for again sooner only if the model or the list
changes (`memories/theme-matches.ts`). New photos can be up to a week late in a theme.

**Activities.** Five themes also make cards about one day or weekend: DIY, skiing, hiking, camping and snow. A weekend is titled "DIY
weekend", and a single day "A day of DIY". The day needs matches in two different quarter-hours. Its other photos join them if they are at
least as close to the prompt as to every confuser, and the card must show six. All 13 DIY, ski, hiking and camping days found in one
library, and five of the snow days, were looked at: one camping day was weak and the rest were right. Beaches and boats were tried and left out,
as too many of their days looked wrong.

`memories/themes.ts` holds the built-in list. A photo belongs to a theme when it is among the photos closest to
the theme's prompt, and is closer to it than to every "confuser" (something the theme gets mixed up with) by
the theme's margin. "Closest" means the nearest 200, or the nearest 1% in a library of under 20,000 photos.
Near-duplicates go next, and a theme with photos from fewer than 15 days has no card. Videos are left out, as
the margins were not checked on them.

**The list belongs to one CLIP model, `ViT-B-16-SigLIP2__webli`** (`MEMORY_MODEL` in `memories/clip-model.ts`). Another model scores
photos differently and needs the prompts, confusers, margins and the distances above chosen again. A server on any
other model makes no theme cards. It makes none either when smart search is off, photos have no embeddings yet, or
machine learning can't be reached. Other cards carry on as normal.

**How they were chosen.** About 3,500 matches in one library were labelled right, so-so or wrong by eye. Half of the days, picked by a
hash of the date, were used to choose the settings and the other half only to check them, counting each
quarter-hour once. On the half held back, 79% of 492 moments were right, 19% so-so and 2% wrong. The weakest are Skiing, Aircraft and
Misty mornings, with one or two wrong in 18, 8 and 6 moments: too few to say much. Night skies, Cats, Boats, Trains, Hikes and City lights had one wrong each.

- **Autumn leaves** was approved but is not in the list. 6 of its 13 held-back moments were wrong, and stricter margins left too few days.
- **Window seat** finds only good photos, but on 9 days so far in that library, so it makes no card until there are 15.

**The model's files matter too.** Machine learning can load different exports of one model (`MACHINE_LEARNING_MODEL_REVISION`: `main` or
`v2`), and the server can't tell which: neither the model name nor any response from machine learning says. With `ViT-B-32__openai` the other
files changed what some themes found. With `ViT-B-16-SigLIP2__webli` the two differ by under 0.00002 in distance, so either will do. After any change of
files, for this model or another, re-index smart search and look at the themes again: photos embedded with one set
of files are otherwise compared with texts from the other.
