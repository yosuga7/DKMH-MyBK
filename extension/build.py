"""Build Chrome and Firefox MV3 extension packages using Python stdlib only."""

from __future__ import annotations

import json
import shutil
import struct
import zipfile
import zlib
from pathlib import Path

EXT_ROOT = Path(__file__).resolve().parent
SRC_DIR = EXT_ROOT / "src"
ICONS_DIR = SRC_DIR / "icons"
DIST_DIR = EXT_ROOT / "dist"


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)


def _create_badge_png(size: int) -> bytes:
    """Render a crisp blue rounded-square PNG icon with a white lightning bolt."""
    pixels = bytearray()
    radius = size * 0.22
    cx = (size - 1) / 2.0
    cy = (size - 1) / 2.0
    half = size / 2.0 - 0.5

    for y in range(size):
        pixels.append(0)  # filter type 0 (None)
        ny = (y - cy) / (size / 2.0)
        for x in range(size):
            nx = (x - cx) / (size / 2.0)

            # Rounded-square signed distance
            dx = max(0.0, abs(x - cx) - (half - radius))
            dy = max(0.0, abs(y - cy) - (half - radius))
            in_badge = (dx * dx + dy * dy) <= (radius * radius)

            if not in_badge:
                pixels.extend((0, 0, 0, 0))
                continue

            # Crisp 7-vertex lightning bolt polygon in normalized coords [-1, 1]
            # Upper triangle: (0.14, -0.64), (-0.40, 0.04), (0.06, 0.04)
            # Lower triangle: (-0.06, -0.04), (0.40, -0.04), (-0.14, 0.64)
            def _in_tri(px: float, py: float, ax: float, ay: float, bx: float, by: float, cx2: float, cy2: float) -> bool:
                d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
                d2 = (px - cx2) * (by - cy2) - (bx - cx2) * (py - cy2)
                d3 = (px - ax) * (cy2 - ay) - (cx2 - ax) * (py - ay)
                has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
                has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
                return not (has_neg and has_pos)

            in_bolt = _in_tri(nx, ny, 0.16, -0.66, -0.42, 0.06, 0.08, 0.06) or _in_tri(
                nx, ny, -0.08, -0.06, 0.42, -0.06, -0.16, 0.66
            )

            if in_bolt:
                pixels.extend((248, 250, 252, 255))
            else:
                # Subtle vertical gradient (#0284c7 -> #0f172a)
                t = y / max(1, size - 1)
                r = int(2 + t * 13)
                g = int(132 - t * 90)
                b = int(199 - t * 120)
                pixels.extend((r, g, b, 255))

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(pixels), level=9)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )


def generate_icons() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    for size in (16, 48, 128):
        (ICONS_DIR / f"icon{size}.png").write_bytes(_create_badge_png(size))


def _copy_sources(target_dir: Path) -> None:
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    for item in SRC_DIR.rglob("*"):
        if item.name == "manifest.base.json":
            continue
        rel = item.relative_to(SRC_DIR)
        dest = target_dir / rel
        if item.is_dir():
            dest.mkdir(parents=True, exist_ok=True)
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, dest)


def _zip_dir(source_dir: Path, out_file: Path) -> None:
    with zipfile.ZipFile(out_file, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(source_dir.rglob("*")):
            if file_path.is_file():
                zf.write(file_path, file_path.relative_to(source_dir).as_posix())


def build_all() -> dict[str, Path]:
    generate_icons()
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    base_manifest = json.loads((SRC_DIR / "manifest.base.json").read_text(encoding="utf-8"))

    # 1. Chrome / Edge / Brave / Coc Coc target
    chrome_dir = DIST_DIR / "chrome"
    _copy_sources(chrome_dir)
    chrome_manifest = dict(base_manifest)
    chrome_manifest["background"] = {"service_worker": "background.js"}
    (chrome_dir / "manifest.json").write_text(
        json.dumps(chrome_manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    chrome_zip = DIST_DIR / "mybk-dkmh-chrome.zip"
    _zip_dir(chrome_dir, chrome_zip)

    # 2. Firefox MV3 target
    firefox_dir = DIST_DIR / "firefox"
    _copy_sources(firefox_dir)
    firefox_manifest = dict(base_manifest)
    firefox_manifest["background"] = {"scripts": ["background.js"]}
    firefox_manifest["browser_specific_settings"] = {
        "gecko": {
            "id": "mybk-dkmh-helper@hcmut.local",
            "strict_min_version": "109.0",
        }
    }
    (firefox_dir / "manifest.json").write_text(
        json.dumps(firefox_manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    firefox_xpi = DIST_DIR / "mybk-dkmh-firefox.xpi"
    _zip_dir(firefox_dir, firefox_xpi)

    return {
        "chrome_dir": chrome_dir,
        "firefox_dir": firefox_dir,
        "chrome_zip": chrome_zip,
        "firefox_xpi": firefox_xpi,
    }


if __name__ == "__main__":
    outputs = build_all()
    for name, path in outputs.items():
        print(f"{name}: {path}")
