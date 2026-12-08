# latency-probe

Measures a photo editor's slider latency from outside the app: a synthetic drag in, pixels of
the photo out, on one clock. It times Fotufilm's Mac app and darkroom in Zen in exactly the same
way. The design is `docs/research/latency-harness-proposal.md` on `spec-27-fotufilm-editor`; how
to run it is in [RUN.md](RUN.md).

- `Sources/LatencyCore`: analysis, drag planning, frame diffing, profiles and CSV. Pure, tested.
- `Sources/latency-probe`: CGEvent posting, ScreenCaptureKit capture, calibration, the CLI.
- `Tests/LatencyCoreTests`: synthetic timelines and frames; `./build.sh test`.
- `latency-probe`: launches `LatencyProbe.app` with the terminal for input and output.

Nothing it writes holds pixels: frames are reduced to a difference score as they arrive.

## Where it differs from the proposal

- **Input → first change is timed once per run, from rest.** A move every 16.7 ms is answered
  later than that, so the first change after a move is usually the answer to an earlier move.
  Timed per move, the figure can't exceed about one move interval. The drag now holds 300 ms
  after mouse-down, then times its first move to the first changed frame. FPS and a new
  *longest stall* figure cover smoothness during the drag.
- **Frames are point-sampled, every 4th pixel at full capture resolution**, not averaged down
  to 64 × 40. Averaging hides the soft-to-sharp change that settle detection relies on.
- **Calibration is by hovering and pressing Enter**, not clicking: a click moves the slider.
  Points are saved to a profile per app, with the window's frame; a run refuses to start if the
  window has moved.
- **Runs alternate direction**, since each run leaves the thumb at the far end.
- **Deadlines use `mach_wait_until`** at absolute times rather than a `DispatchSourceTimer`, so
  one late event doesn't shift the rest. Frame times come from SCK's `displayTime`, in the same
  mach ticks as the event stamps.
- **Built with `swiftc` through `build.sh`.** This machine's Command Line Tools have a SwiftPM
  that fails to load and a Swift Testing built for a newer compiler, so the tests are a plain
  executable. `Package.swift` still describes the same targets for `swift build` and
  `swift run latency-probe-tests` where SwiftPM works.
