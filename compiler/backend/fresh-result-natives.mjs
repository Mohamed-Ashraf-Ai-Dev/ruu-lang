// Regenerates the two ownership tables that let a call's result be freed by its caller:
//
//   FRESH_RESULT_NATIVES  every `char*` native whose EVERY return builds a new Result block
//                         (std_res / std_ok_* / std_err*). Freeing one at the call site is safe;
//                         freeing a native that can return a cached or static block is a double free.
//   FRESH_BYTES_NATIVES   every `char*` native whose EVERY return builds a new bin block
//                         (bin_from / bin_new / crypto_block / ruu_rt_alloc). Same rule, same danger.
//
// Both are derived from the runtime source the compiler actually ships (llvmInternals.RUU_RT_C), so the
// comment above the tables stops being a claim and becomes a description.
//
//   node compiler/backend/fresh-result-natives.mjs                       diff against the tables in llvm.js
//   node compiler/backend/fresh-result-natives.mjs --check               the same diff, but any name the
//                                                                        runtime proves fresh and the
//                                                                        tables do not list exits 1
//   node compiler/backend/fresh-result-natives.mjs --write --accept=a,b  add the entries a person named
//
// THE DIFF IS THE SAFETY CHECK, and it is reported in both directions by name:
//   marked but not fresh - the table claims an ownership the source does not prove. This is a
//                         use-after-free waiting to happen, so each one has to be explained or removed.
//   fresh but unmarked  - a leak the tables could close, and the reason a set cannot be guessed at.
//
// THE HELPER-RETURN RULE. The first rule read only the return expression itself, so a native that
// builds its block in a local and returns the local (`char* o = bin_new(n); ... return o;`), or that
// hands back a helper's block (`return ruu_std_crypto_to_hex(b);`), looked like it proved nothing, and
// --write had to refuse rather than delete the 28 entries it could not see. A freshness proof now
// follows those shapes, by recursion over the call graph with a memo and a cycle refusal. It stays
// conservative in the one direction that matters: an unproved shape is never marked, because an
// unmarked fresh native leaks while a wrongly marked one is freed twice.
//
// A return expression proves fresh-in-family F when it is:
//   - an F constructor: std_res / std_ok_* / std_err* for Result; bin_from / bin_new / crypto_block /
//     ruu_rt_alloc for bytes;
//   - a call to a function this same proof accepts for F;
//   - `A ? B : C` where both arms prove fresh-in-F;
//   - a local name whose EVERY assignment in the body is one of the above and which is returned -
//     exactly one assignment, and not an uninitialised declaration;
//   - any of the above behind a `(char*)` cast.
//
// It proves NOTHING, and the function is reported in its own class instead, when a return is:
//   - a PARAMETER. `{ return (char*)a; }` hands the caller its own block back: an alias, not a copy.
//     binary::copy is exactly this, and marking it would free the caller's buffer under it. This class
//     is printed by name because it is the one shape a sloppier rule would accept.
//   - a local filled through a pointer by the callee (`char* err = NULL; fs_abs(p, &err); return err;`).
//     The write happens inside the callee and is invisible here, so the initialiser is not the value.
//   - a local with more than one assignment, or one assigned an expression this proof does not accept.
//   - a call to a function this proof does not accept for F, or to anything it cannot see.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from './llvm.js';
import { STD_TYPES } from '../../std/signatures.js';
import * as ty from '../types/types.js';

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, 'llvm.js');
const src = readFileSync(file, 'utf8');
const rt = llvmInternals.RUU_RT_C;
const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};

// Comments out first: a `return` inside a comment is not a return path, and one of the runtime's
// comments quotes a return expression verbatim.
const strip = (c) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

function bodies(text) {
  const out = new Map();
  const head = /\bchar\s*\*\s*([A-Za-z_]\w*)\s*\(/g;
  let m;
  while ((m = head.exec(text))) {
    // head.lastIndex is just past the '(' of the parameter list, so the scan starts one level in.
    let i = head.lastIndex, depth = 1, seen = false, end = -1;
    for (; i < text.length; i++) {
      const ch = text[i];
      if (ch === '(') depth++;
      else if (ch === ')') { depth--; if (depth === 0) seen = true; }
      else if (ch === '{' && seen) { break; }
    }
    if (i >= text.length) continue;
    let d = 0, j = i;
    for (; j < text.length; j++) {
      if (text[j] === '{') d++;
      else if (text[j] === '}') { d--; if (d === 0) { end = j; break; } }
    }
    if (end < 0) continue;
    // The slice starts at the '(' of the PARAMETER LIST, not at the body's '{': the proof has to know
    // which names are parameters, because returning one is an alias and never a fresh block.
    out.set(m[1], text.slice(head.lastIndex - 1, end + 1));
  }
  return out;
}

const RESULT_CTOR = /^\s*(std_res\s*\(|std_ok_|std_err)/;
const BYTES_CTOR = /^\s*(bin_from\s*\(|bin_new\s*\(|crypto_block\s*\(|ruu_rt_alloc\s*\()/;
const ctorFamily = (e) => (RESULT_CTOR.test(e) ? 'result' : BYTES_CTOR.test(e) ? 'bytes' : null);

const returns = (body) => [...body.matchAll(/\breturn\b([^;]*);/g)].map((x) => x[1].trim());

// The parameter names, so a bare name can be told apart from a local: returning a parameter is the
// alias case, and it is the one that must never be marked fresh.
const params = (body) => {
  const open = body.indexOf('(');
  let depth = 0, close = -1;
  for (let i = open; i < body.length; i++) {
    if (body[i] === '(') depth++;
    else if (body[i] === ')') { depth--; if (!depth) { close = i; break; } }
  }
  const list = close > open ? body.slice(open + 1, close) : '';
  return new Set([...list.matchAll(/([A-Za-z_]\w*)\s*(?:,|$)/g)].map((x) => x[1]));
};

// `A ? B : C` at the top level of the expression, or null. A nested ternary is left unclassified
// rather than guessed at.
function topTernary(e) {
  let depth = 0, q = -1;
  for (let i = 0; i < e.length; i++) {
    const c = e[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === '?' && depth === 0) { q = i; break; }
  }
  if (q < 0) return null;
  let d2 = 0, colon = -1;
  for (let i = q + 1; i < e.length; i++) {
    const c = e[i];
    if ('([{'.includes(c)) d2++;
    else if (')]}'.includes(c)) d2--;
    else if (c === '?' && d2 === 0) return null;
    else if (c === ':' && d2 === 0) { colon = i; break; }
  }
  if (colon < 0) return null;
  return [e.slice(q + 1, colon).trim(), e.slice(colon + 1).trim()];
}

// One return expression, classified. Nothing here decides freshness: it says what the expression IS,
// and prove() decides whether that is a fresh block in a given family.
function classify(expr, paramNames) {
  let x = expr.trim();
  const cast = /^\(\s*(?:const\s+)?(?:char|unsigned\s+char)\s*\*\s*\)\s*/.exec(x);
  if (cast) x = x.slice(cast[0].length).trim();
  const fam = ctorFamily(x);
  if (fam) return { kind: 'ctor', fam };
  if (/^[A-Za-z_]\w*$/.test(x)) return paramNames.has(x) ? { kind: 'alias', name: x } : { kind: 'local', name: x };
  const call = /^([A-Za-z_]\w*)\s*\(/.exec(x);
  if (call && x.endsWith(')')) {
    // The call must be the whole expression: its own closing paren has to be the last character.
    let depth = 0, end = -1;
    for (let i = call[0].length - 1; i < x.length; i++) {
      const c = x[i];
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (!depth) { end = i; break; } }
    }
    if (end === x.length - 1) return { kind: 'call', fn: call[1] };
  }
  const q = topTernary(x);
  if (q) return { kind: 'cond', a: q[0], b: q[1] };
  return { kind: 'other', expr: x };
}

// Every assignment to a `char*` local in a body, with declaration spans recorded first so a
// declaration is not counted twice as an assignment.
function locals(body) {
  const map = new Map();
  const spans = [];
  const add = (n, rhs) => { if (!map.has(n)) map.set(n, []); map.get(n).push(rhs.trim()); };
  for (const m of body.matchAll(/\bchar\s*\*\s*([A-Za-z_]\w*)\s*(=\s*([^;]+))?;/g)) {
    spans.push([m.index, m.index + m[0].length]);
    add(m[1], m[3] === undefined ? '<uninitialised>' : m[3]);
  }
  for (const m of body.matchAll(/(?<![\w.>])([A-Za-z_]\w*)\s*=\s*(?!=)([^;]+);/g)) {
    if (spans.some(([a, b]) => m.index >= a && m.index < b)) continue;
    if (map.has(m[1])) add(m[1], m[2]);
  }
  return map;
}

// The runtime is shipped in several C chunks (fsDefines, netDefines, capDefines, vendorDefines and
// RUU_RT_C), and a scan of RUU_RT_C alone would report a native defined in another chunk as missing -
// the same false provenance the tables had. The chunks are inline in this file, so the scan covers the
// file's C text and records which chunk each definition came from.
// The interpreter's own bodies, which is where the reverse direction has to be read: std/*.js and the
// interpreter's runtime registry. Without them the reverse class cannot fire, and a class that cannot
// fire is a green line that measures nothing.
const interp = (() => {
  const dir = join(here, '..', '..', 'std');
  const files = [];
  try { for (const f of readdirSync(dir)) if (f.endsWith('.js')) files.push(readFileSync(join(dir, f), 'utf8')); } catch { /* std/ absent */ }
  try { files.push(readFileSync(join(here, 'runtime.js'), 'utf8')); } catch { /* no interpreter registry */ }
  return strip(files.join('\n'));
})();
const clean = strip(src);
// An environment is the parsed text plus the memo, so the proof below can be run on crafted C as well
// as on the runtime: --selftest does exactly that, because a rule that has never been shown refusing
// the wrong shape is a paragraph.
const mkEnv = (text) => {
  const bs = bodies(text);
  return { bodies: bs, locals: new Map([...bs].map(([n, b]) => [n, locals(b)])), memo: { result: new Map(), bytes: new Map() } };
};
const ENV = mkEnv(clean);
const BODIES = ENV.bodies;
const fromRuntimeCore = new Set(bodies(strip(rt)).keys());

// The proof, memoized per family. A cycle is refused rather than assumed: two functions that return
// each other's block prove nothing, and the conservative answer is the one that cannot free twice.
function prove(name, fam, seen, env = ENV) {
  const proof = env.memo;
  if (proof[fam].has(name)) return proof[fam].get(name);
  if (seen.has(name)) return false;
  const body = env.bodies.get(name);
  if (!body) return false;
  const rs = returns(body);
  if (!rs.length) return false;
  const p = params(body);
  const loc = env.locals.get(name) || new Map();
  const deeper = new Set(seen); deeper.add(name);
  const freshExpr = (e) => {
    const c = classify(e, p);
    if (c.kind === 'ctor') return c.fam === fam;
    if (c.kind === 'call') return env.bodies.has(c.fn) && prove(c.fn, fam, deeper, env);
    if (c.kind === 'cond') return freshExpr(c.a) && freshExpr(c.b);
    if (c.kind === 'local') {
      const asg = loc.get(c.name);
      if (!asg || asg.length !== 1) return false;
      return freshExpr(asg[0]);
    }
    return false;
  };
  const ok = rs.every(freshExpr);
  proof[fam].set(name, ok);
  return ok;
}

// Which natives actually route to each C function. A marked name that no native maps to is a dead
// entry (harmless, but it is not evidence of anything); a marked name that IS mapped is the live
// use-after-free direction.
const usedBy = new Map();
for (const [key, n] of Object.entries(llvmInternals.STD_NATIVES || {})) {
  if (!usedBy.has(n.c)) usedBy.set(n.c, []);
  usedBy.get(n.c).push(key);
}

// A C FUNCTION'S FAMILY IS ITS NATIVE'S DECLARED RETURN TYPE, not the shape of the block it builds.
// ruu_std_str_repeat builds a char* block, but string::repeat is declared `string`, so the string table
// governs it and the bytes table must not be asked about it. Without this filter the bytes diff listed
// 68 names no bytes-returning native maps to - a red line no change could ever clear, which is how a
// gate stops being read. Same rule for Result: the table is about natives declared to return one.
const retOf = (key) => {
  const t = STD_TYPES[key] && STD_TYPES[key].ret;
  return t ? ty.show(t) : null;
};
const bytesNatives = new Set();
const resultNatives = new Set();
for (const [key, n] of Object.entries(llvmInternals.STD_NATIVES || {})) {
  const r = retOf(key);
  if (r === 'bytes') bytesNatives.add(n.c);
  else if (r && /^Result</.test(r)) resultNatives.add(n.c);
  // A native with no signature in this table is an internal helper ($testing_ok, $testing_fail) or a
  // crypto native whose signature lives in the compiler's own CRYPTO_STD. Its family cannot be read
  // here, so it stays eligible for both tables rather than being called dead on a missing lookup.
  else if (!r) { bytesNatives.add(n.c); resultNatives.add(n.c); }
}

// THE OTHER DIRECTION, and the one that is easy to miss: the interpreter hands the argument back while
// the C body allocates. That is the safe direction for memory (an extra block that leaks) but it is the
// same class of divergence, and a native that silently became a copy on one backend and not the other
// is exactly what this enumeration exists to catch. It is derived from the interpreter's own registered
// body, and only for the shape it can prove: a bare identity, `(v) => v` or `([v]) => v`. Anything it
// cannot read is listed as unclassified rather than guessed at.
const identityOf = (text, key) => {
  // EVERY registration of the key is tried, because the first one in the tree is the signature table in
  // std/signatures.js - `{ params: [...], ret: 'bytes' }` - which has no body at all. Reading only the
  // first occurrence made this class silently empty, which is the failure mode a gate row exists to
  // prevent, so it was caught by making the class fire on a planted alias before trusting it.
  const needle = `'${key}':`;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    const tail = text.slice(at, at + 400);
    const head = /(?:\(\s*\[?\s*([A-Za-z_$][\w$]*)\s*\]?\s*\)|([A-Za-z_$][\w$]*))\s*=>/.exec(tail);
    if (!head) continue;
    const name = head[1] || head[2];
    const body = /=>\s*([A-Za-z_$][\w$]*)\s*[,)]/.exec(tail);
    if (body && body[1] === name) return name;
  }
  return null;
};
const derived = { result: new Set(), bytes: new Set(), odd: [], alias: [], reverseAlias: [], otherChunk: new Set(), allFresh: new Set() };
for (const [name, body] of BODIES) {
  const rs = returns(body);
  if (!rs.length) continue;
  const p = params(body);
  const cls = rs.map((r) => classify(r, p));
  const freshResult = prove(name, 'result', new Set());
  const freshBytes = !freshResult && prove(name, 'bytes', new Set());
  if (freshResult || freshBytes) derived.allFresh.add(name);
  if (!usedBy.has(name)) continue;
  if (freshResult) { derived.result.add(name); if (!fromRuntimeCore.has(name)) derived.otherChunk.add(name); }
  else if (freshBytes) derived.bytes.add(name);
  else if (cls.some((c) => c.kind === 'alias')) derived.alias.push({ name, names: cls.filter((c) => c.kind === 'alias').map((c) => c.name), returns: rs });
  else if (cls.some((c) => c.kind === 'ctor' || c.kind === 'call' || c.kind === 'local')) derived.odd.push({ name, returns: rs });
}

// The reverse class, computed after the loop so it can see which C bodies are proved fresh.
for (const [key, n] of Object.entries(llvmInternals.STD_NATIVES || {})) {
  if (!(derived.result.has(n.c) || derived.bytes.has(n.c))) continue;
  const id = identityOf(interp, key);
  if (id) derived.reverseAlias.push({ name: n.c, natives: [key], param: id });
}

// --alias-list is the machine-readable form the gate row reads: one line per divergence, and NOTHING
// when there is none. A count written down anywhere would be the thing that goes stale; this prints the
// entries themselves, so "empty" is the assertion and the number is whatever the derivation says.
if (process.argv.includes('--alias-list')) {
  for (const a of derived.alias) console.log(`llvm-alias\t${a.name}\t${(usedBy.get(a.name) || []).join(',')}\treturns ${a.names.join(',')}`);
  for (const r of derived.reverseAlias) console.log(`interpreter-alias\t${r.name}\t${r.natives.join(',')}\treturns ${r.param}`);
  process.exit(0);
}

// The hand lists, read out of the file itself rather than imported, so the diff compares the source of
// truth against what is committed.
function tableOf(name) {
  const m = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`).exec(src);
  if (!m) return null;
  return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
}
const handResult = tableOf('FRESH_RESULT_NATIVES');
const handBytes = tableOf('FRESH_BYTES_NATIVES');

// THE RULE'S OWN RUNNABLE TABLE. Each case is a crafted C body and the answer the rule must give; the
// alias case is first because it is the one a sloppier rule gets wrong in the fatal direction.
//   node compiler/backend/fresh-result-natives.mjs --selftest
if (process.argv.includes('--selftest')) {
  const cases = [
    ['a local built from bin_new', 'char* f(void) { char* o = bin_new(4); o[0] = 1; return o; }', 'bytes', true],
    ['a local returned straight from a helper', 'char* f(void) { return g(); } char* g(void) { return bin_new(8); }', 'bytes', true],
    ['a helper chain two deep', 'char* f(void) { return g(); } char* g(void) { return h(); } char* h(void) { return crypto_block(9); }', 'bytes', true],
    ['a ternary whose arms are both fresh', 'char* f(int r) { return r == 0 ? g() : h(); } char* g(void) { return std_res(0, 0); } char* h(void) { return std_err("a", "b"); }', 'result', true],
    ['a Result built in a local', 'char* f(void) { char* r = std_res(0, 0); return r; }', 'result', true],
    ['RETURNS ITS OWN ARGUMENT', 'char* f(const char* a) { return (char*)a; }', 'bytes', false],
    ['a local filled through a pointer', 'char* f(const char* p) { char* e = 0; fill(p, &e); return e; }', 'result', false],
    ['a local assigned twice', 'char* f(void) { char* o = bin_new(4); o = bin_new(8); return o; }', 'bytes', false],
    ['a ternary with one stale arm', 'char* f(int r) { return r == 0 ? g() : h(); } char* g(void) { return std_res(0, 0); } char* h(void) { static char b[8]; return b; }', 'result', false],
    ['a cycle that proves nothing', 'char* f(void) { return g(); } char* g(void) { return f(); }', 'bytes', false],
    ['one fresh return and one that is not', 'char* f(int r) { if (r) return std_err("a", "b"); return g(); } char* g(void) { static char b[4]; return b; }', 'result', false],
  ];
  let bad = 0;
  for (const [what, ctext, fam, want] of cases) {
    const env = mkEnv(ctext);
    const got = prove('f', fam, new Set(), env);
    const ok = got === want;
    console.log(ok ? `selftest: ok ${want ? 'fresh' : 'refused'}: ${what}` : `selftest: FAILED ${what} - wanted ${want}, got ${got}`);
    if (!ok) bad += 1;
  }
  process.exit(bad ? 1 : 0);
}

const report = (label, hand, got) => {
  if (!hand) { console.log(`${label}: NOT IN THE FILE (nothing to diff)`); return { extra: [], missing: [...got].sort() }; }
  const extra = [...hand].filter((n) => !got.has(n)).sort();
  const missing = [...got].filter((n) => !hand.has(n)).sort();
  console.log(`${label}: ${hand.size} marked, ${got.size} derived from the runtime source`);
  console.log(`  MARKED BUT NOT FRESH (${extra.length}) - investigate each, this is the use-after-free direction:`);
  const dangerous = extra.filter((n) => !derived.allFresh.has(n));
  const dead = extra.filter((n) => derived.allFresh.has(n));
  for (const n of dangerous) {
    const users = usedBy.get(n) || [];
    console.log(`    ${n}   NOT FRESH ON EVERY RETURN PATH${users.length ? `, MAPPED BY ${users.join(', ')}  <- live, investigate` : ''}`);
  }
  if (dead.length) console.log(`  DEAD ENTRIES IN THE TABLE (${dead.length}) - fresh, but no native maps to them, so they prove nothing: ${dead.join(', ')}`);
  console.log(`  FRESH BUT UNMARKED (${missing.length}) - leaks these tables could close:`);
  for (const n of missing) console.log(`    ${n}   MAPPED BY ${(usedBy.get(n) || []).join(', ')}`);
  return { extra, missing, dangerous, dead };
};

const r = report('FRESH_RESULT_NATIVES', handResult, new Set([...derived.result].filter((n) => resultNatives.has(n))));
const b = report('FRESH_BYTES_NATIVES', handBytes, new Set([...derived.bytes].filter((n) => bytesNatives.has(n))));

console.log(`scope: every C definition inline in llvm.js (${BODIES.size} functions), filtered to the C function each of the ${new Set(Object.values(llvmInternals.STD_NATIVES || {}).map((n) => n.c)).size} mapped natives routes to;`);
console.log(`defined outside RUU_RT_C (${derived.otherChunk.size}): ${[...derived.otherChunk].sort().join(', ') || 'none'}`);
console.log(`RETURNS ITS OWN ARGUMENT (${derived.alias.length}) - an ALIAS, never a fresh block, never belongs in either table:`);
for (const a of derived.alias) console.log(`    ${a.name} returns its parameter ${a.names.join(', ')}   MAPPED BY ${(usedBy.get(a.name) || []).join(', ')}`);
console.log(`MIXED OR UNPROVED RETURN PATHS (${derived.odd.length}) - never belong in either table:`);
for (const o of derived.odd) console.log(`    ${o.name}: ${o.returns.join(' | ')}`);

// --write IS ENABLED AGAIN, WITH TWO GUARDS, because the rule now sees the shapes that made it unsafe.
// It refuses when the rewrite would DELETE an entry the derivation does not prove - that is the 28 that
// vanished last time, and a table rewritten from an under-approximating rule turns a leak into nothing
// at all - and it writes EXACTLY the hand list plus the entries --accept=<name,...> names, so nothing
// can be added that a person did not read. An accepted name the derivation does not produce is refused
// rather than ignored, which is what catches a typo in the list. The rest of the derivation is reported
// as left in the leak, not written. A dead entry (fresh, but no native routes to it) is dropped and
// printed, because it proves nothing either way.
if (process.argv.includes('--write')) {
  const accepted = new Set((argOf('accept', '') || '').split(',').map((x) => x.trim()).filter(Boolean));
  const lost = [...(handResult || [])].filter((n) => !derived.result.has(n))
    .concat([...(handBytes || [])].filter((n) => !derived.bytes.has(n)));
  const added = [...derived.result].filter((n) => !(handResult || new Set()).has(n))
    .concat([...derived.bytes].filter((n) => !(handBytes || new Set()).has(n)));
  // An accepted name has to be one this derivation produces for SOME family: a name that is already
  // marked is not a typo, and a name nothing derives is.
  const derivable = new Set([...derived.result, ...derived.bytes]);
  const unknown = [...accepted].filter((n) => !derivable.has(n)).sort();
  if (lost.length) {
    console.log(`REFUSED: --write would delete ${lost.length} entr(ies) this derivation does not prove: ${lost.join(', ')}`);
    process.exit(2);
  }
  if (unknown.length) {
    for (const n of unknown) console.log(`  ACCEPTED BUT NOT DERIVED ${n}`);
    console.log(`REFUSED: ${unknown.length} accepted name(s) are not additions this derivation makes - a name that matches nothing is a typo, not a decision`);
    process.exit(2);
  }
  console.log(`accepting ${accepted.size} of the ${added.length} derivable additions; the other ${added.length - accepted.size} stay leaks, unmarked`);
  const emit = (name, set) => `const ${name} = new Set([\n${[...set].sort().map((n) => `  '${n}',`).join('\n')}\n]);`;
  const live = (set) => new Set([...set].filter((n) => usedBy.has(n)));
  // A table whose membership did not change is left byte for byte alone: rewriting it would reorder it
  // and bury four real additions under a diff that looks like the whole table moved.
  const sameSet = (a, b) => a.size === b.size && [...a].every((n) => b.has(n));
  const dropDead = (hand, want) => [...hand].filter((n) => !usedBy.has(n) && want);
  let out = src;
  if (handResult) {
    const deadR = dropDead(handResult, true);
    if (deadR.length) console.log(`dropped ${deadR.length} dead entr(ies) from FRESH_RESULT_NATIVES: ${deadR.join(', ')}`);
    const nextR = live(new Set([...handResult, ...[...accepted].filter((n) => derived.result.has(n))]));
    if (!sameSet(nextR, handResult)) out = out.replace(/const FRESH_RESULT_NATIVES = new Set\(\[[\s\S]*?\]\);/, emit('FRESH_RESULT_NATIVES', nextR));
    else console.log('FRESH_RESULT_NATIVES unchanged, left as it is');
  }
  if (handBytes) {
    const deadB = dropDead(handBytes, true);
    if (deadB.length) console.log(`dropped ${deadB.length} dead entr(ies) from FRESH_BYTES_NATIVES: ${deadB.join(', ')}`);
    const nextB = live(new Set([...handBytes, ...[...accepted].filter((n) => derived.bytes.has(n))]));
    if (!sameSet(nextB, handBytes)) out = out.replace(/const FRESH_BYTES_NATIVES = new Set\(\[[\s\S]*?\]\);/, emit('FRESH_BYTES_NATIVES', nextB));
    else console.log('FRESH_BYTES_NATIVES unchanged, left as it is');
  }
  writeFileSync(file, out);
  console.log(`wrote ${file}: ${live(new Set([...(handResult || []), ...[...accepted].filter((n) => derived.result.has(n))])).size} Result entries, ${live(new Set([...(handBytes || []), ...[...accepted].filter((n) => derived.bytes.has(n))])).size} bytes entries`);
}

// A dead entry is not dangerous, but it is a false claim in a table that exists to be evidence, and
// once removed it must not creep back: the check fails on both.
//
// --check is the DRIFT direction, and it is the one that let 49 proven names sit unmarked: a table
// that only fails on dangerous or dead entries passes while every new native the derivation proves is
// silently left out. With --check a name the runtime proves fresh and the table does not list is a
// FAILURE, so the table cannot fall behind the runtime without a test going red.
const check = process.argv.includes('--check');
const missingCount = (r.missing || []).length + (b.missing || []).length;
if (check && missingCount) console.log(`--check: ${missingCount} native(s) are fresh by derivation and unmarked in the tables`);
const bad = (r.dangerous || []).length + (b.dangerous || []).length + (r.dead || []).length + (b.dead || []).length
  + (check ? missingCount : 0);
process.exit(bad ? 1 : 0);
