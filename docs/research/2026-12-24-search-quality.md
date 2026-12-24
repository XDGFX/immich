# Search quality: model, relevance cut-off, OCR and the gap to Google Photos

> Can smart search have a relevance cut-off, should the CLIP model change first, and what else
> separates search from Google Photos? (#116)

Measured 2026-12-24 on a local sample of 2,070 photos and the live server (stock v4.0.0, read-only
calls). Figures marked **estimate** were scaled or inferred, not measured on the server.

> **Update, 2026-12-25:** the live server now runs SigLIP2 on `v2` (#129), and the cut-off moved from 0.917
> to **0.907** after a check on the full library. Two sections are new:
> [What the switch cost on the server](#what-the-switch-cost-on-the-server) and
> [Checked on the full library](#checked-on-the-full-library). Elsewhere, "current model" and "the live
> server" mean the server before the switch.

## The short answer

1. **Switch model first: yes, to `ViT-B-16-SigLIP2__webli`**, with
   `MACHINE_LEARNING_MODEL_REVISION=v2`. It ranks clearly better than the current model and fits the
   2 GB limit. The docs list it at 3,038 MiB; it peaked at 1,224 MiB for search and indexing
   together, not counting cache the kernel can drop.
2. **A cut-off works as a divider, not as a filter.** With SigLIP2, use a fixed distance of about 0.907.
   On the full library, 54% of what is above it is right and another 28% borderline. No method is good
   enough to hide results.
3. **Show "Best matches", then "Less relevant".** When nothing is above the line, say "No strong
   matches" and still show the rest. That will be rare: searches for something absent nearly always put
   some photos above the line. This needs only the app, even on stock v4.0.0.
4. **OCR fits beside SigLIP2** in the 2 GB container, using `PP-OCRv6_small` with job concurrency 1.
   The server as a whole is tight on memory, so don't run it during a full re-index.
5. **Bursts are the other big problem.** In a typical search, about half of the top 100 photos were
   taken within a minute of a better-ranked one.

## Recommendations, by value against effort

| # | Change | Value | Effort | Needs |
|---|---|---|---|---|
| 1 | Switch to SigLIP2 on the `v2` model files, then re-index | High; everything below is better with it | Small, plus a re-index | Server setting and one environment variable |
| 2 | "Best matches" divider at about 0.907 | High | Small to medium | App only, after 1 |
| 3 | Collapse bursts and stacks in results | High | Medium | App only |
| 4 | Turn on OCR | Medium: 18% of random photos hold readable text | Small, plus a first run | Server setting, after 1 |
| 5 | One search box over smart, OCR, filename and description | High | Medium to large | App only: it can send the requests side by side and merge them |
| 6 | Return `distance` in the search response | Low while the app can place the divider itself | Small | Fork server, no migration |
| 7 | Understand people, places and dates in the query | Medium | Large | App only is possible, using existing filters and suggestions |

MobileCLIP2-S2 is not worth a fork. It uses about half SigLIP2's memory for search and indexing, and
encodes photos faster, but ranks lower, separates weak matches worse, and would mean maintaining our
own server and machine learning images.

## How it was measured

**Sample.** Timeline images only; locked photos were never requested.

- 1,000 drawn at random by the server.
- 540 picked from the live results of 45 queries, spread over ranks 1 to 300.
- 530 taken within 45 minutes of one of those 540, to add matches the current model may rank badly.

The 540 favour the current model, because it chose them. Results are therefore also given for the
random photos alone.

**Queries.** 45 everyday English queries. By clear matches in the sample:

| Group | Queries |
|---|---|
| Many (20 or more) | 23 |
| Few (1 to 19) | 11 |
| Borderline matches only | 2 |
| None | 9 |

Ranking and cut-offs are scored on the 32 queries with at least three clear matches. The nine
queries with none test what a search for something absent shows.

**Labels.** Agents looked at every photo on contact sheets, without knowing which model or draw it
came from. Where the labels and any model disagreed (735 photo and query pairs), a second blind pass
judged again at a larger size, mixed with 120 controls. It gave a different answer for 136 of the
735, nearly all between "no" and "borderline", and for 2 controls. Borderline photos count neither
way. Counting them all as right, or all as wrong, leaves SigLIP2 first and the current model last.

**Embeddings.** The sample went through the v4.0.0 machine learning container. Distances for the
current model match the live server's to within the 0.0003 the check could resolve. MobileCLIP2-S2
was exported to ONNX and run in the same container; its output matches Apple's weights in OpenCLIP.

Immich publishes each model's files in two revisions, `main` and `v2`, and one setting picks the
revision for every model. The live server uses `main`, and so did the quality measurements. SigLIP2's
`v2` files give the same distances to within 0.00002, checked on 150 photos and every query.

## 1. Which model

Mean average precision: 1.0 means every right photo ranks above every wrong one.

| Model | All (32 queries) | Random photos only (23) | Queries with 1 to 19 matches (11) | Better / worse than current |
|---|---|---|---|---|
| `ViT-B-32__openai` (current) | 0.839 | 0.762 | 0.759 | |
| `ViT-B-16-SigLIP__webli` | 0.914 | 0.873 | 0.891 | 20 / 3 |
| **`ViT-B-16-SigLIP2__webli`** | **0.944** | **0.917** | **0.931** | **24 / 1** |
| MobileCLIP2-S2 | 0.909 | 0.876 | 0.830 | 21 / 5 |

SigLIP2's lead over the current model is 0.106 (95% interval 0.069 to 0.147, resampling queries).
On random photos alone it is 0.155 (0.089 to 0.238). Wrapping queries as "a photo of …" made no
model meaningfully better and most worse, so the app should send them as typed.

**The index is not the limit.** Vector search is approximate. Leaving out the photos that search
itself had picked, it missed 4.9% of those that belonged in the top 100 and 4.5% in the top 1,000.
The rest of the bad results are the model's ranking.

### Memory under a 2 GB limit

Peak MiB in the v4.0.0 container, with no swap and the live server's job concurrency (2 smart
search, 1 face). Each cell is **memory the process holds / that plus mapped model files / total with
file cache**. The kernel can drop file cache, so a total of 2,048 means the cache filled the limit,
not that the model failed.

| | Current | SigLIP | SigLIP2 | MobileCLIP2-S2 |
|---|---|---|---|---|
| Search (text half) | 191 / 337 / 498 | 193 / 520 / 865 | 511 / 777 / 1,175 | 195 / 341 / 502 |
| Indexing (image half) | 223 / 558 / 886 | 271 / 623 / 972 | 271 / 623 / 973 | 302 / 438 / 449 |
| Both | 271 / 753 / 1,233 | 332 / 1,012 / 1,705 | 597 / 1,224 / 1,970 | 320 / 603 / 828 |
| Search + faces | 296 / 625 / 841 | 318 / 828 / 1,228 | 573 / 1,017 / 1,469 | 329 / 629 / 833 |
| Indexing + faces | 334 / 852 / 1,229 | 370 / 904 / 1,309 | 412 / 947 / 1,347 | 368 / 687 / 781 |
| Both + faces | 409 / 1,073 / 1,643 | 466 / 1,328 / 2,048 | 628 / 1,467 / 2,048 | 433 / 910 / 1,242 |
| Both + faces + OCR | 600 / 1,212 / 1,793 | 601 / 1,485 / 2,048 | 693 / 1,575 / 2,048 | 605 / 1,139 / 1,547 |
| **Fits 2 GB** | Yes | Yes | Yes, with the first-load limit below | Yes |

These use the `main` model files, as the live server does. The `v2` files came within 60 MiB for
memory held.

**The first load is the exception.** The container optimises each model the first time it loads it,
and stores the result. For SigLIP2's text half that takes far more memory than running it:

| SigLIP2 text half, first load | Peak held | At 2 GB |
|---|---|---|
| `main` files | 2,507 MiB | Killed without swap; passed with 556 MiB of swap |
| `v2` files | 1,022 MiB | Passes |
| `v2`, with the image half, faces and OCR all loading for the first time too | 2,029 MiB | Passes, with nothing to spare |

So use `v2`, and load the models one at a time. The optimised files are rebuilt when the ONNX Runtime
version changes, so an Immich upgrade can bring the first load back.

**`v2` is safe for the existing faces.** The server stays on `main` so that new faces keep matching the
people already found. On 70 photos, both revisions found the same 279
faces with identical embeddings (cosine 1.0000).

**The machine is tighter than the container.** Docker has 3.9 GB, and about 1.2 GB was free with the
machine learning models unloaded. Search alone fits that. Indexing, faces and OCR together would push
other containers into swap, which is a reason to do the big re-index on another machine.

### Speed and the cost of switching

| | Current | SigLIP | SigLIP2 | MobileCLIP2-S2 |
|---|---|---|---|---|
| Encode a query, M4 Pro | 25 ms | 35 ms | 40 ms | 26 ms |
| Encode a photo, two at a time, M4 Pro | 45 ms | 209 ms | 147 to 173 ms | 92 ms |
| Whole text search on the server | 128 ms (measured) | 170 to 200 ms (estimate) | 190 to 230 ms (estimate) | 130 to 155 ms (estimate) |
| Re-index 53,000 photos on the server (estimate) | 1.5 to 3 h | 6 to 14 h | 4 to 11 h | 3 to 6 h |
| Re-index on the M4 Pro (estimate, computing only) | 0.7 h | 3 h | 2 to 2.5 h | 1.5 h |

- Local timings were taken while other builds were running, so trust the ratios more than the
  figures.
- Searching by an existing photo skips the text model, so the extra time a text search takes is the
  encoding. On the server that is 100 to 123 ms, 4 to 5 times the M4 Pro's. Indexing estimates assume
  2 to 4.5 times.
- The first search after the model unloads takes 1 to 3 s longer.
- **Smart search is empty when the re-index starts.** SigLIP2's vectors are 768 numbers, not 512, so
  saving the setting clears every embedding. Results fill in as photos are processed.
- **Remote re-index.** The server sends previews, which average 335 KB: about 18 GB in all. On the
  same network the M4 Pro is the limit. Over a slower link the transfer is: at 3 previews a second it
  takes about 5 hours.
- Duplicate detection uses the same embeddings. At the current 0.01 limit, SigLIP2 finds 48 pairs in
  the sample and the current model 42, so the setting can stay.

### What the switch cost on the server

Re-indexed on the server itself on 2026-12-24, starting at 22:02.

| | Estimate | Measured |
|---|---|---|
| Re-index | 4 to 11 h for 53,000 | 2 h 55 min for 59,904 (5.7 a second) |
| Whole text search | 190 to 230 ms | 90 to 150 ms, five searches |
| Peak container memory, with file cache | 1,970 MiB for search and indexing, on `main` | 1,493 MiB, no kills |

- Every photo and video that has a preview is indexed. Twelve have no preview, so the model has nothing to read.
- On 40 photos, `v2` and `main` found the same faces (cosine 0.999997 or higher).
- The `v2` download broke when it was cut short: see the deploy notes in the hailey repo.

### Steps to switch (for the follow-up ticket)

1. Set `MACHINE_LEARNING_MODEL_REVISION=v2` on the server's machine learning container.
2. For a remote re-index, run the same v4.0.0 image, also on `v2`, on the other machine. Add its URL
   **above** the local one, so the local container is the fallback. It has no authentication, so keep
   it on a private network.
3. Pause the face and OCR jobs. Set the model to `ViT-B-16-SigLIP2__webli`, and run one search so the
   text half loads alone.
4. Run Smart Search for all photos.
5. Remove the remote URL, run one more search so the local container prepares its own copy, then
   resume the other jobs.

To go back, restore the old model name and revision, then the saved embeddings, or re-index again. The
steps are in the hailey repo's Immich notes. No migration is involved.

## 2. Can a cut-off work

**Distances depend on the model and the query.** With the current model, the best match for some
absent things is closer than the best match for things in hundreds of photos. Across queries, the
distance that takes in 90% of the good matches runs from 0.704 to 0.811, while the best result for
queries with no match runs from 0.701 to 0.744. For SigLIP2 the ranges still overlap, 0.866 to 0.957
against 0.869 to 0.929, but far fewer wrong photos fall inside.

Each method was tuned to lose 5% of good matches, always scored on a query left out of the tuning.
"Library spread" is an extra method: it scores a photo against that query's distances to random
photos.

- **Good lost:** clear matches that fall below the line, averaged over queries.
- **Weak removed:** photos that don't match and fall below the line.
- **Wrong shown:** photos per query, out of the 2,070, that don't match and stay above the line.

| Model | Method | Good lost, mean | Good lost, worst query | Weak removed | Wrong shown, query with matches | Wrong shown, no match |
|---|---|---|---|---|---|---|
| Current | Fixed distance | 5.5% | 50% | 94.5% | 110 | 120 |
| | Relative to best | 5.8% | 60% | 92.0% | 160 | 448 |
| | Largest gap | 66.7% | 100% | 100% | 1 | 3 |
| | Neutral prompts | 5.6% | 44% | 96.9% | 63 | 76 |
| | Library spread | 5.5% | 38% | 92.0% | 162 | 182 |
| SigLIP | Fixed distance | 5.5% | 93% | 85.0% | 299 | 205 |
| | Relative to best | 5.6% | 67% | 93.8% | 122 | 532 |
| | Largest gap | 55.4% | 100% | 100% | 0 | 3 |
| | Neutral prompts | 5.6% | 93% | 89.4% | 212 | 173 |
| | Library spread | 5.6% | 37% | 94.6% | 110 | 147 |
| **SigLIP2** | **Fixed distance** | **5.4%** | **46%** | **98.2%** | **36** | **23** |
| | Relative to best | 5.4% | 36% | 98.5% | 28 | 321 |
| | Largest gap | 58.3% | 100% | 100% | 0 | 3 |
| | Neutral prompts | 5.0% | 50% | 98.5% | 30 | 20 |
| | Library spread | 5.5% | 37% | 97.2% | 56 | 64 |
| MobileCLIP2-S2 | Fixed distance | 5.2% | 62% | 91.5% | 172 | 314 |
| | Relative to best | 5.4% | 43% | 93.9% | 123 | 1,364 |
| | Largest gap | 51.7% | 98% | 100% | 1 | 3 |
| | Neutral prompts | 5.6% | 75% | 91.3% | 177 | 361 |
| | Library spread | 5.5% | 56% | 97.0% | 60 | 58 |

- **Largest gap** fails everywhere: it cuts after the first few photos.
- **Relative to best** fails when nothing matches, because the best photo is then a bad one.
- **Neutral prompts** (distance minus the average distance to prompts such as "a photo") are no
  better than a fixed distance on SigLIP2, and need server work. A fixed distance wins on simplicity.

### What that means on the full library

A sample has fewer near misses than the 46,843 timeline images do. These are **estimates**, scaled from
the 1,000 random photos, with a fixed distance. "Tuned to lose" is the average over the whole sample.
The random photos alone lose more, because the photos picked by search include easier matches.

| Model | Tuned to lose | Good lost, random photos | Wrong shown, median / mean / worst | Same, no-match queries | Share of shown that is right, mean / worst |
|---|---|---|---|---|---|
| Current | 10% | 23% | 304 / 549 / 2,248 | 468 / 489 / 984 | 58% / 10% |
| SigLIP | 10% | 17% | 375 / 872 / 4,731 | 234 / 338 / 1,031 | 46% / 0% |
| SigLIP2 | 5% (0.927) | 10% | 515 / 722 / 2,904 | 234 / 359 / 1,077 | 53% / 10% |
| **SigLIP2** | **10% (0.917)** | **16%** | **94 / 253 / 1,124** | **94 / 109 / 562** | **71% / 21%** |
| SigLIP2 | 20% (0.907) | 27% | under 47 / 61 / 328 | under 47 / 42 / 328 | 88% / 50% |
| MobileCLIP2-S2 | 10% | 15% | 328 / 1,394 / 7,214 | 1,499 / 1,645 / 4,497 | 52% / 0% |

The scaling holds for the current model: over 23 queries, the live server's own counts inside the
threshold correlated with the estimates at 0.99 and came to 13% more in total. **For the other three
models these figures are only estimates.** SigLIP2's were checked after the switch, below.

### Checked on the full library

Measured 2026-12-25 on the live server after the re-index, over all 40,889 timeline images, with exact
distances rather than the approximate index. The original labels had been deleted, so this used 32
new queries: 26 for things in the library and 6 for things that aren't. For each, up to 10 photos were drawn at
random from each band below, shuffled, and judged by an agent that couldn't see the distances.

| Distance | Right | Borderline | Wrong |
|---|---|---|---|
| Up to 0.907 | 54% | 28% | 18% |
| 0.907 to 0.917 | 18% | 22% | 60% |
| 0.917 to 0.927 | 7% | 19% | 74% |

| Everything above a line at | 0.907 | 0.917 | Estimate for 0.917 |
|---|---|---|---|
| Right, mean over 26 queries (95% interval) | 54% (45 to 63%) | 40% (31 to 49%) | 71% |
| Right or borderline | 82% (74 to 89%) | 64% (55 to 72%) | |
| Wrong shown per query, median / mean / worst | 25 / 67 / 593 | 183 / 229 / 1,454 | 94 / 253 / 1,124 |
| Shown when nothing matches, mean | 42 | 107 | 109 |

- **Use 0.907.** More of what it showed was right for 22 of the 26 queries, and less for 1. Of the right photos
  within 0.927, about 18% fall below a line at 0.907, against 7% at 0.917. They would still be listed under "Less relevant".
- **The scaling held for the number of photos shown when nothing matches, but not for the share that is right.** The
  estimate left borderline photos out, and the queries differ, so the two shares aren't like for like. It was
  also scaled to 46,843 images, which included about 5,950 in the trash that search never returns.
- **"No strong matches" will hardly ever appear.** All six absent things had photos closer than 0.907,
  the best at 0.860 to 0.889. Things that are in the library had their best match at 0.833 to 0.890.
- Right photos further away than 0.927 weren't sampled, so the true share missed is higher. With 10 photos a band,
  figures for a single query are rough. Each photo was judged once.

## 3. What the user should see

- Everything closer than about 0.907 goes under **Best matches**, in the current order. The rest goes
  under **Less relevant**.
- When nothing is close enough, say **No strong matches** and show the rest below. On the full library
  this will be rare.
- Don't hide the rest. The worst queries lose much more than the average, even at 0.917: text and signs 64%, flowers
  50%. Those photos would be just below the line instead of gone.

**The app can do this alone.** The server accepts a cursor made by the app. Asking for one result
with the cursor `{"distance": 0.907}` returns the first photo past the line, which is where the
divider goes. On the live server, tried at two depths for 23 queries, that photo was within 2 places
of the right position in 28 of 46 tries. In 17 of the rest it was at most 14 places out, and once it was 23 out, because each request
searches the approximate index afresh. That is close enough for a divider. The app would move from
the older flat request in `search_api.repository.dart` to one with `filter` and `cursor`, and it relies on an undocumented cursor format, so pin it
with a test against each server version.

Paging by cursor uses strictly greater than, so photos at exactly the same distance as a page's last
item can be skipped. That mostly affects identical copies.

**Bursts.** For 20 of the queries on the live server, a median of 51 of the top 100 photos (29 to 75)
were taken within a minute of a better-ranked one. The server also lists every photo in a stack, not
just its cover. Grouping results by capture time, or by stack, would roughly halve the scrolling.

## 4. Should the API return the distance

Not yet. The divider doesn't need it. Once the live server runs the fork (#126), adding `distance` to
the response is a small change without a migration. It would make the divider exact and save a
request.

Themed memories (#120) run on the server, which already has the distance. A theme should show few
wrong photos and can afford to miss some, so start from 0.907 on SigLIP2 and judge each theme by eye.
Thresholds found with the current model won't carry over, so switch model before choosing themes.

## 5. OCR

Use `PP-OCRv6_small` from the `v2` files, maximum resolution 736, the default scores (0.5 detection, 0.8
recognition), and concurrency 1. The current setting, `PP-OCRv5_mobile`, is the fallback.

| | v5 mobile | **v6 small** | v5 server |
|---|---|---|---|
| Finds, of the words both large models agree on | 83% | **93%** | |
| Peak held alone, text-heavy photos | 330 MiB | **388 MiB** | 876 MiB (ordinary photos) |
| Peak held with SigLIP2 and faces, text-heavy photos | 707 MiB | **652 MiB** | 1,286 MiB (ordinary photos), re-reading model files constantly |
| Per text-heavy photo, M4 Pro | 0.62 s | **0.78 s** | 6.4 s |
| Whole library on the server (estimate) | 2 to 10 h | **3 to 13 h** | 3 to 7 days or more |

- Words were scored on 36 text-heavy photos, against the 1,284 words that v5 server and v6 medium both
  read. That is agreement between models, not a check against the true text.
- v6 tiny found 81% and was three times as fast as v5 mobile. v6 medium took 4 s a photo, too slow here.
- Mobile OCR with faces and each of the other CLIP models peaked at about 600 MiB held. The v5 server
  model fits comfortably beside none of them.
- Ordinary photos take v5 mobile 0.07 to 0.15 s. The v6 small library estimate adds a quarter to that.
- Raising v5 mobile's resolution to 1,440, the short side of most previews, took memory held from 330 to
  634 MiB and 1.7 times as long. Whether it reads small text better wasn't tested.
- 18% of random photos held at least one word, and 4% held five or more.

**To turn it on:** switch to the `v2` files and finish the re-index first, so the two don't compete.
Then set the model above, set OCR concurrency to 1, enable it, and run OCR for missing photos
overnight. The app already has an OCR search mode.

## 6. Gaps from Google Photos

Checked against Google's own pages on 2026-12-24.

| | Google Photos | Immich and the app | Gap |
|---|---|---|---|
| One box | Combined queries, such as a person and a place, in one box ([help][s-web]) | Choose context, filename, description or OCR; people, places and dates are separate filters | Large |
| Assistant | Ask Photos handles longer questions, and the app picks between it and classic search ([Jul 2026][jul26]) | None | Large, and out of proportion for one library |
| Weak matches | "The most relevant results" at the top, then the rest by date ([help][s-web]) | One list by similarity, never ending | Closed by the divider |
| Text, filename, caption, camera | Same box ([help][s-app]) | Separate modes; OCR is off | Medium |
| Exact text | Quotation marks ([Jun 2025][quotes]) | Filename and description modes only | Small |
| Suggestions | Suggestions while typing ([help][s-app]) | Suggestions in filters, not in the box | Medium |
| Near-duplicates | Stacked in the main view ([help][stacks]); no source on search results | Every shot of a burst or stack is listed | Large in practice |
| Corrections | Remove a photo from a person ([help][faces]) | The same for people | None |
| Similar photos | "Find more photos like this", through Ask Photos ([help][ask]) | Search by an existing photo, at about 29 ms | None |
| Languages | Ask Photos lists 18 ([Nov 2025][nov25]) | SigLIP2 is multilingual; the current model is English only | Closed by the switch |

No primary source was found for a similarity cut-off, a "nothing matched" message, or stacks being
collapsed in Google's search results, so none of these can be called "what Google does".

## What is still unproven

- Whether 0.907 suits other kinds of query: it was checked on 26 short English ones.
- Queries in other languages, longer descriptions, and videos. All 45 queries were short English.
- The labels came from agents. Cal went through the 136 disagreements, but a fault in the page lost his
  answers, so they are not used here. He recalls most as borderline, with a handful of yes and no, which
  fits the second labelling pass. They could not have changed the result: with all 136 set to yes, to
  borderline or to no, SigLIP2 stays first and leads the current model by at least 0.099, and the share
  of shown photos that is right stays between 68% and 73%.

[s-web]: https://support.google.com/photos/answer/15235862?hl=en&co=GENIE.Platform%3DDesktop
[s-app]: https://support.google.com/photos/answer/15235862?hl=en&co=GENIE.Platform%3DAndroid
[ask]: https://support.google.com/photos/answer/15318661?hl=en&co=GENIE.Platform%3DAndroid
[jul26]: https://support.google.com/photos/thread/453170578
[nov25]: https://support.google.com/photos/thread/386810212
[quotes]: https://support.google.com/photos/thread/348529069
[stacks]: https://support.google.com/photos/answer/14169846?hl=en&co=GENIE.Platform%3DAndroid
[faces]: https://support.google.com/photos/answer/6128838?hl=en&co=GENIE.Platform%3DAndroid
