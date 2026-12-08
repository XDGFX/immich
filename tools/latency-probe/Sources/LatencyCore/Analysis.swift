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

  public init(firstChange: Double?, settle: Settle, fps: Double, longestStall: Double) {
    self.firstChange = firstChange
    self.settle = settle
    self.fps = fps
    self.longestStall = longestStall
  }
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
  return RunResult(
    firstChange: firstChange,
    settle: settle(changes: changes, up: up, captureEnd: timeline.captureEnd, quietWindow: quietWindow),
    fps: fps, longestStall: longestStall)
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
