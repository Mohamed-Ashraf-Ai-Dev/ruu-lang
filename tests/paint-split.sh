#!/bin/bash
# The paint split's refusals and its arithmetic, driven through the real parser.
#
# .github/ci/paint-split.py divides a frame's measured paint between the drawing classes the frame line
# counts, using rates the probe measured on the device. Two ways that can produce a confident wrong
# number: a fit that is not determined (two probe sizes with the same calls-per-pixel ratio, or a
# measurement with a zero in it), and a residual nobody looked at. So the cases below give the fit known
# truth and check it recovers it, and each refusal is exercised on a crafted probe file.
#
# usage: bash tests/paint-split.sh [path to paint-split.py]
#   prints one PASS line per case and closes with "N ran, expected N"; exit 1 if any case is wrong.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PY=${1:-$HERE/../.github/ci/paint-split.py}
[ -f "$PY" ] || { echo "::error::no paint split at $PY"; exit 1; }
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT

ran=0
failed=0
pass() { ran=$((ran + 1)); echo "PASS $1"; }
fail() { ran=$((ran + 1)); failed=$((failed + 1)); echo "FAIL $1"; }

# probe LINEs with known truth: rects 0.9 us a call + 0.0025 us a pixel; spans 0.4 + 0.003;
# brects 0.6 + 0.004; pxset 0.05 us a pixel-set; clear 0.0005 us a pixel. The numbers are chosen so one
# case lands on a whole millisecond: 1000 rects over 40000 px is 900 + 100 = 1000 us, so a frame with
# paint 1 ms and that work has a residual of exactly zero, which is what makes the fit checkable.
probe_truth() {
  cat <<'P'
rateprobe canvas 1080x2063 area 2228040 min_ms 400
rateprobe rects 4x4 calls 1000 px 16000 us 940
rateprobe rects 32x32 calls 1000 px 1024000 us 3460
rateprobe spans len4 calls 1000 px 4000 us 412
rateprobe spans len64 calls 1000 px 64000 us 592
rateprobe brects 4x4 calls 1000 px 16000 us 664
rateprobe brects 32x32 calls 1000 px 1024000 us 4696
rateprobe pxset 1x1 calls 10000 px 10000 us 500
rateprobe clear full calls 100 px 222804000 us 111402
rateprobe summary measurements=8 expected=8
P
}
# frame PAINT CLEAR_PX RECT_CALLS RECT_PX SPAN_CALLS SPAN_PX BRECT_CALLS BRECT_PX PXSET
frame_line() {
  printf '12-10 21:51:13.700  3321  3411 I ruu     : masrofy perf input 0 paint %s blit 34 frame 403 t 1 work clear 1/%s/3 rects %s/%s spans %s/%s brects %s/%s pxset %s pxget 0\n' \
    "$1" "$2" "$3" "$4" "$5" "$6" "$7" "$8" "$9"
}

probe_truth > "$D/probe.txt"

# Case 1: a frame that is one clear. 2225880 px at 0.0005 us a pixel is 1112.94 us, and the frame line
# reads paint in whole milliseconds, so a 1 ms paint leaves a residual of -0.11 ms: small, negative, and
# inside the fraction. The case is that the clear class is divided at all and the residual is named.
frame_line 1 2225880 0 0 0 0 0 0 0 > "$D/app1.txt"
if out=$("$PY" --app-log "$D/app1.txt" --probe "$D/probe.txt" 2>&1); then
  echo "$out" | grep -q "residual -0.1 ms (-11.3 per cent)" \
    && pass "a clear-only frame divides through the clear class, and the residual is named" \
    || fail "the clear-only frame did not divide: $out"
else
  fail "the clear-only frame was refused: $out"
fi

# Case 2: the fit recovers the truth it was built from. 0.9 us a call and 0.0025 us a pixel is 1000 us
# for 1000 rects over 40000 px, so a frame with paint 1 ms and that work has a residual of exactly zero.
frame_line 1 0 1000 40000 0 0 0 0 0 > "$D/app2.txt"
if out=$("$PY" --app-log "$D/app2.txt" --probe "$D/probe.txt" 2>&1); then
  echo "$out" | grep -q "residual +0.0 ms (+0.0 per cent)" \
    && pass "the two-point fit recovers the per-call and per-pixel costs it was given, to zero residual" \
    || fail "the fit did not recover the truth: $out"
else
  fail "the known-truth frame was refused: $out"
fi

# Case 3: a paint far off the model is a refusal, and the refusal names the residual and the fraction.
frame_line 50 0 1000 40000 0 0 0 0 0 > "$D/app3.txt"
if out=$("$PY" --app-log "$D/app3.txt" --probe "$D/probe.txt" 2>&1); then
  fail "a frame whose paint is 100 times the model was accepted: $out"
else
  echo "$out" | grep -q "above the 35 per cent" \
    && pass "a residual above the refusal fraction is refused, and the refusal quotes the fraction" \
    || fail "the refusal did not name the fraction: $out"
fi

# Case 4: a class with no probe line is a refusal, not a zero.
grep -v "rateprobe spans" "$D/probe.txt" > "$D/probe_nospan.txt"
if out=$("$PY" --app-log "$D/app2.txt" --probe "$D/probe_nospan.txt" 2>&1); then
  fail "a probe with no spans measurement was accepted: $out"
else
  echo "$out" | grep -q "no measurement for class spans" \
    && pass "a class the probe never measured is refused, rather than costing zero" \
    || fail "the missing class was refused for the wrong reason: $out"
fi

# Case 5: one size for a class cannot separate the two terms, and the refusal says so.
grep -v "rateprobe rects 32x32" "$D/probe.txt" > "$D/probe_onesize.txt"
if out=$("$PY" --app-log "$D/app2.txt" --probe "$D/probe_onesize.txt" 2>&1); then
  fail "a class with one probe size was fitted: $out"
else
  echo "$out" | grep -q "two sizes are what separates" \
    && pass "a class with one size is refused, because one size cannot split overhead from pixels" \
    || fail "the one-size class was refused for the wrong reason: $out"
fi

# Case 6: a zero in a measurement is a refusal.
sed 's/rateprobe spans len4 calls 1000 px 4000 us 412/rateprobe spans len4 calls 1000 px 4000 us 0/' \
  "$D/probe.txt" > "$D/probe_zero.txt"
if out=$("$PY" --app-log "$D/app2.txt" --probe "$D/probe_zero.txt" 2>&1); then
  fail "a probe measurement of 0 us was accepted: $out"
else
  echo "$out" | grep -q "a measurement with a zero in it is not a measurement" \
    && pass "a zero in a probe measurement is refused" \
    || fail "the zero measurement was refused for the wrong reason: $out"
fi

# Case 7: two sizes with the same calls-per-pixel ratio do not determine a line.
sed 's/rateprobe rects 32x32 calls 1000 px 1024000 us 3460/rateprobe rects 32x32 calls 1024 px 16384 us 16/' \
  "$D/probe.txt" > "$D/probe_ratio.txt"
if out=$("$PY" --app-log "$D/app2.txt" --probe "$D/probe_ratio.txt" 2>&1); then
  fail "two sizes with the same ratio were fitted: $out"
else
  echo "$out" | grep -q "same calls-per-pixel ratio" \
    && pass "two sizes with the same calls-per-pixel ratio are refused as undetermined" \
    || fail "the undetermined fit was refused for the wrong reason: $out"
fi

# Case 8: a fit that comes out negative means the two points disagree by more than the signal.
sed 's/rateprobe rects 32x32 calls 1000 px 1024000 us 3460/rateprobe rects 32x32 calls 1000 px 1024000 us 400/' \
  "$D/probe.txt" > "$D/probe_neg.txt"
if out=$("$PY" --app-log "$D/app2.txt" --probe "$D/probe_neg.txt" 2>&1); then
  fail "a negative fit was accepted: $out"
else
  echo "$out" | grep -q "a negative" \
    && pass "a negative cost from the fit is refused, naming the two rates it got" \
    || fail "the negative fit was refused for the wrong reason: $out"
fi

# Case 9: a log with no frame line at all is a refusal, not an empty success.
printf 'nothing here\n' > "$D/app_empty.txt"
if out=$("$PY" --app-log "$D/app_empty.txt" --probe "$D/probe.txt" 2>&1); then
  fail "a log with no frame line was accepted: $out"
else
  echo "$out" | grep -q "no frame line with work counts" \
    && pass "a log with no frame line is refused, rather than dividing nothing" \
    || fail "the empty log was refused for the wrong reason: $out"
fi

# Case 10: the acceptance path prints the fraction beside both measured ends.
frame_line 1 0 1000 40000 0 0 0 0 0 > "$D/app10.txt"
frame_line 1 2225880 0 0 0 0 0 0 0 >> "$D/app10.txt"
if out=$("$PY" --app-log "$D/app10.txt" --probe "$D/probe.txt" 2>&1); then
  echo "$out" | grep -qE "best [+-][0-9.]+ per cent, worst [+-][0-9.]+ per cent, refusal fraction 35 per cent" \
    && pass "the accepted run prints the best and worst residual beside the chosen fraction" \
    || fail "the accepted run did not print the spread beside the fraction: $out"
else
  fail "two good frames were refused: $out"
fi

echo "paint-split tests: $ran ran, expected 10, $failed failed"
[ "$failed" -eq 0 ]
