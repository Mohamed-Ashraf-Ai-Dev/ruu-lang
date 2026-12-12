#!/usr/bin/env python3
"""sha256 of one rectangle of a PNG, with no image library.

Why this exists: "the same frame is on the screen" is a claim about the app's canvas, not about the
status bar clock or a system notification that happened to appear between two screenshots. Comparing
whole screenshots compares chrome; this compares the rectangle the canvas was drawn into.

Usage: png-region-sha.py FILE X Y W H   -> prints the sha256 of that rectangle's pixels.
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
    if len(sys.argv) != 6:
        raise SystemExit("usage: png-region-sha.py FILE X Y W H")
    path, x, y, w, h = sys.argv[1], *map(int, sys.argv[2:6])
    pw, ph, ch, pixels = read_png(path)
    if x < 0 or y < 0 or w <= 0 or h <= 0 or x + w > pw or y + h > ph:
        raise SystemExit(f"{path}: rectangle {x},{y} {w}x{h} is outside the {pw}x{ph} image")
    digest = hashlib.sha256()
    for row in range(y, y + h):
        start = (row * pw + x) * ch
        digest.update(pixels[start:start + w * ch])
    print(digest.hexdigest())


main()
