// Regenerates the two ownership tables that let a call's result be freed by its caller:
//
//   FRESH_RESULT_NATIVES  every `char*` native whose EVERY return builds a new Result block
//                         (std_res / std_ok_* / std_err*). Freeing one at the call site is safe;
//                         freeing a native that can return a cached or static block is a double free.
//   FRESH_BYTES_NATIVES   every `char*` native whose EVERY return builds a new bin block
//                         (bin_from / bin_new / crypto_block). Same rule, same danger.
//
// Both are derived from the runtime source the compiler actually ships (llvmInternals.RUU_RT_C), so the
// comment above the tables stops being a claim and becomes a description.
//
//   node compiler/backend/fresh-result-natives.mjs          diff against the tables in llvm.js
//   node compiler/backend/fresh-result-natives.mjs --llvm P  read P instead (tests point it at a copy)
//
// THE DIFF IS THE SAFETY CHECK, and it is reported in both directions by name:
//   marked but not fresh - the table claims an ownership the source does not prove. This is a
//                         use-after-free waiting to happen, so each one has to be explained or removed.
//   fresh but unmarked  - a leak the tables could close, and the reason a set cannot be guessed at.
//
// A RETURN IS PROVEN THREE WAYS, and every proven entry prints the chain that proves it:
//   direct     - the return expression is std_res(/std_ok_/std_err(/bin_from(/bin_new(/crypto_block(.
//   via helper - the return calls a function defined in this file whose own every return is proven.
//   via local  - the return is a local whose every assignment in the body is proven.
// A native with ANY return this cannot read is unproven: it is never marked, and "mixed" is not a
// separate verdict but a label on the ones where some paths proved and some did not, kept only so the
// reason a native is unproven is visible.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from './llvm.js';

const argOf = (flag) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
};
const here = dirname(fileURLToPath(import.meta.url));
const file = argOf('--llvm') || join(here, 'llvm.js');
const src = readFileSync(file, 'utf8');
const rt = llvmInternals.RUU_RT_C;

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
    out.set(m[1], text.slice(i, end + 1));
  }
  return out;
}

const RESULT_FRESH = /^\s*(std_res\s*\(|std_ok_|std_err)/;
const BYTES_FRESH = /^\s*(bin_from\s*\(|bin_new\s*\(|crypto_block\s*\()/;
const freshRe = (kind) => (kind === 'result' ? RESULT_FRESH : BYTES_FRESH);

const returns = (body) => [...body.matchAll(/\breturn\b([^;]*);/g)].map((x) => x[1].trim());

// The runtime is shipped in several C chunks (fsDefines, netDefines, capDefines, vendorDefines and
// RUU_RT_C), and a scan of RUU_RT_C alone would report a native defined in another chunk as missing -
// the same false provenance the tables had. The chunks are inline in this file, so the scan covers the
// file's C text and records which chunk each definition came from.
const clean = strip(src);
const fromRuntimeCore = new Set(bodies(strip(rt)).keys());
const B = bodies(clean);

// Every assignment to `name` in `body`, not counting ==, !=, <=, >=, += and friends.
const assigns = (body, name) =>
  [...body.matchAll(new RegExp(`(?<![=!<>+\\-*/])\\b${name}\\s*=\\s*([^;=][^;]*);`, 'g'))].map((x) => x[1].trim());

// Why a return is fresh, as a chain a reader can follow: [helper, helper, root]. The chain is the
// evidence, so it is printed for every marked entry rather than kept as an assertion.
function prove(expr, body, kind, seen, depth) {
  if (freshRe(kind).test(expr)) return { k: 'direct', chain: [/^\s*([A-Za-z_]\w*)/.exec(expr)[1]] };
  if (depth > 12) return { k: 'unproven', chain: ['nested too deep'] };
  const call = /^([A-Za-z_]\w*)\s*\(/.exec(expr);
  if (call && B.has(call[1])) {
    const h = call[1];
    if (seen.has(h)) return { k: 'unproven', chain: [`cycle through ${h}`] };
    const rs = returns(B.get(h));
    if (!rs.length) return { k: 'unproven', chain: [`${h} has no return`] };
    const s = new Set(seen); s.add(h);
    const subs = rs.map((r) => prove(r, B.get(h), kind, s, depth + 1));
    const bad = subs.filter((x) => x.k === 'unproven');
    if (bad.length) return { k: 'unproven', chain: [`${h} -> ${bad.map((x) => x.chain[0]).join(' | ')}`] };
    return { k: 'via-helper', chain: [h, ...subs[0].chain] };
  }
  if (/^[A-Za-z_]\w*$/.test(expr)) {
    const as = assigns(body, expr);
    if (!as.length) return { k: 'unproven', chain: [`${expr} (no assignment in the body)`] };
    const s = new Set(seen); s.add(expr);
    const subs = as.map((a) => prove(a, body, kind, s, depth + 1));
    const bad = subs.filter((x) => x.k === 'unproven');
    if (bad.length) return { k: 'unproven', chain: [`${expr} <- ${bad.map((x) => x.chain[0]).join(' | ')}`] };
    return { k: 'via-local', chain: [expr, ...subs[0].chain] };
  }
  return { k: 'unproven', chain: [expr.slice(0, 60)] };
}

const mapped = [...new Set(Object.values(llvmInternals.STD_NATIVES || {}).map((n) => n.c))];
const derived = { result: new Set(), bytes: new Set(), odd: [], unproven: [], otherChunk: new Set(), allFresh: new Set(), chains: new Map() };

// Freshness is a property of the C function, whether or not a native routes to it: a helper's block is
// just as fresh, and a marked name that no native maps to is a dead entry (harmless, but it is not
// evidence of anything).
for (const [name, body] of B) {
  const rs = returns(body);
  if (!rs.length) continue;
  if (rs.every((r) => prove(r, body, 'result', new Set([name]), 0).k !== 'unproven')) derived.allFresh.add(name);
  else if (rs.every((r) => prove(r, body, 'bytes', new Set([name]), 0).k !== 'unproven')) derived.allFresh.add(name);
}

for (const name of mapped) {
  const body = B.get(name);
  if (!body) continue;
  const rs = returns(body);
  if (!rs.length) continue;
  const pr = rs.map((r) => prove(r, body, 'result', new Set([name]), 0));
  const pb = rs.map((r) => prove(r, body, 'bytes', new Set([name]), 0));
  if (pr.every((x) => x.k !== 'unproven')) {
    derived.result.add(name);
    derived.chains.set(name, { kind: 'result', chains: pr.map((x) => x.chain) });
    if (!fromRuntimeCore.has(name)) derived.otherChunk.add(name);
  } else if (pb.every((x) => x.k !== 'unproven')) {
    derived.bytes.add(name);
    derived.chains.set(name, { kind: 'bytes', chains: pb.map((x) => x.chain) });
  } else {
    // Any unreadable return makes the native unproven. It is listed either way, so the next reader does
    // not "fix" it by adding it to a table, and a partly-read native says which path stopped it.
    const bad = pr.map((x, i) => (x.k === 'unproven' ? { expr: rs[i], why: x.chain[0] } : null)).filter(Boolean);
    const anyReadable = pr.some((x) => x.k !== 'unproven');
    derived.odd.push({ name, bad, anyReadable });
    if (!anyReadable) derived.unproven.push(name);
  }
}

// The hand lists, read out of the file itself rather than imported, so the diff compares the source of
// truth against what is committed.
function tableOf(name) {
  const m = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`).exec(src);
  if (!m) return null;
  // Only a well-formed native name counts. A comment inside the table that contains an apostrophe
  // would otherwise pair with the next one and manufacture entries out of prose - which is exactly
  // what happened once, and reported two names that do not exist.
  return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).filter((n) => /^ruu_std_[A-Za-z0-9_]+$/.test(n)));
}
const handResult = tableOf('FRESH_RESULT_NATIVES');
const handBytes = tableOf('FRESH_BYTES_NATIVES');

// Which natives actually route to each C function. A marked name that no native maps to is a dead
// entry (harmless, but it is not evidence of anything); a marked name that IS mapped is the live
// use-after-free direction.
const usedBy = new Map();
for (const [key, n] of Object.entries(llvmInternals.STD_NATIVES || {})) {
  if (!usedBy.has(n.c)) usedBy.set(n.c, []);
  usedBy.get(n.c).push(key);
}

const report = (label, hand, got) => {
  if (!hand) { console.log(`${label}: NOT IN THE FILE (nothing to diff)`); return { extra: [], missing: [...got].sort() }; }
  const extra = [...hand].filter((n) => !got.has(n)).sort();
  const missing = [...got].filter((n) => !hand.has(n)).sort();
  console.log(`${label}: ${hand.size} marked, ${got.size} proven from the runtime source`);
  console.log(`  MARKED BUT NOT FRESH (${extra.length}) - investigate each, this is the use-after-free direction:`);
  const dangerous = extra.filter((n) => !derived.allFresh.has(n));
  const dead = extra.filter((n) => derived.allFresh.has(n));
  for (const n of dangerous) {
    const users = usedBy.get(n) || [];
    const chains = derived.chains.get(n);
    console.log(`    ${n}   NOT FRESH ON EVERY RETURN PATH${users.length ? `, MAPPED BY ${users.join(', ')}  <- live, investigate` : ''}`);
    if (chains) for (const c of chains.chains) console.log(`        ${n} -> ${c.join(' -> ')}`);
  }
  if (dead.length) console.log(`  DEAD ENTRIES IN THE TABLE (${dead.length}) - fresh, but no native maps to them, so they prove nothing: ${dead.join(', ')}`);
  console.log(`  FRESH BUT UNMARKED (${missing.length}) - leaks these tables could close:`);
  for (const n of missing) {
    const c = derived.chains.get(n);
    console.log(`    ${n}${c ? `   ${n} -> ${c.chains[0].join(' -> ')}` : ''}`);
  }
  return { extra, missing, dangerous, dead };
};

const r = report('FRESH_RESULT_NATIVES', handResult, derived.result);
const b = report('FRESH_BYTES_NATIVES', handBytes, derived.bytes);

// The chains are the evidence for every marked entry, not only the failing ones: a mark whose proof
// nobody can read is the state this generator exists to end.
const direct = (name, kind) => (derived.chains.get(name)?.chains || []).every((c) => c.length === 1);
if (handResult) {
  const kinds = { direct: 0, helper: 0, local: 0 };
  for (const n of [...handResult].sort()) {
    const c = derived.chains.get(n);
    if (!c) continue;
    if (c.chains.every((x) => x.length === 1)) kinds.direct++;
    else if (c.chains.every((x) => x.length === 2)) kinds.helper++;
    else kinds.local++;
    console.log(`  PROOF ${n} -> ${c.chains[0].join(' -> ')}`);
  }
  console.log(`PROOF KINDS over the marked Result table: ${kinds.direct} direct, ${kinds.helper} one helper deep, ${kinds.local} deeper or through a local`);
}

console.log(`BUCKETS: result-resolvable ${derived.result.size}, bytes-resolvable ${derived.bytes.size}, unproven ${derived.odd.length} (of which ${derived.unproven.length} have no readable path at all, ${derived.odd.length - derived.unproven.length} are mixed)`);
console.log(`TABLE: ${handResult ? handResult.size : 0} marked, ${derived.result.size} the resolver can prove, ${Math.max(0, derived.result.size - (handResult ? handResult.size : 0))} proven but unmarked`);
console.log(`scope: every C definition inline in llvm.js, filtered to functions STD_NATIVES routes to;`);
console.log(`defined outside RUU_RT_C (${derived.otherChunk.size}): ${[...derived.otherChunk].sort().join(', ') || 'none'}`);
console.log(`UNPROVEN RETURN PATHS (${derived.odd.length}) - never belong in either table:`);
for (const o of derived.odd) console.log(`    ${o.name}${o.anyReadable ? '  (mixed)' : ''}: ${o.bad.map((x) => x.why).join(' | ')}`);

// --write REWRITES BOTH TABLES FROM THE SOURCE, and it refuses rather than subtracts: if the tables
// name an entry this rule cannot prove, writing would delete the mark, and a table rewritten from a
// rule that under-approximates turns a leak into nothing at all. The generator was once disabled here
// on the stated ground that 28 entries returned helpers it could not see; those 28 were entries no
// native mapped to, deleted in dcba8b2f, and the ground was never true of the table above. What makes
// --write safe now is not a comment: it is that the resolver proves every marked entry and the tables
// agree with it in both directions, which the test beside this file checks.
if (process.argv.includes('--write')) {
  const bad0 = (r.dangerous || []).length + (b.dangerous || []).length + (r.dead || []).length + (b.dead || []).length;
  if (bad0) {
    console.log(`REFUSED: ${bad0} table entries this rule cannot prove; fix them, never write them away`);
    process.exit(2);
  }
  const emit = (name, set) => `const ${name} = new Set([\n${[...set].sort().map((n) => `  '${n}',`).join('\n')}\n]);`;
  let out = src;
  if (handResult) out = out.replace(/const FRESH_RESULT_NATIVES = new Set\(\[[\s\S]*?\]\);/, emit('FRESH_RESULT_NATIVES', derived.result));
  if (handBytes) out = out.replace(/const FRESH_BYTES_NATIVES = new Set\(\[[\s\S]*?\]\);/, emit('FRESH_BYTES_NATIVES', derived.bytes));
  writeFileSync(file, out);
  console.log(`WROTE ${file}: FRESH_RESULT_NATIVES ${derived.result.size}, FRESH_BYTES_NATIVES ${derived.bytes.size}`);
  process.exit(0);
}

// A dead entry is not dangerous, but it is a false claim in a table that exists to be evidence, and
// once removed it must not creep back: the check fails on both.
const bad = (r.dangerous || []).length + (b.dangerous || []).length + (r.dead || []).length + (b.dead || []).length;
process.exit(bad ? 1 : 0);
