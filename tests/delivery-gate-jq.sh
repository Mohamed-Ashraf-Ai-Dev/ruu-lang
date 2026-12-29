#!/bin/bash
# The delivery gate's read, tested as a program and not as a stub.
#
# The gate has now been blind twice for two different reasons. The first version called the API through
# gh api --jq, printed nothing on the runner, and sat in its own loop for fifteen minutes with the bench
# already red. The second version read through gh run view but wrote the jq interpolation with a doubled
# backslash, so jq printed the expression itself - literally \(.status):\(.conclusion) - instead of the
# status, no case in the gate matched, and it waited blind again. A stubbed gh in a test cannot catch
# that, because the defect is in the program the gate hands to jq. So this test lifts the jq program out
# of the workflow file and runs it on payloads whose answers are known.
#
# Usage: delivery-gate-jq.sh [gate script]
set -uo pipefail

gate=${1:-.github/ci/delivery-gate.sh}
[ -f "$gate" ] || { echo "::error::no gate script at $gate"; exit 1; }

line=$(grep "^prog=" "$gate" | head -1)
[ -n "$line" ] || { echo "::error::the gate's jq program is not in $gate, so nothing here can test it"; exit 1; }
prog=$(printf '%s' "$line" | sed -e "s/^prog=//" -e "s/^'//" -e "s/'$//")
[ -n "$prog" ] || { echo "::error::could not read the gate's jq program out of $gate"; exit 1; }
echo "gate jq program: $prog"

green='{"jobs":[{"name":"frame bench, this head and 0855e36","status":"completed","conclusion":"success","databaseId":42},{"name":"emulator","status":"in_progress","conclusion":null}]}'
red='{"jobs":[{"name":"frame bench, this head and 0855e36","status":"completed","conclusion":"failure"}]}'
none='{"jobs":[{"name":"emulator","status":"in_progress","conclusion":null}]}'

ran=0; want=0; failed=0

check() { # name, payload, expected
  local name=$1 payload=$2 expect=$3 got
  want=$((want + 1))
  got=$(printf '%s' "$payload" | jq -r "$prog" 2>&1)
  ran=$((ran + 1))
  if [ "$got" = "$expect" ]; then
    echo "PASS gate-read $name -> [$got]"
  else
    echo "FAIL gate-read $name -> [$got], expected [$expect]"
    failed=$((failed + 1))
  fi
  # The doubled-backslash defect has a signature: the output is the expression, not a status.
  case "$got" in
    *'\('*|*'\\)'*) echo "FAIL gate-read $name printed the jq expression instead of a status: [$got]"; failed=$((failed + 1));;
  esac
}

check green "$green" 'completed:success'
check red "$red" 'completed:failure'
check absent "$none" ''

# The fall-through rule, driven through the gate itself with a stubbed gh: a state the gate does not
# know has to fail at once, not sleep. This is the shape that cost fifteen minutes twice.
stub=$(mktemp -d)
mkdir -p "$stub"
cat > "$stub/gh" <<STUB
#!/bin/bash
# A stub gh: it answers --json/--jq the way the real one does, over a payload the test chose, and it can
# be told to fail each read the gate makes so every refusal path is driven rather than described.
#   GATE_STUB_GARBAGE      the doubled-backslash gate: the expression, not a status
#   GATE_STUB_STATE_FAIL   the state read fails, as a 502 would
#   GATE_STUB_JID_GARBAGE  the job-id read returns something that is not a number
#   GATE_STUB_ESCAPE       the log read refuses an escape-laden body unless --allow-escape-sequences
#   GATE_STUB_NOLOG        the log read fails outright
#   GATE_STUB_NOVERDICT    the log reads fine and carries no verdict line
#   GATE_STUB_VERDICT      the verdict line the log carries
case "\$*" in
  *api*logs*)
    if [ -n "\${GATE_STUB_SILENT:-}" ]; then exit 1; fi
    if [ -n "\${GATE_STUB_NOLOG:-}" ]; then printf '%s\n' 'HTTP 404: Not Found' >&2; exit 1; fi
    if [ -n "\${GATE_STUB_ESCAPE:-}" ]; then
      case "\$*" in
        *--allow-escape-sequences*) ;;
        *) printf '%s\n' 'the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway' >&2; exit 1;;
      esac
    fi
    if [ -n "\${GATE_STUB_NOVERDICT:-}" ]; then printf '%s\n' 'some log lines, none of them a verdict'; exit 0; fi
    printf '%s\n' "\${GATE_STUB_VERDICT:-bench-verdict 0855e3678d27 role=require state=PASS}"
    exit 0;;
esac
if [ -n "\${GATE_STUB_GARBAGE:-}" ]; then printf '%s\n' '\(.status):\(.conclusion)'; exit 0; fi
if [ -n "\${GATE_STUB_STATE_FAIL:-}" ]; then printf '%s\n' 'HTTP 502: Bad Gateway' >&2; exit 1; fi
prog=''
while [ \$# -gt 0 ]; do
  case "\$1" in --jq) prog=\$2; shift 2;; *) shift;; esac
done
if [ -n "\${GATE_STUB_JID_GARBAGE:-}" ]; then
  case "\$prog" in *databaseId*) printf '%s\n' 'garbage'; exit 0;; esac
fi
if [ -n "\$prog" ]; then jq -r "\$prog" "$stub/payload.json"; else cat "$stub/payload.json"; fi
STUB
chmod +x "$stub/gh"

gate_case() { # name, payload, expected exit, [tries]
  local name=$1 payload=$2 expect=$3 tries=${4:-3} out rc
  want=$((want + 1))
  printf '%s' "$payload" > "$stub/payload.json"
  out=$(GATE_SLEEP=0 PATH="$stub:$PATH" bash "$gate" 1 owner/repo "$tries" 2>&1)
  rc=$?
  ran=$((ran + 1))
  if [ "$rc" = "$expect" ]; then
    echo "PASS gate-run $name -> exit $rc"
  else
    echo "FAIL gate-run $name -> exit $rc, expected $expect: $out"
    failed=$((failed + 1))
  fi
  case "$name" in
    unknown)
      case "$out" in
        *"not a state this gate knows"*) ;;
        *) echo "FAIL gate-run $name did not name the unreadable state: $out"; failed=$((failed + 1));;
      esac;;
    garbage)
      case "$out" in
        *"not a state this gate knows"*) ;;
        *) echo "FAIL gate-run $name fell through instead of failing: $out"; failed=$((failed + 1));;
      esac;;
    green-nolog)
      case "$out" in
        *"the gate's read failing, not the bench failing"*) ;;
        *) echo "FAIL gate-run $name refused without naming the read as the failure: $out"; failed=$((failed + 1));;
      esac;;
    state-unreadable)
      case "$out" in
        *"could not read the bench job's state"*"HTTP 502"*) ;;
        *) echo "FAIL gate-run $name refused without naming the read and quoting it: $out"; failed=$((failed + 1));;
      esac;;
    jid-garbage)
      case "$out" in
        *"its job id reads [garbage]"*) ;;
        *) echo "FAIL gate-run $name did not name the id it read: $out"; failed=$((failed + 1));;
      esac;;
    silent-read)
      case "$out" in
        *"could not be read, so its verdict cannot be read"*) ;;
        *) echo "FAIL gate-run $name did not refuse on a silent failed read: $out"; failed=$((failed + 1));;
      esac;;
    log-without-verdict)
      case "$out" in
        *"carries no 'bench-verdict"*) ;;
        *) echo "FAIL gate-run $name did not name the missing verdict line: $out"; failed=$((failed + 1));;
      esac;;
  esac
}

unset GATE_STUB_GARBAGE GATE_STUB_VERDICT GATE_STUB_NOLOG
gate_case green "$green" 0
# A green bench job whose head report is a SKIP is not a benched tree. This is the hole a skip that
# reads like a pass would open, and it is driven through the gate rather than described.
export GATE_STUB_VERDICT='bench-verdict 0855e3678d27 role=skip state=SKIPPED'
gate_case green-skip "$green" 1
unset GATE_STUB_VERDICT
# The log carries escape sequences, as the bench job's does. The gate has to ask gh for the body, and a
# gate that does not ask gets nothing and refuses a green bench. This case is the regression test for
# run 48682863759, where exactly that happened and the gate reported it as a bad verdict.
export GATE_STUB_ESCAPE=1
gate_case green-escapes "$green" 0
unset GATE_STUB_ESCAPE
# A read that fails has to say so. It is a different fact from a verdict the gate did not like, and the
# refusal has to name the read, because blaming the bench for the gate's own blindness is what made the
# fourth one expensive.
export GATE_STUB_NOLOG=1
gate_case green-nolog "$green" 1
unset GATE_STUB_NOLOG
gate_case red "$red" 1
gate_case unknown '{"jobs":[{"name":"frame bench, this head and 0855e36","status":"completed","conclusion":"weird"}]}' 1
export GATE_STUB_GARBAGE=1; gate_case garbage '{"jobs":[]}' 1
unset GATE_STUB_GARBAGE

# R1. The state read itself fails. The gate has to name the read and print what it said, not wait out its
# retries in silence and then report a bench that never concluded. Seven tries is one more than the retry
# budget, so the refusal under test is the read's own.
export GATE_STUB_STATE_FAIL=1
gate_case state-unreadable '{"jobs":[]}' 1 8
unset GATE_STUB_STATE_FAIL
# R2. The bench job is green and its id comes back as something that is not a number.
export GATE_STUB_JID_GARBAGE=1
gate_case jid-garbage "$green" 1
unset GATE_STUB_JID_GARBAGE
# R5. The read failed and said nothing at all. The refusal must not depend on evidence text existing:
# a gate that needs a message to refuse would publish on a silent failure.
export GATE_STUB_SILENT=1
gate_case silent-read "$green" 1
unset GATE_STUB_SILENT
# R4. The log was read and carries no verdict line at all.
export GATE_STUB_NOVERDICT=1
gate_case log-without-verdict "$green" 1
unset GATE_STUB_NOVERDICT

# FIVE. A BENCH THAT HAS NOT CONCLUDED IS NOT MEASURED, AND THE PHASE DECIDES THE SENTENCE.
# The incident: run 52575743069 on 29 December. The bench job was created at 17:32:24, did not START
# until 18:32:50 - sixty minutes waiting for a runner while the pool was saturated - and then concluded
# success in three minutes ten seconds. The gate polled fifteen minutes, gave up while the bench was
# still QUEUED, and said "the bench on this tree never concluded, so this APK is not a delivery" about an
# APK whose sha256 was the delivered one. Queue time was reported as a property of the artifact.
queued='{"jobs":[{"name":"frame bench, this head and 0855e36","status":"queued","conclusion":null}]}'
running='{"jobs":[{"name":"frame bench, this head and 0855e36","status":"in_progress","conclusion":null}]}'
gate_case_text() { # name, payload, expected exit, must-contain
  local name=$1 payload=$2 expect=$3 must=$4 out rc
  want=$((want + 1)); ran=$((ran + 1))
  printf '%s' "$payload" > "$stub/payload.json"
  out=$(GATE_SLEEP=0 PATH="$stub:$PATH" bash "$gate" 1 owner/repo 3 2>&1); rc=$?
  if [ "$rc" = "$expect" ] && printf '%s' "$out" | grep -qF -- "$must"; then
    echo "PASS gate-run $name -> exit $rc, says [$must]"
  else
    echo "FAIL gate-run $name -> exit $rc (wanted $expect) without [$must]: $out"
    failed=$((failed + 1))
  fi
}
gate_case_text bench-queued "$queued" 3 "never STARTED"
gate_case_text bench-queued-says-queue-time "$queued" 3 "queue time is not a property of the APK"
gate_case_text bench-running "$running" 3 "started and did not conclude"
gate_case_text bench-running-says-not-measured "$running" 3 "NOT MEASURED"

echo "delivery gate read: $ran ran, expected $want, $failed failed"
[ "$failed" = "0" ] || exit 1
