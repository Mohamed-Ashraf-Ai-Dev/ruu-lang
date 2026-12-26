// A seeded generator of Ruu programs with a known answer.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Every program is built from independent units. A unit is a function body plus the top-level
// declarations it needs, and the generator computes what that unit must print from the language
// reference (tools/indep/model.mjs), not from any backend. So a run has three opinions: the
// model, the interpreter, and each compiled backend. The generator never consults the compiler,
// so a program that the front end rejects is a finding about the generator's own mistake or
// about the language, and the runner reports it as `invalid` rather than hiding it.
//
// Determinism: program N depends only on seed N (`mulberry32`), so `--seed S --count 1`
// regenerates exactly the program a finding came from.
//
// Units are also the shrinker's unit of work: dropping a unit cannot break another one, because
// no unit reads another unit's names.

import * as M from './model.mjs';

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ri = (rng, n) => Math.floor(rng() * n);
const pick = (rng, xs) => xs[ri(rng, xs.length)];
const chance = (rng, p) => rng() < p;
// Bounds may be BigInt or Number, and mixing the two here threw inside four units, which the
// drop reporter turned from a silent 9% of draws into a named bug.
const int = (rng, lo, hi) => {
  const L = BigInt(lo), H = BigInt(hi);
  const n = BigInt(Math.floor(rng() * (Number(H - L) + 1)));
  return L + n;
};

const printInt = (e) => `print(to_string(${e}));`;
const printBool = (e) => `print(to_string(${e}));`;
const printStr = (e) => `print(${e});`;

// ---------------------------------------------------------------------------------------------
// expression trees over int64, with the value computed by the model
// ---------------------------------------------------------------------------------------------
function intExpr(rng, depth, leaves) {
  if (depth <= 0 || chance(rng, 0.3)) {
    if (leaves.length && chance(rng, 0.6)) return pick(rng, leaves);
    const v = int(rng, -30, 30);
    // A bare literal is an int32, and mixing it with an int64 leaf is E0201: "operator '-'
    // cannot be applied to int32 and int64". Emitting the cast keeps every leaf int64.
    return { src: `(${v} as int64)`, val: v };
  }
  const op = pick(rng, ['+', '-', '*', '+', '-']);
  const l = intExpr(rng, depth - 1, leaves);
  const r = intExpr(rng, depth - 1, leaves);
  let val;
  try {
    val = op === '+' ? M.add(l.val, r.val) : op === '-' ? M.sub(l.val, r.val) : M.mul(l.val, r.val);
  } catch {
    return l; // never generate a trap here: the trap units do that on purpose
  }
  // Parenthesized only where the grammar needs it. Wrapping every node - which is what this did
  // until the compiler-mutation column showed the cost - makes the corpus blind to precedence and
  // associativity: `*` could bind like `+` and not one fixture would notice. The parentheses now
  // come from the documented table, so the shape the compiler has to parse is the shape the
  // reference documents, and a disagreement is the compiler's to answer for.
  return { src: `${child(l, op, 'l')} ${op} ${child(r, op, 'r')}`, val, prec: PREC[op] };
}

// The documented binary precedence, for the three operators this generator emits. Higher binds
// tighter; all three are left-associative.
const PREC = { '+': 1, '-': 1, '*': 2 };

// A child needs its own parentheses when it binds looser than its parent, and on the right of a
// left-associative operator when it binds equally: `a - (b - c)` is not `a - b - c`. `a + (b + c)`
// is the same number as `a + b + c`, but it is emitted with parentheses anyway rather than relying
// on that, so the generator never depends on an arithmetic identity to stay correct.
function child(node, parentOp, side) {
  const p = node.prec ?? 3;
  const need = side === 'l' ? p < PREC[parentOp] : p <= PREC[parentOp];
  return need ? `(${node.src})` : node.src;
}

// ---------------------------------------------------------------------------------------------
// units. Each returns {decls, body, lines, trap?}
// ---------------------------------------------------------------------------------------------

function unitArith(rng, uid) {
  const leaves = [];
  const body = [];
  const lines = [];
  const decls = [];
  const n = 2 + ri(rng, 3);
  for (let i = 0; i < n; i++) {
    const v = int(rng, -500, 500);
    body.push(`let v${i}: int64 = ${v};`);
    leaves.push({ src: `v${i}`, val: v });
  }
  const e = intExpr(rng, 1 + ri(rng, 3), leaves);
  body.push(printInt(e.src));
  lines.push(e.val.toString());
  // A second expression whose value the constant folder cannot know. The first one is all literals,
  // so the folder computes it at compile time and the backend never sees an add: a mutation that
  // breaks int addition in codegen reddened 0 of 10 js fixtures because of exactly that. A runtime
  // parse is opaque to the folder, so this expression survives to the backend and the add is really
  // executed there. Both lines stay: the folded one tests the folder, the runtime one tests codegen,
  // and dropping either would answer only one of the two questions.
  // A call through a helper whose body is not a literal: the folder folds literal arithmetic, and a
  // parameter is not a literal, so the add in the expression below survives to the backend. The
  // first attempt used string::parse_int, which is opaque too but needs the enclosing function to
  // return a Result, and the unit functions return () - it failed to check, which the run said
  // loudly rather than silently.
  decls.push('fn opaque0(x: int64) -> int64 { return x; }');
  body.push('let r0: int64 = opaque0(7);');
  const rt = { src: 'r0', val: 7n };
  let e2 = intExpr(rng, 1 + ri(rng, 2), [...leaves, rt]);
  if (!e2.src.includes('r0')) e2 = { src: `${child(e2, '+', 'l')} + r0`, val: M.add(e2.val, 7n), prec: PREC['+'] };
  body.push(printInt(e2.src));
  lines.push(e2.val.toString());
  // one widening cast, which must not change the value
  const w = int(rng, -1000, 1000);
  body.push(`let w: int16 = ${w};`);
  body.push(printInt(`(w as int64) * 2`));
  lines.push(M.mul(w, 2n).toString());
  return { decls, body, lines };
}

function unitU64(rng, uid) {
  const body = [];
  const lines = [];
  const a = int(rng, 0, 5000);
  const b = int(rng, 1, 97);
  body.push(`let a: uint64 = ${a};`);
  body.push(`let b: uint64 = ${b};`);
  body.push(printInt('a * b'));
  lines.push(M.mul(a, b).toString());
  body.push(printInt('a / b'));
  lines.push(M.div(a, b).toString());
  body.push(printInt('a % b'));
  lines.push(M.rem(a, b).toString());
  body.push(printInt('(a as int64) - (b as int64)'));
  lines.push((a - b).toString());
  return { decls: [], body, lines };
}

function unitBool(rng, uid) {
  const body = [];
  const lines = [];
  const a = int(rng, -50, 50);
  const b = int(rng, -50, 50);
  body.push(`let a: int64 = ${a};`);
  body.push(`let b: int64 = ${b};`);
  const cmp = pick(rng, ['<', '<=', '>', '>=', '==', '!=']);
  const val = { '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b, '==': a === b, '!=': a !== b }[cmp];
  body.push(printBool(`a ${cmp} b`));
  lines.push(String(val));
  const conj = pick(rng, ['&&', '||']);
  const other = chance(rng, 0.5);
  const val2 = conj === '&&' ? (val && other) : (val || other);
  body.push(printBool(`(a ${cmp} b) ${conj} ${other}`));
  lines.push(String(val2));
  body.push(printBool(`!(a ${cmp} b)`));
  lines.push(String(!val));
  return { decls: [], body, lines };
}

const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'Ruu', 'Lang'];
const SPACED = ['  trim me  ', '\ttabbed\t', ' x ', 'plain'];

function unitStr(rng, uid) {
  const body = [];
  const lines = [];
  const w = pick(rng, WORDS);
  const s = pick(rng, SPACED);
  body.push(`let w: string = ${JSON.stringify(w)};`);
  body.push(`let s: string = ${JSON.stringify(s)};`);
  const which = ri(rng, 6);
  if (which === 0) {
    body.push(printStr('w + "!"'));
    lines.push(w + '!');
    body.push(printInt(`string::byte_len(w + "!")`));
    lines.push(String(w.length + 1));
  } else if (which === 1) {
    body.push(printStr(`string::to_upper(${JSON.stringify(w)})`));
    lines.push(w.toUpperCase());
    body.push(printStr(`string::to_lower(${JSON.stringify(w)})`));
    lines.push(w.toLowerCase());
  } else if (which === 2) {
    body.push(printStr('string::trim(s)'));
    lines.push(s.trim());
    body.push(printInt('string::byte_len(string::trim(s))'));
    lines.push(String(s.trim().length));
  } else if (which === 3) {
    const from = w.slice(0, 2);
    body.push(printInt(`string::count(${JSON.stringify(w)}, ${JSON.stringify(from)})`));
    lines.push(String(w.split(from).length - 1));
    body.push(printBool(`string::contains(${JSON.stringify(w)}, ${JSON.stringify(from)})`));
    lines.push(String(w.includes(from)));
    body.push(printBool(`string::starts_with(${JSON.stringify(w)}, ${JSON.stringify(from)})`));
    lines.push(String(w.startsWith(from)));
    body.push(printBool(`string::ends_with(${JSON.stringify(w)}, ${JSON.stringify(w.slice(-1))})`));
    lines.push('true');
  } else if (which === 4) {
    body.push(printStr(`string::replace_all(${JSON.stringify(w)}, "a", "A")`));
    lines.push(w.split('a').join('A'));
    body.push(printStr(`string::reverse(${JSON.stringify(w)})`));
    lines.push([...w].reverse().join(''));
  } else {
    const n = ri(rng, 3);
    body.push(printStr(`string::repeat(${JSON.stringify(w)}, ${n})`));
    lines.push(w.repeat(n));
    body.push(printInt(`string::char_len(${JSON.stringify(w)})`));
    lines.push(String(w.length));
    body.push(printBool(`string::is_empty("")`));
    lines.push('true');
  }
  return { decls: [], body, lines };
}

function unitDec(rng, uid) {
  const body = [];
  const lines = [];
  const mk = (scale) => {
    const whole = int(rng, 0, 200);
    const frac = scale === 0 ? 0n : int(rng, 0, Number(10n ** BigInt(scale)) - 1);
    return { v: whole * 10n ** BigInt(scale) + frac, s: scale };
  };
  const a = mk(pick(rng, [1, 2, 2, 3]));
  const b = mk(pick(rng, [1, 2]));
  body.push(`let a: decimal = ${M.decLiteral(a)};`);
  body.push(`let b: decimal = ${M.decLiteral(b)};`);
  const sum = M.decAdd(a, b);
  body.push(printInt('a + b'));
  lines.push(M.decToString(sum));
  const diff = M.decSub(a, b);
  body.push(printInt('a - b'));
  lines.push(M.decToString(diff));
  const prod = M.decMul(a, b);
  body.push(printInt('a * b'));
  lines.push(M.decToString(prod));
  const scale = ri(rng, 3);
  const mode = pick(rng, M.ROUNDING_MODES);
  const bv = b.v === 0n ? { v: 3n, s: b.s } : b;
  if (bv !== b) body.push(`let d: decimal = ${M.decLiteral(bv)};`);
  const q = M.divRound(a, bv, scale, mode);
  body.push(printInt(`div_round(a, ${bv === b ? 'b' : 'd'}, ${scale}, "${mode}")`));
  lines.push(M.decToString(q));
  return { decls: [], body, lines };
}

function unitMoney(rng, uid) {
  const body = [];
  const lines = [];
  const amount = { v: int(rng, 100, 90000), s: 2 };
  const extra = { v: int(rng, 1, 5000), s: 2 };
  const qty = int(rng, 1, 5);
  body.push(`let m: money = ${M.decLiteral(amount)};`);
  body.push(`let e: money = ${M.decLiteral(extra)};`);
  body.push(printInt('m + e'));
  lines.push(M.decToString(M.decAdd(amount, extra)));
  body.push(printInt('m - e'));
  lines.push(M.decToString(M.decSub(amount, extra)));
  body.push(printInt(`m * ${qty}d`));
  lines.push(M.decToString(M.decMul(amount, { v: qty, s: 0 })));
  return { decls: [], body, lines };
}

function unitVec(rng, uid) {
  const body = [];
  const lines = [];
  const start = Array.from({ length: 1 + ri(rng, 4) }, () => int(rng, -20, 20));
  const v = new M.MVec(start);
  body.push(`var v: Vec<int64> = Vec::new();`);
  for (const x of start) body.push(`v.push(${x});`);
  body.push(printInt('v.len()'));
  lines.push(v.len.toString());
  const pushN = int(rng, -20, 20);
  v.push(pushN);
  body.push(`v.push(${pushN});`);
  body.push(printInt('v.len()'));
  lines.push(v.len.toString());
  const idx = int(rng, 0, Number(v.len) - 1);
  body.push(printInt(`v[${idx}]`));
  lines.push(v.index(idx).toString());
  const absent = int(rng, 50, 99);
  body.push(printInt(`v.get(${absent}) ?? -1`));
  lines.push('-1');
  const setIdx = int(rng, 0, Number(v.len) - 1);
  const setVal = int(rng, -99, 99);
  v.set(setIdx, setVal);
  body.push(`v.set(${setIdx}, ${setVal});`);
  body.push(printInt('v.get(0) ?? -1'));
  lines.push(v.get(0n).toString());
  const popped = v.pop();
  body.push(printInt('v.pop() ?? -1'));
  lines.push(popped.toString());
  body.push(printInt('v.len()'));
  lines.push(v.len.toString());
  return { decls: [], body, lines };
}

function unitStruct(rng, uid) {
  const x = int(rng, -20, 20);
  const y = int(rng, -20, 20);
  const d = int(rng, -5, 5);
  const name = `P${uid}`;
  const decls = [
    `struct ${name} { x: int64, y: int64 }`,
    `impl ${name} {`,
    `  fn new(x: int64, y: int64) -> Self { return Self { x: x, y: y }; }`,
    `  fn sum(&self) -> int64 { return self.x + self.y; }`,
    `  fn bump(&mut self, d: int64) { self.x = self.x + d; }`,
    `}`,
  ];
  const body = [
    `var p = ${name}::new(${x}, ${y});`,
    printInt('p.sum()'),
    `p.bump(${d});`,
    printInt('p.sum()'),
  ];
  const lines = [M.add(x, y).toString(), M.add(M.add(x, d), y).toString()];
  return { decls, body, lines };
}

function unitEnum(rng, uid) {
  const body = [];
  const lines = [];
  const n = int(rng, 0, 12);
  const classify = `classify${uid}`;
  const decls = [
    `enum Shape${uid} { Circle(int64), Square(int64), Dot }`,
    `fn ${classify}(n: int64) -> string {`,
    `  return match n {`,
    `    0 => "zero",`,
    `    1 | 2 => "small",`,
    `    3..=9 => "medium",`,
    `    _ => "large",`,
    `  };`,
    `}`,
    `fn area${uid}(s: Shape${uid}) -> int64 {`,
    `  return match s {`,
    `    Shape${uid}::Circle(r) => 3 * r * r,`,
    `    Shape${uid}::Square(a) => a * a,`,
    `    Shape${uid}::Dot => 0,`,
    `  };`,
    `}`,
  ];
  body.push(printStr(`${classify}(${n})`));
  lines.push(n === 0n ? 'zero' : (n === 1n || n === 2n) ? 'small' : (n >= 3n && n <= 9n) ? 'medium' : 'large');
  const r = int(rng, 0, 9);
  body.push(printInt(`area${uid}(Shape${uid}::Circle(${r}))`));
  lines.push(M.mul(M.mul(3n, r), r).toString());
  const a = int(rng, 0, 9);
  body.push(printInt(`area${uid}(Shape${uid}::Square(${a}))`));
  lines.push(M.mul(a, a).toString());
  body.push(printInt(`area${uid}(Shape${uid}::Dot)`));
  lines.push('0');
  return { decls, body, lines };
}

function unitOpt(rng, uid) {
  const half = `half${uid}`;
  const decls = [
    `fn ${half}(n: int64) -> ?int64 {`,
    `  if n % 2 != 0 { return none; }`,
    `  return n / 2;`,
    `}`,
  ];
  const even = int(rng, -40, 40) * 2n;
  const odd = int(rng, -40, 40) * 2n + 1n;
  const body = [
    printInt(`${half}(${even}) ?? -999`),
    printInt(`${half}(${odd}) ?? -999`),
    printBool(`core::is_none(${half}(${odd}))`),
  ];
  const lines = [M.div(even, 2n).toString(), '-999', 'true'];
  return { decls, body, lines };
}

function unitResult(rng, uid) {
  const parse = `parse${uid}`;
  const twice = `twice${uid}`;
  const decls = [
    `fn ${parse}(s: string) -> Result<int64> {`,
    `  if s == "" { return core::err("empty", "the text is empty"); }`,
    `  return string::parse_int(s);`,
    `}`,
    `fn ${twice}(s: string) -> Result<int64> {`,
    `  let n = ${parse}(s)?;`,
    `  return core::ok(n * 2);`,
    `}`,
  ];
  const n = int(rng, 1, 500);
  const body = [
    `match ${twice}(${JSON.stringify(n.toString())}) {`,
    `  Ok(v) => { print(to_string(v)); }`,
    `  Err(e) => { print("err " + e.code); }`,
    `}`,
    `match ${twice}("") {`,
    `  Ok(v) => { print(to_string(v)); }`,
    `  Err(e) => { print("err " + e.code); }`,
    `}`,
    `match ${twice}("nope") {`,
    `  Ok(v) => { print(to_string(v)); }`,
    `  Err(e) => { print("err " + e.code); }`,
    `}`,
  ];
  const lines = [M.mul(n, 2n).toString(), 'err empty', 'err std::bad_number'];
  return { decls, body, lines };
}

function unitClosure(rng, uid) {
  const body = [];
  const lines = [];
  const base = int(rng, 1, 20);
  const delta = int(rng, 1, 10);
  body.push(`var n: int64 = ${base};`);
  body.push(`let add = |x: int64| x + n;`);
  body.push(`n = ${base + delta};`);
  body.push(printInt('add(1)'));
  lines.push((base + delta + 1n).toString());
  body.push(`var total: int64 = 0;`);
  body.push(`let acc = |x: int64| { total += x; };`);
  body.push(`acc(2);`);
  body.push(`acc(3);`);
  body.push(printInt('total'));
  lines.push('5');
  body.push(`let moved = move |x: int64| x + n;`);
  body.push(`n = ${base + delta + 100n};`);
  body.push(printInt('moved(1)'));
  lines.push((base + delta + 1n).toString());
  return { decls: [], body, lines };
}

function unitGeneric(rng, uid) {
  const a = int(rng, -50, 50);
  const b = int(rng, -50, 50);
  const body = [];
  const lines = [];
  const decls = [
    `fn largest${uid}<T>(a: T, b: T) -> T {`,
    `  if a > b { return a; }`,
    `  return b;`,
    `}`,
    `struct Pair${uid}<A, B> { first: A, second: B }`,
  ];
  body.push(printInt(`largest${uid}(${a}, ${b})`));
  lines.push((a > b ? a : b).toString());
  body.push(printStr(`largest${uid}("apple", "pear")`));
  lines.push('pear');
  body.push(`let p = Pair${uid} { first: ${a}, second: "x" };`);
  body.push(printInt('p.first'));
  lines.push(a.toString());
  body.push(printStr('p.second'));
  lines.push('x');
  return { decls, body, lines };
}

function unitLoop(rng, uid) {
  const n = int(rng, 3, 12);
  const body = [];
  const lines = [];
  body.push(`var i: int64 = 0;`);
  body.push(`var sum: int64 = 0;`);
  body.push(`while i < ${n} {`);
  body.push(`  i += 1;`);
  body.push(`  if i % 3 == 0 { continue; }`);
  body.push(`  sum += i;`);
  body.push(`}`);
  let sum = 0n;
  for (let k = 1n; k <= n; k++) if (k % 3n !== 0n) sum += k;
  body.push(printInt('sum'));
  lines.push(sum.toString());
  const m = int(rng, 1, 8);
  body.push(`var acc: int64 = 0;`);
  body.push(`for k in 0..${m} { acc += k as int64; }`);
  let acc = 0n;
  for (let k = 0n; k < m; k++) acc += k;
  body.push(printInt('acc'));
  lines.push(acc.toString());
  return { decls: [], body, lines };
}

function unitArray(rng, uid) {
  const xs = [int(rng, 0, 50), int(rng, 0, 50), int(rng, 0, 50)];
  const body = [];
  const lines = [];
  body.push(`let xs: [int32; 3] = [${xs.join(', ')}];`);
  body.push(printInt('len(xs)'));
  lines.push('3');
  body.push(printInt('xs[0] + xs[2]'));
  lines.push(M.add(xs[0], xs[2]).toString());
  body.push(`var total: int32 = 0;`);
  body.push(`for x in xs { total += x; }`);
  body.push(printInt('total'));
  lines.push(xs.reduce((a, b) => a + b, 0n).toString());
  body.push(printInt('xs'));
  lines.push('[' + xs.join(', ') + ']');
  return { decls: [], body, lines };
}

function unitTuple(rng, uid) {
  const a = int(rng, 0, 9);
  const b = pick(rng, WORDS);
  const c = chance(rng, 0.5);
  const body = [];
  const lines = [];
  body.push(`let t = (${a}, ${JSON.stringify(b)}, ${c});`);
  body.push(printInt('t.0'));
  lines.push(a.toString());
  body.push(printStr('t.1'));
  lines.push(b);
  body.push(printBool('t.2'));
  lines.push(String(c));
  body.push(`let (x, y, z) = t;`);
  body.push(printInt('x'));
  lines.push(a.toString());
  body.push(printStr('y'));
  lines.push(b);
  return { decls: [], body, lines };
}

function unitRecursion(rng, uid) {
  const n = ri(rng, 5, 15);
  const decls = [
    `fn fib${uid}(n: int64) -> int64 {`,
    `  if n < 2 { return n; }`,
    `  return fib${uid}(n - 1) + fib${uid}(n - 2);`,
    `}`,
  ];
  const fib = (k) => { let a = 0n, b = 1n; for (let i = 0; i < k; i++) [a, b] = [b, a + b]; return a; };
  const body = [printInt(`fib${uid}(${n})`)];
  return { decls, body, lines: [fib(n).toString()] };
}

// A unit that must trap. The runner compares the exit status and the trap code, and the lines
// printed before the trap must be exactly the ones the model lists: a backend that loses output
// on the way to a trap is a silent failure.
// Every operator in the trap set gets a case, and this is the only place the set is written down:
// an operator added to the language without a row here leaves the generator behind, and a gap in
// the input space is not a gap in coverage, it is an absence of coverage that reads as coverage.
// A backend that prints the division message for `%` is caught by the `%` row. The model's own
// message is not caught here - this comparison uses the declaration below - so it is pinned
// directly in tests/indep.test.js.
const TRAP_DIV_OPS = [
  ['/', 'division by zero'],
  ['%', 'remainder by zero'],
];

function unitTrap(rng, uid) {
  // 0 is overflow by increment, then one draw per division operator, then bounds, then overflow by
  // multiplication.
  const which = ri(rng, 2 + TRAP_DIV_OPS.length + 1);
  const body = [];
  const lines = [];
  if (which === 0) {
    body.push(`var x: int8 = 127;`);
    body.push(`x += 1;`);
    return { decls: [], body, lines, trap: { code: 'overflow', message: 'integer overflow: 128 does not fit in int8' } };
  }
  if (which >= 1 && which <= TRAP_DIV_OPS.length) {
    const [op, message] = TRAP_DIV_OPS[which - 1];
    const a = int(rng, 1, 99);
    body.push(`let a: int64 = ${a};`);
    body.push(`let z: int64 = 0;`);
    body.push(printInt('a'));
    lines.push(a.toString());
    body.push(printInt(`a ${op} z`));
    return { decls: [], body, lines, trap: { code: 'divzero', message } };
  }
  if (which === 1 + TRAP_DIV_OPS.length) {
    const len = 1 + ri(rng, 3);
    const xs = Array.from({ length: len }, () => int(rng, 0, 9));
    body.push(`let v: Vec<int64> = Vec::from([${xs.join(', ')}]);`);
    body.push(printInt('v.len()'));
    lines.push(String(len));
    body.push(printInt(`v[${len + 2}]`));
    return { decls: [], body, lines, trap: { code: 'bounds', message: `index ${len + 2} out of bounds for length ${len}` } };
  }
  const v = int(rng, 9000, 9999);
  const factor = 1000000000000000000n;
  body.push(`var y: int64 = ${v};`);
  body.push(printInt('y'));
  lines.push(v.toString());
  body.push(`y = y * ${factor};`);
  return { decls: [], body, lines, trap: { code: 'overflow', message: `integer overflow: ${v * factor} does not fit in int64` } };
}


// A trait object built from a primitive or from a Vec element is refused by llvm and wasm at build
// time with a located E-BACKEND, and accepted by the interpreter and js. Measured per unit on seed
// 900, not inferred from one backend's column: dynopt, traitenum, traitprim and dynvecelem each
// build on interp and js and refuse on both compiled backends.
const REFUSED_TRATOBJ = { code: 'E-BACKEND', backends: ['llvm', 'wasm'] };

// ---- units added for the areas where a backend has historically diverged ----

const ARABIC = ['مرحبا', 'كتاب', 'اللغة', 'رِو', 'شكرا'];
const MIXED = ['abc', 'aمرحباz', 'Ruu 1.0', 'x ي'];

function unitUnicode(rng, uid) {
  const body = [];
  const lines = [];
  const s = pick(rng, ARABIC);
  const m = pick(rng, MIXED);
  body.push(`let s: string = ${JSON.stringify(s)};`);
  body.push(`let m: string = ${JSON.stringify(m)};`);
  body.push(printInt('string::byte_len(s)'));
  lines.push(String(Buffer.byteLength(s, 'utf8')));
  body.push(printInt('string::char_len(s)'));
  lines.push(String([...s].length));
  body.push(printInt('string::byte_len(m)'));
  lines.push(String(Buffer.byteLength(m, 'utf8')));
  body.push(printInt('string::char_len(m)'));
  lines.push(String([...m].length));
  const needle = [...s][0];
  body.push(printBool(`string::contains(s, ${JSON.stringify(needle)})`));
  lines.push(String(s.includes(needle)));
  body.push(printStr('s + m'));
  lines.push(s + m);
  body.push(printStr('string::reverse(s)'));
  lines.push([...s].reverse().join(''));
  if (m.includes(' ')) {
    body.push(printInt(`string::count(m, " ")`));
    lines.push(String(m.split(' ').length - 1));
  }
  return { decls: [], body, lines };
}

function unitOptChain(rng, uid) {
  const n = int(rng, 1, 20);
  const name = `B${uid}`;
  const find = `find${uid}`;
  const decls = [
    `struct ${name} { v: int64 }`,
    `impl ${name} { fn get(&self) -> int64 { return self.v; } }`,
    `fn ${find}(n: int64) -> ?${name} {`,
    `  if n > 0 { return ${name} { v: n * 2 }; }`,
    `  return none;`,
    `}`,
  ];
  const body = [
    printInt(`${find}(${n})?.v ?? -1`),
    printInt(`${find}(0)?.v ?? -1`),
    printInt(`${find}(${n})?.get() ?? -1`),
    `let b: ?${name} = ${name} { v: ${n} };`,
    printInt('b?.v ?? -1'),
    `let gone: ?${name} = none;`,
    printInt('gone?.get() ?? -1'),
  ];
  const lines = [M.mul(n, 2n).toString(), '-1', M.mul(n, 2n).toString(), n.toString(), '-1'];
  return { decls, body, lines };
}

function unitVec2(rng, uid) {
  const body = [];
  const lines = [];
  const xs = Array.from({ length: 3 + ri(rng, 2) }, () => int(rng, 0, 30));
  const v = new M.MVec(xs);
  body.push(`var v: Vec<int64> = Vec::from([${xs.join(', ')}]);`);
  const at = int(rng, 0, Number(v.len));
  const ins = int(rng, 0, 30);
  v.insert(at, ins);
  body.push(`v.insert(${at}, ${ins});`);
  body.push(printInt('v.len()'));
  lines.push(v.len.toString());
  body.push(printInt(`v[${at}]`));
  lines.push(v.index(at).toString());
  const rm = int(rng, 0, Number(v.len) - 1);
  const removed = v.remove(rm);
  body.push(printInt(`v.remove(${rm})`));
  lines.push(removed.toString());
  body.push(printInt('v.len()'));
  lines.push(v.len.toString());
  body.push(printBool('v.is_empty()'));
  lines.push('false');
  body.push(`v.clear();`);
  body.push(printInt('v.len()'));
  lines.push('0');
  body.push(printBool('v.is_empty()'));
  lines.push('true');
  return { decls: [], body, lines };
}

function unitWidths(rng, uid) {
  const body = [];
  const lines = [];
  const i8 = int(rng, -128, 127);
  const u8 = int(rng, 0, 255);
  const i16 = int(rng, -32768, 32767);
  const u16 = int(rng, 0, 65535);
  const i32 = int(rng, -2147483648, 2147483647);
  body.push(`let a: int8 = ${i8};`);
  body.push(`let b: uint8 = ${u8};`);
  body.push(`let c: int16 = ${i16};`);
  body.push(`let d: uint16 = ${u16};`);
  body.push(`let e: int32 = ${i32};`);
  body.push(printInt('a as int64'));
  lines.push(i8.toString());
  body.push(printInt('b as int64'));
  lines.push(u8.toString());
  body.push(printInt('c as int64'));
  lines.push(i16.toString());
  body.push(printInt('d as int64'));
  lines.push(u16.toString());
  body.push(printInt('e as int64'));
  lines.push(i32.toString());
  body.push(printInt('(e as int64) * 2'));
  lines.push(M.mul(i32, 2n).toString());
  return { decls: [], body, lines };
}

function unitInterp(rng, uid) {
  const a = int(rng, 0, 99);
  const name = pick(rng, WORDS);
  const d = { v: int(rng, 100, 999), s: 2 };
  const body = [
    `let a: int64 = ${a};`,
    `let name: string = ${JSON.stringify(name)};`,
    `let d: decimal = ${M.decLiteral(d)};`,
    printStr('"a={a} name={name}"'),
    printStr('"sum={a + 1} d={d}"'),
    printStr('"lit \\{a} {{x}}"'),
    printStr('"{name}{name}"'),
    printBool('"cmp={a > 3}"'),
  ];
  const lines = [
    `a=${a} name=${name}`,
    `sum=${a + 1n} d=${M.decToString(d)}`,
    'lit {a} {x}',
    `${name}${name}`,
    `cmp=${a > 3n}`,
  ];
  return { decls: [], body, lines };
}

function unitContract(rng, uid) {
  const bal = int(rng, 100, 500);
  const amt = int(rng, 1, 99);
  const f = `withdraw${uid}`;
  const decls = [
    `fn ${f}(balance: int64, amount: int64) -> int64`,
    `  require amount > 0`,
    `  require amount <= balance`,
    `  ensure result == balance - amount`,
    `{`,
    `  return balance - amount;`,
    `}`,
  ];
  const body = [
    printInt(`${f}(${bal}, ${amt})`),
    printInt(`${f}(${bal}, ${bal})`),
  ];
  return { decls, body, lines: [M.sub(bal, amt).toString(), '0'] };
}

function unitContractFail(rng, uid) {
  const bal = int(rng, 100, 500);
  const f = `overdraw${uid}`;
  const decls = [
    `fn ${f}(balance: int64, amount: int64) -> int64`,
    `  require amount <= balance`,
    `{`,
    `  return balance - amount;`,
    `}`,
  ];
  const body = [
    printInt(`${f}(${bal}, ${bal})`),
    printInt(`${f}(${bal}, ${bal + 1n})`),
  ];
  return { decls, body, lines: ['0'], trap: { code: 'contract', message: M.contractMessages.precondition(f) } };
}


// ---- the rest of the type list: floats, 128-bit integers, bytes, timestamps, secure ids,
// secrets, function values, references, and the ordered collections ----

function unitFloat(rng, uid) {
  const body = [];
  const lines = [];
  const a = pick(rng, [0.5, 1.5, 2.25, -3.75, 10.5, 0.125]);
  const b = pick(rng, [2.0, 4.0, 0.5, 8.0]);
  body.push(`let a: float64 = ${M.floatToString(a)};`);
  body.push(`let b: float64 = ${M.floatToString(b)};`);
  body.push(printInt('a + b'));
  lines.push(M.floatToString(a + b));
  body.push(printInt('a - b'));
  lines.push(M.floatToString(a - b));
  body.push(printInt('a * b'));
  lines.push(M.floatToString(a * b));
  body.push(printInt('a / b'));
  lines.push(M.floatToString(a / b));
  body.push(printInt('(a * b) + (a / b)'));
  lines.push(M.floatToString(a * b + a / b));
  const f32 = pick(rng, [1.5, 2.5, -0.5]);
  body.push(`let c: float32 = ${M.floatToString(f32)};`);
  body.push(printInt('c as float64'));
  lines.push(M.floatToString(f32));
  return { decls: [], body, lines };
}

function unitI128(rng, uid) {
  const body = [];
  const lines = [];
  const decls = [];
  const a = int(rng, 0, 10n ** 20n);
  const b = int(rng, 1, 99999);
  body.push(`let a: int128 = ${a};`);
  body.push(`let b: int128 = ${b};`);
  body.push(printInt('a * b'));
  lines.push((a * b).toString());
  body.push(printInt('a + b'));
  lines.push((a + b).toString());
  body.push(printInt('a / b'));
  lines.push((a / b).toString());
  // The same question arith needed answered: does the folder fold int128 arithmetic? Every operand
  // above is a literal, so if it does, no backend ever sees an int128 add. This line goes through a
  // helper call, which is opaque to the folder, so the add is executed at run time.
  decls.push('fn opaque128(x: int128) -> int128 { return x; }');
  body.push('let r1: int128 = opaque128(7);');
  body.push(printInt('r1 + b'));
  lines.push((7n + b).toString());
  const u = int(rng, 0, 10n ** 20n);
  body.push(`let u: uint128 = ${u};`);
  body.push(printInt('u * 2'));
  lines.push((u * 2n).toString());
  // `a` can be up to 10^20, which is outside int64, so casting it is a trap rather than a
  // widening: cast the small value instead. This unit was one of the ones the drop bug hid.
  body.push(printInt('b as int64'));
  lines.push(b.toString());
  return { decls, body, lines };
}

function unitBytes(rng, uid) {
  const text = pick(rng, ['hi', 'Ruu', 'مرحبا']);
  const body = [];
  const lines = [];
  body.push(`let b: bytes = crypto::utf8(${JSON.stringify(text)});`);
  body.push(printStr('crypto::to_hex(b)'));
  lines.push(M.hex(text));
  body.push(printBool(`b == crypto::utf8(${JSON.stringify(text)})`));
  lines.push('true');
  body.push(printBool(`b == crypto::utf8("other")`));
  lines.push('false');
  body.push(printBool('crypto::to_hex(b) == crypto::to_hex(b)'));
  lines.push('true');
  return { decls: [], body, lines };
}

function unitTimestamp(rng, uid) {
  const base = int(rng, 1600000000000, 1800000000000);
  const delta = int(rng, 1, 86400000);
  const body = [];
  const lines = [];
  body.push(`let base: int64 = ${base};`);
  body.push(`let a: timestamp = base as timestamp;`);
  body.push(`let b: timestamp = (base + ${delta}) as timestamp;`);
  body.push(printBool('a < b'));
  lines.push('true');
  body.push(printInt('(b as int64) - (a as int64)'));
  lines.push(delta.toString());
  body.push(printInt('a'));
  lines.push(base.toString());
  body.push(printBool('a == b'));
  lines.push('false');
  return { decls: [], body, lines };
}

function unitSecureId(rng, uid) {
  const hexa = Array.from({ length: 16 }, () => ri(rng, 256).toString(16).padStart(2, '0')).join('');
  const other = hexa.slice(0, -2) + (hexa.slice(-2) === 'ff' ? '00' : 'ff');
  const body = [];
  const lines = [];
  body.push(`let a = crypto::secure_id_parse(${JSON.stringify(hexa)}) ?? crypto::secure_id();`);
  body.push(`let b = crypto::secure_id_parse(${JSON.stringify(other)}) ?? crypto::secure_id();`);
  body.push(printInt('len(to_string(a))'));
  lines.push('32');
  body.push(printStr('to_string(a)'));
  lines.push(hexa);
  body.push(printBool('a == b'));
  lines.push('false');
  body.push(printBool('crypto::secure_id_parse("not hex") == none'));
  lines.push('true');
  return { decls: [], body, lines };
}

function unitSecret(rng, uid) {
  const n = pick(rng, [16, 32, 64]);
  const body = [];
  const lines = [];
  body.push(`shield let k = crypto::random_secret(${n});`);
  body.push(printInt('crypto::secret_len(k)'));
  lines.push(String(n));
  body.push(`shield let j = crypto::random_secret(${n});`);
  body.push(printBool('crypto::secret_eq(k, j)'));
  lines.push('false');
  body.push(printBool('crypto::secret_eq(k, k)'));
  lines.push('true');
  return { decls: [], body, lines };
}

function unitFnVal(rng, uid) {
  const x = int(rng, 0, 20);
  const k = int(rng, 2, 5);
  const decls = [
    `fn twice${uid}(f: fn(int64) -> int64, x: int64) -> int64 { return f(f(x)); }`,
    `fn inc${uid}(n: int64) -> int64 { return n + 1; }`,
  ];
  const body = [
    printInt(`twice${uid}(inc${uid}, ${x})`),
    printInt(`twice${uid}(|v: int64| v * ${k}, ${x})`),
    `let f = |v: int64| v + ${k};`,
    printInt(`f(${x})`),
  ];
  const lines = [(x + 2n).toString(), (x * k * k).toString(), (x + k).toString()];
  return { decls, body, lines };
}

function unitRefs(rng, uid) {
  const n = int(rng, 1, 50);
  const d = int(rng, 1, 9);
  const name = `R${uid}`;
  const decls = [
    `struct ${name} { n: int64 }`,
    `fn bump${uid}(r: &mut ${name}, d: int64) { r.n = r.n + d; }`,
    `fn read${uid}(r: &${name}) -> int64 { return r.n; }`,
    `fn sum${uid}(v: &Vec<int64>) -> int64 { var s: int64 = 0; for x in v { s += x; } return s; }`,
  ];
  const body = [
    `var s = ${name} { n: ${n} };`,
    printInt(`read${uid}(&s)`),
    `bump${uid}(&mut s, ${d});`,
    printInt(`read${uid}(&s)`),
    `let v: Vec<int64> = Vec::from([${n}, ${d}]);`,
    printInt(`sum${uid}(&v)`),
    printInt('v.len()'),
  ];
  const lines = [n.toString(), (n + d).toString(), (n + d).toString(), '2'];
  return { decls, body, lines };
}

function unitMapSet(rng, uid) {
  const keys = [...new Set(Array.from({ length: 3 }, () => pick(rng, WORDS)))].sort();
  const body = [];
  const lines = [];
  body.push('var m = collections::map_new();');
  const vals = [];
  for (let i = 0; i < keys.length; i++) {
    const v = int(rng, 0, 99);
    vals.push(v);
    body.push(`m = collections::map_set(m, ${JSON.stringify(keys[i])}, ${v});`);
  }
  body.push(printInt('collections::map_len(&m)'));
  lines.push(String(keys.length));
  body.push(printStr('to_string(collections::map_keys(core::clone(&m)))'));
  lines.push('[' + keys.join(', ') + ']');
  const k0 = keys[0];
  body.push(printInt(`collections::map_get(&m, ${JSON.stringify(k0)}) ?? -1`));
  lines.push(vals[keys.indexOf(k0)].toString());
  body.push(printBool('collections::map_has(core::clone(&m), "zzz")'));
  lines.push('false');
  const setItems = [...new Set(keys)].sort();
  body.push('var s = collections::set_new();');
  for (const it of setItems) body.push(`s = collections::set_add(s, ${JSON.stringify(it)});`);
  body.push(printStr('to_string(collections::set_items(core::clone(&s)))'));
  lines.push('[' + setItems.join(', ') + ']');
  body.push(printInt('collections::set_len(core::clone(&s))'));
  lines.push(String(setItems.length));
  return { decls: [], body, lines };
}

function unitNested(rng, uid) {
  const a = int(rng, 1, 20);
  const b = int(rng, 1, 20);
  const name = `Outer${uid}`;
  const inner = `Inner${uid}`;
  const decls = [
    `struct ${inner} { v: int64 }`,
    `struct ${name} { inner: ${inner}, tag: string }`,
    `impl ${name} { fn total(&self) -> int64 { return self.inner.v + 1; } }`,
  ];
  const w = pick(rng, WORDS);
  const body = [
    `let o = ${name} { inner: ${inner} { v: ${a} }, tag: ${JSON.stringify(w)} };`,
    printInt('o.inner.v'),
    printInt('o.total()'),
    printStr('o.tag'),
    `let vs: Vec<string> = Vec::from([${JSON.stringify(w)}, "x"]);`,
    printStr('to_string(vs)'),
    printInt('vs.len()'),
  ];
  const lines = [a.toString(), (a + 1n).toString(), w, `[${w}, x]`, '2'];
  return { decls, body, lines };
}


// ---- program-shaped units: async, threads, structured tasks ----
// These three cannot share a program with anything else: the async gate owns `main`, and a
// spawn puts work on another thread. They are reachable with --only and always run alone.

export const SHAPES = {
  async(seed) {
    const rng = mulberry32(seed >>> 0);
    const n = int(rng, 1, 60);
    const source = [
      'async fn twice(n: int64) -> int64 {',
      '  print("twice " + to_string(n));',
      '  return n * 2;',
      '}',
      'async fn bump(n: int64) -> int64 {',
      '  print("bump " + to_string(n));',
      '  return n + 1;',
      '}',
      'async fn main() {',
      `  let a = twice(${n});`,
      '  print("built");',
      '  let r = await a;',
      '  print("got " + to_string(r));',
      `  let b = bump(${n});`,
      '  let s = await b;',
      '  print("bumped " + to_string(s));',
      '}',
      '',
    ].join('\n');
    return { source, lines: ['built', `twice ${n}`, `got ${n * 2n}`, `bump ${n}`, `bumped ${n + 1n}`], exit: 0, trap: null };
  },
  spawn(seed) {
    const rng = mulberry32(seed >>> 0);
    const n = int(rng, 1, 40);
    const source = [
      'fn square(n: int64) -> int64 { return n * n; }',
      'fn main() {',
      `  let job = concurrent::spawn_int64(square, ${n});`,
      '  print(to_string(concurrent::join_int64(job)));',
      '}',
      '',
    ].join('\n');
    return { source, lines: [(n * n).toString()], exit: 0, trap: null };
  },

  chan(seed) {
    const rng = mulberry32(seed >>> 0);
    const a = int(rng, 0, 50);
    const b = int(rng, 0, 50);
    const source = [
      'fn main() {',
      '  let (s, r) = concurrent::channel_int64(2);',
      `  concurrent::send_int64(&s, ${a});`,
      `  concurrent::send_int64(&s, ${b});`,
      '  print(to_string(concurrent::recv_int64(&r)));',
      '  print(to_string(concurrent::recv_int64(&r)));',
      '}',
      '',
    ].join('\n');
    return { source, lines: [a.toString(), b.toString()], exit: 0, trap: null };
  },
  atomic(seed) {
    const rng = mulberry32(seed >>> 0);
    const start = int(rng, 0, 20);
    const add = int(rng, 1, 10);
    const store = int(rng, 21, 99);
    const source = [
      'fn main() {',
      `  let a = concurrent::atomic_int64(${start});`,
      '  print(to_string(concurrent::atomic_load(&a)));',
      `  print(to_string(concurrent::atomic_add(&a, ${add})));`,
      '  print(to_string(concurrent::atomic_load(&a)));',
      '  let b = concurrent::clone_atomic(&a);',
      `  concurrent::atomic_store(&b, ${store});`,
      '  print(to_string(concurrent::atomic_load(&a)));',
      '}',
      '',
    ].join('\n');
    return { source, lines: [start.toString(), start.toString(), (start + add).toString(), store.toString()], exit: 0, trap: null };
  },
  mutex(seed) {
    const rng = mulberry32(seed >>> 0);
    const start = int(rng, 1, 30);
    const source = [
      'fn double(n: int64) -> int64 { return n * 2; }',
      'fn main() {',
      `  let m = concurrent::mutex_int64(${start});`,
      '  print(to_string(concurrent::mutex_update(&m, double)));',
      '  print(to_string(concurrent::mutex_update(&m, double)));',
      '}',
      '',
    ].join('\n');
    return { source, lines: [(start * 2n).toString(), (start * 4n).toString()], exit: 0, trap: null };
  },
  chanspawn(seed) {
    const rng = mulberry32(seed >>> 0);
    const a = int(rng, 0, 50);
    const b = int(rng, 0, 50);
    const source = [
      'fn producer(s: SenderInt64) -> int64 {',
      `  concurrent::send_int64(&s, ${a});`,
      `  concurrent::send_int64(&s, ${b});`,
      '  return 0;',
      '}',
      'fn main() {',
      '  let (s, r) = concurrent::channel_int64(4);',
      '  let job = concurrent::spawn_sender_int64(producer, s);',
      '  print(to_string(concurrent::recv_int64(&r)));',
      '  print(to_string(concurrent::recv_int64(&r)));',
      '  print(to_string(concurrent::join_int64(job)));',
      '}',
      '',
    ].join('\n');
    return { source, lines: [a.toString(), b.toString(), '0'], exit: 0, trap: null };
  },
  atomicspawn(seed) {
    const rng = mulberry32(seed >>> 0);
    const add = int(rng, 1, 10);
    const source = [
      'fn bump(a: AtomicInt64) -> int64 {',
      `  concurrent::atomic_add(&a, ${add});`,
      '  return 0;',
      '}',
      'fn main() {',
      '  let a = concurrent::atomic_int64(0);',
      '  let h = concurrent::clone_atomic(&a);',
      '  let j = concurrent::spawn_atomic_int64(bump, h);',
      '  print(to_string(concurrent::join_int64(j)));',
      '  print(to_string(concurrent::atomic_load(&a)));',
      '}',
      '',
    ].join('\n');
    return { source, lines: ['0', add.toString()], exit: 0, trap: null };
  },
  task(seed) {
    const rng = mulberry32(seed >>> 0);
    const n = int(rng, 1, 40);
    const source = [
      'async fn work(n: int64) -> int64 {',
      '  print("work " + to_string(n));',
      '  return n + 1;',
      '}',
      'async fn main() {',
      `  let f = work(${n});`,
      '  let t = concurrent::start_int64(f);',
      '  let g = concurrent::task_result(t);',
      '  let v = await g;',
      '  print("task " + to_string(v));',
      '}',
      '',
    ].join('\n');
    return { source, lines: [`work ${n}`, `task ${n + 1n}`], exit: 0, trap: null };
  },
};

// ---------------------------------------------------------------------------------------------
// weighted units: the constructs most likely to differ between the interpreter and the compiled
// backends - module-level state, an if-expression that yields a reference, block tails, owned
// struct fields, a Vec of structs, and closures that capture.
// ---------------------------------------------------------------------------------------------

function unitModVar(rng, uid) {
  const base = int(rng, 0, 30);
  const name = `MV${uid}`;
  const decls = [
    `var ${name}: int64 = ${base};`,
    `fn bumpmv${uid}() -> int64 { ${name} += 1; return ${name}; }`,
    `fn peekmv${uid}() -> int64 { return ${name}; }`,
  ];
  const body = [
    printInt(`peekmv${uid}()`),
    printInt(`bumpmv${uid}()`),
    printInt(`bumpmv${uid}()`),
    printInt(`peekmv${uid}()`),
  ];
  const lines = [base.toString(), M.add(base, 1n).toString(), M.add(base, 2n).toString(), M.add(base, 2n).toString()];
  return { decls, body, lines };
}

function unitIfPtr(rng, uid) {
  const a = int(rng, 1, 40);
  const b = int(rng, 41, 90);
  const d = int(rng, 1, 9);
  const decls = [`fn readptr${uid}(p: &int64) -> int64 { return *p; }`];
  const body = [
    `var a${uid}: int64 = ${a};`,
    `var c${uid}: int64 = ${a};`,
    `let b${uid}: int64 = ${b};`,
    `let t${uid}: bool = true;`,
    `let r${uid} = if t${uid} { &a${uid} } else { &b${uid} };`,
    printInt(`*r${uid}`),
    `let f${uid}: bool = false;`,
    `let s${uid} = if f${uid} { &c${uid} } else { &b${uid} };`,
    printInt(`*s${uid}`),
    `c${uid} = c${uid} + ${d};`,
    printInt(`readptr${uid}(&c${uid})`),
  ];
  const lines = [a.toString(), b.toString(), M.add(a, d).toString()];
  return { decls, body, lines };
}

function unitBlockTail(rng, uid) {
  const k = int(rng, 1, 9);
  const body = [
    `let t${uid} = { let k${uid}: int64 = ${k}; k${uid} * 2 };`,
    printInt(`t${uid}`),
    `let u${uid} = { let a${uid}: int64 = ${k}; if a${uid} > 3 { a${uid} } else { a${uid} + 10 } };`,
    printInt(`u${uid}`),
    `let w${uid} = { let a${uid}: int64 = ${k}; { let b${uid}: int64 = a${uid} + 1; b${uid} * a${uid} } };`,
    printInt(`w${uid}`),
  ];
  const lines = [M.mul(k, 2n).toString(), (k > 3n ? k : k + 10n).toString(), M.mul(M.add(k, 1n), k).toString()];
  return { decls: [], body, lines };
}

function unitOwnedField(rng, uid) {
  const n = int(rng, 1, 30);
  const name = `O${uid}`;
  const decls = [
    `struct ${name} { label: string, n: int64 }`,
    `fn make${uid}(n: int64) -> ${name} { return ${name} { label: "o" + to_string(n), n: n }; }`,
    `fn take${uid}(o: ${name}) -> string { return o.label; }`,
  ];
  const body = [
    `let o = make${uid}(${n});`,
    printStr(`o.label`),
    printInt(`o.n`),
    `let s = take${uid}(o);`,
    printStr(`s`),
  ];
  const lines = [`o${n}`, n.toString(), `o${n}`];
  return { decls, body, lines };
}

// The two shapes the container leak reports name, and the generator could not reach: a struct whose
// field is a tuple built from bindings, and a struct whose field is a Vec assigned from a call
// result, both returned by a callee that builds the record. Before these, every unit that put an
// owned field on a record either built the record inline in the caller or never returned it, so a
// leak in the returned-record path was outside what any seed could draw. Values are what the
// differential compares; the loop is what makes the shape an allocation per iteration, which is
// the dimension a leak budget needs.
function unitOwnedTupleField(rng, uid) {
  const base = int(rng, 0, 40);
  const name = `OT${uid}`;
  const decls = [
    `struct ${name} { t: (int32, string), n: int64 }`,
    `fn mk${uid}(k: int64) -> ${name} {`,
    `  let a${uid}: int32 = (k + 1) as int32;`,
    `  let s${uid}: string = "u" + to_string(k);`,
    `  return ${name} { t: (a${uid}, s${uid}), n: k };`,
    `}`,
  ];
  const body = [
    `var total${uid}: int64 = 0;`,
    `var i${uid}: int64 = 0;`,
    `while i${uid} < 3 {`,
    `  let x${uid} = mk${uid}(${base} + i${uid});`,
    `  total${uid} += x${uid}.t.0 as int64;`,
    `  total${uid} += x${uid}.n;`,
    `  i${uid} += 1;`,
    `}`,
    printInt(`total${uid}`),
    `let y${uid} = mk${uid}(${base});`,
    printInt(`y${uid}.t.0`),
    printStr(`y${uid}.t.1`),
    printInt(`y${uid}.n`),
  ];
  // sum over i of ((base+i+1) + (base+i)) = 6*base + 9
  const lines = [
    (6n * base + 9n).toString(),
    (base + 1n).toString(),
    `u${base}`,
    base.toString(),
  ];
  return { decls, body, lines };
}

function unitOwnedVecField(rng, uid) {
  const base = int(rng, 0, 40);
  const name = `OV${uid}`;
  const decls = [
    `struct ${name} { v: Vec<int32>, n: int64 }`,
    `fn mkv${uid}(k: int64) -> Vec<int32> {`,
    `  return Vec::from([k as int32, (k + 1) as int32]);`,
    `}`,
    `fn build${uid}(k: int64) -> ${name} {`,
    `  return ${name} { v: mkv${uid}(k), n: k };`,
    `}`,
  ];
  const body = [
    `let a${uid} = build${uid}(${base});`,
    printInt(`a${uid}.v.len()`),
    printInt(`a${uid}.v[0]`),
    printInt(`a${uid}.v[1]`),
    printInt(`a${uid}.n`),
    `var t${uid}: int64 = 0;`,
    `var j${uid}: int64 = 0;`,
    `while j${uid} < 3 {`,
    `  let b${uid} = build${uid}(${base} + j${uid});`,
    `  t${uid} += b${uid}.v.len() as int64;`,
    `  t${uid} += b${uid}.n;`,
    `  j${uid} += 1;`,
    `}`,
    printInt(`t${uid}`),
  ];
  // sum over j of (2 + base + j) = 3*base + 9
  const lines = [
    '2',
    base.toString(),
    (base + 1n).toString(),
    base.toString(),
    (3n * base + 9n).toString(),
  ];
  return { decls, body, lines };
}

function unitVecOfStruct(rng, uid) {
  const a = int(rng, 1, 20);
  const b = int(rng, 21, 40);
  const name = `V${uid}`;
  const decls = [`struct ${name} { n: int64 }`];
  const body = [
    `let v: Vec<${name}> = Vec::from([${name} { n: ${a} }, ${name} { n: ${b} }]);`,
    printInt('v.len()'),
    `var s${uid}: int64 = 0;`,
    `for e${uid} in v { s${uid} += e${uid}.n; }`,
    printInt(`s${uid}`),
    printInt(`v.len()`),
  ];
  const lines = ['2', M.add(a, b).toString(), '2'];
  return { decls, body, lines };
}

function unitClosureCap(rng, uid) {
  const base = int(rng, 1, 10);
  const d = int(rng, 1, 7);
  const name = `C${uid}`;
  const decls = [`struct ${name} { n: int64 }`];
  const body = [
    `var n${uid}: int64 = ${base};`,
    `let add${uid} = |x: int64| x + n${uid};`,
    `n${uid} = ${base + d};`,
    printInt(`add${uid}(1)`),
    `let p${uid} = ${name} { n: ${base} };`,
    `let scale${uid} = |x: int64| x * p${uid}.n;`,
    printInt(`scale${uid}(3)`),
    `let moved${uid} = move |x: int64| x + n${uid};`,
    `n${uid} = ${base + d + 50n};`,
    printInt(`moved${uid}(2)`),
    printInt(`n${uid}`),
  ];
  const lines = [
    M.add(base + d, 1n).toString(),
    M.mul(3n, base).toString(),
    M.add(base + d, 2n).toString(),
    (base + d + 50n).toString(),
  ];
  return { decls, body, lines };
}

// The two shapes the leak harness measures (examples/leak/leakcheck.ruu): a struct holding an
// int64 and a three-element Vec copied out of a Vec, and a bare string created per iteration.
// These units are about VALUES here - the differential gate compares what they print - but
// having them in the generator means a budget can point at the shapes without a hand-written
// program, which is what a leak dimension needs.
function unitLeakCopy(rng, uid) {
  const n = int(rng, 1, 5);
  const name = `L${uid}`;
  const decls = [`struct ${name} { n: int64, xs: Vec<int32> }`];
  const body = [
    `let items: Vec<${name}> = Vec::from([${name} { n: ${n}, xs: Vec::from([1 as int32, 2 as int32, 3 as int32]) }]);`,
    `var total${uid}: int64 = 0;`,
    `var i${uid}: int64 = 0;`,
    `while i${uid} < 3 {`,
    `  let copy${uid} = items[0];`,
    `  let extra${uid}: int64 = copy${uid}.xs.len() as int64;`,
    `  total${uid} += copy${uid}.n + extra${uid};`,
    `  i${uid} += 1;`,
    `}`,
    printInt(`total${uid}`),
  ];
  const lines = [M.mul(M.add(n, 3n), 3n).toString()];
  return { decls, body, lines };
}

function unitLeakStr(rng, uid) {
  const reps = 3;
  const decls = [];
  const body = [
    `var acc${uid}: int64 = 0;`,
    `var j${uid}: int64 = 0;`,
    `while j${uid} < ${reps} {`,
    `  var s${uid}: string = "x";`,
    `  s${uid} = to_string(j${uid});`,
    `  acc${uid} += string::byte_len(s${uid}) as int64;`,
    `  j${uid} += 1;`,
    `}`,
    printInt(`acc${uid}`),
  ];
  // byte_len of "0", "1", "2" is one each, and the printed total keeps the store observable.
  const lines = [String(reps)];
  return { decls, body, lines };
}

// ---------------------------------------------------------------------------------------------
// trait objects
//
// The generator had none: a grep for dyn|trait over this file returned zero matches, so every shape
// in this family had to be found by a person thinking of it, and people think of three. These units
// make the family a class the differential harness reaches on its own.
//
// The impl target is the axis that matters, not the construction form: a struct- or enum-backed
// object has to agree on every backend, while a primitive-backed one is the shape this tree cannot
// run on js at all (tools/indep/known.mjs carries that divergence, and its entry has to be deleted
// when the fix lands, or the registry goes stale and fails the run).
//
// Every unit prints what the object's own method returns, so the expected answer is the method's
// text rather than "it ran", and a backend that dispatches to the wrong impl prints the wrong line.
// ---------------------------------------------------------------------------------------------

// The pieces every one of these units needs: a trait, a type, its impl, and a function that takes
// the object through a &dyn parameter.
function dynPieces(uid, target, implBody) {
  const tr = `Show${uid}`;
  const ty = `${target}${uid}`;
  return {
    tr,
    ty,
    decls: [
      `trait ${tr} { fn show(&self) -> string; }`,
      `struct ${ty} { n: int64 }`,
      `impl ${tr} for ${ty} { fn show(&self) -> string { ${implBody} } }`,
      `fn describe${uid}(v: &${tr}) -> string { return v.show(); }`,
    ],
  };
}

function unitDynVal(rng, uid) {
  const n = int(rng, 0, 40);
  const { tr, ty, decls } = dynPieces(uid, 'Sq', 'return "sq " + to_string(self.n);');
  const body = [
    `let s${uid}: ${ty} = ${ty} { n: ${n} };`,
    `let p${uid}: &${tr} = &s${uid};`,
    printStr(`p${uid}.show()`),
    printStr(`describe${uid}(&s${uid})`),
  ];
  return { decls, body, lines: [`sq ${n}`, `sq ${n}`] };
}

function unitDynField(rng, uid) {
  const a = int(rng, 0, 30);
  const b = int(rng, 31, 60);
  const { tr, ty, decls } = dynPieces(uid, 'Sq', 'return "sq " + to_string(self.n);');
  const holder = `Hold${uid}`;
  decls.push(`struct ${holder} { w: &${tr} }`);
  const body = [
    `let s${uid}: ${ty} = ${ty} { n: ${a} };`,
    `let t${uid}: ${ty} = ${ty} { n: ${b} };`,
    `let h${uid}: ${holder} = ${holder} { w: &s${uid} };`,
    printStr(`h${uid}.w.show()`),
    `let g${uid}: ${holder} = ${holder} { w: &t${uid} };`,
    printStr(`g${uid}.w.show()`),
  ];
  return { decls, body, lines: [`sq ${a}`, `sq ${b}`] };
}

function unitDynRet(rng, uid) {
  const n = int(rng, 0, 40);
  const { tr, ty, decls } = dynPieces(uid, 'Sq', 'return "sq " + to_string(self.n);');
  decls.push(`fn pick${uid}(v: &${tr}) -> &${tr} { return v; }`);
  const body = [
    `let s${uid}: ${ty} = ${ty} { n: ${n} };`,
    printStr(`pick${uid}(&s${uid}).show()`),
    `let back${uid}: &${tr} = pick${uid}(&s${uid});`,
    printStr(`back${uid}.show()`),
  ];
  return { decls, body, lines: [`sq ${n}`, `sq ${n}`] };
}

function unitDynVec(rng, uid) {
  const a = int(rng, 0, 30);
  const b = int(rng, 31, 60);
  const { tr, ty, decls } = dynPieces(uid, 'Sq', 'return "sq " + to_string(self.n);');
  const body = [
    `let s${uid}: ${ty} = ${ty} { n: ${a} };`,
    `let t${uid}: ${ty} = ${ty} { n: ${b} };`,
    `var v${uid}: Vec<&${tr}> = Vec::new();`,
    `v${uid}.push(&s${uid});`,
    `v${uid}.push(&t${uid});`,
    printInt(`v${uid}.len()`),
    printStr(`v${uid}[0].show()`),
    printStr(`v${uid}[1].show()`),
  ];
  return { decls, body, lines: ['2', `sq ${a}`, `sq ${b}`] };
}

function unitDynOpt(rng, uid) {
  const a = int(rng, 0, 40);
  const { tr, ty, decls } = dynPieces(uid, 'Sq', 'return "sq " + to_string(self.n);');
  const body = [
    `let s${uid}: ${ty} = ${ty} { n: ${a} };`,
    `let o${uid}: ?&${tr} = &s${uid};`,
    printStr(`(o${uid} ?? &s${uid}).show()`),
  ];
  // Refused by llvm and wasm, measured 10 Dec 2026 on seed 900: both report a located E-BACKEND
  // for the dyn call, the interpreter and js run it. A trait object held in an optional is not a
  // backend that can build it yet, so the refusal is the declared outcome rather than a column.
  return { decls, body, lines: [`sq ${a}`], refuse: REFUSED_TRATOBJ };
}

function unitDynBranch(rng, uid) {
  const a = int(rng, 0, 30);
  const b = int(rng, 31, 60);
  const { tr, ty, decls } = dynPieces(uid, 'Sq', 'return "sq " + to_string(self.n);');
  const body = [
    `let s${uid}: ${ty} = ${ty} { n: ${a} };`,
    `let t${uid}: ${ty} = ${ty} { n: ${b} };`,
    `let k${uid}: int64 = 1;`,
    `let m${uid}: &${tr} = match k${uid} { 1 => &s${uid}, _ => &t${uid} };`,
    printStr(`m${uid}.show()`),
    `let f${uid}: bool = false;`,
    `let i${uid}: &${tr} = if f${uid} { &s${uid} } else { &t${uid} };`,
    printStr(`i${uid}.show()`),
  ];
  return { decls, body, lines: [`sq ${a}`, `sq ${b}`] };
}

// The shape nobody has claimed either way: a reference to an element of a Vec of primitives, used as
// a trait object. It is not the same program as dynvec, which stores trait objects in a Vec; here the
// Vec holds plain int32 values and the trait object is made from a reference to one of them, so a
// backend can only compile it if the Borrow site and the element access both survive.
function unitDynVecElem(rng, uid) {
  const a = int(rng, 0, 30);
  const b = int(rng, 31, 60);
  const tr = `Show${uid}`;
  // THE METHOD NAME IS PER INSTANCE, because a method name is unique per receiver type in this
  // language (the checker refuses two impls of one name for int32 on all four backends, measured
  // 26 Dec), so a unit that declares one on a SHARED type cannot be composed with a copy of itself
  // while the name is fixed. The name is incidental to what this unit measures - the trait object
  // and the borrow - so it carries the uid like every other declaration here.
  const m = `show${uid}`;
  const decls = [
    `trait ${tr} { fn ${m}(&self) -> string; }`,
    `impl ${tr} for int32 { fn ${m}(&self) -> string { return "i32 " + to_string(*self); } }`,
    `fn describe${uid}(v: &${tr}) -> string { return v.${m}(); }`,
  ];
  const body = [
    `var v${uid}: Vec<int32> = Vec::new();`,
    `v${uid}.push(${a});`,
    `v${uid}.push(${b});`,
    `let p${uid}: &${tr} = &v${uid}[0];`,
    printStr(`p${uid}.${m}()`),
    printStr(`describe${uid}(&v${uid}[1])`),
  ];
  // NO REFUSAL ANY MORE, and this is measured rather than assumed: on 26 Dec, at 1304a655, a program
  // built from this unit alone BUILDS on llvm and on wasm (exit 0, both). The declaration that they
  // refuse it with E-BACKEND was measured on seed 900 and has since stopped being true; leaving it in
  // made the harness report "model-refusal" on seeds it should have been comparing output on.
  return { decls, body, lines: [`i32 ${a}`, `i32 ${b}`] };
}

function unitTraitEnum(rng, uid) {
  const r = int(rng, 1, 9);
  const tr = `Show${uid}`;
  const en = `Sh${uid}`;
  const decls = [
    `trait ${tr} { fn show(&self) -> string; }`,
    `enum ${en} { Circ(int64), Dot }`,
    `impl ${tr} for ${en} { fn show(&self) -> string { return match *self { ${en}::Circ(r) => "circ " + to_string(r), ${en}::Dot => "dot" }; } }`,
    `fn describe${uid}(v: &${tr}) -> string { return v.show(); }`,
  ];
  const body = [
    `let c${uid}: ${en} = ${en}::Circ(${r});`,
    `let d${uid}: ${en} = ${en}::Dot;`,
    printStr(`describe${uid}(&c${uid})`),
    printStr(`describe${uid}(&d${uid})`),
    `let p${uid}: &${tr} = &c${uid};`,
    printStr(`p${uid}.show()`),
  ];
  // Refused by llvm and wasm (E-BACKEND, no struct known for the enum's trait impl), measured on
  // seed 900; the interpreter and js run it.
  return { decls, body, lines: [`circ ${r}`, 'dot', `circ ${r}`], refuse: REFUSED_TRATOBJ };
}

// EQUALITY ON A TRAIT OBJECT, which is a construct the CHECKER refuses with E0301 ("a trait object
// cannot be compared with '=='"). It was a four-way divergence on 25 Dec - the interpreter crashed,
// js said false, llvm and wasm said true for two values that were not equal - and the checker guard
// that landed at 2ceabecd7 closed it. Nothing in the set could see that guard fire or stop firing,
// because a located refusal from the check was classified as an INVALID CORPUS ENTRY, so this unit
// is the first user of the check-refused expectation: the program must fail the check with E0301,
// a refusal with a different code is a finding, and a program that passes the check is a finding.
function unitDynEq(rng, uid) {
  const a = int(rng, 0, 9), b = int(rng, 10, 19);
  const tr = `Shape${uid}`;
  const ty = `Sq${uid}`;
  const decls = [
    `trait ${tr} { fn area(&self) -> int32; }`,
    `struct ${ty} { s: int32 }`,
    `impl ${tr} for ${ty} { fn area(&self) -> int32 { return self.s * self.s; } }`,
  ];
  const body = [
    `let a${uid}: &${tr} = &${ty} { s: ${a} };`,
    `let b${uid}: &${tr} = &${ty} { s: ${b} };`,
    printStr(`to_string(a${uid} == b${uid})`),
  ];
  // No expected lines: this program is never run. The expectation is the refusal itself.
  return { decls, body, lines: [], checkRefused: { code: 'E0301', unit: `dyneq` } };
}

function unitTraitPrim(rng, uid) {
  const n = int(rng, 0, 40);
  const tr = `Show${uid}`;
  const holder = `Hold${uid}`;
  // Per instance for the same reason as dynvecelem above: int32 is a shared receiver type, and two
  // instances of this unit in one program would otherwise declare the method twice.
  const m = `show${uid}`;
  const decls = [
    `trait ${tr} { fn ${m}(&self) -> string; }`,
    `impl ${tr} for int32 { fn ${m}(&self) -> string { return "i32 " + to_string(*self); } }`,
    `fn describe${uid}(v: &${tr}) -> string { return v.${m}(); }`,
    `struct ${holder} { w: &${tr} }`,
  ];
  const body = [
    `let n${uid}: int32 = ${n};`,
    printStr(`describe${uid}(&n${uid})`),
    `let p${uid}: &${tr} = &n${uid};`,
    printStr(`p${uid}.${m}()`),
    `let h${uid}: ${holder} = ${holder} { w: &n${uid} };`,
    printStr(`h${uid}.w.${m}()`),
  ];
  // NO REFUSAL ANY MORE, measured 26 Dec at 1304a655: this unit alone BUILDS on llvm and on wasm
  // (exit 0, both), so the E-BACKEND refusal it declared was stale. The js half of the old note still
  // holds and is what the known-divergence entry rests on - js accepts the program at build and traps
  // at run - so that entry stays; what changed is that llvm and wasm are no longer on the refusing
  // side of it. traitenum and dynopt DO still refuse on both (measured the same way), so their
  // declarations stay.
  return { decls, body, lines: [`i32 ${n}`, `i32 ${n}`, `i32 ${n}`] };
}

// Iterators. The unit is written from the doc lines section 15 states - `range(lo, hi)` with hi
// excluded, `skip`/`take`/`filter`/`map` as adapters, `fold`/`count`/`sum` as consumers, `chars`
// counting code points, and `for` over an `Iter` running the stream with `break` and `continue` -
// and every expected line is computed here from those rules. Nothing about the iter module needs a
// capability, a second file or a native target, which is why its absence from the corpus was a gap
// rather than an unreachable construct (tools/indep/COVERAGE.md).
function unitIter(rng, uid) {
  const lo = Number(int(rng, 0, 5));
  const hi = Number(int(rng, 6, 12));
  const k = Number(int(rng, 0, 2));
  const sq = [];
  for (let n = lo; n < hi; n++) if (n % 3 !== 0) sq.push(n * n);
  const folded = sq.reduce((a, b) => a + b, 0);
  const span = hi - lo;
  const taken = Math.max(0, Math.min(2, span - k));
  let sum = 0;
  for (let n = lo; n < hi; n++) sum += n;
  let acc = 0;
  for (let n = lo; n < hi; n++) { if (n === hi - 1) break; if (n === lo) continue; acc += n; }
  const body = [
    `let s${uid}: int64 = iter::range(${lo}, ${hi}).filter(|n: int64| n % 3 != 0).map(|n: int64| n * n).fold(0, |a: int64, b: int64| a + b);`,
    printInt(`s${uid}`),
    printInt(`iter::range(${lo}, ${hi}).skip(${k}).take(2).count()`),
    printInt(`iter::sum(iter::range(${lo}, ${hi}))`),
    `var acc${uid}: int64 = 0;`,
    `for x in iter::range(${lo}, ${hi}) {`,
    `  if x == ${hi - 1} { break; }`,
    `  if x == ${lo} { continue; }`,
    `  acc${uid} = acc${uid} + x;`,
    `}`,
    printInt(`acc${uid}`),
    printInt(`iter::chars("héllo").count()`),
  ];
  return { decls: ['import iter;'], body, lines: [String(folded), String(taken), String(sum), String(acc), '5'] };
}

function pickWeighted(rng, weights) {
  const total = weights.reduce((a, w) => a + w[2], 0);
  let x = rng() * total;
  for (const w of weights) { x -= w[2]; if (x < 0) return w; }
  return weights[weights.length - 1];
}

// Weights are draws per unit, and they were re-tuned on 2026-12-09 against the recorded
// distribution, where the constructs a fuzzer most needs to hammer sat at one or two appearances
// out of 273 slots while arith sat at thirteen. A budget that spends its draws on what the model
// already covers well is green about the part it exercises. The rule now: 3 everywhere, 5 or 6 for
// the constructs that were under-drawn (contract, money, contractfail, widths, recursion, secret,
// secureid), 4 for the units added later and for the weighted constructs, 2 for arith, which
// dominated. The distribution that came out of this is in tools/indep/COVERAGE.md with its seeds.
const UNITS = [
  ['arith', unitArith, 2],
  ['u64', unitU64, 3],
  ['bool', unitBool, 3],
  ['str', unitStr, 4],
  ['dec', unitDec, 4],
  ['money', unitMoney, 6],
  ['vec', unitVec, 3],
  ['struct', unitStruct, 3],
  ['enum', unitEnum, 3],
  ['opt', unitOpt, 3],
  ['result', unitResult, 3],
  ['closure', unitClosure, 4],
  ['generic', unitGeneric, 3],
  ['loop', unitLoop, 3],
  ['array', unitArray, 3],
  ['tuple', unitTuple, 3],
  ['recursion', unitRecursion, 4],
  ['trap', unitTrap, 3],
  ['unicode', unitUnicode, 3],
  ['optchain', unitOptChain, 3],
  ['vec2', unitVec2, 3],
  ['widths', unitWidths, 5],
  ['interp', unitInterp, 3],
  ['contract', unitContract, 6],
  ['contractfail', unitContractFail, 5],
  ['float', unitFloat, 3],
  ['i128', unitI128, 3],
  ['bytes', unitBytes, 3],
  ['timestamp', unitTimestamp, 3],
  ['secureid', unitSecureId, 4],
  ['secret', unitSecret, 4],
  ['fnval', unitFnVal, 3],
  ['refs', unitRefs, 3],
  ['mapset', unitMapSet, 3],
  ['nested', unitNested, 4],
  ['modvar', unitModVar, 4],
  ['ifptr', unitIfPtr, 4],
  ['blocktail', unitBlockTail, 4],
  ['ownedfield', unitOwnedField, 4],
  ['ownedtuplefield', unitOwnedTupleField, 4],
  ['ownedvecfield', unitOwnedVecField, 4],
  ['vecofstruct', unitVecOfStruct, 4],
  ['closurecap', unitClosureCap, 4],
  ['leakcopy', unitLeakCopy, 3],
  ['leakstr', unitLeakStr, 3],
  ['dynval', unitDynVal, 3],
  ['dynfield', unitDynField, 3],
  ['dynret', unitDynRet, 3],
  ['dynvec', unitDynVec, 3],
  ['dynopt', unitDynOpt, 3],
  ['dynbranch', unitDynBranch, 3],
  ['traitenum', unitTraitEnum, 4],
  ['traitprim', unitTraitPrim, 4],
  ['dynvecelem', unitDynVecElem, 4],
  ['dyneq', unitDynEq, 3],
  ['iter', unitIter, 4],
];

// ---------------------------------------------------------------------------------------------
// program assembly
// ---------------------------------------------------------------------------------------------

export function genProgram(seed, opts = {}) {
  const rng = mulberry32(seed >>> 0);
  if (opts.only && SHAPES[opts.only]) {
    const sh = SHAPES[opts.only](seed);
    return { seed, source: sh.source, units: [{ name: opts.only, fn: 'main', src: sh.source, lines: sh.lines, decls: [], call: '' }], expected: { lines: sh.lines, exit: sh.exit, trap: sh.trap,
      termination: sh.trap ? { kind: 'trap', code: sh.trap.code, message: sh.trap.message } : { kind: 'clean' } } };
  }
  const count = opts.units ?? 1 + ri(rng, 3);
  const chosen = [];
  const weights = UNITS.map(([n, f, w]) => [n, f, w]);
  if (opts.only) {
    const one = weights.find(([n]) => n === opts.only);
    if (!one) throw new Error(`gen: no unit named ${opts.only}`);
    for (let i = 0; i < (opts.units ?? 1); i++) chosen.push(one);
  } else {
    for (let i = 0; i < count; i++) chosen.push(pickWeighted(rng, weights));
  }

  const decls = [];
  const bodies = [];
  const lines = [];
  const units = [];
  let refuse = null;
  let checkRefused = null;
  const drops = [];
  let trap = null;
  for (let i = 0; i < chosen.length; i++) {
    const [name, fn] = chosen[i];
    const uid = `${i}`;
    let u;
    try {
      u = fn(rng, uid);
    } catch (e) {
      // A model-side trap while generating (an overflow the model refuses to hide) means this
      // unit cannot be generated with a known answer. Drop it rather than guess - but say so:
      // a dropped unit is a construct that was never tested, and a run that silently drops 10%
      // of its draws reports "clean" about programs it never built.
      drops.push({ name, error: String(e && e.message ? e.message : e), stack: String(e && e.stack ? e.stack.split('\n').slice(1,3).join(' | ') : '') });
      continue;
    }
    if (trap) continue; // nothing after a trap runs
    if (u.checkRefused) {
      // A PROGRAM THAT MUST FAIL THE CHECK IS GENERATED ALONE. The check stops at the first error, so
      // any other unit in the same program would be counted as drawn and never exercised - coverage
      // that is claimed rather than measured. So the earlier draws are discarded and the loop ends
      // with this one.
      checkRefused = mergeCheckRefused(checkRefused, u.checkRefused);
      decls.length = 0; bodies.length = 0; lines.length = 0; units.length = 0;
    }
    if (u.refuse) refuse = mergeRefuse(refuse, u.refuse);
    const fnName = `unit_${i}_${name}`;
    units.push({ name: `${name}#${i}`, fn: fnName, src: `fn ${fnName}() {\n  ${u.body.join('\n  ')}\n}`, lines: u.lines, decls: u.decls, call: `  ${fnName}();` });
    decls.push(...u.decls);
    bodies.push(`  ${fnName}();`);
    lines.push(...u.lines);
    if (u.trap) trap = u.trap;
    if (u.checkRefused) break;
  }
  if (!units.length) {
    const u = unitArith(rng, '0');
    units.push({ name: 'arith#0', fn: 'unit_0_arith', src: `fn unit_0_arith() {\n  ${u.body.join('\n  ')}\n}`, lines: u.lines, decls: u.decls, call: '  unit_0_arith();' });
    lines.push(...u.lines);
  }
  const source = assemble(units);
  // The expected termination is DECLARED, not inferred at the point of use. `exit: trap ? 1 : 0`
  // read as a clean exit whenever the model computed no trap, and a fixture whose termination is
  // assumed is indistinguishable from one that asserts it: the assumption is silent, and silence is
  // what a missing-trap defect hides in. The class comes from the docs, through the model's own
  // rule, and a fixture with no declared class is red rather than clean.
  // A program containing a unit a backend refuses cannot run there: the build stops before main, so
  // the declared termination on those backends is the refusal, while lines/exit/trap stay the
  // expectation for the backends that do build it. Without this the refusal is a column nobody
  // asserts, and a backend that stopped refusing would be invisible.
  const termination = refuse
    ? { kind: 'refused', code: refuse.code, backends: refuse.backends }
    : trap ? { kind: 'trap', code: trap.code, message: trap.message } : { kind: 'clean' };
  return { seed, source, units, drops, expected: { lines, exit: trap ? 1 : 0, trap, termination, ...(checkRefused ? { checkRefused } : {}) } };
}

// Two units in one program may refuse on different backends; the program refuses on the union. Two
// different codes in one program is a generator defect, not something to paper over.
// A CHECK REFUSAL IS A DIFFERENT EXPECTATION FROM A BACKEND REFUSAL, and it needs its own merger
// because it is asserted at a different stage: the program must fail `ruu check` WITH THIS CODE, and
// a program that passes the check is a guard that stopped firing. Two units that each expect a check
// refusal cannot be combined into one program - the check stops at the first error - so the second
// one is a generator bug rather than a merge.
function mergeCheckRefused(a, b) {
  if (!a) return { code: b.code, unit: b.unit };
  throw new Error(`gen: two units both expect a check refusal (${a.unit}, ${b.unit}); a program that must fail the check cannot carry two of them`);
}

function mergeRefuse(a, b) {
  if (!a) return { code: b.code, backends: [...b.backends] };
  if (a.code !== b.code) throw new Error(`gen: two units refuse with different codes (${a.code}, ${b.code})`);
  return { code: a.code, backends: [...new Set([...a.backends, ...b.backends])] };
}

// Rebuild a program from a subset of its units. Units share no names, so dropping one cannot
// break another: that is what makes unit-level shrinking safe.
export function assemble(units) {
  // Declarations are line fragments, not statements: one unit's decls open and close braces across
  // several lines, so two identical `}` lines in one block are structure and not a duplicate. What
  // repeats is a whole block, when the same unit is drawn twice (the i128 shape emits one shared
  // helper, `fn opaque128`). Dedupe the block, never the line: a first attempt deduped lines, which
  // deleted the `}` that closed `twice2` and made 18 of 101 generated programs invalid (seeds
  // 5000..5100) - the front end said `'fn' starts a declaration ... inside a function`, and that is
  // how this was found. Measured on the tree before the block dedupe: over seeds 5000..5999, 205 of
  // 1000 programs carried a block emitted twice, and none carried two blocks that differed under one
  // name, so dropping the repeat is the whole class.
  const groups = units.map((u) => u.decls ?? []);
  // Imports go first regardless of which unit was drawn first: a unit's decls land in draw order,
  // and an `import` emitted after a `fn` is a parse error, which would make the corpus fail on the
  // order of the dice rather than on anything the program does. An import is one statement on one
  // line, so a line is the right unit to dedupe it by.
  const imports = [...new Set(groups.flat().filter((d) => d.startsWith('import ')))];
  const seen = new Set();
  const rest = [];
  for (const g of groups) {
    const body = g.filter((d) => !d.startsWith('import '));
    if (!body.length) continue;
    const key = body.join('\n');
    if (seen.has(key)) continue;
    seen.add(key);
    rest.push(...body);
  }
  return [
    '// generated by tools/indep/gen.mjs; do not edit',
    ...imports,
    ...rest,
    ...units.map((u) => u.src),
    'fn main() {',
    ...units.map((u) => u.call),
    '}',
    '',
  ].join('\n');
}

export const UNIT_NAMES = UNITS.map((u) => u[0]);
