// A const is a read of its value, so a const built from a const, and an `if` on a const, are folded
// once - in the front end, by the folder that already folds a `let` bound to a literal - and every
// backend inherits the result.
//
// That placement is the point of this file. The fold used to live in the llvm emitter, which made it
// a second description of what an integer addition means; two descriptions disagree eventually, and
// one did: the emitter wrapped an overflow the interpreter traps on. The test that catches that is
// here, and it is here for all three runnable backends at once, because a per-backend fold can only
// be checked per backend.
//
// The refusals are the other half. A fold must never produce a value the reference would have
// trapped on, so division by zero and an integer result that does not fit are declined by the folder,
// reach the emitter as non-constants, and keep the same sentence on llvm and on wasm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/const-fold');
const dir = mkdtempSync(join(tmpdir(), 'ruu-const-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const cli = (...args) => spawnSync('node', [join(root, 'bin/ruu.js'), ...args], { encoding: 'utf8', env: process.env });
const out = (r) => `${r.stdout}${r.stderr}`;
const MESSAGE = (name) => `const '${name}': this initializer is not a compile-time constant the ${'{backend}'} backend can emit. A constant expression - literals, an earlier const, parentheses, integer + - * and unary minus, bool ! && || and comparisons - is folded by the front end before any backend sees it; what is left here is a call, a struct literal, or an expression that would trap at run time (division by zero, or an integer result that does not fit its type), and those are not folded because the trap has to stay where the program would have hit it`;

// Build one fixture for one backend and return the lines it prints when run.
function verdict(backend, file) {
  const d = join(dir, `${file.replace(/\.ruu$/, '')}-${backend}`);
  const b = cli('build', join(fixtures, file), `--backend=${backend}`, `--out=${d}`);
  assert.equal(b.status, 0, `${backend} refused ${file}:\n${out(b)}`);
  const run = backend === 'llvm'
    ? spawnSync(join(d, 'program'), [], { encoding: 'utf8' })
    : spawnSync('node', [join(d, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${backend} built ${file} but running it failed:\n${out(run)}`);
  return run.stdout.trim().split('\n');
}

function refusedOn(backend, file, name) {
  const b = cli('build', join(fixtures, file), `--backend=${backend}`, `--out=${join(dir, `${file.replace(/\.ruu$/, '')}-${backend}-x`)}`);
  const text = out(b);
  assert.notEqual(b.status, 0, `${backend} accepted ${file}; it must be refused\n${text}`);
  assert.ok(text.includes(MESSAGE(name).replace('{backend}', backend)), `${backend} on ${file} must carry the pinned sentence\n--- wanted ---\n${MESSAGE(name).replace('{backend}', backend)}\n--- got ---\n${text}`);
}

test('a const built from earlier consts is the same value on the interpreter, llvm and wasm', () => {
  const want = ['A=5', 'B=6', 'C=9', 'NEG=-5', 'LESS=true', 'BOTH=true'];
  const interp = cli('run', join(fixtures, 'from_const.ruu'));
  assert.equal(interp.status, 0, out(interp));
  const ref = interp.stdout.trim().split('\n');
  assert.deepEqual(ref, want, `the interpreter is the reference and it disagrees with the fixture\n${interp.stdout}`);
  // Three verdicts, one program. If any backend still had a const evaluator of its own, this is where
  // it would have to agree with the other two or be caught.
  assert.deepEqual(verdict('llvm', 'from_const.ruu'), ref, 'llvm disagrees with the interpreter');
  assert.deepEqual(verdict('wasm', 'from_const.ruu'), ref, 'wasm disagrees with the interpreter');
});

test('an if on a const drops the arm it cannot take, on llvm and on wasm', () => {
  const d = join(dir, 'da');
  const b = cli('build', join(fixtures, 'dead_arm.ruu'), '--backend=llvm', `--out=${join(d, 'llvm')}`);
  assert.equal(b.status, 0, out(b));
  const run = spawnSync(join(d, 'llvm/program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, out(run));
  assert.deepEqual(run.stdout.trim().split('\n'), ['live-arm-ran', 'runtime-else-ran', 'n=0'], run.stdout);

  const llir = readFileSync(join(d, 'llvm/program.ll'), 'utf8');
  assert.equal(llir.includes('dead-arm-ran'), false, 'the arm gated by `const DEBUG: bool = false` is still in llvm IR');
  // Controls that can fail: a const-true arm and a runtime condition must both still emit.
  assert.ok(llir.includes('live-arm-ran'), 'the arm gated by a const true was dropped too');
  assert.ok(llir.includes('runtime-arm-ran') && llir.includes('runtime-else-ran'), 'an if on a runtime condition lost an arm');

  // The same fold has to hold on the other backend, which is what a shared fold buys and a
  // per-backend one could not.
  const w = cli('build', join(fixtures, 'dead_arm.ruu'), '--backend=wasm', `--out=${join(d, 'wasm')}`);
  assert.equal(w.status, 0, out(w));
  const wir = readFileSync(join(d, 'wasm/program.ll'), 'utf8');
  assert.equal(wir.includes('dead-arm-ran'), false, 'the arm gated by `const DEBUG: bool = false` is still in wasm IR');
  assert.ok(wir.includes('live-arm-ran') && wir.includes('runtime-arm-ran') && wir.includes('runtime-else-ran'), 'wasm lost a live arm');
});

test('a const that would overflow int64 is refused by llvm and wasm, because the interpreter traps there', () => {
  refusedOn('llvm', 'overflow.ruu', 'WRAP');
  refusedOn('wasm', 'overflow.ruu', 'WRAP');
  const interp = cli('run', join(fixtures, 'overflow.ruu'));
  assert.notEqual(interp.status, 0, `the interpreter did not trap on overflow, so this fixture no longer proves what it claims\n${out(interp)}`);
  assert.match(out(interp), /overflow/, `the interpreter's own failure should be the overflow trap\n${out(interp)}`);
});

test('a const that divides by zero is refused by llvm and wasm, and the interpreter traps', () => {
  refusedOn('llvm', 'div_zero.ruu', 'B');
  refusedOn('wasm', 'div_zero.ruu', 'B');
  const interp = cli('run', join(fixtures, 'div_zero.ruu'));
  assert.notEqual(interp.status, 0, `the interpreter did not trap on a zero divisor\n${out(interp)}`);
});

test('a float const is folded, because the interpreter computes it and there is no second arithmetic to disagree with', () => {
  // This used to be refused by the llvm emitter. Under the shared folder it is not, and that is a
  // widening in the same direction as the rest: the value is the interpreter's own.
  const ref = cli('run', join(fixtures, 'float_const.ruu'));
  assert.equal(ref.status, 0, out(ref));
  assert.deepEqual(ref.stdout.trim().split('\n'), ['1.25'], ref.stdout);
  assert.deepEqual(verdict('llvm', 'float_const.ruu'), ['1.25'], 'llvm disagrees with the interpreter');
  assert.deepEqual(verdict('wasm', 'float_const.ruu'), ['1.25'], 'wasm disagrees with the interpreter');
});
