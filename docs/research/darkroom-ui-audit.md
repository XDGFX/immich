# Darkroom UI audit

What looks broken or unfinished in the darkroom, as Cal would use it. Done on 8 December 2026 against
the production server (build with the Shift+L latency readout), in headed Firefox Nightly at 1728×1117,
device scale 2. Two photos: a Panasonic RW2 (landscape) and a phone JPEG (portrait). Nothing was saved.

Rank: 1 looks plainly broken, 2 is a clear problem, 3 is polish. Estimate: S under an hour, M a few
hours, L a day or more. Sorted by rank, then estimate.

## Rank 1

### 1. A portrait photo at fit overflows the stage and blocks the filmstrip (1, S)

- **What:** at fit, the portrait JPEG is drawn at the stage's full width, so it runs about 580 px below
  the stage, over the strip bar and the filmstrip. "1 selected", "Select", "Sync…" and "Hide
  filmstrip" are covered and cannot be clicked (the photo's canvas takes the pointer).
- **Reproduce:** open any portrait photo in the darkroom.
- **Photo:** JPEG (the landscape RW2 fits).
- **Cause:** `.photo { max-width: 100%; max-height: 100% }` in
  `web/src/lib/components/darkroom/DarkroomPreview.svelte`. In the `.single` grid the row height is not
  definite, so `max-height: 100%` does nothing and only the width is limited. Size the photo from the
  measured stage, or give the grid row a definite height.

### 2. The film's kind shows raw ICU message text (1, S)

- **What:** after choosing a film, the Film panel shows
  `{kind, select, colour-negative {Colour negative} slide {Slide} black-and-white {Black and white} other {Film}}`
  under the stock's name. The console logs a svelte-i18n syntax error for `darkroom_film_kind`.
- **Reproduce:** Film > Stock > any film.
- **Photo:** JPEG (applies to any photo).
- **Cause:** `i18n/en.json`, `darkroom_film_kind`. The parser rejects the hyphenated select keys
  (`colour-negative`, `black-and-white`). Map the kinds to underscore keys in
  `web/src/lib/components/darkroom/FilmCurrent.svelte` and the message.

### 3. The crop panel has no side padding and clips at the right (1, S)

- **What:** in crop mode the panel's content sits flush against the panel's left edge, unlike every
  other panel. On the right, the Straighten value ("+45.0°"), the swap-orientation button, the reset
  button and the "Keep photo in frame" switch are cut off by the edge.
- **Reproduce:** press R.
- **Photo:** RW2 (applies to both).
- **Cause:** `.crop-panel { padding: 10px 0 }` in
  `web/src/lib/components/darkroom/CropPanel.svelte`. Use `0 var(--pad)` as `PanelSection` does.

### 4. The edit goes black after a before/after toggle (1, M)

- **What:** after `\` (show before) and `\` again, the photo area stays black. The same happens after
  leaving Split (Shift+Y) or Side by side (Y). In side by side, the After half is black from the start.
  The engine still reports ready. The edit only comes back when a control is moved. Holding Space is
  fine.
- **Reproduce:** open the darkroom, press `\` twice. Or press Y.
- **Photo:** RW2 (code path is shared, so the JPEG will do the same).
- **Cause:** `web/src/lib/components/darkroom/DarkroomPreview.svelte`, snippet `view`. Each toggle
  remounts the "after" canvas, and `presentHere` hands the engine a new offscreen canvas without
  presenting the last frame on it. The canvas stays at its default 300×150 until the next develop.
  Re-present the last frame once `presentTo` resolves, or keep the canvas mounted and hide it.

### 5. Unsaved edits are thrown away without a word (1, M)

- **What:** the × button, Escape, the arrow keys, and clicking another photo in the filmstrip all
  leave the photo and drop every unsaved change: history, film and crop. Nothing asks first. Reopening
  shows "Opened" and default values. Escape makes this easy to hit:
  - choosing a film closes the film browser, so the next Escape closes the whole editor;
  - Escape with the filmstrip's Select menu open closes the editor, not the menu;
  - Escape after picking a lens make closed the editor.
- **Reproduce:** move Exposure, press Escape (or ArrowRight then ArrowLeft) and reopen.
- **Photo:** both.
- **Cause:** `close`, `step` and `select` in `web/src/lib/components/darkroom/Darkroom.svelte` call
  `onClose`/`open` without checking `darkroom.steps`. The Escape branch of `actionFor` does not know
  about the Select menu (`Filmstrip.svelte`). Confirm, or keep the unsaved edit per photo.

## Rank 2

### 6. Clicking the photo leaves the last slider focused, so the zoom keys stop working (2, S)

- **What:** after using a slider, clicking the photo zooms it but the slider keeps keyboard focus. Then
  `+` and `-` do nothing, because `actionFor` ignores them inside an input. ArrowLeft and ArrowRight
  quietly nudge the slider (Exposure +0.05) instead of moving to the next photo.
- **Reproduce:** drag Exposure, click the photo, press `+` or ArrowRight.
- **Photo:** both.
- **Cause:** the viewport's pointer handling in `DarkroomPreview.svelte` does not take focus. Blur
  the active input on pointerdown on the stage.

### 7. Film sliders are live with No film and do nothing (2, S)

- **What:** with "No film", Strength 100, Grain 100 and Halation 0 look active and move, but the
  preview does not change: the pixel difference is the same as the noise floor. With a film chosen they
  work (Strength 200 changed the JPEG strongly).
- **Reproduce:** Film panel on any photo with no film. Move Strength.
- **Photo:** both.
- **Cause:** the `disabled` expression for `CuratedSlider` in `Darkroom.svelte` only looks at
  `part.enabled`. Also disable it when `parts.film.stock` is null.

### 8. The 1:1 loupe opens by itself and stays on top in other views (2, S)

- **What:** touching any Detail slider opens the floating loupe. That is intended
  (`darkroom.svelte.ts`, `set`), but it then stays open over the photo's lower right in Split and
  Side by side, where it covers the "After" label and part of the After half. It does not close on
  leaving Detail.
- **Reproduce:** move Sharpening Amount, then press Y.
- **Photo:** both.
- **Cause:** `DetailLoupe.svelte` is shown whenever `mode === 'develop'` in `Darkroom.svelte`. Hide
  it while comparing, or close it when opened implicitly.

### 9. Fast controls stay silent while they take 0.8 to 1.8 s (2, M)

- **What:** controls that run the scene pass settle in 0.8 to 1.6 s on both photos: Texture, Clarity,
  Dehaze, Sharpening Amount, Noise reduction Luminance and Colour, and Effects > Halation Amount. Film >
  Halation with a film took 1.8 s (develop 82 ms, scene 0, so most of the time is not in either). The
  slider moves at once and the photo shows nothing until the frame lands: no spinner and no dimming.
- **Reproduce:** Shift+L, move Clarity to +100.
- **Photo:** both.
- **Cause:** nothing in `DarkroomPreview.svelte` shows a pending frame. A thin busy mark after about
  250 ms would do. The 1.8 s Film halation gap is worth a look in the engine.

### 10. Opening takes 5 s to a first frame and 10 s to the GPU, with no sign of it (2, M)

- **What:** RW2: the editor is ready at 3.7 s, the first CPU frame comes at 5.1 s and WebGPU at 10 s
  ("GPU took over 9.5–10.4 s after opening"). The JPEG reaches the GPU at 5 to 8 s. Until the first
  frame the stage shows the camera preview, the histogram is an empty box, and the sliders move but
  apply nothing. An edit made at 4 s showed up at about 5 s. Nothing says "developing".
- **Reproduce:** open either photo and watch the first 10 s.
- **Photo:** both.
- **Cause:** `DarkroomPreview.svelte` has a `darkroom-engine-notice`, but it never appeared during
  these openings.

### 11. Grade's sliders are three to a row and about 40 px long (2, M)

- **What:** Shadows, Midtones and Highlights each pack Warmth, Tint and Level into one row. Each track
  is about 40 px for 200 steps, the tick scale is squashed, and the end swatches nearly touch the
  next slider. Fine control is not possible, and these sliders look unlike every other one.
- **Reproduce:** open the Grade panel.
- **Photo:** both.
- **Cause:** `.grade-band` in `Darkroom.svelte`. Stack them, or use small colour wheels.

### 12. Grain and halation each appear twice, with different scales (2, M)

- **What:** Film has Grain (0–200) and Halation (−6 to +6, shown "+6"). There is also a separate Grain
  panel (Amount 0–100, Size, Roughness) and Effects > Halation (Amount shown "100.0 %", Radius in µm,
  Halo colour 0.00–1.00). Nothing says how the pairs relate or which one wins.
- **Reproduce:** scroll through Film, Grain and Effects.
- **Photo:** both.
- **Cause:** `PANELS` in `web/src/lib/darkroom/controls.ts` and `develop-controls.ts`. At least
  label the Film pair as the stock's own grain and halation, or fold them together.

### 13. The camera profile menu has one entry (2, M)

- **What:** "Camera profile" offers only "Camera default" for both the RW2 and the JPEG. On the raw it
  is a dead control. On the JPEG a camera profile makes no sense, yet the row is shown.
- **Reproduce:** open the Camera profile select.
- **Photo:** both.
- **Cause:** `CameraProfilePicker.svelte` with an empty `original.cameraProfiles`. Either no profiles
  folder is mounted in production, or the RW2's camera has none. Hide the row for JPEGs, and say why
  when the list is empty.

### 14. White balance shows 6504 K on a JPEG, and the slider cannot hold that value (2, M)

- **What:** both photos open with Temperature "6504 K". On a JPEG an absolute Kelvin value is
  meaningless; Lightroom switches to a relative −100 to +100 scale for rendered files. On the raw it
  reads as D65 rather than as shot. The range has step 10, so 6504 cannot be set again: any nudge
  snaps it to 6500 or 6510.
- **Reproduce:** Light > White balance.
- **Photo:** both (JPEG worst).
- **Cause:** the `light.temperature` field in `@immich/edit-model` and its control in
  `develop-controls.ts`.

### 15. No sign of unsaved changes (2, M)

- **What:** after edits, the header still reads "Camera original". The versions menu lists only
  "Camera original", and Save looks the same as before. Only the small history count changes. This
  makes finding 5 worse.
- **Reproduce:** move any slider and look at the header and versions menu.
- **Photo:** both.
- **Cause:** `DarkroomVersions.svelte` and the Save button in `Darkroom.svelte`.

### 16. The raw opens visibly darker and cooler than the preview before it (2, L)

- **What:** for the first 5 s the RW2 shows the camera's embedded preview. Then the developed default
  replaces it, and it is noticeably darker, flatter and cooler. The photo jumps, and the default
  development looks worse than the camera's own rendering. (Camera profile is "Camera default" and no
  other profile is offered: see 13.)
- **Reproduce:** open the RW2 and watch the swap at about 5 s.
- **Photo:** RW2.
- **Cause:** the engine's default raw look. It is a look decision, not a UI fix.

## Rank 3

### 17. Missing or inconsistent units (3, S)

- **What:**
  - Exposure shows "+5.00" with no EV.
  - Most amounts are bare numbers, but Effects > Halation Amount shows "100.0 %" and Radius "1000 µm".
  - Halo colour runs 0.00–1.00 while everything else is an integer.
  - The mask Hue (−180 to +180) has no degree sign while the mask Colour shows "360°".
  - Brush Size is unitless.
  - The film's ISO is a bare red "400" beside the name, using the accent colour that the theme keeps
    for state.
  - The loupe caption "1:1 at 315, 202" gives the top-left of the region in frame pixels, not where the
    marker points, with no unit.
- **Photo:** both.
- **Cause:** formats in `web/src/lib/darkroom/controls.ts`, `develop-controls.ts`,
  `mask-controls.ts`; `FilmCurrent.svelte`; `DetailLoupe.svelte`.

### 18. The masks panel differs from Develop (3, S)

- **What:**
  - Mask Exposure is ±4 where Develop's is ±5.
  - "Temp" is abbreviated where Develop says "Temperature".
  - "Colour" is both a group heading and a slider name.
  - The brush's Size, Feather, Flow and Density use a compact slider style that no other control uses.
  - "Invert" is a plain white checkbox placed above the mask list, and it is unclear which mask it
    belongs to.
  - "Show overlay" switches itself off after drawing a gradient and back on when brushing.
  - Before the first mask, the panel shows only the tool buttons, with no hint to drag on the photo.
- **Reproduce:** press M, drag on the photo, then press K and paint.
- **Photo:** RW2.
- **Cause:** `MaskPanel.svelte`, `web/src/lib/darkroom/mask-controls.ts`.

### 19. Repeated control names (3, S)

- **What:** Light has Tone > Highlights/Shadows and Tone curve > Highlights/Shadows. Effects has two
  "Amount" sliders. Grade has three Warmth/Tint/Level sets. Each slider's `aria-label` is the bare
  name, so screen readers and tests get several "Highlights" and "Amount" sliders.
- **Cause:** `CuratedSlider.svelte` `aria-label`. Prefix the group name.

### 20. Scopes: cramped tabs, unexplained labels (3, S)

- **What:**
  - The Histogram/Waveform/Parade/Vectorscope control is unevenly spaced, and the Vectorscope pill
    runs into the right edge.
  - The red "<0.1%" and grey "0%" corner labels (clipping, presumably) are unexplained, overlap the
    trace, and also appear on the vectorscope where they mean nothing.
  - The waveform is saturated white with no scale lines.
  - The vectorscope has no graticule or skin-tone line.
  - The histogram is an empty box until the first frame.
- **Photo:** both.
- **Cause:** `Scopes.svelte`.

### 21. Film browser rough edges (3, S)

- **What:**
  - The All/Negative/Slide/B&W filter is unevenly spaced and does not fill its track.
  - Previews are grey boxes for several seconds after opening, with no spinner.
  - Stock names repeat the maker in the Stock select ("CineStill CineStill 400D", "Kodak Kodak
    Aerochrome 1443", "Harman Harman Phoenix 200").
  - The Film panel's six colour swatches have no labels.
- **Reproduce:** Film > No film (opens the browser). Film > Stock select.
- **Photo:** RW2 (browser), JPEG (Stock select).
- **Cause:** `FilmBrowser.svelte`; the select's label in `FilmCurrent.svelte`.

### 22. Lens panel rough edges (3, S)

- **What:**
  - Make lists the same makers more than once: Nikon / NIKON CORPORATION, Leica / LEICA CAMERA AG,
    three Ricohs, Zeiss / Carl Zeiss, Schneider / Schneider-Kreuznach.
  - The Model button keeps "No lens recorded in this photo" after a make is chosen.
  - The Lens switch is on while Profile is None, so it reads as active but corrects nothing.
- **Photo:** both.
- **Cause:** `LensPanel.svelte`, `web/src/lib/darkroom/lens.ts`.

### 23. Toolbar hints and naming (3, S)

- **What:**
  - Only Crop's tooltip names its key ("Crop (R)"). Masks (K/M), Split (Shift+Y), Side by side (Y) and
    before (`\`) do not.
  - The no-compare option is called "Edit", where Lightroom says "Loupe" and others say "After".
  - "Sync… ⇧⌘S" is disabled with one photo selected and no tooltip says why.
  - "Save preset…" stays visible above the open save form.
  - Zoom has no level shown anywhere: click, `+`/`-` and Ctrl+wheel change it blind. Ctrl+wheel went to
    5.2× in five notches.
- **Cause:** `Darkroom.svelte`, `DarkroomSync.svelte`, `DarkroomPresets.svelte`.

### 24. Latency readout glitches (3, S)

- **What:**
  - Every line is cut off with "…" before its `present` figure.
  - An edit before the engine has a frame logs "· ? · 0×0 · scene 0".
  - In Side by side the readout sits over the "Before" label.
  - The readout straddles the photo's bottom edge.
- **Reproduce:** Shift+L, change something.
- **Photo:** both.
- **Cause:** `LatencyReadout.svelte` (width), `formatLine` in `web/src/lib/darkroom/latency-readout.ts`.

### 25. The right panel overflows sideways by 1 px (3, S)

- **What:** the develop panel's `scrollWidth` is 340 against a `clientWidth` of 339, so it can scroll
  sideways a pixel.
- **Cause:** `--right-w: 340px` against the scrollbar in `Darkroom.svelte`.

### 26. Sliders that cannot do anything yet look live (3, M)

- **What:** these do nothing until another slider moves, and nothing shows it:
  - Tone curve splits, until a curve slider is off zero;
  - split toning Hue and Balance, until a saturation is set;
  - Sharpening Detail and Masking, until Amount is set;
  - noise reduction detail, contrast and smoothness, until their amount is set;
  - vignette Midpoint, Roundness, Feather and Highlights, until Amount is set;
  - Halation Radius and Halo colour, until Amount is set.

  This matches Lightroom, but Lightroom also gives no hint. Dimming them would help.
- **Photo:** both.
- **Cause:** `CuratedSlider.svelte`, `develop-controls.ts`.

## What works

- Every develop slider has an effect on both photos once its prerequisite is set.
- Undo (Ctrl+Z) reverses each slider.
- Crop works: aspects, straighten (to ±45° with "Keep photo in frame" holding the box inside), rotate,
  mirror and reset. Its steps land in History.
- Holding Space shows the unedited photo. Y and Shift+Y match Lightroom.
- Click to 1:1 and Ctrl+0 to fit work.
- The loupe marker drags and redraws in about 0.4 s.
- Linear gradient and brush masks draw and take effect. Tab and F6 hide the panels and filmstrip.
- No status icon or notice appeared on either photo, so DarkroomStatus's messages were not exercised.

## Latency seen

From the Shift+L readout. Preview frame 2270×1703 for the RW2 and 1703×2270 for the JPEG, all on
WebGPU unless noted. Each line is input→first paint, →settled, then develop, scene and present in ms.

RW2:

- Opening: CPU (wasm SIMD) first frame at 5.1 s; "GPU took over 9.5–10.4 s after opening".
- An edit before the first frame: `input→first 893 ms · ? · 0×0 · scene 0`.
- Exposure: `80 ms · develop 67 · scene 0 · present 7`
- Temperature, Tint, most tone and colour sliders: 45–240 ms, nearly all develop.
- Highlights: `409 ms · develop 390 · scene 0`
- Texture / Clarity / Dehaze: `942–999 ms · develop 69–107 · scene 843–924`
- Sharpening Amount: `1584 ms · develop 294 · scene 786`
- Noise reduction Luminance: `1111 ms · scene 869`; Colour: `1370 ms · scene 968`
- Effects > Halation Amount: `915 ms · develop 142 · scene 766`
- Lens Manual distortion: `479 ms · develop 97 · scene 0 · present 1` (about 380 ms in none of the
  three stages)
- Mask Exposure / Clarity / Dehaze / Sharpness: `411–455 ms · develop 64–102 · scene 322–359`
- Brush stroke: `51 ms · develop 46`

JPEG:

- Opening: GPU after 5.2 s and 7.8 s on two openings.
- Exposure `61 ms`; Highlights `374 ms · develop 368`; Shadows `435 ms · develop 426`.
- Texture / Clarity / Dehaze: `794–885 ms · scene 743–837`
- Sharpening Amount: `1416 ms · develop 304 · scene 741`
- Noise reduction Luminance: `1103 ms · scene 899`; Colour: `1228 ms · scene 975`
- Choosing a film: `384 ms · develop 1 · scene 0 · present 2`
- Film > Halation with a film: `1797 ms · develop 82 · scene 0 · present 0` (most of it unaccounted)

So the slow paths are the scene pass (0.75–1 s for any local-contrast, sharpening or noise control),
Highlights and Shadows on the develop pass (0.37–0.43 s), and a few changes whose time sits outside
develop, scene and present (Film halation, Lens manual distortion, a film change).
