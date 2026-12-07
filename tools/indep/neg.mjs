// Negative testing: programs the front end must reject, each paired with the program it was
// mutated from.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// The rest of the suite proves that good programs run. This file proves the other direction: a
// program that breaks one rule of the language is refused, with the documented code, and the
// program it was derived from is accepted. Both halves matter. A `bad` program that compiles is
// a soundness gap (the checker accepted something the language forbids); a `good` program that
// does not compile means the case is wrong and the rejection proved nothing.
//
//   node tools/indep/neg.mjs [--timeout MS] [--json]

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const CLI = join(ROOT, 'bin', 'ruu.js');

const ok = (body) => `fn main() {\n  ${body}\n}\n`;

// Each case: good (must be accepted) and bad (must be rejected with `code`). The two differ only
// in the rule under test, so the rejection cannot come from anything else.
export const CASES = [
  {
    name: 'no-implicit-int-widening',
    code: 'E0201',
    good: ok('let a: int32 = 1;\n  let b: int64 = 2;\n  print(to_string((a as int64) + b));'),
    bad: ok('let a: int32 = 1;\n  let b: int64 = 2;\n  print(to_string(a + b));'),
  },
  {
    name: 'int32-not-an-int64',
    code: 'E0200',
    good: 'fn take(n: int64) -> int64 { return n; }\n' + ok('let a: int32 = 1;\n  print(to_string(take(a as int64)));'),
    bad: 'fn take(n: int64) -> int64 { return n; }\n' + ok('let a: int32 = 1;\n  print(to_string(take(a)));'),
  },
  {
    name: 'string-plus-int',
    code: 'E0201',
    good: ok('let n: int64 = 1;\n  print("n=" + to_string(n));'),
    bad: ok('let n: int64 = 1;\n  print("n=" + n);'),
  },
  {
    name: 'no-truthiness',
    code: 'E0200',
    good: ok('let n: int64 = 1;\n  if n != 0 { print("yes"); }'),
    bad: ok('let n: int64 = 1;\n  if n { print("yes"); }'),
  },
  {
    name: 'unknown-name',
    code: 'E0100',
    good: ok('let n: int64 = 1;\n  print(to_string(n));'),
    bad: ok('let n: int64 = 1;\n  print(to_string(m));'),
  },
  {
    name: 'wrong-arity',
    code: 'E02',
    good: 'fn two(a: int64, b: int64) -> int64 { return a + b; }\n' + ok('print(to_string(two(1, 2)));'),
    bad: 'fn two(a: int64, b: int64) -> int64 { return a + b; }\n' + ok('print(to_string(two(1)));'),
  },
  {
    name: 'wrong-return-type',
    code: 'E02',
    good: 'fn f() -> int64 { return 1; }\n' + ok('print(to_string(f()));'),
    bad: 'fn f() -> int64 { return "one"; }\n' + ok('print(to_string(f()));'),
  },
  {
    name: 'missing-return',
    code: 'E02',
    good: 'fn f(n: int64) -> int64 { if n > 0 { return 1; } return 0; }\n' + ok('print(to_string(f(1)));'),
    bad: 'fn f(n: int64) -> int64 { if n > 0 { return 1; } }\n' + ok('print(to_string(f(1)));'),
  },
  {
    name: 'assign-to-let',
    code: 'E0300',
    good: ok('var n: int64 = 1;\n  n = 2;\n  print(to_string(n));'),
    bad: ok('let n: int64 = 1;\n  n = 2;\n  print(to_string(n));'),
  },
  {
    name: 'let-needs-a-value',
    code: 'E0203',
    good: ok('let n: int64 = 1;\n  print(to_string(n));'),
    bad: ok('let n: int64;\n  print(to_string(n));'),
  },
  {
    name: 'literal-out-of-range',
    code: 'E0210',
    good: ok('let small: int8 = 127;\n  print(to_string(small));'),
    bad: ok('let small: int8 = 128;\n  print(to_string(small));'),
  },
  {
    name: 'use-after-move',
    code: 'E0700',
    good: ok('let v: Vec<int64> = Vec::from([1]);\n  let w = v;\n  print(to_string(w.len()));'),
    bad: ok('let v: Vec<int64> = Vec::from([1]);\n  let w = v;\n  print(to_string(v.len()));\n  print(to_string(w.len()));'),
  },
  {
    name: 'move-twice',
    code: 'E0701',
    good: 'fn take(v: Vec<int64>) -> uint64 { return v.len(); }\n' + ok('let v: Vec<int64> = Vec::from([1]);\n  print(to_string(take(v)));'),
    bad: 'fn take(v: Vec<int64>) -> uint64 { return v.len(); }\n' + ok('let v: Vec<int64> = Vec::from([1]);\n  print(to_string(take(v)));\n  print(to_string(take(v)));'),
  },
  {
    name: 'mutate-through-shared-borrow',
    code: 'E0300',
    good: 'fn add_one(v: &mut Vec<int64>) { v.push(1); }\n' + ok('var v: Vec<int64> = Vec::new();\n  add_one(&mut v);\n  print(to_string(v.len()));'),
    bad: 'fn add_one(v: &Vec<int64>) { v.push(1); }\n' + ok('var v: Vec<int64> = Vec::new();\n  add_one(&v);\n  print(to_string(v.len()));'),
  },
  {
    name: 'two-mutable-borrows',
    code: 'E0702',
    good: ok('var n: int64 = 1;\n  let a = &mut n;\n  *a = 2;\n  print(to_string(n));'),
    bad: ok('var n: int64 = 1;\n  let a = &mut n;\n  let b = &mut n;\n  *a = 2;\n  print(to_string(*b));'),
  },
  {
    name: 'mut-borrow-while-shared',
    code: 'E0705',
    good: ok('var n: int64 = 1;\n  let a = &n;\n  print(to_string(*a));\n  n = 2;'),
    bad: ok('var n: int64 = 1;\n  let a = &n;\n  n = 2;\n  print(to_string(*a));'),
  },
  {
    name: 'mut-method-needs-var',
    code: 'E0300',
    good: ok('var v: Vec<int64> = Vec::new();\n  v.push(1);\n  print(to_string(v.len()));'),
    bad: ok('let v: Vec<int64> = Vec::new();\n  v.push(1);\n  print(to_string(v.len()));'),
  },
  {
    name: 'non-exhaustive-enum-match',
    code: 'E0213',
    good: 'enum E { A, B }\n' + ok('let e = E::A;\n  match e { A => print("a"), B => print("b") }'),
    bad: 'enum E { A, B }\n' + ok('let e = E::A;\n  match e { A => print("a") }'),
  },
  {
    name: 'match-on-int-needs-wildcard',
    code: 'E0213',
    good: ok('let n: int64 = 1;\n  match n { 0 => print("z"), _ => print("x") }'),
    bad: ok('let n: int64 = 1;\n  match n { 0 => print("z"), 1 => print("o") }'),
  },
  {
    name: 'question-in-plain-function',
    code: 'E0501',
    good: 'fn f(n: int64) -> ?int64 { return n; }\n' + ok('print(to_string(f(1) ?? 0));'),
    bad: 'fn g(n: ?int64) -> int64 { let v = n?; return v; }\n' + ok('print(to_string(g(1)));'),
  },
  {
    name: 'index-literal-out-of-bounds',
    code: 'E0218',
    good: ok('let xs: [int32; 3] = [1, 2, 3];\n  print(to_string(xs[2]));'),
    bad: ok('let xs: [int32; 3] = [1, 2, 3];\n  print(to_string(xs[3]));'),
  },
  {
    name: 'trait-missing-method',
    code: 'E0220',
    good: 'trait S { fn s(&self) -> string; }\nstruct T { n: int32 }\nimpl S for T { fn s(&self) -> string { return "t"; } }\n' + ok('print(T { n: 1 }.s());'),
    bad: 'trait S { fn s(&self) -> string; }\nstruct T { n: int32 }\nimpl S for T { }\n' + ok('print("t");'),
  },
  {
    name: 'trait-extra-method',
    code: 'E0222',
    good: 'trait S { fn s(&self) -> string; }\nstruct T { n: int32 }\nimpl S for T { fn s(&self) -> string { return "t"; } }\n' + ok('print(T { n: 1 }.s());'),
    bad: 'trait S { fn s(&self) -> string; }\nstruct T { n: int32 }\nimpl S for T { fn s(&self) -> string { return "t"; } fn x(&self) -> int32 { return 1; } }\n' + ok('print("t");'),
  },
  {
    name: 'trait-wrong-signature',
    code: 'E0221',
    good: 'trait S { fn s(&self) -> string; }\nstruct T { n: int32 }\nimpl S for T { fn s(&self) -> string { return "t"; } }\n' + ok('print(T { n: 1 }.s());'),
    bad: 'trait S { fn s(&self) -> string; }\nstruct T { n: int32 }\nimpl S for T { fn s(&self) -> int32 { return 1; } }\n' + ok('print("t");'),
  },
  {
    name: 'generic-bound-not-satisfied',
    code: 'E0230',
    good: 'trait S { fn s(&self) -> string; }\nstruct P { n: int32 }\nimpl S for P { fn s(&self) -> string { return "p"; } }\nfn label<T: S>(x: T) -> string { return x.s(); }\n' + ok('print(label(P { n: 1 }));'),
    bad: 'trait S { fn s(&self) -> string; }\nfn label<T: S>(x: T) -> string { return x.s(); }\n' + ok('print(label(7));'),
  },
  {
    name: 'vec-new-without-type',
    code: 'E0231',
    good: ok('let v: Vec<int64> = Vec::new();\n  print(to_string(v.len()));'),
    bad: ok('let v = Vec::new();\n  print(to_string(v.len()));'),
  },
  {
    name: 'old-outside-ensure',
    code: 'E0305',
    good: 'fn f(n: int64) -> int64 ensure result >= 0 { return n; }\n' + ok('print(to_string(f(1)));'),
    bad: 'fn f(n: int64) -> int64 { let b = old(n); return n; }\n' + ok('print(to_string(f(1)));'),
  },
  {
    name: 'generic-trait-unsupported',
    code: 'E0900',
    good: 'trait S { fn s(&self) -> string; }\n' + ok('print("ok");'),
    bad: 'trait Box2<T> { fn get(&self) -> T; }\n' + ok('print("ok");'),
  },
  {
    name: 'field-of-wrong-struct',
    code: 'E02',
    good: 'struct P { x: int64 }\nstruct Q { y: int64 }\n' + ok('let p = P { x: 1 };\n  print(to_string(p.x));'),
    bad: 'struct P { x: int64 }\nstruct Q { y: int64 }\n' + ok('let p = P { x: 1 };\n  print(to_string(p.y));'),
  },
  {
    name: 'call-a-value-that-is-not-a-function',
    code: 'E02',
    good: ok('let n: int64 = 1;\n  print(to_string(n + 1));'),
    bad: ok('let n: int64 = 1;\n  print(to_string(n(1)));'),
  },
  {
    name: 'closure-arity',
    code: 'E02',
    good: ok('let f = |x: int64| x + 1;\n  print(to_string(f(1)));'),
    bad: ok('let f = |x: int64| x + 1;\n  print(to_string(f(1, 2)));'),
  },
  {
    name: 'secret-cannot-be-printed',
    code: 'E0',
    good: ok('shield let k = crypto::random_secret(32);\n  print(to_string(crypto::secret_len(k)));'),
    bad: ok('shield let k = crypto::random_secret(32);\n  print(k);'),
  },
  {
    name: 'money-plus-decimal',
    code: 'E02',
    good: ok('let m: money = 1.00d;\n  print(to_string(m + 1.00d));'),
    bad: ok('let m: money = 1.00d;\n  let d: decimal = 1.00d;\n  print(to_string(m + d));'),
  },
  {
    name: 'divide-decimal-is-refused',
    code: 'E0211',
    good: ok('let d: decimal = 10.00d;\n  print(to_string(div_round(d, 3d, 2, "half_up")));'),
    bad: ok('let d: decimal = 10.00d;\n  print(to_string(d / 3d));'),
  },
  {
    name: 'mutating-a-shared-reference-parameter',
    code: 'E0300',
    good: 'fn bump(n: &mut int64) { *n = *n + 1; }\n' + ok('var x: int64 = 1;\n  bump(&mut x);\n  print(to_string(x));'),
    bad: 'fn bump(n: &int64) { *n = *n + 1; }\n' + ok('var x: int64 = 1;\n  bump(&x);\n  print(to_string(x));'),
  },
  {
    name: 'return-a-reference-to-a-local',
    code: 'E0703',
    good: 'fn first(v: &Vec<int64>) -> ?int64 { return v.get(0); }\n' + ok('let v: Vec<int64> = Vec::from([1]);\n  print(to_string(first(&v) ?? 0));'),
    bad: 'fn bad() -> &int64 { let x: int64 = 1; return &x; }\n' + ok('print("unreachable");'),
  },
];

function runOne(source, dir, name, timeout) {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, source);
  const r = spawnSync(process.execPath, [CLI, 'check', f], { encoding: 'utf8', timeout, cwd: dir });
  const stderr = r.stderr ?? '';
  const m = stderr.match(/error\[(E\d+)\]/);
  return { status: r.status, code: m ? m[1] : null, stderr, timedOut: r.error?.code === 'ETIMEDOUT' };
}

export function runCases(cases, { timeout = 20000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-neg-'));
  const out = [];
  try {
    for (const c of cases) {
      const good = runOne(c.good, dir, `${c.name}-good`, timeout);
      const bad = runOne(c.bad, dir, `${c.name}-bad`, timeout);
      const problems = [];
      if (good.status !== 0) problems.push(`the good program is rejected (${good.code ?? 'no code'}): ${good.stderr.split('\n')[0]}`);
      if (bad.status === 0) problems.push('the bad program is ACCEPTED (soundness gap)');
      else if (bad.timedOut) problems.push('the bad program made `ruu check` hang');
      else if (!bad.code) problems.push('the bad program is rejected without a located diagnostic');
      else if (c.code && !bad.code.startsWith(c.code)) problems.push(`rejected with ${bad.code}, expected ${c.code}`);
      out.push({ name: c.name, ok: problems.length === 0, problems, goodCode: good.code, badCode: bad.code, badStatus: bad.status });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const timeout = Number((process.argv.find((a) => a.startsWith('--timeout=')) ?? '').slice(10)) || 20000;
  const res = runCases(CASES, { timeout });
  const bad = res.filter((r) => !r.ok);
  for (const r of res) if (!r.ok) console.log(`FAIL ${r.name}: ${r.problems.join('; ')}`);
  console.log(`\n${res.length} cases: ${res.length - bad.length} refused as expected, ${bad.length} not`);
  process.exit(bad.length ? 1 : 0);
}
