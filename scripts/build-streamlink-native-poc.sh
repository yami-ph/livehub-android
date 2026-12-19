#!/usr/bin/env bash
set -euo pipefail

PACKAGE="${1:?usage: build-streamlink-native-poc.sh PACKAGE VERSION}"
VERSION="${2:?usage: build-streamlink-native-poc.sh PACKAGE VERSION}"
WORK="$PWD/build/streamlink-native/$PACKAGE"
SOURCE="$WORK/source"
WHEELHOUSE="$WORK/wheelhouse"

case "$PACKAGE" in
  pycryptodome|lxml) ;;
  *) echo "::error::Unsupported native dependency: $PACKAGE"; exit 2 ;;
esac

rm -rf "$WORK"
mkdir -p "$SOURCE" "$WHEELHOUSE"
echo "[INFO] Downloading $PACKAGE==$VERSION source distribution"
python -m pip download --no-deps --no-binary=:all: --dest "$SOURCE" "$PACKAGE==$VERSION"

ARCHIVE="$(find "$SOURCE" -maxdepth 1 -type f | head -n 1)"
test -n "$ARCHIVE"
tar -xf "$ARCHIVE" -C "$SOURCE"
SOURCE_DIR="$(find "$SOURCE" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
test -n "$SOURCE_DIR"
test -f "$SOURCE_DIR/pyproject.toml" || test -f "$SOURCE_DIR/setup.py"

export ANDROID_API_LEVEL=24
export CIBW_BUILD=cp312-android_arm64_v8a
export CIBW_ARCHS_ANDROID=arm64_v8a
export CIBW_BUILD_FRONTEND=build
if [ "$PACKAGE" = "lxml" ]; then
  export CIBW_ENVIRONMENT_ANDROID="STATIC_DEPS=true"
fi

echo "[INFO] Cross-compiling CPython 3.12 / Android ARM64 / API 24+"
python -m cibuildwheel "$SOURCE_DIR" --platform android --only cp312-android_arm64_v8a --output-dir "$WHEELHOUSE"

WHEEL="$(find "$WHEELHOUSE" -maxdepth 1 -type f -name '*.whl' -print -quit)"
if [ -z "$WHEEL" ]; then
  echo "::error::No Android ARM64 wheel was produced for $PACKAGE"
  exit 1
fi
case "$(basename "$WHEEL")" in
  *android*arm64*) ;;
  *) echo "::error::Unexpected wheel platform tag: $WHEEL"; exit 1 ;;
esac

python - "$WHEEL" "$PACKAGE" "$VERSION" <<'PY'
import hashlib, json, pathlib, sys, zipfile
wheel = pathlib.Path(sys.argv[1])
package, version = sys.argv[2:]
with zipfile.ZipFile(wheel) as zf:
    native = [n for n in zf.namelist() if n.endswith((".so", ".dylib", ".dll", ".pyd"))]
    if not native:
        raise SystemExit("Wheel contains no native extension; refusing false-positive POC")
manifest = {
    "purpose": "experimental Android native dependency wheel; not installed into the app",
    "package": package,
    "version": version,
    "wheel": wheel.name,
    "sha256": hashlib.sha256(wheel.read_bytes()).hexdigest(),
    "native_entries": native,
    "requires_device_import_test": True,
}
wheel.with_suffix(".poc.json").write_text(json.dumps(manifest, indent=2) + "\n")
print("[SUCCESS] Wheel structurally validated; embedded-runtime import remains unproven")
print("[INFO] Native entries:", ", ".join(native))
PY
ls -lh "$WHEEL" "$WHEEL".poc.json
