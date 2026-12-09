import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import LatencyCore

let usage = """
  latency-probe: measure a photo editor's slider latency from outside, by screen capture.

  Run it through tools/latency-probe/latency-probe, which launches LatencyProbe.app so the
  permissions belong to that app rather than to your terminal.

    permissions                      show, and ask for, Screen Recording and Accessibility
    calibrate --app <name>           hover the slider's ends and the photo's corners; saves a profile
    run --app <name> [options]       drag the slider N times and report
    report <run directory> [--quiet <s>]   re-read a run's timelines

  --app is fotufilm or zen, or any name with --bundle <bundle id>.

  run options:
    --runs <n>        runs, alternating direction (default 10)
    --drag <s>        drag duration (default 1.5)
    --rate <n>        moves a second (default 60)
    --quiet <s>       quiet window that counts as settled (default 0.5)
    --timeout <s>     longest wait for settle after mouse-up (default 5)
    --step <px>       sample every nth pixel when diffing (default 4)
    --hz <n>          capture rate, if the display's can't be read
    --out <dir>       output directory (default ~/.cache/immich-spec-27/latency/<app>/<time>)

  """

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data("latency-probe: \(message)\n".utf8))
  exit(1)
}

var args = Array(CommandLine.arguments.dropFirst())

func take(_ flag: String) -> String? {
  guard let i = args.firstIndex(of: flag) else { return nil }
  guard i + 1 < args.count else { fail("\(flag) needs a value") }
  let value = args[i + 1]
  args.removeSubrange(i...(i + 1))
  return value
}

func number(_ flag: String) -> Double? {
  guard let value = take(flag) else { return nil }
  guard let n = Double(value) else { fail("\(flag) needs a number") }
  return n
}

// The wrapper script stops us by this PID on Ctrl-C, since `open` doesn't forward signals.
if let pidFile = take("--pid-file") {
  try? String(getpid()).write(toFile: pidFile, atomically: true, encoding: .utf8)
}

let abort = AbortFlag()
abort.installSignalHandlers()

// Connects to the window server before any CoreGraphics call, which otherwise asserts
// (CGS_REQUIRE_INIT); accessory keeps it out of the Dock.
_ = NSApplication.shared
NSApp.setActivationPolicy(.accessory)

guard let command = args.first else {
  print(usage)
  exit(0)
}
args.removeFirst()

func noMoreArguments() {
  if !args.isEmpty { fail("unexpected arguments: \(args.joined(separator: " "))") }
}

func appNameAndBundle() -> (String, String) {
  guard let name = take("--app") else { fail("--app is required") }
  guard let bundle = take("--bundle") ?? knownApps[name] else {
    fail("unknown app \(name); pass --bundle <bundle id>")
  }
  return (name, bundle)
}

do {
  switch command {
  case "permissions":
    let screen = CGPreflightScreenCaptureAccess()
    let ax = AXIsProcessTrusted()
    print("Screen Recording: \(screen ? "granted" : "not granted")")
    print("Accessibility:    \(ax ? "granted" : "not granted")")
    if !screen { _ = CGRequestScreenCaptureAccess() }
    if !ax {
      let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
      _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
    }
    if !(screen && ax) {
      print("\nTurn LatencyProbe on in System Settings → Privacy & Security, then run this again.")
    }
  case "calibrate":
    let (name, bundle) = appNameAndBundle()
    noMoreArguments()
    try calibrate(name: name, bundleID: bundle)
  case "run":
    let (name, _) = appNameAndBundle()
    var o = RunOptions()
    if let v = number("--runs") { o.runs = Int(v) }
    if let v = number("--drag") { o.drag = v }
    if let v = number("--rate") { o.rate = v }
    if let v = number("--quiet") { o.quiet = v }
    if let v = number("--timeout") { o.timeout = v }
    if let v = number("--step") { o.step = max(1, Int(v)) }
    o.hz = number("--hz")
    o.out = take("--out").map { URL(fileURLWithPath: $0) }
    noMoreArguments()
    try await run(profileName: name, options: o, abort: abort)
  case "report":
    let quiet = number("--quiet") ?? defaultQuietWindow
    guard let dir = args.first else { fail("report needs a run directory") }
    try report(dir: URL(fileURLWithPath: dir), quiet: quiet)
  case "help", "--help", "-h":
    print(usage)
  default:
    fail("unknown command \(command)\n\n\(usage)")
  }
} catch {
  fail("\(error)")
}
