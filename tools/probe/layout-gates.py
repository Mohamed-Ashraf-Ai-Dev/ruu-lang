#!/usr/bin/env python3
"""Apply the bit-256 gates to a COPY of the masrofy tree, for the layout/string probe.

The class split's last bucket is called "the layout and the strings", and it still draws: ui::arc,
ui::track_ring, ui::mask_round and the monogram discs carry no mask bit, so they run inside a bucket
whose name says they are not there. This adds bit 256 to those four call sites and flips PROF, so a
probe can switch them off and measure what the bucket's name claimed was the whole of it.

Every edit is anchored and the script REFUSES if an anchor is missing, because a probe that silently
patched nothing would print a number for work it never switched off. It writes nothing outside the
tree it is given, and the workflow runs it on a copy.
"""
import io
import sys

# One bit per call site, so the probe can name which of the four is the cost rather than only their sum.
# The four together are bit 3840, which is what the probe uses for "all the ungated drawing off".
GATES = [
    ("arc", 256, "pub fn arc(c: &mut gfx::Canvas, cx: int32, cy: int32, r: int32, thick: int32, pct: int64, col: uint32) {\n"),
    ("track_ring", 512, "pub fn track_ring(c: &mut gfx::Canvas, cx: int32, cy: int32, r: int32, thick: int32, col: uint32) {\n"),
    ("mask_round", 1024, "pub fn mask_round(c: &mut gfx::Canvas, x: int32, y: int32, w: int32, h: int32, r: int32, bg: uint32) {\n"),
    ("monogram", 2048, "pub fn monogram(c: &mut gfx::Canvas, f: &ttf::Font, dx: int32, cx: int32, cy: int32, r: int32, letter: string, px: int64, col: uint32, ink: uint32) {\n"),
]
UI_GATES = [(sig, sig + "  if pf_skip(%d) { return; }\n" % bit) for _name, bit, sig in GATES]

PROF_FROM = "const PROF: bool = false;\n"
PROF_TO = "const PROF: bool = true;\n"


def patch(path, edits):
    s = io.open(path, encoding="utf-8").read()
    for old, new in edits:
        if s.count(old) != 1:
            sys.exit(
                "refusing: the anchor for a gate appears %d times in %s, so this script would not switch off "
                "what it says it switches off: %r" % (s.count(old), path, old.splitlines()[0])
            )
        s = s.replace(old, new, 1)
    io.open(path, "w", encoding="utf-8").write(s)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: layout-gates.py <tree>")
    tree = sys.argv[1].rstrip("/")
    patch(tree + "/examples/masrofy/ui.ruu", UI_GATES + [(PROF_FROM, PROF_TO)])
    print(
        "layout-gates: PROF flipped and one mask bit per call site added in %s/examples/masrofy/ui.ruu: %s"
        % (tree, ", ".join("%s=%d" % (n, b) for n, b, _s in GATES))
    )


if __name__ == "__main__":
    main()
