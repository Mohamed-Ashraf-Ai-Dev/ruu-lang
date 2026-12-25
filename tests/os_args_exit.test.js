import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compileFileToIr } from '../compiler/ir/run.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

// os::args, os::env, os::exit and a main that returns an exit code or a Result: the
// interpreter (`ruu run prog.ruu -- args`) and the js artifact (`node program.mjs args`) must
// agree on stdout, stderr and the exit code.
const dir = mkdtempSync(join(tmpdir(), 'ruu-os-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args, env = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...env } });
let n = 0;
function both(src, args = [], env = {}) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = run([RUU, 'run', '--cap=args,env', p, '--', ...args], env);
  const out = join(dir, `o${n}`);
  const b = run([RUU, 'build', '--cap=args,env', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = run([join(out, 'program.mjs'), ...args], env);
  assert.equal(js.stdout, interp.stdout, 'stdout');
  // stderr parity is asserted on the MESSAGE, not on the site: `ruu run` prefixes an unhandled
  // Err with the site it was raised at (file:line:col, the way a trap prints) and a built program
  // does not yet, because the runtime's StdError carries no site. Stripping the prefix keeps this
  // helper comparing what both paths must agree on - the code and the message - instead of
  // failing on the one thing they are known to differ in.
  assert.equal(js.stderr, interp.stderr.replace(/^\S+:\d+:\d+: (?=error: )/, ''), 'stderr');
  assert.equal(js.status, interp.status, 'exit code');
  return { interp, p };
}

const ARGS = 'fn main() { let a = os::args(); print("n=" + to_string(a.len())); for x in a { print("[" + x + "]"); } }';

test('os::args is the list after the program, with spaces, empty strings and dashes kept', () => {
  const r = both(ARGS, ['one', 'two words', '', '--flag', '-o', 'é']);
  assert.equal(r.interp.stdout, 'n=6\n[one]\n[two words]\n[]\n[--flag]\n[-o]\n[é]\n');
  assert.equal(r.interp.status, 0);
});
test('no arguments gives an empty list', () => {
  assert.equal(both(ARGS).interp.stdout, 'n=0\n');
});
test('os::env gives a value, the empty string for an empty variable, none when unset', () => {
  const src = 'fn main() { print(os::env("RUU_T_SET") ?? "none"); print("<" + (os::env("RUU_T_EMPTY") ?? "none") + ">"); print(os::env("RUU_T_UNSET_XYZ") ?? "none"); print(to_string(core::is_none(os::env("RUU_T_UNSET_XYZ")))); }';
  const r = both(src, [], { RUU_T_SET: 'hello', RUU_T_EMPTY: '' });
  assert.equal(r.interp.stdout, 'hello\n<>\nnone\ntrue\n');
});
test('os::exit ends the program from inside nested calls and loops, after the output written so far', () => {
  const src = `fn deep(n: int32) { if n == 0 { os::exit(42); } deep(n - 1); }
fn main() { for i in 0..3 { print("line " + to_string(i)); } deep(5); print("never"); }`;
  const r = both(src);
  assert.equal(r.interp.stdout, 'line 0\nline 1\nline 2\n');
  assert.equal(r.interp.status, 42);
});
test('os::exit(0) is a clean early stop, and a large output is not cut off', () => {
  const src = 'fn main() { var i = 0; while i < 3000 { print("row " + to_string(i)); i += 1; } os::exit(0); }';
  const r = both(src);
  assert.equal(r.interp.stdout.split('\n').length, 3001);
  assert.equal(r.interp.status, 0);
});
test('an exit code outside 0 to 255 is a compile error', () => {
  const p = join(dir, 'bad.ruu');
  writeFileSync(p, 'fn main() { os::exit(300); }');
  const r = run([RUU, 'check', p]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /error/);
});
test('fn main() -> int32 is the exit code', () => {
  const r = both('fn main() -> int32 { print("code"); return 7; }');
  assert.equal(r.interp.status, 7);
  assert.equal(r.interp.stdout, 'code\n');
});
test('fn main() -> Result<()>: ? works in main, an Err prints "error: code: message" and exits 1', () => {
  const src = `fn parse(s: string) -> Result<int64> { return string::parse_int(s); }
fn main() -> Result<()> {
  let a = os::args();
  let n = parse(a[0])?;
  print("got " + to_string(n));
  return core::ok(());
}`;
  const bad = both(src, ['x']);
  assert.equal(bad.interp.status, 1);
  assert.equal(bad.interp.stdout, '');
  // The site the error was RAISED at, not the frame it surfaced in: line 1 column 47 is the
  // string::parse_int call inside `parse`, not the `?` in main on line 4. The temp file's path is
  // whatever mkdtemp made, so the path is matched; the line and column are pinned.
  assert.match(bad.interp.stderr, /^\S+\.ruu:1:47: error: std::bad_number: "x" is not an integer\n$/);
  const good = both(src, ['12']);
  assert.equal(good.interp.status, 0);
  assert.equal(good.interp.stdout, 'got 12\n');
});
test('? in a plain main says how to fix it', () => {
  const p = join(dir, 'q.ruu');
  writeFileSync(p, 'fn main() { let n = string::parse_int("5")?; print(to_string(n)); }');
  const r = run([RUU, 'check', p]);
  assert.match(r.stderr, /declare it as 'fn main\(\) -> Result<\(\)>' to use '\?' in main/);
});
test('arguments after -- only go to run and test', () => {
  const p = join(dir, 'x.ruu');
  writeFileSync(p, ARGS);
  const r = run([RUU, 'build', p, `--out=${join(dir, 'ox')}`, '--', 'a']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /after --/);
});
test('the llvm backend generates IR for os:: calls and for a main with a value', () => {
  const gen = (src) => {
    const p = join(dir, `l${n++}.ruu`);
    writeFileSync(p, src);
    const { optimized } = compileFileToIr(p);
    return () => new llvmInternals.Generator(optimized.env, {}).program(optimized.program);
  };
  assert.doesNotThrow(gen(ARGS));
  // A main that returns a value now compiles: the exit code or the Err report is carried out.
  assert.doesNotThrow(gen('fn main() -> int32 { return 1; }'));
  assert.doesNotThrow(gen('fn main() -> Result<()> { return core::ok(()); }'));
});
