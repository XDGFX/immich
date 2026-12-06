# Edit model fixtures

- `lightroom-classic-rewrite.xmp`: the sidecar from the #14 test after Lightroom Classic 16.0.1
  rewrote it (exposure changed in Develop). Lightroom merged the test's `ff:` fields into its own
  single `rdf:Description` and turned the `ff:Crop` struct's fields into attributes. Its `ff:`
  fields are the #14 test's own layout (`ff:SchemaVersion`, `ff:Film`, …), not ours, so it reads
  as unreadable. Scrubbed: every `xmp:`, `xmpMM:`, `tiff:`, `exif:`, `aux:`, `exifEX:`,
  `photoshop:`, `dc:`, `xmpDM:` and `crd:` property was removed (dates, serial numbers, camera and
  lens). Its `crs:` settings and its layout are as Lightroom wrote them.
- `ff-masks-rewritten.xmp`: one of our edits with masks, hand-written in the form Lightroom gave the
  #14 block: fields as attributes in another order, a boolean in lower case, an escaped name, and an
  empty `ff:Adj` and `ff:Comps` as empty elements. Every value is invented.
- `lightroom-classic-rewrite-of-ours.xmp`: the same file with the #14 `ff:` fields replaced by two
  of our edits, written in the form Lightroom gave the #14 block: inside Adobe's one
  `rdf:Description`, each `ff:Edits` entry a nested `rdf:Description` with attributes, each part a
  self-closing element with attributes, fields in a different order from ours, and one boolean in
  lower case. Lightroom has not rewritten our own layout yet; this file applies the rules it
  applied to #14's.

## `lightroom/`

`crs:` blocks for the importer's and the server's tests. Their layout is Lightroom's (settings as
attributes of one `rdf:Description`, the Look as a nested struct, curves and corrections as
`rdf:Seq` lists, masks as dabs inside corrections); every value, file name, digest and mask is
invented, and each file holds only the settings its tests assert on. Profile and look names are
real, because the import keys on them.

| File                          | What it holds                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `vsco-kodak-gold-masks.xmp`   | A VSCO profile name, Process 2012 sliders, an HSL and a calibration setting, a moved curve, one brush and one radial correction |
| `mask-groups.xmp`             | Lightroom 11's mask groups: a range under a gradient, an AI subject, a brush, a turned radial and an intersected gradient       |
| `vsco-tri-x.xmp`              | The VSCO Tri-X profile name with ConvertToGrayscale, a black-and-white mix setting and Auto Upright                             |
| `adobe-color-look.xmp`        | Adobe Standard under the Adobe Color look; tone sliders, texture, clarity and dehaze moved                                      |
| `custom-white-balance.xmp`    | A custom white balance under the Adobe Color look                                                                               |
| `acr-4-4.xmp`                 | The old ACR 4.4 profile name                                                                                                    |
| `adobe-adaptive.xmp`          | The "Adobe Adaptive (beta)" look                                                                                                |
| `renamed-copy-2.xmp`          | A `X-2.xmp` whose `crs:RawFileName` names a `X-2.NEF` that does not exist                                                       |
| `raw-file-name-mismatch.xmp`  | An `X.xmp` whose `crs:RawFileName` is `X.CR2`, beside `X-2.CR2`                                                                 |
| `no-settings.xmp`             | A sidecar with no `crs:HasSettings`: not a Lightroom edit                                                                       |
| `curves-hsl-calibration.xmp`  | Point curves (falling, straight and unreadable), the parametric curve and its splits, HSL, a mix, split toning and calibration  |
| `detail-vignette-grade.xmp`   | Sharpening, noise reduction, texture, clarity and dehaze, the post-crop vignette, split toning and Color Grading beyond it      |
| `lens-profile-other-lens.xmp` | A lens profile set by hand and switched on, its three scales, manual distortion and vignetting, lateral CA and purple defringe  |
| `lens-profile-off.xmp`        | A lens profile set by hand and switched off, with a distortion scale recorded                                                   |
| `straightened-crop.xmp`       | A crop straightened by a few degrees, with Lightroom's crop bookkeeping                                                         |
