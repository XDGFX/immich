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
  /// False for samples inside an excluded area; nil when nothing is excluded.
  public var included: [Bool]?

  /// `bgra` is a BGRA8 buffer, as ScreenCaptureKit delivers it. Samples inside `exclude` are
  /// zeroed and left out of every figure, so an overlay there never counts.
  public init(
    bgra: UnsafeRawBufferPointer, width: Int, height: Int, bytesPerRow: Int, step: Int,
    exclude: [PixelRect] = []
  ) {
    let w = (width + step - 1) / step
    let h = (height + step - 1) / step
    var values = [UInt8](repeating: 0, count: w * h)
    var included: [Bool]? = exclude.isEmpty ? nil : [Bool](repeating: true, count: w * h)
    for gy in 0..<h {
      let py = gy * step
      let row = py * bytesPerRow
      for gx in 0..<w {
        let px = gx * step
        if exclude.contains(where: { $0.contains(x: px, y: py) }) {
          included?[gy * w + gx] = false
          continue
        }
        let o = row + px * 4
        let b = Int(bgra[o]), g = Int(bgra[o + 1]), r = Int(bgra[o + 2])
        values[gy * w + gx] = UInt8((r * 54 + g * 183 + b * 19) >> 8)
      }
    }
    self.width = w
    self.height = h
    self.values = values
    self.included = included
  }

  private func isIncluded(_ i: Int) -> Bool { included?[i] ?? true }

  /// Mean luma of the included samples, in 8-bit levels.
  public var mean: Double {
    var sum = 0
    var n = 0
    for i in values.indices where isIncluded(i) {
      sum += Int(values[i])
      n += 1
    }
    return n == 0 ? 0 : Double(sum) / Double(n)
  }

  /// A sample this far from the background luma is photo, not stage.
  public static let backgroundTolerance = 12
  /// Share of edge samples that must match for the edge to count as plain background.
  public static let plainEdgeShare = 0.9
  /// Share of a row's or column's samples that must be photo for it to count as inside the photo.
  public static let photoLineShare = 0.05

  /// The background's luma, read from the region's outermost samples, if they're plain enough to
  /// be stage rather than photo. Nil when the region was drawn tight to the photo.
  public var edgeBackground: UInt8? {
    var edge: [UInt8] = []
    for x in 0..<width {
      for y in Set([0, height - 1]) where isIncluded(y * width + x) { edge.append(values[y * width + x]) }
    }
    for y in 1..<max(1, height - 1) {
      for x in Set([0, width - 1]) where isIncluded(y * width + x) { edge.append(values[y * width + x]) }
    }
    guard !edge.isEmpty else { return nil }
    let median = edge.sorted()[edge.count / 2]
    let plain = edge.filter { abs(Int($0) - Int(median)) <= Self.backgroundTolerance }.count
    return Double(plain) >= Self.plainEdgeShare * Double(edge.count) ? median : nil
  }

  /// The photo's bounding box as a share of the region: rows and columns where enough samples
  /// differ from `background`. Taking the box, not a pixel count, keeps an edit that darkens
  /// shadows towards the stage colour from reading as a resize.
  public func occupancy(background: UInt8) -> Double {
    var rows = [Int](repeating: 0, count: height)
    var cols = [Int](repeating: 0, count: width)
    for y in 0..<height {
      for x in 0..<width {
        let i = y * width + x
        if isIncluded(i), abs(Int(values[i]) - Int(background)) > Self.backgroundTolerance {
          rows[y] += 1
          cols[x] += 1
        }
      }
    }
    let photoRows = rows.indices.filter { Double(rows[$0]) > Self.photoLineShare * Double(width) }
    let photoCols = cols.indices.filter { Double(cols[$0]) > Self.photoLineShare * Double(height) }
    guard let r0 = photoRows.first, let r1 = photoRows.last, let c0 = photoCols.first, let c1 = photoCols.last
    else { return 0 }
    return Double((r1 - r0 + 1) * (c1 - c0 + 1)) / Double(width * height)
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
