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
import sys

MIN_FRAME_SPAN = 200          # frames the two samples must be apart
MAX_PART_OVER_TOTAL_KB = 1    # rounding slack between the parts and the whole
DRIVER_TOKENS = ("kgsl", "mali", "gralloc", "dmabuf", "dma_heap", "ion", "/dev/dri", "nvmap")
ALLOC_TOKENS = ("[anon:scudo", "[anon:libc_malloc", "[anon:gwp_asan")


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
                table.append((number(parts[2], "a frame number in the capture"),
                              number(parts[5], "a resident page count in the capture")))
    except OSError as e:
        die("the probe capture could not be read: %s" % e)
    if len(table) < 2:
        die("the probe capture has %d frame lines, so no sample can be placed between two of them" % len(table))
    table.sort()
    return table


def implied_frame(table, resident):
    """The frame the probe was at when a process held this many resident pages."""
    lo, hi = table[0], table[-1]
    if resident <= lo[1]:
        return lo[0]
    if resident >= hi[1]:
        return hi[0]
    for (f0, r0), (f1, r1) in zip(table, table[1:]):
        if r0 <= resident <= r1:
            if r1 == r0:
                return f0
            return f0 + (f1 - f0) * (resident - r0) / float(r1 - r0)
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
                st = parts[3:]
                if "after" in parts:
                    ai = parts.index("after")
                    st = parts[3:ai]
                    tail = parts[ai + 1:]
                    if len(tail) < 2:
                        die("the sample line %r carries an 'after' with fewer than two statm fields" % line[:80])
                    after = number(tail[1], "a sample's resident pages after the dump")
                if len(st) < 2:
                    die("the sample line %r has fewer than two statm fields" % line[:80])
                cur = {"n": parts[1], "resident": number(st[1], "a sample's resident pages"),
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
                cur = {"n": parts[1], "resident": number(st[1], "a sample's resident pages"), "cats": {}}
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
    if any(t in low for t in ALLOC_TOKENS):
        return "alloc"
    if "[stack" in low:
        return "stack"
    if any(t in low for t in DRIVER_TOKENS):
        return "driver"
    # The mapping header is "start-end perms offset dev inode [name]"; a sixth field is the name.
    fields = header.split(None, 5)
    named = len(fields) > 5 and fields[5].strip() != ""
    if named and fields[5].startswith("/"):
        return "file"
    if named:
        return "anon_named"
    return "anon_plain"


def main(argv):
    if len(argv) != 5:
        die("usage: pss-split.py <samples> <capture> <tag> <smaps|pss>")
    samples_path, capture_path, tag, instrument = argv[1:5]
    table = read_capture(capture_path)
    blocks = read_samples(samples_path, instrument)
    if len(blocks) < 2:
        die("the %s run produced %d samples, and a growth needs two" % (tag, len(blocks)))

    for b in blocks:
        b["frame"] = implied_frame(table, b["resident"])

    early = min(blocks, key=lambda b: abs(b["frame"] - 200))
    late = max(blocks, key=lambda b: b["frame"])
    span = late["frame"] - early["frame"]
    print("split: %s run, %d samples over frames %d to %d, pairing by resident pages"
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
        for b in (early, late):
            total_kb = sum(b["cats"].values())
            before_kb = b["resident"] * 4
            if b.get("resident_after") is None:
                die("the %s run's sample %s has no second statm reading, so the dump it came from is not "
                    "bracketed and the two instruments cannot be compared: the sampler that wrote this "
                    "capture is older than the bracket" % (tag, b["n"]))
            after_kb = b["resident_after"] * 4
            lo, hi = min(before_kb, after_kb), max(before_kb, after_kb)
            # The bracket is the growth the app did while its own mappings were being read, so it is
            # allowed for in full. What is left is the slack for pages that moved inside the dump without
            # showing at either end: one percent of the reading, or two megabytes.
            tol = max(int(0.01 * before_kb), 2048)
            inside = (lo - tol) <= total_kb <= (hi + tol)
            if total_kb < lo - tol:
                where = "OUTSIDE the bracket, %d kB below its lower end" % (lo - total_kb)
            elif total_kb > hi + tol:
                where = "OUTSIDE the bracket, %d kB above its upper end" % (total_kb - hi)
            else:
                where = "inside the bracket, %d kB from the nearer end" % min(total_kb - lo, hi - total_kb)
            print("split: %s sample %s resident %d kB before the dump and %d kB after, mappings %d kB, %s "
                  "(bracket %d kB, tolerance %d kB)"
                  % (tag, b["n"], before_kb, after_kb, total_kb, where, hi - lo, tol))
            if not inside:
                die("the %s run's sample %s reads %d kB of mappings against a resident bracket of %d to %d kB "
                    "taken around the same dump, so one of the two reads is wrong"
                    % (tag, b["n"], total_kb, lo, hi))
    print("split: %s instrument %s, window frame %d to %d, samples %d"
          % (tag, instrument, int(early["frame"]), int(late["frame"]), len(blocks)))
    print("split: PASS %s split printed over %d frames" % (tag, span))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
