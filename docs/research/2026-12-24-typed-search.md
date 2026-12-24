# Typed searches: what the rules understand, how far a location guess holds, and region data

> How well do written rules read a typed search, does an on-device model beat them, how long can the
> gap round a photo be for its location to be guessed, and which region boundaries can the app
> carry? (#134)

Measured 2026-12-24. Location figures are counts from the live library, read-only; no place, person
or photo from it is named here. Every search in the test set is made up.

## The short answer

1. **Rules read most searches.** They got 22 of 40 unseen searches exactly right at the first try,
   and the place, people, date and type right in 29. After fixes they get 33.
2. **The on-device model has not been tried yet.** The trial app is built, but the phone was not
   connected. The app ships with rules alone until there are numbers.
3. **A location guess holds when the photos either side are up to 7 days apart.** Beyond that there
   are too few cases to check.
4. **Region boundaries fit in 455 KB**, from three sources that are free to redistribute.

## Rules on the test set

`mobile/test/fixtures/typed_searches.json` holds the searches, with what should be understood from
each. A search counts as exact when the places, people, dates, favourites, media type and leftover
words are all right.

| Set | Searches | Exact, first score | Exact, after fixes |
|---|---|---|---|
| Written with the rules | 117 | 112 | 113 |
| `unseen`: written after them | 40 | 22 | 33 |

The `unseen` set stopped being unseen once the rules were fixed from it, so only its first score says
how the rules do on something new. Six month ranges were added to the first set later and all pass.

What the unseen set turned up, now fixed: a season describing something ("winter coat"), a person's
possessive that is also a country, "last weekend", "the day before yesterday", and "not in".

What the rules still miss:

- Names used as plain words: "rose garden" with a Rose in the library.
- Parts of a period: "early 2023", "first week of June 2023".
- Named days: "christmas day 2023". The year is still understood.
- A stray word left for the picture search: "sunrise over Sydney harbour" leaves "sunrise over
  harbour". This barely matters, as the place is right and the picture search copes.

## How far apart the neighbours can be

A camera photo with no location is taken to be in a place when the nearest located photos before and
after it both are. To test this, located photos were hidden one at a time, one an hour at most, and
the country of their neighbours compared with their own.

| Time between the neighbours | Country right, when the neighbours agree |
|---|---|
| Up to 6 hours | 99.9% |
| 12 hours | 100% |
| 1 day | 99.9% |
| 2 days | 99.9% |
| 3 days | 99.8% |
| 3 to 7 days | 100% (474 of 474) |
| 7 to 14 days | 100% (100 of 100) |
| Over 14 days | only 23 cases |

States were right 99.0% to 100% of the time, and towns 84% to 91%.

**The limit is 7 days.** Accuracy never drops, but the evidence thins out past it. The test is also
kinder than real life: a hidden photo sits among located ones, while real gaps often come from a
camera with no location at all. Of the 17,082 camera photos with no location, about 13,700 have
neighbours no more than 7 days apart. Another 3,400 have wider gaps and are treated as unknown, which
costs them a place in the order and nothing else.

The guess is worst for towns. A wrong one puts a photo too high in the list; it is never saved or
shown.

## Region boundaries

| Source | Covers | Licence |
|---|---|---|
| Natural Earth 1:10m regions, v5.1.2 | Mountain ranges, deserts, islands and other physical regions | Public domain |
| CAPAD 2024, Australian Government | Australian national parks | CC BY 4.0 |
| National Parks (December 2022), ONS and OS | Parks in Great Britain | Open Government Licence v3.0 |

`mobile/scripts/build_search_regions.py` builds 1,849 regions into 455 KB compressed (1.4 MB open).
Outlines are simplified to within 1% of a region's width. The credits the last two need are on the
app's licences page.

A region only counts once a photo with coordinates lies inside it, so names nobody has been to stay
plain words. National parks elsewhere are not covered.

## Model trial

To be filled in when it has run. The plan: Gemini Nano on the Pixel 10, through ML Kit's Prompt API,
splits each of the 157 searches into phrases, and the same rules then read those phrases. It is scored
as above, with the time each search takes. It goes in only if it clearly beats the rules on the
`unseen` set.
