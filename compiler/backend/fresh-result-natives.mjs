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
//   node compiler/backend/fresh-result-natives.mjs --write  rewrite both tables in place
//
// THE DIFF IS THE SAFETY CHECK, and it is reported in both directions by name:
//   marked but not fresh - the table claims an ownership the source does not prove. This is a
//                         use-after-free waiting to happen, so each one has to be explained or removed.
//   fresh but unmarked  - a leak the tables could close, and the reason a set cannot be guessed at.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from './llvm.js';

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
    out.set(m[1], text.slice(i, end + 1));
  }
  return out;
}

const RESULT_FRESH = /^\s*(std_res\s*\(|std_ok_|std_err)/;
const BYTES_FRESH = /^\s*(bin_from\s*\(|bin_new\s*\(|crypto_block\s*\()/;

const returns = (body) => [...body.matchAll(/\breturn\b([^;]*);/g)].map((x) => x[1].trim());

// The runtime is shipped in several C chunks (fsDefines, netDefines, capDefines, vendorDefines and
// RUU_RT_C), and a scan of RUU_RT_C alone would report a native defined in another chunk as missing -
// the same false provenance the tables had. The chunks are inline in this file, so the scan covers the
// file's C text and records which chunk each definition came from.
const clean = strip(src);
const fromRuntimeCore = new Set(bodies(strip(rt)).keys());
const derived = { result: new Set(), bytes: new Set(), odd: [], otherChunk: new Set(), allFresh: new Set() };
for (const [name, body] of bodies(clean)) {
  const rs = returns(body);
  if (!rs.length) continue;
  // Freshness is a property of the C function, whether or not a native routes to it: a helper's block
  // is just as fresh. The table only holds functions a native can name, so the two are tracked apart -
  // "fresh but not mapped" is a dead entry (harmless), "mapped but not fresh" is the dangerous one.
  const mapped = !!(llvmInternals.STD_NATIVES && Object.values(llvmInternals.STD_NATIVES).some((n) => n.c === name));
  const isResultFresh = rs.every((r) => RESULT_FRESH.test(r));
  const isBytesFresh = !isResultFresh && rs.every((r) => BYTES_FRESH.test(r));
  if (isResultFresh) derived.allFresh.add(name);
  if (isBytesFresh) derived.allFresh.add(name);
  if (!mapped) continue;
  if (rs.every((r) => RESULT_FRESH.test(r))) { derived.result.add(name); if (!fromRuntimeCore.has(name)) derived.otherChunk.add(name); }
  else if (rs.every((r) => BYTES_FRESH.test(r))) derived.bytes.add(name);
  else if (rs.some((r) => RESULT_FRESH.test(r) || BYTES_FRESH.test(r))) {
    // Mixed: some paths allocate a fresh block and some do not. Neither table may hold it, and it is
    // listed so the next reader does not "fix" it by adding it to a table.
    derived.odd.push({ name, returns: rs });
  }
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
  for (const n of missing) console.log(`    ${n}`);
  return { extra, missing, dangerous, dead };
};

const r = report('FRESH_RESULT_NATIVES', handResult, derived.result);
const b = report('FRESH_BYTES_NATIVES', handBytes, derived.bytes);

console.log(`scope: every C definition inline in llvm.js, filtered to functions STD_NATIVES routes to;`);
console.log(`a native that builds its block in a local and returns the local is NOT derived (safe direction, a leak)`);
console.log(`defined outside RUU_RT_C (${derived.otherChunk.size}): ${[...derived.otherChunk].sort().join(', ') || 'none'}`);
console.log(`MIXED RETURN PATHS (${derived.odd.length}) - never belong in either table:`);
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
const bad = (r.dangerous || []).length + (b.dangerous || []).length + (r.dead || []).length + (b.dead || []).length;
process.exit(bad ? 1 : 0);
