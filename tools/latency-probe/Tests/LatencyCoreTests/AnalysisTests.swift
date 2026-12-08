import CoreGraphics
import LatencyCore

/// A synthetic run: drag events every 1/60 s from `t = 1/60`, mouse-up after the last one.
private func timeline(
  drags: Int = 90, frames: [Frame], threshold: Double = NoiseFloor.minimumThreshold, captureEnd: Double? = nil
) -> RunTimeline {
  var events = [InputEvent(t: 0, kind: .down, point: .zero)]
  for i in 1...drags {
    events.append(InputEvent(t: Double(i) / 60, kind: .drag, point: CGPoint(x: Double(i), y: 0)))
  }
  let up = Double(drags + 1) / 60
  events.append(InputEvent(t: up, kind: .up, point: CGPoint(x: Double(drags), y: 0)))
  return RunTimeline(
    run: 1, direction: .forward, threshold: threshold, events: events, frames: frames,
    captureEnd: captureEnd ?? up + 2)
}

private func changed(_ t: Double) -> Frame { Frame(t: t, score: 5) }

private func upTime(_ tl: RunTimeline) -> Double { tl.events.last!.t }

private func settledAfter(_ r: RunResult, _ expected: Double) -> Bool {
  guard case .settled(let latency) = r.settle else { return false }
  return abs(latency - expected) < 1e-9
}

struct FirstChange {
  func isTimedFromTheFirstMoveEvenWhenTheLagSpansSeveralMoves() {
    // Every move is answered 40 ms later, longer than the 16.7 ms between moves.
    let lag = 0.04
    var frames = (1...90).map { changed(Double($0) / 60 + lag) }
    // Below-threshold frames, as grain or dither would give, come earlier and must not count.
    frames += (1...90).map { Frame(t: Double($0) / 60 + 0.005, score: NoiseFloor.minimumThreshold / 2) }
    let r = analyse(timeline(frames: frames))
    expect(abs(r.firstChange! - lag) < 1e-9)
  }

  func ignoresWhatTheMouseDownRedrew() {
    // The press redraws at 5 ms (a slider jumping to the click); the first move is answered 30 ms later.
    let r = analyse(timeline(frames: [changed(0.005), changed(1.0 / 60 + 0.03)]))
    expect(abs(r.firstChange! - 0.03) < 1e-9)
  }

  func isNilWhenThePhotoNeverChanges() {
    let r = analyse(timeline(frames: [Frame(t: 0.5, score: 0)]))
    expect(r.firstChange == nil)
  }
}

struct SettleDetection {
  func softThenSharpSettlesOnTheSharpFrame() {
    let tl = timeline(frames: [])
    let up = upTime(tl)
    let sharpAfter = defaultQuietWindow / 2
    var t = tl
    t.frames = [changed(up + 0.03), changed(up + sharpAfter)]
    expect(settledAfter(analyse(t), sharpAfter))
  }

  func aChangeAfterAQuietWindowIsNotPartOfTheSettle() {
    var t = timeline(frames: [])
    let up = upTime(t)
    t.frames = [changed(up + 0.03), changed(up + 0.03 + defaultQuietWindow + 0.1)]
    expect(settledAfter(analyse(t), 0.03))
  }

  func stillChangingWhenCaptureEndsIsUnsettled() {
    var t = timeline(frames: [])
    let up = upTime(t)
    t.captureEnd = up + 1
    t.frames = stride(from: up + 0.02, to: up + 1, by: 0.1).map(changed)
    expect(analyse(t).settle == .unsettled)
  }

  func noChangeAfterMouseUpSettlesAtZero() {
    let t = timeline(frames: [changed(0.5)])
    expect(analyse(t).settle == .settled(latency: 0))
  }

  func noChangeButTooShortACaptureIsUnsettled() {
    var t = timeline(frames: [])
    t.captureEnd = upTime(t) + defaultQuietWindow / 2
    expect(analyse(t).settle == .unsettled)
  }
}

struct FramesPerSecond {
  /// Drags run from 1/60 s to 90/60 s.
  static let span = 89.0 / 60

  func countsChangedFramesBetweenFirstAndLastDrag() {
    // 30 changes a second at k/30, k = 1...44, all inside the drag; unchanged frames between.
    var frames = (1...44).map { changed(Double($0) / 30) }
    frames += (1...44).map { Frame(t: Double($0) / 30 + 1.0 / 60, score: 0) }
    let r = analyse(timeline(frames: frames))
    expect(abs(r.fps - 44 / Self.span) < 1e-9)
  }

  func aSliderThatDropsFramesShowsFewerFramesAndTheStall() {
    // Same as above, but frames 10...19 are dropped: a stall from 9/30 s to 20/30 s.
    let kept = (1...44).filter { !(10...19).contains($0) }
    let r = analyse(timeline(frames: kept.map { changed(Double($0) / 30) }))
    expect(abs(r.fps - 34 / Self.span) < 1e-9)
    expect(abs(r.longestStall - 11.0 / 30) < 1e-9)
  }
}

struct Thresholds {
  func aStillPhotoUsesTheFloor() {
    expect(NoiseFloor.threshold(stillScores: []) == NoiseFloor.minimumThreshold)
    expect(NoiseFloor.threshold(stillScores: [0, 0]) == NoiseFloor.minimumThreshold)
  }

  func noisyStillFramesRaiseTheThreshold() {
    let noisy = NoiseFloor.minimumThreshold * 3
    expect(NoiseFloor.threshold(stillScores: [noisy / 2, noisy]) == noisy * NoiseFloor.multiplier)
  }
}

struct Summaries {
  func leavesMissingFiguresOutAndCountsThem() {
    let a = RunResult(firstChange: 0.02, settle: .settled(latency: 0.2), fps: 60, longestStall: 0.017)
    let b = RunResult(firstChange: 0.05, settle: .unsettled, fps: 30, longestStall: 0.1)
    let c = RunResult(firstChange: nil, settle: .settled(latency: 0), fps: 0, longestStall: 0)
    let s = summarise([a, b, c])
    expect(s.firstChange?.count == 2)
    expect(s.firstChange?.max == 0.05)
    expect(s.runsWithNoChange == 1)
    expect(s.settle?.count == 2)
    expect(s.unsettledRuns == 1)
    expect(s.fps?.count == 3)
  }

  func spreadUsesNearestRankP90() {
    let s = Spread((1...10).map(Double.init))!
    expect(s.median == 5.5)
    expect(s.p90 == 9)
    expect(s.max == 10)
    expect(Spread([]) == nil)
  }
}
