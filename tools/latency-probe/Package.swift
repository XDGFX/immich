// swift-tools-version:5.10
import PackageDescription

let package = Package(
  name: "latency-probe",
  platforms: [.macOS(.v14)],
  targets: [
    // Pure analysis and planning: no permissions, no screen, fully unit-tested.
    .target(name: "LatencyCore"),
    // Event posting, ScreenCaptureKit capture and the command line.
    .executableTarget(name: "latency-probe", dependencies: ["LatencyCore"]),
    // A plain executable rather than a test target: see Tests/LatencyCoreTests/main.swift.
    .executableTarget(
      name: "latency-probe-tests", dependencies: ["LatencyCore"], path: "Tests/LatencyCoreTests"),
  ]
)
