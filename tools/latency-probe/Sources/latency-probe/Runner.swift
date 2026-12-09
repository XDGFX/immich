import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import LatencyCore
@preconcurrency import ScreenCaptureKit

struct RunOptions {
  var runs = 10
  var drag = 1.5
  var rate = 60.0
  var quiet = defaultQuietWindow
  var timeout = 5.0
  var still = 1.0
  var step = 4
  var hz: Double?
  var out: URL?
}

func run(profileName: String, options o: RunOptions, abort: AbortFlag) async throws {
  guard CGPreflightScreenCaptureAccess(), AXIsProcessTrusted() else {
    throw ProbeError("Screen Recording or Accessibility isn't granted to LatencyProbe. Run `latency-probe permissions`.")
  }
  let profile = try Profile.load(from: profileURL(profileName))
  guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: profile.bundleID).first else {
    throw ProbeError("\(profile.bundleID) isn't running")
  }

  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  guard let window = content.windows
    .filter({
      $0.owningApplication?.bundleIdentifier == profile.bundleID && $0.windowLayer == 0
        && $0.frame.contains(profile.photo)
    })
    .max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height })
  else { throw ProbeError("no on-screen window of \(profile.bundleID) contains the calibrated photo area") }
  guard window.frame.insetBy(dx: -1, dy: -1).contains(profile.window),
    profile.window.insetBy(dx: -1, dy: -1).contains(window.frame)
  else {
    throw ProbeError("the window has moved or resized since calibration (\(window.frame) vs \(profile.window)); calibrate again")
  }

  let filter = SCContentFilter(desktopIndependentWindow: window)
  let scale = CGFloat(filter.pointPixelScale)
  let (displayHz, screenMaxHz) = refreshRates(at: CGPoint(x: profile.photo.midX, y: profile.photo.midY))
  let hz = o.hz ?? (displayHz > 0 ? displayHz : screenMaxHz)
  if o.hz == nil, displayHz <= 0 {
    print("warning: the display reports no fixed refresh rate. Fix it at 60 or 120 Hz (see RUN.md), or pass --hz.")
  }

  let capture = FrameCapture(step: o.step, exclude: profile.excludedPixels(scale: scale))
  try await capture.start(filter: filter, sourceRect: profile.photoInWindow, scale: scale, hz: hz)

  let stamp = ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: [.withFullDate, .withFullTime])
    .replacingOccurrences(of: ":", with: "")
  let dir = o.out ?? outputRoot().appendingPathComponent(profile.name).appendingPathComponent(stamp)
  try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  let version = app.bundleURL.flatMap { Bundle(url: $0)?.infoDictionary?["CFBundleShortVersionString"] as? String } ?? "?"
  let header = String(
    format: "%@: %@ %@, %d runs, %.0f Hz capture, %.1f s drag at %.0f moves/s, quiet window %.0f ms",
    profile.name, profile.bundleID, version, o.runs, hz, o.drag, o.rate, o.quiet * 1000)
  print(header)
  print("Writing to \(dir.path)")
  print("Hands off the mouse. Moving it stops the run; so does Ctrl-C.\n")

  app.activate()
  try await Task.sleep(for: .milliseconds(500))
  if capture.backgroundLuma == nil {
    print("note: the region's edge isn't plain background, so photo size won't be measured (RUN.md, step 5).\n")
  }

  let poster = EventPoster(abort: abort)
  var results: [RunResult] = []
  // On an error the process exits, which ends the stream.
  for i in 0..<o.runs {
    if abort.isRaised { throw ProbeError("stopped") }
    if let error = capture.error { throw ProbeError("capture stopped: \(error)") }
    let direction = DragDirection.forRun(i)
    let (from, to) = direction == .forward
      ? (profile.sliderStart, profile.sliderEnd) : (profile.sliderEnd, profile.sliderStart)

    let stillStart = HostClock.now()
    try await Task.sleep(for: .seconds(o.still))
    let threshold = NoiseFloor.threshold(stillScores: capture.frames(from: stillStart, to: HostClock.now()).map(\.score))

    let events = try poster.perform(dragPlan(from: from, to: to, duration: o.drag, rate: o.rate))
    let up = events.last?.t ?? HostClock.now()

    // Frames reach us a little after their display stamp, so wait that much past the quiet window.
    let delivery = 0.1
    while true {
      try await Task.sleep(for: .milliseconds(20))
      let now = HostClock.now()
      let lastChange = capture.lastChange(after: up, threshold: threshold) ?? up
      if now - lastChange >= o.quiet + delivery || now - up >= o.timeout + delivery || abort.isRaised { break }
    }
    let captureEnd = HostClock.now() - delivery
    let timeline = RunTimeline(
      run: i + 1, direction: direction, threshold: threshold, events: events,
      frames: capture.frames(from: stillStart, to: captureEnd, includingPrevious: true), captureEnd: captureEnd)
    let result = analyse(timeline, quietWindow: o.quiet)
    results.append(result)
    try TimelineCSV.write(timeline)
      .write(to: dir.appendingPathComponent(String(format: "run-%02d.csv", i + 1)), atomically: true, encoding: .utf8)
    print(runLine(i + 1, direction, result))
  }
  await capture.stop()

  let costMs = capture.meanProcessingSeconds * 1000
  var report = formatSummary(summarise(results), header: header, refreshHz: hz)
  report += String(format: "frame diff cost: %.2f ms a frame (step %d)\n", costMs, o.step)
  if costMs > 500 / hz {
    report += "warning: diffing takes over half a refresh; frames may be dropped. Try a larger --step.\n"
  }
  print("\n" + report)
  try report.write(to: dir.appendingPathComponent("summary.txt"), atomically: true, encoding: .utf8)
}

/// Re-reads a run directory's timelines, for a different quiet window or after a fix.
func report(dir: URL, quiet: Double) throws {
  let files = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
    .filter { $0.lastPathComponent.hasPrefix("run-") && $0.pathExtension == "csv" }
    .sorted { $0.lastPathComponent < $1.lastPathComponent }
  guard !files.isEmpty else { throw ProbeError("no run-*.csv files in \(dir.path)") }
  var results: [RunResult] = []
  for file in files {
    let tl = try TimelineCSV.read(String(contentsOf: file, encoding: .utf8))
    let r = analyse(tl, quietWindow: quiet)
    results.append(r)
    print(runLine(tl.run, tl.direction, r))
  }
  print("\n" + formatSummary(summarise(results), header: "\(dir.path), quiet window \(Int(quiet * 1000)) ms", refreshHz: nil))
}

private func runLine(_ n: Int, _ d: DragDirection, _ r: RunResult) -> String {
  let first = r.firstChange.map { String(format: "%6.1f ms", $0 * 1000) } ?? "no change"
  let settle: String
  switch r.settle {
  case .settled(let s): settle = String(format: "%6.1f ms", s * 1000)
  case .unsettled: settle = "unsettled"
  }
  var line = String(
    format: "run %2d %-7@ first change %@   settled %@   %5.1f fps   longest stall %5.1f ms",
    n, d.rawValue, first, settle, r.fps, r.longestStall * 1000)
  if let g = r.glitches {
    line += String(format: "   dark %d (%.0f ms)   jump %.1f", g.darkFrames, g.longestDark * 1000, g.largestJump)
    if let still = g.stillOccupancy, still > 0, let lo = g.minOccupancy, let hi = g.maxOccupancy {
      line += String(format: "   size %.0f–%.0f%%", lo / still * 100, hi / still * 100)
    }
  }
  return line
}

/// The display mode's rate (0 when variable, as with ProMotion) and the screen's maximum.
private func refreshRates(at point: CGPoint) -> (Double, Double) {
  var id: CGDirectDisplayID = 0
  var count: UInt32 = 0
  guard CGGetDisplaysWithPoint(point, 1, &id, &count) == .success, count > 0 else { return (0, 60) }
  let mode = CGDisplayCopyDisplayMode(id)?.refreshRate ?? 0
  let screen = NSScreen.screens.first {
    ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == id
  }
  return (mode, Double(screen?.maximumFramesPerSecond ?? 60))
}
