#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Differential fuzzer for Ruu: the same program through the interpreter and through the
// JavaScript backend.
//
// A generated program is written to a temporary file, run with `ruu run`, then compiled with
// `ruu build --backend=js` and the artifact run with node. The two runs are compared on
// stdout, stderr and exit status. A difference is reported with the program, both outputs and
// the seed, and then shrunk line by line so the report carries the smallest program that
// still shows it.
//
// Everything is seeded: `--seed=N` reproduces the whole sequence, and every finding records
// the seed it came from.
//
//   node tools/fuzz/differential.mjs --seed 1 --count 200 --timeout 10000
//
// One live bug otherwise fills every report with itself, so findings are deduplicated before
// shrinking: the first differing line pair (interpreter vs compiled) is the signature, a
// repeat of a signature is counted as a duplicate, and only the first occurrence is shrunk
// and written out.
//
// Classes of difference, in the order they are checked:
//   timeout          one side did not finish within --timeout
//   build-failed     the backend refused a program the interpreter ran (reported separately,
//                    because the backend is allowed to refuse a construct it does not cover)
//   stdout           stdout differs
//   status           exit status differs
//   stderr-location  stderr differs only in file:line:col
//   stderr           stderr differs in its text

import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { spawnSync } from 'node:child_process';

// ---------------------------------------------------------------- arguments

function parseArgs(argv) {
  const out = { seed: 1, count: 100, timeout: 10000, out: 'fuzz-findings', keep: false, probe: false, maxLines: 40, shrink: true, shrinkBudgetMs: 20000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) continue;
    const [, k, inline] = m;
    const value = inline !== undefined ? inline : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : undefined);
    if (k === 'keep') out.keep = true;
    else if (k === 'probe') out.probe = true;
    else if (k === 'no-shrink') out.shrink = false;
    else if (k === 'seed') out.seed = Number(value);
    else if (k === 'count') out.count = Number(value);
    else if (k === 'timeout') out.timeout = Number(value);
    else if (k === 'out') out.out = value;
    else if (k === 'max-lines') out.maxLines = Number(value);
    else if (k === 'shrink-budget-ms') out.shrinkBudgetMs = Number(value);
  }
  return out;
}

// ---------------------------------------------------------------- random

// mulberry32: small, fast, and identical across runs for a given seed.
export function mulberry32(a) {
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rand {
  constructor(seed) { this.next = mulberry32(seed); }
  f() { return this.next(); }
  int(min, max) { return min + Math.floor(this.f() * (max - min + 1)); }
  pick(a) { return a[Math.floor(this.f() * a.length)]; }
  chance(p) { return this.f() < p; }
}

// ---------------------------------------------------------------- types

// Every integer width, with its exact range, so a literal or a cast that overflows is
// deliberate rather than accidental.
const INTS = [
  ['int8', -128n, 127n], ['int16', -32768n, 32767n], ['int32', -2147483648n, 2147483647n],
  ['int64', -(2n ** 63n), 2n ** 63n - 1n],
  ['uint8', 0n, 255n], ['uint16', 0n, 65535n], ['uint32', 0n, 4294967295n], ['uint64', 0n, 2n ** 64n - 1n],
];
const INT_BY_NAME = new Map(INTS.map(([n, lo, hi]) => [n, { n, lo, hi }]));
const SCALARS = ['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64', 'bool', 'string', 'decimal', 'money'];
const ROUNDING = ['down', 'up', 'floor', 'ceil', 'half_up', 'half_down', 'half_even'];

// ---------------------------------------------------------------- program model

// A program is a header (types and helper functions) plus the statements of main, both built
// as source lines: the shrinker works on the text, and the report shows exactly what ran.
class Program {
  constructor() { this.header = []; this.body = []; this.n = 0; }
  name(prefix) { this.n += 1; return `${prefix}${this.n}`; }
  text() {
    const h = this.header.length ? this.header.join('\n') + '\n\n' : '';
    return `${h}fn main() {\n${this.body.map((l) => (l ? '  ' + l : '')).join('\n')}\n}\n`;
  }
}

// An expression of a known type. Only operations the checker accepts are produced; a
// front-end rejection is a generator bug, counted as invalid rather than as a find.
function genExpr(r, ty, vars, depth) {
  if (depth <= 0) return genLeaf(r, ty, vars);
  if (INT_BY_NAME.has(ty)) {
    const signed = INT_BY_NAME.get(ty).lo < 0n;
    // A literal-only subexpression takes the default integer type, so once one exists a
    // variable of this exact type has to sit in the tree, or combining the two is a type
    // error. That is the checker being strict, not the generator being wrong about it.
    const sameType = vars.filter((v) => v.ty === ty);
    if (sameType.length) {
      const v = r.pick(sameType).name;
      const op = r.pick(['+', '-', '*']);
      return `(${v} ${op} ${genExpr(r, ty, vars, depth - 1)})`;
    }
    switch (r.int(0, 6)) {
      case 0: return genLeaf(r, ty, vars);
      case 1: return `(${genExpr(r, ty, vars, depth - 1)} + ${genLeaf(r, ty, vars)})`;
      case 2: return `(${genExpr(r, ty, vars, depth - 1)} - ${genLeaf(r, ty, vars)})`;
      case 3: return `(${genExpr(r, ty, vars, depth - 1)} * ${r.int(0, 3)})`;
      case 4: return ty === 'int64'
        ? `math::min_int(${genExpr(r, ty, vars, depth - 1)}, ${genLeaf(r, ty, vars)})`
        : `(${genExpr(r, ty, vars, depth - 1)} / ${r.pick(signed ? ['1', '2', '3', '-1', '7'] : ['1', '2', '3', '7'])})`;
      case 5: return ty === 'int64'
        ? `math::max_int(${genExpr(r, ty, vars, depth - 1)}, ${genLeaf(r, ty, vars)})`
        : `(${genExpr(r, ty, vars, depth - 1)} % ${r.pick(signed ? ['2', '3', '5', '-2'] : ['2', '3', '5'])})`;
      default: return `(${genExpr(r, ty, vars, depth - 1)} / ${r.pick(signed ? ['1', '2', '3', '-1', '7'] : ['1', '2', '3', '7'])})`;
    }
  }
  if (ty === 'bool') {
    switch (r.int(0, 4)) {
      case 0: return genLeaf(r, 'bool', vars);
      case 1: return `(${genExpr(r, 'int32', vars, depth - 1)} < ${genLeaf(r, 'int32', vars)})`;
      case 2: return `(${genExpr(r, 'int32', vars, depth - 1)} == ${genLeaf(r, 'int32', vars)})`;
      case 3: return `(${genLeaf(r, 'bool', vars)} && ${genLeaf(r, 'bool', vars)})`;
      default: return `!${genLeaf(r, 'bool', vars)}`;
    }
  }
  if (ty === 'string') {
    switch (r.int(0, 4)) {
      case 0: return genLeaf(r, 'string', vars);
      case 1: return `(${genLeaf(r, 'string', vars)} + ${genLeaf(r, 'string', vars)})`;
      case 2: return `string::to_upper(${genLeaf(r, 'string', vars)})`;
      case 3: return `string::trim(${genLeaf(r, 'string', vars)})`;
      default: return `string::repeat(${genLeaf(r, 'string', vars)}, ${r.int(0, 3)})`;
    }
  }
  if (ty === 'decimal') {
    switch (r.int(0, 4)) {
      case 0: return genLeaf(r, 'decimal', vars);
      case 1: return `(${genLeaf(r, 'decimal', vars)} + ${genLeaf(r, 'decimal', vars)})`;
      case 2: return `(${genLeaf(r, 'decimal', vars)} * ${genLeaf(r, 'decimal', vars)})`;
      case 3: return `(${genLeaf(r, 'decimal', vars)} - ${genLeaf(r, 'decimal', vars)})`;
      default: return `div_round(${genLeaf(r, 'decimal', vars)}, ${genLeaf(r, 'decimal', vars)}, ${r.int(0, 6)}, ${JSON.stringify(r.pick(ROUNDING))})`;
    }
  }
  if (ty === 'money') {
    // A decimal literal in a money position takes the money type, so scaling has to go
    // through a real decimal variable.
    const decVars = vars.filter((v) => v.ty === 'decimal');
    const moneyVars = vars.filter((v) => v.ty === 'money');
    switch (r.int(0, 3)) {
      case 0: return genLeaf(r, 'money', vars);
      case 1: return `(${genLeaf(r, 'money', vars)} + ${genLeaf(r, 'money', vars)})`;
      case 2: return `(${genLeaf(r, 'money', vars)} - ${genLeaf(r, 'money', vars)})`;
      // Scaling needs both sides typed: a money literal next to a decimal variable takes the
      // decimal type, which makes the product a decimal.
      default: return decVars.length && moneyVars.length
        ? `(${r.pick(moneyVars).name} * ${r.pick(decVars).name})`
        : genLeaf(r, 'money', vars);
    }
  }
  return genLeaf(r, ty, vars);
}

function genLeaf(r, ty, vars) {
  const of = vars.filter((v) => v.ty === ty);
  if (of.length && r.chance(0.4)) return r.pick(of).name;
  if (INT_BY_NAME.has(ty)) {
    const t = INT_BY_NAME.get(ty);
    let v = BigInt(r.int(-20, 20));
    if (v < t.lo) v = t.lo;
    if (v > t.hi) v = t.hi;
    return String(v);
  }
  if (ty === 'bool') return r.chance(0.5) ? 'true' : 'false';
  if (ty === 'string') return JSON.stringify(r.pick(['a', 'b', 'xy', ' pad ', 'Zz', '']));
  if (ty === 'decimal' || ty === 'money') return `${r.int(0, 40)}.${String(r.int(0, 99)).padStart(2, '0')}d`;
  throw new Error(`no leaf for ${ty}`);
}

// ---------------------------------------------------------------- generator

// The header fixtures are fixed pieces of Ruu that the statements can then use, so a program
// is always well typed: the generator only emits a call when it has the declaration for it.
export function genProgram(r, opts) {
  const p = new Program();
  const vars = [];
  const has = (name) => p.header.some((l) => l.startsWith(name));

  if (r.chance(0.85)) {
    p.header.push('struct Pair {', '  a: int32,', '  b: int32,', '  invariant a >= -100000,', '  invariant b >= -100000', '}');
    p.header.push('impl Pair {',
      '  fn sum(&self) -> int32 { return self.a + self.b; }',
      '  fn bump_a(&mut self, by: int32) { self.a = self.a + by; }',
      '}');
  }
  if (r.chance(0.6)) {
    p.header.push('struct Account {', '  owner: string,', '  balance: money,', '  invariant balance >= 0d', '}');
    p.header.push('fn withdraw(acct: &mut Account, amount: money) -> money',
      '  require amount > 0d',
      '  ensure result == old(acct.balance) - amount',
      '{',
      '  acct.balance -= amount;',
      '  return acct.balance;',
      '}');
  }
  if (r.chance(0.8)) {
    p.header.push('enum Tag {', '  Empty,', '  Num(int32),', '  Flag(bool),', '}');
    p.header.push('fn tag_value(t: Tag) -> int32 {',
      '  match t {',
      '    Tag::Empty => { return 0; }',
      '    Tag::Num(n) => { return n; }',
      '    Tag::Flag(b) => { if b { return 1; } return -1; }',
      '  }',
      '}');
  }
  if (r.chance(0.75)) {
    p.header.push('fn bump(x: int32) -> int32',
      'require x > -100000',
      'ensure result >= x',
      '{',
      '  return x + 1;',
      '}');
  }
  if (r.chance(0.5)) {
    p.header.push('fn scale(a: int32, b: int32) -> int32', 'require b != 0', '{', '  return a * b;', '}');
  }
  if (r.chance(0.6)) {
    p.header.push('fn read_num(text: string) -> Result<int64> {',
      '  let n = string::parse_int(text)?;',
      '  return Result::Ok(n * 2);',
      '}');
  }

  const n = r.int(3, opts.maxLines);
  for (let i = 0; i < n; i++) {
    const k = r.int(0, 29);
    const emit = (l) => p.body.push(l);
    if (k === 0 || vars.length === 0) {
      const ty = r.pick(SCALARS);
      const name = p.name('v');
      emit(`let ${name}: ${ty} = ${genExpr(r, ty, vars, 2)};`);
      vars.push({ name, ty });
      emit(`print(to_string(${name}));`);
    } else if (k === 1) {
      const v = r.pick(vars);
      emit(`print(to_string(${genExpr(r, v.ty, vars, 2)}));`);
    } else if (k === 2) {
      emit(`if ${genExpr(r, 'bool', vars, 1)} {`);
      emit(`  print(${JSON.stringify('t' + r.int(0, 9))});`);
      emit('} else {');
      emit(`  print(${JSON.stringify('f' + r.int(0, 9))});`);
      emit('}');
    } else if (k === 3) {
      const c = p.name('i');
      emit(`var ${c}: int32 = 0;`);
      emit(`while ${c} < ${r.int(1, 5)} {`);
      emit(`  ${c} = ${c} + 1;`);
      emit(`  print(to_string(${genExpr(r, 'int32', vars, 1)}));`);
      emit('}');
    } else if (k === 4) {
      const v = p.name('xs');
      emit(`var ${v}: Vec<int64> = Vec::new();`);
      for (let j = 0; j < r.int(1, 4); j++) emit(`${v}.push(${r.int(-9, 9)});`);
      const it = p.name('x');
      emit(`for ${it} in ${v} {`);
      emit(`  print(to_string(${it}));`);
      emit('}');
      emit(`print(to_string(${v}.len()));`);
      emit(`print(to_string(${v}.get(${r.int(0, 4)}) ?? -999));`);
      if (r.chance(0.5)) {
        emit(`match collections::sum_int(&${v}) {`);
        emit('  Ok(s) => { print(to_string(s)); }');
        emit('  Err(e) => { print(e.code); }');
        emit('}');
      }
    } else if (k === 5 && has('struct Pair')) {
      const v = p.name('p');
      emit(`var ${v} = Pair { a: ${r.int(-20, 20)}, b: ${r.int(-20, 20)} };`);
      emit(`print(to_string(${v}.sum()));`);
      emit(`${v}.bump_a(${r.int(-5, 5)});`);
      emit(`print(to_string(${v}.a));`);
      emit(`print(to_string(${v}.b));`);
    } else if (k === 6 && has('enum Tag')) {
      const t = r.pick(['Tag::Empty', `Tag::Num(${r.int(-9, 9)})`, `Tag::Flag(${r.chance(0.5)})`]);
      emit(`print(to_string(tag_value(${t})));`);
      emit(`match ${t} {`);
      emit('  Tag::Empty => { print("e"); }');
      emit('  Tag::Num(n) => { print(to_string(n * 2)); }');
      emit('  Tag::Flag(b) => { print(to_string(b)); }');
      emit('}');
    } else if (k === 7 && has('fn bump')) {
      emit(`print(to_string(bump(${r.int(-50, 50)})));`);
    } else if (k === 8) {
      const f = p.name('f');
      emit(`let ${f} = |a: int32| a + ${r.int(-5, 5)};`);
      emit(`print(to_string(${f}(${r.int(-9, 9)})));`);
    } else if (k === 9) {
      const v = p.name('s');
      emit(`let ${v}: string = ${genLeaf(r, 'string', vars)};`);
      emit(`print(to_string(string::char_len(${v})));`);
      emit(`print(string::to_upper(${v}));`);
      if (r.chance(0.4)) emit(`print(to_string(string::contains(${v}, "a")));`);
    } else if (k === 10) {
      const v = p.name('d');
      emit(`let ${v}: decimal = ${genLeaf(r, 'decimal', vars)};`);
      emit(`print(to_string(${v}));`);
      emit(`print(to_string(div_round(${v}, ${genLeaf(r, 'decimal', vars)}, ${r.int(0, 6)}, ${JSON.stringify(r.pick(ROUNDING))})));`);
      emit(`print(to_string(${v} * ${genLeaf(r, 'decimal', vars)}));`);
    } else if (k === 11 && has('struct Account')) {
      const a = p.name('acct');
      emit(`var ${a} = Account { owner: "o", balance: ${r.int(1, 100)}.00d };`);
      emit(`print(to_string(withdraw(&mut ${a}, ${r.int(1, 40)}.00d)));`);
      emit(`print(to_string(${a}.balance));`);
    } else if (k === 12) {
      const arr = p.name('arr'), ai = p.name('ai'), tup = p.name('t');
      emit(`let ${arr}: [int32; 3] = [${r.int(-5, 5)}, ${r.int(-5, 5)}, ${r.int(-5, 5)}];`);
      emit(`let ${ai}: uint32 = ${r.int(0, 2)};`);
      emit(`print(to_string(${arr}[${ai}]));`);
      emit(`let ${tup} = (${r.int(-5, 5)}, ${JSON.stringify('q')});`);
      emit(`print(to_string(${tup}.0));`);
      emit(`print(${tup}.1);`);
    } else if (k === 13) {
      const v = p.name('r');
      emit(`var ${v}: int32 = ${r.int(-9, 9)};`);
      emit(`let ${v}ref: &int32 = &${v};`);
      emit(`print(to_string(*${v}ref + 1));`);
      if (has('struct Pair')) {
        const q = p.name('q');
        emit(`var ${q} = Pair { a: 1, b: 2 };`);
        emit(`let ${q}ref: &mut Pair = &mut ${q};`);
        emit(`${q}ref.bump_a(3);`);
        emit(`print(to_string(${q}.a));`);
      }
    } else if (k === 14) {
      // Casts across widths: the interpreter and the backend must agree on what narrows.
      const from = r.pick(['int32', 'int64', 'uint32', 'uint64']);
      const to = r.pick(['int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64']);
      const v = p.name('c');
      // A negative literal cannot be negated into an unsigned type, so the literal side of
      // the cast stays non-negative when the target is unsigned.
      const lit = to.startsWith('u') ? String(r.int(0, 20)) : genLeaf(r, 'int32', vars);
      emit(`let ${v}: ${from} = ${genLeaf(r, from, vars)};`);
      emit(`print(to_string(${v} as ${to}));`);
      emit(`print(to_string(${lit} as ${to}));`);
    } else if (k === 15) {
      const ty = r.pick(['int32', 'int64', 'uint32', 'uint64', 'int8', 'uint8']);
      const v = p.name('sh');
      emit(`let ${v}: ${ty} = ${genLeaf(r, ty, vars)};`);
      emit(`print(to_string(${v} << ${r.int(0, 3)}));`);
      emit(`print(to_string(${v} >> ${r.int(0, 3)}));`);
    } else if (k === 16) {
      // Division edges, including the one that overflows: min / -1.
      const [ty, lo] = r.pick(INTS.filter(([, lo]) => lo < 0n));
      emit(`print(to_string(${lo} as ${ty} / -1));`);
      const z = p.name('z');
      emit(`let ${z}: int32 = 0;`);
      emit(`print(to_string(7 / ${z}));`);
    } else if (k === 17 && has('fn scale')) {
      emit(`print(to_string(scale(${r.int(-9, 9)}, ${r.int(1, 9)})));`);
    } else if (k === 18) {
      // Width edges: one past the maximum, and the minimum divided by -1.
      const [ty, lo, hi] = r.pick(INTS);
      const e = p.name('e');
      emit(`let ${e}: ${ty} = ${hi};`);
      emit(`print(to_string(${e} + 1));`);
      if (lo < 0n) {
        const f = p.name('f');
        emit(`let ${f}: ${ty} = ${lo};`);
        emit(`print(to_string(${f} / -1));`);
        emit(`print(to_string(${f} - 1));`);
      }
    } else if (k === 19 && has('struct Account')) {
      // Decimal rounding modes on money, the place a half-cent goes missing.
      const m = p.name('m'), d = p.name('dd');
      emit(`let ${m}: money = ${r.int(1, 999)}.${String(r.int(0, 99)).padStart(2, '0')}d;`);
      emit(`let ${d}: decimal = ${r.int(1, 9)}.${String(r.int(1, 99)).padStart(2, '0')}d;`);
      for (const mode of ['down', 'up', 'floor', 'ceil', 'half_up', 'half_down', 'half_even']) {
        if (r.chance(0.7)) emit(`print(to_string(div_round(${m}, ${d}, ${r.int(0, 4)}, ${JSON.stringify(mode)})));`);
      }
    } else if (k === 20) {
      // Casts at the edges of the source width, both directions.
      const to = r.pick(['int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64']);
      const c = p.name('cc');
      emit(`let ${c}: int64 = ${r.pick(['127', '128', '255', '256', '-1', '-129', '32767', '65535', '2147483647', '4294967295', '9223372036854775807'])};`);
      emit(`print(to_string(${c} as ${to}));`);
    } else if (k === 21) {
      // Shifts at the top of the width.
      const [ty] = r.pick(INTS);
      const bits = Number(/\d+/.exec(ty)[0]);
      const sh = p.name('sh');
      emit(`let ${sh}: ${ty} = 1;`);
      emit(`print(to_string(${sh} << ${r.pick([bits - 1, bits - 2, 0, 1])}));`);
      emit(`print(to_string(${sh} >> ${r.pick([bits - 1, 0, 1])}));`);
    } else if (k === 22) {
      const u = p.name('u');
      emit(`let ${u}: string = ${JSON.stringify(r.pick(['héllo ß', '🎉🎈', 'ÆØÅ', 'a\u{1F600}b', 'İstanbul']))};`);
      emit(`print(to_string(string::char_len(${u})));`);
      emit(`print(string::to_upper(${u}));`);
      emit(`print(string::to_lower(${u}));`);
    } else if (k === 23) {
      const make = p.name('make'), add = p.name('add');
      emit(`let ${make} = |base: int32| { return |x: int32| x + base; };`);
      emit(`let ${add} = ${make}(${r.int(-9, 9)});`);
      emit(`print(to_string(${add}(${r.int(-9, 9)})));`);
    } else if (k === 24) {
      const c = p.name('i');
      emit(`var ${c}: int32 = 0;`);
      emit(`while ${c} < 10 {`);
      emit(`  ${c} = ${c} + 1;`);
      emit('  if ' + c + ' == 3 { continue; }');
      emit('  if ' + c + ' > 6 { break; }');
      emit(`  print(to_string(${c}));`);
      emit('}');
    } else if (k === 25) {
      const b = p.name('b');
      emit(`let ${b}: bool = ${genExpr(r, 'bool', vars, 1)};`);
      emit(`match ${b} {`);
      emit('  true => { print("t"); }');
      emit('  false => { print("f"); }');
      emit('}');
    } else if (k === 26) {
      // An error value passed around as a value: bound out of a match arm, stored in a
      // variable, and fed to the core:: error natives. This is the shape the js backend
      // once crashed on.
      const rv = p.name('res');
      emit(`let ${rv} = string::parse_int(${JSON.stringify(r.pick(['42', 'x7', '-3', 'abc', '']))});`);
      emit(`match ${rv} {`);
      emit('  Result::Ok(n) => { print(to_string(n)); }');
      emit('  Result::Err(e) => {');
      emit('    print(e.code);');
      emit('    print(e.message);');
      emit('    print(core::error_code(e));');
      emit('    print(core::error_message(e));');
      emit('    print(core::type_name(e));');
      const es = p.name('es');
      emit(`    let ${es} = e;`);
      emit(`    print(core::error_message(${es}));`);
      emit('  }');
      emit('}');
    } else if (k === 27) {
      // A Result built with the constructor syntax rather than returned by a std native,
      // then queried with the core:: Result natives and with match. The natives and match
      // must see the same value.
      const rv = p.name('rl');
      if (r.chance(0.5)) {
        emit(`let ${rv}: Result<int64> = Result::Ok(${r.int(-9, 9)});`);
        emit(`print(to_string(core::is_ok(${rv})));`);
        emit(`print(to_string(core::unwrap_or(${rv}, -1)));`);
      } else {
        const se = p.name('se');
        emit(`let ${se} = StdError { code: "gen::made", message: "made by the generator" };`);
        emit(`let ${rv}: Result<int64> = Result::Err(${se});`);
        emit(`print(to_string(core::is_err(${rv})));`);
      }
      emit(`match ${rv} {`);
      emit('  Result::Ok(n) => { print(to_string(n)); }');
      emit('  Result::Err(e) => { print(e.code); }');
      emit('}');
    } else if (k === 28) {
      // core::type_name across the kinds: the documented spellings carry the kind prefix
      // (struct:P, enum:E, vec, int).
      emit(`print(core::type_name(${r.int(-9, 9)}));`);
      if (has('struct Pair')) emit('print(core::type_name(Pair { a: 1, b: 2 }));');
      if (has('enum Tag')) emit('print(core::type_name(Tag::Num(1)));');
      const tv = p.name('tnv');
      emit(`var ${tv}: Vec<int64> = Vec::new();`);
      emit(`print(core::type_name(${tv}));`);
    } else if (k === 29 && has('fn read_num')) {
      // The tutorial's failure shape: ? inside a helper, then the Result used as a value
      // rather than only matched on.
      emit(`match read_num(${JSON.stringify(r.pick(['21', 'x', '0', '7q']))}) {`);
      emit('  Result::Ok(n) => { print(to_string(n)); }');
      emit('  Result::Err(e) => { print("error " + core::error_message(e)); }');
      emit('}');
      if (r.chance(0.5)) {
        emit('print(to_string(core::is_ok(read_num("5"))));');
        emit(`print(core::error_message(read_num(${JSON.stringify(r.pick(['5', 'q']))})));`);
      }
    } else {
      emit(`print(to_string(${genExpr(r, 'int32', vars, 2)}));`);
    }
  }
  return p;
}

// ---------------------------------------------------------------- runners

export function runOnce(tree, file, outDir, timeout) {
  const cli = join(tree, 'bin/ruu.js');
  const interp = spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8', timeout, maxBuffer: 16 << 20 });
  const build = spawnSync(process.execPath, [cli, 'build', file, '--backend=js', '--out=' + outDir], { encoding: 'utf8', timeout, maxBuffer: 16 << 20 });
  const res = {
    interp: pack(interp),
    build: pack(build),
    compiled: null,
    entry: null,
  };
  if (build.status === 0) {
    const files = existsSync(outDir) ? readdirSync(outDir).filter((f) => f.endsWith('.mjs') && f !== 'ruu-runtime.mjs') : [];
    const entry = files.includes('program.mjs') ? 'program.mjs' : files[0];
    if (entry) {
      res.entry = entry;
      const run = spawnSync(process.execPath, [join(outDir, entry)], { encoding: 'utf8', timeout, maxBuffer: 16 << 20 });
      res.compiled = pack(run);
    }
  }
  return res;
}

function pack(r) {
  const timedOut = !!(r.error && (r.error.code === 'ETIMEDOUT' || r.signal));
  return {
    stdout: r.stdout ?? '',
    stderr: (r.stderr ?? '').split(tmpdir()).join('<tmp>'),
    status: r.status,
    timedOut,
    error: r.error ? String(r.error.message || r.error.code) : null,
  };
}

// Locations differ in the last two numbers when a backend keeps the line but not the column.
const stripLoc = (s) => s.replace(/:\d+:\d+:/g, ':<loc>:').replace(/:\d+:/g, ':<loc>:');

// THE PATH IS NOT PART OF THE CLAIM, and it is not even stable: the interpreter prints a warning
// against the path it was given - absolute, and a fresh temp directory on every run - while a runtime
// error prints the bare filename. Two runs of the SAME backend therefore disagree on raw stderr text.
const bare = (line) => line.replace(/(?:\S*\/)?([\w.\-+@]+\.ruu)/g, '$1');

// A WARNING IS A DIFFERENT CHANNEL FROM A RUNTIME ERROR, and it belongs to the front end: the
// interpreter prints the front end's warnings during the run, and a compiled program cannot, because
// its compilation already happened and `ruu build` printed them then. So stderr is compared WITHOUT
// the warning blocks, and the warnings are compared as a SET against what `ruu check` says about the
// same program - two claims, two comparisons. Dropping the channel instead would hide a warning that
// one path emits and the other does not, which is the class the four seeds of 31 December belonged to
// and the reason those four read as findings for two weeks.
const WARNING_BLOCK = /warning\[E\d+\]/;
export function stripWarnings(s) {
  const out = [];
  let skip = 0;
  for (const line of String(s || '').split('\n')) {
    if (WARNING_BLOCK.test(line)) { skip = 3; continue; } // the warning line, its gutter, the source, the caret
    if (skip) { skip -= 1; continue; }
    out.push(bare(line));
  }
  return out.filter((l) => l.trim()).join('\n');
}

// The warnings a backend said, as a comparable set: location (bare name) plus code plus sentence.
export function warningSet(s) {
  const set = [];
  for (const line of String(s || '').split('\n')) {
    const m = /(\S+\.ruu:\d+:\d+): (warning\[E\d+\]: .*)$/.exec(line);
    if (m) set.push(bare(m[1]) + ' ' + m[2]);
  }
  return set.sort();
}

// The first line pair that differs is the failure signature. Two programs that fail on the
// same line pair are the same bug for reporting purposes, however different the rest of the
// program is.
function firstDiff(x, y) {
  const xl = x.split('\n');
  const yl = y.split('\n');
  for (let i = 0; i < Math.max(xl.length, yl.length); i++) {
    if (xl[i] !== yl[i]) return `${xl[i] ?? '<eof>'} || ${yl[i] ?? '<eof>'}`;
  }
  return '';
}

export function signature(diff, res) {
  const a = res.interp;
  const b = res.compiled || { stdout: '', stderr: res.build.stderr || '' };
  if (diff.klass === 'stdout') return 'stdout|' + firstDiff(a.stdout, b.stdout);
  if (diff.klass === 'stderr' || diff.klass === 'stderr-location') return diff.klass + '|' + firstDiff(a.stderr, b.stderr);
  return diff.klass + '|' + diff.detail;
}

// Compares one program. Returns null when the two sides agree, or {klass, detail}.
export function compare(res) {
  const a = res.interp;
  if (a.timedOut) return { klass: 'timeout', detail: 'the interpreter did not finish' };
  if (res.build.timedOut) return { klass: 'timeout', detail: 'ruu build did not finish' };
  if (res.build.status !== 0) {
    // A refusal is only interesting if it is not a located E-BACKEND diagnostic.
    if (/E-BACKEND/.test(res.build.stderr)) return { klass: 'refused', detail: res.build.stderr.split('\n')[0] };
    return { klass: 'build-failed', detail: res.build.stderr.split('\n').slice(0, 3).join(' | ') };
  }
  const b = res.compiled;
  if (!b) return { klass: 'build-failed', detail: 'build succeeded but wrote no program' };
  if (b.timedOut) return { klass: 'timeout', detail: 'the compiled program did not finish' };
  if (a.stdout !== b.stdout) return { klass: 'stdout', detail: `${a.stdout.length} vs ${b.stdout.length} bytes` };
  if (a.status !== b.status) return { klass: 'status', detail: `${a.status} vs ${b.status}` };
  // THE RUNTIME ERROR IS COMPARED, THE FRONT END'S WARNINGS ARE NOT PART OF IT: the interpreter prints
  // them at run time and the compiled path printed them at build time, so their presence on one side
  // and not the other is not a divergence about the program.
  const aErr = stripWarnings(a.stderr);
  const bErr = stripWarnings(b.stderr);
  if (aErr !== bErr) {
    if (stripLoc(aErr) === stripLoc(bErr)) return { klass: 'stderr-location', detail: 'only file:line:col differs' };
    return { klass: 'stderr', detail: 'text differs' };
  }
  // AND THE WARNINGS ARE STILL A CLAIM: the set the interpreter printed during the run has to be the
  // set the front end prints for the same program, or one path is emitting a diagnostic the other
  // swallows - which is a real finding and the one dropping the channel would have hidden. Absent when
  // the caller did not pass a check reading (the shrinker compares signatures, not channels).
  if (res.checkStderr !== undefined) {
    const fromRun = warningSet(a.stderr);
    const fromCheck = warningSet(res.checkStderr);
    if (fromRun.join('\n') !== fromCheck.join('\n')) {
      return {
        klass: 'warning-set',
        detail: `${fromRun.length} warning(s) at run time against ${fromCheck.length} from check: ${firstDiff(fromRun.join('\n'), fromCheck.join('\n'))}`,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------- shrinker

// Removes lines while the same failure signature survives. Matching the signature rather
// than the class keeps the repro on the bug that was reported when the program happens to
// trip two, and it is what makes the repro minimal: a program can carry many lines the
// difference does not need.
//
// Deletion works in blocks, largest first: at each block size every position is tried until
// nothing more comes out, then the block halves, so the last pass is single lines. A removal
// that breaks the syntax lands in another class, so it is never kept.
// A BUDGET, BECAUSE THE SHRINKER IS THE CLOCK. One seed costs about 1.5 s without shrinking and more
// than 110 s with it, so a count cap does not bound this lane's runtime: a single pathological shrink
// can eat a whole job's margin and cancel it at its cap, which is the failure the count cut was meant
// to end arriving by a different door. When the budget runs out the finding is reported AS SHRUNK AS
// FAR AS ALLOWED - with the program it had reached - rather than dropped, because a large repro that
// reproduces is still a repro.
function shrink(tree, text, sig0, timeout, workDir, budgetMs = 0) {
  const startedAt = Date.now();
  const overBudget = () => budgetMs > 0 && Date.now() - startedAt >= budgetMs;
  let exhausted = false;
  let best = text;
  let block = Math.max(1, Math.floor(text.split('\n').length / 2));
  while (block >= 1) {
    let changed = false;
    let lines = best.split('\n');
    let i = 0;
    while (i < lines.length) {
      if (overBudget()) { exhausted = true; break; }
      const candidate = lines.slice(0, i).concat(lines.slice(i + block)).join('\n');
      if (!candidate.trim()) { i += 1; continue; }
      const file = join(workDir, 'shrink.ruu');
      writeFileSync(file, candidate);
      const out = join(workDir, 'shrink-build');
      rmSync(out, { recursive: true, force: true });
      const res = runOnce(tree, file, out, timeout);
      const got = compare(res);
      if (got && signature(got, res) === sig0) {
        best = candidate;
        lines = best.split('\n');
        changed = true;
      } else {
        i += 1;
      }
    }
    if (exhausted) break;
    if (!changed) block = Math.floor(block / 2);
  }
  return { text: best, exhausted, ms: Date.now() - startedAt, budgetMs };
}

// ---------------------------------------------------------------- probe

// Checks which constructs the backend accepts today, so the generator can be grown
// deliberately rather than by guessing.
const PROBES = {
  'int arithmetic': 'fn main() { let a: int32 = 2; print(to_string(a * 3)); }',
  'all int widths': 'fn main() { let a: int8 = 1; let b: uint64 = 2; print(to_string(a + 1)); print(to_string(b + 1)); }',
  'int cast narrows': 'fn main() { let a: int32 = 200; print(to_string(a as int8)); }',
  'int cast widens': 'fn main() { let a: int32 = -2; print(to_string(a as int64)); }',
  'uint cast from signed': 'fn main() { let a: int32 = -2; print(to_string(a as uint32)); }',
  'shifts': 'fn main() { let a: int32 = 5; print(to_string(a << 2)); print(to_string(a >> 1)); }',
  'min / -1': 'fn main() { print(to_string(-128 as int8 / -1)); }',
  'decimal': 'fn main() { let d: decimal = 1.25d; print(to_string(d * 2.00d)); }',
  'div_round': 'fn main() { let d: decimal = 1.25d; print(to_string(div_round(d, 3.00d, 2, "half_up"))); }',
  'money': 'fn main() { let m: money = 1.50d; print(to_string(m + 2.25d)); }',
  'money * decimal': 'fn main() { let m: money = 10.00d; let r: decimal = 0.35d; print(to_string(m * r)); }',
  'struct + method': 'struct P { a: int32 }\nimpl P { fn get(&self) -> int32 { return self.a; } }\nfn main() { let p = P { a: 3 }; print(to_string(p.get())); }',
  'struct invariant': 'struct P { a: int32, invariant a >= 0 }\nfn main() { let p = P { a: 1 }; print(to_string(p.a)); }',
  'field write + invariant': 'struct P { a: int32, invariant a >= 0 }\nfn main() { var p = P { a: 1 }; p.a = 5; print(to_string(p.a)); }',
  'enum + match': 'enum E { A, B(int32) }\nfn main() { let e = E::B(4); match e { E::A => { print("a"); } E::B(n) => { print(to_string(n)); } } }',
  'tuple': 'fn main() { let t = (1, "s"); print(to_string(t.0)); print(t.1); }',
  'array': 'fn main() { let a: [int32; 3] = [1, 2, 3]; print(to_string(a[1])); }',
  'array variable index': 'fn main() { let a: [int32; 3] = [1, 2, 3]; let i: uint32 = 1; print(to_string(a[i])); }',
  'vec': 'fn main() { var v: Vec<int32> = Vec::new(); v.push(1); print(to_string(v.len())); print(to_string(v.get(0) ?? -1)); }',
  'for over vec': 'fn main() { var v: Vec<int32> = Vec::new(); v.push(1); v.push(2); for x in v { print(to_string(x)); } }',
  'reference': 'fn main() { let a: int32 = 1; let r: &int32 = &a; print(to_string(*r)); }',
  'mut reference + method': 'struct P { a: int32 }\nimpl P { fn bump(&mut self, by: int32) { self.a = self.a + by; } }\nfn main() { var p = P { a: 1 }; let q: &mut P = &mut p; q.bump(2); print(to_string(p.a)); }',
  'closure': 'fn main() { let f = |a: int32| a + 1; print(to_string(f(1))); }',
  'contracts': 'fn f(x: int32) -> int32\nrequire x > 0\nensure result >= x\n{\n  return x + 1;\n}\nfn main() { print(to_string(f(1))); }',
  'old()': 'fn f(x: int32) -> int32\nrequire x > 0\nensure result >= old(x)\n{\n  return x + 1;\n}\nfn main() { print(to_string(f(1))); }',
  'string native': 'fn main() { print(string::to_upper("ab")); print(to_string(string::char_len("abc"))); }',
  'collections native': 'fn main() { var v: Vec<int64> = Vec::new(); v.push(2); v.push(1); let s = collections::sort_int(v); print(to_string(collections::len(&s))); }',
  'math native': 'fn main() { print(to_string(math::min_int(2, 3))); }',
  'while': 'fn main() { var i: int32 = 0; while i < 3 { i = i + 1; print(to_string(i)); } }',
  'if/else': 'fn main() { if 1 < 2 { print("y"); } else { print("n"); } }',
  'trap (division by zero)': 'fn main() { let z: int32 = 0; print(to_string(1 / z)); }',
  'trap (index)': 'fn main() { let a: [int32; 2] = [1, 2]; let i: uint32 = 3; print(to_string(a[i])); }',
  'trap (precondition)': 'fn f(x: int32) -> int32\nrequire x > 0\n{\n  return x;\n}\nfn main() { print(to_string(f(-1))); }',
  'trap (invariant)': 'struct P { a: int32, invariant a >= 0 }\nfn main() { var p = P { a: 1 }; p.a = -1; print(to_string(p.a)); }',
  'error value from match arm': 'fn main() { match string::parse_int("x") { Result::Ok(n) => { print(to_string(n)); } Result::Err(e) => { print(core::error_message(e)); print(e.code); } } }',
  'core::type_name': 'fn main() { print(core::type_name(5)); }',
  'Result literal + match': 'fn main() { let r: Result<int64> = Result::Ok(3); match r { Result::Ok(n) => { print(to_string(n)); } Result::Err(e) => { print(e.code); } } }',
  'Result literal + is_ok': 'fn main() { let r: Result<int64> = Result::Ok(3); print(to_string(core::is_ok(r))); }',
  '? operator': 'fn f(t: string) -> Result<int64> { let n = string::parse_int(t)?; return Result::Ok(n); }\nfn main() { match f("3") { Result::Ok(n) => { print(to_string(n)); } Result::Err(e) => { print(e.code); } } }',
  'shield': 'fn main() { shield let s = crypto::random_secret(8); print(to_string(crypto::secret_len(s))); }',
  'json native': 'fn main() { print(json::kind(json::int(1))); }',
};

function probe(tree, timeout) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-probe-'));
  const rows = [];
  try {
    for (const [name, src] of Object.entries(PROBES)) {
      const file = join(dir, 'p.ruu');
      writeFileSync(file, src + '\n');
      const out = join(dir, 'b');
      rmSync(out, { recursive: true, force: true });
      const res = runOnce(tree, file, out, timeout);
      const verdict = res.build.status === 0 ? 'compiles' : (/E-BACKEND/.test(res.build.stderr) ? 'refused' : 'build error');
      rows.push({ name, verdict, interp: res.interp.status, detail: res.build.status === 0 ? '' : (res.build.stderr.split('\n')[0] || '') });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  for (const r of rows) console.log(`${r.verdict.padEnd(12)} interp=${r.interp}  ${r.name}${r.detail ? '  <- ' + r.detail : ''}`);
}

// ---------------------------------------------------------------- main

const invokedDirectly = process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href;

if (invokedDirectly) {
  const opts = parseArgs(process.argv.slice(2));
  const tree = process.cwd();

  if (opts.probe) {
    probe(tree, opts.timeout);
    process.exit(0);
  }

  mkdirSync(opts.out, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), 'ruu-fuzz-'));
  const counts = new Map();
  const seen = new Map();
  let findings = 0;
  let duplicates = 0;
  let invalid = 0;
  const invalidSamples = [];
  const started = Date.now();

  for (let i = 0; i < opts.count; i++) {
    const seed = opts.seed + i;
    const r = new Rand(seed);
    const prog = genProgram(r, opts);
    const text = prog.text();
    const file = join(work, `case-${seed}.ruu`);
    const out = join(work, `case-${seed}-build`);
    writeFileSync(file, text);
    // A program the front end rejects is the generator's bug, not a finding: count it and move
    // on, so a hunt is never a list of my own mistakes.
    const chk = spawnSync(process.execPath, [join(tree, 'bin/ruu.js'), 'check', file], { encoding: 'utf8', timeout: opts.timeout });
    if (chk.status !== 0) {
      invalid += 1;
      if (invalidSamples.length < 5) invalidSamples.push({ seed, diag: (chk.stderr || '').split('\n')[0] });
      continue;
    }
    const res = runOnce(tree, file, out, opts.timeout);
    // THE FRONT END'S READING, BESIDE THE RUN'S. compare() uses it to hold the warning SET to equality;
    // without it a warning one path emits and the other swallows would be invisible.
    res.checkStderr = chk.stderr;
    const diff = compare(res);
    if (!diff) { rmSync(out, { recursive: true, force: true }); continue; }
    counts.set(diff.klass, (counts.get(diff.klass) || 0) + 1);
    if (diff.klass === 'refused') { rmSync(out, { recursive: true, force: true }); continue; }
    const sig = signature(diff, res);
    if (seen.has(sig)) {
      duplicates += 1;
      rmSync(out, { recursive: true, force: true });
      continue;
    }
    seen.set(sig, seed);
    findings += 1;
    // --no-shrink records the whole program: shrinking is the expensive part, and a seed
    // re-runs the same program later, so a hunt and its minimization can be split.
    const shrunk = opts.shrink ? shrink(tree, text, sig, opts.timeout, work, opts.shrinkBudgetMs) : null;
    const minimal = shrunk ? shrunk.text : text;
    // The recorded outputs must belong to the program in the report: re-run the minimal
    // program rather than keeping the unshrunk program's outputs.
    let finalRes = res;
    if (minimal !== text) {
      writeFileSync(file, minimal);
      rmSync(out, { recursive: true, force: true });
      finalRes = runOnce(tree, file, out, opts.timeout);
    }
    const dir = join(opts.out, `${diff.klass}-seed${seed}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'program.ruu'), minimal);
    writeFileSync(join(dir, 'interp.stdout'), finalRes.interp.stdout);
    writeFileSync(join(dir, 'interp.stderr'), finalRes.interp.stderr);
    writeFileSync(join(dir, 'compiled.stdout'), finalRes.compiled ? finalRes.compiled.stdout : '(not built)\n');
    writeFileSync(join(dir, 'compiled.stderr'), finalRes.compiled ? finalRes.compiled.stderr : (finalRes.build.stderr || ''));
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({
      seed, klass: diff.klass, detail: diff.detail,
      interp: { status: finalRes.interp.status, timedOut: finalRes.interp.timedOut },
      compiled: finalRes.compiled ? { status: finalRes.compiled.status, timedOut: finalRes.compiled.timedOut } : null,
      build: { status: finalRes.build.status },
      repro: `node bin/ruu.js run ${join(dir, 'program.ruu')}`,
      reproJs: `node bin/ruu.js build ${join(dir, 'program.ruu')} --backend=js --out=/tmp/fz && node /tmp/fz/program.mjs`,
      // Null when --no-shrink recorded the whole program; otherwise how long it took and whether the
      // budget stopped it, so a reader knows a large repro is large because the clock ran out.
      shrink: shrunk ? { ms: shrunk.ms, budgetMs: shrunk.budgetMs, exhausted: shrunk.exhausted } : null,
    }, null, 2) + '\n');
    const shrinkNote = shrunk && shrunk.exhausted ? `  [shrunk as far as the ${shrunk.budgetMs} ms budget allowed]` : '';
    console.log(`${diff.klass}  seed=${seed}  ${diff.detail}  -> ${dir}${shrinkNote}`);
    rmSync(out, { recursive: true, force: true });
  }

  rmSync(work, { recursive: true, force: true });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log('answer: the "N programs, Ss, I rejected, D duplicates" line below; the invalid-seed list and the per-class table above it are detail');
  // THE ANSWER IS THE LAST NUMBER IN BOTH STATES. This used to print the summary first, then the
  // per-class count table, whose last row is a class count that looks like a total - so a run that
  // FOUND something ended on a table row and a run that found nothing ended on the word "no
  // differences". The detail now prints first and the summary last: the bottom number is the summary
  // when there are findings, and the bottom line is a word when there are none.
  for (const s of invalidSamples) console.log(`  invalid seed=${s.seed}: ${s.diag}`);
  for (const [k, v] of [...counts].sort()) console.log(`  ${k.padEnd(16)} ${v}`);
  console.log(`\n${opts.count} programs, ${secs}s, ${invalid} rejected by the front end (generator bugs), ${duplicates} duplicate findings`);
  if (!counts.size) console.log('  no differences');
  process.exit(findings ? 1 : 0);
}
