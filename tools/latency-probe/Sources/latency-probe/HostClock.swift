import Darwin
import Foundation

/// `mach_absolute_time`, the clock ScreenCaptureKit stamps frames with, in seconds.
enum HostClock {
  private static let timebase: mach_timebase_info_data_t = {
    var tb = mach_timebase_info_data_t()
    mach_timebase_info(&tb)
    return tb
  }()

  static func seconds(_ ticks: UInt64) -> Double {
    Double(ticks) * Double(timebase.numer) / Double(timebase.denom) / 1e9
  }

  static func ticks(_ seconds: Double) -> UInt64 {
    UInt64(seconds * 1e9 * Double(timebase.denom) / Double(timebase.numer))
  }

  static func now() -> Double { seconds(mach_absolute_time()) }
}

/// Set by SIGINT or SIGTERM; the drag loop and the runner check it.
final class AbortFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var raised = false
  private var sources: [DispatchSourceSignal] = []

  var isRaised: Bool { lock.withLock { raised } }

  func raise() { lock.withLock { raised = true } }

  func installSignalHandlers() {
    for sig in [SIGINT, SIGTERM] {
      signal(sig, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: sig, queue: .global(qos: .userInteractive))
      source.setEventHandler { [weak self] in
        FileHandle.standardError.write(Data("\nstopping: releasing the mouse\n".utf8))
        self?.raise()
        // A drag releases the mouse within one event; anything else (a prompt) just ends.
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) { exit(130) }
      }
      source.resume()
      sources.append(source)
    }
  }
}

struct ProbeError: Error, CustomStringConvertible {
  var description: String
  init(_ description: String) { self.description = description }
}
