import AppKit
import CoreGraphics
import Foundation
import LatencyCore

/// Asks Cal to hover each point and press Enter in the terminal. Hovering, rather than clicking,
/// leaves the slider where it is. Needs no permissions.
func calibrate(name: String, bundleID: String) throws {
  guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first else {
    throw ProbeError("\(bundleID) isn't running. Open it with the photo at fit, then calibrate.")
  }
  print("Calibrating \(name) (\(bundleID)). Keep this terminal clear of the slider and the photo.")
  print("For each step: hover the mouse, don't click, then press Enter here.\n")

  func point(_ prompt: String) throws -> CGPoint {
    print("  \(prompt)", terminator: " ")
    guard readLine() != nil else { throw ProbeError("no terminal input; run through the latency-probe script") }
    guard let p = CGEvent(source: nil)?.location else { throw ProbeError("can't read the mouse position") }
    print("    → \(Int(p.x)), \(Int(p.y))")
    return p
  }

  let start = try point("1/4 Hover the centre of the slider's thumb, where it sits now.")
  let end = try point("2/4 Hover the point on the track where the drag should end.")
  let a = try point("3/4 Hover the photo's top-left corner.")
  let b = try point("4/4 Hover the photo's bottom-right corner.")
  let photo = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
  guard photo.width >= 32, photo.height >= 32 else { throw ProbeError("the photo area is too small: \(photo)") }
  if photo.contains(start) || photo.contains(end) {
    print("  warning: a slider end lies inside the photo area")
  }

  var exclude: [CGRect] = []
  while true {
    print("\n  Anything inside the photo that changes on its own, such as a readout you can't hide?")
    print("  Type y and Enter to mark one, or just Enter to finish.", terminator: " ")
    guard let answer = readLine(), answer.lowercased().hasPrefix("y") else { break }
    let c = try point("Hover its top-left corner.")
    let d = try point("Hover its bottom-right corner.")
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
