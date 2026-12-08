# A latency harness for any editor: proposal

Proposed, not built. The goal is to measure Fotufilm's Mac app and our browser darkroom in exactly the
same way, from outside both: a synthetic slider drag in, pixels on screen out.

## What it reports, for each run

- **Input → first changed pixel:** for each input event, the time until the first captured frame
  of the photo that differs from the one on screen when the event was posted. Reported as the
  median, p90 and largest over the drag.
- **Input → settled:** from the mouse-up to the last frame that changes, once the photo has held
  still for a quiet window (default 500 ms).
- **Frames per second during the drag:** distinct photo frames a second, between the first and the
  last input event.
- **The raw timeline,** as CSV: each event's and each frame's time and the frame's difference
  score. This makes the cases above checkable by eye.

Each figure is the median of N runs (default 10) on the same photo, at the same window size, in
each app.

## How

A Swift package, `latency-probe`, for macOS 14 and later, with a single command:

```
latency-probe --app <bundle id> --slider x1,y1:x2,y2 --region x,y,w,h \
              --drag 1.5s --rate 60 --runs 10 --out runs.csv
```

Running `latency-probe pick` asks for the slider's two ends and the photo's corners with four
clicks, and prints the arguments.

- **Input:** `CGEvent` mouse down, dragged and up events, posted to the HID event tap
  (`.cghidEventTap`) by a `DispatchSourceTimer` with no leeway, at a steady rate of 60 moves a
  second (the rate a person's drag gives, as our in-page latency spec uses). Each event's time is
  `mach_absolute_time()` just before it is posted. Events at the HID tap reach the app as real,
  trusted input: the browser cannot tell them from a person's.
- **Capture:** an `SCStream` on the target window (`SCContentFilter(desktopIndependentWindow:)`),
  cropped to the photo with `sourceRect`. `minimumFrameInterval` is one display refresh, the cursor
  is hidden, and the pixels are BGRA. Each sample's presentation timestamp is in host time, the
  same clock as `mach_absolute_time()`, so input and output share one timeline with no
  translation.
- **Changed or not:** each frame is reduced to about 64 × 40 luma, and its mean absolute difference
  from the previous frame is taken. The threshold is set from the noise floor, measured over one
  second with the photo still before every run, so grain and dither don't count as change.
- **Settled vs in-between:** a frame is settled only once nothing changes for the quiet window. That
  catches a preview that lands soft at a reduced resolution, then sharpens: ours drops to
  1600 px while dragging, and Fotufilm may do something similar. The sharpening is a change, so
  the settle is the last frame of it.

## Permissions Cal has to grant

macOS gives both to the **responsible process**: the app that launched the binary.

- **Screen Recording**, for ScreenCaptureKit.
- **Accessibility**, to post events into other apps.

If it runs from a terminal, the terminal app (Terminal, iTerm, Ghostty) gets both, which also opens
them to everything else that terminal runs. So I'd ship it as a small ad hoc signed `.app` that
runs the CLI, and grant both to that app alone.

On macOS 15 and later, the system asks again from time to time whether to keep allowing Screen
Recording for apps that don't use the system picker. Expect an occasional re-prompt.

## Catches

- **Refresh rate:** on a ProMotion display, fix the refresh at 60 or 120 Hz (Displays settings)
  for every run. A variable rate changes both the capture cadence and the apps' frame pacing,
  and the figures stop being comparable.
- **Flutter (Fotufilm):**
  - It draws through Metal on its own raster thread, and presents on vsync.
  - It may coalesce several pointer events into one frame. That's real behaviour, and the per-event
    lag shows it. FPS is the better figure for smoothness.
  - Its sliders react to drags, so the slider's ends must be picked where the thumb starts.
- **The browser:**
  - Chrome, Firefox and Zen composite at vsync. So does the GPU canvas we present to, which adds
    a frame after our "painted" mark.
  - Measuring from the screen includes this for both apps, so the comparison is fair. Our in-page
    readout (Shift+L) doesn't include it, so expect the harness to read up to a frame or two
    later than the readout.
  - The page must have focus and be the same size as Fotufilm's photo view. Compare the photo's
    size on screen, not the windows.
- **Capture lag:** ScreenCaptureKit timestamps a frame when it was captured, up to about one
  refresh after it was displayed. The lag is the same for both apps, so it cancels in the
  comparison but not in absolute numbers. The report states it as ±1 refresh.
- **What else changes on screen:** slider value labels, hover states, spinners and our readout
  overlay all change pixels. Capture only the photo's region, and turn the readout off.
- **Noise:** other apps and thermal throttling. Run on mains power with the rest closed, and keep
  the median of 10.
- **Sanity check:** on our editor, the harness's input → settled should equal the readout's
  settled time plus about one or two frames. If it doesn't, the harness is wrong, not the editor.

## Cost

| Part | Effort |
|---|---|
| Capture, event posting, shared clock, frame diffing | 0.5 day |
| `pick`, CSV and summary output, noise calibration | 0.5 day |
| `.app` wrapper and permissions notes, then a cross-check against the Shift+L readout on our editor and a first Fotufilm vs browser comparison | 0.5 day |

About 1.5 days in all, and no change to Immich or Fotufilm.
