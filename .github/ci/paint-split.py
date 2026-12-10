#!/usr/bin/env python3
"""Divide a frame's measured paint between the drawing classes the frame line counts.

The app prints, per frame, how many calls and pixels each drawing class asked for and how long the
paint took. The rate probe prints what one call of each class costs, at two sizes, on the device. This
script fits a line per class (per-call overhead and per-pixel cost), multiplies the frame's counts by
those rates, and prints the sum beside the measured paint with the residual named.

What the residual is: the part of the paint this model does not explain. It is a fact about the
transfer - the probe is a different app, drawing its own calls, so any state the app's drawing depends
on that the probe does not reproduce lands here. A large residual is not a licence to scale the
classes: scaling would hide the transfer's failure behind a number that adds up. Above the fraction
this script was given, it refuses, and it prints that fraction beside the residuals it measured.

Classes and how each is modelled:
  clear   one call a frame over the canvas; its per-call overhead is not separable, folded into per-px
  rects   per-call overhead + per-pixel, from two probe sizes
  spans   per-call overhead + per-pixel, from two probe sizes
  brects  per-call overhead + per-pixel, from two probe sizes
  pxset   one pixel a call, so calls and pixels are the same number: a single per-call rate
"""
import argparse
import re
import sys

PROBE = re.compile(
    r"rateprobe (\w+) (\S+) calls (\d+) px (\d+) us (\d+)")
FRAME = re.compile(
    r"paint (\d+) blit (\d+) frame (\d+).*?work clear (\d+)/(\d+)/(\d+)"
    r" rects (\d+)/(\d+) spans (\d+)/(\d+) brects (\d+)/(\d+) pxset (\d+) pxget (\d+)")


def fail(msg):
    print(f"::error::paint-split: {msg}")
    sys.exit(1)


def parse_probe(text):
    """name -> list of (shape, calls, px, us). A class with no line is a refusal, not a zero."""
    out = {}
    for line in text.splitlines():
        m = PROBE.search(line)
        if not m:
            continue
        name, shape, calls, px, us = m.group(1), m.group(2), int(m.group(3)), int(m.group(4)), int(m.group(5))
        if calls <= 0 or px <= 0 or us <= 0:
            fail(f"the probe reported {name} {shape} with calls {calls}, px {px}, us {us}: "
                 f"a measurement with a zero in it is not a measurement")
        out.setdefault(name, []).append((shape, calls, px, us))
    return out


def fit_two_points(points, name):
    """calls*A + px*B = us, from two points. Returns (per_call_us, per_px_us)."""
    if len(points) < 2:
        fail(f"class {name} has {len(points)} probe measurement(s); two sizes are what separates "
             f"per-call overhead from per-pixel cost, so this class cannot be split")
    (_, c1, p1, u1), (_, c2, p2, u2) = points[0], points[1]
    det = c1 * p2 - c2 * p1
    if det == 0:
        fail(f"class {name}: the two probe sizes give the same calls-per-pixel ratio, so the line "
             f"through them is not determined")
    a = (u1 * p2 - u2 * p1) / det
    b = (c1 * u2 - c2 * u1) / det
    if a < 0 or b < 0:
        fail(f"class {name}: the fit gives {a:.6f} us a call and {b:.6f} us a pixel, and a negative "
             f"cost means the two measurements disagree by more than the signal")
    return a, b


def rates(probe):
    for name in ("clear", "rects", "spans", "brects", "pxset"):
        if name not in probe:
            fail(f"the probe printed no measurement for class {name}, so the frame cannot be divided")
    r = {}
    r["rects"] = fit_two_points(probe["rects"], "rects")
    r["spans"] = fit_two_points(probe["spans"], "spans")
    r["brects"] = fit_two_points(probe["brects"], "brects")
    _, c, p, u = probe["pxset"][0]
    if c != p:
        fail(f"pxset: calls {c} and px {p} differ, but a pixel set is one pixel a call")
    r["pxset"] = (u / c, 0.0)
    _, c, p, u = probe["clear"][0]
    r["clear"] = (0.0, u / p)
    return r


def frames(text):
    out = []
    for line in text.splitlines():
        m = FRAME.search(line)
        if not m:
            continue
        g = [int(x) for x in m.groups()]
        out.append({
            "paint_ms": g[0], "blit_ms": g[1], "frame": g[2],
            "clear_calls": g[3], "clear_px": g[4], "clear_ms": g[5],
            "rect_calls": g[6], "rect_px": g[7],
            "span_calls": g[8], "span_px": g[9],
            "brect_calls": g[10], "brect_px": g[11],
            "set_calls": g[12],
        })
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app-log", required=True)
    ap.add_argument("--probe", required=True)
    ap.add_argument("--refuse-fraction", type=float, default=0.35)
    ap.add_argument("--label", default="")
    args = ap.parse_args()

    with open(args.probe, encoding="utf-8", errors="replace") as f:
        probe_text = f.read()
    with open(args.app_log, encoding="utf-8", errors="replace") as f:
        app_text = f.read()

    r = rates(parse_probe(probe_text))
    print(f"paint-split: rates from the probe (us a call, us a pixel): "
          + ", ".join(f"{k} {v[0]:.6f}/{v[1]:.6f}" for k, v in r.items()))

    fs = frames(app_text)
    if not fs:
        fail("the app log has no frame line with work counts, so there is nothing to divide")

    worst = 0.0
    best = None
    for fr in fs:
        parts = {
            "clear": fr["clear_px"] * r["clear"][1],
            "rects": fr["rect_calls"] * r["rects"][0] + fr["rect_px"] * r["rects"][1],
            "spans": fr["span_calls"] * r["spans"][0] + fr["span_px"] * r["spans"][1],
            "brects": fr["brect_calls"] * r["brects"][0] + fr["brect_px"] * r["brects"][1],
            "pxset": fr["set_calls"] * r["pxset"][0],
        }
        total = sum(parts.values())
        measured = fr["paint_ms"] * 1000.0
        residual = measured - total
        frac = residual / measured if measured else 0.0
        best = frac if best is None else best
        worst = frac if abs(frac) > abs(worst) else worst
        print(f"paint-split {args.label} frame {fr['frame']}: measured paint {fr['paint_ms']} ms, "
              f"model {total / 1000.0:.1f} ms, residual {residual / 1000.0:+.1f} ms ({frac * 100:+.1f} per cent); "
              + " ".join(f"{k} {v / 1000.0:.1f}" for k, v in parts.items()))

    print(f"paint-split {args.label} residual over {len(fs)} frame(s): best {best * 100:+.1f} per cent, "
          f"worst {worst * 100:+.1f} per cent, refusal fraction {args.refuse_fraction * 100:.0f} per cent "
          f"(chosen before this ran, printed beside both measured ends)")
    if abs(worst) > args.refuse_fraction:
        fail(f"the model misses the measured paint by {worst * 100:+.1f} per cent on at least one frame, "
             f"above the {args.refuse_fraction * 100:.0f} per cent this script accepts: the probe's rates "
             f"do not transfer to this app's drawing, and the answer is to time the class in the app, "
             f"not to scale the classes to close the gap")
    print(f"paint-split: {len(fs)} frame(s) divided, every residual within the refusal fraction")


if __name__ == "__main__":
    main()
