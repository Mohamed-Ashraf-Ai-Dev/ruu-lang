// A `let` in the branch of an if used as a value was never marked for release. The statement form
// lowers through branch(), which calls markFreeLets on the branch's statements; the value form went
// through branchValue(), which emitted the statements straight away, so every local bound in an
// expression-position branch was allocated and never freed - once per evaluation. A branch that
// yields a scalar cannot carry the local out with it, so the free belongs at the end of the branch.
//
// Two fixtures in one file: the plain Vec built inside an expression-position branch, and beside it
// the same branch with a closure capturing that Vec, so the fix is measured on the shape that made
// the leak visible and on the shape that carries a capture cell out of the same scope.
//
// The check is retention, not allocation: the program is run at 0 and at 200,000 evaluations, and
// peak RSS is read from /proc while it runs. One leaked 100-element Vec is 1,048 bytes, so the
// unfixed build grows about 209 MB over 200,000 evaluations; the fixed build allocates nothing per
// evaluation, and the bound below sits a tenth of the way into the leak.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-ifexprfree-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// A 100-element Vec per evaluation: 800 bytes of elements plus the header.
const LOOP = `fn main() {
  let args = os::args();
  var n: int64 = 200000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var acc: int64 = 0;
  var k: int64 = 0;
  while k < n { acc = acc + PICK(true); k = k + 1; }
  print("acc={acc}");
}`;

const PLAIN = `fn pick(c: bool) -> int64 {
  if c {
    var v: Vec<int64> = Vec::new();
    var i: int64 = 0;
    while i < 100 { v.push(i); i = i + 1; }
    v.len() as int64
  } else {
    0
  }
}
` + LOOP.replace('PICK', 'pick');

const CAPTURED = `fn pickc(c: bool) -> int64 {
  if c {
    var v: Vec<int64> = Vec::new();
    var i: int64 = 0;
    while i < 100 { v.push(i); i = i + 1; }
    let f = || -> int64 { return v.len() as int64; };
    f()
  } else {
    0
  }
}
` + LOOP.replace('PICK', 'pickc');

const peakRssKb = (bin, arg) => new Promise((resolve, reject) => {
  const p = spawn(bin, [arg], { stdio: 'ignore' });
  let peak = 0;
  const tick = setInterval(() => {
    try {
      const m = /VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${p.pid}/status`, 'utf8'));
      if (m) peak = Math.max(peak, Number(m[1]));
    } catch { /* the process is gone, or /proc is not this kind of system */ }
  }, 2);
  p.on('error', (e) => { clearInterval(tick); reject(e); });
  p.on('exit', (code) => { clearInterval(tick); resolve({ code, peak }); });
});

for (const [name, file0, src] of [['a Vec local in the branch', 'plain.ruu', PLAIN], ['a closure capturing the branch local', 'captured.ruu', CAPTURED]]) {
  test(`llvm: ${name} is released at the end of an if-expression branch`, async (t) => {
    const a = getBackend('llvm').available();
    if (!a.ok) { t.skip(a.reason); return; }
    const file = join(dir, file0);
    writeFileSync(file, src);
    const out = join(dir, file0.replace(/\.ruu$/, ''));
    const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const bin = join(out, 'program');

    // Each evaluation adds the branch's 100 elements, so the sum is 100 * n: the value must be
    // right at both sizes, so a free that lands early shows up as a wrong sum
    // rather than as a fast run.
    for (const [n, want] of [['0', 'acc=0'], ['200000', 'acc=20000000']]) {
      const run = spawnSync(bin, [n], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), want);
    }

    const base = await peakRssKb(bin, '0');
    const many = await peakRssKb(bin, '200000');
    assert.equal(many.code, 0, 'the 200,000-evaluation run finished');
    assert.ok(many.peak - base.peak < 20000, `200,000 evaluations retained ${many.peak - base.peak} kB over the 0-evaluation run`);
  });
}
