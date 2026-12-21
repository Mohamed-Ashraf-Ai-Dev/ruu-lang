// A FALLBACK IS NOT A DRAW. font::draw on a Font that is not loaded draws the 5x7 bitmap and used to
// say nothing at all: the call succeeded, the pixels were typewriter, and an app that called the real
// API was reported as drawing real type. A comment is a promise; this is the check. The first
// fallback in a process writes one line to stderr, and font::bitmap_fallbacks() counts them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hostShim } from './_shim.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const skip = !zig || !shim ? 'needs RUU_ZIG and a host shim to link a canvas program' : false;

function buildAndRun(name, extra = []) {
  const dir = mkdtempSync(join(tmpdir(), 'fontfb-'));
  const out = join(dir, 'p');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/fontfallback', `${name}.ruu`),
    '--backend=llvm', `--link=${shim}`, '--cap=env', '--fs-root=.',
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`, `--out=${out}`, ...extra],
    { cwd: root, encoding: 'utf8', env: { ...process.env, RUU_ZIG: zig }, timeout: 240000 });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), { cwd: root, encoding: 'utf8', timeout: 60000 });
  return { stdout: r.stdout || '', stderr: r.stderr || '', status: r.status };
}

test('a draw with no face says so on stderr and counts the fallback', { skip }, () => {
  const r = buildAndRun('no_face');
  assert.equal(r.status, 0, `the program itself failed: ${r.stderr}`);
  assert.match(r.stderr, /font: draw fell back to the 5x7 bitmap/,
    `a draw with no face was silent, so nothing in the run says the type is not real:\n${r.stderr}`);
  assert.match(r.stderr, /the Font is not loaded/, 'the line does not say why it fell back');
  assert.match(r.stderr, /font::load|font::from_asset|font::from_bytes/, 'the line does not say how to load a face');
  assert.match(r.stdout, /fallbacks=2/, `two draws with no face should count two fallbacks:\n${r.stdout}`);
  // One line, not one per draw: a diagnostic that repeats itself gets filtered out of a log.
  assert.equal(r.stderr.split('\n').filter((l) => /fell back to the 5x7 bitmap/.test(l)).length, 1,
    `the diagnostic repeated itself:\n${r.stderr}`);
});

test('a draw with a face is silent and counts nothing', { skip }, () => {
  const r = buildAndRun('with_face');
  assert.equal(r.status, 0, `the program itself failed: ${r.stderr}`);
  assert.match(r.stdout, /loaded=true/, `the face did not load, so this is not the control it says it is:\n${r.stdout}`);
  assert.match(r.stdout, /fallbacks=0/, `a draw with a face counted a fallback:\n${r.stdout}`);
  assert.equal(/fell back to the 5x7 bitmap/.test(r.stderr), false,
    `a draw with a face printed the fallback diagnostic:\n${r.stderr}`);
});

test('measuring with no face says so, and counts as a measure rather than a draw', { skip }, () => {
  const r = buildAndRun('no_face_measure');
  assert.equal(r.status, 0, `the program itself failed: ${r.stderr}`);
  assert.match(r.stderr, /font: measure fell back to the 5x7 bitmap metrics/,
    `a layout computed with no face was silent, so nothing says the advances are a 5x7 table:\n${r.stderr}`);
  assert.match(r.stderr, /will not match text drawn with a face/, 'the line does not say what goes wrong');
  assert.match(r.stdout, /measures=5 draws=0 total=5/,
    `the measure family should count five fallbacks (measure, line_h, ascent, cap, wrap) and no draws:\n${r.stdout}`);
  assert.equal(r.stderr.split('\n').filter((l) => /fell back to the 5x7 bitmap metrics/.test(l)).length, 1,
    `the measure diagnostic repeated itself:\n${r.stderr}`);
});

test('measuring with a face is silent, counts nothing, and measures differently', { skip }, () => {
  const r = buildAndRun('with_face_measure');
  assert.equal(r.status, 0, `the program itself failed: ${r.stderr}`);
  assert.match(r.stdout, /loaded=true/, `the face did not load, so this is not the control it says it is:\n${r.stdout}`);
  assert.match(r.stdout, /measures=0 draws=0 total=0/, `a measurement with a face counted a fallback:\n${r.stdout}`);
  assert.equal(/fell back to the 5x7 bitmap/.test(r.stderr), false, `a measurement with a face printed the diagnostic:\n${r.stderr}`);
  // The two fixtures measure the same string and must not agree: that disagreement is the bug the
  // counter exists to surface, and a control that produced the same width would prove nothing.
  const noFace = buildAndRun('no_face_measure');
  const w = (out) => Number(/w=(\d+)/.exec(out)[1]);
  assert.notEqual(w(noFace.stdout), w(r.stdout),
    `the bitmap and the face measured the same width, so the layout difference this row is about did not happen:\n${noFace.stdout}\n${r.stdout}`);
});

test('a bitmap chosen on purpose is silent and counts nothing, and draws the same table', { skip }, () => {
  const r = buildAndRun('bitmap_on_purpose');
  assert.equal(r.status, 0, `the program itself failed: ${r.stderr}`);
  assert.match(r.stdout, /measures=0 draws=0 total=0/,
    `a program that chose the bitmap was counted as a fallback, so the gate would fail a program that did what it said:\n${r.stdout}`);
  assert.equal(/fell back to the 5x7 bitmap/.test(r.stderr), false,
    `a program that chose the bitmap was told about it, which is the machine repeating what the program wrote down:\n${r.stderr}`);
  // Same table as the accidental path: the statement is what differs, not the pixels.
  const accidental = buildAndRun('no_face_measure');
  const w = (out) => Number(/w=(\d+)/.exec(out)[1]);
  assert.equal(w(r.stdout), w(accidental.stdout),
    `the chosen bitmap and the accidental one measured differently, so they are not the same table:\n${r.stdout}\n${accidental.stdout}`);
});
