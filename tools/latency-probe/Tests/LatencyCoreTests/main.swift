import Foundation

// A minimal runner. Swift Testing and XCTest need a matched toolchain, which this machine's
// Command Line Tools lack, so the tests are a plain executable that exits non-zero on a failure.

nonisolated(unsafe) var failures: [String] = []

func expect(_ condition: Bool, _ message: String = "", file: StaticString = #fileID, line: UInt = #line) {
  if !condition { failures.append("\(file):\(line) \(message)") }
}

let tests: [(String, () throws -> Void)] = [
  ("FirstChange.isTimedFromTheFirstMoveEvenWhenTheLagSpansSeveralMoves", FirstChange().isTimedFromTheFirstMoveEvenWhenTheLagSpansSeveralMoves),
  ("FirstChange.ignoresWhatTheMouseDownRedrew", FirstChange().ignoresWhatTheMouseDownRedrew),
  ("FirstChange.isNilWhenThePhotoNeverChanges", FirstChange().isNilWhenThePhotoNeverChanges),
  ("SettleDetection.softThenSharpSettlesOnTheSharpFrame", SettleDetection().softThenSharpSettlesOnTheSharpFrame),
  ("SettleDetection.aChangeAfterAQuietWindowIsNotPartOfTheSettle", SettleDetection().aChangeAfterAQuietWindowIsNotPartOfTheSettle),
  ("SettleDetection.stillChangingWhenCaptureEndsIsUnsettled", SettleDetection().stillChangingWhenCaptureEndsIsUnsettled),
  ("SettleDetection.noChangeAfterMouseUpSettlesAtZero", SettleDetection().noChangeAfterMouseUpSettlesAtZero),
  ("SettleDetection.noChangeButTooShortACaptureIsUnsettled", SettleDetection().noChangeButTooShortACaptureIsUnsettled),
  ("FramesPerSecond.countsChangedFramesBetweenFirstAndLastDrag", FramesPerSecond().countsChangedFramesBetweenFirstAndLastDrag),
  ("FramesPerSecond.aSliderThatDropsFramesShowsFewerFramesAndTheStall", FramesPerSecond().aSliderThatDropsFramesShowsFewerFramesAndTheStall),
  ("Thresholds.aStillPhotoUsesTheFloor", Thresholds().aStillPhotoUsesTheFloor),
  ("Thresholds.noisyStillFramesRaiseTheThreshold", Thresholds().noisyStillFramesRaiseTheThreshold),
  ("Summaries.leavesMissingFiguresOutAndCountsThem", Summaries().leavesMissingFiguresOutAndCountsThem),
  ("Summaries.spreadUsesNearestRankP90", Summaries().spreadUsesNearestRankP90),
  ("DragPlans.holdsAfterTheDownThenMovesSteadilyToTheEnd", DragPlans().holdsAfterTheDownThenMovesSteadilyToTheEnd),
  ("DragPlans.runsAlternateDirection", DragPlans().runsAlternateDirection),
  ("FrameDifference.sharpeningASoftPreviewIsAChange", FrameDifference().sharpeningASoftPreviewIsAChange),
  ("FrameDifference.aStillFrameScoresZero", FrameDifference().aStillFrameScoresZero),
  ("FrameDifference.changesInsideAnExcludedAreaDontCount", FrameDifference().changesInsideAnExcludedAreaDontCount),
  ("FrameDifference.aResizedFrameCountsAsTotalChange", FrameDifference().aResizedFrameCountsAsTotalChange),
  ("Profiles.mapsThePhotoIntoWindowPointsAndExclusionsIntoPixels", Profiles().mapsThePhotoIntoWindowPointsAndExclusionsIntoPixels),
  ("CSVTimelines.aWrittenTimelineReadsBackToTheSameResult", CSVTimelines().aWrittenTimelineReadsBackToTheSameResult),
  ("CSVTimelines.aTimelineWithoutLumaColumnsStillReads", CSVTimelines().aTimelineWithoutLumaColumnsStillReads),
  ("DarkFrames.aBlackFrameMidDragIsCountedWithHowLongItShowed", DarkFrames().aBlackFrameMidDragIsCountedWithHowLongItShowed),
  ("DarkFrames.aFrameJustAboveTheDarkLineIsNotDark", DarkFrames().aFrameJustAboveTheDarkLineIsNotDark),
  ("DarkFrames.darkUntilCaptureEndsLastsUntilCaptureEnds", DarkFrames().darkUntilCaptureEndsLastsUntilCaptureEnds),
  ("DarkFrames.aTimelineWithoutStillLumaHasNoGlitches", DarkFrames().aTimelineWithoutStillLumaHasNoGlitches),
  ("Flicker.aOneFrameFlickerIsTheLargestJump", Flicker().aOneFrameFlickerIsTheLargestJump),
  ("PhotoSize.readsTheStageFromAPlainEdge", PhotoSize().readsTheStageFromAPlainEdge),
  ("PhotoSize.aRegionDrawnTightToThePhotoHasNoBackground", PhotoSize().aRegionDrawnTightToThePhotoHasNoBackground),
  ("PhotoSize.measuresTheBoxNotThePixels", PhotoSize().measuresTheBoxNotThePixels),
  ("PhotoSize.aPhotoThatShrinksTo70PercentAndReturnsShowsInTheSummary", PhotoSize().aPhotoThatShrinksTo70PercentAndReturnsShowsInTheSummary),
  ("PhotoSize.excludedSamplesStayOutOfTheMean", PhotoSize().excludedSamplesStayOutOfTheMean),
]

var failed = 0
for (name, test) in tests {
  failures = []
  do { try test() } catch { failures.append("threw \(error)") }
  if failures.isEmpty {
    print("✔ \(name)")
  } else {
    failed += 1
    print("✘ \(name)")
    for f in failures { print("    \(f)") }
  }
}
print("\n\(tests.count - failed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
