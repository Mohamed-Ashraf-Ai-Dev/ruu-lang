// The same shaped output reaches two backends: one program, a sink that draws nothing and records
// every call it is given (colour and coverage included), built for llvm and for wasm, and the two
// records must agree digit for digit. A picture that looks right is not this proof.
//
// The scene is Arabic with a Latin run in the middle, drawn through a face, so the record is the
// shaper's real coverage and not the 5x7 bitmap's opaque blocks. Two conditions keep it honest:
// the face must have loaded (the fixture prints the counts, and a fallback would change the numbers
// anyway), and a second fixture one pixel to the right must produce a DIFFERENT record - a recording
// that cannot tell two drawings apart would agree about anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = process.env.RUU_ZIG ? have(process.env.RUU_ZIG, ['version']) : have('zig', ['version']);
const node = process.execPath;

const MODULE_ROOTS = ['--module-root=compiler/stdruu', '--module-root=engine/gpu', '--fs-root=.'];

// Build one fixture for one backend and run it, returning what it printed.
const run = (fixture, backend) => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-rec-'));
  const b = spawnSync(node, [cli, 'build', join(root, fixture), `--backend=${backend}`, `--out=${out}`, ...MODULE_ROOTS], { cwd: root, encoding: 'utf8' });
  assert.equal(b.status, 0, `${fixture} ${backend}: build failed\n${b.stderr}${b.stdout}`);
  const r = backend === 'llvm'
    ? spawnSync(join(out, 'program'), [], { cwd: root, encoding: 'utf8' })
    : spawnSync(node, [join(out, 'program.mjs')], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, `${fixture} ${backend}: run failed\n${r.stderr}${r.stdout}`);
  const rec = /ops=(\d+) sum=(-?\d+)/.exec(r.stdout);
  assert.ok(rec, `${fixture} ${backend}: no record in output: ${r.stdout.slice(0, 300)}`);
  const loaded = /loaded=(true|false)/.exec(r.stdout);
  const fb = /fallbacks=(\d+) bitmap_draws=(\d+)/.exec(r.stdout);
  assert.ok(loaded && fb, `${fixture} ${backend}: the counts are missing: ${r.stdout.slice(0, 300)}`);
  return { ops: Number(rec[1]), sum: Number(rec[2]), loaded: loaded[1] === 'true', fallbacks: Number(fb[1]), bitmapDraws: Number(fb[2]) };
};

test('pixelsink: the record of one drawing is the same on llvm and on wasm', { skip: !zig, timeout: 180000 }, () => {
  const l = run('tests/pixelsink/record.ruu', 'llvm');
  const w = run('tests/pixelsink/record.ruu', 'wasm');
  // The face has to be the face: a bitmap fallback would still record, and would still agree,
  // while proving nothing about the shaper.
  assert.equal(l.loaded, true, 'the face did not load on llvm');
  assert.equal(w.loaded, true, 'the face did not load on wasm');
  assert.deepEqual([l.fallbacks, l.bitmapDraws], [0, 0], 'the llvm run fell back to the 5x7 bitmap');
  assert.deepEqual([w.fallbacks, w.bitmapDraws], [0, 0], 'the wasm run fell back to the 5x7 bitmap');
  // A run that recorded nothing would agree with another run that recorded nothing.
  assert.ok(l.ops > 100, `the record is too small to mean anything: ${l.ops} calls`);
  assert.equal(w.ops, l.ops, `ops differ: llvm ${l.ops}, wasm ${w.ops}`);
  assert.equal(w.sum, l.sum, `sum differs: llvm ${l.sum}, wasm ${w.sum}`);
});

test('pixelsink: the record can tell two drawings apart', { skip: !zig, timeout: 180000 }, () => {
  const a = run('tests/pixelsink/record.ruu', 'llvm');
  const b = run('tests/pixelsink/record_shifted.ruu', 'llvm');
  assert.notEqual(b.sum, a.sum, 'one pixel to the right recorded the same sum, so the record cannot tell two drawings apart');
});
