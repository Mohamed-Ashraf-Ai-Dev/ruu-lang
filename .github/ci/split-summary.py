#!/usr/bin/env python3
"""Read the split fixture's output and turn it into the class costs and the residual, or refuse it.

    python3 .github/ci/split-summary.py <label> <splitframe output file>

The fixture paints the chart screen twelve times per round: everything on, each of the nine classes off
in turn, everything off at once, and everything on again. Each class cost is the difference from the
all-on run and the repeat is the control that says the machine held still.

THE RESIDUAL IS MEASURED, NOT SUBTRACTED. The classes are not disjoint: switching the chrome off also
removes the five text runs drawn in it, and switching the category rows off removes the six monogram
letters, so the nine deltas overlap and adding them up under-counts the frame - the first attempt did
exactly that and came out at -70 us of a 1538 us frame on run 48617945878. So the residual is what the
all_off configuration still costs with every class switched off, printed on its own line, and a class
delta larger than that union is refused as the arithmetic telling on itself.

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
  - a class delta larger than the union of all the classes: switching one thing off cannot remove more
    than switching everything off, so that is noise or a switch that does the wrong thing;
  - a residual below zero, or above the base frame: what is left of the frame when nothing is drawn
    cannot be more than the frame itself;
  - an all_off that still drew one of the classes: the union is then not the union;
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
    r"fill (\d+) chrome (\d+) rows (\d+) clear (\d+) disc (\d+) bar (\d+)")
NEED = ["all_on", "text_off", "chart_off", "shadow_off", "fill_off", "chrome_off", "rows_off",
        "clear_off", "disc_off", "bar_off", "all_off", "all_on_again"]
# The nine classes the summary subtracts, in the order it prints them, each with the configuration
# that takes it out of the frame exactly once. The counter key is the counter that counts THAT class's
# drawing, or None where no counter counts it: the composite is the shadow's own composite and the
# fixture counts cards, not shadows, so its only check is the arithmetic.
CLASSES = [("text", "text_off", "txt"), ("chart", "chart_off", "chart"),
           ("composite", "shadow_off", None), ("fill", "fill_off", "fill"),
           ("chrome", "chrome_off", "chrome"), ("rows", "rows_off", "rows"),
           ("disc", "disc_off", "disc"), ("bar", "bar_off", "bar"),
           ("clear", "clear_off", "clear")]
DRIFT_LIMIT = 10
# A class can cost less than one run of this fixture can resolve. Run 48621850242 priced the share bar
# at MINUS 29 us of a 1081 us frame: six small round rects are below the noise floor, and refusing the
# whole split over it would have thrown away eight usable classes. So a delta within this much of zero
# in the wrong direction is printed as 0 and named as below the resolution, which is what it is; a
# class that made the frame measurably slower is still refused.
NOISE_PERMILLE = 30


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
                                        clear=int(m.group(15)), disc=int(m.group(16)),
                                        bar=int(m.group(17)))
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
    # The two sub-switches have to be nested under the row's and not each other's: the disc's switch
    # must leave the bars alone and the bar's must leave the discs alone, or one delta is both drawings.
    if runs["disc_off"]["bar"] == 0:
        sys.exit(f"::error::{label}: disc_off drew no share bars, so bit 512 took the bars with it and "
                 "its delta is not the disc")
    if runs["bar_off"]["disc"] == 0:
        sys.exit(f"::error::{label}: bar_off drew no monogram discs, so bit 1024 took the discs with it "
                 "and its delta is not the bar")
    if runs["fill_off"]["card"] == 0:
        sys.exit(f"::error::{label}: fill_off drew no cards at all, so bit 32 removed the whole card "
                 "instead of stopping before its fill and its delta is not the fill")
    costs = {}
    below = []
    for name, cfg, key in CLASSES:
        costs[name] = base - runs[cfg]["us"]
        if costs[name] < 0:
            if -costs[name] > base * NOISE_PERMILLE // 1000:
                sys.exit(f"::error::{label}: switching {name} off made the frame slower "
                         f"({base} us -> {base - costs[name]} us), which cannot be a cost of {name}")
            below.append(name)
            costs[name] = 0
    # The union: every class off at once. Its own counters have to be empty, or it is not the union.
    none = runs["all_off"]
    for name, cfg, key in CLASSES:
        if key is not None and none[key] != 0:
            sys.exit(f"::error::{label}: all_off was run with every switch set and {none[key]} {name} "
                     f"were still drawn, so it is not the union of the classes")
    residual = none["us"]
    named = base - residual
    if residual < 0 or residual > base:
        sys.exit(f"::error::{label}: with every class switched off the frame still costs {residual} us "
                 f"of {base} us, which cannot be what is left of it")
    slack = base * 2 // 100
    for name, cfg, key in CLASSES:
        if costs[name] > named + slack:
            sys.exit(f"::error::{label}: {name} alone is {costs[name]} us of a {base} us frame but all "
                     f"nine switched off together only remove {named} us, so switching {name} off "
                     f"removes more than switching everything off and the pair is not a measurement")
    again = runs["all_on_again"]["us"]
    drift = abs(again - base) * 100 // max(base, 1)
    if drift > DRIFT_LIMIT:
        sys.exit(f"::error::{label}: the repeat of the all-on frame moved {drift}% "
                 f"({base} us -> {again} us), so these five numbers are the machine's mood and not "
                 "the scene")
    print(f"masrofy split summary base_us={base} text_us={costs['text']} chart_us={costs['chart']} "
          f"composite_us={costs['composite']} fill_us={costs['fill']} chrome_us={costs['chrome']} "
          f"rows_us={costs['rows']} disc_us={costs['disc']} bar_us={costs['bar']} "
          f"clear_us={costs['clear']} residual_us={residual} "
          f"below_resolution={','.join(below) if below else 'none'} "
          f"named_us={named} again_us={again} drift_pct={drift}")
    print(f"masrofy split residual us={residual} pct={residual * 100 // max(base, 1)} of base_us={base} "
          f"named_us={named} pct_named={named * 100 // max(base, 1)} all_off_us={residual} "
          f"classes_are_not_additive=1")
    print(f"::notice::{label}: steady frame {base} us: text {costs['text']}, chart {costs['chart']}, "
          f"composite {costs['composite']}, fill {costs['fill']}, chrome {costs['chrome']}, "
          f"rows {costs['rows']} (disc {costs['disc']}, bar {costs['bar']}), clear {costs['clear']}, "
          f"residual {residual}, repeat within {drift}%"
          + (f"; {', '.join(below)} cost less than this run can resolve and is printed as 0" if below else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
