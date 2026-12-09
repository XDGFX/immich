import CoreGraphics

/// Times are seconds on the host clock (`mach_absolute_time`), shared by input events and frames.
public enum InputKind: String, Sendable {
  case down, drag, up
}

public struct InputEvent: Equatable, Sendable {
  public var t: Double
  public var kind: InputKind
  public var point: CGPoint

  public init(t: Double, kind: InputKind, point: CGPoint) {
    self.t = t
    self.kind = kind
    self.point = point
  }
}

/// One captured frame of the photo region. `score` is its difference from the previous frame.
public struct Frame: Equatable, Sendable {
  public var t: Double
  public var score: Double
  /// Mean luma of the region, in 8-bit levels; nil in timelines from before it was recorded.
  public var mean: Double?
  /// The photo's bounding box as a share of the region; nil when the region's edge isn't plain
  /// background to measure against.
  public var occupancy: Double?

  public init(t: Double, score: Double, mean: Double? = nil, occupancy: Double? = nil) {
    self.t = t
    self.score = score
    self.mean = mean
    self.occupancy = occupancy
  }
}

/// A run's raw record: what was posted, what was captured, and the threshold used to read it.
public struct RunTimeline: Equatable, Sendable {
  public var run: Int
  public var direction: DragDirection
  public var threshold: Double
  public var events: [InputEvent]
  public var frames: [Frame]
  /// When capture stopped for this run; bounds the settle quiet window.
  public var captureEnd: Double

  public init(
    run: Int, direction: DragDirection, threshold: Double, events: [InputEvent], frames: [Frame],
    captureEnd: Double
  ) {
    self.run = run
    self.direction = direction
    self.threshold = threshold
    self.events = events
    self.frames = frames
    self.captureEnd = captureEnd
  }
}
