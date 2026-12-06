// Engine input fixes 3 and 7, tested through Fotufilm's C host interface (fotufilm.h), the seam
// immich-render calls.
//   host_test SCRATCH_DIR FIXTURES_DIR
#include "fotufilm.h"
#include "../input-fixes/synthetic_dng.hpp"

#include <tiffio.h>

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <string>
#include <vector>

namespace {

int failures = 0, passes = 0;
std::string scratch, fixtures;
fotufilm_engine *engine = nullptr;

struct Failed {
    std::string message;
};

void expect(bool ok, const std::string &message) {
    if (!ok) throw Failed{message};
}

void test(const char *name, const std::function<void()> &body) {
    try {
        body();
        ++passes;
        std::printf("ok   %s\n", name);
    } catch (const Failed &failure) {
        ++failures;
        std::printf("FAIL %s\n     %s\n", name, failure.message.c_str());
    }
}

std::string call(const std::string &method, const std::string &params) {
    fotufilm_answer answer{};
    char *error = nullptr;
    const int status = fotufilm_host_call(engine, method.c_str(), params.c_str(), nullptr, 0, &answer, &error);
    const std::string message = error ? error : "";
    fotufilm_free(error);
    expect(status == FOTUFILM_OK, method + " failed: " + message);
    std::string json = answer.json ? answer.json : "";
    fotufilm_answer_free(&answer);
    return json;
}

long number(const std::string &json, const std::string &key) {
    const auto at = json.find("\"" + key + "\"");
    expect(at != std::string::npos, "no " + key + " in " + json.substr(0, 200));
    return std::strtol(json.c_str() + json.find(':', at) + 1, nullptr, 10);
}

std::string text(const std::string &json, const std::string &key) {
    const auto at = json.find("\"" + key + "\"");
    expect(at != std::string::npos, "no " + key + " in " + json.substr(0, 200));
    const auto open = json.find('"', json.find(':', at) + 1);
    return json.substr(open + 1, json.find('"', open + 1) - open - 1);
}

std::vector<double> triple(const std::string &json) {
    std::vector<double> values;
    const char *p = json.c_str();
    while (*p && values.size() < 3) {
        if ((*p >= '0' && *p <= '9') || *p == '-') {
            char *end;
            values.push_back(std::strtod(p, &end));
            p = end;
        } else ++p;
    }
    expect(values.size() == 3, "not three numbers: " + json);
    return values;
}

long open(const std::string &path) {
    return number(call("importPath", "{\"path\": \"" + path + "\"}"), "handle");
}

// A flat sRGB colour as an 8-bit TIFF, JPEG-compressed (YCbCr, through the system's libtiff and
// its libjpeg) or not.
void writeTIFF(const std::string &path, bool jpeg, uint16_t orientation = 1) {
    const uint32_t width = 64, height = 48;
    TIFF *tiff = TIFFOpen(path.c_str(), "w");
    expect(tiff, "could not write " + path);
    TIFFSetField(tiff, TIFFTAG_ORIENTATION, orientation);
    TIFFSetField(tiff, TIFFTAG_IMAGEWIDTH, width);
    TIFFSetField(tiff, TIFFTAG_IMAGELENGTH, height);
    TIFFSetField(tiff, TIFFTAG_BITSPERSAMPLE, 8);
    TIFFSetField(tiff, TIFFTAG_SAMPLESPERPIXEL, 3);
    TIFFSetField(tiff, TIFFTAG_PLANARCONFIG, PLANARCONFIG_CONTIG);
    TIFFSetField(tiff, TIFFTAG_ROWSPERSTRIP, 16);
    if (jpeg) {
        TIFFSetField(tiff, TIFFTAG_COMPRESSION, COMPRESSION_JPEG);
        TIFFSetField(tiff, TIFFTAG_PHOTOMETRIC, PHOTOMETRIC_YCBCR);
        TIFFSetField(tiff, TIFFTAG_JPEGCOLORMODE, JPEGCOLORMODE_RGB);
        TIFFSetField(tiff, TIFFTAG_JPEGQUALITY, 95);
    } else {
        TIFFSetField(tiff, TIFFTAG_COMPRESSION, COMPRESSION_NONE);
        TIFFSetField(tiff, TIFFTAG_PHOTOMETRIC, PHOTOMETRIC_RGB);
    }
    std::vector<uint8_t> row(width * 3);
    for (uint32_t x = 0; x < width; ++x) row[x * 3] = 180, row[x * 3 + 1] = 90, row[x * 3 + 2] = 40;
    for (uint32_t y = 0; y < height; ++y)
        expect(TIFFWriteScanline(tiff, row.data(), y, 0) == 1, "could not write a row of " + path);
    TIFFClose(tiff);
}

std::vector<double> sceneAtCentre(const std::string &path) {
    return triple(call("sampleScene", "{\"point\": [0.5, 0.5], \"render\": {\"handle\": " + std::to_string(open(path)) +
                                          ", \"edit\": {\"params\": {}}, \"profileRequest\": {\"controls\": {}}}}"));
}

std::string original(const std::string &id) {
    const std::string path = fixtures + "/originals/" + id;
    expect(std::ifstream(path).good(), "missing fixture " + path +
           ". Run engine/scripts/fixtures.mjs fetch --photos <photos share> first.");
    return path;
}

} // namespace

int main(int argc, char **argv) {
    if (argc != 3) {
        std::fprintf(stderr, "usage: host_test SCRATCH_DIR FIXTURES_DIR\n");
        return 2;
    }
    scratch = argv[1];
    fixtures = argv[2];
    char *error = nullptr;
    engine = fotufilm_engine_create(&error);
    if (!engine) {
        std::fprintf(stderr, "engine: %s\n", error ? error : "?");
        return 1;
    }

    // Fix 3. With no lens profile, the native host corrects a DNG with the WarpRectilinear its
    // camera stored, here 0.13% off centre as the Pixel 8 Pro's is.
    const std::string lens = ", \"lens\": {\"enabled\": true, \"amount\": 1, \"distortion\": 0, "
                             "\"vignetting\": 0, \"redCyan\": 0, \"blueYellow\": 0}}";
    test("fix 3: a DNG takes its own WarpRectilinear, slightly off centre, when no profile matches", [&] {
        synthetic::DNG dng;
        dng.mosaic = false;
        const double kr[4] = {0.98971, 0.02857, -0.05583, 0.03775};
        dng.opcodeList3 = synthetic::warpOpcodes(kr, 0.50089, 0.49874);
        const std::string path = scratch + "/fix3.dng";
        dng.write(path);
        const std::string plan = call("lensPlan", "{\"handle\": " + std::to_string(open(path)) + lens);
        expect(text(plan, "measurement") == "embedded",
               "measurement " + text(plan, "measurement") + ": " + text(plan, "note"));
    });

    // The Pixel 10 fixture's warp centre is (0.5037, 0.4909), 0.9% off, past the 0.2% the host
    // applies about the middle: the native host reads it, and declines it (a centred warp would
    // smear one side) until the lens correction supports the offset.
    test("fix 3: the Pixel 10 DNG's warp is read natively and declined for its off-centre optics", [&] {
        const std::string plan = call("lensPlan", "{\"handle\": " + std::to_string(open(original("pixel10.dng"))) + lens);
        expect(text(plan, "measurement") == "none", "measurement " + text(plan, "measurement"));
        const auto at = plan.find("\"declined\":[");
        expect(at != std::string::npos && plan[at + 12] != ']', "no declined correction in " + text(plan, "note"));
    });

    // Fix 7. A DNG develops through its own two calibrations, so a camera with a measured spectral
    // profile must come out the same as one without: no second illuminant correction on top.
    test("fix 7: a DNG from a profiled camera takes no camera profile correction", [] {
        std::vector<double> samples[2];
        for (int profiled = 0; profiled < 2; ++profiled) {
            synthetic::DNG dng;
            dng.mosaic = false;
            dng.asShotNeutral = {2.234, 1, 0.282}; // tungsten (CIE A) on an sRGB-like camera
            dng.signal = [&dng](uint32_t, uint32_t, int c) { return std::vector<double>{0.05, 0.12, 0.02}[c] / dng.asShotNeutral[c] * 0.4; };
            if (profiled) {
                dng.make = "Canon";
                dng.model = "EOS-1Ds Mark III";
            }
            const std::string path = scratch + "/fix7-" + std::to_string(profiled) + ".dng";
            dng.write(path);
            const long handle = open(path);
            samples[profiled] = triple(call("sampleScene",
                "{\"point\": [0.5, 0.5], \"render\": {\"handle\": " + std::to_string(handle) +
                ", \"edit\": {\"params\": {}}, \"profileRequest\": {\"controls\": {}}}}"));
        }
        for (int c = 0; c < 3; ++c) {
            char message[160];
            std::snprintf(message, sizeof message, "channel %d: profiled %.5f, unprofiled %.5f", c,
                          samples[1][c], samples[0][c]);
            expect(std::fabs(samples[1][c] - samples[0][c]) <= 1e-4 * std::max(1.0, std::fabs(samples[0][c])), message);
        }
    });

    // The system's libtiff decodes a JPEG-compressed TIFF with the system's libjpeg 8, while our
    // libraries carry libjpeg-turbo 3.0.4 (the 6.2 interface) hidden inside them: if one of them
    // exported it, libtiff would bind to it and refuse the file ("Wrong JPEG library version").
    test("a JPEG-compressed TIFF decodes to the colour of the same TIFF uncompressed", [] {
        writeTIFF(scratch + "/flat-jpeg.tif", true);
        writeTIFF(scratch + "/flat.tif", false);
        const auto compressed = sceneAtCentre(scratch + "/flat-jpeg.tif");
        const auto plain = sceneAtCentre(scratch + "/flat.tif");
        for (int c = 0; c < 3; ++c) {
            char message[160];
            std::snprintf(message, sizeof message, "channel %d: JPEG %.5f, uncompressed %.5f", c, compressed[c], plain[c]);
            expect(plain[c] > 0 && std::fabs(compressed[c] / plain[c] - 1) <= 0.015, message);
        }
    });

    // GET /original's `orientation`: what the decode applied, with the size it reports. The
    // fixtures' own tags (read by ExifTool): the Pixel 10 DNG 6, every other 1. The synthetic files
    // carry values none of the fixtures does, a raw's through LibRaw's flip.
    test("orientation: what the decode applied, for raws, a JPEG, a DNG turned 6, and synthetic 8 and 5", [] {
        auto decoded = [](const std::string &path, uint32_t &width, uint32_t &height) {
            char *error = nullptr;
            fotufilm_image *image = fotufilm_image_open(engine, path.c_str(), &error);
            expect(image, path + ": " + (error ? error : "?"));
            fotufilm_render_size(image, 0, &width, &height);
            const int32_t orientation = fotufilm_image_orientation(image);
            fotufilm_image_release(image);
            return orientation;
        };
        for (const auto &[name, expected] : std::vector<std::pair<std::string, int>>{
                 {"canon.cr2", 1}, {"d3200.nef", 1}, {"d3200.jpg", 1}, {"pixel10-ultrahdr.jpg", 1},
                 {"dji.dng", 1}, {"gh5.rw2", 1}, {"pixel10.dng", 6}}) {
            uint32_t width = 0, height = 0;
            const int found = decoded(original(name), width, height);
            expect(found == expected, name + ": orientation " + std::to_string(found) + ", not " + std::to_string(expected));
        }
        // Turned a quarter, the Pixel 10's photograph is taller than its sensor is.
        uint32_t width = 0, height = 0;
        decoded(original("pixel10.dng"), width, height);
        expect(height > width, "the Pixel 10 DNG is not upright: " + std::to_string(width) + "x" + std::to_string(height));
        synthetic::DNG dng;
        dng.mosaic = false;
        dng.orientation = 8;
        dng.write(scratch + "/turned.dng");
        expect(decoded(scratch + "/turned.dng", width, height) == 8, "a DNG turned 8 (LibRaw flip 5) reads otherwise");
        writeTIFF(scratch + "/turned.tif", false, 5);
        expect(decoded(scratch + "/turned.tif", width, height) == 5, "a TIFF turned 5 reads otherwise");
        expect(width == 48 && height == 64, "a TIFF turned 5 is " + std::to_string(width) + "x" + std::to_string(height));
    });

    fotufilm_engine_destroy(engine);
    std::printf("\n%d passed, %d failed\n", passes, failures);
    return failures ? 1 : 0;
}
