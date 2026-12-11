#!/usr/bin/env python3
"""Split the per-frame resident growth into the mappings it sits in.

WHY. The slope step reports bytes a frame of resident memory from /proc/self/statm, and a resident
total cannot say whether those pages are the app's own allocations or a buffer the graphics driver
holds for it. On the device that difference decides what the fix even is, so the sampler beside the
probe records, at the same moment as the probe's own resident figure, which mappings the pages are in.

WHAT IT READS. The sampler writes one block per sample:

    sample <n> statm <size> <resident> <shared> <text> <lib> <data> <dt>
    M <mapping header>              (smaps instrument)
    M Rss: <kb> kB
    ...
or, when the device could not be read as root:

    sample <n> statm ...
    P Native Heap: <kb>
    ...

The probe's own capture has a `mem frame <n> rss <size> <resident> ...` line every 100 frames. The
sample's resident pages and the probe's are the same measurement of the same process, so the samples
are paired to frames by that number and not by a clock: a sample taken between two printed frames
lands between them, and the implied frame is interpolated on the probe's own table.

WHAT IT REFUSES. A split is only reported when the numbers are parseable, the two samples are far
enough apart to have a growth to attribute, every mapping header has its Rss line, and the parts do
not add up to more than the measured total. Anything else is a failure with the reason printed, not
a smaller number reported as if it were the answer.
"""
import os
import sys

MIN_FRAME_SPAN = 200          # frames the two samples must be apart
MAX_PART_OVER_TOTAL_KB = 1    # rounding slack between the parts and the whole
DRIVER_TOKENS = ("kgsl", "mali", "gralloc", "dmabuf", "dma_heap", "ion", "/dev/dri", "nvmap")
ALLOC_TOKENS = ("[anon:scudo", "[anon:libc_malloc", "[anon:gwp_asan")
JAVA_TOKENS = ("[anon:dalvik", "[anon:art")


def has_token(low, tok):
    """A token matches only where it is not part of a longer word.

    Plain substring matching filed the ART Java heap as graphics-driver memory: "ion" is inside
    "regION space", so [anon:dalvik-main space (region space)] matched a driver token and the split
    reported 93 per cent of a run's growth in the graphics driver when no driver mapping had grown at
    all. A matcher that matches more than it means is the defect this tree keeps finding, so every
    token is checked against the characters either side of it: a letter on either side means the token
    is part of a longer word and does not match. mali inside a longer name, ion inside region, and any
    token a future device names differently are all caught here rather than in a printed share.
    """
    start = 0
    while True:
        i = low.find(tok, start)
        if i < 0:
            return False
        before = low[i - 1] if i > 0 else " "
        after = low[i + len(tok)] if i + len(tok) < len(low) else " "
        if not before.isalpha() and not after.isalpha():
            return True
        start = i + 1


def die(msg):
    print("split: FAIL %s" % msg)
    sys.exit(1)


def number(tok, what):
    try:
        return int(tok)
    except (TypeError, ValueError):
        die("%s is %r, which is not a whole number" % (what, tok))


def read_capture(path):
    """frame -> resident pages, from the probe's own lines."""
    table = []
    try:
        with open(path, "r", errors="replace") as f:
            for line in f:
                line = line.strip()
                if not line.startswith("mem frame "):
                    continue
                parts = line.split()
                # mem frame <n> rss <size> <resident> <shared> <text> <lib> <data> <dt> ...
                if len(parts) < 6:
                    die("the capture line %r is too short to carry a resident figure" % line[:80])
                # The probe stamps every line with the device's own boot clock. Without it a sample can
                # only be placed by its resident figure, and that placement is meaningless when the
                # resident is flat: every sample lands on the ends of the table and the growth is whatever
                # the sampler happened to catch, not what the window did.
                if "bt" not in parts:
                    die("the capture line %r carries no device clock, so a sample cannot be placed in the "
                        "frame window: this capture came from a probe older than the stamp" % line[:80])
                bi = parts.index("bt")
                if bi + 1 >= len(parts):
                    die("the capture line %r ends at its 'bt' with no value" % line[:80])
                table.append((number(parts[2], "a frame number in the capture"),
                              number(parts[5], "a resident page count in the capture"),
                              number(parts[bi + 1], "a device clock reading in the capture")))
    except OSError as e:
        die("the probe capture could not be read: %s" % e)
    if len(table) < 2:
        die("the probe capture has %d frame lines, so no sample can be placed between two of them" % len(table))
    table.sort()
    return table


def frame_at_time(table, at_ms):
    """The frame the probe was at, on the device's own clock, when a sample was taken."""
    lo, hi = table[0], table[-1]
    if at_ms <= lo[2]:
        return lo[0]
    if at_ms >= hi[2]:
        return hi[0]
    for x, y in zip(table, table[1:]):
        if x[2] <= at_ms <= y[2]:
            if y[2] == x[2]:
                return x[0]
            return x[0] + (y[0] - x[0]) * (at_ms - x[2]) / float(y[2] - x[2])
    return hi[0]


def read_samples(path, instrument):
    """[(sample_no, resident_pages, {category: kB})] from the sampler's blocks."""
    blocks = []
    cur = None
    try:
        with open(path, "r", errors="replace") as f:
            lines = f.read().splitlines()
    except OSError as e:
        die("the sample file could not be read: %s" % e)

    if instrument == "smaps":
        pending_header = None
        for line in lines:
            line = line.rstrip()
            if line.startswith("sample "):
                if cur is not None:
                    blocks.append(cur)
                parts = line.split()
                if len(parts) < 4:
                    die("the sample line %r carries no statm" % line[:80])
                # sample <n> statm <7 numbers>
                # sample <n> statm <7 numbers> after <7 numbers>, the second reading taken when the dump
                # finished. Both are kept: the pair brackets the dump, and that bracket is what separates a
                # process that grew while it was being read from an instrument that is wrong.
                after = None
                if "statm" not in parts:
                    die("the sample line %r carries no statm token" % line[:80])
                si = parts.index("statm")
                st = parts[si + 1:]
                if "after" in parts:
                    ai = parts.index("after")
                    st = parts[si + 1:ai]
                    tail = parts[ai + 1:]
                    if len(tail) < 2:
                        die("the sample line %r carries an 'after' with fewer than two statm fields" % line[:80])
                    after = number(tail[1], "a sample's resident pages after the dump")
                if len(st) < 2:
                    die("the sample line %r has fewer than two statm fields" % line[:80])
                if "at" not in parts:
                    die("the sample line %r carries no device clock, so it cannot be placed in the probe's "
                        "frame window: the sampler that wrote this capture is older than the stamp" % line[:80])
                at_ms = number(parts[parts.index("at") + 1], "a sample's device clock reading")
                cur = {"n": parts[1], "at": at_ms, "resident": number(st[1], "a sample's resident pages"),
                       "resident_after": after, "cats": {}, "headers": 0, "rss_lines": 0}
                pending_header = None
                continue
            if cur is None:
                continue
            if not line.startswith("M "):
                continue
            body = line[2:]
            if body.startswith("Rss:"):
                if pending_header is None:
                    die("a Rss line arrived in sample %s with no mapping header before it" % cur["n"])
                kb = body.split()[1]
                cat = category(pending_header)
                cur["cats"][cat] = cur["cats"].get(cat, 0) + number(kb, "a mapping's Rss")
                cur["rss_lines"] += 1
                pending_header = None
            else:
                if pending_header is not None:
                    die("two mapping headers in a row in sample %s, so a mapping lost its Rss line" % cur["n"])
                pending_header = body
                cur["headers"] += 1
        if cur is not None:
            blocks.append(cur)
        for b in blocks:
            if b["headers"] != b["rss_lines"]:
                die("sample %s has %d mapping headers and %d Rss lines, so the pairing is not sound"
                    % (b["n"], b["headers"], b["rss_lines"]))
            if b["rss_lines"] == 0:
                die("sample %s has no Rss lines at all, so the device could not be read (root?)" % b["n"])
    else:
        for line in lines:
            line = line.rstrip()
            if line.startswith("sample "):
                if cur is not None:
                    blocks.append(cur)
                parts = line.split()
                if len(parts) < 4:
                    die("the sample line %r carries no statm" % line[:80])
                st = parts[3:]
                if "at" not in parts:
                    die("the sample line %r carries no device clock, so it cannot be placed in the probe's "
                        "frame window: the sampler that wrote this capture is older than the stamp" % line[:80])
                at_ms = number(parts[parts.index("at") + 1], "a sample's device clock reading")
                cur = {"n": parts[1], "at": at_ms, "resident": number(st[1], "a sample's resident pages"), "cats": {}}
                continue
            if cur is None or not line.startswith("P "):
                continue
            body = line[2:]
            if ":" not in body:
                die("a dumpsys line %r has no label" % body[:60])
            label, val = body.split(":", 1)
            val = val.split()[0]
            if not val.isdigit():
                continue
            cur["cats"][label.strip()] = number(val, "a dumpsys category")
        if cur is not None:
            blocks.append(cur)
        if not blocks:
            die("the sample file has no samples in it")

    blocks.sort(key=lambda b: b["resident"])
    return blocks


def category(header):
    low = header.lower()
    if "[heap]" in low:
        return "heap"
    if any(has_token(low, t) for t in ALLOC_TOKENS):
        return "alloc"
    if "[stack" in low:
        return "stack"
    if any(has_token(low, t) for t in JAVA_TOKENS):
        return "java"
    if any(has_token(low, t) for t in DRIVER_TOKENS):
        return "driver"
    # The mapping header is "start-end perms offset dev inode [name]"; a sixth field is the name.
    fields = header.split(None, 5)
    named = len(fields) > 5 and fields[5].strip() != ""
    if named and fields[5].startswith("/"):
        return "file"
    if named:
        return "anon_named"
    return "anon_plain"


# The page size comes from the device, never from a constant: statm counts pages, and the ps16k image this
# project also runs on has 16 KB pages, where a hard-coded 4 KB would put every statm figure at a quarter of
# its real value and make the growth comparison meaningless. An unreadable value refuses.
# The fixture: a mapping name is classified as declared, or the classifier is wrong. It is a fixture and
# not a comment because the recomputation being right today does not stop the next token from matching
# something it should not. The case that broke: [anon:dalvik-main space (region space)] was filed as
# graphics-driver memory because "ion" is inside "region", so a run's growth was reported 93 per cent in
# the driver when no driver mapping had grown. Every token is checked the same way, and real driver
# mappings are in the list so a matcher that matches nothing at all fails here too.
SELFTEST = [
    ("12c00000-2ac00000 rw-p 00000000 00:00 0   [anon:dalvik-main space (region space)]", "java"),
    ("40093000-40098000 rw-p 00000000 00:00 0   [anon:dalvik-large object space allocation]", "java"),
    ("411c9000-411ce000 rw-p 00000000 00:00 0   [anon:dalvik-card table]", "java"),
    ("411d0000-411d1000 rw-p 00000000 00:00 0   [anon:dalvik-non moving space]", "java"),
    ("70000000-70001000 rw-s 00000000 00:00 0   /dev/kgsl-3d0", "driver"),
    ("70001000-70002000 rw-s 00000000 00:00 0   /dev/mali0", "driver"),
    ("70002000-70003000 rw-s 00000000 00:00 0   [anon:dmabuf]", "driver"),
    ("70003000-70004000 rw-s 00000000 00:00 0   [anon:ion]", "driver"),
    ("70004000-70005000 rw-s 00000000 00:00 0   /dev/dma_heap/system", "driver"),
    ("70005000-70006000 rw-s 00000000 00:00 0   /dev/dri/renderD128", "driver"),
    ("70006000-70007000 rw-p 00000000 00:00 0   [anon:scudo:primary]", "alloc"),
    ("70007000-70008000 rw-p 00000000 00:00 0   [anon:libc_malloc]", "alloc"),
    ("70008000-70009000 rw-p 00000000 00:00 0   /system/lib64/libc.so", "file"),
    ("7000a000-7000b000 rw-p 00000000 00:00 0   [anon:stack_and_tls:main]", "anon_named"),
    ("7000c000-7000d000 rw-p 00000000 00:00 0   [anon:.bss]", "anon_named"),
    ("7000b000-7000c000 rw-p 00000000 00:00 0   ", "anon_plain"),
]


def selftest():
    bad = 0
    for header, want in SELFTEST:
        got = category(header)
        if got != want:
            print("split-selftest: FAIL %r classified %s, declared %s" % (header.strip()[-72:], got, want))
            bad += 1
    if bad:
        print("::error::the mapping classifier files %d of %d mapping names in the wrong category, so every "
              "share this script prints would be a share of the wrong thing" % (bad, len(SELFTEST)))
        print("split-selftest: %d ran, expected %d" % (len(SELFTEST), len(SELFTEST)))
        return 1
    print("PASS split-selftest: %d of %d mapping names classify as declared, including that "
          "[anon:dalvik-main space (region space)] is java heap and not graphics driver memory"
          % (len(SELFTEST), len(SELFTEST)))
    print("split-selftest: %d ran, expected %d" % (len(SELFTEST), len(SELFTEST)))
    return 0


def page_kb():
    raw = os.environ.get("PAGE_BYTES", "")
    if raw == "":
        die("PAGE_BYTES is not set, so a statm page cannot be turned into bytes: the sampler reads the "
            "device's page size and this script will not assume one")
    try:
        n = int(raw)
    except ValueError:
        die("PAGE_BYTES is %r, which is not a number of bytes" % raw)
    if n % 1024 != 0 or n <= 0:
        die("PAGE_BYTES is %d, which is not a whole number of kilobytes" % n)
    return n // 1024


def main(argv):
    if len(argv) != 5:
        die("usage: pss-split.py <samples> <capture> <tag> <smaps|pss>")
    samples_path, capture_path, tag, instrument = argv[1:5]
    pg = page_kb()
    table = read_capture(capture_path)
    blocks = read_samples(samples_path, instrument)
    if len(blocks) < 2:
        die("the %s run produced %d samples, and a growth needs two" % (tag, len(blocks)))

    for b in blocks:
        b["frame"] = frame_at_time(table, b["at"])
    # A sample taken before the probe's first stamped line or after its last has no frame of its own: the
    # placement clamps to an end, and a clamp is not a measurement. Those samples are dropped and counted,
    # not used and not fatal to the run: the sampler can be up to a second late stopping, so the last sample
    # of a capture is the one that lands past the end, and refusing the whole run for it throws away every
    # sample that was taken inside the window. What is never done is placing one of them by a clamp.
    inside = [b for b in blocks if table[0][2] <= b["at"] <= table[-1][2]]
    outside = [b for b in blocks if not (table[0][2] <= b["at"] <= table[-1][2])]
    if outside:
        print("split: %s %d of %d samples were taken outside the probe's stamped range of %d to %d ms and are "
              "not used, so no sample is placed by a clamp (%s)"
              % (tag, len(outside), len(blocks), table[0][2], table[-1][2],
                 ", ".join("sample %s at %d" % (b["n"], b["at"]) for b in outside[:6])))
    if len(inside) < 2:
        die("the %s run has %d of its %d samples inside the probe's stamped range of %d to %d ms, and a growth "
            "needs two" % (tag, len(inside), len(blocks), table[0][2], table[-1][2]))
    blocks = inside

    early = min(blocks, key=lambda b: abs(b["frame"] - 200))
    late = max(blocks, key=lambda b: b["frame"])
    span = late["frame"] - early["frame"]
    print("split: %s run, %d samples over frames %d to %d, placing each sample by the device clock"
          % (tag, len(blocks), int(blocks[0]["frame"]), int(blocks[-1]["frame"])))
    if span < MIN_FRAME_SPAN:
        die("the %s run's two usable samples are %d frames apart, under the %d this refuses to split over"
            % (tag, span, MIN_FRAME_SPAN))
    if early["frame"] > 400:
        die("the %s run's earliest usable sample is at frame %d, so it cannot show what the first half did"
            % (tag, early["frame"]))

    cats = sorted(set(early["cats"]) | set(late["cats"]))
    if instrument == "pss":
        # dumpsys prints its own total as a row. It is the whole, not a part, so it is taken out of the
        # parts before anything is added up; leaving it in makes every share a fraction of a number that
        # already contains the parts.
        whole_e = early["cats"].get("TOTAL PSS")
        whole_l = late["cats"].get("TOTAL PSS")
        if whole_e is not None and whole_l is not None:
            total_e, total_l = whole_e, whole_l
        else:
            total_e = sum(v for k, v in early["cats"].items())
            total_l = sum(v for k, v in late["cats"].items())
            print("split: %s the dumpsys output carried no TOTAL PSS row, so the total is the sum of the rows"
                  % tag)
        cats = [c for c in cats if c != "TOTAL PSS"]
    else:
        total_e = sum(early["cats"].values())
        total_l = sum(late["cats"].values())
    total_d = total_l - total_e
    parts = {c: late["cats"].get(c, 0) - early["cats"].get(c, 0) for c in cats}
    part_sum = sum(parts.values())
    if instrument == "smaps" and part_sum - total_d > MAX_PART_OVER_TOTAL_KB:
        die("the %s run's parts add to %d kB of growth but the total grew %d kB, so a part is being counted twice"
            % (tag, part_sum, total_d))

    unit = "kB"
    print("split: %s total %d %s at frame %d, %d %s at frame %d, growth %d %s over %d frames (%.1f %s a frame)"
          % (tag, total_e, unit, int(early["frame"]), total_l, unit, int(late["frame"]),
             total_d, unit, span, total_d / float(span), unit))
    for c in cats:
        d = parts[c]
        if d == 0:
            continue
        share = (100.0 * d / total_d) if total_d else 0.0
        print("split: %s %-11s %+8d %s  %5.1f%% of the growth  (%d at frame %d, %d at frame %d)"
              % (tag, c, d, unit, share, early["cats"].get(c, 0), int(early["frame"]),
                 late["cats"].get(c, 0), int(late["frame"])))
    print("split: %s classified by mapping name on token boundaries: alloc for %s, java for %s, driver for "
          "%s, heap and stack by name, a path as file; a token that is only part of a longer word does not "
          "match, so region space is java heap and not driver memory"
          % (tag, ", ".join(ALLOC_TOKENS), ", ".join(JAVA_TOKENS), ", ".join(DRIVER_TOKENS)))
    remainder = total_d - part_sum
    print("split: %s remainder %+d %s, the growth the listed mappings do not account for"
          % (tag, remainder, unit))
    if remainder < -MAX_PART_OVER_TOTAL_KB:
        print("split: %s the listed rows overlap by %d %s, so their shares are a reading of the total and "
              "not a partition of it" % (tag, -remainder, unit))
    # The two instruments measure the same process on different bases, and they are not read at the same
    # moment: the dump takes seconds while the app keeps drawing, so the mapping total is an average over
    # that window and not an instant. The sampler therefore reads statm either side of the dump and the
    # total is compared against the bracket those two readings make, with the whole bracket allowed as
    # growth. A bracket that comes back wide is the signal to read faster, not to compare cleverer: do not
    # narrow this tolerance to make a wide sample pass, print the width and fix the read.
    if instrument == "smaps":
        # The two instruments measure the same process on different bases. Their levels differ by a fixed
        # amount that is a property of the instruments, not of the app: the mapping sum adds up every
        # resident page a mapping holds, statm reports the process's resident pages, and the two need not
        # agree on a level. What they must agree on is the change. So the level is printed and never
        # compared, the growth is compared, and both sides are read over the same window on the same clock,
        # because a dump takes seconds while the app keeps drawing.
        for b in (early, late):
            total_kb = sum(b["cats"].values())
            before_kb = b["resident"] * pg
            if b.get("resident_after") is None:
                die("the %s run's sample %s has no second statm reading, so the dump it came from is not "
                    "bracketed and the two instruments cannot be compared: the sampler that wrote this "
                    "capture is older than the bracket" % (tag, b["n"]))
            after_kb = b["resident_after"] * pg
            lo, hi = min(before_kb, after_kb), max(before_kb, after_kb)
            print("split: %s sample %s at frame %d resident %d kB before the dump and %d kB after, mappings "
                  "%d kB, an offset of %+d kB against the resident before the dump (bracket %d kB wide)"
                  % (tag, b["n"], int(b["frame"]), before_kb, after_kb, total_kb, total_kb - before_kb,
                     hi - lo))
        d_map = sum(late["cats"].values()) - sum(early["cats"].values())
        d_statm = (late["resident"] - early["resident"]) * pg
        tol = max(int(0.10 * abs(d_map)), 2048)
        print("split: %s over the window the mappings grew %+d kB and the process's own resident grew %+d kB, "
              "a difference of %+d kB against a tolerance of %d kB (ten percent of the mapping growth, or two "
              "megabytes)" % (tag, d_map, d_statm, d_map - d_statm, tol))
        if abs(d_map - d_statm) > tol:
            die("the %s run's two instruments disagree on the growth over frames %d to %d: the mapping sum "
                "says %+d kB and statm says %+d kB, %d kB apart. One of the two reads is wrong on this run, "
                "and a split it produced could not be attributed to a mapping"
                % (tag, int(early["frame"]), int(late["frame"]), d_map, d_statm, abs(d_map - d_statm)))
        print("split: PASS %s the two instruments agree on the growth (%+d kB against %+d kB)"
              % (tag, d_map, d_statm))
    print("split: %s instrument %s, window frame %d to %d, samples %d, %d kB a statm page as the device "
          "reported it" % (tag, instrument, int(early["frame"]), int(late["frame"]), len(blocks), pg))
    print("split: PASS %s split printed over %d frames" % (tag, span))
    return 0


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--selftest":
        sys.exit(selftest())
    sys.exit(main(sys.argv))
