import AppKit
import CoreGraphics
import Foundation
import LatencyCore

/// Takes each point where the mouse comes to rest, so Cal can switch to the app and hover without
/// coming back to the terminal. Hovering, rather than clicking, leaves the slider where it is.
/// Needs no permissions.
func calibrate(name: String, bundleID: String) throws {
  guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first else {
    throw ProbeError("\(bundleID) isn't running. Open it with the photo at fit, then calibrate.")
  }
  print("Calibrating \(name) (\(bundleID)).")
  print("Switch to the app now. For each point, hover (don't click) and keep still for")
  print("\(restSeconds) s until it chimes. The four points, in order:")
  print("  1. the centre of the slider's thumb, where it sits now")
  print("  2. the point on the track where the drag should end")
  print("  3. the photo's top-left corner")
  print("  4. the photo's bottom-right corner\n")

  var last = try mouse()
  func point(_ label: String) throws -> CGPoint {
    let p = try restingPoint(awayFrom: last)
    last = p
    chime()
    print("  \(label) → \(Int(p.x)), \(Int(p.y))")
    return p
  }

  let start = try point("1/4 slider thumb")
  let end = try point("2/4 drag end")
  let a = try point("3/4 photo top-left")
  let b = try point("4/4 photo bottom-right")
  chime()
  let photo = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
  guard photo.width >= 32, photo.height >= 32 else { throw ProbeError("the photo area is too small: \(photo)") }
  if photo.contains(start) || photo.contains(end) {
    print("  warning: a slider end lies inside the photo area")
  }

  var exclude: [CGRect] = []
  while true {
    print("\n  Back in this terminal: anything inside the photo that changes on its own, such as a")
    print("  readout you can't hide? Type y and Enter to mark one, or just Enter to finish.", terminator: " ")
    guard let answer = readLine(), answer.lowercased().hasPrefix("y") else { break }
    print("  Hover its top-left corner, then its bottom-right, keeping still at each until it chimes.")
    last = try mouse()
    let c = try point("its top-left")
    let d = try point("its bottom-right")
    exclude.append(CGRect(x: min(c.x, d.x), y: min(c.y, d.y), width: abs(d.x - c.x), height: abs(d.y - c.y)))
  }

  guard let window = windowFrame(pid: app.processIdentifier, containing: photo) else {
    throw ProbeError("no on-screen window of \(bundleID) contains the photo area")
  }
  let profile = Profile(
    name: name, bundleID: bundleID, sliderStart: start, sliderEnd: end, photo: photo, exclude: exclude,
    window: window)
  let url = profileURL(name)
  try profile.save(to: url)
  print("\nSaved \(url.path)")
  print("Don't move or resize the window from here on; a run checks it.")
}

let restSeconds = 1.5

func mouse() throws -> CGPoint {
  guard let p = CGEvent(source: nil)?.location else { throw ProbeError("can't read the mouse position") }
  return p
}

/// The first place the mouse rests for `restSeconds` within 3 points, at least 20 points from
/// `previous`, so the last point taken, or where the mouse started, isn't taken again.
func restingPoint(awayFrom previous: CGPoint) throws -> CGPoint {
  var anchor = try mouse()
  var since = Date()
  while true {
    Thread.sleep(forTimeInterval: 0.05)
    let p = try mouse()
    if hypot(p.x - anchor.x, p.y - anchor.y) > 3 {
      anchor = p
      since = Date()
    } else if Date().timeIntervalSince(since) >= restSeconds,
      hypot(anchor.x - previous.x, anchor.y - previous.y) >= 20
    {
      return anchor
    }
  }
}

func chime() {
  let sound = Process()
  sound.executableURL = URL(fileURLWithPath: "/usr/bin/afplay")
  sound.arguments = ["/System/Library/Sounds/Tink.aiff"]
  try? sound.run()
}

/// Window bounds are readable without Screen Recording; only titles are withheld.
func windowFrame(pid: pid_t, containing rect: CGRect) -> CGRect? {
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
  let infos = (list as? [[String: Any]]) ?? []
  return infos.compactMap { info -> CGRect? in
    guard (info[kCGWindowOwnerPID as String] as? Int).map(pid_t.init) == pid,
      (info[kCGWindowLayer as String] as? Int) == 0,
      let bounds = info[kCGWindowBounds as String] as? NSDictionary,
      let frame = CGRect(dictionaryRepresentation: bounds),
      frame.contains(rect)
    else { return nil }
    return frame
  }.max { $0.width * $0.height < $1.width * $1.height }
}

func profileURL(_ name: String) -> URL {
  outputRoot().appendingPathComponent(name).appendingPathComponent("profile.json")
}
