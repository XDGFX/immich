# The mobile timeline

Terms for how the app's timeline finds and draws photos.

## Language

**Tile**:
One square of the timeline: a photo or video on the server, or one only on the phone. A stack is one tile.
_Avoid_: Cell, item, thumbnail (what a tile shows once loaded)

**Group**:
The smart search results from one stack, shown as one tile. A result in no stack is a group of its own.
_Avoid_: Cluster, burst (only grouped once it is stacked)

**Cover**:
The best-ranked photo of a group, which its tile shows.
_Avoid_: Primary, top photo (a stack's own choice)

**Cut-off**:
How far a photo can be from the typed text and still be a strong match. It only holds for one search model.
_Avoid_: Threshold, limit

**Strong match**:
A smart search result closer than the cut-off. Its tile goes under Best matches, and the others under Less relevant.
_Avoid_: Good match, hit

**Term**:
Something understood in the typed text of a search: a place, a person, a date, favourites, or photos or videos. Each has
a chip. Places and people rank results; the others filter them.
_Avoid_: Token, entity, tag (a label on a photo)

**Leftover**:
The typed words that are in no term. What a photo shows is compared with these.
_Avoid_: Remainder, residual query

**Probable place**:
Where a camera photo with no location was likely taken, as the nearest located photos before and after it agree. Used
only to rank search results, and never saved or shown.
_Avoid_: Inferred location, guessed GPS

**Region**:
A named area no photo's location mentions, such as a mountain range or a national park, known by its boundary.
_Avoid_: State, area

**Timeline order**:
Every tile of the main timeline, newest first, held in memory as ids and thumbhashes. Other timelines have none.
_Avoid_: Index, asset list

**Blur**:
A tile's colours, worked out from its thumbhash without waiting for anything. What a tile shows until its thumbnail
loads.
_Avoid_: Placeholder, preview (a larger image from the server)

**Stored thumbnail**:
A server photo's thumbnail kept on the phone for good, because it is in the timeline and the photo is not on the phone.
_Avoid_: Cached thumbnail (in the HTTP cache, which previews push it out of)
