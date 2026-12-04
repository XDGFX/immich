// Immich fork: the stock-pack and stage exports of Fotufilm's CLI (`fotufilm --dump-wasm-pack` and
// `--dump-wasm-stages`), for Linux. Fotufilm's CLI builds on Linux but keeps these two modes
// behind `#if canImport(ImageIO)`, although they read and write no image. The code below is
// Fotufilm's (Sources/fotufilm/main.swift at 98f36ef8, Apache-2.0), copied unchanged in runs and
// joined by the options set-up the exports use; the CLI's other modes and options are left out.
// engine/scripts/wasm/build.sh runs it where Fotufilm's tools/build-wasm.sh runs the CLI.
import Foundation
import FotufilmCore
import FotufilmEditModel

let usage = "engine-packs --dump-wasm-pack FILE | --dump-wasm-stages FILE [--stock ID] [--pack-size WxH] [--halation-model legacy|layered] [--paper ID] [--digital-reference STYLE]"

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let valuelessControlFlags = Set(EditorControlCatalogue.all.compactMap { control -> String? in
    guard control.offered(on: .cli), let flag = control.commandLine, flag.placeholder.isEmpty else { return nil }
    return flag.flag
})
var positional: [String] = []
var flags: [String: String] = [:]
var args = Array(CommandLine.arguments.dropFirst())
while !args.isEmpty {
    let a = args.removeFirst()
    if a == "--list-web-media" || a == "--list-stocks" || a == "--list-stock-capabilities" || a == "--list-formats" || a == "--dump-curves"
        || a == "--list-film-bases" || a == "--merge-trichromatic"
        || a == "--dump-spectra" || a == "--help" || a == "-h"
        || a == "--autoexpose" || a == "--auto-print-exposure" || a == "--check-stocks" || a == "--make-pack-key"
        || a == "--stages" || a == "--hlg" || a == "--edge" || valuelessControlFlags.contains(a) {
        flags[a] = ""
    } else if a.hasPrefix("--") {
        guard !args.isEmpty else { fail("Missing value for \(a)\n\n\(usage)") }
        flags[a] = args.removeFirst()
    } else {
        positional.append(a)
    }
}



guard flags["--dump-wasm-pack"] != nil || flags["--dump-wasm-stages"] != nil else { fail(usage) }


if FilmStock.allPresetIDs.isEmpty {
    if let error = FilmStockPack.loadError {
        fail("No film stocks could be loaded: \(error)")
    }
    fail("""
    No film stocks installed. Point FOTUFILM_STOCKS at a stock pack directory, \
    or use the stocks bundled with the package.
    """)
}

let stock: FilmStock
let stockID: String
if let requested = flags["--stock"] {
    guard let match = FilmStock.named(requested) else {
        fail("Unknown stock '\(requested)'. Use --list-stocks to see options.")
    }
    stock = match
    stockID = requested
} else {
    stockID = FilmStock.presetIDs.first ?? FilmStock.allPresetIDs.first!
    stock = FilmStock.named(stockID)!
}

var options = FotufilmEngine.Options()
if let stated = flags["--scene-kelvin"] {
    guard let kelvin = Float(stated), kelvin.isFinite, (1000...25000).contains(kelvin) else {
        fail("--scene-kelvin takes a temperature from 1000 to 25000 K")
    }
    options.sceneIlluminantKelvin = kelvin
}
options.format = FilmFormat.native(forStockID: stockID)
for control in EditorControlCatalogue.all {
    guard let flag = control.commandLine else { continue }
    guard let text = flags[flag.flag] else { continue }
    do {
        try control.applyCommandLineValue(text, to: &options)
    } catch {
        fail(String(describing: error))
    }
}

if let p = flags["--paper"] {
    guard let choice = PrintPaper.preset(id: p) else {
        fail("Unknown paper '\(p)'. Choices: "
             + PrintPaper.allCases.map(\.id).joined(separator: ", "))
    }
    options.paper = choice
}

// The browser engine runs the same Halide kernels but cannot build their inputs: the spectral
// tables are a wavelength-domain solve, and the packed configuration folds in the coupler warp,
// the halation kernel and the print curves. All of it is exported here instead, so the WebAssembly
// side only has to hand the numbers to the kernel.
//
// The pack is tied to a frame size, because every spatial parameter in it is a diffusion length
// in millimetres scaled by the frame's pixels-per-mm. A frame of another size needs another pack.
/// The frame a pack is being sealed for. Every spatial parameter in a pack is a diffusion length
/// in millimetres multiplied by this frame's pixels-per-mm, so the size is part of the export,
/// not a detail of the caller.
func packFrameSize() -> (width: Int, height: Int) {
    let size = flags["--pack-size"] ?? "1600x900"
    let parts = size.split(separator: "x").compactMap { Int($0) }
    guard parts.count == 2, parts[0] > 0, parts[1] > 0 else {
        fail("--pack-size takes WIDTHxHEIGHT, e.g. 1024x683")
    }
    return (parts[0], parts[1])
}

extension Data {
    /// A length-prefixed UTF-8 string, tail-padded so whatever follows stays four-byte aligned.
    /// The floats after it are read through `Float32Array`, which refuses an odd offset.
    mutating func appendPaddedString(_ string: String) {
        let bytes = Array(string.utf8)
        appendInt32(Int32(bytes.count))
        append(contentsOf: bytes)
        append(contentsOf: [UInt8](repeating: 0, count: (4 - bytes.count % 4) % 4))
    }
}

if let packPath = flags["--dump-wasm-pack"] {
    let (packWidth, packHeight) = packFrameSize()

    // This export has no source image from which to measure a local tone base. Disable local tone
    // and retain the invocation's identity grid.
    options.localTone = false

    let invocation = FilmEngineInvocation(stock: stock, options: options,
                                          width: packWidth, height: packHeight)
    let tables = invocation.spectral
    let lutCount = tables.exposure.values.count

    var pack = Data()
    pack.append(contentsOf: Array("FSWP".utf8))
    pack.appendUInt32(options.transportConstruction(for: stock) == nil ? 2 : 4)
    pack.appendInt32(Int32(packWidth))
    pack.appendInt32(Int32(packHeight))
    pack.appendInt32(invocation.featureMask)
    pack.appendUInt32(invocation.seed)
    pack.appendInt32(Int32(invocation.configuration.count))
    pack.appendInt32(Int32(tables.exposure.dimension))
    pack.appendInt32(Int32(lutCount))
    pack.appendInt32(tables.paperOutput == nil ? 0 : 1)
    pack.appendFloats(invocation.configuration)
    pack.appendFloats(tables.exposure.values)
    pack.appendFloats(tables.filmOutput.values)
    // A reversal stock prints nothing, and the kernel never samples the cube. It still has to be
    // bound, so it goes across as zeros rather than as a missing buffer.
    pack.appendFloats(tables.paperOutput?.values ?? [Float](repeating: 0, count: lutCount))

    // The size ladder, new in version 2. Every spatial slot above is millimetres of emulsion
    // times this frame's pixels per millimetre, so a pack sealed for 1600x900 would develop a
    // 100-megapixel frame with grain and halation seven times too coarse. Rather than teach the
    // browser the physics, the pack carries the slots that move — some 35 of the 8808 — for a
    // ladder of short edges 3% apart, each sealed by the same code that sealed the base, along
    // with the feature mask and the apron a tile needs at that size. The browser takes the
    // nearest rung, which puts every spatial parameter within 1.5% of where a native render
    // would put it. The short edge sets pixels per millimetre; the long edge follows the pack's
    // own aspect so the rung at the pack's size is the pack.
    let baseShortEdge = min(packWidth, packHeight)
    let baseLongEdge = max(packWidth, packHeight)
    var shortEdges: Set<Int> = [baseShortEdge]
    var edge = 240.0
    while edge <= 12288 {
        shortEdges.insert(Int(edge.rounded()))
        edge *= 1.03
    }
    let ladder = shortEdges.sorted()
    pack.appendInt32(Int32(ladder.count))
    var masks: Set<Int32> = [invocation.featureMask]
    for shortEdge in ladder {
        let longEdge = shortEdge == baseShortEdge
            ? baseLongEdge : Int((Double(shortEdge) * Double(baseLongEdge) / Double(baseShortEdge)).rounded())
        let rung = FilmEngineInvocation(stock: stock, options: options,
                                        width: max(longEdge, shortEdge), height: shortEdge)
        // Compared by bit pattern, as the stage sidecar does, so a signed zero or a NaN the
        // engine writes the same way at every size stays unchanged.
        var changed: [(Int32, Float)] = []
        for (index, value) in rung.configuration.enumerated()
        where value.bitPattern != invocation.configuration[index].bitPattern {
            changed.append((Int32(index), value))
        }
        if shortEdge == baseShortEdge && !changed.isEmpty {
            fail("The pack's own size moved \(changed.count) slots on the ladder.")
        }
        masks.insert(rung.featureMask)
        pack.appendInt32(Int32(shortEdge))
        pack.appendInt32(rung.featureMask)
        pack.appendUInt32(rung.seed)
        pack.appendInt32(Int32(rung.spatialSupport))
        pack.appendInt32(Int32(changed.count))
        for (index, value) in changed {
            pack.appendInt32(index)
            pack.appendFloats([value])
        }
    }

    do {
        if options.transportConstruction(for: stock) != nil {
            let sizes = ladder.map { shortEdge in
                (max(shortEdge, Int((Double(shortEdge) * Double(baseLongEdge) / Double(baseShortEdge)).rounded())),
                 shortEdge)
            }
            do {
                pack.append(try WebFilmProfile.transportSection(stock: stock, options: options,
                                                                width: packWidth, height: packHeight,
                                                                sizes: sizes))
            } catch let failure as WebFilmProfile.Failure {
                fail(failure.description)
            }
        }
        // The film grain model's tiles close the pack, their count last so a reader finds them
        // from the end: every rung samples the same film.
        if let tiles = FilmGrain.registeredTiles(configuration: invocation.configuration) {
            pack.appendFloats(tiles)
            pack.appendInt32(Int32(tiles.count))
        }
        try pack.write(to: URL(fileURLWithPath: packPath))
    } catch {
        fail("Could not write \(packPath): \(error.localizedDescription)")
    }
    print("""
    \(stockID) on \(options.paper(for: stock).id) at \(packWidth)x\(packHeight): \
    \(pack.count / 1024) KiB, features 0x\(String(invocation.featureMask, radix: 16)), \
    \(ladder.count) sizes from \(ladder.first ?? 0) to \(ladder.last ?? 0) px across \
    \(masks.count) feature masks -> \(packPath)
    """)
    exit(0)
}

// The stage sidecar: the same export, once for each state in `stageSequence`, so a browser can
// show what each part of the pipeline contributed.
//
// Sealing a whole pack per stage would cost a stage's worth of three colour cubes each — some
// 20 MiB for one stock, nearly all of it repeated. Two things keep it small. A stage stores its
// configuration as the slots that differ from the base pack, because switching off flare, halation,
// couplers or grain moves a handful of the 8681 and leaves the rest alone. And the cubes are pooled:
// the six stages developed before the H&D curve comes back all read the same straight-line film
// cube, so it is written once and referenced. The reader rebuilds a stage from the base pack, the
// slot differences, and whichever pooled cubes the stage names.
if let stagesPath = flags["--dump-wasm-stages"] {
    let (packWidth, packHeight) = packFrameSize()
    // As in the single-pack export: no image here means no regional exposure to measure.
    options.localTone = false

    let stages = PipelineWalk.steps(stock: stock, options: options)
    // The last stage is the film as it actually is, so its tables are the base every other stage is
    // written as a difference from — and it is the pack the browser starts a fresh image with.
    guard let base = stages.last.map({
        FilmEngineInvocation(stock: $0.stock, options: $0.options,
                             width: packWidth, height: packHeight)
    }) else {
        fail("The pipeline has no stages to export.")
    }
    let baseTables = base.spectral
    let lutCount = baseTables.exposure.values.count
    let emptyCube = [Float](repeating: 0, count: lutCount)
    let basePaper = baseTables.paperOutput?.values ?? emptyCube

    // The pool. A cube already in the base pack is index -1 and costs nothing; anything else is
    // matched against what has been pooled so far, so an unchanged table is stored once however
    // many stages read it.
    var pool: [[Float]] = []
    func poolIndex(_ cube: [Float], sameAsBase: [Float]) -> Int32 {
        if cube == sameAsBase { return -1 }
        if let existing = pool.firstIndex(of: cube) { return Int32(existing) }
        pool.append(cube)
        return Int32(pool.count - 1)
    }

    var records = Data()
    for stage in stages {
        let invocation = FilmEngineInvocation(stock: stage.stock, options: stage.options,
                                              width: packWidth, height: packHeight)
        let tables = invocation.spectral
        let exposureCube = poolIndex(tables.exposure.values, sameAsBase: baseTables.exposure.values)
        let filmCube = poolIndex(tables.filmOutput.values, sameAsBase: baseTables.filmOutput.values)
        let paperCube = poolIndex(tables.paperOutput?.values ?? emptyCube, sameAsBase: basePaper)

        // Compared by bit pattern rather than by value, so a slot the engine writes as a signed
        // zero or a NaN still appears as unchanged when it is unchanged.
        var changed: [(Int32, Float)] = []
        for (index, value) in invocation.configuration.enumerated()
        where value.bitPattern != base.configuration[index].bitPattern {
            changed.append((Int32(index), value))
        }

        records.appendPaddedString(stage.id)
        records.appendPaddedString(stage.label)
        records.appendInt32(invocation.featureMask)
        records.appendUInt32(invocation.seed)
        records.appendInt32(exposureCube)
        records.appendInt32(filmCube)
        records.appendInt32(paperCube)
        records.appendInt32(Int32(changed.count))
        for (index, value) in changed {
            records.appendInt32(index)
            records.appendFloats([value])
        }

        let carried = [("exposure", exposureCube), ("film", filmCube), ("paper", paperCube)]
            .filter { $0.1 >= 0 }.map { "\($0.0) #\($0.1)" }
        print("  \(stage.id.padding(toLength: 14, withPad: " ", startingAt: 0))"
            + "\(changed.count) slots  \(carried.isEmpty ? "-" : carried.joined(separator: ", "))")
    }

    var sidecar = Data()
    sidecar.append(contentsOf: Array("FSSQ".utf8))
    sidecar.appendUInt32(1)
    sidecar.appendInt32(Int32(packWidth))
    sidecar.appendInt32(Int32(packHeight))
    sidecar.appendInt32(Int32(base.configuration.count))
    sidecar.appendInt32(Int32(lutCount))
    sidecar.appendInt32(Int32(stages.count))
    sidecar.appendInt32(Int32(pool.count))
    // Store the fixed-size cube pool after variable-length stage records so offsets are known after
    // one record scan.
    sidecar.append(records)
    for cube in pool { sidecar.appendFloats(cube) }

    do {
        try sidecar.write(to: URL(fileURLWithPath: stagesPath))
    } catch {
        fail("Could not write \(stagesPath): \(error.localizedDescription)")
    }
    print("""
    \(stockID) on \(options.paper(for: stock).id) at \(packWidth)x\(packHeight): \
    \(stages.count) stages, \(pool.count) pooled cubes, \(sidecar.count / 1024) KiB \
    -> \(stagesPath)
    """)
    exit(0)
}
