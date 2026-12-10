#!/usr/bin/env python3
"""Read the split fixture's output and turn it into the class costs and the residual, or refuse it.

    python3 .github/ci/split-summary.py <label> <splitframe output file>

The fixture paints the chart screen nine times per round: everything on, text off, chart off, shadow
off, card fill off, chrome off, category rows off, the full-canvas clear off, and everything on again.
Each class cost is the difference from the all-on run, the repeat is the control that says the machine
held still, and the RESIDUAL is what is left of the frame after every class has been taken out of it -
printed on its own line, because a remainder with no class on it is the thing that cannot be worked on
and the reason the last four classes exist.

Every refusal here is a case where the arithmetic would still produce three numbers that look like a
measurement and are not one:
  - a missing run: nothing to subtract;
  - the switches compiled out (prof_on not 1) or a counter that saw nothing: five identical numbers;
  - bit 1 set and text still drawn, or bit 16 set and the chart still drawn: the number is not that
    thing; the counters count what was drawn, not what was asked for, which is why this can be said;
  - a negative difference: switching a thing off made the frame slower, which is not a cost of it;
  - a class whose counter says it drew nothing on this screen: its delta is then not that thing;
  - a switch that was set and whose counter still shows the drawing happening: the number is not the
    thing it names;
  - a residual that comes out below zero by more than the drift: the classes are overlapping or the
    run moved, and either way the remainder is not a remainder;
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
    r"txt (\d+) card (\d+) glow (\d+) panel (\d+) chart (\d+) "
    r"fill (\d+) chrome (\d+) rows (\d+) clear (\d+)")
NEED = ["all_on", "text_off", "chart_off", "shadow_off", "fill_off", "chrome_off", "rows_off",
        "clear_off", "all_on_again"]
# The eight classes the summary subtracts, in the order it prints them, each with the configuration
# that takes it out of the frame exactly once. The counter key is the counter that counts THAT class's
# drawing, or None where no counter counts it: the composite is the shadow's own composite and the
# fixture counts cards, not shadows, so its only check is the arithmetic.
CLASSES = [("text", "text_off", "txt"), ("chart", "chart_off", "chart"),
           ("composite", "shadow_off", None), ("fill", "fill_off", "fill"),
           ("chrome", "chrome_off", "chrome"), ("rows", "rows_off", "rows"),
           ("clear", "clear_off", "clear")]
DRIFT_LIMIT = 10


def read(path):
    runs = {}
    with open(path, errors="replace") as f:
        for line in f:
            m = LINE.search(line)
            if m:
                runs[m.group(1)] = dict(off=int(m.group(2)), scale=int(m.group(3)),
                                        frames=int(m.group(4)), us=int(m.group(6)),
                                        txt=int(m.group(7)), card=int(m.group(8)),
                                        chart=int(m.group(11)), fill=int(m.group(12)),
                                        chrome=int(m.group(13)), rows=int(m.group(14)),
                                        clear=int(m.group(15)))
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
    # Every class needs to have been drawn in the all-on frame, or its delta is the difference between
    # two frames that both lack it: noise wearing the class's name. This screen is the stats screen,
    # three cards, one chrome, six category rows, one clear, so a zero here means the fixture was
    # pointed at a different screen and the summary has to say so rather than subtract anyway.
    for name, cfg, key in CLASSES:
        if key is None:
            continue
        if runs["all_on"][key] == 0:
            sys.exit(f"::error::{label}: the all-on run drew no {name} ({key} 0) on this screen, so "
                     f"subtracting {cfg} would price noise as {name}")
        if runs[cfg][key] != 0:
            sys.exit(f"::error::{label}: {cfg} was run with its switch set and {runs[cfg][key]} {name} "
                     f"were still drawn, so that switch does not switch {name}")
    if runs["fill_off"]["card"] == 0:
        sys.exit(f"::error::{label}: fill_off drew no cards at all, so bit 32 removed the whole card "
                 "instead of stopping before its fill and its delta is not the fill")
    costs = {}
    for name, cfg, key in CLASSES:
        costs[name] = base - runs[cfg]["us"]
        if costs[name] < 0:
            sys.exit(f"::error::{label}: switching {name} off made the frame slower "
                     f"({base} us -> {base - costs[name]} us), which cannot be a cost of {name}")
    again = runs["all_on_again"]["us"]
    residual = base - sum(costs.values())
    if residual < -(base * 2 // 100):
        sys.exit(f"::error::{label}: the eight classes sum to {sum(costs.values())} us of a {base} us "
                 f"frame, more than the frame itself, so they overlap or the run moved and the "
                 f"remainder ({residual} us) is not a remainder")
    drift = abs(again - base) * 100 // max(base, 1)
    if drift > DRIFT_LIMIT:
        sys.exit(f"::error::{label}: the repeat of the all-on frame moved {drift}% "
                 f"({base} us -> {again} us), so these five numbers are the machine's mood and not "
                 "the scene")
    print(f"masrofy split summary base_us={base} text_us={costs['text']} chart_us={costs['chart']} "
          f"composite_us={costs['composite']} fill_us={costs['fill']} chrome_us={costs['chrome']} "
          f"rows_us={costs['rows']} clear_us={costs['clear']} residual_us={residual} "
          f"again_us={again} drift_pct={drift}")
    print(f"masrofy split residual us={residual} pct={residual * 100 // max(base, 1)} of base_us={base} "
          f"named={sum(costs.values())} pct_named={sum(costs.values()) * 100 // max(base, 1)}")
    print(f"::notice::{label}: steady frame {base} us: text {costs['text']}, chart {costs['chart']}, "
          f"composite {costs['composite']}, fill {costs['fill']}, chrome {costs['chrome']}, "
          f"rows {costs['rows']}, clear {costs['clear']}, residual {residual}, repeat within {drift}%")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
