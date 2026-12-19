#!/usr/bin/env bash
# Runs inside the immich-app-build image; build.sh on the host starts it.
# The steps mirror the mise tasks in mobile/mise.toml and the mobile jobs in .github/workflows.
set -euo pipefail

REPO=/work/immich
MOBILE=$REPO/mobile
STAMPS=$MOBILE/.dart_tool/immich-app-build
RESULTS=/out/check
SDKMANAGER=(sdkmanager "--sdk_root=$ANDROID_HOME")

die() {
  echo "error: $*" >&2
  exit 1
}

flutter_default() { # the value Flutter's Gradle plugin gives flutter.<name>
  sed -n "s/^ *val $1: [A-Za-z]* = \"\{0,1\}\([^\"]*\)\"\{0,1\}\$/\1/p" \
    "$FLUTTER_ROOT/packages/flutter_tools/gradle/src/main/kotlin/FlutterExtension.kt"
}

ensure_sdk() {
  local platform ndk
  platform="platforms;android-$(flutter_default compileSdkVersion)"
  ndk="ndk;$(flutter_default ndkVersion)"
  if [[ ! -d $ANDROID_HOME/licenses ]]; then
    echo "== accepting Android SDK licences"
    yes 2>/dev/null | "${SDKMANAGER[@]}" --licenses >/dev/null || true
  fi
  local missing=()
  [[ -x $ANDROID_HOME/platform-tools/adb ]] || missing+=(platform-tools)
  [[ -d $ANDROID_HOME/${platform//;//} ]] || missing+=("$platform")
  [[ -d $ANDROID_HOME/${ndk//;//} ]] || missing+=("$ndk")
  if ((${#missing[@]})); then
    echo "== installing ${missing[*]}"
    "${SDKMANAGER[@]}" "${missing[@]}" >/dev/null
  fi
}

hash_files() { LC_ALL=C sort -z | xargs -0 -r sha256sum | sha256sum | cut -d' ' -f1; }
hash_paths() { find "$@" -type f -print0 | hash_files; }

# step <name> <file that must exist afterwards> <hash of the inputs> <command...>
step() {
  local name=$1 sentinel=$2 hash=$3 start=$SECONDS
  shift 3
  if [[ -e $sentinel && -f $STAMPS/$name && $(<"$STAMPS/$name") == "$hash" ]]; then
    echo "== $name: up to date"
    return
  fi
  echo "== $name"
  ("$@")
  mkdir -p "$STAMPS"
  echo "$hash" >"$STAMPS/$name"
  echo "== $name: $((SECONDS - start))s"
}

pub_get() {
  cd "$MOBILE"
  flutter pub get --enforce-lockfile
  # mobile/scripts/build_runner_patch.mjs, without Node.
  local dir
  dir=$(sed -n 's|.*"rootUri": "file://\(.*/build_runner-[^"]*\)".*|\1|p' .dart_tool/package_config.json)
  sed -i 's/for (final id in deletedOutputs) {/for (final id in deletedOutputs.difference(buildInputs.deletedSources.build().asSet())) {/' \
    "$dir/lib/src/build_plan/build_plan.dart"
}

native_bindings() {
  cd "$REPO/native/native_core"
  # build.rs writes the C header. Upstream runs `cargo build`; `check` runs the same build script without compiling the crates.
  cargo check --locked -p native_core_ffi
  flutter pub get
  dart run ffigen --config ffigen.yaml
}

pigeon() {
  cd "$MOBILE"
  local f
  for f in pigeon/*.dart; do dart run pigeon --input "$f"; done
  dart format lib/platform/ >/dev/null
}

translations() {
  cd "$MOBILE"
  dart run easy_localization:generate -S ../i18n
  dart run bin/generate_keys.dart
  dart format lib/generated/codegen_loader.g.dart lib/generated/translations.g.dart >/dev/null
}

build_runner() {
  cd "$MOBILE"
  dart run build_runner build
  dart format lib/routing/router.gr.dart >/dev/null
}

lib_sources() {
  find "$MOBILE/lib" -type f \( -name '*.dart' -o -name '*.drift' \) \
    ! -name '*.g.dart' ! -name '*.drift.dart' ! -name '*.freezed.dart' ! -name '*.gr.dart' ! -name '*.steps.dart' -print0
}

codegen() {
  cd "$REPO/open-api"
  step open-api "$MOBILE/generated/openapi/pubspec.yaml" \
    "$(hash_paths immich-openapi-specs.json openapitools.json templates patch bin/generate-dart-sdk.sh)" \
    bash ./bin/generate-dart-sdk.sh
  cd "$MOBILE"
  step pub-get .dart_tool/package_config.json \
    "$(hash_paths pubspec.yaml pubspec.lock packages/ui/pubspec.yaml generated/openapi/pubspec.yaml ../native/native_core/pubspec.yaml)" \
    pub_get
  step native-bindings ../native/native_core/lib/src/bindings.g.dart \
    "$(find ../native/Cargo.toml ../native/Cargo.lock ../native/crates ../native/native_core/ffigen.yaml -type f ! -path '*/include/*' -print0 | hash_files)" \
    native_bindings
  step pigeon lib/platform/native_sync_api.g.dart "$(hash_paths pigeon)" pigeon
  step translations lib/generated/translations.g.dart "$(hash_paths ../i18n bin/generate_keys.dart)" translations
  step drift-migrations lib/data/db/main/database.steps.dart \
    "$({ find build.yaml pubspec.lock drift_schemas/main -type f -print0; lib_sources | grep -z '/lib/data/db/'; } | hash_files)" \
    dart run drift_dev make-migrations
  step drift-schema test/drift/main/generated/schema.dart "$(hash_paths pubspec.lock drift_schemas/main)" \
    dart run drift_dev schema generate --data-classes --companions drift_schemas/main/ test/drift/main/generated/
  step build-runner lib/routing/router.gr.dart \
    "$({ find build.yaml pubspec.lock -type f -print0; lib_sources; } | hash_files)" \
    build_runner
}

build_tool() { # the newest installed copy of an Android build tool
  ls -d "$ANDROID_HOME"/build-tools/*/"$1" | sort -V | tail -1
}

hex() { tr -d ':' | tr 'A-F' 'a-f'; }

# keystore_cert <keystore> <alias> <name of the variable holding the password>
keystore_cert() {
  keytool -list -keystore "$1" -alias "$2" "-storepass:env" "$3" | sed -n 's/^Certificate fingerprint (SHA-256): //p' | hex
}

apk_cert() {
  "$(build_tool apksigner)" verify --print-certs "$1" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | hex
}

release_key_prop() { sed -n "s/^$1=//p" "$MOBILE/android/key.properties"; }

apk() { # apk [debug|release] [extra flutter build flags]
  local mode=${1:-release} start f signed expected=
  shift || true
  cd "$MOBILE"
  # build.gradle refuses a release without android/key.jks too; this says so before the build starts.
  case $mode in
    release)
      [[ -s android/key.jks && -s android/key.properties ]] \
        || die "the release keystore is not mounted. Build through build.sh apk release."
      ;;
    debug)
      [[ -s /root/.android/debug.keystore ]] \
        || die "debug.keystore is not mounted, so Gradle would sign with a new throwaway key. Build through build.sh."
      ;;
    *) die "apk takes debug or release, not '$mode'" ;;
  esac
  start=$SECONDS
  rm -f build/app/outputs/flutter-apk/*.apk
  # No --no-pub: Flutter's own pub get is what leaves dev-only plugins out of a release build.
  # --split-per-abi: without it the plugins' libraries for the other ABIs still go in the APK.
  flutter build apk "--$mode" --split-per-abi --target-platform "${TARGET_PLATFORM:-android-arm64}" "$@"
  echo "== flutter build apk --$mode: $((SECONDS - start))s"
  if [[ $mode == release ]]; then
    STOREPASS=$(release_key_prop storePassword)
    export STOREPASS
    expected=$(keystore_cert android/key.jks "$(release_key_prop keyAlias)" STOREPASS)
    unset STOREPASS
  fi
  for f in build/app/outputs/flutter-apk/app-*-"$mode".apk; do
    signed=$(apk_cert "$f")
    [[ $mode == debug || $signed == "$expected" ]] || die "$f is not signed by the release key (signer $signed)"
    cp "$f" "/out/immich-${f##*/app-}"
    echo "== ${HOST_OUT:-/out}/immich-${f##*/app-}"
    "$(build_tool aapt2)" dump badging "$f" \
      | sed -n "s/^\(package: name='[^']*' versionCode='[^']*' versionName='[^']*'\).*/   \1/p; s/^application-label:/   label: /p; s/^native-code:/   abi:/p"
    echo "   signer SHA-256: $signed"
  done
}

# build.sh gives this the host network: the Mac's adb server forwards the Dart VM service to the
# Mac's localhost, which OrbStack shares with a host-network container.
run() {
  cd "$MOBILE"
  exec flutter run "$@"
}

# try <name> <command...>: runs one part of the check, records a failure and carries on. Sets $failed.
try() {
  local name=$1 start=$SECONDS
  shift
  echo "== check: $name"
  failed=0
  # Not `if`/`||`: bash ignores `set -e` throughout a command it is testing.
  set +e
  (
    set -e
    "$@"
  )
  failed=$?
  set -e
  if ((failed)); then
    echo "$name" >>"$RESULTS/failures"
    echo "== check: $name FAILED ($((SECONDS - start))s)"
  else
    echo "== check: $name passed ($((SECONDS - start))s)"
  fi
}

ui_pub_get() {
  cd "$MOBILE/packages/ui"
  flutter pub get --enforce-lockfile
}

analyze() {
  cd "$MOBILE"
  dart analyze --fatal-infos 2>&1 | tee "$RESULTS/analyze.log"
}

format() {
  cd "$MOBILE"
  # Upstream's command, with `-o none` so that the gate reports and does not rewrite the checkout.
  # shellcheck disable=SC2046
  dart format -o none --set-exit-if-changed \
    $(find lib -name '*.dart' -not \( -name '*.g.dart' -o -name '*.drift.dart' -o -name '*.gr.dart' \)) 2>&1 | tee "$RESULTS/format.log"
}

unit_tests() {
  cd "$MOBILE"
  flutter test --reporter failures-only --file-reporter "json:$RESULTS/tests.json"
}

# Reads the test report: one line per test that did not pass goes to failures, the totals to summary.
test_report() {
  [[ -s $RESULTS/tests.json ]] || return 0
  jq -rs '
    (map(select(.type == "suite") | {key: (.suite.id | tostring), value: .suite.path}) | from_entries) as $suites
    | (map(select(.type == "testStart") | {key: (.test.id | tostring), value: .test}) | from_entries) as $tests
    | map(select(.type == "testDone" and .result != "success"))[]
    | $tests[.testID | tostring]
    | "test: \($suites[.suiteID | tostring] // "?") :: \(.name)"
    | gsub("/work/immich/mobile/"; "")' "$RESULTS/tests.json" | LC_ALL=C sort -u >"$RESULTS/failed-tests"
  jq -rs '
    map(select(.type == "testDone")) as $done
    | "tests: \($done | map(select(.result == "success" and (.hidden | not) and (.skipped | not))) | length) passed, "
      + "\($done | map(select(.skipped and (.hidden | not))) | length) skipped, "
      + "\($done | map(select(.result != "success")) | length) failed"' "$RESULTS/tests.json" >>"$RESULTS/summary"
}

# What upstream's "Run Dart Code Analysis" and "Unit Test Mobile" jobs run, less DCM, which needs a licence.
check() {
  rm -rf "$RESULTS"
  mkdir -p "$RESULTS"
  : >"$RESULTS/failures"
  : >"$RESULTS/summary"
  try codegen codegen
  ((failed)) && return 1
  try ui-pub-get ui_pub_get
  try analyze analyze
  echo "analyze: $(tail -n 1 "$RESULTS/analyze.log")" >>"$RESULTS/summary"
  try format format
  echo "format: $(tail -n 1 "$RESULTS/format.log")" >>"$RESULTS/summary"
  try tests unit_tests
  test_report
  if [[ -s $RESULTS/failed-tests ]]; then
    # The named tests stand in for the bare "tests" line.
    sed -i '/^tests$/d' "$RESULTS/failures"
    cat "$RESULTS/failed-tests" >>"$RESULTS/failures"
  fi
  touch "$RESULTS/complete"
  [[ ! -s $RESULTS/failures ]]
}

# Creates whichever signing keys /keys lacks. An existing key is never replaced: an installed app
# only accepts updates signed by the key it was installed with.
keys() {
  umask 077
  if [[ -e /keys/debug.keystore ]]; then
    echo "== debug.keystore: kept"
  else
    keytool -genkeypair -keystore /keys/debug.keystore -storetype PKCS12 -storepass android -keypass android \
      -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10950 -dname 'CN=Android Debug,O=Android,C=US'
    echo "== debug.keystore: created"
  fi
  if [[ -e /keys/release.jks && -e /keys/key.properties ]]; then
    echo "== release.jks: kept"
  elif [[ -e /keys/release.jks || -e /keys/key.properties ]]; then
    die "only one of release.jks and key.properties exists; neither was touched"
  else
    STOREPASS=$(head -c 48 /dev/urandom | base64 -w0 | tr -dc 'A-Za-z0-9' | cut -c1-40)
    export STOREPASS
    keytool -genkeypair -keystore /keys/release.jks -storetype PKCS12 -storepass:env STOREPASS -keypass:env STOREPASS \
      -alias immich -keyalg RSA -keysize 4096 -validity 36500 -dname 'CN=Immich personal build'
    {
      echo "# build.sh mounts this over mobile/android/key.properties, and release.jks over mobile/android/key.jks."
      echo "storePassword=$STOREPASS"
      echo "keyPassword=$STOREPASS"
      echo "keyAlias=immich"
      echo "storeFile=../key.jks"
    } >/keys/key.properties
    chmod 600 /keys/release.jks /keys/key.properties
    echo "== release.jks: created"
  fi
  STOREPASS=$(sed -n 's/^storePassword=//p' /keys/key.properties)
  export STOREPASS
  echo "   release certificate SHA-256: $(keystore_cert /keys/release.jks "$(sed -n 's/^keyAlias=//p' /keys/key.properties)" STOREPASS)"
  unset STOREPASS
}

cmd=${1:-apk}
shift || true
case $cmd in
  apk)
    ensure_sdk
    [[ -n ${SKIP_CODEGEN:-} ]] || codegen
    apk "$@"
    ;;
  codegen) codegen ;;
  check) check ;;
  run)
    ensure_sdk
    [[ -n ${SKIP_CODEGEN:-} ]] || codegen
    run "$@"
    ;;
  keys) keys ;;
  *) exec "$cmd" "$@" ;;
esac
