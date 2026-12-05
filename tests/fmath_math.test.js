// fmath: the transcendental and helper functions in compiler/stdruu/fmath.ruu.
//
// Three things are checked, all on the interpreter, the js backend, the llvm backend and the
// wasm backend (llvm and wasm are skipped when zig is not installed):
//
//   1. tests/stdruu/fmath_math.ruu prints ALL PASS: exact values, edge cases (NaN, the
//      infinities, the signed zeros), and the two bugs this batch fixed.
//   2. tests/stdruu/fmath_grid.ruu prints the same bytes on every backend: 12600 values, so
//      the answers are bit-identical across the interpreter, js and native code.
//   3. Every grid value is compared against the host libm (Math.*) in ulps, with a per-function
//      ceiling. The worst case per function is printed so a regression is visible.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fmath-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });
const nativeOk = getBackend('llvm').available().ok;

function build(name, backend) {
  const out = join(dir, `${name}-${backend}`);
  const b = ruu('build', `tests/stdruu/${name}.ruu`, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  return out;
}
const runners = {
  interp: (name) => ruu('run', `tests/stdruu/${name}.ruu`),
  js: (name) => spawnSync(process.execPath, [join(build(name, 'js'), 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 }),
  llvm: (name) => spawnSync(join(build(name, 'llvm'), 'program'), { encoding: 'utf8', maxBuffer: 1 << 28 }),
  wasm: (name) => spawnSync(process.execPath, ['--no-warnings', join(build(name, 'wasm'), 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 }),
};
const BACKENDS = ['interp', 'js', 'llvm', 'wasm'];
const skipFor = (b) => ((b === 'llvm' || b === 'wasm') && !nativeOk ? 'no zig' : false);

for (const b of BACKENDS) {
  test(`fmath_math on ${b}`, { skip: skipFor(b) }, () => {
    const r = runners[b]('fmath_math');
    assert.equal(r.stderr.replace(/\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g, ''), '');
    assert.equal(r.status, 0, r.stdout);
    assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
  });
}

// ---- grid: identical bytes on every backend ----
const gridOut = new Map();
for (const b of BACKENDS) {
  test(`fmath_grid on ${b} matches the interpreter byte for byte`, { skip: skipFor(b) }, () => {
    const r = runners[b]('fmath_grid');
    assert.equal(r.stderr.replace(/\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g, ''), '');
    assert.equal(r.status, 0, r.stdout);
    const out = r.stdout.trim().split('\n');
    assert.ok(out.length > 12000, `only ${out.length} lines`);
    if (!gridOut.has('interp')) { gridOut.set('interp', out); return; }
    const base = gridOut.get('interp');
    assert.equal(out.length, base.length, 'line count differs');
    for (let i = 0; i < base.length; i++) {
      if (base[i] !== out[i]) assert.fail(`line ${i + 1}: interp "${base[i]}" vs ${b} "${out[i]}"`);
    }
  });
}

// ---- grid: accuracy against the host libm ----
const LIMITS = {
  // ulps allowed, plus a floor in absolute terms for results near zero
  atan: { ulps: 2, floor: 0 },
  atan2: { ulps: 2, floor: 0 },
  log: { ulps: 2, floor: 0 },
  sin: { ulps: 16, floor: 4e-16 },
  cos: { ulps: 16, floor: 4e-16 },
  asin: { ulps: 16, floor: 4e-16 },
  acos: { ulps: 16, floor: 4e-16 },
  exp: { ulps: 16, floor: 4e-16 },
  expm1: { ulps: 16, floor: 4e-16 },
  log2: { ulps: 16, floor: 4e-16 },
  log10: { ulps: 16, floor: 4e-16 },
  log1p: { ulps: 16, floor: 4e-16 },
  pow: { ulps: 32, floor: 4e-16 },
  cbrt: { ulps: 16, floor: 4e-16 },
  sinh: { ulps: 16, floor: 4e-16 },
  cosh: { ulps: 16, floor: 4e-16 },
  tanh: { ulps: 16, floor: 4e-16 },
  asinh: { ulps: 16, floor: 4e-16 },
  acosh: { ulps: 16, floor: 4e-16 },
  atanh: { ulps: 16, floor: 4e-16 },
  // tan is sin/cos, so near the poles the relative error grows with 1/cos
  tan: { rel: 2e-13, floor: 4e-16 },
};
const REF = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan, asin: Math.asin, acos: Math.acos,
  exp: Math.exp, expm1: Math.expm1, log: Math.log, log2: Math.log2, log10: Math.log10,
  log1p: Math.log1p, cbrt: Math.cbrt, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
  atan2: (y, x) => Math.atan2(y, x), pow: (b, e) => Math.pow(b, e),
};
const buf = new ArrayBuffer(8);
const asF64 = new Float64Array(buf);
const asI64 = new BigInt64Array(buf);
function ulpGap(a, b) {
  if (a === b) return 0n;
  asF64[0] = a; const ia = asI64[0];
  asF64[0] = b; const ib = asI64[0];
  const d = ia - ib;
  return d < 0n ? -d : d;
}

test('fmath_grid values stay inside the libm ulp ceilings', () => {
  const out = gridOut.get('interp');
  assert.ok(out, 'the interpreter grid run must come first');
  const worst = new Map();
  for (const name of Object.keys(LIMITS)) worst.set(name, { u: 0n, args: '(every sample exact)' });
  for (const line of out) {
    const f = line.split(' ');
    const name = f[0];
    const twoArg = name === 'atan2' || name === 'pow';
    const got = Number(twoArg ? f[3] : f[2]);
    const want = twoArg ? REF[name](Number(f[1]), Number(f[2])) : REF[name](Number(f[1]));
    const lim = LIMITS[name];
    assert.ok(lim, `no ceiling for ${name}`);
    if (got === want) { continue; }
    if (Number.isNaN(got) && Number.isNaN(want)) { continue; }
    const err = Math.abs(got - want);
    let ok;
    if (lim.rel !== undefined) {
      ok = err <= lim.rel * Math.abs(want) + lim.floor;
    } else {
      asF64[0] = want;
      const one = Math.abs(Number(asF64[0]) * Number.EPSILON);
      ok = err <= lim.ulps * one + lim.floor;
    }
    if (!ok) assert.fail(`${name}(${f.slice(1, -1).join(', ')}) = ${got}, libm says ${want}, error ${err}`);
    const u = ulpGap(got, want);
    const cur = worst.get(name);
    if (!cur || u > cur.u) worst.set(name, { u, args: f.slice(1, -1).join(', '), got, want });
  }
  const rows = [...worst].sort();
  for (const [name, w] of rows) console.log(`${name.padEnd(6)} worst ${String(w.u).padStart(3)} ulp at (${w.args})`);
  assert.equal(rows.length, Object.keys(LIMITS).length, 'every function must appear in the grid');
});
