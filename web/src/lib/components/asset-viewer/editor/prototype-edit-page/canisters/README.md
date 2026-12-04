# Canister photos (prototype, XDGFX/immich#17)

One photo per Fotufilm stock, named by its stock id (the profile's file name in Fotufilm's
`licenses/FILM-PROFILES.txt`, e.g. `portra400`, `velvia50`), as `.webp`, `.png` or `.jpg`.
`FilmCanister.svelte` picks them up on reload; a stock without one falls back to a tinted canister.

Each shows the real film's label, as a vintage, recovered roll. Done so far: `portra400`, `ektar100`,
`velvia50`, `delta3200` (Cal, Nano Banana). Still to make for the prototype's sample: `gold200`,
`cinestill800t`, `trix400`. The other 40 come when the browser shows the engine's full list.

## Generating one

Give Nano Banana `_reference.png` as the reference image, so every canister has the same tin, angle,
light and frame, and change only the label:

> Edit this photo. Keep the canister, its steel caps, the film leader, the camera angle, the lighting,
> the framing and the pure black background exactly as they are. Replace only the blank paper label
> with the original **{real film}** 35 mm cassette label, in its real layout, colours and type,
> wrapping around the cylinder. Make it a vintage, recovered roll: the label faded and slightly
> sun-bleached, fine scratches and scuffs, a worn edge, a small tear or crease, light grime. Keep the
> printing legible. Photorealistic, same resolution and aspect ratio.

Keep the background pure black and the canister in the same place; the editor shows them on black
with no frame, so any grey or offset shows.

Every photo gets the same matte grade, which pulls the steel's highlights down to satin and leaves
the label's colour alone. Convert each with:

```sh
ffmpeg -i in.png -vf "scale=-2:600,curves=all='0/0 0.5/0.49 0.7/0.61 0.85/0.67 1/0.71',eq=saturation=0.9" out.png
cwebp -q 86 out.png -o portra400.webp
```
