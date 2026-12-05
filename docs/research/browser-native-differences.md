# Where the browser engine differs from Fotufilm's native one

Research for ticket #31. The parity work made the Linux host render as the browser does, so that
an edit looks the same in the editor and in the saved copy. Three of the changes moved Linux away
from what Fotufilm does natively, toward the browser. This note measures each, says what bringing
the browser to native would take, and recommends whether to. Nothing here is decided: Cal chooses.

## How it was measured

Full-size renders on the Linux host. For each difference, the native behaviour was switched back in
a scratch build (not committed) and compared with the current one, rounded to 8 bits. The
originals were the fixture set before the scrubbed set of December 2026 (`engine/fixtures/`), so
the figures would differ a little on today's files but not in kind.

## 1. HDR highlight shaping is off

Natively, an HDR original's headroom is compressed into the film's latitude by a runtime profile
solved for that headroom (`sceneHeadroom`). The browser renders the sealed pack, which has no
headroom, so the Linux host now does the same and highlights above SDR white clip.

- Pixel 10 Ultra HDR JPEG, Portra 400, 3000×4000: mean 0.49 levels, p99 14, max 105; 4.4% of
  pixels differ by more than 2 levels. 0.47% of pixels clip at 254 or more now, against none
  natively.
- To bring the browser to native: ask the runtime profile builder for `sceneHeadroom` when the
  original is HDR (`render-session.js`, `needsRuntimeProfile` and the profile request), and revert
  the native change. No pack or kernel rebuild. About 3 hours with a parity run. Each HDR photo
  then waits for a profile solve when opened.
- **Recommendation: do it.** It is the only one of the three that is plainly worse: bright skies
  in every Ultra HDR photo clip.

## 2. White balance by RGB gains, not spectrally

Natively, Temperature and Tint set the light the scene was lit by, and the film's spectral model
develops under it. The browser multiplies RGB by gains that balance the named light away, as
Lightroom does. The Linux host is handed the browser's gains.

- Canon CR2, Portra 400, 4000 K, tint 10: mean 38 levels, p99 113. Channel means: current R 96,
  G 101, B 111; native R 136, G 90, B 48. They move **opposite ways**: with RGB gains a lower
  Temperature is cooler (Lightroom's sense); spectrally it is warmer.
- To bring the browser to native: a runtime profile per white-balance setting (the builder takes a
  scene illuminant), and revert the native gains. No pack rebuild. About 4 to 6 hours, and every
  Temperature or Tint drag waits for a profile solve.
- **Recommendation: keep RGB gains.** Lightroom's direction is what imported edits expect, and a
  profile solve on every drag would make the slider unusable. The contract states the direction
  (`engine/request/README.md`, `light.temperature`).

## 3. The film gauge does not follow the camera's sensor

Natively, a photo from a small sensor develops as a smaller film format (a phone as 16 mm), so
grain, halation and sharpness scale with the sensor. The browser renders every camera at the
film's own gauge, and so does the Linux host now.

- Pixel 10 DNG (16 mm natively): mean 1.64 levels, p99 18, max 245; 22.7% of pixels over 2 levels.
- Panasonic GH5 RW2: mean 2.53, p99 14, max 44; 50% over 2 levels.
- Tone is the same (mean luma equal); the difference is the size of grain, halation and softness.
- To bring the browser to native: read the sensor gauge from Exif (Fotufilm's `SensorFrame`) and
  ask a runtime profile for that format whenever it is not the film's own. No pack rebuild. About
  4 hours, plus a profile solve whenever a phone or small-sensor photo is opened.
- **Recommendation: Cal's choice of look.** Following the sensor gives phone photos about three
  times the grain of a full-frame camera's; the film's own gauge gives every camera the same grain.
