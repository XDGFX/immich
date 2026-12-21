# Building the Android app in Docker

`build.sh` builds, checks and runs the Immich Android app inside a container, so the Mac needs Docker
(OrbStack) and no Java, Flutter, Rust or Gradle. It builds the checkout it sits in, and works the same
from a git worktree. It replaces the `mise //mobile:*` tasks on this Mac; it does not build iOS.

## Commands

Run them from anywhere; `./build.sh` with no arguments lists them.

| Command | What it does |
| --- | --- |
| `image` | Builds the image. Happens by itself whenever `Dockerfile` or `in-container.sh` change. |
| `apk release` | Codegen if its inputs changed, then `out/immich-arm64-v8a-release.apk`, signed with the release key. |
| `apk debug` | The same for `out/immich-arm64-v8a-debug.apk`, signed with the debug key. |
| `check` | The gate for mobile changes; see below. |
| `run [flutter flags]` | `flutter run` on the phone, with hot reload; see below. |
| `adb <args>` | adb in the container, talking to the Mac's adb server. `adb devices` tests the link. |
| `codegen` | Codegen only. |
| `keys` | Creates whichever signing keys are missing. Never replaces one. |
| `clean` | Frees this checkout's build output and the Gradle build cache. |
| `clean --all` | Frees every volume, every image and `out/`. The next build downloads everything again. |
| anything else | Runs in the container from `mobile/`: `bash`, `flutter doctor -v`, `flutter test test/foo_test.dart`. |

After a build the script prints the APK's application id, version, ABI and the SHA-256 of the
certificate that signed it.

The release build is `app.alextran.immich.personal` and the debug build `app.alextran.immich.debug`.
Both install beside the Play Store app (`app.alextran.immich`) and beside each other, each with its own
data, and the Play Store never replaces either. All three claim the same links. For `immich://` and the
OAuth callback `app.immich://`, Android asks which app to open when more than one is installed.
`https://my.immich.app` links are verified only for the Play Store app; for another build they have to
be turned on under the app's "Open by default" setting.

Timings on an M-series Mac: image about 3 minutes; the first build or check in a new checkout 3 to
5 minutes; after that an APK takes about 1.5 minutes and `check` about 1.5 minutes.

## Where things live

| What | Where | Shared |
| --- | --- | --- |
| Toolchain | image `immich-app-build:<hash of Dockerfile and in-container.sh>`, about 6 GB | every checkout |
| Gradle distributions, dependencies and build cache | volume `immich-app-build-gradle` | every checkout |
| Dart packages | volume `immich-app-build-pub` | every checkout |
| Rust crates | volume `immich-app-build-cargo` | every checkout |
| Android SDK and NDK | volume `immich-app-build-android-sdk` | every checkout |
| Build output (`mobile/build`, `.dart_tool`, `android/.gradle`, `native/target`) | volume `immich-app-build-out-<folder>-<hash of the checkout's path>` | no |
| APKs and the last `check` result | `mobile/docker-build/out/`, git-ignored | no |
| Generated Dart, Kotlin and Swift | in the checkout, git-ignored | no |
| Signing keys | `~/.config/immich-app/` on the Mac | every checkout |

Build output is per checkout, so two worktrees can build at the same time. Each output volume is
labelled with its checkout's path, and every build or `clean` frees the output volumes of checkouts
that no longer exist, so removing a worktree is enough to get its 1 to 5 GB back. The shared volumes are
caches that their tools lock. Gradle runs with its daemon off (`GRADLE_OPTS`): daemons are listed in
the shared Gradle volume and reached over loopback, which two `run` containers share, so the second
would otherwise hand its build to the first one's daemon and checkout. Docker leaves empty folders in
the checkout where the output volume is mounted (`mobile/build` and the like); they are git-ignored.

`IMMICH_SRC=<path> ./build.sh ...` builds another checkout, one without this folder for instance. Its
APKs and `check` result go in `out/<folder>-<hash of its path>/` beside this script, so nothing
untracked is added to it.

## Signing keys

The keys live in `~/.config/immich-app/` (set `IMMICH_APP_KEYS` to use another folder), never in the
repository:

- `debug.keystore` signs debug builds. It is mounted where Gradle looks for it, `~/.android`.
- `release.jks` and `key.properties` (the passwords and alias) sign release builds. They are mounted,
  read-only, over `mobile/android/key.jks` and `mobile/android/key.properties`, which is where
  `android/app/build.gradle` looks. Nothing is copied into the checkout.

Android only installs an update signed by the key the installed app was signed with. Lose
`release.jks` or `key.properties` and the app on the phone has to be uninstalled, with its data, before
a new build installs. Keep a copy of the folder somewhere safe. `clean --all` does not touch it.

A release build stops with an error if the release key is missing, and again if the finished APK turns
out not to be signed by it. Stock `build.gradle` fell back to a debug key without saying so; here it
refuses, so `./build.sh flutter build apk --release` and `flutter run --release` in a shell fail the
same way, where only `apk release` and `run --release` mount the key. Upstream's pull request builds
(`PR_NUMBER` set) keep the fallback. `./build.sh keys` creates a missing key with a random password
and prints only the certificate fingerprint.

## check

`check` runs what upstream's CI runs for the mobile app in the "Run Dart Code Analysis" and "Unit Test
Mobile" jobs (`.github/workflows/static_analysis.yml`, `test.yml`):

1. `flutter pub get --enforce-lockfile`, for the app and for `packages/ui`
2. codegen
3. `dart analyze --fatal-infos`
4. `dart format --set-exit-if-changed` over upstream's file list, with `-o none` so it reports and
   does not rewrite. `./build.sh dart format lib` fixes what it reports.
5. `flutter test`
6. git shows no tracked file under `mobile`, `open-api`, `native` or `i18n` changed by codegen. Upstream
   has no such step for mobile, because the generated Dart is git-ignored; this catches a Drift schema
   or lockfile that codegen had to touch.

It runs every step, then lists each failure by name, failing tests one per line, and exits non-zero if
there are any. The logs and the test report stay in `out/check/`.

Stock 4.0.0 passes all of it: no analysis issues, 687 files formatted, 1786 tests passed, 1 skipped,
none failed. There are no known failures to allow for, so any failure comes from the change under test.

Not run: DCM (`dcm analyze`, `dcm check-unused-code`), which needs a licence; the i18n formatter
(`pnpm format:fix`), which needs Node; `check-mobile-patches`, which compares the OpenAPI spec with
upstream's main branch and matters only when `open-api/` changes; anything that needs a device.

Not run either, and the one to remember when `native/` changes: upstream's "Test & Lint Native Core"
job (`cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`,
`cargo test --workspace --locked`). The workspace includes the server's Node addon, which links
libvips, so upstream runs the job in the server's development image; this image has no libvips,
clippy or rustfmt. Of the Rust code, `check` covers only that the FFI crate type-checks (`cargo check`
during codegen); an APK build compiles it. No Rust test or lint runs.

## run

Not for Cal's phone: it installs the debug build, which he doesn't use. Put a release APK on it
instead (see the repo's `AGENTS.md`).

`./build.sh run` starts `flutter run` on the phone the Mac's adb server sees, in debug mode. In a
terminal, `r` hot-reloads, `R` restarts and `q` quits. Without a terminal, keep standard input open
and write the keys to it, for example through a FIFO:

```sh
mkfifo ctl && (./build.sh run -d SERIAL <ctl >run.log 2>&1 &) && exec 3>ctl
echo r >&3   # hot reload
echo q >&3   # quit
```

## Freeing disk

- `./build.sh clean` removes this checkout's output volume (5 to 6 GB after both build types) and the
  Gradle build cache, and prints what it freed. The next build takes a few minutes. Run it before
  deleting a worktree: the volume is named after the checkout's path and is not removed with it.
- `./build.sh clean --all` removes every `immich-app-build-*` volume, every image and `out/`: about
  25 GB. The next build downloads the SDK, the NDK and every dependency again.
- Docker's own build cache keeps the image's layers after that. `docker builder prune` frees them, but
  for every image on the Mac, not only this one.
- An edit to `Dockerfile` or `in-container.sh` makes a new image and leaves the old tag behind.
  `docker image ls immich-app-build` lists them; they share most layers, so removing one frees little.

`clean` refuses while this checkout is building, and `clean --all` while any checkout is.

## What still depends on the Mac

- Docker, with OrbStack in particular. The container is arm64, and Google ships aapt2, the NDK and
  Flutter's `gen_snapshot` for Linux only as x86-64; those run through the Rosetta that OrbStack
  registers in every container. Docker Desktop would need its own Rosetta setting, untested.
- `run` and `adb` use `--network host`, relying on OrbStack making the Mac's localhost the
  container's. That is how the container reaches the Mac's adb server and the forwarded Dart VM port.
- `run` and `adb` need adb on the Mac (`brew install android-platform-tools`) with its server started
  (`adb start-server`) and the phone authorised there. The container holds no adb keys.
- The two adb versions must match. The container's adb is the `platform-tools` in the SDK volume, the
  latest when it was first installed (37.0.3 now, as is the Mac's). On a mismatch the container's
  client kills the Mac's server and cannot start another. Bring both to the same version:
  `brew upgrade android-platform-tools` on the Mac, or
  `./build.sh sdkmanager --sdk_root=/cache/android-sdk platform-tools` for the container.
- `check` uses the Mac's git for its last step, and the scripts use `shasum` and `awk` from macOS.

## Known limits

- arm64 only. Other ABIs need more Rust targets (`RUST_ANDROID_TARGETS` in the Dockerfile) and
  `TARGET_PLATFORM`.
- Tool versions are pinned in the Dockerfile and must be changed by hand when `mobile/mise.toml`, the
  root `mise.toml` or `open-api/openapitools.json` change.
- The Android SDK volume is filled on first use. Two checkouts doing that first run at once would
  race; any later runs are safe together.
- A release build interrupted by closing the terminal can leave an empty `mobile/android/key.jks` and
  `key.properties` behind. They are git-ignored placeholders, not keys, and the next command removes them.
