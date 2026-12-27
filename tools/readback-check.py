#!/usr/bin/env python3
"""Compare a framebuffer readback against the regions examples/device-readback/main.ruu declares.

WHY THIS IS NOT A CHECKSUM. The failure it exists for is a build that was green on every host
check and drew as horizontal tearing on a real phone. The host check compared the frame against a
recorded checksum, read back through the same seam that wrote it: fb_get applies the same coordinate
arithmetic as fb_set, so an offset, a stride or a clip error cancels out and the comparison says
"identical". A checksum can only ever say "different" anyway; this says WHICH WRITER wrote the wrong
pixels and WHERE the first one is, which is the difference between a red light and a diagnosis.

THREE EXITS, and the distinction is the point:
  0  PASS          every declared region matched
  1  RED           a region did not match; the failing writer and the first wrong coordinate are named
  2  PRECONDITION  nothing could be measured: the image or the spec could not be read, they disagree
                   about the size of the frame, or the spec declares no regions. A run that measured
                   nothing must not read as a frame that was wrong.

Inputs: an image in one of two forms, and the program's own spec lines.
  --format ppm  a binary P6 dump (the host shim writes this; used by the host-side test of this tool)
  --format raw  a `screencap` dump: uint32 width, height, format [, colorspace] then RGBA bytes. This
                is the display compositor's own copy of the frame and it touches neither fb_get nor
                the program's arithmetic, which is the whole reason the device check uses it.
"""
import argparse
import sys


def die(msg):
    print("PRECONDITION %s" % msg)
    print("READBACK: PRECONDITION (%s)" % msg)
    sys.exit(2)


def load_ppm(path):
    with open(path, "rb") as f:
        data = f.read()
    if not data.startswith(b"P6"):
        die("%s is not a binary PPM (P6)" % path)
    fields = []
    i = 2
    while len(fields) < 3:
        while i < len(data) and data[i:i + 1].isspace():
            i += 1
        if data[i:i + 1] == b"#":
            while i < len(data) and data[i:i + 1] != b"\n":
                i += 1
            continue
        start = i
        while i < len(data) and not data[i:i + 1].isspace():
            i += 1
        fields.append(int(data[start:i]))
    i += 1  # one whitespace byte after the maxval
    w, h, maxval = fields
    if maxval != 255:
        die("PPM maxval is %d, expected 255" % maxval)
    px = data[i:]
    if len(px) < w * h * 3:
        die("PPM carries %d bytes of pixels, %dx%d needs %d" % (len(px), w, h, w * h * 3))
    return w, h, 3, px, "ppm"


def load_raw(path):
    with open(path, "rb") as f:
        data = f.read()
    if len(data) < 16:
        die("%s is too short to be a screencap dump (%d bytes)" % (path, len(data)))
    w = int.from_bytes(data[0:4], "little")
    h = int.from_bytes(data[4:8], "little")
    fmt = int.from_bytes(data[8:12], "little")
    if w <= 0 or h <= 0 or w > 20000 or h > 20000:
        die("screencap header does not describe a frame: %dx%d" % (w, h))
    # Android 9+ writes a fourth word (the colorspace); older versions write three. The file size
    # decides, and a size that fits neither is a precondition failure rather than a guess.
    for header in (16, 12):
        if len(data) == header + w * h * 4:
            break
    else:
        die("screencap size %d does not fit %dx%d RGBA with a 12- or 16-byte header"
            % (len(data), w, h))
    if fmt not in (1, 2, 3, 4, 5, 6):
        die("screencap pixel format %d is not one this checker knows" % fmt)
    return w, h, 4, data[header:], "raw"


def load_spec(path):
    spec = {}
    checks = []
    with open(path, "r", errors="replace") as f:
        for line in f:
            line = line.strip()
            if not line.startswith("readback "):
                continue
            body = line[len("readback "):]
            kind, _, rest = body.partition(" ")
            fields = {}
            for tok in rest.split():
                k, _, v = tok.partition("=")
                fields[k] = v
            if kind == "spec":
                spec = fields
            elif kind == "check":
                checks.append(fields)
    if not spec:
        die("%s carries no 'readback spec' line: the program never declared the frame" % path)
    if not checks:
        die("%s carries no 'readback check' lines: there is nothing to compare" % path)
    return spec, checks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--image", required=True)
    ap.add_argument("--format", choices=["ppm", "raw"], required=True)
    ap.add_argument("--spec", required=True, help="file holding the program's readback lines")
    ap.add_argument("--max-report", type=int, default=8, help="failing checks to name in full")
    a = ap.parse_args()

    iw, ih, bpp, px, kind = load_ppm(a.image) if a.format == "ppm" else load_raw(a.image)
    spec, checks = load_spec(a.spec)

    sw = int(spec.get("w", "-1"))
    sh = int(spec.get("h", "-1"))
    if sw <= 0 or sh <= 0:
        die("the program declared a frame of %dx%d" % (sw, sh))
    if (sw, sh) != (iw, ih):
        die("the program drew %dx%d but the readback is %dx%d: the canvas is not 1:1 with what was "
            "captured, so nothing about the drawing can be concluded" % (sw, sh, iw, ih))

    bg = int(spec.get("bg", "0")) & 0xFFFFFFFF
    bgr, bgg, bgb = (bg >> 24) & 255, (bg >> 16) & 255, (bg >> 8) & 255

    def pixel(x, y):
        o = (y * iw + x) * bpp
        return px[o], px[o + 1], px[o + 2]

    failed = []
    checked_pixels = 0
    for c in checks:
        cid = c.get("id", "?")
        writer = c.get("writer", "?")
        mode = c.get("mode", "exact")
        try:
            x0, y0, x1, y1 = (int(c["x0"]), int(c["y0"]), int(c["x1"]), int(c["y1"]))
            rgba = int(c["rgba"]) & 0xFFFFFFFF
        except (KeyError, ValueError):
            failed.append((cid, writer, mode, "the check line is incomplete: %r" % (c,), 0, 0))
            continue
        x0, y0 = max(0, x0), max(0, y0)
        x1, y1 = min(iw, x1), min(ih, y1)
        if x1 <= x0 or y1 <= y0:
            failed.append((cid, writer, mode, "the region is empty after clamping to the frame", 0, 0))
            continue
        er, eg, eb = (rgba >> 24) & 255, (rgba >> 16) & 255, (rgba >> 8) & 255
        total = (x1 - x0) * (y1 - y0)
        checked_pixels += total
        wrong = 0
        first = None
        anchor = pixel(x0, y0) if mode == "uniform" else None
        for y in range(y0, y1):
            for x in range(x0, x1):
                r, g, b = pixel(x, y)
                if mode == "exact":
                    bad = (r, g, b) != (er, eg, eb)
                elif mode == "differs":
                    bad = (r, g, b) == (er, eg, eb)
                elif mode == "uniform":
                    bad = (r, g, b) != anchor
                else:
                    bad = False
                if bad:
                    wrong += 1
                    if first is None:
                        first = (x, y, (r, g, b))
        if mode == "uniform" and anchor == (bgr, bgg, bgb):
            wrong = total
            if first is None:
                first = (x0, y0, anchor)
            detail = ("the region is entirely the background: nothing was drawn there "
                      "(expected a uniform colour that is not the background)")
        elif wrong:
            x, y, got = first
            want = ("not %02x%02x%02x" % (er, eg, eb)) if mode == "differs" else (
                "%02x%02x%02x" % anchor) if mode == "uniform" else ("%02x%02x%02x" % (er, eg, eb))
            detail = "first wrong pixel at (%d,%d): expected %s, got %02x%02x%02x" % (
                x, y, want, got[0], got[1], got[2])
        if wrong:
            failed.append((cid, writer, mode, detail, wrong, total))

    named = 0
    for cid, writer, mode, detail, wrong, total in failed:
        if named < a.max_report:
            print("RED check=%s writer=%s mode=%s: %s; %d of %d pixels wrong in the region"
                  % (cid, writer, mode, detail, wrong, total))
            named += 1
    if failed:
        writers = sorted(set(f[1] for f in failed))
        print("READBACK: RED (%d of %d checks failed, writers: %s) over %d pixels of a %dx%d %s readback"
              % (len(failed), len(checks), ", ".join(writers), checked_pixels, iw, ih, kind))
        return 1
    print("READBACK: PASS (%d checks, %d pixels, image %dx%d %s, program frame %dx%d)"
          % (len(checks), checked_pixels, iw, ih, kind, sw, sh))
    return 0


if __name__ == "__main__":
    sys.exit(main())
