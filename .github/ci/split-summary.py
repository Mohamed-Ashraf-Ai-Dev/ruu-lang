#!/usr/bin/env python3
"""Read the split fixture's output and turn it into the three numbers, or refuse it.

    python3 .github/ci/split-summary.py <label> <splitframe output file>

The fixture paints the chart screen five times: everything on, text off, chart off, shadow off, and
everything on again. The three costs are the differences from the all-on run, and the repeat is the
control that says the machine held still while they were measured.

Every refusal here is a case where the arithmetic would still produce three numbers that look like a
measurement and are not one:
  - a missing run: nothing to subtract;
  - the switches compiled out (prof_on not 1) or a counter that saw nothing: five identical numbers;
  - bit 1 set and text still drawn, or bit 16 set and the chart still drawn: the number is not that
    thing; the counters count what was drawn, not what was asked for, which is why this can be said;
  - a negative difference: switching a thing off made the frame slower, which is not a cost of it;
  - a repeat that moved more than its limit: the numbers are the machine's mood, not the scene. The
    limit is 10% because the five configurations are interleaved round by round: the first version ran
    them one after another and the chart, about 30 us of a 1145 us frame, came out NEGATIVE on run
    48607366103 when the runner slowed for the minute its block ran in.
tests/split-summary.sh drives each of those through this file and has to see it refuse.
"""
import re
import sys

LINE = re.compile(
    r"masrofy split (\w+) off (\d+) scale (\d+) frames (\d+) ms (\d+) us_per_frame (\d+) "
    r"txt (\d+) card (\d+) glow (\d+) panel (\d+) chart (\d+)")
NEED = ["all_on", "text_off", "chart_off", "shadow_off", "all_on_again"]
DRIFT_LIMIT = 10


def read(path):
    runs = {}
    with open(path, errors="replace") as f:
        for line in f:
            m = LINE.search(line)
            if m:
                runs[m.group(1)] = dict(off=int(m.group(2)), scale=int(m.group(3)),
                                        frames=int(m.group(4)), us=int(m.group(6)),
                                        txt=int(m.group(7)), chart=int(m.group(11)))
    return runs


def main(argv):
    if len(argv) != 3:
        sys.exit("usage: split-summary.py <label> <splitframe output file>")
    label, path = argv[1], argv[2]
    runs = read(path)
    missing = [n for n in NEED if n not in runs]
    if missing:
        sys.exit(f"::error::{label}: the split printed no line for {', '.join(missing)}")
    base = runs["all_on"]["us"]
    if runs["all_on"]["txt"] == 0 or runs["all_on"]["chart"] == 0:
        sys.exit(f"::error::{label}: the all-on run drew {runs['all_on']['txt']} text runs and "
                 f"{runs['all_on']['chart']} charts, so the counters are not seeing the screen")
    if runs["chart_off"]["chart"] != 0:
        sys.exit(f"::error::{label}: bit 16 was set and {runs['chart_off']['chart']} charts were still "
                 "drawn, so the chart switch does not switch the chart")
    if runs["text_off"]["txt"] != 0:
        sys.exit(f"::error::{label}: bit 1 was set and {runs['text_off']['txt']} text runs were still "
                 "drawn, so the text switch does not switch text")
    text = base - runs["text_off"]["us"]
    chart = base - runs["chart_off"]["us"]
    comp = base - runs["shadow_off"]["us"]
    again = runs["all_on_again"]["us"]
    for name, v in (("text", text), ("chart", chart), ("composite", comp)):
        if v < 0:
            sys.exit(f"::error::{label}: switching {name} off made the frame slower "
                     f"({base} us -> {base - v} us), which cannot be a cost of {name}")
    drift = abs(again - base) * 100 // max(base, 1)
    if drift > DRIFT_LIMIT:
        sys.exit(f"::error::{label}: the repeat of the all-on frame moved {drift}% "
                 f"({base} us -> {again} us), so these five numbers are the machine's mood and not "
                 "the scene")
    print(f"masrofy split summary base_us={base} text_us={text} chart_us={chart} "
          f"composite_us={comp} again_us={again} drift_pct={drift}")
    print(f"::notice::{label}: steady frame {base} us: text {text} us, chart {chart} us, "
          f"composite {comp} us, repeat within {drift}%")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
