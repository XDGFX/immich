import CoreGraphics
import LatencyCore

struct DragPlans {
  func holdsAfterTheDownThenMovesSteadilyToTheEnd() {
    let from = CGPoint(x: 100, y: 500)
    let to = CGPoint(x: 400, y: 500)
    let plan = dragPlan(from: from, to: to, duration: 1.5, rate: 60)
    let drags = plan.filter { $0.kind == .drag }
    expect(drags.count == 90)
    expect(plan.first?.offset == 0 && plan.first?.kind == .down && plan.first?.point == from)
    expect(drags.first?.offset == defaultHoldAfterDown)
    expect(drags.first?.point != from)
    expect(drags.last?.point == to)
    expect(plan.last?.kind == .up)
    for (a, b) in zip(plan.dropFirst(), plan.dropFirst(2)) {
      expect(abs(b.offset - a.offset - 1.0 / 60) < 1e-12)
    }
  }

  func runsAlternateDirection() {
    expect((0..<4).map(DragDirection.forRun) == [.forward, .reverse, .forward, .reverse])
  }
}

/// A BGRA buffer of grey pixels, `value(x, y)`, with padding at the end of each row.
func grey(width: Int, height: Int, _ value: (Int, Int) -> UInt8) -> (bytes: [UInt8], bytesPerRow: Int) {
  let bytesPerRow = width * 4 + 16
  var bytes = [UInt8](repeating: 0, count: bytesPerRow * height)
  for y in 0..<height {
    for x in 0..<width {
      let v = value(x, y)
      let o = y * bytesPerRow + x * 4
      bytes[o] = v
      bytes[o + 1] = v
      bytes[o + 2] = v
      bytes[o + 3] = 255
    }
  }
  return (bytes, bytesPerRow)
}

func grid(_ image: (bytes: [UInt8], bytesPerRow: Int), width: Int, height: Int, step: Int, exclude: [PixelRect] = [])
  -> LumaGrid
{
  image.bytes.withUnsafeBytes {
    LumaGrid(bgra: $0, width: width, height: height, bytesPerRow: image.bytesPerRow, step: step, exclude: exclude)
  }
}

struct FrameDifference {
  func sharpeningASoftPreviewIsAChange() {
    // Sharp: fine stripes of 100 and 140. Soft: the same area blurred flat to 120.
    let w = 120, h = 80, step = 4
    let sharp = grey(width: w, height: h) { x, _ in x % 3 == 0 ? 100 : 140 }
    let soft = grey(width: w, height: h) { _, _ in 120 }
    let d = grid(sharp, width: w, height: h, step: step).difference(from: grid(soft, width: w, height: h, step: step))
    expect(d == 20)
  }

  func aStillFrameScoresZero() {
    let image = grey(width: 64, height: 40) { x, y in UInt8((x * 7 + y * 3) % 256) }
    let a = grid(image, width: 64, height: 40, step: 2)
    expect(a.difference(from: a) == 0)
  }

  func changesInsideAnExcludedAreaDontCount() {
    let w = 64, h = 40
    let before = grey(width: w, height: h) { _, _ in 50 }
    // A readout in the top-left 16 × 8 pixels changes.
    let after = grey(width: w, height: h) { x, y in x < 16 && y < 8 ? 250 : 50 }
    let readout = PixelRect(x: 0, y: 0, width: 16, height: 8)
    let masked = grid(after, width: w, height: h, step: 1, exclude: [readout])
      .difference(from: grid(before, width: w, height: h, step: 1, exclude: [readout]))
    let unmasked = grid(after, width: w, height: h, step: 1).difference(from: grid(before, width: w, height: h, step: 1))
    expect(masked == 0)
    expect(unmasked > NoiseFloor.minimumThreshold)
  }

  func aResizedFrameCountsAsTotalChange() {
    let a = grid(grey(width: 64, height: 40) { _, _ in 0 }, width: 64, height: 40, step: 1)
    let b = grid(grey(width: 32, height: 40) { _, _ in 0 }, width: 32, height: 40, step: 1)
    expect(a.difference(from: b) == 255)
  }
}

struct Profiles {
  func mapsThePhotoIntoWindowPointsAndExclusionsIntoPixels() {
    let profile = Profile(
      name: "t", bundleID: "x", sliderStart: .zero, sliderEnd: .zero,
      photo: CGRect(x: 300, y: 200, width: 800, height: 600),
      exclude: [CGRect(x: 1000, y: 180, width: 150, height: 60)],
      window: CGRect(x: 100, y: 50, width: 1200, height: 900))
    expect(profile.photoInWindow == CGRect(x: 200, y: 150, width: 800, height: 600))
    // The readout overhangs the photo; only the overlap is excluded, at 2 pixels a point.
    expect(profile.excludedPixels(scale: 2) == [PixelRect(x: 1400, y: 0, width: 200, height: 80)])
  }
}

struct CSVTimelines {
  func aWrittenTimelineReadsBackToTheSameResult() throws {
    var events = [InputEvent(t: 10, kind: .down, point: CGPoint(x: 1, y: 2))]
    events += (1...6).map { InputEvent(t: 10 + Double($0) / 64, kind: .drag, point: CGPoint(x: Double($0), y: 2)) }
    events.append(InputEvent(t: 10 + 7.0 / 64, kind: .up, point: CGPoint(x: 6, y: 2)))
    let frames: [Frame] = (1...12).map { (k: Int) -> Frame in
      let occupancy: Double? = k % 2 == 0 ? 0.5 : nil
      return Frame(
        t: 10 + Double(k) / 64 + 1.0 / 128, score: k % 3 == 0 ? 0 : 1.5, mean: 100 + Double(k),
        occupancy: occupancy)
    }
    let tl = RunTimeline(run: 3, direction: .reverse, threshold: 0.02, events: events, frames: frames, captureEnd: 12)
    let result = analyse(tl)

    let back = try TimelineCSV.read(TimelineCSV.write(tl))
    expect(back.run == 3)
    expect(back.direction == .reverse)
    expect(back.threshold == 0.02)
    expect(back.events.map(\.kind) == tl.events.map(\.kind))
    let means: [Double?] = back.frames.map(\.mean)
    let occupancies: [Double?] = back.frames.map(\.occupancy)
    expect(means == frames.map(\.mean))
    expect(occupancies == frames.map(\.occupancy))
    let again = analyse(back)
    guard case .settled(let a) = again.settle, case .settled(let b) = result.settle else {
      return expect(false, "both should settle")
    }
    expect(abs(a - b) < 1e-6)
    expect(abs(again.firstChange! - result.firstChange!) < 1e-6)
    expect(abs(again.fps - result.fps) < 1e-3)
    expect(abs(again.longestStall - result.longestStall) < 1e-6)
  }

  func aTimelineWithoutLumaColumnsStillReads() throws {
    let v1 = """
      # run=1,direction=forward,threshold=0.010000,capture_end_ms=900.000
      \(TimelineCSV.columnsV1)
      0.000,down,100.0,500.0,,
      300.000,drag,103.3,500.0,,
      340.000,frame,,,1.2000,1
      316.667,up,103.3,500.0,,
      """
    let tl = try TimelineCSV.read(v1)
    expect(tl.events.count == 3)
    expect(tl.frames == [Frame(t: 0.34, score: 1.2)])
    expect(analyse(tl).glitches == nil)
  }
}
