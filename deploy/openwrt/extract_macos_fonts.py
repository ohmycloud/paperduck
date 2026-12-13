#!/usr/bin/env python3
"""Extract PingFang SC Regular and Semibold TTFs from macOS PingFang.ttc.

Uses only the Python standard library so OpenWrt deployment works without
extra Python packages and avoids copying the full ~75 MB multi-locale TTC
to router flash.
"""

from __future__ import annotations

import glob
import os
import struct
import sys

SEARCH_PATTERNS = [
    "/System/Library/AssetsV2/com_apple_MobileAsset_Font*/**/*.asset/AssetData/PingFang.ttc",
    "/System/Library/Fonts/PingFang.ttc",
]

WANTED = {
    ("PingFang SC", "Regular"): "PingFangSC-Regular.ttf",
    ("PingFang SC", "Semibold"): "PingFangSC-Semibold.ttf",
}


def find_pingfang_ttc() -> str:
    for pattern in SEARCH_PATTERNS:
        matches = sorted(glob.glob(pattern, recursive=True))
        if matches:
            return matches[-1]
    raise FileNotFoundError(
        "PingFang.ttc not found on this host; pass --font <file-or-dir> instead."
    )


def parse_sfnt(data: bytes, offset: int):
    sfnt_ver, num_tables, search_range, entry_selector, range_shift = struct.unpack_from(
        ">IHHHH", data, offset
    )
    tables = {}
    pos = offset + 12
    for _ in range(num_tables):
        tag, checksum, tbl_off, tbl_len = struct.unpack_from(">4sIII", data, pos)
        tables[tag.decode("ascii")] = (checksum, tbl_off, tbl_len)
        pos += 16
    return sfnt_ver, search_range, entry_selector, range_shift, tables


def get_name_strings(data: bytes, tables: dict) -> dict[int, str]:
    _, off, _ = tables["name"]
    _, count, str_off = struct.unpack_from(">HHH", data, off)
    names: dict[int, str] = {}
    pos = off + 6
    for _ in range(count):
        plat, enc, lang, name_id, length, n_off = struct.unpack_from(">HHHHHH", data, pos)
        pos += 12
        raw = data[off + str_off + n_off : off + str_off + n_off + length]
        if plat == 3 and enc == 1 and lang == 0x0409:
            names[name_id] = raw.decode("utf-16-be", errors="replace")
        elif plat == 1 and enc == 0 and lang == 0 and name_id not in names:
            names[name_id] = raw.decode("mac_roman", errors="replace")
    return names


def write_ttf(
    data: bytes,
    sfnt_ver: int,
    search_range: int,
    entry_selector: int,
    range_shift: int,
    tables: dict,
    out_path: str,
) -> None:
    tags = sorted(tables.keys())
    header = struct.pack(">IHHHH", sfnt_ver, len(tags), search_range, entry_selector, range_shift)
    cur_off = 12 + len(tags) * 16
    records = []
    chunks = []
    for tag in tags:
        checksum, tbl_off, tbl_len = tables[tag]
        chunk = data[tbl_off : tbl_off + tbl_len]
        pad = (4 - (tbl_len % 4)) % 4
        records.append(struct.pack(">4sIII", tag.encode("ascii"), checksum, cur_off, tbl_len))
        chunks.append(chunk + b"\x00" * pad)
        cur_off += tbl_len + pad
    tmp_path = f"{out_path}.tmp"
    with open(tmp_path, "wb") as f:
        f.write(header)
        for rec in records:
            f.write(rec)
        for chunk in chunks:
            f.write(chunk)
    os.replace(tmp_path, out_path)


def main() -> int:
    if len(sys.argv) < 2 or len(sys.argv) > 3:
        print(f"Usage: {sys.argv[0]} <output-dir> [PingFang.ttc]", file=sys.stderr)
        return 2

    out_dir = sys.argv[1]
    ttc_path = sys.argv[2] if len(sys.argv) == 3 else find_pingfang_ttc()
    os.makedirs(out_dir, exist_ok=True)

    # Reuse already-extracted files when present and non-empty.
    if all(
        os.path.isfile(os.path.join(out_dir, name))
        and os.path.getsize(os.path.join(out_dir, name)) > 0
        for name in WANTED.values()
    ):
        return 0

    with open(ttc_path, "rb") as f:
        data = f.read()

    tag, _major, _minor, num_fonts = struct.unpack_from(">4sHHI", data, 0)
    if tag != b"ttcf":
        raise ValueError(f"Not a valid TrueType Collection: {ttc_path}")
    offsets = struct.unpack_from(f">{num_fonts}I", data, 12)

    extracted = 0
    for off in offsets:
        sfnt_ver, sr, es, rs, tables = parse_sfnt(data, off)
        names = get_name_strings(data, tables)
        fam = names.get(16) or names.get(1, "")
        sub = names.get(17) or names.get(2, "")
        filename = WANTED.get((fam, sub))
        if filename:
            out_path = os.path.join(out_dir, filename)
            write_ttf(data, sfnt_ver, sr, es, rs, tables, out_path)
            size_mb = os.path.getsize(out_path) / (1024 * 1024)
            print(f"Extracted {filename} ({size_mb:.2f} MB) from {ttc_path}")
            extracted += 1

    if extracted == 0:
        raise RuntimeError(f"No PingFang SC faces found inside {ttc_path}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"Font extraction failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
