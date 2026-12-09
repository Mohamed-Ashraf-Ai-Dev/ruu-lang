// A by-value aggregate argument reaches the callee as its own copy, so a callee that mutates its
// parameter leaves the caller's value alone.
//
// This is the behavioural half of the caller-side free rule. `let s = v[i]` deep-copies the
// element, and the binding's block is freed at the end of its scope on the strength of that copy:
// the argument the callee gets is a separate block (cloned at the call site, or moved when the
// binding's last use is the call). If any of that were wrong - the callee sharing the caller's
// block - the caller would be freeing memory the callee still writes, and the values here would
// come back mutated.
//
// Each shape is checked with a callee that writes through its parameter (a scalar field and an
// array element). The caller's values must be unchanged afterwards, and the run must not abort
// under MALLOC_CHECK_=3 and MALLOC_PERTURB_=165.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-byvalarg-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const HARD = { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' };

const HEAD = `struct S { a: int64, pts: [float64; 8] }
fn bump(mut s: S) -> int64 { s.a = 999; s.pts[0] = 42.0; return s.a + (s.pts[0] as int64); }
fn main() {
  let args = os::args();
  var n: int64 = 40000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var v: Vec<S> = Vec::new();
  var k: int64 = 0;
  while k < 8 {
    let pts: [float64; 8] = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0];
    v.push(S { a: k, pts: pts });
    k += 1;
  }
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
`;

// A binding read out of a collection, passed by value.
const INDEX = HEAD + `    let s = v[(i % 8) as uint64];
    acc = acc + bump(s);
    acc = acc + s.a;
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

// An aggregate alias binding, passed by value: `let t = s` then the call.
const ALIAS = HEAD + `    let s = v[(i % 8) as uint64];
    let t = s;
    acc = acc + bump(t);
    acc = acc + s.a;
    acc = acc + t.a;
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

const build = (name, src) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return join(out, 'program');
};

test('llvm: a by-value aggregate argument is a copy the callee cannot write through', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }

  const n = 40000;
  const sumMod = (n / 8) * 28; // sum of i % 8 over 0..n-1 with n a multiple of 8

  // bump returns 999 + 42 whatever it was given; the caller's s.a is still i % 8 afterwards.
  const binA = build('index', INDEX);
  const runA = spawnSync(binA, [String(n)], { encoding: 'utf8', env: HARD });
  assert.equal(runA.status, 0, `the run must not abort: ${runA.stderr}`);
  assert.equal(runA.stdout.trim(), `acc ${1041 * n + sumMod}`);

  // The alias binding: both bindings must still read the element's own values.
  const binB = build('alias', ALIAS);
  const runB = spawnSync(binB, [String(n)], { encoding: 'utf8', env: HARD });
  assert.equal(runB.status, 0, `the run must not abort: ${runB.stderr}`);
  assert.equal(runB.stdout.trim(), `acc ${1041 * n + 2 * sumMod}`);
});
