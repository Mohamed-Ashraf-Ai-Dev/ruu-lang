import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
const s = fs.readFileSync(new URL('../tools/device-tests-bridge.sh', import.meta.url), 'utf8');
test('a refused grant is a red, not a skip', () => {
  assert.match(s, /fail "grant: POST_NOTIFICATIONS was refused/);
  assert.match(s, /fail "grant: RECORD_AUDIO was refused/);
});
test('the denial is its own declared stage', () => {
  assert.match(s, /want_check permission_denial/);
  assert.match(s, /answered notify_denied/);
  assert.match(s, /answered perm_denied/);
});
test('a refused geo fix is a red', () => {
  assert.match(s, /adb emu geo fix was refused/);
});
test('the ptouch probe writes to the node, not through the framework', () => {
  assert.match(s, /sendevent "\$node" 0 0 0/);
  assert.doesNotMatch(s, /input tap \$\(\(sw \/ 2\)\)/);
});
test('the denial stage checks for a dead process with program_died', () => {
  assert.match(s, /program_died "\$OUT\/denial-steps\.txt"/);
});
test('a gps miss after a fix was sent is red, never unproven', () => {
  assert.doesNotMatch(s, /unproven "ruu_side: gps \(/);
  assert.match(s, /loc watch: \$w/);
});
test('the ptouch probe says it proves the capture pipe only', () => {
  assert.match(s, /CAPTURE PIPE only/);
});
test('the ptouch getevent capture has a terminal, so it is not block-buffered into a 0-byte file', () => {
  assert.match(s, /shell -tt getevent -lt "\$node"/);
});
test('the ruu_side gps red does not offer the bridge request timeout as an explanation', () => {
  assert.doesNotMatch(s, /gave neither implementation a fix/);
  assert.match(s, /a timeout there is no answer, not evidence about the platform/);
});

test('ptouch photographs the screen only when the gesture reached the app', () => {
  // Both unproven branches must account for the screen without taking a picture: the injection
  // never landed, so a picture of it can only be an earlier stage's screen.
  const noShots = s.match(/no_shot ptouch "the two-finger injection never landed/g) || [];
  assert.equal(noShots.length, 2, 'both unproven ptouch branches must call no_shot with the reason');
  // And the picture must live inside the branch that actually injected, not after the whole if:
  // this is the shape that shipped in c095df30 and failed run 47785432360 twice.
  assert.doesNotMatch(s, /esac\n        fi\n        shot_when ptouch\n/,
    'shot_when ptouch must not sit after the injection if/elif/else, where it runs even when nothing was injected');
});

test('files-settings is photographed only when the stage opened Settings', () => {
  // v2's run 47782284532 shot this file with files_route=0, where Settings was never opened: the
  // picture was byte-identical to 01-save-dialog.png. The picture must sit inside the route branch.
  const route = s.indexOf('if [ "$files_route" -eq 1 ]; then');
  const shotAt = s.indexOf('shot files-settings');
  assert.ok(route !== -1, 'the files_route branch must exist');
  assert.ok(shotAt !== -1, 'files-settings must still be photographed when the route is taken');
  assert.ok(shotAt > route,
    'shot files-settings must sit inside the files_route=1 branch, not before it');
});

test('the save_document pictures are gated on what they photograph', () => {
  // The dialog shot has to follow the assertion that the dialog is in front, and the end shot has to
  // follow a Save press: both were taken unconditionally before, and v2's run photographed the
  // dialog's screen twice under two names.
  const dlgAssert = s.indexOf('if dialog_in_front; then');
  const dlgShot = s.indexOf('shot save-dialog');
  assert.ok(dlgAssert !== -1, 'save_document must assert the dialog is in front before shooting');
  assert.ok(dlgShot > dlgAssert, 'shot save-dialog must sit inside the dialog_in_front branch');
  const pressed = s.indexOf('save_pressed=1');
  const doneShot = s.indexOf('shot save-done');
  assert.ok(pressed !== -1, 'the Save press must be recorded');
  assert.ok(doneShot > pressed, 'shot save-done must be gated on a Save having been pressed');
});

test('every picture asserts our app holds input focus first', () => {
  // A picture is evidence of what this app showed. v2's run 47782284532 failed five shot checks whose
  // own message named another window as the focused one. shot, shot_when and no_shot must therefore
  // establish focus before they read the screen, and ensure_focus must exist to do it.
  assert.match(s, /^ensure_focus\(\) \{/m, 'ensure_focus must exist');
  for (const fn of ['shot', 'shot_when', 'no_shot']) {
    const m = new RegExp('\\n' + fn + '\\(\\) \\{([\\s\\S]*?)\\n\\}').exec(s);
    assert.ok(m, fn + ' must exist');
    const body = m[1];
    const focus = body.indexOf('ensure_focus');
    const cap = body.indexOf('screencap');
    assert.ok(focus !== -1, fn + ' must call ensure_focus');
    assert.ok(cap === -1 || focus < cap, fn + ' must ensure focus before it reads the screen');
  }
});

test('a skip is not a verdict, and pick does not photograph after one', () => {
  // shot_when's gate used to count any check, and skip() counts a check: a stage whose only line was
  // a skip could still produce a picture. VERDICTS counts pass, fail and unproven only.
  const skipBody = /\nskip\(\) \{([\s\S]*?)\n\}/.exec(s);
  assert.ok(skipBody, 'skip() must exist');
  assert.ok(!skipBody[1].includes('VERDICTS=$((VERDICTS+1))'), 'skip must not count as a stage verdict');
  const shotWhen = /\nshot_when\(\) \{([\s\S]*?)\n\}/.exec(s);
  assert.ok(shotWhen, 'shot_when() must exist');
  assert.ok(shotWhen[1].includes('SECTION_VERDICTS'), 'shot_when must gate on the stage verdict count');
  // And pick's picture must sit inside the branch that asserts DocumentsUI is in front, not after
  // the case, where a skip would still take it.
  const inFront = s.indexOf('pick: DocumentsUI is in front');
  const pickShot = s.indexOf('shot_when pick');
  assert.ok(inFront !== -1, 'pick must assert which activity is in front');
  assert.ok(pickShot > inFront, 'shot_when pick must follow the assertion that DocumentsUI is in front');
});

// STATUS: the unpatched run 47780404450 does not exhibit the defect this pins. Its ruu-side-logcat.txt
// opens "harness-logcat-ready" then "onCreate start" and the run PASSES "the logcat window starts at
// step 01", so the stream saw the marker it was waiting for and this branch was never taken. This is
// hardening of a branch that has never been taken, not a fix proven by that run. What would take it:
// a stream that is not attached, or filtering a tag the harness never writes - the harness writes its
// own marker with `adb shell log -t ruu harness-logcat-ready` and waits for it to appear. That is
// stageable deliberately with a one-line edit to the filter (there is no env knob today), and a staged
// run that takes the branch is the only thing that would prove it.
test('a logcat stream that never showed its marker is unproven, not a warning', () => {
  // Every ruu_side assertion reads the captured stream. If the stream never showed the harness
  // marker, the program's first lines may be missing, and a warning there is a verdict in disguise.
  assert.match(s, /unproven "ruu_side: the logcat stream never showed the harness marker/);
  assert.doesNotMatch(s, /say "ruu_side: the logcat stream never showed the harness marker/);
});

test('every counter the exit trap prints is assigned before the trap is installed', () => {
  // The trap reads these to print "STOPPED EARLY". Under set -u an exit that arrived before one of
  // them was assigned would kill the line the trap exists to print, and the run would look like it
  // had simply stopped. The static pass found this by reading rather than by driving.
  const trapAt = s.indexOf('trap on_exit EXIT');
  assert.ok(trapAt !== -1, 'the exit trap must exist');
  for (const name of ['CHECKS', 'FAILS', 'SKIPS', 'UNPROVEN', 'SUMMARY_PRINTED']) {
    const at = s.indexOf(name + '=0');
    assert.ok(at !== -1, name + ' must be initialised');
    assert.ok(at < trapAt, name + ' must be initialised before the trap that prints it is installed');
  }
});
