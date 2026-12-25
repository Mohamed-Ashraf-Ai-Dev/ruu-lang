// tools/device-tests-keyboard.sh against a stand-in adb, with the log in the shape a DEVICE writes.
//
// WHY THIS FILE EXISTS. Run 50045588227 reported six failures whose values were all '' while the
// program's lines were in the log: the script's waits matched substrings, but every extraction was
// anchored with ^key=, and `adb logcat -s ruu:I` prefixes each line with "MM-DD hh:mm:ss.mmm  pid  tid
// I ruu :". So the parser found nothing, the script walked past its own evidence, and six assertions
// compared '' with what they expected. The privacy half still passed - two outside reads found no
// password - but the suite could not read the program's answers, which is a defect in the suite.
//
// Every mode below therefore speaks the REAL log shape, prefix included. A test that fed the script
// bare "secret=..." lines is the test that let this through, so it is not repeated here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// What the device prints, one line per program print, with logcat's own prefix in front of each.
const PREFIX = '12-17 16:02:11.123  1234  1234 I ruu     : ';
const lines = (arr) => arr.map((l) => PREFIX + l).join('\n');

const GOOD = lines([
  'probe=password',
  'transport=direct',
  'applied=true',
  'show=true',
  'ready_password=1',
  'waited_ms=100',
  'secret_err=',
  'secret=[Secret123]',
  'text_in_file=[]',
  'file_has_secret=false',
  'hide=true',
  'show_again=true',
  'after_hide_file_has_secret=false',
  'hide_again=true',
  'probe=caret',
  'type=true',
  'show_b=true',
  'clear=true',
  'seeded',
  'set=true',
  'sel_first=4,4',
  'waited_sel_ms=100',
  'sel_before=2,2 seq=3',
  'ready_caret=1',
  'waited_ms_b=200',
  'after=[abXcd]',
  'sel_after=3,3 seq=4',
  'hide_end=true',
]);

// The same run where the wrapper answered nothing for the password: the shape the parser has to be
// able to see, rather than mistaking it for an empty-but-fine value.
const EMPTY = lines([
  'probe=password',
  'transport=file',
  'applied=true',
  'show=true',
  'ready_password=1',
  'waited_ms=20000',
  'secret_err=android::not_direct',
  'secret=[]',
  'text_in_file=[]',
  'file_has_secret=false',
  'hide=true',
  'show_again=true',
  'after_hide_file_has_secret=false',
  'hide_again=true',
  'probe=caret',
  'seeded',
  'sel_first=4,4',
  'waited_sel_ms=5000',
  'sel_before=4,4 seq=1',
  'ready_caret=1',
  'after=[abcd]',
  'sel_after=2,2 seq=3',
]);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-good}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.keyboardprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      good) printf '%s\\n' '${GOOD.replace(/\n/g, "' '")}' ;;
      empty) printf '%s\\n' '${EMPTY.replace(/\n/g, "' '")}' ;;
      silent) : ;;
    esac ;;
  *"cat files/kbd_text.txt"*)
    case "$mode" in
      good) printf '%s\\n' '21 0 text 4 4' 'abXcd' ;;
      *) printf '%s\\n' '21 0 text 4 4' 'Secret123' ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-kbd-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-keyboard.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.keyboardprobe',
      RUU_DEVICE_OUT: join(d, 'evidence'),
      RUU_WAIT_S: '2',
      ...extraEnv,
    },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('the device log shape is parsed: prefixed lines give the values, eight assertions pass', () => {
  const r = run('good');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: the characters came back from the wrapper's memory is Secret123/);
  assert.match(r.stdout, /PASS: keyboard_text\(\) is empty for a password field is /);
  assert.match(r.stdout, /PASS: the caret was at 2 when X was typed, so the text is abXcd is abXcd/);
  assert.match(r.stdout, /PASS: the platform reported the selection the program asked for \(2,2\) before any typing/);
  assert.match(r.stdout, /PASS: kbd_text\.txt read through run-as holds the text field's edited text/);
  assert.match(r.stdout, /== 8 assertions, 0 failed, 0 skipped, 0 unproven/);
});

test('a run where the wrapper answered nothing is a FAIL naming the empty secret, not a pass', () => {
  const r = run('empty');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the characters came back from the wrapper's memory is '', expected 'Secret123'/);
  assert.match(r.stdout, /FAIL: the caret was at 2 when X was typed, so the text is abXcd is 'abcd'/);
  // The numbers the platform reported, in the message, not rounded to what the wrapper asked for.
  assert.match(r.stdout, /FAIL: the platform reported selection '4,4' where the program asked for 2,2/);
  assert.match(r.stdout, /transport=file/, 'the transport the program printed is reported with the four values');
  // The error the wrapper actually gave, kept instead of discarded: this is the line that tells
  // "the wrapper refused" apart from "nothing arrived yet", which are the same shape otherwise.
  assert.match(r.stdout, /secret_err=android::not_direct/, 'the refusal the probe saw is reported');
});

test('a silent device is UNPROVEN and exits non-zero', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the program never reached its password phase/);
  assert.match(r.stdout, /== 0 assertions, 0 failed, 0 skipped, 1 unproven/);
});

test('a run pointed at another example skips instead of asserting about a program it did not drive', () => {
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.keyboardprobe/);
});
