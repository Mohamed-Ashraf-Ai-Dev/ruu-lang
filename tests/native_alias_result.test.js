// A NATIVE WHOSE RESULT MAY BE ITS OWN ARGUMENT IS NEVER GRANTED A FREE, AND THE LIST IS DERIVED
// FROM THE RUNTIME SOURCE RATHER THAN WRITTEN FROM THE NAMES.
//
// The block-end and call-site frees ask one question of a native: does every return build a block
// the caller then owns? For most natives the answer is yes and a table records it (FRESH_RESULT_*,
// FRESH_BYTES_*, DECIMAL_BLOCK_NATIVES). For eleven it is neither yes nor no, because the return
// path is a conditional that hands back an ARGUMENT on one arm and builds a block on the other:
// math::abs_decimal returns its argument when it is not negative, collections::map_set returns the
// map it was given when the key is already there. A free granted for one of those releases the
// caller's own block on the alias arm, which is why `let d = math::abs_decimal(x)` keeps 1.00
// block / 32.00 B a call instead: refusing the free is the whole of the static fix.
//
// TWO SHAPES, ONE RULE. Decimal is alias-or-new-value and the argument stays valid. Collections is
// alias-or-path-copy, and the fresh arm allocates a node from a bump arena (pm_node: 32,768 nodes
// per 1,572,864-byte chunk) that nothing frees, so there is no free to grant there either.
//
// THE ASSERTION IS A DERIVATION. This file parses llvmInternals.RUU_RT_C - the runtime C the
// compiler actually ships - classifies every return path of every function in it, and asserts that
// the set of natives whose C body can return a parameter AND can return a fresh block is exactly
// llvmInternals.ALIAS_RESULT_NATIVES, in both directions and by name. A native that gains an alias
// arm in the runtime therefore reds this test until it is named in the set, which is the point: the
// set exists for a person who will not read the commit message.
//
// AND THE DERIVATION IS SHOWN ABLE TO SAY NO. The last test asserts that a native which does not
// alias (math::decimal_add, every return a fresh block) is classified that way and is in neither
// list, so a classifier that answered "aliases" for everything fails here instead of passing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { llvmInternals } from '../compiler/backend/llvm.js';

const RT = llvmInternals.RUU_RT_C;
const ALIAS = llvmInternals.ALIAS_RESULT_NATIVES;
const NATIVES = llvmInternals.STD_NATIVES;

// Comments and string/char literals blanked, offsets preserved: a `return` inside a comment is not
// a return path, and one of the runtime's comments quotes a return expression verbatim.
function maskComments(src) {
  const out = src.split('');
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = src.length;
      for (let k = i; k < j; k++) out[k] = ' ';
      i = j;
    } else if (c === '/' && src[i + 1] === '*') {
      let j = src.indexOf('*/', i + 2);
      j = j < 0 ? src.length : j + 2;
      for (let k = i; k < j; k++) out[k] = ' ';
      i = j;
    } else if (c === '"' || c === "'") {
      const q = c;
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === q) { j++; break; }
        if (src[j] === '\n') break;
        j++;
      }
      for (let k = i; k < j; k++) out[k] = ' ';
      i = j;
    } else i++;
  }
  // A PREPROCESSOR LINE BETWEEN TWO FUNCTIONS JOINS THE FIRST BODY TO THE SECOND SIGNATURE, and the
  // second function then parses as part of the first. That hole hid five natives from this scan
  // before it was closed, so the directives are blanked before anything is parsed.
  return out.join('').split('\n').map((l) => (l.trimStart().startsWith('#') ? ' '.repeat(l.length) : l)).join('\n');
}

const masked = maskComments(RT);
const KEYWORDS = new Set(['if', 'while', 'for', 'switch', 'return', 'sizeof', 'do', 'else', 'case']);

function braceEnd(pos) {
  let depth = 0;
  for (let k = pos; k < masked.length; k++) {
    if (masked[k] === '{') depth++;
    else if (masked[k] === '}') { depth--; if (depth === 0) return k; }
  }
  return masked.length - 1;
}

function parseFunctions() {
  const defs = new Map();
  const order = [];
  const re = /\{/g;
  let m;
  while ((m = re.exec(masked))) {
    const pos = m.index;
    const from = Math.max(masked.lastIndexOf(';', pos), masked.lastIndexOf('}', pos)) + 1;
    const header = masked.slice(from, pos);
    if (header.includes('=')) continue;
    const hm = /^\s*(?:static\s+|inline\s+|extern\s+)*[A-Za-z_][A-Za-z0-9_ \t*]*?[\s*]([A-Za-z_][A-Za-z0-9_]*)\s*\(([^()]*)\)\s*$/.exec(header);
    if (!hm) continue;
    const name = hm[1];
    if (KEYWORDS.has(name) || defs.has(name)) continue;
    const params = [];
    const raw = hm[2].trim();
    if (raw && raw !== 'void') {
      for (const p of raw.split(',')) {
        const pm = /([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[[^\]]*\])?\s*$/.exec(p.trim());
        if (pm) params.push(pm[1]);
      }
    }
    defs.set(name, { params, start: pos + 1, end: braceEnd(pos) });
    order.push(name);
  }
  return { defs, order };
}

const { defs, order } = parseFunctions();

function scanToSemi(body, i) {
  let depth = 0;
  let k = i;
  for (; k < body.length; k++) {
    const ch = body[k];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ';' && depth === 0) break;
  }
  return k;
}

function returnsOf(def) {
  const body = masked.slice(def.start, def.end);
  const out = [];
  const re = /\breturn\b/g;
  let m;
  while ((m = re.exec(body))) {
    const i = m.index + m[0].length;
    out.push(RT.slice(def.start + i, def.start + scanToSemi(body, i)).trim());
  }
  return out;
}

function localsOf(def) {
  const body = masked.slice(def.start, def.end);
  const asg = new Map();
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*/g;
  let m;
  while ((m = re.exec(body))) {
    // `a == b` is a comparison, not an assignment: the second `=` gives it away, and a name that
    // only ever appears in comparisons must not collect a junk assignment that makes it unprovable.
    const eqAt = m.index + m[0].lastIndexOf('=');
    if (body[eqAt + 1] === '=') continue;
    if (m.index > 0 && /[<>=!+*/%&|^-]/.test(body[m.index - 1])) continue;
    const name = m[1];
    const i = m.index + m[0].length;
    const expr = RT.slice(def.start + i, def.start + scanToSemi(body, i)).trim();
    if (!asg.has(name)) asg.set(name, []);
    asg.get(name).push(expr);
  }
  return asg;
}

const ALLOC_RE = /^(malloc|calloc|realloc|strdup|strndup|ruu_xmalloc|ruu_rt_alloc|bin_new|bin_from|crypto_block|dec_new|dec_make|dec_alloc|ruu_rt_dec_neg|dup_range|std_res|std_ok|std_err)/;

function stripCasts(e) {
  let s = e.trim();
  for (;;) {
    const m = /^\(\s*(?:const\s+)?[A-Za-z_][A-Za-z0-9_]*\s*\*+\s*\)\s*/.exec(s) ||
      /^\(\s*(?:const\s+)?(?:unsigned\s+|signed\s+)?[A-Za-z_][A-Za-z0-9_]*\s*\)\s*/.exec(s);
    if (!m || m[0].length >= s.length) break;
    s = s.slice(m[0].length).trim();
  }
  if (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') { depth--; if (depth === 0 && i !== s.length - 1) { balanced = false; break; } }
    }
    if (balanced) s = stripCasts(s.slice(1, -1));
  }
  return s;
}

function topTernary(e) {
  let depth = 0;
  let q = -1;
  for (let i = 0; i < e.length; i++) {
    const ch = e[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === '?' && depth === 0 && q < 0) q = i;
  }
  if (q < 0) return null;
  depth = 0;
  for (let i = q + 1; i < e.length; i++) {
    const ch = e[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ':' && depth === 0) return [e.slice(0, q), e.slice(q + 1, i), e.slice(i + 1)];
  }
  return null;
}

function callName(e) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(e);
  if (!m) return null;
  let depth = 0;
  for (let k = m[0].length - 1; k < e.length; k++) {
    if (e[k] === '(') depth++;
    else if (e[k] === ')') { depth--; if (depth === 0) return k === e.length - 1 ? m[1] : null; }
  }
  return null;
}

function splitArgs(e) {
  const open = e.indexOf('(');
  const close = e.lastIndexOf(')');
  if (open < 0 || close < open) return [];
  const inner = e.slice(open + 1, close);
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) { out.push(inner.slice(from, i).trim()); from = i + 1; }
  }
  const last = inner.slice(from).trim();
  if (last) out.push(last);
  return out;
}

// A TOKEN IS WHAT A RETURN HANDS BACK: FRESH (a new object), NULL (no object at all), STATIC (a
// cached object), UNK (unproven), or PARAM:<name> - the return IS that parameter, so the caller gets
// its own object back. The parameter's NAME travels with the token because that is the whole
// question: aliasing an argument of the caller is a double free waiting to happen, while a helper
// aliasing a block it just built is not.
function classify(expr, def, asg, seen, cls) {
  const e = stripCasts(expr);
  if (!e) return new Set(['UNK']);
  const t = topTernary(e);
  if (t) {
    const out = new Set();
    for (const c of classify(t[1], def, asg, seen, cls)) out.add(c);
    for (const c of classify(t[2], def, asg, seen, cls)) out.add(c);
    return out;
  }
  if (e === '0' || e === 'NULL' || e === 'nullptr') return new Set(['NULL']);
  // A NODE CARVED FROM A POOL IS A NEW OBJECT. pm_node returns `&chunk[used++]`, which is neither a
  // call nor an allocation and is invisible to every other rule; for the question this file asks it
  // is a distinct object, and the map family's fresh arm is exactly this. (Nothing frees it, which
  // is why the arena is a row of its own.)
  if (/^&\s*[A-Za-z_][A-Za-z0-9_]*\s*\[/.test(e)) return new Set(['FRESH']);
  if (def.params.includes(e)) {
    // A PARAMETER THAT IS REASSIGNED IS NOT PURELY THE ARGUMENT: pm_merge does `a = pm_put(...)` and
    // returns a later, which is a fresh node on the arm that inserted.
    const out = new Set(['PARAM:' + e]);
    if (asg.has(e) && !seen.has(e)) {
      const next = new Set(seen);
      next.add(e);
      for (const a of asg.get(e)) for (const c of classify(a, def, asg, next, cls)) out.add(c);
    }
    return out;
  }
  const cn = callName(e);
  if (cn) {
    if (ALLOC_RE.test(cn)) return new Set(['FRESH']);
    if (!cls.has(cn)) return new Set(['UNK']);
    const calleeParams = defs.get(cn).params;
    const args = splitArgs(e);
    const out = new Set();
    for (const token of cls.get(cn)) {
      if (!token.startsWith('PARAM:')) { out.add(token); continue; }
      const idx = calleeParams.indexOf(token.slice('PARAM:'.length));
      const arg = idx >= 0 ? args[idx] : undefined;
      if (arg === undefined) { out.add('UNK'); continue; }
      // The callee hands back its own argument, so what the caller gets back is whatever that
      // argument is. dec_abs_of(ruu_rt_dec_op(...)) is the case this rule exists for: the alias is
      // internal, the caller's own arguments are never returned, and the result is a fresh block.
      for (const c of classify(arg, def, asg, seen, cls)) out.add(c);
    }
    return out.size ? out : new Set(['UNK']);
  }
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(e)) {
    if (asg.has(e) && !seen.has(e)) {
      const next = new Set(seen);
      next.add(e);
      const out = new Set();
      for (const a of asg.get(e)) for (const c of classify(a, def, asg, next, cls)) out.add(c);
      return out.size ? out : new Set(['STATIC']);
    }
    return new Set(['STATIC']);
  }
  return new Set(['UNK']);
}

// One parse of every body, then a fixpoint over the call graph: a return that is a call is worth
// whatever the callee's returns are worth, and the callee may be classified after its caller.
const rets = new Map();
const locs = new Map();
for (const name of order) {
  const def = defs.get(name);
  rets.set(name, returnsOf(def));
  locs.set(name, localsOf(def));
}
const cls = new Map(order.map((n) => [n, new Set()]));
for (let pass = 0; pass < 12; pass++) {
  for (const name of order) {
    const def = defs.get(name);
    const s = new Set();
    for (const r of rets.get(name)) for (const c of classify(r, def, locs.get(name), new Set(), cls)) s.add(c);
    const prev = cls.get(name);
    if (s.size !== prev.size || [...s].some((x) => !prev.has(x))) cls.set(name, s);
  }
}

const aliasesAnArgument = (cName) => {
  const s = cls.get(cName);
  return !!s && [...s].some((t) => t.startsWith('PARAM:'));
};

function label(cName) {
  const s = cls.get(cName);
  if (!s || !s.size) return '-';
  return [...s].map((t) => (t.startsWith('PARAM:') ? 'P(' + t.slice('PARAM:'.length) + ')' : { FRESH: 'F', NULL: '0', STATIC: 'S', UNK: 'U' }[t] || t)).sort().join(' ');
}

const byC = new Map();
for (const [ruuName, spec] of Object.entries(NATIVES)) {
  if (!spec || !spec.c) continue;
  if (!byC.has(spec.c)) byC.set(spec.c, []);
  byC.get(spec.c).push(ruuName);
}
const derived = new Set();
for (const [cName, names] of byC) {
  const s = cls.get(cName);
  if (s && s.has('FRESH') && aliasesAnArgument(cName)) for (const n of names) derived.add(n);
}

if (process.env.RUU_ALIAS_DEBUG) {
  for (const n of ['ruu_std_map_merge', 'ruu_std_dec_abs_diff', 'ruu_std_dec_abs', 'ruu_std_dec_add'])
    console.log('DBG', n, label(n));
  console.log('DBG derived', [...derived].sort().join(', '));
}

test('the aliasing set is exactly what the runtime C proves, in both directions', () => {
  const missing = [...derived].filter((n) => !ALIAS.has(n)).sort();
  const extra = [...ALIAS].filter((n) => !derived.has(n)).sort();
  assert.deepEqual(missing, [],
    `these natives can return one of their own parameters on one path and a fresh block on another, and the compiler's set does not name them: ${missing.join(', ')}`);
  assert.deepEqual(extra, [],
    `the compiler's set names these, and no C return path proves it: ${extra.join(', ')}`);
});

test('every name in the set is a native, so a typo cannot weaken it', () => {
  const unknown = [...ALIAS].filter((n) => !Object.prototype.hasOwnProperty.call(NATIVES, n)).sort();
  assert.deepEqual(unknown, [], `not in the native table: ${unknown.join(', ')}`);
});

test('the aliasing set shares no entry with any free whitelist', () => {
  for (const [name, set] of [
    ['DECIMAL_BLOCK_NATIVES', llvmInternals.DECIMAL_BLOCK_NATIVES],
    ['FRESH_RESULT_NATIVES', llvmInternals.FRESH_RESULT_NATIVES],
    ['FRESH_BYTES_NATIVES', llvmInternals.FRESH_BYTES_NATIVES],
  ]) {
    const both = [...ALIAS].filter((n) => set.has(n)).sort();
    assert.deepEqual(both, [], `${name} grants a free to a native that may return its own argument: ${both.join(', ')}`);
  }
});

test('the derivation can say no, in both of the ways it has to', () => {
  // 1. A native with one return shape is not in the class. If the classifier answered "aliases" for
  //    everything, this assertion is what catches it.
  const add = NATIVES['math::decimal_add'].c;
  assert.ok(cls.get(add).has('FRESH') && !aliasesAnArgument(add),
    `math::decimal_add builds a block on every path, and it reads: ${label(add)}`);
  assert.equal(derived.has('math::decimal_add'), false);
  // 2. A helper that aliases a block it BUILT is not the same as a native that aliases its caller's
  //    argument. decimal_abs_diff is `dec_abs_of(ruu_rt_dec_op(...))`: the alias arm hands back the
  //    intermediate, never the caller's block, so it is safe on the free whitelist - and the first
  //    version of this file wrongly listed it, which is why this assertion exists.
  const absDiff = NATIVES['math::decimal_abs_diff'].c;
  assert.equal(aliasesAnArgument(absDiff), false,
    `math::decimal_abs_diff must not alias the caller's argument, and it reads: ${label(absDiff)}`);
  assert.equal(llvmInternals.DECIMAL_BLOCK_NATIVES.has('math::decimal_abs_diff'), true);
  // 3. And both shapes are present in the derived set, so a derivation that found only one fails.
  assert.ok(derived.has('math::abs_decimal'), 'the decimal alias-or-new-value shape must be in the derived set');
  assert.ok(derived.has('collections::map_set'), 'the collections alias-or-path-copy shape must be in the derived set');
});
