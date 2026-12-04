# Canister photos (prototype, XDGFX/immich#17)

Drop one image per stock here, named as below. `FilmCanister.svelte` picks it up on reload; a stock
without one falls back to the tinted `canister.webp`. Any of `.webp`, `.png` or `.jpg`; Cal crops are
fine, they're fitted to the same frame.

| File | Stock in the prototype | Suggested real label |
| --- | --- | --- |
| `colour-negative-400` | Colour negative 400 | Kodak Portra 400 |
| `colour-negative-100` | Colour negative 100 | Kodak Ektar 100 |
| `consumer-colour-200` | Consumer colour 200 | Kodak Gold 200 |
| `slide-50` | Slide 50 | Fujichrome Velvia 50 |
| `tungsten-800` | Tungsten 800 | CineStill 800T |
| `b-w-400` | B&W 400 | Kodak Tri-X 400 |
| `b-w-3200` | B&W 3200 | Ilford Delta 3200 |

## Generating them

Give Nano Banana `_reference.png` as the reference image so every canister has the same tin, angle,
light and frame, and change only the label:

> Edit this photo. Keep the canister, its steel caps, the film leader, the camera angle, the lighting,
> the framing and the pure black background exactly as they are. Replace only the blank paper label
> with the original **{real label}** 35 mm cassette label, in its real layout, colours and type,
> wrapping around the cylinder. Make it a vintage, recovered roll: the label faded and slightly
> sun-bleached, fine scratches and scuffs, a worn edge, a small tear or crease, light grime. Keep the
> printing legible. Photorealistic, same resolution and aspect ratio.

Keep the background pure black and the canister in the same place; the editor shows them on black
with no frame, so any grey or offset shows.
