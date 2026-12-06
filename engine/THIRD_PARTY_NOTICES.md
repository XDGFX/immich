# Third-party notices: the engine

Third-party material the engine (`engine/`, outside Fotufilm) ships beyond Fotufilm's own, which
`fotufilm/THIRD_PARTY_NOTICES.md` covers. Libraries the Docker image builds (LibRaw, libultrahdr,
libjpeg-turbo, lcms2, Halide) keep their licence files beside them in the image.

## Lensfun lens database

The Lensfun lens profiles (`lens.profile` with `source: "lensfun"`) come from the Lensfun project's
lens database, `data/db` of <https://github.com/lensfun/lensfun> at commit
`43f9e001ab66c4fcdd4f400463f13b72f94b2288`, by the Lensfun contributors, licensed under the
Creative Commons Attribution-ShareAlike 3.0 licence (CC BY-SA 3.0,
<https://creativecommons.org/licenses/by-sa/3.0/>).

Nothing of it is committed here. The image build fetches it and `tools/lensfun/convert.mjs`
converts it to JSON (the values unchanged; a lens Lensfun lists once per sensor size becomes one
entry, and lenses without calibration data are left out). The converted data is an adaptation and
stays under CC BY-SA 3.0; it ships with `LENSFUN-DATA-LICENSE.txt`, which carries this attribution,
the commit and the licence's full text, and goes wherever the data goes. Lensfun's library (LGPL)
is not used: `request/lens-lensfun.mjs` is our own implementation of the formulas its
documentation states.
