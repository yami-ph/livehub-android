#!/usr/bin/env python3
"""Build a safe, pure-Python Streamlink payload from universal wheels.

Native dependencies (lxml and pycryptodome) are deliberately excluded. This
artifact is a packaging proof only; it is not installed into the app runtime.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import zipfile

NATIVE_SUFFIXES = (".so", ".pyd", ".dll", ".dylib")
EXCLUDED = ["lxml", "pycryptodome"]
REQUIRED_WHEELS = {"streamlink", "certifi", "isodate", "pycountry", "pysocks",
                   "requests", "trio", "trio_websocket", "urllib3", "websocket_client"}


def normalized(name: str) -> str:
    return name.lower().replace("-", "_").replace(".", "_")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--wheels", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()

    wheels = sorted(args.wheels.glob("*.whl"))
    if not wheels:
        raise SystemExit("No wheels downloaded")
    packages: set[str] = set()
    entries: dict[str, bytes] = {}
    wheel_records = []

    for wheel in wheels:
        # A universal wheel must have the platform-independent 'any' tag.
        if not wheel.stem.endswith("-none-any") and not wheel.stem.endswith("-none-any"):
            raise SystemExit(f"Non-universal wheel rejected: {wheel.name}")
        package = normalized(wheel.name.split("-")[0])
        packages.add(package)
        digest = hashlib.sha256(wheel.read_bytes()).hexdigest()
        wheel_records.append({"file": wheel.name, "sha256": digest})
        with zipfile.ZipFile(wheel) as archive:
            for info in archive.infolist():
                if info.is_dir():
                    continue
                path = PurePosixPath(info.filename)
                if path.is_absolute() or ".." in path.parts:
                    raise SystemExit(f"Unsafe wheel path in {wheel.name}: {info.filename}")
                if info.filename.endswith(NATIVE_SUFFIXES):
                    raise SystemExit(f"Native extension found in supposedly pure wheel: {wheel.name}:{info.filename}")
                data = archive.read(info)
                prior = entries.get(info.filename)
                if prior is not None and prior != data:
                    raise SystemExit(f"Conflicting wheel payload file: {info.filename}")
                entries[info.filename] = data

    missing = REQUIRED_WHEELS - packages
    if missing:
        raise SystemExit("Missing required wheel(s): " + ", ".join(sorted(missing)))

    args.output.parent.mkdir(parents=True, exist_ok=True)
    temp = args.output.with_suffix(args.output.suffix + ".tmp")
    with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for name, data in sorted(entries.items()):
            out.writestr(name, data)
        manifest = {
            "purpose": "pure-Python Streamlink runtime payload proof; not installed by this build",
            "streamlink_version": "8.6.3",
            "packages": sorted(packages),
            "excluded_native_dependencies": EXCLUDED,
            "wheels": wheel_records,
        }
        out.writestr("livehub_streamlink_payload.json", json.dumps(manifest, indent=2) + "\n")
    os.replace(temp, args.output)
    print(f"[SUCCESS] Created {args.output} ({args.output.stat().st_size} bytes)")
    print(f"[INFO] Packages: {', '.join(sorted(packages))}")
    print("[INFO] Native dependencies intentionally excluded: lxml, pycryptodome")


if __name__ == "__main__":
    main()
