<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.svg">
  <img src=".github/readme/hero-light.svg" alt="Immich, developed: the fork's timeline, with a floating bar and a fine scrubber, beside its viewer, with a RAW, JPG and edit stack and an Edit in Lightroom button" width="100%">
</picture>

# Immich, personal fork

A personal fork of [Immich](https://github.com/immich-app/immich) v4.0.0, a self-hosted photo and video
management solution. The fork exists so its Android app can work the way its owner wants, for a library
shot on cameras and phones and edited in Lightroom.

> [!IMPORTANT]
> This is not an official Immich release, and the Immich team does not support it. Report problems
> here, not upstream. For Immich itself, see [immich.app](https://immich.app) and its
> [documentation](https://docs.immich.app/).

> [!WARNING]
> Always follow the [3-2-1](https://www.backblaze.com/blog/the-3-2-1-backup-strategy/) backup plan for
> your photos and videos. This fork is used daily by one person and tested against one library.

## What's different

The server is stock Immich v4.0.0, so the app works against any v4 server. The changes are in the Android
app.

The release build is `app.alextran.immich.personal`. It installs beside the Play Store app and is never
replaced by it. Most changes have a switch in **Settings**, beside the stock setting they relate to,
and the Lightroom ones have a page of their own. Each is on until switched off, and switching one off
returns that part of the app to stock Immich.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/screens-dark.jpg">
  <img src=".github/readme/screens-light.jpg" alt="Two screenshots. The timeline, grouped by month, under a floating app bar, with Photos, Library and a round Search button in a floating pill. The viewer on a Lightroom edit: its date, time and 'JPG, edited, 1 of 3', a strip of the shot's EDIT, JPG and RAW files, and Edit in LR." width="100%">
</picture>

<sub>The timeline shows Immich's public demo library. The viewer shows a shot with its RAW, its camera
JPG and its Lightroom edit stacked as one.</sub>

### Lightroom

- **Edit in Lightroom**: the viewer's Edit button opens the shot's RAW in Lightroom; Immich's own editor
  moves to the menu.
- **Exports in the timeline at once**: Lightroom's exports are hashed and shown even when they are not
  backed up, and synced first when the app comes back.
- **Exports at shot time**: an export that is only on the phone sits beside its originals, with the
  shot's date and time.
- **Star Lightroom exports**: an export becomes a favourite once, when the app first finds it.
- **New edits arriving**: an export made while away settles into the timeline, with a chip to open it.
- Lightroom's RAW copies are left out of backup and the timeline.

### Viewer and stacks

- **Stack RAW and JPG**: a RAW+JPEG shot shows as one tile before it uploads, and is stacked on the server,
  JPG on top, once both files are up.
- **Stack actions**: Make top photo and Delete whole shot, from the viewer's menu.
- **Stack strip labels**: each thumbnail in the stack strip says RAW, JPG or EDIT.
- **Photo kind**: the top bar says what the file is, with traits like edited or night, and its place in a
  stack.
- **Times where taken**: the clock where a photo was taken, marked like GMT+8 when it is not the phone's
  zone.
- **Motion photos** play once, muted, when they come on screen.

### Timeline and library

- **Fine scrubbing**: dragging the scrubber away from the edge slows it, with a gauge under the date.
- **Jump to month** from a calendar button in the timeline's top bar.
- **Open straight to the timeline**: the splash stays until your photos are ready.
- **Places from your own photos**: the Places card centres on somewhere you have taken photos.
- A redesigned shell: a floating pill bar with three destinations (albums live in Library), a compact
  translucent app bar with an optional grain, one-row date headers, no tile badges, and a new logo.

### Locked folder

- **Upload and remove phone copies**: Move to locked folder takes phone-only files too, uploading them
  first.
- **Return to the locked folder** after unlocking, at the same photo.

## Building the Android app

The app builds in Docker, so the build machine needs Docker and nothing else. See
[`mobile/docker-build/README.md`](mobile/docker-build/README.md).

```sh
mobile/docker-build/build.sh keys          # create signing keys, once
mobile/docker-build/build.sh apk release   # out/immich-arm64-v8a-release.apk
```

There are no prebuilt APKs and no iOS build.

## Keeping up with upstream

`main` follows Immich's release tags, not upstream `main`. GitHub's "commits behind" count compares
against upstream `main`, so it is always higher than the work a sync would bring in.

## Licence

[AGPL-3.0](LICENSE), as upstream. Immich and its logo belong to the
[Immich team](https://github.com/immich-app/immich).
