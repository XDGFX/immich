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
The full set of editor settings applied to one original.
_Avoid_: Develop settings, recipe, adjustments

**Preset**:
A named, reusable edit, or part of one, that is not tied to any original.
_Avoid_: Look (a look is the exported `.fotufilmlook` file), style, filter

**Sync**:
Copying all or part of one original's edit onto other originals in a shoot.
_Avoid_: Paste, batch apply

**Sidecar**:
A file stored next to an original that holds that original's edit.
_Avoid_: XMP (one possible format, not the concept), metadata file

**Rendered copy**:
An image file produced by applying an edit to an original, saved next to it without a manual export step.
_Avoid_: Export (the manual, one-off action), output, derivative

**Lightroom edit**:
The settings Lightroom left in an original's sidecar before this editor existed.
_Avoid_: Legacy edit, import
