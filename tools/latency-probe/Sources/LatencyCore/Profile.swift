import CoreGraphics
import Foundation

/// Where one app's slider and photo sit on screen, in global display points (top-left origin, as
/// `CGEvent` uses). Written by `calibrate`, read by `run`.
public struct Profile: Codable, Equatable, Sendable {
  public var name: String
  public var bundleID: String
  /// The thumb's position before a forward run.
  public var sliderStart: CGPoint
  public var sliderEnd: CGPoint
  public var photo: CGRect
  /// Overlays inside the photo to ignore, such as a latency readout that can't be hidden.
  public var exclude: [CGRect]
  /// The window's frame at calibration; a run refuses to start if it has moved.
  public var window: CGRect

  public init(
    name: String, bundleID: String, sliderStart: CGPoint, sliderEnd: CGPoint, photo: CGRect,
    exclude: [CGRect], window: CGRect
  ) {
    self.name = name
    self.bundleID = bundleID
    self.sliderStart = sliderStart
    self.sliderEnd = sliderEnd
    self.photo = photo
    self.exclude = exclude
    self.window = window
  }

  /// The photo in the window's own points, as `SCStreamConfiguration.sourceRect` takes it.
  public var photoInWindow: CGRect {
    photo.offsetBy(dx: -window.minX, dy: -window.minY)
  }

  /// Excluded areas in the captured frame's pixels, given `scale` pixels per point.
  public func excludedPixels(scale: CGFloat) -> [PixelRect] {
    exclude.map { r in
      let local = r.intersection(photo).offsetBy(dx: -photo.minX, dy: -photo.minY)
      return PixelRect(
        x: Int((local.minX * scale).rounded(.down)), y: Int((local.minY * scale).rounded(.down)),
        width: Int((local.width * scale).rounded(.up)), height: Int((local.height * scale).rounded(.up)))
    }
  }

  public func save(to url: URL) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    try FileManager.default.createDirectory(
      at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try encoder.encode(self).write(to: url)
  }

  public static func load(from url: URL) throws -> Profile {
    try JSONDecoder().decode(Profile.self, from: Data(contentsOf: url))
  }
}

/// Known apps, so `--app fotufilm` needs no bundle ID.
public let knownApps: [String: String] = [
  "fotufilm": "com.muastudio.fotufilm",
  "zen": "app.zen-browser.zen",
]

/// Profiles and runs live outside git: captures would show Cal's photos.
public func outputRoot(environment: [String: String] = ProcessInfo.processInfo.environment) -> URL {
  if let dir = environment["LATENCY_PROBE_OUT"] { return URL(fileURLWithPath: dir) }
  let home = environment["HOME"] ?? NSHomeDirectory()
  return URL(fileURLWithPath: home).appendingPathComponent(".cache/immich-spec-27/latency")
}
