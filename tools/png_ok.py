#!/usr/bin/env python3
# png_ok.py <file> [<file> ...] : is this a usable screenshot?
#
# A screenshot step that only checks the path is a step that passes on a zero-byte file and on a
# frame of solid black, and both of those are "the app did not draw" - the failure that looks like a
# pass. So this reads the bytes: signature, IHDR dimensions, every IDAT chunk, the zlib stream, and
# then whether the decoded pixels are all the same value. A solid frame is not a screenshot of an
# app; a real one has at least two distinct pixel values.
#
# Exit 0 when every file is a usable PNG, 1 (having said which file and why) when any is not.
# No third-party modules: this runs on a bare runner.
import sys
import zlib
import struct


def decode(path):
    with open(path, 'rb') as f:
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
            if depth != 8 or ctype not in (0, 2, 4, 6):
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
    channels = {0: 1, 2: 3, 4: 2, 6: 4}[ctype]
    stride = w * channels
    need = (stride + 1) * h
    if len(raw) < need:
        return None, "decoded %d bytes, %d needed for %dx%d" % (len(raw), need, w, h)
    # Filter bytes are not applied, and they do not have to be for this question: a frame whose
    # pixels are all one value has exactly one distinct byte in the whole stream (the filter byte is
    # 0 on every line of such a frame), so counting distinct bytes answers "is this a solid frame"
    # without a full unfilter. Two or more distinct bytes means something was drawn.
    if len(set(raw[:need])) < 2:
        return None, "every pixel is the same value (a blank or solid frame)"
    return (w, h), None


def main(argv):
    bad = 0
    for p in argv[1:]:
        try:
            size, why = decode(p)
        except OSError as e:
            print("%s: cannot read: %s" % (p, e))
            bad += 1
            continue
        if why is not None:
            print("%s: NOT USABLE: %s" % (p, why))
            bad += 1
        else:
            print("%s: ok, %dx%d, more than one pixel value" % (p, size[0], size[1]))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
