import CoreGraphics
import Darwin
import Foundation
import LatencyCore

/// Posts a planned drag at the HID tap, where the target app sees it as real, trusted input.
/// Deadlines are absolute (`mach_wait_until`), so lateness on one event doesn't shift the rest.
struct EventPoster {
  /// The cursor may sit this far from where we last put it before we decide the user moved it.
  static let userMoveTolerance: CGFloat = 4

  let source = CGEventSource(stateID: .hidSystemState)
  let abort: AbortFlag

  func perform(_ plan: [PlannedEvent]) throws -> [InputEvent] {
    guard let first = plan.first else { return [] }
    if abort.isRaised { throw ProbeError("stopped") }
    pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0)

    post(.mouseMoved, at: first.point)
    // Let hover effects finish before the timed part.
    mach_wait_until(mach_absolute_time() + HostClock.ticks(0.15))

    let start = mach_absolute_time() + HostClock.ticks(0.005)
    var last = first.point
    var events: [InputEvent] = []
    var buttonDown = false
    for step in plan {
      mach_wait_until(start + HostClock.ticks(step.offset))
      if abort.isRaised || userMoved(from: last) {
        if buttonDown { post(.leftMouseUp, at: currentLocation() ?? last) }
        throw ProbeError(abort.isRaised ? "stopped" : "the mouse moved during the drag, so the run stopped")
      }
      let type: CGEventType =
        switch step.kind {
        case .down: .leftMouseDown
        case .drag: .leftMouseDragged
        case .up: .leftMouseUp
        }
      let t = HostClock.now()
      post(type, at: step.point)
      buttonDown = step.kind != .up
      last = step.point
      events.append(InputEvent(t: t, kind: step.kind, point: step.point))
    }
    return events
  }

  private func post(_ type: CGEventType, at point: CGPoint) {
    guard let event = CGEvent(
      mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: .left)
    else { return }
    if type == .leftMouseDown || type == .leftMouseUp || type == .leftMouseDragged {
      event.setIntegerValueField(.mouseEventClickState, value: 1)
    }
    event.post(tap: .cghidEventTap)
  }

  private func currentLocation() -> CGPoint? { CGEvent(source: nil)?.location }

  private func userMoved(from expected: CGPoint) -> Bool {
    guard let now = currentLocation() else { return false }
    return hypot(now.x - expected.x, now.y - expected.y) > Self.userMoveTolerance
  }
}
