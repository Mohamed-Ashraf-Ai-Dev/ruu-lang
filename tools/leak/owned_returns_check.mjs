// Completeness and shape check for the owned-return table. A table that classifies everything as
// "not owned" passes any test that only asks whether the rule fires, and leaks exactly what the
// table was built to release; so this checks the counts, not just the coverage.
import { STD_TYPES } from '../../std/signatures.js';
import { OWNED_STRING_RETURNS } from './owned_returns.mjs';

const isString = (t) => !!t && t.k === 'prim' && t.name === 'string';
const stringReturns = Object.entries(STD_TYPES).filter(([, s]) => isString(s.ret)).map(([n]) => n);
const missing = stringReturns.filter((n) => !OWNED_STRING_RETURNS.has(n));
const extra = [...OWNED_STRING_RETURNS.keys()].filter((n) => !stringReturns.includes(n));
const counts = { fresh: 0, arg: 0, static: 0, borrowed: 0, unknown: 0 };
for (const [, v] of OWNED_STRING_RETURNS) counts[v.kind] = (counts[v.kind] ?? 0) + 1;
const total = counts.fresh + counts.arg + counts.static + counts.borrowed + counts.unknown;
// An entry may only claim 'fresh' with evidence of a reading behind it: a rule that frees what it
// has not read is the one failure mode that corrupts memory instead of leaking.
const unread = [...OWNED_STRING_RETURNS].filter(([, v]) => v.kind === 'fresh' && (!v.verified || v.verified === 'none')).map(([n]) => n);
const noWhy = [...OWNED_STRING_RETURNS].filter(([, v]) => !v.why).map(([n]) => n);

console.log(`natives whose declared return is a string: ${stringReturns.length}`);
console.log(`fresh (the caller owns the block):        ${counts.fresh}`);
console.log(`arg (returns its own argument):           ${counts.arg}`);
console.log(`static (returns a literal, nothing to free): ${counts.static}`);
console.log(`borrowed (belongs to a value passed in):    ${counts.borrowed}`);
console.log(`unknown (not established, not owned):     ${counts.unknown}`);
console.log(`sum:                                      ${total}`);
if (missing.length) console.log(`missing from the table: ${missing.join(', ')}`);
if (extra.length) console.log(`in the table but not a string return: ${extra.join(', ')}`);
if (total !== stringReturns.length || missing.length || extra.length) {
  console.log('FAIL: the table does not cover the string-return set exactly');
  process.exit(1);
}
if (counts.fresh === 0) { console.log('FAIL: nothing is classified fresh, so the gate could never accept'); process.exit(1); }
if (unread.length) { console.log(`FAIL: classified fresh with no reading behind it: ${unread.join(', ')}`); process.exit(1); }
if (noWhy.length) { console.log(`FAIL: no reason recorded: ${noWhy.join(', ')}`); process.exit(1); }
console.log('OK');
