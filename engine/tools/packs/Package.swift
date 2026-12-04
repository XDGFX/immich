// swift-tools-version: 5.9
// Immich fork: our own executable over Fotufilm's package, so the browser build's stock packs can
// be exported on Linux without changing Fotufilm's CLI. See Sources/engine-packs/main.swift.
import PackageDescription

let package = Package(
    name: "ImmichEnginePacks",
    platforms: [.macOS(.v13)],
    dependencies: [.package(path: "../../fotufilm")],
    targets: [
        .executableTarget(
            name: "engine-packs",
            dependencies: [
                .product(name: "FotufilmCore", package: "fotufilm"),
                .product(name: "FotufilmEditModel", package: "fotufilm"),
            ]),
    ]
)
