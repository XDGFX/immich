# The sidecar holds the edit, and engine changes go behind process versions

An edit's source of truth is its sidecar next to the original, in our own `ff:` namespace. Immich's database only caches it, rebuilt whenever Immich re-reads the sidecar. Each edit records the process version it was made with. An engine change that alters the look is added as a new process version, and the old behaviour stays in code. An edit moves to a newer process version only when someone chooses to update it. Rendered copies are re-rendered only when that photo's edit is saved, or by a job someone starts.

## Considered options

- **Database as truth, sidecar as an export.** It's simpler to query, but edits would no longer survive outside Immich, and a change made to the sidecar elsewhere would be overwritten.
- **Whichever changed last wins.** Rejected because timestamps over the SMB share can't be trusted.
- **New engine, new look for every photo.** It's the cheapest to build, but an update would quietly change edits made years ago.
- **Ship several engine builds and pin each edit to its own.** It's exact, but each build is ~19 MB in the browser and needs its own first compile per film on the server, and the cost grows with every release.

## Consequences

- Every fix that alters the look, including the engine's 11 ranked fixes and anything copied in from Fotufilm upstream after the first release, carries a branch for the old behaviour. Golden render tests per process version catch drift that nobody intended.
- Until a process version first deploys, no edit has been made with it, so its goldens may be approved again as the engine changes, each approval saying which goldens moved and why. Once it has deployed, never: a change that moves one of its goldens is a new process version.
- Losing Immich's database loses no edits. Losing a sidecar loses that photo's edits.
- Crop, rotate and mirror move out of Immich's `asset_edit` into our own edit, so the stock phone app sees no edit of its own to change on photos edited in the fork.
