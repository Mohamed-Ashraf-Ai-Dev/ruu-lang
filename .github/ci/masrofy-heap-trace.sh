#!/bin/bash
# What allocates the presenting loop's Java heap: a perfetto heap profile, not a heap size.
#
# The loop draws nothing, makes 0.050 Ruu allocations a frame, and grows ART's region space about 16 kB a frame.
# Three attempts to name the owner by comparing heap sizes at two frame rates all refused, and the reason was the
# instrument: at 137 ms a frame a 600-frame window is 85 seconds, ART collects inside it, and the collection removes
# more than the growth adds. A heap SIZE answers "what is retained"; the question is "what allocates, and how often".
#
# heapprofd counts allocations as they happen, so a collection cannot hide them, and it records the callstack of
# each one. That is what names the owner: a stack under android.os.Handler.dispatchMessage is a timer, a stack
# inside the present path is a per-frame cost. Both outcomes are answers and both get reported.
#
# The trace is decoded by tools/heapprofd-top.py, which reads the protobuf directly because the job has no protobuf
# runtime and no trace_processor, and which refuses rather than guessing when a field is not what it expects.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"
APK=${HEAP_TRACE_APK:-}
PKG=${HEAP_TRACE_PKG:-com.moashraf.masrofy.ratefast}
PROFILE_MS=${HEAP_TRACE_MS:-20000}
SAMPLING_BYTES=${HEAP_TRACE_SAMPLING:-4096}
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }
[ -n "$APK" ] || fail "no heap-trace probe APK was built, so there is nothing to profile"
[ -f "$APK" ] || fail "the heap-trace probe APK is not at $APK"

adbt root >/dev/null 2>&1 || true
adbt wait-for-device >/dev/null 2>&1 || true
sleep 2

# The instrument has to exist before anything else is done. A profile that silently produced nothing would be read
# as "the loop allocates nothing", which is the opposite of what an absent profiler means.
echo "heap-trace: perfetto says '$(adbt shell perfetto --version 2>&1 | tr -d '\r' | head -2 | tr '\n' ' ')'"
adbt shell ls /system/bin/perfetto > "$SHOTS/heap-perfetto.txt" 2>&1 \
  || { cat "$SHOTS/heap-perfetto.txt"; fail "there is no /system/bin/perfetto on this image, so no allocation profile can be taken"; }
echo "heap-trace: heapprofd is $(adbt shell getprop ro.heapprofd.enable 2>/dev/null | tr -d '\r') and the image is $(adbt shell getprop ro.build.type 2>/dev/null | tr -d '\r')"

adbt install -r "$APK" > "$SHOTS/heap-install.txt" 2>&1 \
  || { cat "$SHOTS/heap-install.txt"; fail "the heap-trace probe APK did not install"; }
adbt logcat -c >/dev/null 2>&1 || true
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/heap-start.txt" 2>&1 \
  || { cat "$SHOTS/heap-start.txt"; fail "the heap-trace probe did not start"; }

# The config names the process by cmdline and profiles for a fixed span, so the profile covers the frame loop and
# not the app's startup: startup allocates for reasons that have nothing to do with a frame.
CFG=/data/local/tmp/ruu-heap.cfg
OUT=/data/local/tmp/ruu-heap.pb
cat > "$SHOTS/heap.cfg" <<EOF
buffers { size_kb: 65536 fill_policy: RING_BUFFER }
data_sources {
  config {
    name: "android.heapprofd"
    target_buffer: 0
    heapprofd_config {
      sampling_interval_bytes: $SAMPLING_BYTES
      process_cmdline: "$PKG"
      shmem_size_bytes: 8388608
      block_client: true
      no_startup: true
      continuous_dump_config { dump_phase_ms: 0 dump_interval_ms: $PROFILE_MS }
    }
  }
}
duration_ms: $((PROFILE_MS + 4000))
write_into_file: true
EOF
adbt push "$SHOTS/heap.cfg" "$CFG" > "$SHOTS/heap-push.txt" 2>&1 \
  || { cat "$SHOTS/heap-push.txt"; fail "the perfetto config could not be pushed to the device"; }
# A push from a rooted adbd lands the file owned by root, and perfetto_cmd then reports "Could not open ... (errno:
# 13, Permission denied)" - which is what run 48799279768 got. The config is made world-readable and the step proves
# perfetto can read it before it asks perfetto to run, because a config it cannot open reads exactly like a
# profiler that attached to nothing.
adbt shell chmod 644 "$CFG" > /dev/null 2>&1 || true
adbt shell "head -1 $CFG" > "$SHOTS/heap-cfg-read.txt" 2>&1
grep -q 'buffers' "$SHOTS/heap-cfg-read.txt" \
  || { cat "$SHOTS/heap-cfg-read.txt"; fail "the device could not read the perfetto config at $CFG, so perfetto would refuse to start and its refusal would look like an empty profile"; }
echo "heap-trace: profiling $PKG for $PROFILE_MS ms at a $SAMPLING_BYTES byte sampling interval"
# Who perfetto will be, and what the file looks like from the device's side, before it runs: run 48806154561 failed
# with "Could not open ... (errno: 13, Permission denied)" twice, and a chmod that cannot be seen to have happened is
# not a fix. These lines are the evidence for the next attempt either way.
{ echo "id: $(adbt shell id 2>&1 | tr -d '\r')"
  echo "getenforce: $(adbt shell getenforce 2>&1 | tr -d '\r')"
  echo "ls: $(adbt shell ls -lZ "$CFG" 2>&1 | tr -d '\r')"; } | tee "$SHOTS/heap-perm.txt"
# The config goes in on stdin as well as being on disk. `-c -` takes it from the process's own standard input, so a
# file the profiler is not allowed to open cannot stop the profile; the file stays for the case where stdin is not
# read and for a reader who wants to see exactly what was asked for.
adbt shell "perfetto --txt -c - -o $OUT" < "$SHOTS/heap.cfg" > "$SHOTS/heap-perfetto-run.txt" 2>&1
rc=$?
tail -20 "$SHOTS/heap-perfetto-run.txt"
[ "$rc" = "0" ] || fail "perfetto exited $rc, so no profile was written; its output is in the step log above"

adbt shell chmod 644 "$OUT" > /dev/null 2>&1 || true
adbt pull "$OUT" "$SHOTS/heap.pb" > "$SHOTS/heap-pull.txt" 2>&1 \
  || { cat "$SHOTS/heap-pull.txt"; fail "the profile was written on the device and could not be pulled"; }
size=$(wc -c < "$SHOTS/heap.pb" | tr -d ' ')
echo "heap-trace: pulled $size bytes of profile"
[ "$size" -gt 0 ] || fail "the profile on the device is empty, so heapprofd attached to nothing"

python3 tools/heapprofd-top.py "$SHOTS/heap.pb" 8 > "$SHOTS/heap-top.txt" 2>&1
prc=$?
cat "$SHOTS/heap-top.txt"
[ "$prc" = "0" ] || fail "the profile could not be decoded into callstacks; the reason is in the output above and the trace is kept as shots/heap.pb"

adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt uninstall "$PKG" > "$SHOTS/heap-uninstall.txt" 2>&1 || true
echo "PASS heap-trace: the profile decoded, and the callstacks above name where the frame loop's allocations are made"
echo "heap-trace: 1 ran, expected 1"
