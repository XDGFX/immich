/// A rectangle in the captured frame's pixels.
public struct PixelRect: Equatable, Codable, Sendable {
  public var x: Int, y: Int, width: Int, height: Int

  public init(x: Int, y: Int, width: Int, height: Int) {
    self.x = x
    self.y = y
    self.width = width
    self.height = height
  }

  func contains(x px: Int, y py: Int) -> Bool {
    px >= x && px < x + width && py >= y && py < y + height
  }
}

/// Luma point-sampled every `step` pixels. Point sampling, rather than averaging blocks, keeps
/// fine detail, so a soft preview sharpening into the full render still reads as a change.
public struct LumaGrid: Equatable, Sendable {
  public var width: Int
  public var height: Int
  public var values: [UInt8]

  /// `bgra` is a BGRA8 buffer, as ScreenCaptureKit delivers it. Samples inside `exclude` are
  /// zeroed, so an overlay there never counts as a change.
  public init(
    bgra: UnsafeRawBufferPointer, width: Int, height: Int, bytesPerRow: Int, step: Int,
    exclude: [PixelRect] = []
  ) {
    let w = (width + step - 1) / step
    let h = (height + step - 1) / step
    var values = [UInt8](repeating: 0, count: w * h)
    for gy in 0..<h {
      let py = gy * step
      let row = py * bytesPerRow
      for gx in 0..<w {
        let px = gx * step
        if exclude.contains(where: { $0.contains(x: px, y: py) }) { continue }
        let o = row + px * 4
        let b = Int(bgra[o]), g = Int(bgra[o + 1]), r = Int(bgra[o + 2])
        values[gy * w + gx] = UInt8((r * 54 + g * 183 + b * 19) >> 8)
      }
    }
    self.width = w
    self.height = h
    self.values = values
  }

  /// Mean absolute luma difference, in 8-bit levels. A size change counts as total change.
  public func difference(from other: LumaGrid) -> Double {
    guard width == other.width, height == other.height, !values.isEmpty else { return 255 }
    var sum = 0
    for i in values.indices {
      sum += abs(Int(values[i]) - Int(other.values[i]))
    }
    return Double(sum) / Double(values.count)
  }
}
