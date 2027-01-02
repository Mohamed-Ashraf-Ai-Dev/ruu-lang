// Two device bugs, pinned as far as a host can: (1) a normal build must not draw the
// "native returned; drawing" status strip, (2) the surface the wrapper hands over on resume is
// applied on the render thread, never destroyed from the UI thread. These are structure checks
// on the wrapper source and the built library; the behaviour itself needs a device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const java = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');

test('the status strip is on only for a gate build, never for a default autorun', () => {
  // ORDER, NOT ADJACENCY. This used to be one regex requiring `forceStrip = ...` on the next line
  // after the step("autorun ...") call, which is a proxy for the property and not the property: a
  // line inserted between the two - a log line, a comment with a statement in it - broke the test
  // while the behaviour it guards was untouched. What matters is that the autorun path reaches a
  // `forceStrip` assignment at all, that it comes AFTER the stage is announced, and that the value
  // is gateRequested() rather than a constant.
  //
  // AND THE WINDOW IS BOUNDED, because order alone is a fact about today's file: the only other
  // `forceStrip` assignments in MainActivity.java are the three menu buttons (3528, 3533, 3538), all
  // BEFORE this line, so an unbounded search finds the right one - until someone adds a forceStrip
  // after the autorun branch and the test starts passing on a file where the autorun path sets
  // nothing. The width is measured, not guessed: on this tree the assignment sits 418 characters
  // after the step line, so the window is 800 - near enough to keep the assignment inside this block
  // and wide enough that an added comment does not turn the test red for the reason the old adjacency
  // did. A block that outgrows 800 is a block worth reading anyway.
  const stepAt = java.search(/step\("autorun " \+ auto\);/);
  assert.ok(stepAt >= 0, 'the autorun path announces the stage it chose');
  const m = /forceStrip = ([^;]+);/.exec(java.slice(stepAt, stepAt + 800));
  assert.ok(m, 'the autorun path sets forceStrip within 800 characters of announcing the stage');
  assert.equal(m[1].trim(), 'gateRequested()');
  // the only messages a normal build may show are failures
  const f = /private void showStatus[\s\S]*?runOnUiThread/.exec(java)[0];
  for (const w of ['failed', 'error', 'stopped', 'crash']) assert.ok(f.includes(`"${w}"`), w);
  assert.ok(!f.includes('"drawing"'));
});

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
test('the built Android library applies a new surface on the render thread', { skip: ZIG ? false : 'needs zig' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-life-'));
  try {
    writeFileSync(join(d, 'main.ruu'), 'fn main() { print("hi"); }\n');
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', 'android', join(d, 'main.ruu'), '--package=dev.ruu.life1', `--out=${join(d, 'o')}`],
      { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000 });
    assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-500));
    const so = spawnSync('unzip', ['-p', join(d, 'o', 'dev.ruu.life1-debug.apk'), 'lib/arm64-v8a/libprogram.so'], { maxBuffer: 128 << 20 }).stdout;
    assert.ok(so.includes(Buffer.from('gfx: surface replaced')), 'the render thread applies the recorded surface');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('the touch log goes where the emulator harness reads it', () => {
  // step() is the wrapper's logger: it writes files/crashlog.txt and logcat tag ruu, NOT steps.txt
  // (that file belongs to the native runtime). The gate-tap stage must read the former.
  assert.match(java, /private void step\(String s\) \{[^}]*appendLog\(s\)/);
  assert.match(java, /new File\(dir, "crashlog\.txt"\), true/);
  assert.match(java, /step\("input down raw=/);
  const emu = readFileSync(join(root, 'tools/emu.sh'), 'utf8');
  const fn = /gate_centre_tap\(\) \{[\s\S]*?\n\}\n/.exec(emu)[0];
  assert.ok(!/cat files\/steps\.txt/.test(fn), 'gate_centre_tap must not decide from steps.txt');
  assert.match(fn, /wrapper_log "\$pkg"/);
  assert.match(emu, /wrapper_log\(\) \{[\s\S]*?crashlog\.txt[\s\S]*?logcat -d -s ruu:I/);
});
