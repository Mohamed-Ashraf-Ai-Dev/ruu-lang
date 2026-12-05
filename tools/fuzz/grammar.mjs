#!/usr/bin/env node
// Grammar fuzzing: front-end robustness + cross-backend differential on generated programs.
//
//   node tools/fuzz/grammar.mjs --seed 1 --count 200 [--mode mutate|synth|bytes|all]
//                               [--out DIR] [--timeout MS] [--no-diff] [--backends js,llvm,wasm]
//                               [--budget-ms N] [--corpus DIR[,DIR...]]
//
// Modes:
//   mutate  token-level mutations of real corpus programs (examples/, conformance/programs/)
//   synth   grammar-directed random programs plus pathological inputs (deep nesting,
//           unterminated strings/comments, huge tokens, keyword soup)
//   bytes   raw byte mutations of corpus files (invalid UTF-8, NULs, truncation mid-codepoint)
//   all     rotate through the three
//
// Invariants checked on every generated program (a violation is a finding, never loosened):
//   1. `ruu check` always terminates within --timeout. A timeout or signal is a finding.
//   2. A rejected program produces at least one located diagnostic (`file:line:col: ...error[E-....]`).
//      A non-zero exit without one is a finding (class `unlocated-error`).
//   3. The front end never crashes: no node exception stack, no "internal error", no panic.
//      (class `crash`).
//   4. Differential (accepted programs, default js column): interpreter and compiled output agree
//      on stdout bytes, exit status and trap message+line:col, exactly as conformance/run.js
//      compares. Classes: timeout, build-failed, stdout, status, stderr-location, stderr.
//
// A program the front end rejects cleanly is not a finding; it is the generator doing its job.
// Determinism: program N depends only on seed N, so `--seed S --count 1` reproduces exactly the
// program a finding came from. Findings are deduplicated by signature; only the first occurrence
// is written to <out>/<class>-seed<N>/ with program.ruu, captured output and meta.json.
//
// Importable: tests/fuzz_grammar.test.js uses the exported pieces with fixed seeds.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const CLI = join(ROOT, 'bin', 'ruu.js');

// ---------- PRNG ----------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ri = (rng, n) => Math.floor(rng() * n);
const pick = (rng, arr) => arr[ri(rng, arr.length)];

// ---------- corpus ----------
export function loadCorpus(dirs) {
  const files = [];
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).filter((f) => f.endsWith('.ruu')).sort()) files.push(join(d, f));
  }
  return files.map((p) => ({ path: p, src: readFileSync(p, 'utf8') }));
}
const defaultCorpusDirs = [join(ROOT, 'examples'), join(ROOT, 'conformance', 'programs')];

// ---------- tokenizer (mutation-facing; strings and numbers stay whole) ----------
const OPS = ['..=', '<<=', '>>=', '...', '::', '->', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '<<', '>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '..', '+', '-', '*', '/', '%', '=', '<', '>', '!', '&', '|', '^', '~', '(', ')', '[', ']', '{', '}', ',', ';', ':', '.', '?', '@', '#'];
export function tokenize(src) {
  const toks = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = e < 0 ? n : e; continue; }
    if (c === '/' && src[i + 1] === '*') {
      let depth = 1; i += 2;
      while (i < n && depth) { if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; } else if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; } else i++; }
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== '"') { if (src[j] === '\\') j++; j++; }
      toks.push({ k: 'str', v: src.slice(i, Math.min(j + 1, n)) }); i = Math.min(j + 1, n); continue;
    }
    if (/[0-9]/.test(c)) {
      const m = src.slice(i).match(/^(0x[0-9a-fA-F_]+|0b[01_]+|[0-9][0-9_]*(\.[0-9][0-9_]*)?([eE][+-]?[0-9]+)?d?)/);
      toks.push({ k: 'num', v: m[0] }); i += m[0].length; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
      toks.push({ k: 'id', v: m[0] }); i += m[0].length; continue;
    }
    let matched = null;
    for (const op of OPS) { if (src.startsWith(op, i)) { matched = op; break; } }
    if (matched) { toks.push({ k: 'op', v: matched }); i += matched.length; continue; }
    toks.push({ k: 'op', v: c }); i++;
  }
  return toks;
}

const KEYWORDS = 'let var const fn return if else while for in loop break continue match struct enum trait impl module import pub true false none async await unsafe shield seal rule require ensure invariant assert verify atomic old extern move ref mut as where type dyn self Self'.split(' ');
const TYPE_POOL = ['int8', 'int16', 'int32', 'int64', 'int128', 'uint8', 'uint16', 'uint32', 'uint64', 'bool', 'string', 'float32', 'float64', 'decimal', 'byte', 'Vec<int32>', 'Vec<string>', '?int32', '?string', '(int32, int32)', '[int32; 4]'];
const ID_POOL = ['a', 'b', 'c', 'x', 'y', 'z', 'n', 'm', 'acc', 'tmp', 'value', 'count', 'result', 'item', 'total', 'data'];
const OP_POOL = ['+', '-', '*', '/', '%', '==', '!=', '<', '<=', '>', '>=', '&&', '||', '&', '|', '^', '<<', '>>', '??', '=', '+=', '-=', '..', '..='];
const PUNCT_POOL = ['(', ')', '[', ']', '{', '}', ',', ';', ':', '::', '.', '?.', '?', '->', '=>'];

function genNum(rng) {
  const r = rng();
  if (r < 0.2) return String(ri(rng, 100));
  if (r < 0.35) return String(BigInt(ri(rng, 1e9)) * (rng() < 0.5 ? -1n : 1n));
  if (r < 0.45) return '0x' + (2n ** BigInt(4 + ri(rng, 60)) - 1n).toString(16);
  if (r < 0.55) return '0b' + Array.from({ length: 1 + ri(rng, 24) }, () => (rng() < 0.5 ? '0' : '1')).join('');
  if (r < 0.65) return (rng() * 1e6).toFixed(1 + ri(rng, 8));
  if (r < 0.75) return (rng() * 100).toFixed(2) + 'd';
  if (r < 0.85) return String(2n ** BigInt(30 + ri(rng, 100)));
  if (r < 0.95) return String(ri(rng, 1e6)) + '_' + String(ri(rng, 1e6));
  return String(ri(rng, 2 ** 31));
}
function genStr(rng) {
  const parts = [];
  const n = ri(rng, 5);
  for (let i = 0; i < n; i++) {
    const r = rng();
    if (r < 0.4) parts.push(String.fromCharCode(97 + ri(rng, 26)));
    else if (r < 0.5) parts.push('\\n');
    else if (r < 0.6) parts.push('\\t');
    else if (r < 0.7) parts.push('\\u{' + ri(rng, 0x2fff).toString(16) + '}');
    else if (r < 0.8) parts.push('{x}');
    else if (r < 0.9) parts.push('{{');
    else parts.push('μ🙂́');
  }
  return '"' + parts.join('') + '"';
}

// ---------- mode: mutate ----------
const MUTS = ['del', 'dup', 'swap', 'rep-op', 'rep-kw', 'rep-num', 'rep-str', 'ins', 'splice', 'trunc'];
export function mutate(src, rng, corpusToks, maxMutations = 4) {
  let toks = tokenize(src);
  if (!toks.length) return src;
  const k = 1 + ri(rng, maxMutations);
  const applied = [];
  for (let m = 0; m < k && toks.length; m++) {
    const kind = pick(rng, MUTS);
    const i = ri(rng, toks.length);
    switch (kind) {
      case 'del': toks.splice(i, 1); break;
      case 'dup': toks.splice(i, 0, toks[i]); break;
      case 'swap': if (i + 1 < toks.length) { [toks[i], toks[i + 1]] = [toks[i + 1], toks[i]]; } break;
      case 'rep-op': if (toks[i].k === 'op') toks[i] = { k: 'op', v: pick(rng, [...OP_POOL, ...PUNCT_POOL]) }; break;
      case 'rep-kw': if (toks[i].k === 'id') toks[i] = { k: 'id', v: rng() < 0.6 ? pick(rng, KEYWORDS) : pick(rng, ID_POOL) }; break;
      case 'rep-num': if (toks[i].k === 'num') toks[i] = { k: 'num', v: genNum(rng) }; break;
      case 'rep-str': if (toks[i].k === 'str') toks[i] = { k: 'str', v: genStr(rng) }; break;
      case 'ins': {
        const pool = rng() < 0.5 ? [...OP_POOL, ...PUNCT_POOL] : [...KEYWORDS, ...ID_POOL];
        toks.splice(i, 0, { k: 'op', v: pick(rng, pool) }); break;
      }
      case 'splice': {
        const other = pick(rng, corpusToks);
        if (other.length) {
          const oi = ri(rng, other.length);
          const span = other.slice(oi, oi + 1 + ri(rng, 8));
          toks.splice(i, 1 + ri(rng, 4), ...span);
        }
        break;
      }
      case 'trunc': toks = toks.slice(0, Math.max(1, i)); break;
    }
    applied.push(kind);
  }
  return { text: toks.map((t) => t.v).join(' '), applied };
}

// ---------- mode: synth ----------
function synthExpr(rng, depth, scope) {
  const r = rng();
  if (depth <= 0 || r < 0.3) {
    const c = rng();
    if (c < 0.35) return genNum(rng);
    if (c < 0.5 && scope.length) return pick(rng, scope);
    if (c < 0.6) return genStr(rng);
    if (c < 0.7) return pick(rng, ['true', 'false', 'none']);
    if (c < 0.85) return pick(rng, ID_POOL);
    return '[' + Array.from({ length: ri(rng, 4) }, () => synthExpr(rng, 0, scope)).join(', ') + ']';
  }
  const c = rng();
  if (c < 0.45) return synthExpr(rng, depth - 1, scope) + ' ' + pick(rng, ['+', '-', '*', '/', '%', '==', '!=', '<', '>', '&&', '||', '&', '|', '<<', '>>', '??']) + ' ' + synthExpr(rng, depth - 1, scope);
  if (c < 0.55) return pick(rng, ['-', '!', '~']) + synthExpr(rng, depth - 1, scope);
  if (c < 0.65) return '(' + synthExpr(rng, depth - 1, scope) + ')';
  if (c < 0.72) return synthExpr(rng, depth - 1, scope) + ' as ' + pick(rng, TYPE_POOL);
  if (c < 0.8) return 'if ' + synthExpr(rng, depth - 1, scope) + ' { ' + synthExpr(rng, depth - 1, scope) + ' } else { ' + synthExpr(rng, depth - 1, scope) + ' }';
  if (c < 0.86) return 'to_string(' + synthExpr(rng, depth - 1, scope) + ')';
  if (c < 0.92) return synthExpr(rng, depth - 1, scope) + '[' + synthExpr(rng, depth - 1, scope) + ']';
  return synthExpr(rng, depth - 1, scope) + '.' + pick(rng, ['len', 'get', 'push', 'x']) + '(' + synthExpr(rng, depth - 1, scope) + ')';
}
function synthStmt(rng, depth, scope) {
  const c = rng();
  if (c < 0.25) { const name = pick(rng, ID_POOL) + (scope.length ? ri(rng, 3) : ''); scope.push(name); return (rng() < 0.5 ? 'let ' : 'var ') + name + (rng() < 0.5 ? ': ' + pick(rng, TYPE_POOL) : '') + ' = ' + synthExpr(rng, depth, scope) + ';'; }
  if (c < 0.4) return 'print(' + (rng() < 0.7 ? 'to_string(' + synthExpr(rng, depth, scope) + ')' : genStr(rng)) + ');';
  if (c < 0.5 && scope.length) return pick(rng, scope) + ' ' + pick(rng, ['=', '+=', '-=']) + ' ' + synthExpr(rng, depth, scope) + ';';
  if (c < 0.6) return 'if ' + synthExpr(rng, depth, scope) + ' { ' + synthStmt(rng, depth - 1, scope.slice()) + ' }' + (rng() < 0.5 ? ' else { ' + synthStmt(rng, depth - 1, scope.slice()) + ' }' : '');
  if (c < 0.68) return 'while ' + synthExpr(rng, depth, scope) + ' { ' + synthStmt(rng, depth - 1, scope.slice()) + ' }';
  if (c < 0.76) return 'for ' + pick(rng, ID_POOL) + ' in ' + synthExpr(rng, depth, scope) + ' { ' + synthStmt(rng, depth - 1, scope.slice()) + ' }';
  if (c < 0.84) return 'match ' + synthExpr(rng, depth, scope) + ' { ' + pick(rng, ID_POOL) + ' => ' + synthExpr(rng, depth - 1, scope) + ', _ => ' + synthExpr(rng, depth - 1, scope) + ' }';
  if (c < 0.9) return 'assert ' + synthExpr(rng, depth, scope) + ';';
  if (c < 0.95) return synthExpr(rng, depth, scope) + ';';
  return 'return ' + synthExpr(rng, depth, scope) + ';';
}
export function synth(rng) {
  const shape = rng();
  // pathological shapes, ~35%
  if (shape < 0.08) { // deep nesting
    const depth = 50 + ri(rng, 20000);
    const open = pick(rng, ['(', '[', '{']);
    const close = { '(': ')', '[': ']', '{': '}' }[open];
    return 'fn main() { print(to_string(' + open.repeat(depth) + '1' + close.repeat(depth) + ')); }';
  }
  if (shape < 0.14) { // unterminated constructs
    return pick(rng, [
      'fn main() { print("abc',
      'fn main() { /* comment',
      'fn main() { /* a /* b */ ',
      'fn main() { print("x {y',
      'fn main() { let s = "a \\',
      'fn main() { print("{{}")}',
    ]);
  }
  if (shape < 0.2) { // huge tokens
    const what = rng();
    if (what < 0.33) return 'fn main() { let ' + 'a'.repeat(100 + ri(rng, 20000)) + ' = 1; }';
    if (what < 0.66) return 'fn main() { let x = ' + '9'.repeat(100 + ri(rng, 20000)) + '; }';
    return 'fn main() { print("' + 'ab'.repeat(50 + ri(rng, 10000)) + '"); }';
  }
  if (shape < 0.28) { // keyword soup
    return Array.from({ length: 5 + ri(rng, 60) }, () => pick(rng, [...KEYWORDS, ...PUNCT_POOL, ...OP_POOL])).join(' ');
  }
  if (shape < 0.35) { // reserved words as names
    return 'fn ' + pick(rng, ['seal', 'ref', 'where', 'move', 'type', 'dyn']) + '() {}\nfn main() { let ' + pick(rng, KEYWORDS) + ' = 1; }';
  }
  if (shape < 0.4) { // bug class: an enum associated fn that returns the enum, then matched
    const name = pick(rng, ['make', 'pick', 'next', 'step']);
    const n = ri(rng, 9);
    return 'enum E { A, B, C }\nimpl E {\n  fn ' + name + '(n: int64) -> E {\n'
      + '    if n % 3 == 0 { return E::A; }\n    if n % 3 == 1 { return E::B; }\n    return E::C;\n  }\n}\n'
      + 'fn main() {\n  let v = E::' + name + '(' + n + ');\n  match v {\n'
      + '    A => { print("A"); }\n    B => { print("B"); }\n    C => { print("C"); }\n  }\n}\n';
  }
  if (shape < 0.45) { // bug class: a user impl on the built-in Vec<T>
    const which = rng();
    if (which < 0.34) return 'impl Vec<int64> {\n  fn total(&self) -> int64 {\n    var s: int64 = 0;\n    for x in self { s = s + x; }\n    return s;\n  }\n}\nfn main() {\n  let v: Vec<int64> = Vec::from([1, 2, 3]);\n  print(to_string(v.total()));\n}\n';
    if (which < 0.67) return 'impl Vec<int64> {\n  fn bump(&mut self) {\n    if self.len() > 0 { self.set(0, self.get(0) + 1); }\n  }\n  fn first_or(&self, d: int64) -> int64 {\n    if self.len() == 0 { return d; }\n    return self.get(0);\n  }\n}\nfn main() {\n  var v: Vec<int64> = Vec::from([5, 6]);\n  v.bump();\n  print(to_string(v.first_or(-1)));\n  let e: Vec<int64> = Vec::new();\n  print(to_string(e.first_or(-1)));\n}\n';
    if (which < 0.84) return 'impl Vec<string> {\n  fn joined(&self) -> string {\n    return string::join(self, "+");\n  }\n}\nfn main() {\n  let v: Vec<string> = Vec::from(["a", "b"]);\n  print(v.joined());\n}\n';
    return 'impl<T> Vec<T> {\n  fn second_len(&self) -> uint64 {\n    if self.len() < 2 { return 0; }\n    return self.len() - 1;\n  }\n}\nfn main() {\n  let v: Vec<int64> = Vec::from([1, 2, 3]);\n  print(to_string(v.second_len()));\n}\n';
  }
  // structured random program, ~65%
  const scope = [];
  const nFns = ri(rng, 3);
  const fns = [];
  for (let i = 0; i < nFns; i++) {
    const p = pick(rng, ID_POOL) + '_p';
    fns.push(`fn f${i}(${p}: ${pick(rng, TYPE_POOL)}) -> ${pick(rng, TYPE_POOL)} {\n  ${Array.from({ length: 1 + ri(rng, 4) }, () => synthStmt(rng, 2, [p])).join('\n  ')}\n}`);
  }
  const maybeStruct = rng() < 0.3 ? `struct S${ri(rng, 9)} { x: ${pick(rng, TYPE_POOL)}, y: ${pick(rng, TYPE_POOL)} }` : '';
  const body = Array.from({ length: 2 + ri(rng, 10) }, () => synthStmt(rng, 2 + ri(rng, 2), scope)).join('\n  ');
  return [...fns, maybeStruct, `fn main() {\n  ${body}\n}`].filter(Boolean).join('\n\n');
}

// ---------- mode: bytes ----------
export function byteMutate(buf, rng) {
  const b = Buffer.from(buf);
  const k = 1 + ri(rng, 4);
  for (let m = 0; m < k && b.length; m++) {
    const kind = pick(rng, ['flip', 'ins', 'del', 'trunc', 'dup-run', 'badbyte']);
    const i = ri(rng, b.length);
    switch (kind) {
      case 'flip': b[i] = b[i] ^ (1 << ri(rng, 8)); break;
      case 'ins': return Buffer.concat([b.subarray(0, i), Buffer.from([ri(rng, 256)]), b.subarray(i)]);
      case 'del': return Buffer.concat([b.subarray(0, i), b.subarray(i + 1)]);
      case 'trunc': return b.subarray(0, Math.max(1, i));
      case 'dup-run': { const len = 1 + ri(rng, 40); return Buffer.concat([b.subarray(0, i), b.subarray(i, i + len), b.subarray(i)]); }
      case 'badbyte': b[i] = pick(rng, [0x00, 0xff, 0xfe, 0xc3, 0xed, 0xa0, 0x80, 0xef, 0xbb, 0xbf]); break;
    }
  }
  return b;
}

// ---------- running + classification ----------
export function sh(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', timeout: opts.timeout ?? 8000, maxBuffer: 64 << 20, cwd: opts.cwd, input: opts.input });
  return {
    status: r.status, signal: r.signal, timedOut: r.error?.code === 'ETIMEDOUT',
    stdout: r.stdout ?? '', stderr: r.stderr ?? '',
    spawnError: r.error && r.error.code !== 'ETIMEDOUT' ? String(r.error.message) : null,
  };
}
const LOCATED = /:\d+:\d+: (error|warning)\[/;
const CRASHY = /(node:internal|^\s+at\s+.*\((?:.*node_modules|.*internal)|Maximum call stack size exceeded|UnhandledPromiseRejection|internal error|thread '.*' panicked)/m;
export function classifyCheck(r) {
  if (r.timedOut) return { cls: 'timeout', why: 'ruu check timed out' };
  if (r.signal) return { cls: 'crash', why: `killed by signal ${r.signal}` };
  if (r.spawnError) return { cls: 'crash', why: `spawn error: ${r.spawnError}` };
  if (CRASHY.test(r.stderr)) return { cls: 'crash', why: 'stderr looks like a host crash: ' + r.stderr.split('\n').slice(0, 3).join(' | ') };
  if (r.status === 0) return { cls: 'accept' };
  if (LOCATED.test(r.stderr)) return { cls: 'reject-ok' };
  return { cls: 'unlocated-error', why: `exit ${r.status} without a located diagnostic: ` + r.stderr.split('\n').slice(0, 3).join(' | ') };
}

function parseTrap(stderr) {
  const m = stderr.match(/^.*?:(\d+):(\d+): runtime error (.*)$/m);
  return m ? { line: +m[1], col: +m[2], message: m[3].trim() } : null;
}
const isLocatedRefusal = (stderr) => /:\d+:\d+: .*error\[/.test(stderr);

// Differential one accepted program across the given backends. Returns null when clean, else a finding.
export function differential(text, backends, timeout) {
  const tmp = mkdtempSync(join(tmpdir(), 'ruu-gf-'));
  try {
    const fresh = () => { const d = mkdtempSync(join(tmp, 'wd-')); writeFileSync(join(d, 'prog.ruu'), text); return d; };
    const runRef = () => sh(process.execPath, [CLI, 'run', '--cap=args,env', 'prog.ruu'], { cwd: fresh(), timeout });
    const ref = runRef();
    if (ref.timedOut || ref.signal) return { cls: 'slow', why: 'reference run did not finish; not comparable' };
    const ref2 = runRef();
    if (ref2.timedOut || ref2.signal) return { cls: 'slow', why: 'second reference run did not finish; not comparable' };
    const sameRef = ref.stdout === ref2.stdout && ref.status === ref2.status && JSON.stringify(parseTrap(ref.stderr)) === JSON.stringify(parseTrap(ref2.stderr));
    if (!sameRef) return { cls: 'nondet', why: 'reference output differs between two runs; skipped' };
    const refTrap = parseTrap(ref.stderr);
    // A program the reference refuses at run stage (no main, located front-end error that check
    // let through, ...) is not comparable by output. Every backend must refuse it the same way:
    // building and running it successfully is a finding, a different refusal code is a finding.
    if (!refTrap && ref.status !== 0) {
      const refCode = (ref.stderr.match(/error\[(E-[A-Z0-9]+)\]/) ?? [])[1];
      if (!refCode) return { cls: 'crash', why: 'reference `ruu run` failed without a trap or located error: ' + ref.stderr.split('\n').slice(0, 3).join(' | ') };
      for (const b of backends) {
        const out = join(tmp, 'out-' + b);
        const bwd = fresh();
        const bd = sh(process.execPath, [CLI, 'build', '--cap=args,env', 'prog.ruu', `--backend=${b}`, `--out=${out}`], { cwd: bwd, timeout: Math.max(timeout, b === 'js' ? timeout : 60000) });
        if (bd.status === 0) return { cls: 'build-should-fail', backend: b, why: `reference refuses with ${refCode} but ${b} built and ran it`, ref, got: bd };
        const bCode = (bd.stderr.match(/error\[(E-[A-Z0-9]+)\]/) ?? [])[1];
        if (bCode !== refCode) return { cls: 'refusal-differs', backend: b, why: `reference refuses with ${refCode}, ${b} build fails with ${bCode ?? 'an unlocated error'}: ${bd.stderr.split('\n').slice(0, 3).join(' | ')}`, ref, got: bd };
      }
      return { cls: 'refuse-pass' };
    }
    for (const b of backends) {
      const out = join(tmp, 'out-' + b);
      const bwd = fresh();
      const bd = sh(process.execPath, [CLI, 'build', '--cap=args,env', 'prog.ruu', `--backend=${b}`, `--out=${out}`], { cwd: bwd, timeout: Math.max(timeout, b === 'js' ? timeout : 60000) });
      if (bd.timedOut) return { cls: 'build-timeout', backend: b, why: 'build timed out' };
      if (bd.status !== 0) {
        if (/error\[E-BACKEND\]/.test(bd.stderr) && isLocatedRefusal(bd.stderr)) continue; // declared subset gap
        if (/is not available here/.test(bd.stderr)) continue;
        return { cls: 'build-failed', backend: b, why: bd.stderr.split('\n').slice(0, 4).join(' | '), build: bd };
      }
      const runLine = bd.stdout.match(/^run it with: (.*)$/m);
      if (!runLine) return { cls: 'build-failed', backend: b, why: 'build printed no "run it with:" line', build: bd };
      const parts = runLine[1].trim().split(/\s+/);
      const cmd = parts[0] === 'node' ? process.execPath : resolve(bwd, parts[0]);
      const argv = parts[0] === 'node' ? parts.slice(1).map((p) => resolve(bwd, p)) : parts.slice(1);
      const rn = sh(cmd, argv, { cwd: fresh(), timeout });
      if (rn.timedOut) return { cls: 'timeout', backend: b, why: `compiled ${b} program timed out (reference finished)` };
      const gotTrap = parseTrap(rn.stderr);
      if (rn.stdout !== ref.stdout) {
        let i = 0; while (i < ref.stdout.length && ref.stdout[i] === rn.stdout[i]) i++;
        return { cls: 'stdout', backend: b, why: `stdout differs at char ${i}: ref ${JSON.stringify(ref.stdout.slice(i, i + 60))} vs got ${JSON.stringify(rn.stdout.slice(i, i + 60))}`, ref, got: rn };
      }
      if (rn.status !== ref.status) return { cls: 'status', backend: b, why: `exit ref=${ref.status} got=${rn.status}`, ref, got: rn };
      if (JSON.stringify(refTrap) !== JSON.stringify(gotTrap)) {
        const onlyLoc = refTrap && gotTrap && refTrap.message === gotTrap.message;
        return { cls: onlyLoc ? 'stderr-location' : 'stderr', backend: b, why: `trap ref=${JSON.stringify(refTrap)} got=${JSON.stringify(gotTrap)}`, ref, got: rn };
      }
    }
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------- per-seed program generation ----------
export function genProgram(seed, mode, corpus, corpusToks) {
  const rng = mulberry32(seed * 2654435761 >>> 0);
  const m = mode === 'all' ? ['mutate', 'synth', 'bytes'][seed % 3] : mode;
  if (m === 'synth') return { mode: m, text: synth(rng), corpusFile: null };
  const entry = corpus[ri(rng, corpus.length)];
  if (!entry) return { mode: m, text: 'fn main() {}', corpusFile: null };
  if (m === 'bytes') return { mode: m, buf: byteMutate(Buffer.from(entry.src, 'utf8'), rng), corpusFile: entry.path };
  const r = mutate(entry.src, rng, corpusToks, 4);
  return { mode: m, text: r.text, corpusFile: entry.path, applied: r.applied };
}

// ---------- CLI ----------
function main() {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => {
    const eq = args.find((x) => x.startsWith(`--${name}=`));
    if (eq) return eq.split('=')[1];
    const i = args.indexOf(`--${name}`);
    if (i >= 0 && i + 1 < args.length && !args[i + 1].startsWith('--')) return args[i + 1];
    return dflt;
  };
  const seed0 = +opt('seed', 1), count = +opt('count', 100);
  const mode = opt('mode', 'mutate');
  const outDir = opt('out', 'fuzz-findings-grammar');
  const timeout = +opt('timeout', 8000);
  const diff = !args.includes('--no-diff');
  const backends = opt('backends', 'js').split(',').filter(Boolean);
  const budgetMs = +opt('budget-ms', 0);
  const corpusDirs = opt('corpus', null) ? opt('corpus').split(',') : defaultCorpusDirs;
  const corpus = loadCorpus(corpusDirs);
  const corpusToks = corpus.map((c) => tokenize(c.src));
  if (!corpus.length && (mode === 'mutate' || mode === 'bytes' || mode === 'all')) { console.error('grammar: corpus is empty'); process.exit(3); }

  const counts = {};
  const seen = new Map();
  let findings = 0, ran = 0;
  const t0 = Date.now();
  const bump = (k) => { counts[k] = (counts[k] ?? 0) + 1; };
  for (let s = seed0; s < seed0 + count; s++) {
    if (budgetMs && Date.now() - t0 > budgetMs) { console.log(`budget exhausted at seed ${s}`); break; }
    ran++;
    const g = genProgram(s, mode, corpus, corpusToks);
    const tmp = mkdtempSync(join(tmpdir(), 'ruu-gfc-'));
    const file = join(tmp, 'prog.ruu');
    if (g.buf) writeFileSync(file, g.buf); else writeFileSync(file, g.text);
    const chk = sh(process.execPath, [CLI, 'check', file], { timeout });
    const cls = classifyCheck(chk);
    rmSync(tmp, { recursive: true, force: true });
    let finding = null;
    if (cls.cls === 'accept') {
      bump('accept');
      if (diff) {
        const d = differential(g.buf ?? g.text, backends, timeout);
        if (d) {
          if (d.cls === 'nondet' || d.cls === 'slow' || d.cls === 'refuse-pass') bump(d.cls);
          else finding = { cls: d.cls, why: `[${d.backend}] ${d.why}`, stage: 'differential' };
        } else bump('diff-pass');
      }
    } else if (cls.cls === 'reject-ok') bump('reject-ok');
    else finding = { cls: cls.cls, why: cls.why, stage: 'check' };

    if (finding) {
      const sig = finding.cls + '|' + (finding.why ?? '').replace(/\d+/g, '#').slice(0, 120);
      if (seen.has(sig)) { bump('duplicate'); seen.get(sig).count++; }
      else {
        seen.set(sig, { count: 1 });
        findings++;
        bump('finding-' + finding.cls);
        const dir = join(outDir, `${finding.cls}-seed${s}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'program.ruu'), g.buf ?? g.text);
        writeFileSync(join(dir, 'check.stdout'), chk.stdout);
        writeFileSync(join(dir, 'check.stderr'), chk.stderr);
        writeFileSync(join(dir, 'meta.json'), JSON.stringify({
          seed: s, mode: g.mode, class: finding.cls, stage: finding.stage, why: finding.why,
          corpusFile: g.corpusFile, applied: g.applied ?? null,
          repro: `node tools/fuzz/grammar.mjs --seed ${s} --count 1 --mode ${g.mode} --timeout ${timeout}${diff ? '' : ' (run without --no-diff)'} `,
          check_exit: chk.status, check_signal: chk.signal,
        }, null, 2) + '\n');
        console.log(`FINDING ${finding.cls} seed=${s} (${finding.stage}) ${finding.why ?? ''}`);
      }
    }
  }
  console.log(`grammar fuzz: mode=${mode} seeds ${seed0}..${seed0 + ran - 1} (${ran} programs, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  for (const [k, v] of Object.entries(counts).sort()) console.log(`  ${k}: ${v}`);
  console.log(`unique findings: ${findings}`);
  process.exit(findings ? 1 : 0);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
