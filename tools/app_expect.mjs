// A RUN THAT DID NOT FINISH IS NOT A RUN THAT PASSED.
//
// The emulator's app stage used to pass on three things: the package was installed, the app was
// running, and app.png was a usable frame. All three were true of run 50796155725 on 21 Dec while
// the program inside the app was sitting in a twenty-second wait, having printed five lines and
// none of the ten the probe exists to produce. The stage said SUCCESS and uploaded a screenshot.
//
// This is the checker that makes the stage read the program's own account of itself:
//
//   node tools/app_expect.mjs <capture> <pid> <expect-file>
//
// The capture is a raw `adb logcat -d` dump and the expect file holds one required substring per
// line (blank lines and lines starting with # are ignored). Every required line must appear on a
// line printed BY THAT PID - the capture holds every app the stage ran, and a line from another
// process is not this app's evidence. The completion line, `program stopped: code 0`, is required
// on top of whatever the file names, because a program that is still inside main has not answered
// anything.
//
// It prints one line, `probe keys: <n> of <m>`, so a reader sees 1 of 10 rather than a passing
// stage; and it exits 1 naming each missing string.
import { readFileSync } from 'node:fs';

const [capturePath, pid, expectPath] = process.argv.slice(2);
if (!capturePath || !pid || !expectPath) {
  console.error('usage: node tools/app_expect.mjs <capture> <pid> <expect-file>');
  process.exit(2);
}

const COMPLETION = 'program stopped: code 0';

// A logcat line is `MM-DD HH:MM:SS.mmm  PID  TID LEVEL TAG: message`. Field 3 is the pid.
function linesFromPid(text, want) {
  const out = [];
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 5) continue;
    if (f[2] === want) out.push(line);
  }
  return out;
}

let capture;
try {
  capture = readFileSync(capturePath, 'utf8');
} catch (e) {
  console.log(`probe keys: 0 of 0`);
  console.error(`::error::no capture at ${capturePath}: ${e.message}`);
  process.exit(1);
}

const mine = linesFromPid(capture, pid);
const required = readFileSync(expectPath, 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l.length > 0 && !l.startsWith('#'));

const missing = required.filter((want) => !mine.some((line) => line.includes(want)));
const got = required.length - missing.length;
console.log(`probe keys: ${got} of ${required.length}`);

if (missing.length > 0) {
  console.error(`::error::pid ${pid} printed no line for ${missing.length} of ${required.length} required strings, so this run proves nothing about them:`);
  for (const m of missing) console.error(`  missing: ${m}`);
}

const finished = mine.some((line) => line.includes(COMPLETION));
if (!finished) {
  console.error(`::error::pid ${pid} never printed "${COMPLETION}": the program is still running or it hung, and a run that has not finished is not a run that passed`);
}

process.exit(missing.length === 0 && finished ? 0 : 1);
