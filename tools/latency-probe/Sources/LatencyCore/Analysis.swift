public enum Settle: Equatable, Sendable {
  /// Mouse-up to the last change before the quiet window. Zero when nothing changed after the up.
  case settled(latency: Double)
  /// Capture ended before the photo held still for a full quiet window.
  case unsettled
}

public struct RunResult: Equatable, Sendable {
  /// First drag move, from rest, to the first changed frame after it; nil if nothing changed.
  /// Later moves can't be timed this way: once the photo is changing every frame, the next
  /// change after a move is usually the answer to an earlier one.
  public var firstChange: Double?
  public var settle: Settle
  /// Changed frames a second between the first and the last drag move.
  public var fps: Double
  /// Longest gap between changed frames during the drag, counted from the first change.
  public var longestStall: Double
  /// Nil when the timeline has no mean luma for a still frame before the mouse-down.
  public var glitches: Glitches?

  public init(
    firstChange: Double?, settle: Settle, fps: Double, longestStall: Double, glitches: Glitches? = nil
  ) {
    self.firstChange = firstChange
    self.settle = settle
    self.fps = fps
    self.longestStall = longestStall
    self.glitches = glitches
  }
}

/// What went wrong on screen from the mouse-down to the end of capture, measured against the
/// still frames before the mouse-down.
public struct Glitches: Equatable, Sendable {
  /// Frames whose mean luma fell below `darkFraction` of the still frames' median.
  public var darkFrames: Int
  /// Longest time a dark frame stayed on screen: from the first dark frame to the next light one.
  public var longestDark: Double
  /// Largest change in mean luma from one frame to the next, in 8-bit levels: flicker.
  public var largestJump: Double
  /// The photo's bounding box as a share of the region, still and during the drag and settle.
  public var stillOccupancy: Double?
  public var minOccupancy: Double?
  public var maxOccupancy: Double?

  public init(
    darkFrames: Int, longestDark: Double, largestJump: Double, stillOccupancy: Double? = nil,
    minOccupancy: Double? = nil, maxOccupancy: Double? = nil
  ) {
    self.darkFrames = darkFrames
    self.longestDark = longestDark
    self.largestJump = largestJump
    self.stillOccupancy = stillOccupancy
    self.minOccupancy = minOccupancy
    self.maxOccupancy = maxOccupancy
  }
}

/// A frame is dark when its mean luma is below this share of the still frames' median.
public let darkFraction = 0.5

func glitches(frames: [Frame], down: Double, captureEnd: Double) -> Glitches? {
  let sorted = frames.sorted { $0.t < $1.t }
  let before = sorted.filter { $0.t < down }
  let after = sorted.filter { $0.t >= down && $0.t <= captureEnd }
  guard let reference = Spread(before.compactMap(\.mean))?.median else { return nil }

  var darkFrames = 0
  var longestDark = 0.0
  var darkSince: Double?
  for (i, f) in after.enumerated() {
    let dark = f.mean.map { $0 < darkFraction * reference } ?? false
    if dark {
      darkFrames += 1
      if darkSince == nil { darkSince = f.t }
    }
    if let since = darkSince, !dark || i == after.count - 1 {
      // A frame stays on screen until the next one replaces it.
      let end = dark ? captureEnd : f.t
      longestDark = max(longestDark, end - since)
      darkSince = nil
    }
  }

  let means = ([before.last].compactMap { $0 } + after).compactMap(\.mean)
  let largestJump = zip(means, means.dropFirst()).map { abs($1 - $0) }.max() ?? 0

  let during = after.compactMap(\.occupancy)
  return Glitches(
    darkFrames: darkFrames, longestDark: longestDark, largestJump: largestJump,
    stillOccupancy: Spread(before.compactMap(\.occupancy))?.median,
    minOccupancy: during.min(), maxOccupancy: during.max())
}

public let defaultQuietWindow = 0.5

/// Reads one run. A frame counts as changed when its score exceeds the timeline's threshold.
public func analyse(_ timeline: RunTimeline, quietWindow: Double = defaultQuietWindow) -> RunResult {
  let changes = timeline.frames.filter { $0.score > timeline.threshold }.map(\.t).sorted()
  let drags = timeline.events.filter { $0.kind == .drag }.map(\.t).sorted()

  var firstChange: Double?
  var fps = 0.0
  var longestStall = 0.0
  if let first = drags.first, let last = drags.last {
    firstChange = firstIndex(in: changes, after: first).map { changes[$0] - first }
    let inDrag = changes.filter { $0 > first && $0 <= last }
    if last > first { fps = Double(inDrag.count) / (last - first) }
    longestStall = zip(inDrag, inDrag.dropFirst()).map { $1 - $0 }.max() ?? 0
  }

  let up = timeline.events.last { $0.kind == .up }?.t ?? drags.last ?? 0
  let down = timeline.events.first { $0.kind == .down }?.t ?? drags.first ?? 0
  return RunResult(
    firstChange: firstChange,
    settle: settle(changes: changes, up: up, captureEnd: timeline.captureEnd, quietWindow: quietWindow),
    fps: fps, longestStall: longestStall,
    glitches: glitches(frames: timeline.frames, down: down, captureEnd: timeline.captureEnd))
}

/// The first change after the up whose next change is at least a quiet window away. A soft
/// preview followed by a sharp render is two changes close together, so it settles on the sharp one.
func settle(changes: [Double], up: Double, captureEnd: Double, quietWindow: Double) -> Settle {
  guard let start = firstIndex(in: changes, after: up) else {
    return captureEnd - up >= quietWindow ? .settled(latency: 0) : .unsettled
  }
  for i in start..<changes.count {
    let nextQuietEnd = i + 1 < changes.count ? changes[i + 1] : captureEnd
    if nextQuietEnd - changes[i] >= quietWindow {
      return .settled(latency: changes[i] - up)
    }
  }
  return .unsettled
}

private func firstIndex(in sorted: [Double], after t: Double) -> Int? {
  var lo = 0
  var hi = sorted.count
  while lo < hi {
    let mid = (lo + hi) / 2
    if sorted[mid] > t { hi = mid } else { lo = mid + 1 }
  }
  return lo < sorted.count ? lo : nil
}

/// Change threshold from frames captured with the photo held still: anything at or below twice the
/// noisiest still frame is noise. A still image on screen usually captures with zero difference,
/// so the floor sets the real threshold.
public enum NoiseFloor {
  public static let minimumThreshold = 0.01
  public static let multiplier = 2.0

  public static func threshold(stillScores: [Double]) -> Double {
    max(minimumThreshold, (stillScores.max() ?? 0) * multiplier)
  }
}
