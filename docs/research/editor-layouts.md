# How established editors lay out their edit page

Research for the Fotufilm edit page in the Immich fork. Read on 2026-12-04. Terms follow
`GLOSSARY.md`: edit, preset, sync, shoot.

Background: the engine runs in a fixed order (lens/geometry → scene edits → film → grade → output).
A throwaway prototype tried three layouts: (A) Lightroom-style, with presets and history on the left
and an accordion on the right; (B) film-first, one tool at a time; (C) a tool rail plus inspector,
with the ordered stack on the right. Cal preferred Lightroom-style editing, presets with visual
previews on the left, and a right-hand control panel. He had not decided whether a film should be a
preset or a first-class choice.

## Answer

- **Fixed pipeline, fixed panels.** Every photo editor here with a fixed pipeline (Lightroom,
  Capture One, DxO, Apple Photos, Dehancer) shows one right-hand list of panels. None of them shows a
  separate "processing stack" view. Only editors whose order can *change* show the order: darktable
  (panel order is the pipe order, reorderable) and Resolve (node graph, layer stacks). Pixelmator Pro
  and Affinity show it through their layer stacks. Fotufilm's order is fixed, so **ordering the
  right-hand panels in engine order shows the stack**, and no second list is needed. That is the
  fix for prototype C's duplication.
- **Film is first-class in every tool that takes film seriously.** Capture One puts Fujifilm
  simulations in Base Characteristics, not Styles. DxO puts films in the Colour Rendering palette.
  Lightroom keeps Profiles apart from Presets. Dehancer's Film Profile is a module, and Fujifilm X
  RAW Studio treats it as a camera parameter. In each case a preset *selects* a film, and the film
  itself stays a control with its own browser. Presets alone carry film only in consumer apps
  (VSCO, Apple Photos filters) and in add-ons that have to live inside a host (RNI, as Lightroom
  profiles chosen by presets).
- **Preview on the photo is universal.** Previews come either as thumbnails rendered from the
  current photo (Lightroom presets panel, Lightroom Classic Profile Browser, Pixelmator, Dehancer
  Desktop) or as hover-to-preview on the main viewer (Lightroom Classic presets, Capture One
  styles, darktable styles, Resolve LUTs/stills, X RAW Studio). Lightroom has both. This supports
  Cal's "presets with previews on the left".

## Comparison

| Editor | Presets / looks: where and how previewed | Film stocks | Panel grouping and order | Order and history shown | Local adjustments | Compare | Copy / sync | Keyboard and customisation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Lightroom Classic (Develop) | Presets panel on the left, a list with hover preview in Loupe; Amount slider [1][2] | Profiles are separate from presets: Profile Browser (Basic panel → Browse) with grid thumbnails and hover preview; Creative profiles have an Amount slider [3] | Right: Basic, Tone Curve, Colour Mixer, Colour Grading, Detail, Lens Corrections, Transform, Effects, Calibration [4]. Pipeline order is fixed but not published, so panel order ≠ processing order (forum only [5]) | History and Snapshots on the left, with hover preview in the Navigator [4][6] | Masking in the tool strip above the panels (Shift+W); Masks panel lists masks and their components [7] | `\` before; Y side-by-side, Alt+Y top/bottom, Shift+Y split [8] | Previous, Sync (choose settings), Auto Sync, copy/paste settings [6][9] | Ctrl+0–9 toggles panels; Solo Mode (Alt-click header); right-click header to hide or reorder panels; on/off switch per panel; no control search [8][10] |
| Lightroom (cloud/desktop) | Presets panel as a grid of thumbnails of the current photo, or a list; Amount 0–200; Recommended presets [2] | Profiles dropdown at the top of the Edit panel, hover preview, Amount for creative profiles [11] | Profile, Light, Colour, Effects, Detail, Optics, Geometry [11] | Versions (auto and named) replace History/Snapshots [12] | Masking tool | `\` original [13] | Copy, paste, paste selected; filmstrip in Detail view [13] | Ctrl+1–6 toggles sections; single-panel mode; panel density [13][14] |
| Capture One | Styles tool (Style tab) and Presets (Adjustments tab); hover over a name previews in the viewer; a style can go on a new layer with opacity [15][16][17] | Fujifilm simulations in Base Characteristics (Colour System → Fujifilm → Simulation), not Styles [18] | Tool tabs by purpose (Library, Capture, Lens, Colour, Exposure, Details, Adjustments, Metadata, Output, Batch); tabs and tools fully customisable, saved as Workspaces [19][20] | Layers tool holds local edits; no visible pipeline order | Layers (brush, gradient, luminosity masks) [16] | Y before/after, Shift+Y mode; hold a slider's name for that slider's "before" [21] | Adjustments Clipboard (per tool or all), Edit All Selected Variants [22][23] | Speed Edit: hold a key and scroll to adjust a slider [24] |
| darktable | Styles in the bottom quick-access bar, hover preview on the image; presets per module [25] | None built in (film emulation is generic modules) | Module groups (configurable presets such as "workflow: scene-referred"), search box, quick-access panel [26] | Panel order **is** the pipe order (bottom = input); history stack is a separate list in change order; Ctrl+Shift+drag reorders; module order module [27][28] | Per module: drawn/parametric masks in each module's blending [29] | Snapshots: rotatable split or side-by-side [30] | Selective copy/paste of history, append or overwrite [31] | "Expand a single module" preference (solo); shortcut mapping; module search [26][32] |
| DaVinci Resolve (Colour page) | Gallery (stills, PowerGrades) and LUT browser at top left; Live Preview / hover-scrub on viewer or thumbnail [33][34] | Film Look Creator is one effect with presets and Blend sliders (19 Studio) [35] | Bottom palette selector row (Camera Raw, Colour Wheels, HDR, RGB Mixer, Curves, Warper, Qualifier, Window, Tracker, Magic Mask…) [33] | Node graph left → right; grade levels Group Pre-Clip → Clip → Group Post-Clip → Timeline "one long pipeline" [33] | Window/Qualifier/Magic Mask palettes per node | Wipe against a still (several modes); split screen of versions [33] | Middle-click a clip or still to copy a grade; append node graph; shared nodes [33] | Node shortcuts (Alt+S serial) [33] |
| Apple Photos (Mac) | Filters tab, one click plus strength [36] | Filters only (Photographic Styles on newer devices) | Tabs Adjust / Filters / Crop; Adjust starts Light, Colour, B&W, each with Auto and an on/off tick [37] | None shown | Retouch only | Hold M / Compare [38] | Copy Edits (checklist), Paste Edits to many [38] | — |
| Pixelmator Pro | Preset thumbnails in collections (Classic Films, Vintage…); a preset sets slider values [39] | Presets only | Colour Adjustments pane; LUT support [40] | Layer stack = processing order; adjustments layer can be reordered, masked and faded [41] | Layer masks | Hold Compare; Option-click for split [42] | — | — |
| DxO PhotoLab + FilmPack | Presets panel; FilmPack standalone shows renderings as clickable thumbnails [43] | Film is a setting of the Colour Rendering palette (Category → Rendering), 83 films with FilmPack [44][45] | Palettes by purpose, hide/show, custom workspaces; tool search (forum) [46] | History palette (forum) | Local Adjustments as a separate mode | Split view with divider [46] | Copy/paste correction settings | Workspaces (Elite) [46] |
| Dehancer | Desktop: thumbnail grid of films, filter by type [47]; plugin: list, arrow keys to step [48] | **Film Profile is a module**, and Print needs it [49] | Fixed module stack: Input, Film Profile, Print, CMY Colour Head, Grain, Halation, Bloom, Breath, Overscan, Vignette; "reordering isn't available" [49] | Module order is the panel order | — | — | — | — |
| VSCO | Swipe through presets previewed on the photo; tap again for strength [50] | Presets *are* the films (Film X adds Character and Warmth) [51] | Tools in a separate tab | — | — | — | — | — |
| Fujifilm X RAW Studio | — | FILM SIMULATION is one conversion parameter; hovering a value switches the preview [52] | Parameter list | — | — | — | — | — |

Notes on gaps:
- helpx.adobe.com and support.captureone.com blocked automated fetching, so their rows come from
  search-result extracts of those official pages.
- The English DxO guide pages were empty, so DxO's Colour Rendering facts come from the German and
  Japanese versions. DxO History and tool search are from release notes and the forum only.
- Apple's full Adjust order, and whether Photos filter thumbnails use the current photo, are not
  documented.
- Affinity Photo was not examined.

## Patterns

1. **Looks rail with on-photo previews (left).** Lightroom, Lightroom Classic, Pixelmator, Dehancer
   Desktop and VSCO show thumbnails; Lightroom Classic, Capture One, darktable and Resolve preview
   on hover. *Fit: strong.* Keep presets on the left as a thumbnail grid rendered from the current
   photo, and hover to preview on the main image. Rendering thumbnails costs one engine pass each,
   so use small proxies and render lazily.
2. **Film as a first-class control with its own browser; presets reference it.** Capture One,
   Lightroom (Profiles), DxO, Dehancer and X RAW Studio do this. *Fit: strong.* The engine's film
   stage owns stock, strength, grain, halation and push/pull, so make "Film" a panel whose stock
   field opens a visual stock browser. A preset can set the film like any other field. This lets
   Cal compare stocks on one photo without the presets list filling with near-duplicates.
3. **Amount / strength on a look.** Lightroom presets and profiles, Capture One (layer opacity),
   Resolve Film Look Creator blends, VSCO and Apple filters. *Fit: good.* Film strength already
   exists in the engine; a preset amount would need defined blending of non-film fields, so leave
   it until later.
4. **Panel order is pipeline order (fixed).** Dehancer shows a fixed stack, and darktable shows the
   pipe as reorderable panels. *Fit: strong.* Order the right-hand accordion in engine order
   (Geometry → Scene → Masks → Film → Grade → Output). Add stage dividers and an on/off switch per
   panel (Lightroom, Apple). The panel *is* the stack, so drop prototype C's separate stack list
   and tool rail.
5. **History is in change order, separate from processing order.** darktable states this
   explicitly; Lightroom Classic shows History and Snapshots on the left; Lightroom shows Versions.
   *Fit: good.* Put History and Snapshots under Presets on the left, as in Lightroom Classic, and
   do not mix them with the ordered panels.
6. **Masks as a list attached to the scene stage.** Lightroom's Masks panel and Capture One's
   Layers keep masks in one list; darktable keeps them per module; Resolve per node. *Fit: good.*
   Masks only affect scene edits, so show the mask list inside or right under the Scene section
   rather than as a global tool.
7. **Solo mode, numbered panel shortcuts and Speed Edit.** Lightroom Classic (Solo, Ctrl+0–9),
   darktable (single expanded module, module search), Capture One (hold a key and scroll). *Fit:
   strong for a Lightroom user.* Solo mode and number keys are cheap wins. A control search is
   worth adding once there are more than about 30 controls.
8. **Before/after in several modes, including per-section.** Lightroom (`\`, Y variants), Capture
   One (hold a slider's name for its "before"), Resolve (wipe against a still), Apple (hold M).
   *Fit: strong.* Provide `\` toggle and a split wipe. A per-panel switch gives a per-stage
   before/after for free.
9. **Filmstrip plus Previous, Sync and Auto Sync.** Lightroom Classic, Capture One (Clipboard, Edit
   All Selected), darktable (selective paste), Resolve (middle-click a grade). *Fit: good.* A
   shoot strip at the bottom of the viewer with Previous and selective Sync matches the glossary's
   *sync*. Auto Sync can wait.
10. **Customisable workspaces.** Capture One (tool tabs, Workspaces), darktable (module group
    presets), DxO, Lightroom Classic (hide or reorder panels). *Fit: weak.* There is one user and a
    fixed engine. At most, allow hiding panels.

## Sources

1. Lightroom Classic Develop basics — https://helpx.adobe.com/lightroom-classic/desktop/help/applying-adjustments-develop-module-basic.html ; hover preview pref — https://helpx.adobe.com/be_en/lightroom-classic/desktop/kb/live-preset-preview-causing-system-slowdown.html
2. Lightroom presets — https://helpx.adobe.com/lightroom/desktop/edit-photos/presets.html
3. Lightroom Classic profiles — https://helpx.adobe.com/lightroom-classic/help/image-tone-color.html
4. Lightroom Classic Develop tools — https://helpx.adobe.com/lightroom-classic/help/develop-module-tools.html
5. Adobe Community (secondary): order of adjustments — https://community.adobe.com/t5/lightroom-classic-discussions/internal-order-of-adjustments-for-raw-development/td-p/14006382
6. Lightroom Classic Develop options — https://helpx.adobe.com/lightroom-classic/help/develop-module-options.html
7. Lightroom Classic masking — https://helpx.adobe.com/lightroom-classic/desktop/process-and-develop-photos/masking.html
8. Lightroom Classic shortcuts — https://helpx.adobe.com/in/lightroom-classic/help/keyboard-shortcuts.html
9. Lightroom Classic copy/paste — https://helpx.adobe.com/lightroom-classic/help/copy-paste-settings.html
10. Lightroom Classic workspace basics — https://helpx.adobe.com/lightroom-classic/desktop/workspace/workspace-basics.html
11. Lightroom edit photos — https://helpx.adobe.com/lightroom/desktop/edit-photos/edit-photos.html
12. Lightroom versions — https://helpx.adobe.com/lightroom/web/share-your-work/review-and-download/create-versions.html
13. Lightroom shortcuts — https://helpx.adobe.com/lightroom/desktop/using/keyboard-shortcuts.html
14. Lightroom workspace — https://helpx.adobe.com/lightroom/desktop/introduction/customize-lightroom-workspace.html
15. Capture One applying a Style — https://support.captureone.com/hc/en-us/articles/360002611857-Applying-a-Style
16. Capture One styles on layers — https://support.captureone.com/hc/en-us/articles/360002619458-Applying-Styles-and-Presets-to-Layers
17. Capture One styles in layers — https://support.captureone.com/hc/en-us/articles/7517957831197-Styles-in-Layers
18. Capture One Fujifilm simulations — https://support.captureone.com/hc/en-us/articles/360002589937-Fujifilm-Film-Simulations ; 16.9 notes — https://support.captureone.com/hc/en-us/articles/39723944605725-Capture-One-16-9-release-notes
19. Capture One tool tabs — https://support.captureone.com/hc/en-us/articles/360002480678-Tool-Tabs-overview
20. Capture One workspaces (official blog) — https://www.captureone.com/blog/working-the-workspace
21. Capture One before/after — https://support.captureone.com/hc/en-us/articles/360008828758-Comparing-images-with-the-Before-After-feature
22. Capture One copy and apply — https://support.captureone.com/hc/en-us/articles/360002401957-Copy-and-Apply-adjustments-and-layers
23. Capture One Adjustments Clipboard — https://support.captureone.com/hc/en-us/articles/360002485038-Adjustments-Clipboard-Tool
24. Capture One Speed Edit — https://support.captureone.com/hc/en-us/articles/8081275842077-Speed-Edit
25. darktable darkroom layout — https://docs.darktable.org/usermanual/development/en/darkroom/darkroom-view-layout/
26. darktable module groups — https://docs.darktable.org/usermanual/stable/en/darkroom/organization/module-groups/
27. darktable history stack vs order — https://docs.darktable.org/usermanual/5.6/en/darkroom/pixelpipe/history-stack/
28. darktable pixelpipe and module order — https://docs.darktable.org/usermanual/stable/en/darkroom/pixelpipe/the-pixelpipe-and-module-order/
29. darktable masking — https://docs.darktable.org/usermanual/stable/en/darkroom/masking-and-blending/overview/
30. darktable snapshots — https://docs.darktable.org/usermanual/development/en/module-reference/utility-modules/darkroom/snapshots/
31. darktable copy/paste history — https://docs.darktable.org/usermanual/5.6/en/module-reference/utility-modules/lighttable/history-stack/
32. darktable darkroom preferences — https://docs.darktable.org/usermanual/stable/en/preferences-settings/darkroom/
33. DaVinci Resolve 18 Colorist Guide — https://documents.blackmagicdesign.com/UserManuals/DaVinci-Resolve-18-Colorist-Guide.pdf ; Colour page — https://www.blackmagicdesign.com/products/davinciresolve/color
34. Resolve 16 New Features (Live Preview, hover scrub) — https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_16_New_Features_Guide.pdf
35. Resolve 19 New Features (Film Look Creator) — https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_19_New_Features_Guide.pdf
36. Apple Photos filters — https://support.apple.com/en-gb/guide/photos/phte0af949f0/mac
37. Apple Photos adjust — https://support.apple.com/en-gb/guide/photos/pht806aea6a6/mac
38. Apple Photos editing basics — https://support.apple.com/en-gb/guide/photos/pht304c2ace6/mac
39. Pixelmator Pro presets — https://support.apple.com/en-gb/guide/pixelmator-pro/pix20726fa4e/macos
40. Pixelmator Pro colour adjustments — https://support.apple.com/en-gb/guide/pixelmator-pro/pix1e05b7354/mac
41. Pixelmator Pro adjustments layer — https://support.apple.com/guide/pixelmator-pro/color-adjustments-layer-u71m3g9xv99p/mac
42. Pixelmator Pro compare — https://support.apple.com/guide/pixelmator-pro/see-a-before-and-after-comparison-lo3l5qel6ppp/mac
43. DxO FilmPack interface — https://userguides.dxo.com/filmpack/en/interface/
44. DxO PhotoLab basic editing (German) — https://userguides.dxo.com/photolab/de/grundlegende-bildbearbeitung/
45. DxO FilmPack — https://userguides.dxo.com/en/filmpack ; customise tab — https://userguides.dxo.com/en/filmpack/customize-tab
46. DxO PhotoLab menus and functions — https://userguides.dxo.com/en/photolab/menus-preferences-and-functions
47. Dehancer Desktop manual — https://www.dehancer.com/learn/article/desktop-manual
48. Dehancer Photo Plugin quick guide — https://cdn-files.dehancer.com/217b6e87-7143-453f-849c-656456de95e6_Dehancer+Photo+Plugin+Quick+Guide.pdf
49. Dehancer tools FAQ — https://www.dehancer.com/learn/article/faq-tools
50. VSCO how to use — https://support.vsco.co/en/articles/12698393-how-to-use-vsco
51. VSCO Film X — https://support.vsco.co/en/articles/12698496-vsco-membership-how-to-use-film-x
52. Fujifilm X RAW Studio — https://www.fujifilm-x.com/global/support/download/software/x-raw-studio/
