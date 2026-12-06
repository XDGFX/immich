// Renders originals through Fotufilm's C host library (libFotufilmHost.so) with JSON requests:
// the Linux side of the engine, and the golden-render harness's renderer.
//
//   render LIST
//   render --size ORIGINAL...   (each original's full-size width and height, for a crop's plan)
// LIST is a text file of lines
// "ORIGINAL<TAB>OUT.png<TAB>MAX_EDGE<TAB>REQUEST_JSON[<TAB>GOLDEN.png[<TAB>PROFILE.blob]]".
// Each line opens ORIGINAL (through the camera profile blob PROFILE.blob when given:
// fotufilm_image_open_profiled), renders REQUEST_JSON at MAX_EDGE as 8-bit Display P3 (sRGB
// transfer), and writes OUT.png with no metadata chunks. Given GOLDEN.png (it may be empty), it also compares the two and
// prints the largest difference in 8-bit levels and how many samples differ. One engine renders
// every line, so each film's Halide JIT compile is paid once.
#include "fotufilm.h"

#include <png.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <sstream>
#include <string>
#include <vector>

namespace {

bool writePNG(const std::string &path, const std::vector<uint8_t> &rgb, uint32_t width, uint32_t height) {
    FILE *file = std::fopen(path.c_str(), "wb");
    if (!file) return false;
    png_structp png = png_create_write_struct(PNG_LIBPNG_VER_STRING, nullptr, nullptr, nullptr);
    png_infop info = png_create_info_struct(png);
    if (setjmp(png_jmpbuf(png))) {
        png_destroy_write_struct(&png, &info);
        std::fclose(file);
        return false;
    }
    png_init_io(png, file);
    png_set_IHDR(png, info, width, height, 8, PNG_COLOR_TYPE_RGB, PNG_INTERLACE_NONE,
                 PNG_COMPRESSION_TYPE_DEFAULT, PNG_FILTER_TYPE_DEFAULT);
    png_write_info(png, info);
    for (uint32_t y = 0; y < height; ++y) png_write_row(png, rgb.data() + size_t(y) * width * 3);
    png_write_end(png, nullptr);
    png_destroy_write_struct(&png, &info);
    return std::fclose(file) == 0;
}

bool readPNG(const std::string &path, std::vector<uint8_t> &rgb, uint32_t &width, uint32_t &height) {
    png_image image{};
    image.version = PNG_IMAGE_VERSION;
    if (!png_image_begin_read_from_file(&image, path.c_str())) return false;
    image.format = PNG_FORMAT_RGB;
    rgb.resize(PNG_IMAGE_SIZE(image));
    if (!png_image_finish_read(&image, nullptr, rgb.data(), 0, nullptr)) return false;
    width = image.width;
    height = image.height;
    return true;
}

std::vector<std::string> split(const std::string &line) {
    std::vector<std::string> fields;
    std::stringstream in(line);
    std::string field;
    while (std::getline(in, field, '\t')) fields.push_back(field);
    return fields;
}

} // namespace

int main(int argc, char **argv) {
    if (argc < 2 || (argc != 2 && std::strcmp(argv[1], "--size") != 0)) {
        std::fprintf(stderr, "usage: render LIST | render --size ORIGINAL...\n");
        return 2;
    }
    char *error = nullptr;
    fotufilm_engine *engine = fotufilm_engine_create(&error);
    if (!engine) {
        std::fprintf(stderr, "engine: %s\n", error ? error : "?");
        return 1;
    }
    // Each original's full-size photograph (after its orientation): "size ORIGINAL WIDTH HEIGHT".
    if (std::strcmp(argv[1], "--size") == 0) {
        for (int i = 2; i < argc; ++i) {
            fotufilm_image *image = fotufilm_image_open(engine, argv[i], &error);
            if (!image) {
                std::fprintf(stderr, "%s: %s\n", argv[i], error ? error : "?");
                return 1;
            }
            uint32_t width = 0, height = 0;
            fotufilm_render_size(image, 0, &width, &height);
            std::printf("size %s %u %u\n", argv[i], width, height);
            fotufilm_image_release(image);
        }
        return 0;
    }
    char *description = fotufilm_engine_describe(engine);
    std::printf("engine: %.120s…\n", description ? description : "");
    fotufilm_free(description);

    std::ifstream list(argv[1]);
    std::string line;
    int status = 0;
    while (std::getline(list, line)) {
        if (line.empty()) continue;
        const auto fields = split(line);
        if (fields.size() < 4) {
            std::fprintf(stderr, "bad line: %s\n", line.c_str());
            return 2;
        }
        const std::string &original = fields[0], &out = fields[1], &request = fields[3];
        const uint32_t maxEdge = uint32_t(std::strtoul(fields[2].c_str(), nullptr, 10));
        std::vector<uint8_t> profile;
        if (fields.size() >= 6 && !fields[5].empty()) {
            std::ifstream blob(fields[5], std::ios::binary);
            profile.assign(std::istreambuf_iterator<char>(blob), std::istreambuf_iterator<char>());
            if (profile.empty()) {
                std::fprintf(stderr, "%s: no camera profile blob\n", fields[5].c_str());
                status = 1;
                continue;
            }
        }
        fotufilm_image *image = profile.empty()
            ? fotufilm_image_open(engine, original.c_str(), &error)
            : fotufilm_image_open_profiled(engine, original.c_str(), profile.data(), profile.size(), &error);
        if (!image) {
            std::fprintf(stderr, "%s: %s\n", original.c_str(), error ? error : "?");
            fotufilm_free(error);
            error = nullptr;
            status = 1;
            continue;
        }
        uint32_t width = 0, height = 0;
        fotufilm_render_size(image, maxEdge, &width, &height);
        // Exactly what will be delivered, as immich-render's addon allocates it: the frame a crop
        // gives (the request's geometry, engine-request.mjs `geometryFor`), else the photograph.
        const std::string key = "\"geometry\":{\"width\":";
        if (const size_t at = request.find(key); at != std::string::npos) {
            const char *rest = request.c_str() + at + key.size();
            char *end = nullptr;
            width = uint32_t(std::strtoul(rest, &end, 10));
            if (std::strncmp(end, ",\"height\":", 10) == 0) height = uint32_t(std::strtoul(end + 10, nullptr, 10));
        }
        std::vector<uint8_t> rgba(size_t(width) * height * 4);
        fotufilm_render_target target{maxEdge, FOTUFILM_PIXELS_RGBA8_DISPLAY_P3, rgba.data(), size_t(width) * 4, rgba.size()};
        fotufilm_render_info info{};
        const auto started = std::chrono::steady_clock::now();
        const int rendered = fotufilm_render(engine, image, request.c_str(), &target, &info, &error);
        const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
        fotufilm_image_release(image);
        if (rendered != FOTUFILM_OK) {
            std::fprintf(stderr, "%s: render failed: %s\n", original.c_str(), error ? error : "?");
            fotufilm_free(error);
            error = nullptr;
            status = 1;
            continue;
        }
        // Rows are the target's stride apart: a cropped frame is narrower than the photograph.
        std::vector<uint8_t> rgb(size_t(info.width) * info.height * 3);
        for (size_t y = 0; y < info.height; ++y)
            for (size_t x = 0; x < info.width; ++x)
                std::memcpy(&rgb[(y * info.width + x) * 3], &rgba[y * target.row_bytes + x * 4], 3);
        if (!writePNG(out, rgb, info.width, info.height)) {
            std::fprintf(stderr, "%s: could not write\n", out.c_str());
            status = 1;
            continue;
        }
        std::printf("%s -> %s %ux%u in %.2f s", original.c_str(), out.c_str(), info.width, info.height, seconds);
        if (fields.size() >= 5 && !fields[4].empty()) {
            std::vector<uint8_t> golden;
            uint32_t gw = 0, gh = 0;
            if (!readPNG(fields[4], golden, gw, gh)) {
                std::printf("  GOLDEN UNREADABLE %s\n", fields[4].c_str());
                status = 1;
                continue;
            }
            if (gw != info.width || gh != info.height) {
                std::printf("  SIZE DIFFERS: golden %ux%u\n", gw, gh);
                status = 1;
                continue;
            }
            int largest = 0;
            size_t differing = 0;
            for (size_t i = 0; i < rgb.size(); ++i) {
                const int d = std::abs(int(rgb[i]) - int(golden[i]));
                largest = std::max(largest, d);
                differing += d != 0;
            }
            std::printf("  max %d levels, %zu of %zu samples differ", largest, differing, rgb.size());
            if (largest > 1) {
                std::printf("  CHANGED");
                status = 1;
            }
        }
        std::printf("\n");
        std::fflush(stdout);
    }
    fotufilm_engine_destroy(engine);
    return status;
}
