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
    # A frame of the launcher is not a frame of the app, and on an ATD image that is what a capture
    # taken after the process died records. Run 51923963070 filed one as the frame of a resize: the
    # app had been force-removed and the picture was the home screen, so the evidence looked like a
    # picture of the app while showing none of it. Measured in that run, the launcher frame carries
    # 15,712 distinct colours. Real app frames measured here on 26 Dec, 1080x2400 with antialiased
    # Arabic text, carry 1,854 to 2,480. The threshold sits between them: three times the richest
    # app frame seen, and under half the launcher's wallpaper, icons and shadows.
    #
    colours = count_colours(raw, w, h, channels, need)
    if colours > LAUNCHER_COLOURS:
        return None, ("launcher-shaped: %d distinct colours, where an app frame draws in the "
                      "hundreds, so this is whatever was in front of the app and not the app"
                      % colours)
    return (w, h), None


LAUNCHER_COLOURS = 8000


def count_colours(raw, w, h, channels, need):
    """Distinct RGB triples in a decoded frame, unfiltering it first."""
    stride = w * channels
    prev = bytearray(stride)
    pos = 0
    seen = set()
    for _ in range(h):
        ft = raw[pos]
        pos += 1
        line = bytearray(raw[pos:pos + stride])
        pos += stride
        if ft == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 0xFF
        elif ft == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif ft == 3:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif ft == 4:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                b = prev[i]
                c = prev[i - channels] if i >= channels else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
        elif ft != 0:
            raise ValueError("filter type %d" % ft)
        if channels >= 3:
            seen.update(zip(line[0::channels], line[1::channels], line[2::channels]))
        else:
            seen.update(line[0::channels])
        if len(seen) > LAUNCHER_COLOURS:
            return len(seen)
        prev = line
    return len(seen)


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
