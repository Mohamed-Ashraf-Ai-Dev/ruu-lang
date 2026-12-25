import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compileFileToIr } from '../compiler/ir/run.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

// examples/gfx: a software rasterizer in plain Ruu (gfx.ruu), its pixel-exact self test and a
// demo screen. The same source runs on the interpreter and the js backend and must give the
// same bytes; the llvm/wasm IR generator must accept it (without extern, closures or any std
// call outside the supported set). Compiling that IR needs zig, which these tests do not use.
const dir = mkdtempSync(join(tmpdir(), 'ruu-gfx-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const buildJs = (file, name) => {
  const out = join(dir, name);
  const r = run([RUU, 'build', '--cap=args', file, '--backend=js', `--out=${out}`]);
  assert.equal(r.status, 0, r.stderr);
  return join(out, 'program.mjs');
};

// The demo's final buffer, as the interpreter draws it (a change here is a change in a pixel).
// Measured on this tree at b09a236d with the coverage series applied: the demo's frame moved when the
// surface began compositing coverage in the encoded values a browser composites.
const DEMO_CHECKSUM = '2779857974';

test('gfx self test: every check passes on the interpreter and on js, with identical output', () => {
  const file = 'examples/gfx/gfx_selftest.ruu';
  const a = run([RUU, 'run', '--cap=args', file]);
  assert.equal(a.status, 0, a.stdout + a.stderr);
  assert.ok(!/^FAIL/m.test(a.stdout));
  assert.match(a.stdout, /^0 failed$/m);
  assert.ok(a.stdout.split('\n').filter((l) => l.startsWith('ok ')).length >= 35, 'at least 35 checks ran');
  const b = run([buildJs(file, 'st')]);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(b.stdout, a.stdout);
});

test('gfx demo: same checksum and same PPM on the interpreter and on js', () => {
  const file = 'examples/gfx/gfx_demo.ruu';
  const a = run([RUU, 'run', '--cap=args', file]);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.stdout.trim(), `count 3, checksum ${DEMO_CHECKSUM}`);
  const js = buildJs(file, 'demo');
  assert.equal(run([js]).stdout, a.stdout);
  const pa = run([RUU, 'run', '--cap=args', file, '--', 'ppm']).stdout;
  const pb = run([js, 'ppm']).stdout;
  assert.equal(pa, pb);
  const lines = pa.split('\n');
  assert.deepEqual(lines.slice(0, 3), ['P3', '240 280', '255']);
  assert.equal(lines.length, 3 + 280 + 1, 'header, 280 rows and the trailing newline');
});

test('the llvm/wasm generator accepts the whole library, selftest and demo', () => {
  for (const f of ['examples/gfx/gfx_selftest.ruu', 'examples/gfx/gfx_demo.ruu']) {
    const { optimized } = compileFileToIr(f);
    assert.doesNotThrow(() => new llvmInternals.Generator(optimized.env, {}).program(optimized.program), f);
  }
});
