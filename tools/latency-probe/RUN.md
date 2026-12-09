# Running latency-probe

Commands run from the repo root. A run takes over the mouse for about a minute.

## 1. Build

```sh
tools/latency-probe/build.sh test   # unit tests
tools/latency-probe/build.sh app    # builds tools/latency-probe/build/LatencyProbe.app
```

Each build changes the ad hoc signature, and macOS may then treat the app as new. After a
rebuild, if a run says a permission is missing, remove LatencyProbe from both lists below and
grant it again.

## 2. Grant the two permissions

```sh
tools/latency-probe/latency-probe permissions
```

This asks for both. Then, in **System Settings → Privacy & Security**:

- **Screen & System Audio Recording**: turn LatencyProbe on.
- **Accessibility**: turn LatencyProbe on.

If LatencyProbe isn't listed, press **+** and add `tools/latency-probe/build/LatencyProbe.app`.
Run `permissions` again: both should say granted. Grant these to LatencyProbe only, never to
the terminal. macOS will sometimes ask again whether to keep allowing screen recording; allow it.

## 3. The refresh rate

If **System Settings → Displays → Refresh rate** offers a fixed rate, choose it. A MacBook's
built-in display may offer only ProMotion: leave it on, and add `--hz 120` to both `run` commands
below. ProMotion runs at 120 Hz while the photo is changing, and both apps get the same treatment,
so the comparison holds. Run on mains power with other apps closed.

## 4. Set up each app

Use the same photo and the same slider (for example Exposure, at its default) in both.

- **Fotufilm:** open the photo and fit it to the window.
- **Zen:** open the photo in darkroom, at fit. Press **Shift+L** until the latency readout is
  hidden. Size the window so the photo is the same size on screen as in Fotufilm. Compare the
  photos, not the windows.

Place the terminal so it covers neither the slider nor the photo. Don't move or resize either
app's window after calibrating.

## 5. Calibrate each app

```sh
tools/latency-probe/latency-probe calibrate --app fotufilm
tools/latency-probe/latency-probe calibrate --app zen
```

Switch to the app, then for each point hover (don't click) and keep still until it chimes: the
slider's thumb, the point on the track where the drag should end, and the photo's top-left and
bottom-right corners. Take the two corners about 10 points outside the photo, on plain stage
background, so a strip of stage shows on every side: the photo-size check reads the stage colour
from that strip, and is skipped without it. If something inside the area changes by itself and
can't be hidden, answer `y` in the terminal to mark it. The
profile is saved to `~/.cache/immich-spec-27/latency/<app>/profile.json`. Calibrate again after
moving a window.

## 6. Run each app

```sh
tools/latency-probe/latency-probe run --app fotufilm --hz 120
tools/latency-probe/latency-probe run --app zen --hz 120
```

(Drop `--hz 120` if you chose a fixed rate in step 3.)

Hands off the mouse: moving it stops the run, and so does Ctrl-C. There are 10 runs by default
(`--runs`), alternating direction, so the slider ends where it started.

## 7. Read the report

The report prints at the end and is saved, with one `run-NN.csv` timeline per run, to
`~/.cache/immich-spec-27/latency/<app>/<time>/`. Never copy these into the repo.

| Row | Meaning |
|---|---|
| input → first change | first move of the drag, from rest, to the first changed frame of the photo |
| input → settled | mouse-up to the last change before 500 ms without change; a soft-then-sharp redraw settles on the sharp frame |
| frames per second | changed photo frames a second during the drag |
| longest stall | longest gap between changed frames during the drag |
| dark frames, longest dark run | frames, from mouse-down to the end of the settle, whose mean luma is below half the still photo's; how long the longest run of them stayed on screen |
| largest luma jump | biggest change in mean luma from one frame to the next, in 8-bit levels: a flicker shows as a spike far above a drag's steady steps |
| smallest / largest photo | the photo's bounding box during the drag and settle, as a % of its still size: 100 means it never resized |

Columns are the median, p90, max and min over the runs. Capture stamps can lag the display by up
to one refresh; this is the same for both apps.

Sanity check on darkroom: in a separate drag by hand, with Shift+L on, the readout's settled time
plus one or two frames should match the probe's input → settled.

To re-read a run with a different quiet window:

```sh
tools/latency-probe/latency-probe report ~/.cache/immich-spec-27/latency/zen/<time> --quiet 0.3
```
