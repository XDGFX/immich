import CoreGraphics

/// Runs alternate direction: a run leaves the thumb at the far end, so the next one starts there.
public enum DragDirection: String, Sendable {
  case forward, reverse

  public static func forRun(_ index: Int) -> DragDirection {
    index % 2 == 0 ? .forward : .reverse
  }
}

public struct PlannedEvent: Equatable, Sendable {
  /// Seconds after the mouse-down.
  public var offset: Double
  public var kind: InputKind
  public var point: CGPoint
}

/// Time between mouse-down and the first move, so anything the press itself redraws (a slider
/// that jumps to the click) is over before the timed first move.
public let defaultHoldAfterDown = 0.3

/// Mouse-down at `from`, a hold, then `duration × rate` evenly spaced moves reaching `to`, then
/// mouse-up one interval after the last move.
public func dragPlan(
  from: CGPoint, to: CGPoint, duration: Double, rate: Double, hold: Double = defaultHoldAfterDown
) -> [PlannedEvent] {
  let interval = 1 / rate
  let moves = max(1, Int((duration * rate).rounded()))
  var plan = [PlannedEvent(offset: 0, kind: .down, point: from)]
  for i in 1...moves {
    let f = Double(i) / Double(moves)
    let p = CGPoint(x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f)
    plan.append(PlannedEvent(offset: hold + Double(i - 1) * interval, kind: .drag, point: p))
  }
  plan.append(PlannedEvent(offset: hold + Double(moves) * interval, kind: .up, point: to))
  return plan
}
