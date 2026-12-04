# Edit model fixtures

- `lightroom-classic-rewrite.xmp`: the sidecar from the #14 test after Lightroom Classic 16.0.1
  rewrote it (exposure changed in Develop). Lightroom merged the test's `ff:` fields into its own
  single `rdf:Description` and turned the `ff:Crop` struct's fields into attributes. Its `ff:`
  fields are the #14 test's own layout (`ff:SchemaVersion`, `ff:Film`, …), not ours, so it reads
  as unreadable. Scrubbed: every `xmp:`, `xmpMM:`, `tiff:`, `exif:`, `aux:`, `exifEX:`,
  `photoshop:`, `dc:`, `xmpDM:` and `crd:` property was removed (dates, serial numbers, camera and
  lens). Its `crs:` settings and its layout are as Lightroom wrote them.
- `lightroom-classic-rewrite-of-ours.xmp`: the same file with the #14 `ff:` fields replaced by two
  of our edits, written in the form Lightroom gave the #14 block: inside Adobe's one
  `rdf:Description`, each `ff:Edits` entry a nested `rdf:Description` with attributes, each part a
  self-closing element with attributes, fields in a different order from ours, and one boolean in
  lower case. Lightroom has not rewritten our own layout yet; this file applies the rules it
  applied to #14's.
