import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Chained ?. : `a?.b.c` is `a?.b?.c`. The receiver is evaluated once, `none` skips the rest of the chain
// and js agrees with the interpreter.
const dir = mkdtempSync(join(tmpdir(), 'ruu-chain-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;
function both(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = run([RUU, 'run', p]);
  const out = join(dir, `o${n}`);
  const b = run([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = run([join(out, 'program.mjs')]);
  assert.equal(js.stdout, interp.stdout, 'stdout');
  assert.equal(js.status, interp.status, 'exit code');
  const at = (t) => (String(t).match(/([^/\\]+:\d+:\d+: runtime error.*)/) ?? [])[1] ?? null;
  assert.equal(at(js.stderr), at(interp.stderr), 'trap position');
  return interp;
}


const PRE = `struct In { v: int64 }
struct Mid { i: In, o: ?In }
struct Top { m: ?Mid }
impl In { fn get(&self) -> int64 { return self.v; } fn add(&self, k: int64) -> int64 { return self.v + k; } }
fn side() -> int64 { print("side"); return 1; }
fn top(n: int64) -> ?Top {
  print("top");
  if n == 0 { return none; }
  if n == 1 { return Top { m: none }; }
  if n == 2 { return Top { m: Mid { i: In { v: 5 }, o: none } }; }
  return Top { m: Mid { i: In { v: 5 }, o: In { v: 9 } } };
}
`;
test('an ordinary .field after ?. belongs to the chain, and none skips it', () => {
  const r = both(PRE + 'fn main() { print(to_string(top(0)?.m?.i.v ?? -1)); print(to_string(top(1)?.m?.i.v ?? -1)); print(to_string(top(3)?.m?.i.v ?? -1)); }');
  assert.equal(r.stdout, 'top\n-1\ntop\n-1\ntop\n5\n');
});
test('the receiver is evaluated once and a none receiver skips method arguments', () => {
  const r = both(PRE + 'fn main() { print(to_string(top(0)?.m?.i.add(side()) ?? 100)); print(to_string(top(3)?.m?.i.add(side()) ?? 100)); }');
  assert.equal(r.stdout, 'top\n100\ntop\nside\n6\n');
});
test('a field that is itself optional gives ?T, not ??T, through ?.', () => {
  const r = both(PRE + 'fn main() { print(to_string(top(2)?.m?.o?.v ?? -2)); print(to_string(top(3)?.m?.o?.v ?? -2)); }');
  assert.equal(r.stdout, 'top\n-2\ntop\n9\n');
});
test('?? stays lazy: the fallback runs only on none, and the left side keeps its payload type', () => {
  const r = both(PRE + 'fn main() { let a: ?int64 = 3; let b: ?int64 = none; print(to_string(a ?? side())); print(to_string(b ?? side())); print(to_string(b ?? b ?? 7)); }');
  assert.equal(r.stdout, '3\nside\n1\n7\n');
});
test('a parenthesised ?. ends the chain, and a natively optional field needs its own ?.', () => {
  for (const body of ['(top(3)?.m).i', 'top(3)?.m.i']) {
    const p = join(dir, `e${n++}.ruu`);
    writeFileSync(p, PRE + `fn main() { print(to_string(${body}.v ?? -1)); }`);
    const r = run([RUU, 'check', p]);
    assert.notEqual(r.status, 0, body);
    assert.match(r.stdout + r.stderr, /E0208|has no field/);
  }
});
