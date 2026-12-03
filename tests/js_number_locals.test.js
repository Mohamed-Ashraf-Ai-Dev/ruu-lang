// Int32-and-smaller locals in the js backend run as plain Numbers inside a function. Results, traps
// (message and line:col) must match the interpreter, and llvm and wasm when zig is available.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-numlocals-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const file = new URL('./fixtures/js_number_locals.ruu', import.meta.url).pathname;
const node = (args, input) => spawnSync(process.execPath, args, { encoding: 'utf8', input });
const clean = (s) => s.split('\n').filter((l) => !/ExperimentalWarning|trace-warnings/.test(l)).join('\n').replace(/^.*?(js_number_locals\.ruu)/gm, '$1');
const zig = spawnSync('zig', ['version'], { encoding: 'utf8' }).status === 0;
const KS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

function runner(backend) {
  const out = join(dir, backend);
  const b = node([cli, 'build', file, `--backend=${backend}`, `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  const exe = backend === 'llvm' ? join(out, 'program') : null;
  return { out, run: (k) => (exe ? spawnSync(exe, { encoding: 'utf8', input: `${k}\n` }) : node([join(out, 'program.mjs')], `${k}\n`)) };
}

const expected = KS.map((k) => node([cli, 'run', file], `${k}\n`));

test('interpreter results are the reference', () => {
  assert.equal(expected[0].stdout, '-62759 -16897\n-3 -3 -2 2 -5\n65535 4294967295 0 1 3999649657\n-123 3999649657\n-80 23000 50 63000\n-2147483646 2147483645 -1073741823 645 -646\n0 112 -1\n');
  assert.match(expected[3].stderr, /2147483648 does not fit in int32/);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend} matches the interpreter on overflow, division, shift and bitwise cases`, { skip: backend !== 'js' && !zig }, () => {
    const r = runner(backend);
    KS.forEach((k, i) => {
      const got = r.run(k);
      assert.equal(clean(got.stdout), clean(expected[i].stdout), `stdout k=${k}`);
      assert.equal(got.status === 0, expected[i].status === 0, `status k=${k}`);
      const trap = (s) => clean(s).split('\n').find((l) => /runtime error/.test(l));
      assert.equal(trap(got.stderr), trap(expected[i].stderr), `trap k=${k}`);
    });
  });
}

test('js backend keeps small int locals as Numbers in loops', () => {
  const r = runner('js');
  const text = readFileSync(join(r.out, 'program.mjs'), 'utf8');
  assert.ok(/R\.ckN|R\.mulN|R\.remN/.test(text), 'Number helpers are used');
});

test('locals that are borrowed, captured, matched or destructured still agree with the interpreter', () => {
  const f = new URL('./fixtures/js_number_ineligible.ruu', import.meta.url).pathname;
  const want = node([cli, 'run', f]);
  assert.equal(want.stdout, '12 42 58 211 18\n');
  const out = join(dir, 'inel');
  assert.equal(node([cli, 'build', f, '--backend=js', `--out=${out}`]).status, 0);
  assert.equal(node([join(out, 'program.mjs')]).stdout, want.stdout);
});

test('for-in-range loop variables as Numbers agree on every backend', () => {
  const f = new URL('./fixtures/js_number_for.ruu', import.meta.url).pathname;
  const ks = [0, 1, 2, 3];
  const want = ks.map((k) => node([cli, 'run', f], `${k}\n`));
  assert.equal(want[0].stdout, '18 5\n85 18 0 52 34\n');
  const trap = (s) => clean(s).split('\n').find((l) => /runtime error/.test(l));
  assert.match(want[2].stderr, /2147488281 does not fit in int32/);
  for (const backend of ['js', 'llvm', 'wasm']) {
    if (backend !== 'js' && !zig) continue;
    const out = join(dir, `for_${backend}`);
    assert.equal(node([cli, 'build', f, `--backend=${backend}`, `--out=${out}`]).status, 0);
    ks.forEach((k, i) => {
      const got = backend === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8', input: `${k}\n` }) : node([join(out, 'program.mjs')], `${k}\n`);
      assert.equal(clean(got.stdout), clean(want[i].stdout), `${backend} stdout k=${k}`);
      assert.equal(trap(got.stderr), trap(want[i].stderr), `${backend} trap k=${k}`);
    });
    if (backend === 'js') assert.ok(/for \(let \$v\w+ = \$lo\d+; [^)]*\+ 1\)/.test(readFileSync(join(out, 'program.mjs'), 'utf8')), 'a loop counter is a Number');
  }
});
