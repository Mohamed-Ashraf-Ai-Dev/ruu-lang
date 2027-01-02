// The report gate ("1. Load the library only / 2. Create the surface only / 3. Run the program") is
// the test harness. A normal `ruu build android` must open straight into the program, so it carries
// no gate marker; only a build made with --report-gate does. The wrapper decides by looking for the
// assets/ruu_gate entry, and these tests pin both halves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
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
// The APK's entry names, read here rather than through `unzip`. A gate that asks an external tool
// for its evidence and then returns early when the tool is missing reports green having checked
// nothing: with unzip off PATH this file's first, second and fourth cases all passed and none of
// them had looked inside an APK. This reader is the same listing (`unzip -Z1`) without the
// dependency, so there is no path through this file that passes without opening the artifact.
function entries(apk) {
  const fd = openSync(apk, 'r');
  try {
    const size = fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    assert.ok(eocd >= 0, `no end-of-central-directory record in ${apk}: this is not a zip`);
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    assert.ok(count !== 0xffff && cdSize !== 0xffffffff && cdOffset !== 0xffffffff,
      `${apk} is zip64, which this reader does not handle: say so rather than list part of it`);
    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOffset);
    const names = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      assert.equal(cd.readUInt32LE(p), 0x02014b50, `${apk}: central directory entry ${i} is not a file header at ${p}`);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      names.push(cd.toString('utf8', p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
    }
    return names;
  } finally {
    closeSync(fd);
  }
}

test('a default build carries no gate marker, so the app opens into the program', skip, () => {
  const names = entries(build('default'));
  assert.ok(names.includes('classes.dex'));
  assert.ok(!names.some((n) => n.includes('ruu_gate')), `a default APK must not request the gate: ${names.join(' ')}`);
});

test('--report-gate builds carry the marker, and the wrapper looks for exactly that', skip, () => {
  const names = entries(build('gated', ['--report-gate']));
  assert.ok(names.includes('assets/ruu_gate'));
  const java = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
  assert.match(java, /getAssets\(\)\.open\("ruu_gate"\)/);
  // No extra and no marker means the program starts: autoMode() must not fall back to the gate.
  //
  // ORDER, NOT ADJACENCY. The old form was one regex over both statements with only whitespace
  // between them, so a line added between the refusal and the return - a source marker, a log line -
  // failed the test while the refusal still came first and still returned "program". The property is
  // that the gate refusal is decided before the program is returned, and that is what is asserted.
  const gateRefusalAt = java.search(/if \(libLoadError != null \|\| gateRequested\(\)\) return null;/);
  assert.ok(gateRefusalAt >= 0, 'autoMode() refuses the stage when the library failed or the gate build asked for it');
  assert.ok(java.indexOf('return "program";', gateRefusalAt) > gateRefusalAt,
    'the program return comes after the gate refusal, so the gate cannot be skipped by falling through');
});

test('the shipped dex still has the gate code and the marker name', () => {
  const buf = readFileSync(join(root, 'compiler/backend/apk/wrapper/classes.dex')).toString('latin1');
  for (const s of ['ruu_gate', '1. Load the library only', '3. Run the program']) assert.ok(buf.includes(s), `dex must contain "${s}"`);
});

test('--full-bleed is opt-in: a default build applies the insets, a full-bleed build carries the marker', skip, () => {
  const def = entries(build('inset_default'));
  const bleed = entries(build('inset_bleed', ['--full-bleed']));
  assert.ok(!def.includes('assets/ruu_fullbleed'), 'a default APK applies the system-bar insets itself');
  assert.ok(bleed.includes('assets/ruu_fullbleed'), 'a --full-bleed APK carries the marker');
  const java = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
  assert.match(java, /setOnApplyWindowInsetsListener/);
  assert.match(java, /if \(!bleed\) v\.setPadding\(l, t, r, b\)/);
  const dex = readFileSync(join(root, 'compiler/backend/apk/wrapper/classes.dex')).toString('latin1');
  for (const x of ['ruu_fullbleed', 'screen.txt']) assert.ok(dex.includes(x), `dex must contain ${x}`);
});
