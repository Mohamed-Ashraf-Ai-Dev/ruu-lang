#!/usr/bin/env python3
# png_ok.py <file> [<file> ...] : is this a usable screenshot?
#
# A screenshot step that only checks the path is a step that passes on a zero-byte file and on a
# frame of solid black, and both of those are "the app did not draw" - the failure that looks like a
# pass. So this reads the bytes: signature, IHDR dimensions, every IDAT chunk, the zlib stream, and
# then whether the decoded pixels are all the same value. A solid frame is not a screenshot of an
# app; a real one has at least two distinct pixels.
#
# THE PIXELS ARE UNFILTERED BEFORE THEY ARE COUNTED, AND THAT IS THE WHOLE POINT OF THIS VERSION.
# The previous version counted distinct bytes in the decompressed stream and said in a comment that a
# uniform frame has exactly one distinct byte because "the filter byte is 0 on every line of such a
# frame". That assumption is false for any encoder that picks filters per line, which is what ffmpeg
# and libpng both do: a solid black 340x110 frame written by ffmpeg carries filter bytes 1 and 4, so
# the stream holds three distinct byte values and a blank frame was reported as "more than one pixel
# value". It passed a frame with nothing drawn in it - the exact case this file exists to catch, and
# the case behind the blank window the device runs produced on 27 Dec 2026. The filters are now
# applied, and what is counted is distinct PIXELS, so a solid red frame (bytes 255 and 0) is also
# caught, which a byte count would have passed.
#
# It stays cheap: rows are unfiltered one at a time and the walk stops at the first pixel that differs
# from the first one, so a real screenshot costs about one row and only a solid frame costs the whole
# image.
#
# Exit 0 when every file is a usable PNG, 1 (having said which file and why) when any is not.
# No third-party modules: this runs on a bare runner.
import sys
import zlib
import struct

CHANNELS = {0: 1, 2: 3, 4: 2, 6: 4}


def decode(path):
    with open(path, "rb") as f:
        data = f.read()
    if len(data) == 0:
        return None, "zero bytes"
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None, "not a PNG (bad signature)"
    i = 8
    w = h = None
    idat = []
    while i + 8 <= len(data):
        (ln,) = struct.unpack(">I", data[i:i + 4])
        typ = data[i + 4:i + 8]
        body = data[i + 8:i + 8 + ln]
        if len(body) != ln:
            return None, "truncated chunk %r" % typ
        if typ == b"IHDR":
            w, h, depth, ctype = struct.unpack(">IIBB", body[:10])
            if w == 0 or h == 0:
                return None, "IHDR says %dx%d" % (w, h)
            if depth != 8 or ctype not in CHANNELS:
                return None, "unsupported PNG (depth %d, colour type %d)" % (depth, ctype)
        elif typ == b"IDAT":
            idat.append(body)
        elif typ == b"IEND":
            break
        i += 12 + ln
    if w is None:
        return None, "no IHDR"
    if not idat:
        return None, "no IDAT"
    try:
        raw = zlib.decompress(b"".join(idat))
    except Exception as e:
        return None, "IDAT does not decompress: %s" % e
    channels = CHANNELS[ctype]
    stride = w * channels
    need = (stride + 1) * h
    if len(raw) < need:
        return None, "decoded %d bytes, %d needed for %dx%d" % (len(raw), need, w, h)
    return (w, h, channels, stride, raw), None


def unfilter_row(ftype, line, prev, bpp, stride):
    """Apply one PNG filter. line is the filtered bytes; prev is the row above, already unfiltered."""
    if ftype == 0:
        return line
    if ftype == 1:
        for x in range(bpp, stride):
            line[x] = (line[x] + line[x - bpp]) & 0xFF
        return line
    if ftype == 2:
        for x in range(stride):
            line[x] = (line[x] + prev[x]) & 0xFF
        return line
    if ftype == 3:
        for x in range(stride):
            left = line[x - bpp] if x >= bpp else 0
            line[x] = (line[x] + ((left + prev[x]) >> 1)) & 0xFF
        return line
    if ftype == 4:
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0
            b = prev[x]
            c = prev[x - bpp] if x >= bpp else 0
            p = a + b - c
            pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
            pred = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
            line[x] = (line[x] + pred) & 0xFF
        return line
    return None


def has_two_pixels(w, h, channels, stride, raw):
    """True as soon as a pixel differs from the first one. Returns (answer, why) - why is set when a
    filter type in the file is not one of the five PNG defines, which is a fact about the file and
    not a verdict about the picture."""
    prev = bytearray(stride)
    i = 0
    first = None
    for _ in range(h):
        ftype = raw[i]
        i += 1
        line = bytearray(raw[i:i + stride])
        i += stride
        line = unfilter_row(ftype, line, prev, channels, stride)
        if line is None:
            return None, "unknown filter type %d" % ftype
        if first is None:
            first = bytes(line[:channels])
            # a row can differ from the first pixel inside itself, so look at the rest of row one too
            for x in range(channels, stride, channels):
                if bytes(line[x:x + channels]) != first:
                    return True, None
        else:
            for x in range(0, stride, channels):
                if bytes(line[x:x + channels]) != first:
                    return True, None
        prev = line
    return False, None


def main(argv):
    bad = 0
    for p in argv[1:]:
        try:
            got, why = decode(p)
        except OSError as e:
            print("%s: cannot read: %s" % (p, e))
            bad += 1
            continue
        if why is not None:
            print("%s: NOT USABLE: %s" % (p, why))
            bad += 1
            continue
        w, h, channels, stride, raw = got
        two, why = has_two_pixels(w, h, channels, stride, raw)
        if why is not None:
            print("%s: NOT USABLE: %s" % (p, why))
            bad += 1
        elif not two:
            print("%s: NOT USABLE: every pixel is the same value (a blank or solid frame)" % p)
            bad += 1
        else:
            print("%s: ok, %dx%d, more than one pixel value" % (p, w, h))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
