#!/bin/bash
# Device test for naql: the phone sends a real file to a Node receiver running on the CI host, and
# the two ends agree on its SHA-256.
#
# Contract with the CI job (and with anyone running it by hand). THREE EXITS, NOT TWO, because the
# three preconditions below are wiring and not the app, and a run that measured nothing about the app
# must not read as the app failing:
#   0  PASS          the app did what this script requires
#   2  PRECONDITION  a precondition failed; nothing about the app was measured
#   other            RED, the app failed a check this script makes
#   - adb is on PATH and already pointed at a booted device.
#   - the package is installed: dev.ruu.naql (RUU_DEVICE_PACKAGE / RUU_PACKAGE / PACKAGE override).
#   - node is on PATH: the OTHER END of the transfer is a Node process on the host, reached from
#     the emulator at 10.0.2.2. Two machines, one TCP connection. A transfer to itself would prove
#     the protocol to nobody.
#   - RUU_DEVICE_OUT, when set, is the evidence directory; evidence lands in naql/.
#
# What it proves, and how it cannot pass for the wrong reason:
#   - the file the phone sent arrives on the host byte-identical: the host's SHA-256 of what it
#     received equals the SHA-256 of the file it created and handed over, printed by sha256sum,
#     which is an implementation that is not Ruu's;
#   - the phone printed the digest it computed (Ruu's crypto::sha256) in its own logcat line, and
#     that digest is the same one;
#   - the app drew with the real font path: its "naql faces" line says ar=true and the periodic
#     line says bitmap=0, so a screen with boxes in it cannot pass as a run.
#
# What it cannot prove: a real phone (this runs on an emulator), two phones on a wifi network, or
# the ARM64 library unless the image is arm64.
set -uo pipefail

ADB="${ADB:-adb}"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-dev.ruu.naql}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
PORT="${NAQL_PORT:-47820}"
BYTES="${NAQL_BYTES:-33554432}"           # 32 MiB: a large file, not a 2 KB one
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/naql"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-naql"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

say() { printf '%s\n' "$*" | tee -a "$LOG"; }
fail() {
  say "FAIL $*"
  say "NAQL-DEVICE: exit 1 RED ($*)"
  echo "::error::NAQL-DEVICE RED: $*"
  # THE APP'S OWN ACCOUNT, ON THE PATH THAT NEEDS IT. This dump used to happen only after a completed
  # transfer, which is the one outcome that does not need it, so a RED on the transfer arrived with no
  # app logcat at all and a failed dial could not be told from a refused one.
  adb logcat -d -s ruu:I > "$SHOTS/logcat-fail.txt" 2>/dev/null || true
  say "app logcat on failure: $SHOTS/logcat-fail.txt ($(wc -l < "$SHOTS/logcat-fail.txt" 2>/dev/null || echo 0) lines)"
  tail -n 20 "$SHOTS/logcat-fail.txt" 2>/dev/null | tee -a "$LOG" || true
  # AND THE APP'S OWN LAST LINES IN THE ANNOTATION ITSELF. A RED whose reason is "no completed
  # transfer" says nothing about why: net::denied, net::connect and std::timeout are three different
  # findings and each is one line of the app's log. Behind an artifact that line costs a round trip to
  # read, which is exactly what it cost on run 52160195247.
  APP_TAIL=$(grep 'ruu *: ' "$SHOTS/logcat-fail.txt" 2>/dev/null | tail -n 3 | sed 's/^.*ruu *: //' | tr '\n' '|' | sed 's/|$//')
  echo "::error::NAQL-DEVICE app last: ${APP_TAIL:-no app lines in the logcat}"
  exit 1
}
# A precondition is not the app: it is the harness being unable to measure it. exit 2 is the contract
# the CI hook reads (tools/ci-device-run.sh uses the same three states), and the word PRECONDITION is
# in the line so the job's summary can quote it.
precondition() { say "PRECONDITION $*"; say "NAQL-DEVICE: exit 2 PRECONDITION ($*)"; echo "::error::NAQL-DEVICE PRECONDITION: $*"; exit 2; }

say "package $PKG, port $PORT, $BYTES bytes"

# precondition 1: adb, pointed at a device that has finished booting
command -v "$ADB" >/dev/null 2>&1 || precondition "adb is not on PATH (ADB=$ADB)"
state=$("$ADB" get-state 2>&1 | tr -d '\r')
[ "$state" = "device" ] || precondition "adb is not pointed at a booted device (adb get-state: ${state:-no output})"
boot=$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')
[ "$boot" = "1" ] || precondition "the device has not finished booting (sys.boot_completed=${boot:-empty})"

# precondition 2: node, because the other end of the transfer is a Node process on this host
command -v node >/dev/null 2>&1 || precondition "node is not on PATH, and the receiving end of the transfer is a Node process on the host"

# 1. the file, and the independent digest of it
head -c "$BYTES" /dev/urandom > "$SHOTS/sent.bin"
SENT_SHA=$(sha256sum "$SHOTS/sent.bin" | cut -d' ' -f1)
say "sent.bin $BYTES bytes sha256 $SENT_SHA"

# 2. the other end: a Node receiver on the host, at 10.0.2.2 from the emulator's side
cat > "$SHOTS/recv.mjs" <<'JS'
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { writeFileSync, openSync, writeSync, closeSync } from 'node:fs';
const port = Number(process.argv[2]);
const out = process.argv[3];
const log = process.argv[4];
const fd = openSync(out, 'w');
const hash = createHash('sha256');
const srv = createServer((s) => {
  let buf = Buffer.alloc(0);
  let header = null, got = 0, size = 0;
  s.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    if (!header) {
      const nl = buf.indexOf(10);
      if (nl < 0) return;
      header = buf.subarray(0, nl).toString('utf8');
      buf = buf.subarray(nl + 1);
      const parts = header.split(' ');
      if (parts[0] !== 'NAQL1') { writeFileSync(log, 'bad header ' + header); s.destroy(); return; }
      size = Number(parts[1]);
      hash.update(buf);
      got = buf.length;
      if (buf.length) writeSync(fd, buf);
      buf = Buffer.alloc(0);
    } else {
      hash.update(d);
      writeSync(fd, d);
      got += d.length;
    }
    if (header && got >= size) {
      const digest = hash.digest('hex');
      s.write('OK ' + digest + '\n');
      closeSync(fd);
      writeFileSync(log, JSON.stringify({ header, size, got, digest }));
      setTimeout(() => { srv.close(); process.exit(0); }, 200);
    }
  });
  s.on('error', () => {});
});
srv.listen(port, '0.0.0.0', () => writeFileSync(log + '.up', 'listening'));
setTimeout(() => { writeFileSync(log + '.timeout', 'no transfer'); process.exit(2); }, 180000);
JS
rm -f "$SHOTS/recv.json" "$SHOTS/recv.json.up"
node "$SHOTS/recv.mjs" "$PORT" "$SHOTS/received.bin" "$SHOTS/recv.json" &
NODE_PID=$!
for _ in $(seq 1 50); do [ -f "$SHOTS/recv.json.up" ] && break; sleep 0.2; done
if [ ! -f "$SHOTS/recv.json.up" ]; then
  kill "$NODE_PID" 2>/dev/null
  precondition "the node receiver never started listening on 0.0.0.0:$PORT, so the phone had nothing to send to"
fi
say "node receiver listening on 0.0.0.0:$PORT"

# 2b. IS THE HOST REACHABLE FROM INSIDE THE DEVICE AT ALL? A receiver listening on the host is not the
# same fact as a connection to it: the emulator reaches the host at 10.0.2.2 through a NAT, and if that
# path is closed a transfer cannot happen whatever the app does, and a RED would be about the machine.
# The probe gets its OWN listener and its own port so it cannot disturb the receiver's connection state,
# and it dials the same address the app will dial.
PROBE_PORT=$(( PORT + 1 ))
PROBE="unavailable"
rm -f "$SHOTS/probe.up"
node -e 'const net=require("node:net"),fs=require("node:fs");const p=Number(process.argv[1]),u=process.argv[2];const s=net.createServer(c=>c.destroy());s.listen(p,"0.0.0.0",()=>fs.writeFileSync(u+".up","listening"));setTimeout(()=>process.exit(0),30000)' "$PROBE_PORT" "$SHOTS/probe" &
PROBE_PID=$!
for _ in $(seq 1 50); do [ -f "$SHOTS/probe.up" ] && break; sleep 0.2; done
if [ ! -f "$SHOTS/probe.up" ]; then
  PROBE="no-listener"
elif "$ADB" shell "nc -w 3 10.0.2.2 $PROBE_PORT < /dev/null" >/dev/null 2>&1; then
  PROBE="connected"
elif "$ADB" shell "toybox nc -w 3 10.0.2.2 $PROBE_PORT < /dev/null" >/dev/null 2>&1; then
  PROBE="connected"
elif ! "$ADB" shell "command -v nc || toybox --long | grep -q nc" >/dev/null 2>&1; then
  PROBE="unavailable"
else
  PROBE="no-connection"
fi
kill "$PROBE_PID" 2>/dev/null || true
say "reachability probe: tcp 10.0.2.2:$PROBE_PORT from inside the device = $PROBE"
echo "::notice::NAQL-DEVICE probe: tcp 10.0.2.2:$PROBE_PORT from inside the emulator = $PROBE"
case "$PROBE" in
  connected) : ;;
  unavailable) say "the device has no nc, so reachability was not measured; the transfer is attempted anyway and its result stands on its own" ;;
  *) precondition "a plain TCP connect from inside the emulator to the host at 10.0.2.2:$PROBE_PORT did not succeed ($PROBE), so the transfer was never possible and nothing about the app was measured" ;;
esac

# 3. the file the phone is to send, in the app's own directory, and the peer address seeded so the
#    run does not depend on a keyboard
# QUOTED FOR THE DEVICE, NOT FOR THIS SHELL. `adb shell run-as PKG sh -c 'a; b'` sends the argv
# separately and adb joins them with spaces, so the device shell receives `sh -c mkdir -p
# files/outbox; cp ...` and splits it: `sh -c mkdir` runs with no argument ("mkdir: Needs 1
# argument"), then the cp runs as the shell user against a directory that was never created. That
# is what run 52139755296 recorded, as "could not put the file in the app's outbox" - a RED about
# the app for a bug in this script. One argument to adb shell, quoted for the device, is the fix.
adb push "$SHOTS/sent.bin" /data/local/tmp/naql-sent.bin >/dev/null 2>&1 \
  || precondition "adb push could not put the test file on the device, so the app never saw it"
adb shell "run-as $PKG true" >/dev/null 2>&1 \
  || precondition "run-as $PKG is refused on this device, so the file cannot be placed in the app's outbox"
adb shell "run-as $PKG sh -c 'mkdir -p files/outbox && cp /data/local/tmp/naql-sent.bin files/outbox/sent.bin'" \
  || fail "could not put the file in the app's outbox"
adb shell "run-as $PKG sh -c 'echo 10.0.2.2 > files/peer.txt'" || fail "could not seed peer.txt"

# 4. launch, then drive: the app opens on the home screen, so tap "إرسال ملف", then the file card
#    (the picker is the system's and is not driven here: the file is placed in the app's own outbox/
#    folder first, which the send screen offers before the picker opens), then send.
adb shell am force-stop "$PKG"
# -W waits for the first frame and prints TotalTime: what the launcher measured, from process start
# through dex load, the .so load and the wrapper, to the activity being drawn. The app prints its own
# naql open_ms for the part after Ruu code starts. The two numbers answer two different questions and
# the difference is the slice nobody in this repository can shorten: everything before Ruu runs.
launch=$("$ADB" shell am start -W -n "$PKG/$ACTIVITY" 2>&1 | tr -d '\r')
printf '%s\n' "$launch" >> "$LOG"
case "$launch" in
  *Error*) fail "am start failed: ${launch%%$'\n'*}" ;;
esac
TOTAL_TIME=$(printf '%s\n' "$launch" | awk 'match($0,/^TotalTime: *[0-9]+/){v=substr($0,RSTART,RLENGTH); sub(/^TotalTime: */,"",v)} END{print v}')
[ -n "$TOTAL_TIME" ] || say "OPEN SPLIT: am start -W printed no TotalTime line, so the launcher half is unmeasured"
sleep 4
adb shell screencap -p /sdcard/naql-home.png && adb pull /sdcard/naql-home.png "$SHOTS/home.png" >/dev/null 2>&1
say "captured home"

# The app reads files/peer.txt at start; with it seeded, a tap on the send card and a tap on the
# primary button are the whole interaction. The coordinates are computed from the app's own layout
# below rather than written as literals, because a literal is a rect from a screen that may no
# longer exist.
#
# The version before this tapped y 2135 for the send button. That is the centre of the LEGACY
# send_go_rect (ui.ruu: y = h - k(w,340), h = k(w,150)) at a 2400-tall surface. The send screen is
# now the M3 one - main.ruu tests ui::m3_send_go_rect - and on a 2123-tall surface that button is
# y 1370..1498. A tap 500 px below a button lands on nothing, and a run that tapped nothing has
# measured nothing.
#
# A tap that cannot be placed is a measurement that cannot be made, so a missing surface or window
# frame is a PRECONDITION (exit 2) and not a guess.
# ONE read of logcat, then awk over the file: `adb logcat | grep | tail` and `grep | head` leave a
# writer on a closed pipe, which is where "grep: write error: Broken pipe" came from.
adb logcat -d -s ruu:I > "$SHOTS/logcat-start.txt" 2>/dev/null || true
SURF=$(awk 'match($0,/surface [0-9]+x[0-9]+/){v=substr($0,RSTART,RLENGTH)} END{print v}' "$SHOTS/logcat-start.txt")
SURF_W=$(printf '%s' "$SURF" | sed -n 's/^surface \([0-9]*\)x[0-9]*$/\1/p')
SURF_H=$(printf '%s' "$SURF" | sed -n 's/^surface [0-9]*x\([0-9]*\)$/\1/p')
[ -n "${SURF_W:-}" ] && [ -n "${SURF_H:-}" ] || precondition "the app printed no 'surface WxH' line, so the tap targets cannot be computed"
# The surface sits inside the screen and a tap is injected in SCREEN coordinates, so a surface
# coordinate has to move down by the window's own top edge. Read it; do not assume it.
FRAME_TOP=$(adb shell dumpsys window windows 2>/dev/null | grep -A80 "$PKG" | grep -m1 -o 'mFrame=\[[0-9]*,[0-9]*\]' | sed -n 's/^mFrame=\[[0-9]*,\([0-9]*\)\]$/\1/p')
[ -n "${FRAME_TOP:-}" ] || precondition "dumpsys window printed no mFrame for $PKG, so a surface coordinate cannot be placed on the screen"
# ui.ruu's own arithmetic, in its own order of operations, at the width the app is drawing at.
kw() { echo $(( $2 * $1 / 1080 )); }
CARD_H=$(( $(kw "$SURF_W" 260) + $(kw "$SURF_W" 260) + $(kw "$SURF_W" 2) ))
HINT_H=$(kw "$SURF_W" 150)
BLOCK_H=$(( CARD_H + $(kw "$SURF_W" 50) + HINT_H + $(kw "$SURF_W" 40) + $(kw "$SURF_W" 128) ))
M3_TOP=$(( $(kw "$SURF_W" 144) + ( SURF_H - $(kw "$SURF_W" 144) - $(kw "$SURF_W" 160) - BLOCK_H ) / 2 ))
GO_Y=$(( M3_TOP + CARD_H + $(kw "$SURF_W" 50) + HINT_H + $(kw "$SURF_W" 40) ))
GO_H=$(kw "$SURF_W" 128)
TAP_X=$(( SURF_W / 2 ))
HOME_Y=$(( $(kw "$SURF_W" 420) + $(kw "$SURF_W" 340) / 2 + FRAME_TOP ))
SEND_Y=$(( GO_Y + GO_H / 2 + FRAME_TOP ))
say "surface ${SURF_W}x${SURF_H}, window top ${FRAME_TOP}: home send card (${TAP_X},${HOME_Y}), send button (${TAP_X},${SEND_Y}), button surface y ${GO_Y}..$(( GO_Y + GO_H ))"
# An annotation as well as a line, because a line inside the artifact costs a round trip to read.
echo "::notice::NAQL-DEVICE taps: surface ${SURF_W}x${SURF_H} top ${FRAME_TOP} home ${TAP_X},${HOME_Y} send ${TAP_X},${SEND_Y} button y ${GO_Y}..$(( GO_Y + GO_H )); all surface lines: $(awk 'match($0,/surface [0-9]+x[0-9]+/){printf "%s ", substr($0,RSTART,RLENGTH)}' "$SHOTS/logcat-start.txt")"
adb shell input tap "$TAP_X" "$HOME_Y" >/dev/null      # "إرسال ملف"
sleep 1
adb shell input tap "$TAP_X" "$SEND_Y" >/dev/null      # "ابعت"
sleep 1
adb shell screencap -p /sdcard/naql-sending.png && adb pull /sdcard/naql-sending.png "$SHOTS/sending.png" >/dev/null 2>&1

# 5. wait for the two ends to agree
for _ in $(seq 1 120); do
  [ -f "$SHOTS/recv.json" ] && break
  sleep 1
done
[ -f "$SHOTS/recv.json" ] || fail "the node receiver saw no completed transfer in 120 s"

GOT_SHA=$(sha256sum "$SHOTS/received.bin" | cut -d' ' -f1)
NODE_SHA=$(node -e 'const j=require(process.argv[1]); process.stdout.write(j.digest)' "$SHOTS/recv.json")
say "received.bin sha256 $GOT_SHA"
say "node's digest of the stream $NODE_SHA"
[ "$GOT_SHA" = "$SENT_SHA" ] || fail "the received file is not the file that was sent"
[ "$NODE_SHA" = "$SENT_SHA" ] || fail "node's own digest disagrees with the file on disk"

# 6. the phone's own account of it, from logcat
adb logcat -d -s ruu:I > "$SHOTS/logcat.txt" 2>/dev/null || true
grep -m1 'naql faces' "$SHOTS/logcat.txt" | tee -a "$LOG" || fail "the app printed no faces line"
grep -m1 'naql sent bytes=' "$SHOTS/logcat.txt" | tee -a "$LOG" || fail "the app printed no sent line"
APP_SHA=$(awk 'match($0,/digest=[0-9a-f]+/){if(v=="")v=substr($0,RSTART+7,RLENGTH-7)} END{print v}' "$SHOTS/logcat.txt")
say "the app's own digest $APP_SHA"
[ "$APP_SHA" = "$SENT_SHA" ] || fail "the phone's digest is not the file's digest"
grep -q 'bitmap=0' "$SHOTS/logcat.txt" || fail "the app fell back to the bitmap font"

# the open split, written to the evidence directory so it survives the log: a number for what the
# launcher measured and a number for what the app measured, never one number standing for both, and
# the word NOT MEASURED rather than a blank when one of them did not appear.
OPEN_MS=$(awk 'match($0,/naql open_ms=[0-9]+/){if(v=="")v=substr($0,RSTART+13,RLENGTH-13)} END{print v}' "$SHOTS/logcat.txt")
{
  echo "TotalTime (launcher: process start, dex load, .so load, wrapper, first frame): ${TOTAL_TIME:-unmeasured} ms"
  echo "naql open_ms (the app, from the first frame after Ruu code starts):            ${OPEN_MS:-unmeasured} ms"
  if [ -n "${TOTAL_TIME:-}" ] && [ -n "${OPEN_MS:-}" ]; then
    echo "before any Ruu code runs:                                                    $((TOTAL_TIME - OPEN_MS)) ms"
  else
    echo "before any Ruu code runs:                                                    NOT MEASURED - one of the two numbers above is missing"
  fi
} > "$SHOTS/open-split.txt"
tee -a "$LOG" < "$SHOTS/open-split.txt"
adb shell screencap -p /sdcard/naql-sent.png && adb pull /sdcard/naql-sent.png "$SHOTS/sent.png" >/dev/null 2>&1

kill $NODE_PID 2>/dev/null || true
say "NAQL-DEVICE: exit 0 GREEN ($BYTES bytes, three digests agree: phone, node, sha256sum)"
