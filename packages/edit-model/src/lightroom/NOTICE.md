# Where `crs.ts` came from

`crs.ts` is copied once from immich-raw and is not followed as a second upstream (ADR 0001).

- Source: <https://github.com/LorinMuehlebach/immich-raw>, `packages/xmp/src/parse.ts`
- Commit: `425cee4352404d499431ac3e522e62c3fbca53bb` (3 Dec 2026)
- Licence: GNU Affero General Public License v3.0 only (AGPL-3.0-only), the same licence as
  Immich and this fork. Copyright its contributors.

Changes made on copying: rewritten onto this package's XML reader (`../xml.ts`, which resolves
namespaces itself), renamed `parseXmp` to `parseCrs`, and dropped immich-raw's own namespace and
`tiff:Orientation`, which this fork does not read. The mapping onto the edit (`import.ts`) is ours:
immich-raw's `map.ts` targets its own `Recipe` model.
