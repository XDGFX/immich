import CoreMedia
import CoreVideo
import Foundation
import LatencyCore
@preconcurrency import ScreenCaptureKit

/// Captures the photo region of one window and keeps only each frame's time and difference score.
/// No pixels are stored or written.
final class FrameCapture: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  private let lock = NSLock()
  private var frames: [Frame] = []
  private var previous: LumaGrid?
  private var background: UInt8?
  private var processingSeconds = 0.0
  private var stopError: Error?
  private let step: Int
  private let exclude: [PixelRect]
  private let queue = DispatchQueue(label: "latency-probe.capture", qos: .userInteractive)
  private var stream: SCStream?

  init(step: Int, exclude: [PixelRect]) {
    self.step = step
    self.exclude = exclude
  }

  func start(filter: SCContentFilter, sourceRect: CGRect, scale: CGFloat, hz: Double) async throws {
    let config = SCStreamConfiguration()
    config.sourceRect = sourceRect
    config.width = Int((sourceRect.width * scale).rounded())
    config.height = Int((sourceRect.height * scale).rounded())
    config.scalesToFit = false
    config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(hz.rounded()))
    config.pixelFormat = kCVPixelFormatType_32BGRA
    config.showsCursor = false
    config.queueDepth = 8
    config.capturesAudio = false
    let stream = SCStream(filter: filter, configuration: config, delegate: self)
    try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    try await stream.startCapture()
    self.stream = stream
  }

  func stop() async {
    try? await stream?.stopCapture()
    stream = nil
  }

  /// Frames in the window. `includingPrevious` adds the one before it, which stays on screen into
  /// the window: ScreenCaptureKit sends nothing while the photo is still.
  func frames(from: Double, to: Double, includingPrevious: Bool = false) -> [Frame] {
    lock.withLock {
      let before = includingPrevious ? frames.last { $0.t < from } : nil
      return [before].compactMap { $0 } + frames.filter { $0.t >= from && $0.t <= to }
    }
  }

  func lastChange(after t: Double, threshold: Double) -> Double? {
    lock.withLock { frames.last { $0.t > t && $0.score > threshold }?.t }
  }

  /// Mean time spent diffing each frame. Near a refresh interval, frames would be dropped.
  var meanProcessingSeconds: Double {
    lock.withLock { frames.isEmpty ? 0 : processingSeconds / Double(frames.count) }
  }

  var error: Error? { lock.withLock { stopError } }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    lock.withLock { stopError = error }
  }

  func stream(
    _ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType
  ) {
    guard type == .screen,
      let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
        as? [[SCStreamFrameInfo: Any]],
      let info = attachments.first,
      let rawStatus = info[.status] as? Int,
      SCFrameStatus(rawValue: rawStatus) == .complete,
      let pixels = CMSampleBufferGetImageBuffer(sampleBuffer)
    else { return }  // Idle frames mean nothing in the window changed.

    let t: Double
    if let display = info[.displayTime] as? UInt64 {
      t = HostClock.seconds(display)
    } else {
      t = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer))
    }

    let began = HostClock.now()
    CVPixelBufferLockBaseAddress(pixels, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(pixels) else { return }
    let width = CVPixelBufferGetWidth(pixels)
    let height = CVPixelBufferGetHeight(pixels)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixels)
    let grid = LumaGrid(
      bgra: UnsafeRawBufferPointer(start: base, count: bytesPerRow * height), width: width,
      height: height, bytesPerRow: bytesPerRow, step: step, exclude: exclude)
    let mean = grid.mean
    let firstFrame = lock.withLock { previous == nil }
    if firstFrame { lock.withLock { background = grid.edgeBackground } }
    let occupancy = lock.withLock { background }.map { grid.occupancy(background: $0) }
    let cost = HostClock.now() - began

    lock.withLock {
      // The first frame has nothing to differ from; it's kept for its luma.
      let score = previous.map { grid.difference(from: $0) } ?? 0
      frames.append(Frame(t: t, score: score, mean: mean, occupancy: occupancy))
      processingSeconds += cost
      previous = grid
    }
  }

  /// The stage colour from the first frame's edge, if plain; occupancy is recorded only then.
  var backgroundLuma: UInt8? { lock.withLock { background } }
}
