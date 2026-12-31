// A `for` loop that walks a SNAPSHOT of the iterated value releases it in the block after the body,
// which is where a `break` and an ordinary finish go. A `return` from inside the body leaves through
// emitExitFrees, and the snapshot was a raw register that stack never held, so it stayed live: the
// ordinary shape of a search function leaked 2.00 blocks a call. The row's own program does NOT
// snapshot (its body never names the binding, so the loop reads the live Vec), which is why this file
// makes the body name it - `xs.push(0)` - before measuring anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-snap-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const so = join(dir, 'mtrack.so');
const b = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(`could not build the counter: ${b.stderr}`);

const VEC = (body, tail) => `fn find(xs: &mut Vec<int64>, want: int64) -> int64 { ${body} }\n`
  + 'fn main() -> Result<()> {\n  let a = os::args();\n  let n = string::parse_int(a[0])? as int64;\n'
  + '  var v: Vec<int64> = Vec::new();\n  v.push(5);\n  var acc: int64 = 0;\n  var i: int64 = 0;\n'
  + '  while i < n { acc += find(&mut v, 5); i += 1; }\n'
  + `  print("done " + to_string(n) + " " + to_string(acc));\n  return core::ok(());\n}\n`;
const ARR = (body) => `fn finda(xs: [int64; 3], k: int64) -> int64 { ${body} }\n`
  + 'fn main() -> Result<()> {\n  let a = os::args();\n  let n = string::parse_int(a[0])? as int64;\n'
  + '  let b: [int64; 3] = [4, 5, 6];\n  var acc: int64 = 0;\n  var i: int64 = 0;\n'
  + '  while i < n { acc += finda(b, 5); i += 1; }\n'
  + `  print("done " + to_string(n) + " " + to_string(acc));\n  return core::ok(());\n}\n`;

const PROGRAMS = {
  'vec: return from inside the loop': { src: VEC('for x in xs { if x == want { xs.push(0); return 1; } } return 0;'), rate: 0 },
  'vec: break from inside the loop': { src: VEC('var r: int64 = 0; for x in xs { if x == want { xs.push(0); r = 1; break; } } return r;'), rate: 0 },
  'vec: the loop runs to the end': { src: VEC('var r: int64 = 0; for x in xs { if x == want { xs.push(0); r = 1; } } return r;'), rate: 0 },
};

function liveAt(name, src, n) {
  const out = join(dir, `${name.replace(/[^a-z0-9]+/gi, '_')}_${n}`);
  const build = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', '--backend=llvm', '--cap=args', `--out=${out}`, join(dir, `${name.replace(/[^a-z0-9]+/gi, '_')}.ruu`)], { encoding: 'utf8' });
  if (build.status !== 0) {
    const src_file = join(dir, `${name.replace(/[^a-z0-9]+/gi, '_')}.ruu`);
    spawnSync('true');
    assert.fail(`build failed for ${name}: ${(build.stdout + build.stderr).trim().split('\n').slice(-2).join(' | ')} (${src_file})`);
  }
  const r = spawnSync(join(out, 'program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr || '');
  assert.ok(m, `${name} at n=${n}: no counter line (exit ${r.status})`);
  assert.equal(r.status, 0, `${name} at n=${n} failed`);
  assert.equal(r.stdout.trim(), `done ${n} ${n}`, `${name} at n=${n}: wrong answer`);
  return Number(m[1]);
}

for (const [name, { src, rate }] of Object.entries(PROGRAMS)) {
  test(`${name}: ${rate.toFixed(2)} blocks a call`, { skip: !ZIG && 'Zig unavailable' }, () => {
    const f = join(dir, `${name.replace(/[^a-z0-9]+/gi, '_')}.ruu`);
    spawnSync(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(f)}, ${JSON.stringify(src)})`]);
    const per = (liveAt(name, src, 400) - liveAt(name, src, 200)) / 200;
    assert.equal(per, rate, `${name}: ${per} block(s) a call stayed live`);
  });
}
