// Immich fork: immich-render's binding to Fotufilm's C host library (fotufilm.h), as a Node-API
// addon. One engine per process; a render runs on libuv's thread pool so the server keeps
// answering health checks while it develops. The server (server.mjs) renders one at a time.
//
//   const engine = addon.create()                       // throws on failure
//   addon.describe(engine)                              // the engine's JSON description
//   await addon.render(engine, path, requestJson[, profile])  // { width, height, pixels: Uint8Array }
//   await addon.open(engine, path[, profile])           // { image, width, height }: decoded once, for
//   await addon.render(engine, image, requestJson, width, height)  // a render at the size the request's
//                                                       // geometry gives (width × height), then
//   addon.close(image)                                  // frees the decoded original now
//   await addon.original(engine, path)                  // { width, height, asShotWhite: {x, y} | null, orientation }
//   await addon.probe(engine, path)                     // a raw's { width, height, cameraModel } from its header, or null
//   addon.release(pixels)                               // frees a render's pixels now (the array is then empty)
//
// `pixels` is 16-bit RGBA Display P3 (sRGB transfer), FOTUFILM_PIXELS_RGBA16_DISPLAY_P3, at the
// original's full size. `profile`, a Uint8Array, is a camera profile blob the raw is read through
// (fotufilm_image_open_profiled). A failed render rejects with an Error whose `code` is 'open'
// (the file could not be decoded), 'profile' (the original takes no profile, or the blob was
// refused) or 'render'. `cameraModel` is the camera as a camera profile names it: a DNG's
// UniqueCameraModel, otherwise LibRaw's normalised make and model ("Nikon D3200").
#include <node_api.h>

#include "fotufilm.h"

#include <libraw/libraw.h>

#include <cstdlib>
#include <cstring>
#include <string>
#include <unordered_map>

namespace {

#define CHECK(call)                                                                          \
    do {                                                                                     \
        if ((call) != napi_ok) {                                                             \
            napi_throw_error(env, nullptr, "immich-render: Node-API call failed: " #call);    \
            return nullptr;                                                                  \
        }                                                                                    \
    } while (0)

std::string take(char *text) {
    std::string value = text ? text : "";
    fotufilm_free(text);
    return value;
}

std::string string_argument(napi_env env, napi_value value) {
    size_t length = 0;
    napi_get_value_string_utf8(env, value, nullptr, 0, &length);
    std::string text(length, '\0');
    napi_get_value_string_utf8(env, value, text.data(), length + 1, &length);
    return text;
}

fotufilm_engine *engine_argument(napi_env env, napi_value value) {
    void *engine = nullptr;
    napi_get_value_external(env, value, &engine);
    return static_cast<fotufilm_engine *>(engine);
}

napi_value create(napi_env env, napi_callback_info) {
    char *error = nullptr;
    fotufilm_engine *engine = fotufilm_engine_create(&error);
    if (!engine) {
        napi_throw_error(env, nullptr, take(error).c_str());
        return nullptr;
    }
    napi_value handle;
    CHECK(napi_create_external(
        env, engine, [](napi_env, void *data, void *) {
            fotufilm_engine_destroy(static_cast<fotufilm_engine *>(data));
        }, nullptr, &handle));
    return handle;
}

napi_value describe(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];
    CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
    const std::string text = take(fotufilm_engine_describe(engine_argument(env, argv[0])));
    napi_value result;
    CHECK(napi_create_string_utf8(env, text.c_str(), text.size(), &result));
    return result;
}

// A render's pixels, owned until `release` or V8's collection frees them (data then null).
struct Pixels {
    void *data;
};
// The pixels not yet freed, by address: the JavaScript thread only.
std::unordered_map<void *, Pixels *> &live() {
    static std::unordered_map<void *, Pixels *> pixels;
    return pixels;
}

/// An original opened by `open`, until `close` or V8's collection releases it (image then null).
struct Opened {
    fotufilm_image *image = nullptr;
};

struct RenderWork {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    fotufilm_engine *engine = nullptr;
    Opened *opened = nullptr; // render an opened original (not released here), or open `path`
    bool open_only = false;
    uint32_t output_width = 0, output_height = 0; // the size asked for, with `opened`
    std::string path, request, error, code;
    std::string profile; // a camera profile blob's bytes, empty for none
    uint8_t *pixels = nullptr;
    size_t bytes = 0;
    uint32_t width = 0, height = 0;
    bool describe = false, white = false;
    float x = 0, y = 0;
    int32_t orientation = 1; // the EXIF orientation the decode applied
};

void execute(napi_env, void *data) {
    auto *job = static_cast<RenderWork *>(data);
    char *error = nullptr;
    fotufilm_image *image = nullptr;
    if (job->opened) {
        image = job->opened->image;
        if (!image) {
            job->code = "open";
            job->error = "The original was closed before it rendered.";
            return;
        }
    } else {
        image = job->profile.empty()
            ? fotufilm_image_open(job->engine, job->path.c_str(), &error)
            : fotufilm_image_open_profiled(job->engine, job->path.c_str(),
                                           reinterpret_cast<const uint8_t *>(job->profile.data()),
                                           job->profile.size(), &error);
    }
    if (!image) {
        job->error = take(error);
        job->code = job->error.rfind("camera profile:", 0) == 0 ? "profile" : "open";
        return;
    }
    fotufilm_render_size(image, 0, &job->width, &job->height);
    if (job->open_only) {
        job->opened = new Opened{image};
        return;
    }
    if (job->describe) {
        job->white = fotufilm_image_as_shot_white(image, &job->x, &job->y) == 1;
        job->orientation = fotufilm_image_orientation(image);
        fotufilm_image_release(image);
        return;
    }
    // An opened original renders at the size its request's geometry gives.
    if (job->opened && job->output_width && job->output_height) {
        job->width = job->output_width;
        job->height = job->output_height;
    }
    const auto done = [&] { if (!job->opened) fotufilm_image_release(image); };
    job->bytes = size_t(job->width) * job->height * 8;
    job->pixels = static_cast<uint8_t *>(std::malloc(job->bytes));
    if (!job->pixels) {
        done();
        job->code = "render";
        job->error = "Out of memory for the rendered image.";
        return;
    }
    fotufilm_render_target target{0, FOTUFILM_PIXELS_RGBA16_DISPLAY_P3, job->pixels,
                                  size_t(job->width) * 8, job->bytes};
    fotufilm_render_info rendered{};
    const int32_t status = fotufilm_render(job->engine, image, job->request.c_str(), &target,
                                           &rendered, &error);
    done();
    if (status != FOTUFILM_OK) {
        job->code = "render";
        job->error = take(error);
        std::free(job->pixels);
        job->pixels = nullptr;
        return;
    }
    job->width = rendered.width;
    job->height = rendered.height;
}

void complete(napi_env env, napi_status, void *data) {
    auto *job = static_cast<RenderWork *>(data);
    if (job->open_only && job->code.empty()) {
        napi_value result, image, width, height;
        napi_create_object(env, &result);
        napi_create_external(
            env, job->opened, [](napi_env, void *data, void *) {
                auto *opened = static_cast<Opened *>(data);
                if (opened->image) fotufilm_image_release(opened->image);
                delete opened;
            }, nullptr, &image);
        napi_create_uint32(env, job->width, &width);
        napi_create_uint32(env, job->height, &height);
        napi_set_named_property(env, result, "image", image);
        napi_set_named_property(env, result, "width", width);
        napi_set_named_property(env, result, "height", height);
        napi_resolve_deferred(env, job->deferred, result);
    } else if (job->describe && job->code.empty()) {
        napi_value result, width, height, white = nullptr;
        napi_create_object(env, &result);
        napi_create_uint32(env, job->width, &width);
        napi_create_uint32(env, job->height, &height);
        napi_set_named_property(env, result, "width", width);
        napi_set_named_property(env, result, "height", height);
        if (job->white) {
            napi_value x, y;
            napi_create_object(env, &white);
            napi_create_double(env, job->x, &x);
            napi_create_double(env, job->y, &y);
            napi_set_named_property(env, white, "x", x);
            napi_set_named_property(env, white, "y", y);
        } else {
            napi_get_null(env, &white);
        }
        napi_set_named_property(env, result, "asShotWhite", white);
        napi_value orientation;
        napi_create_int32(env, job->orientation, &orientation);
        napi_set_named_property(env, result, "orientation", orientation);
        napi_resolve_deferred(env, job->deferred, result);
    } else if (!job->pixels) {
        napi_value message, code, error;
        napi_create_string_utf8(env, job->error.c_str(), job->error.size(), &message);
        napi_create_string_utf8(env, job->code.c_str(), job->code.size(), &code);
        napi_create_error(env, code, message, &error);
        napi_reject_deferred(env, job->deferred, error);
    } else {
        napi_value result, width, height, arraybuffer, buffer;
        napi_create_object(env, &result);
        napi_create_uint32(env, job->width, &width);
        napi_create_uint32(env, job->height, &height);
        // The pixels are freed by `release` as soon as the server has sent them, or, failing
        // that, when V8 collects the array; whichever comes first.
        const size_t bytes = size_t(job->width) * job->height * 8;
        auto *owned = new Pixels{job->pixels};
        live()[job->pixels] = owned;
        napi_create_external_arraybuffer(
            env, job->pixels, bytes,
            [](napi_env, void *, void *hint) {
                auto *pixels = static_cast<Pixels *>(hint);
                if (pixels->data) {
                    live().erase(pixels->data);
                    std::free(pixels->data);
                }
                delete pixels;
            },
            owned, &arraybuffer);
        napi_create_typedarray(env, napi_uint8_array, bytes, arraybuffer, 0, &buffer);
        napi_set_named_property(env, result, "width", width);
        napi_set_named_property(env, result, "height", height);
        napi_set_named_property(env, result, "pixels", buffer);
        napi_resolve_deferred(env, job->deferred, result);
    }
    napi_delete_async_work(env, job->work);
    delete job;
}

/// The profile argument at `index`, if given: a non-empty Uint8Array, or a thrown TypeError.
bool profile_argument(napi_env env, size_t argc, napi_value *argv, size_t index, std::string &profile) {
    napi_valuetype kind = napi_undefined;
    if (argc > index && napi_typeof(env, argv[index], &kind) != napi_ok) return false;
    if (kind == napi_undefined) return true;
    bool typed = false;
    napi_typedarray_type type = napi_int8_array;
    size_t length = 0, offset = 0;
    void *data = nullptr;
    napi_value buffer;
    if (napi_is_typedarray(env, argv[index], &typed) == napi_ok && typed)
        napi_get_typedarray_info(env, argv[index], &type, &length, &data, &buffer, &offset);
    if (!typed || type != napi_uint8_array || !length) {
        napi_throw_type_error(env, nullptr, "immich-render: a camera profile must be a non-empty Uint8Array.");
        return false;
    }
    profile.assign(static_cast<const char *>(data), length);
    return true;
}

napi_value open(napi_env env, napi_callback_info info) {
    size_t argc = 3;
    napi_value argv[3];
    CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
    std::string profile;
    if (!profile_argument(env, argc, argv, 2, profile)) return nullptr;
    auto *job = new RenderWork;
    job->open_only = true;
    job->engine = engine_argument(env, argv[0]);
    job->path = string_argument(env, argv[1]);
    job->profile = std::move(profile);
    napi_value promise, name;
    CHECK(napi_create_promise(env, &job->deferred, &promise));
    CHECK(napi_create_string_utf8(env, "immich-render-open", NAPI_AUTO_LENGTH, &name));
    CHECK(napi_create_async_work(env, nullptr, name, execute, complete, job, &job->work));
    CHECK(napi_queue_async_work(env, job->work));
    return promise;
}

napi_value close(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];
    CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
    void *data = nullptr;
    if (argc > 0 && napi_get_value_external(env, argv[0], &data) == napi_ok && data) {
        auto *opened = static_cast<Opened *>(data);
        if (opened->image) fotufilm_image_release(opened->image);
        opened->image = nullptr;
    }
    napi_value undefined;
    napi_get_undefined(env, &undefined);
    return undefined;
}

napi_value render(napi_env env, napi_callback_info info) {
    size_t argc = 5;
    napi_value argv[5];
    CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
    napi_valuetype target = napi_undefined;
    CHECK(napi_typeof(env, argv[1], &target));
    if (target == napi_external) {
        void *data = nullptr;
        CHECK(napi_get_value_external(env, argv[1], &data));
        auto *job = new RenderWork;
        job->engine = engine_argument(env, argv[0]);
        job->opened = static_cast<Opened *>(data);
        job->request = string_argument(env, argv[2]);
        if (argc > 4) {
            CHECK(napi_get_value_uint32(env, argv[3], &job->output_width));
            CHECK(napi_get_value_uint32(env, argv[4], &job->output_height));
        }
        napi_value promise, name;
        CHECK(napi_create_promise(env, &job->deferred, &promise));
        CHECK(napi_create_string_utf8(env, "immich-render", NAPI_AUTO_LENGTH, &name));
        CHECK(napi_create_async_work(env, nullptr, name, execute, complete, job, &job->work));
        CHECK(napi_queue_async_work(env, job->work));
        return promise;
    }
    std::string profile;
    bool typed = false;
    // A profile argument, when given, must be a non-empty Uint8Array: anything else is an error, never
    // a render without the profile.
    napi_valuetype kind = napi_undefined;
    if (argc > 3) CHECK(napi_typeof(env, argv[3], &kind));
    if (kind != napi_undefined) {
        napi_typedarray_type type = napi_int8_array;
        size_t length = 0, offset = 0;
        void *data = nullptr;
        napi_value buffer;
        if (napi_is_typedarray(env, argv[3], &typed) == napi_ok && typed)
            CHECK(napi_get_typedarray_info(env, argv[3], &type, &length, &data, &buffer, &offset));
        if (!typed || type != napi_uint8_array || !length) {
            napi_throw_type_error(env, nullptr, "immich-render: a camera profile must be a non-empty Uint8Array.");
            return nullptr;
        }
        profile.assign(static_cast<const char *>(data), length);
    }
    auto *job = new RenderWork;
    job->engine = engine_argument(env, argv[0]);
    job->path = string_argument(env, argv[1]);
    job->request = string_argument(env, argv[2]);
    job->profile = std::move(profile);
    napi_value promise, name;
    CHECK(napi_create_promise(env, &job->deferred, &promise));
    CHECK(napi_create_string_utf8(env, "immich-render", NAPI_AUTO_LENGTH, &name));
    CHECK(napi_create_async_work(env, nullptr, name, execute, complete, job, &job->work));
    CHECK(napi_queue_async_work(env, job->work));
    return promise;
}

napi_value original(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value argv[2];
    CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
    auto *job = new RenderWork;
    job->describe = true;
    job->engine = engine_argument(env, argv[0]);
    job->path = string_argument(env, argv[1]);
    napi_value promise, name;
    CHECK(napi_create_promise(env, &job->deferred, &promise));
    CHECK(napi_create_string_utf8(env, "immich-render-original", NAPI_AUTO_LENGTH, &name));
    CHECK(napi_create_async_work(env, nullptr, name, execute, complete, job, &job->work));
    CHECK(napi_queue_async_work(env, job->work));
    return promise;
}

struct ProbeWork {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    std::string path;
    bool opened = false;
    uint32_t width = 0, height = 0;
    std::string cameraModel;
};

// A camera raw's frame size, read from its header by LibRaw without decoding it: what the server
// checks against its pixel limit before a render starts. Null for anything LibRaw cannot open.
// On the thread pool, as a header read over a slow share would otherwise stall the server.
napi_value probe(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value argv[2];
    CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
    auto *job = new ProbeWork;
    job->path = string_argument(env, argv[1]);
    napi_value promise, name;
    CHECK(napi_create_promise(env, &job->deferred, &promise));
    CHECK(napi_create_string_utf8(env, "immich-render-probe", NAPI_AUTO_LENGTH, &name));
    CHECK(napi_create_async_work(
        env, nullptr, name,
        [](napi_env, void *data) {
            auto *job = static_cast<ProbeWork *>(data);
            libraw_data_t *raw = libraw_init(0);
            if (raw && libraw_open_file(raw, job->path.c_str()) == LIBRAW_SUCCESS) {
                job->opened = true;
                job->width = raw->sizes.width;
                job->height = raw->sizes.height;
                // The name a camera profile's UniqueCameraModel gives the camera (DNG 1.7.1,
                // p. 62): the DNG's own, else Adobe's make and model, which LibRaw normalises to.
                const auto &id = raw->idata;
                const char *unique = raw->color.UniqueCameraModel;
                if (id.dng_version && unique[0])
                    job->cameraModel.assign(unique, strnlen(unique, sizeof raw->color.UniqueCameraModel));
                else if (id.normalized_make[0] && id.normalized_model[0])
                    job->cameraModel = std::string(id.normalized_make, strnlen(id.normalized_make, sizeof id.normalized_make))
                        + " " + std::string(id.normalized_model, strnlen(id.normalized_model, sizeof id.normalized_model));
            }
            if (raw) libraw_close(raw);
        },
        [](napi_env env, napi_status, void *data) {
            auto *job = static_cast<ProbeWork *>(data);
            napi_value result;
            if (!job->opened) {
                napi_get_null(env, &result);
            } else {
                napi_value width, height;
                napi_create_object(env, &result);
                napi_create_uint32(env, job->width, &width);
                napi_create_uint32(env, job->height, &height);
                napi_set_named_property(env, result, "width", width);
                napi_set_named_property(env, result, "height", height);
                napi_value model;
                if (job->cameraModel.empty()) napi_get_null(env, &model);
                else napi_create_string_utf8(env, job->cameraModel.c_str(), job->cameraModel.size(), &model);
                napi_set_named_property(env, result, "cameraModel", model);
            }
            napi_resolve_deferred(env, job->deferred, result);
            napi_delete_async_work(env, job->work);
            delete job;
        },
        job, &job->work));
    CHECK(napi_queue_async_work(env, job->work));
    return promise;
}

// Frees a render's pixels now: the array is detached (zero length from then on) and its memory
// returned, so the next render does not wait on V8's collector for 200 MB. Unknown or already
// released pixels are ignored.
napi_value release(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value argv[1];
    CHECK(napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr));
    napi_value undefined;
    napi_get_undefined(env, &undefined);
    bool typed = false;
    if (argc < 1 || napi_is_typedarray(env, argv[0], &typed) != napi_ok || !typed) return undefined;
    napi_typedarray_type type;
    size_t length = 0, offset = 0;
    void *data = nullptr;
    napi_value arraybuffer;
    CHECK(napi_get_typedarray_info(env, argv[0], &type, &length, &data, &arraybuffer, &offset));
    void *base = nullptr;
    size_t bytes = 0;
    CHECK(napi_get_arraybuffer_info(env, arraybuffer, &base, &bytes));
    auto found = live().find(base);
    if (found == live().end()) return undefined;
    Pixels *pixels = found->second;
    live().erase(found);
    CHECK(napi_detach_arraybuffer(env, arraybuffer));
    std::free(pixels->data);
    pixels->data = nullptr;
    return undefined;
}

napi_value init(napi_env env, napi_value exports) {
    napi_property_descriptor properties[] = {
        {"create", nullptr, create, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"describe", nullptr, describe, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"render", nullptr, render, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"original", nullptr, original, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"probe", nullptr, probe, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"release", nullptr, release, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"open", nullptr, open, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"close", nullptr, close, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    napi_define_properties(env, exports, 8, properties);
    return exports;
}

} // namespace

NAPI_MODULE(immich_render, init)
