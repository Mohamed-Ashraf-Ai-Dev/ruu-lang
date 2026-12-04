// The report gate ("1. Load the library only / 2. Create the surface only / 3. Run the program") is
// the test harness. A normal `ruu build android` must open straight into the program, so it carries
// no gate marker; only a build made with --report-gate does. The wrapper decides by looking for the
// assets/ruu_gate entry, and these tests pin both halves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-gate-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const skip = ZIG ? {} : { skip: 'needs a zig toolchain' };

const src = join(dir, 'main.ruu');
writeFileSync(src, 'fn main() { print("hi"); }\n');
function build(tag, extra = []) {
  const out = join(dir, tag);
  const r = spawnSync(process.execPath, [ruu, 'build', 'android', src, `--package=dev.ruu.gate_${tag}`, '--name=G', '--type=debug-apk', `--out=${out}`, ...extra],
    { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-600));
  return join(out, `dev.ruu.gate_${tag}-debug.apk`);
}
const entries = (apk) => {
  const r = spawnSync('unzip', ['-Z1', apk], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\n') : null;
};

test('a default build carries no gate marker, so the app opens into the program', skip, () => {
  const names = entries(build('default'));
  if (!names) return; // no unzip here
  assert.ok(names.includes('classes.dex'));
  assert.ok(!names.some((n) => n.includes('ruu_gate')), `a default APK must not request the gate: ${names.join(' ')}`);
});

test('--report-gate builds carry the marker, and the wrapper looks for exactly that', skip, () => {
  const names = entries(build('gated', ['--report-gate']));
  if (names) assert.ok(names.includes('assets/ruu_gate'));
  const java = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
  assert.match(java, /getAssets\(\)\.open\("ruu_gate"\)/);
  // No extra and no marker means the program starts: autoMode() must not fall back to the gate.
  assert.match(java, /if \(libLoadError != null \|\| gateRequested\(\)\) return null;\s*return "program";/);
});

test('the shipped dex still has the gate code and the marker name', () => {
  const buf = readFileSync(join(root, 'compiler/backend/apk/wrapper/classes.dex')).toString('latin1');
  for (const s of ['ruu_gate', '1. Load the library only', '3. Run the program']) assert.ok(buf.includes(s), `dex must contain "${s}"`);
});

test('--full-bleed is opt-in: a default build applies the insets, a full-bleed build carries the marker', skip, () => {
  const def = entries(build('inset_default'));
  const bleed = entries(build('inset_bleed', ['--full-bleed']));
  if (def && bleed) {
    assert.ok(!def.includes('assets/ruu_fullbleed'), 'a default APK applies the system-bar insets itself');
    assert.ok(bleed.includes('assets/ruu_fullbleed'), 'a --full-bleed APK carries the marker');
  }
  const java = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
  assert.match(java, /setOnApplyWindowInsetsListener/);
  assert.match(java, /if \(!bleed\) v\.setPadding\(l, t, r, b\)/);
  const dex = readFileSync(join(root, 'compiler/backend/apk/wrapper/classes.dex')).toString('latin1');
  for (const x of ['ruu_fullbleed', 'screen.txt']) assert.ok(dex.includes(x), `dex must contain ${x}`);
});
