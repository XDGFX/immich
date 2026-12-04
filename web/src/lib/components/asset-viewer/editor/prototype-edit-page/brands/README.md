# Maker logos for the film browser (prototype, XDGFX/immich#17)

`<maker>.webp` is what the browser shows: the logo rendered white, trimmed to its edges, 56 px tall,
lossless WebP (2–5 KB each, smaller than the SVGs and far smaller than CineStill's PNG). The browser
sizes them by equal area, not equal height. `source/` keeps the originals.

To redo one (needs `rsvg-convert`, `ffmpeg`, `cwebp`): render the source 400 px tall, crop to the
alpha bounding box, set RGB to white, scale to 56 px tall, `cwebp -lossless -z 9 -exact`.

| Maker | Source | Where from | Licence |
| --- | --- | --- | --- |
| Kodak | `source/kodak.svg` | [Commons: Kodak_neues_Logo.svg](https://commons.wikimedia.org/wiki/File:Kodak_neues_Logo.svg), the 2006–2016 wordmark (the current mark is a badge) | PD-textlogo, trademarked |
| Fujifilm | `source/fujifilm.svg` | [Commons: Fujifilm_logo.svg](https://commons.wikimedia.org/wiki/File:Fujifilm_logo.svg) | PD-textlogo, trademarked |
| Ilford | `source/ilford.svg` | [Commons: Ilford_logo.svg](https://commons.wikimedia.org/wiki/File:Ilford_logo.svg) | PD-textlogo, PD-shape, trademarked |
| Agfa | `source/agfa.svg` | [Commons: AGFA_Logo.svg](https://commons.wikimedia.org/wiki/File:AGFA_Logo.svg) | PD-textlogo, trademarked |
| Harman | `source/harman.svg` | The HARMAN wordmark from the header of harmanphoto.co.uk | Manufacturer's trademark |
| CineStill | `source/cinestill.png` | CineStill's site header (cdn.shopify.com/s/files/1/0339/5113/files/CineStillLogoLong2.png) | Manufacturer's trademark |
| Lomography | `source/lomography.svg` | Lomography's site header (cdn.www.lomography.com navigation logo) | Manufacturer's trademark |

All are trademarks: fine in this private fork, never to be shipped or published.
