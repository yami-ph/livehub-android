#!/usr/bin/env python3
"""Build ABI-specific isolated native-extension payloads for an on-device import probe."""
from __future__ import annotations
import argparse
from pathlib import Path
import zipfile

REQUIRED = ("Crypto/Cipher/AES.pyc", "Crypto/Cipher/_raw_aes.abi3.so", "lxml/etree.so", "_cffi_backend.so")

def package(artifact: Path, output: Path, abi: str) -> None:
    matches = [p for p in artifact.rglob("site-packages") if (p / "lxml/etree.so").is_file()]
    if len(matches) != 1:
        raise SystemExit(f"{abi}: expected one native site-packages directory, found {len(matches)}")
    site = matches[0]
    missing = [name for name in REQUIRED if not (site / name).is_file()]
    if missing:
        raise SystemExit(f"{abi}: missing native extension files: {', '.join(missing)}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w") as archive:
        for folder in (site / "Crypto", site / "lxml"):
            for path in sorted(folder.rglob("*")):
                if path.is_file() and "__pycache__" not in path.parts:
                    compression = zipfile.ZIP_STORED if path.suffix == ".so" else zipfile.ZIP_DEFLATED
                    archive.write(path, path.relative_to(site).as_posix(), compress_type=compression)
        archive.write(site / "_cffi_backend.so", "_cffi_backend.so", compress_type=zipfile.ZIP_STORED)
    with zipfile.ZipFile(output) as archive:
        absent = [name for name in REQUIRED if name not in set(archive.namelist())]
        if absent:
            raise SystemExit(f"{abi}: output omitted: {', '.join(absent)}")
    print(f"[SUCCESS] {abi}: {len(archive.namelist())} files, {output.stat().st_size:,} bytes")

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--artifacts", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    for abi in ("arm64-v8a", "armeabi-v7a"):
        artifact = args.artifacts / f"streamlink-native-p4a-{abi}-poc"
        if not artifact.is_dir():
            raise SystemExit(f"Missing Actions artifact directory: {artifact}")
        package(artifact, args.output / f"{abi}.zip", abi)

if __name__ == "__main__":
    main()
