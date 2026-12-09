import CoreGraphics
import LatencyCore

/// Down at 0, a drag from 0.3 s, up at 1 s, capture to 2 s. One still frame before the down, then
/// a frame every 1/60 s from 0.3 s to 1.5 s; `mean(t)` and `occupancy(t)` give each frame's values.
private func run(
  stillMean: Double = 120, stillOccupancy: Double? = nil,
  mean: (Double) -> Double = { _ in 120 }, occupancy: (Double) -> Double? = { _ in nil }
) -> RunTimeline {
  let events = [
    InputEvent(t: 0, kind: .down, point: .zero),
    InputEvent(t: 0.3, kind: .drag, point: CGPoint(x: 10, y: 0)),
    InputEvent(t: 1, kind: .up, point: CGPoint(x: 10, y: 0)),
  ]
  var frames = [Frame(t: -0.5, score: 0, mean: stillMean, occupancy: stillOccupancy)]
  frames += (18...90).map { k in
    let t = Double(k) / 60
    return Frame(t: t, score: 1, mean: mean(t), occupancy: occupancy(t))
  }
  return RunTimeline(run: 1, direction: .forward, threshold: 0.01, events: events, frames: frames, captureEnd: 2)
}

private func near(_ a: Double?, _ b: Double) -> Bool { a.map { abs($0 - b) < 1e-9 } ?? false }

struct DarkFrames {
  func aBlackFrameMidDragIsCountedWithHowLongItShowed() {
    let black = 36.0 / 60
    let g = analyse(run(mean: { abs($0 - black) < 1e-9 ? 0 : 120 })).glitches!
    expect(g.darkFrames == 1)
    expect(near(g.longestDark, 1.0 / 60))
  }

  func aFrameJustAboveTheDarkLineIsNotDark() {
    let g = analyse(run(mean: { _ in 120 * darkFraction + 1 })).glitches!
    expect(g.darkFrames == 0)
  }

  func darkUntilCaptureEndsLastsUntilCaptureEnds() {
    let g = analyse(run(mean: { $0 >= 1.2 - 1e-9 ? 10 : 120 })).glitches!
    expect(g.darkFrames == 19)
    expect(near(g.longestDark, 2 - 1.2))
  }

  func aTimelineWithoutStillLumaHasNoGlitches() {
    var tl = run()
    tl.frames[0].mean = nil
    expect(analyse(tl).glitches == nil)
  }
}

struct Flicker {
  func aOneFrameFlickerIsTheLargestJump() {
    // Mean rises 0.1 levels a frame, as a slider drag would move it; one frame is 40 brighter.
    let flash = 48.0 / 60
    let g = analyse(run(mean: { t in 120 + t * 6 + (abs(t - flash) < 1e-9 ? 40 : 0) })).glitches!
    expect(abs(g.largestJump - 40.1) < 1e-6)
    expect(g.darkFrames == 0)
  }
}

struct PhotoSize {
  /// A 200 × 200 region of plain stage at 30, with a textured photo of `w` × `h` centred in it.
  static func frame(w: Int, h: Int, shadows: Bool = false) -> LumaGrid {
    let image = grey(width: 200, height: 200) { x, y in
      let inside = abs(2 * x - 199) < w && abs(2 * y - 199) < h
      guard inside else { return 30 }
      if shadows, (x + y) % 3 == 0 { return 30 }
      return UInt8(100 + (x * 7 + y * 13) % 100)
    }
    return grid(image, width: 200, height: 200, step: 1)
  }

  func readsTheStageFromAPlainEdge() {
    expect(Self.frame(w: 160, h: 140).edgeBackground == 30)
  }

  func aRegionDrawnTightToThePhotoHasNoBackground() {
    expect(Self.frame(w: 200, h: 200).edgeBackground == nil)
  }

  func measuresTheBoxNotThePixels() {
    let full = Self.frame(w: 160, h: 140).occupancy(background: 30)
    expect(near(full, 160.0 * 140 / 40_000))
    // Shadows that match the stage don't make the photo smaller.
    expect(near(Self.frame(w: 160, h: 140, shadows: true).occupancy(background: 30), full))
    // 140 × 112 is 70% of 160 × 140.
    expect(near(Self.frame(w: 140, h: 112).occupancy(background: 30) / full, 0.7))
  }

  func aPhotoThatShrinksTo70PercentAndReturnsShowsInTheSummary() {
    let still = Self.frame(w: 160, h: 140).occupancy(background: 30)
    let shrunk = Self.frame(w: 140, h: 112).occupancy(background: 30)
    let tl = run(stillOccupancy: still, occupancy: { (0.5...0.7).contains($0) ? shrunk : still })
    let s = summarise([analyse(tl)])
    expect(near(s.smallestPhoto?.median, 0.7))
    expect(near(s.largestPhoto?.median, 1))
  }

  func excludedSamplesStayOutOfTheMean() {
    let readout = PixelRect(x: 0, y: 0, width: 20, height: 10)
    let plain = grid(grey(width: 64, height: 40) { _, _ in 80 }, width: 64, height: 40, step: 1)
    let withReadout = grid(
      grey(width: 64, height: 40) { x, y in x < 20 && y < 10 ? 255 : 80 }, width: 64, height: 40, step: 1,
      exclude: [readout])
    expect(withReadout.mean == plain.mean)
  }
}
