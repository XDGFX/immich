# Editing in Cal's Immich

Terms for editing photos in this private Immich fork with the Fotufilm engine, working on photos where they already are in the library.

## Language

### Photos and where they live

**Original**:
The photo file as the camera or another app wrote it. The editor never changes it.
_Avoid_: Source, master, negative (a negative is a scanned film frame)

**Library**:
The folder tree of originals that Immich shows, filed by capture date.
_Avoid_: Gallery, catalogue, album (an album is Immich's hand-picked set)

**Shoot**:
A set of originals that are edited together, by default one day's folder in the library.
_Avoid_: Roll (a roll is a set of scanned negatives), session, batch

### Edits and what they produce

**Edit**:
The full set of editor settings applied to one original. An original can keep several edits, of which one is current and shown everywhere.
_Avoid_: Develop settings, recipe, adjustments

**Process version**:
The numbered behaviour of the engine an edit was made with. An edit keeps its look until it is moved to a newer process version on purpose.
_Avoid_: Engine version (the build, which can change without changing any look), render version

**Preset**:
A named, reusable edit, or part of one, that is not tied to any original. Its name is generated once, when it is first saved, and changes only when someone renames it.
_Avoid_: Look (a look is the exported `.fotufilmlook` file), style, filter

**Default preset**:
The preset applied to an original that has no edit when it is first opened in the editor. Its settings are copied into the edit, so changing the preset later leaves existing edits alone.
_Avoid_: House look, base style, linked preset

**Film**:
The film stock an edit renders through, with its strength, grain and halation. It is one part of an edit, which a preset may set.
_Avoid_: Profile (Lightroom's camera profile), LUT, filter, simulation

**Camera profile**:
How an original's colours are first read before any other part of an edit, such as Adobe Standard or Adobe Color. It is one part of an edit, separate from the film.
_Avoid_: Profile on its own, input profile, DCP (one file format for it), film

**Lens profile**:
The measured distortion, vignetting and colour fringing of one lens, which an edit corrects. An edit uses either the lens profile chosen automatically for the original's lens or one picked by hand, which may be for a different lens.
_Avoid_: Profile on its own, lens correction (the result, not the measurement), LCP (one file format for it)

**Built-in correction**:
Lens correction that the camera records in the original itself. It is always applied, and only picking a lens profile by hand replaces it.
_Avoid_: Embedded profile, in-camera correction (the camera's own JPEG processing)

**Mask**:
A part of an edit that confines its own adjustments to an area of the photo. An edit can hold several masks.
_Avoid_: Local adjustment (what a mask carries, not the mask), layer, selection

**Component**:
One brush, linear gradient or radial gradient within a mask, which adds to, subtracts from or intersects with the components before it.
_Avoid_: Shape, sub-mask, stroke (one movement of the brush within a brush component)

**Sync**:
Copying all or part of one original's edit onto other originals in a shoot.
_Avoid_: Paste, batch apply

**Sidecar**:
A file stored next to an original that holds that original's edit.
_Avoid_: XMP (one possible format, not the concept), metadata file

**Rendered copy**:
An image file produced by applying an edit to an original, saved next to it without a manual export step. Only the current edit has one, and it is written once the edit has settled, not on every save. It follows its original when the original is moved or deleted.
_Avoid_: Export (the manual, one-off action), output, derivative

**Preview**:
The image the editor shows while an edit is being made, drawn on the device doing the editing and never stored.
_Avoid_: Render (say rendered copy for a stored one), thumbnail, proxy

**Lightroom edit**:
The settings Lightroom left in an original's sidecar before this editor existed.
_Avoid_: Legacy edit, import
