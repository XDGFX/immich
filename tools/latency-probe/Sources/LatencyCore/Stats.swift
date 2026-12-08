/// Median, p90 (nearest rank), max and min of a sample. Empty samples give nil.
public struct Spread: Equatable, Sendable {
  public var median: Double
  public var p90: Double
  public var max: Double
  public var min: Double
  public var count: Int

  public init?(_ values: [Double]) {
    guard !values.isEmpty else { return nil }
    let s = values.sorted()
    let n = s.count
    median = n % 2 == 1 ? s[n / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
    p90 = s[Swift.max(0, Int((0.9 * Double(n)).rounded(.up)) - 1)]
    max = s[n - 1]
    min = s[0]
    count = n
  }
}
