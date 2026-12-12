#!/usr/bin/env python3
"""sha256 of one rectangle of a PNG, with no image library.

Why this exists: "the same frame is on the screen" is a claim about the app's canvas, not about the
status bar clock or a system notification that happened to appear between two screenshots. Comparing
whole screenshots compares chrome; this compares the rectangle the canvas was drawn into.

Usage: png-region-sha.py FILE X Y W H [--expect RRGGBB]
  -> prints "sha=<sha256> expected=<matched>/<total>" for that rectangle's pixels.
  --expect counts the pixels of that colour, so a crop of two blank screens cannot pass as the canvas:
  the run requires the fixture's own colour to be there before it compares anything.
Exits 1, with a reason, when the file is not an 8-bit PNG or the rectangle is outside it.
"""
import hashlib
import struct
import sys
import zlib


def read_png(path):
    data = open(path, "rb").read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise SystemExit(f"{path} is not a PNG")
    pos, idat, ihdr = 8, [], None
    while pos < len(data):
        (length,) = struct.unpack(">I", data[pos:pos + 4])
        ctype = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        if ctype == b"IHDR":
            ihdr = struct.unpack(">IIBBBBB", body)
        elif ctype == b"IDAT":
            idat.append(body)
        elif ctype == b"IEND":
            break
        pos += 12 + length
    if ihdr is None:
        raise SystemExit(f"{path} has no IHDR")
    w, h, depth, color, comp, filt, interlace = ihdr
    if depth != 8 or color not in (2, 6) or interlace != 0:
        raise SystemExit(f"{path}: only 8-bit RGB/RGBA non-interlaced PNGs are read (depth {depth}, colour {color}, interlace {interlace})")
    channels = 3 if color == 2 else 4
    raw = zlib.decompress(b"".join(idat))
    stride = w * channels
    out, prev, p = bytearray(), bytearray(stride), 0
    for _ in range(h):
        f = raw[p]; p += 1
        line = bytearray(raw[p:p + stride]); p += stride
        if f == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 255
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif f == 3:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 255
        elif f == 4:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                b = prev[i]
                c = prev[i - channels] if i >= channels else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 255
        elif f != 0:
            raise SystemExit(f"{path}: unknown PNG filter {f}")
        out += line
        prev = line
    return w, h, channels, bytes(out)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    expect = None
    for a in sys.argv[1:]:
        if a.startswith("--expect="):
            expect = tuple(int(a.split("=", 1)[1][i:i + 2], 16) for i in (0, 2, 4))
    if len(args) != 5:
        raise SystemExit("usage: png-region-sha.py FILE X Y W H [--expect=RRGGBB]")
    path, x, y, w, h = args[0], *map(int, args[1:5])
    pw, ph, ch, pixels = read_png(path)
    if x < 0 or y < 0 or w <= 0 or h <= 0 or x + w > pw or y + h > ph:
        raise SystemExit(f"{path}: rectangle {x},{y} {w}x{h} is outside the {pw}x{ph} image")
    digest = hashlib.sha256()
    matched = 0
    for row in range(y, y + h):
        start = (row * pw + x) * ch
        digest.update(pixels[start:start + w * ch])
        if expect is not None:
            line = pixels[start:start + w * ch]
            for i in range(0, len(line), ch):
                if (line[i], line[i + 1], line[i + 2]) == expect:
                    matched += 1
    total = w * h
    print(f"sha={digest.hexdigest()} expected={matched}/{total}" if expect else f"sha={digest.hexdigest()}")
    if expect is not None and matched * 10 < total * 9:
        raise SystemExit(f"{path}: only {matched} of {total} pixels in {x},{y} {w}x{h} are the expected colour {expect}, so this crop is not the fixture's canvas")


main()
