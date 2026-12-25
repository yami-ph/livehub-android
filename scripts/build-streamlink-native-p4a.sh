#!/usr/bin/env bash
set -euo pipefail

ABI="${1:?usage: build-streamlink-native-p4a.sh ABI}"
case "$ABI" in
  arm64-v8a|armeabi-v7a) ;;
  *) echo "::error::Unsupported Android ABI: $ABI"; exit 2 ;;
esac

ROOT="$PWD"
OUT="$ROOT/build/streamlink-native-p4a/$ABI"
STORAGE="$ROOT/build/p4a-storage-$ABI"
P4A_VERSION="v2026.05.09"
PYTHON_VERSION="3.12.11"
NDK_VERSION="27.1.12297006"
mkdir -p "$OUT" "$STORAGE"

echo "[INFO] Installing pinned python-for-android $P4A_VERSION"
python -m pip install --upgrade "git+https://github.com/kivy/python-for-android.git@$P4A_VERSION"

P4A_ROOT="$(python -c 'import pathlib, pythonforandroid; print(pathlib.Path(pythonforandroid.__file__).resolve().parent)')"
test -f "$P4A_ROOT/recipes/python3/__init__.py"
test -f "$P4A_ROOT/recipes/hostpython3/__init__.py"
test -f "$P4A_ROOT/recipes/lxml/__init__.py"
test -f "$P4A_ROOT/recipes/pycryptodome/__init__.py"

echo "[INFO] Pinning both host and target interpreters to CPython $PYTHON_VERSION"
sed -i "s/version = '3.14.2'/version = '$PYTHON_VERSION'/" "$P4A_ROOT/recipes/python3/__init__.py"
sed -i "s/version = \"3.14.2\"/version = \"$PYTHON_VERSION\"/" "$P4A_ROOT/recipes/hostpython3/__init__.py"

echo "[INFO] Updating lxml recipe to a Python 3.12-compatible source release"
sed -i "s/version = '4.8.0'/version = '5.4.0'/" "$P4A_ROOT/recipes/lxml/__init__.py"
grep -F "version = '$PYTHON_VERSION'" "$P4A_ROOT/recipes/python3/__init__.py"
grep -F "version = \"$PYTHON_VERSION\"" "$P4A_ROOT/recipes/hostpython3/__init__.py"
grep -F "version = '5.4.0'" "$P4A_ROOT/recipes/lxml/__init__.py"

# lxml 5.x must use p4a's already-built Android libxml2/libxslt archives.
# Its --static option belongs to setup.py, not pip; p4a forwards
# setup_extra_args to "pip install", so patch lxml's setupinfo flags instead.
LXML_RECIPE="$P4A_ROOT/recipes/lxml/__init__.py"
python - "$LXML_RECIPE" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
marker = "class LXMLRecipe(CompiledComponentsPythonRecipe):"
method = """class LXMLRecipe(CompiledComponentsPythonRecipe):
    def install_python_package(self, arch, name=None, env=None, is_dir=True):
        from pathlib import Path
        setupinfo = Path(self.get_build_dir(arch.arch)) / "setupinfo.py"
        source = setupinfo.read_text()
        static_line = "OPTION_STATIC = staticbuild or has_option('static')"
        deps_line = "OPTION_BUILD_LIBXML2XSLT = staticbuild or has_option('static-deps')"
        if source.count(static_line) != 1 or source.count(deps_line) != 1:
            raise RuntimeError("Unexpected lxml 5.4.0 setupinfo static-option layout")
        source = source.replace(static_line, "OPTION_STATIC = True")
        source = source.replace(
            deps_line, "OPTION_BUILD_LIBXML2XSLT = has_option('static-deps')"
        )
        setupinfo.write_text(source)
        print("[INFO] Patched lxml to statically link p4a Android libraries")
        super().install_python_package(arch, name=name, env=env, is_dir=is_dir)
"""
if source.count(marker) != 1:
    raise SystemExit('Expected exactly one p4a LXMLRecipe class declaration')
if "Patched lxml to statically link p4a Android libraries" in source:
    raise SystemExit('lxml static-link recipe patch already exists; refusing duplicate')
path.write_text(source.replace(marker, method))
PY
grep -F "Patched lxml to statically link p4a Android libraries" "$LXML_RECIPE"

# p4a's Android PyProjectRecipe installs Cython into hostpython, but its
# default isolated PEP 517 build cannot see that prerequisite. Reuse the
# prepared hostpython environment for this recipe's wheel build.
ANDROID_RECIPE="$P4A_ROOT/recipes/android/__init__.py"
python - "$ANDROID_RECIPE" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
marker = "class AndroidRecipe(IncludedFilesBehaviour, PyProjectRecipe):"
replacement = marker + "\n    extra_build_args = ['--no-isolation']"
if source.count(marker) != 1:
    raise SystemExit('Expected exactly one p4a AndroidRecipe class declaration')
if "extra_build_args = ['--no-isolation']" in source:
    raise SystemExit('Android no-isolation option already exists; refusing duplicate')
path.write_text(source.replace(marker, replacement))
PY
grep -F "extra_build_args = ['--no-isolation']" "$ANDROID_RECIPE"

# CPython's grp extension cannot compile on Android: the NDK omits
# setgrent/getgrent/endgrent. Mark only this optional stdlib module unavailable.
PYTHON3_RECIPE="$P4A_ROOT/recipes/python3/__init__.py"
python - "$PYTHON3_RECIPE" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1])
source = path.read_text()
marker = "'ac_cv_header_bzlib_h=no',"
replacement = marker + "\n        'py_cv_module_grp=n/a',  # Android NDK lacks POSIX group database APIs"
if source.count(marker) != 1:
    raise SystemExit('Expected exactly one CPython Android configure marker')
if 'py_cv_module_grp=n/a' in source:
    raise SystemExit('grp configure override already exists; refusing duplicate')
path.write_text(source.replace(marker, replacement))
PY
grep -F "py_cv_module_grp=n/a" "$PYTHON3_RECIPE"

export ANDROIDSDK="$ANDROID_HOME"
export ANDROIDNDK="$ANDROID_HOME/ndk/$NDK_VERSION"
export ANDROIDAPI=35
export NDKAPI=24
test -f "$ANDROIDNDK/source.properties"

echo "[INFO] Building CPython $PYTHON_VERSION + pycryptodome 3.23.0 + lxml 5.4.0 for $ABI"
p4a create \
  --dist_name="livehub-streamlink-$ABI" \
  --bootstrap=service_library \
  --requirements=python3,pycryptodome,lxml \
  --arch="$ABI" \
  --android_api=35 \
  --ndk-api=24 \
  --sdk_dir="$ANDROIDSDK" \
  --ndk_dir="$ANDROIDNDK" \
  --ndk_version="$NDK_VERSION" \
  --storage-dir="$STORAGE" \
  --debug

DIST_ROOT="$STORAGE/dists"
DIST="$(find "$DIST_ROOT" -mindepth 1 -maxdepth 1 -type d -name "livehub-streamlink-$ABI*" -print -quit)"
if [ -z "$DIST" ]; then
  echo "::error::python-for-android did not produce the expected distribution"
  find "$STORAGE" -maxdepth 4 -type d | head -100
  exit 1
fi

echo "[INFO] Checking the distribution for both required native modules"
find "$DIST" -type f \( -path '*/lxml/etree*.so' -o -path '*/Crypto/*/*.so' \) -print | tee "$OUT/native-modules.txt"
grep -q '/lxml/etree.*\.so$' "$OUT/native-modules.txt"
grep -q '/Crypto/.*/.*\.so$' "$OUT/native-modules.txt"

cp -a "$DIST" "$OUT/distribution"
{
  echo "abi=$ABI"
  echo "python=$PYTHON_VERSION"
  echo "pycryptodome=3.23.0"
  echo "lxml=5.4.0"
  echo "ndk=$NDK_VERSION"
  echo "api=24"
  echo "status=compiled; embedded-runtime import not yet proven"
} > "$OUT/BUILD-MANIFEST.txt"

tar -C "$OUT" -czf "$OUT/streamlink-native-$ABI.tar.gz" distribution native-modules.txt BUILD-MANIFEST.txt
echo "[SUCCESS] Android native dependency distribution built for $ABI"
ls -lh "$OUT/streamlink-native-$ABI.tar.gz"
