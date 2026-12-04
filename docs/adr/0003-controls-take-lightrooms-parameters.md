# New controls take Lightroom's parameters

Every control we add that the Fotufilm engine lacks takes the same parameters, ranges and bands as its Lightroom counterpart. That covers the point curve per channel and the parametric curve with its splits, HSL with Lightroom's 8 bands, calibration (red, green and blue primaries and shadow tint), sharpening (amount, radius, detail, masking), noise reduction, clarity, texture and dehaze, post-crop vignette, and brushes and gradients. Importing a Lightroom edit is then mostly a direct copy of `crs:` values. Where our response to a slider can only approximate Lightroom's, it is still the same slider; only the result is approximate. Grain is the exception: Fotufilm's grain is lifted out of the film stage so it also runs with no film, and Lightroom's amount and size map onto it.

## Considered options

- **Design each control afresh and map Lightroom's settings onto it.** A better design might exist for some controls. But every mapping would be a lossy translation to write and maintain, and imported edits would stop matching the sliders Cal already knows.
- **Import only what Fotufilm already has, and drop the rest.** It's the cheapest option, but most of Cal's 1,141 Lightroom edits rely on curves, HSL, calibration or sharpening, which would all be lost.

## Consequences

- The full import mapping can be written before any of these controls are built.
- We're tied to Lightroom's control designs where a better design might exist. That matters little in a private fork.
- One Grain panel serves both cases. With a film set, it also shows the film's own grain controls.
