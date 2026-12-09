import CoreGraphics
import Foundation

/// Each figure has one value per run.
public struct Summary: Equatable, Sendable {
  public var firstChange: Spread?
  public var settle: Spread?
  public var fps: Spread?
  public var longestStall: Spread?
  public var darkFrames: Spread?
  public var longestDark: Spread?
  public var largestJump: Spread?
  /// Smallest and largest photo bounding box during a run, as a share of the still one.
  public var smallestPhoto: Spread?
  public var largestPhoto: Spread?
  public var runsWithNoChange: Int
  public var unsettledRuns: Int
  public var runs: Int
}

public func summarise(_ results: [RunResult]) -> Summary {
  let settled: [Double] = results.compactMap {
    if case .settled(let latency) = $0.settle { return latency }
    return nil
  }
  let first = results.compactMap(\.firstChange)
  let g = results.compactMap(\.glitches)
  func relative(_ during: (Glitches) -> Double?) -> Spread? {
    Spread(g.compactMap { x in
      guard let still = x.stillOccupancy, still > 0, let d = during(x) else { return nil }
      return d / still
    })
  }
  return Summary(
    firstChange: Spread(first),
    settle: Spread(settled),
    fps: Spread(results.map(\.fps)),
    longestStall: Spread(results.map(\.longestStall)),
    darkFrames: Spread(g.map { Double($0.darkFrames) }),
    longestDark: Spread(g.map(\.longestDark)),
    largestJump: Spread(g.map(\.largestJump)),
    smallestPhoto: relative(\.minOccupancy),
    largestPhoto: relative(\.maxOccupancy),
    runsWithNoChange: results.count - first.count,
    unsettledRuns: results.count - settled.count,
    runs: results.count)
}

public func formatSummary(_ s: Summary, header: String, refreshHz: Double?) -> String {
  func ms(_ v: Double) -> String { String(format: "%8.1f", v * 1000) }
  func f(_ v: Double) -> String { String(format: "%8.1f", v) }
  func pct(_ v: Double) -> String { String(format: "%8.1f", v * 100) }
  func row(_ label: String, _ spread: Spread?, _ fmt: (Double) -> String) -> String {
    guard let x = spread else { return label.padding(toLength: 38, withPad: " ", startingAt: 0) + "no data" }
    return label.padding(toLength: 38, withPad: " ", startingAt: 0)
      + [x.median, x.p90, x.max, x.min].map(fmt).joined() + "   n=\(x.count)"
  }
  var lines = [header, ""]
  lines.append("".padding(toLength: 38, withPad: " ", startingAt: 0) + "  median     p90     max     min")
  lines.append(row("input → first change (ms)", s.firstChange, ms))
  lines.append(row("input → settled (ms, from mouse-up)", s.settle, ms))
  lines.append(row("frames per second during drag", s.fps, f))
  lines.append(row("longest stall during drag (ms)", s.longestStall, ms))
  lines.append("")
  lines.append("from mouse-down to the end of the settle:")
  lines.append(row("dark frames (count)", s.darkFrames, f))
  lines.append(row("longest dark run (ms)", s.longestDark, ms))
  lines.append(row("largest frame-to-frame luma jump", s.largestJump, f))
  lines.append(row("smallest photo (% of still size)", s.smallestPhoto, pct))
  lines.append(row("largest photo (% of still size)", s.largestPhoto, pct))
  lines.append("")
  lines.append(String(
    format: "dark: mean luma below %.0f%% of the still frames' median. Luma jump in 8-bit levels.",
    darkFraction * 100))
  if s.smallestPhoto == nil {
    lines.append(
      "photo size: no data. The region's edge isn't plain background (see RUN.md, step 5), or the timeline predates it.")
  }
  lines.append("runs where the photo never changed: \(s.runsWithNoChange) of \(s.runs)")
  lines.append("runs that never settled: \(s.unsettledRuns) of \(s.runs)")
  if let hz = refreshHz, hz > 0 {
    lines.append(
      String(format: "capture stamps lag the display by up to one refresh: ±%.1f ms at %.0f Hz", 1000 / hz, hz))
  }
  return lines.joined(separator: "\n") + "\n"
}

// MARK: - CSV timeline

public enum TimelineCSV {
  public static let columns = "t_ms,kind,x,y,score,changed,mean,occupancy"
  /// Timelines written before mean luma and occupancy were recorded.
  public static let columnsV1 = "t_ms,kind,x,y,score,changed"

  /// Times are milliseconds after the mouse-down, so still frames before it are negative.
  public static func write(_ tl: RunTimeline) -> String {
    let t0 = tl.events.first?.t ?? tl.frames.first?.t ?? 0
    func ms(_ t: Double) -> String { String(format: "%.3f", (t - t0) * 1000) }
    var rows: [(Double, String)] = []
    for e in tl.events {
      rows.append((e.t, "\(ms(e.t)),\(e.kind.rawValue),\(e.point.x),\(e.point.y),,,,"))
    }
    for f in tl.frames {
      let changed = f.score > tl.threshold ? 1 : 0
      let mean = f.mean.map { String(format: "%.3f", $0) } ?? ""
      let occupancy = f.occupancy.map { String(format: "%.4f", $0) } ?? ""
      rows.append((f.t, "\(ms(f.t)),frame,,,\(String(format: "%.4f", f.score)),\(changed),\(mean),\(occupancy)"))
    }
    // Stable sort keeps an event ahead of a frame with the same stamp.
    let body = rows.enumerated().sorted { ($0.element.0, $0.offset) < ($1.element.0, $1.offset) }
      .map(\.element.1)
    let meta = String(
      format: "# run=%d,direction=%@,threshold=%.6f,capture_end_ms=%@", tl.run, tl.direction.rawValue,
      tl.threshold, ms(tl.captureEnd))
    return ([meta, columns] + body).joined(separator: "\n") + "\n"
  }

  public struct ParseError: Error, CustomStringConvertible {
    public var description: String
  }

  public static func read(_ text: String) throws -> RunTimeline {
    var lines = text.split(separator: "\n", omittingEmptySubsequences: true).map(String.init)
    guard lines.count >= 2, lines[0].hasPrefix("# "), lines[1] == columns || lines[1] == columnsV1 else {
      throw ParseError(description: "not a latency-probe timeline")
    }
    let width = lines[1].split(separator: ",").count
    var meta: [String: String] = [:]
    for pair in lines[0].dropFirst(2).split(separator: ",") {
      let kv = pair.split(separator: "=", maxSplits: 1).map(String.init)
      if kv.count == 2 { meta[kv[0]] = kv[1] }
    }
    guard let run = meta["run"].flatMap(Int.init),
      let direction = meta["direction"].flatMap(DragDirection.init(rawValue:)),
      let threshold = meta["threshold"].flatMap(Double.init),
      let end = meta["capture_end_ms"].flatMap(Double.init)
    else { throw ParseError(description: "bad header: \(lines[0])") }
    lines.removeFirst(2)

    var events: [InputEvent] = []
    var frames: [Frame] = []
    for line in lines {
      let c = line.split(separator: ",", omittingEmptySubsequences: false).map(String.init)
      guard c.count == width, let t = Double(c[0]).map({ $0 / 1000 }) else {
        throw ParseError(description: "bad row: \(line)")
      }
      if c[1] == "frame" {
        guard let score = Double(c[4]) else { throw ParseError(description: "bad row: \(line)") }
        let mean = width > 6 ? Double(c[6]) : nil
        let occupancy = width > 7 ? Double(c[7]) : nil
        frames.append(Frame(t: t, score: score, mean: mean, occupancy: occupancy))
      } else if let kind = InputKind(rawValue: c[1]), let x = Double(c[2]), let y = Double(c[3]) {
        events.append(InputEvent(t: t, kind: kind, point: CGPoint(x: x, y: y)))
      } else {
        throw ParseError(description: "bad row: \(line)")
      }
    }
    return RunTimeline(
      run: run, direction: direction, threshold: threshold, events: events, frames: frames,
      captureEnd: end / 1000)
  }
}
