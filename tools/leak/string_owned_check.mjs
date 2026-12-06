// Cross-check the string-side ownership classification against the by-value argument table.
//
// Two tables describe the same fact from opposite ends of a call. NATIVE_ARG_DEAD says which
// argument positions a native may be handed a block that it does not keep, so the caller frees it;
// STRING_ARG_KEEPS_NOTHING / STRING_ARG_MAY_RETAIN say what a native's body does with a string
// pointer it is given. Read one way they must agree: a native that keeps the pointer can never have
// that position dead, and a native whose position is dead is keeping nothing.
//
// The three disagreement classes, with the direction of the danger named, so this check has an
// answer it can be wrong about. Expected count of classes 1 and 2 together: zero.
//   1 DANGEROUS  theirs: argument is dead (caller frees) / mine: body may retain
//                -> the caller frees a block the callee still points at. Use after free.
//   2 DANGEROUS  theirs: body may retain / mine: keeps nothing
//                -> my rules hand the pointer to a callee that keeps it, then free it. Same bug,
//                   found from the other side.
//   3 BENIGN     theirs: argument is dead / mine: keeps nothing          -> consistent
//   4 BENIGN     theirs: body may retain / mine: may retain              -> consistent
//   5 OPEN       a native with a string parameter that is in neither of my tables -> should be
//                impossible; tests/leak_string_rule.test.js pins that set.
//
// Usage: node tools/leak/string_owned_check.mjs            # whole union, exits 1 on class 1 or 2
//        node tools/leak/string_owned_check.mjs string::trim
import { STD_TYPES } from '../../std/signatures.js';
import {
  STRING_ARG_KEEPS_NOTHING, STRING_ARG_MAY_RETAIN, NATIVE_ARG_DEAD, NATIVE_ARG_MAY_RETAIN,
} from '../../compiler/backend/llvm.js';

const isString = (t) => !!t && t.k === 'prim' && t.name === 'string';

function mine(name) {
  if (STRING_ARG_KEEPS_NOTHING.has(name)) return 'keeps-nothing';
  if (STRING_ARG_MAY_RETAIN.has(name)) return 'may-retain';
  return null;
}
function theirs(name) {
  if (NATIVE_ARG_DEAD.has(name)) return 'dead';
  if (NATIVE_ARG_MAY_RETAIN.has(name)) return 'may-retain';
  return null;
}

const arg = process.argv[2];
const stringNatives = Object.entries(STD_TYPES).filter(([, sig]) => (sig.params ?? []).some(isString)).map(([n]) => n);
if (arg && !stringNatives.includes(arg)) {
  // A native that takes no string has no string-side classification to compare; it belongs to the
  // bytes table alone. Say so rather than reporting it as unclassified.
  console.log(`${arg} takes no string parameter, so there is no string-side entry to compare.`);
  process.exit(0);
}
const names = arg ? [arg] : stringNatives;

const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
const rows = [];
for (const name of names) {
  const m = mine(name), t = theirs(name);
  let cls;
  if (!m) cls = 5;
  else if (t === 'dead' && m === 'may-retain') cls = 1;
  else if (t === 'may-retain' && m === 'keeps-nothing') cls = 2;
  else if (t === 'dead' && m === 'keeps-nothing') cls = 3;
  else if (t === 'may-retain' && m === 'may-retain') cls = 4;
  else cls = 0; // no entry on their side yet: nothing to compare
  counts[cls] = (counts[cls] ?? 0) + 1;
  rows.push({ name, mine: m ?? 'UNCLASSIFIED', theirs: t ?? '-', cls });
}

if (arg) {
  for (const r of rows) console.log(`${r.name}\n  mine:   ${r.mine}\n  theirs: ${r.theirs}\n  class:  ${r.cls}`);
} else {
  const cmp = rows.filter((r) => r.cls !== 0);
  for (const r of cmp.sort((a, b) => a.cls - b.cls)) console.log(`class ${r.cls}  ${r.name}  mine=${r.mine} theirs=${r.theirs}`);
  console.log(`\nstring-parameter natives: ${rows.length}`);
  console.log(`comparable (in both tables): ${cmp.length}, uncompared: ${rows.length - cmp.length}`);
  console.log(`class 1 (free what they keep): ${counts[1] ?? 0}`);
  console.log(`class 2 (hand them what they keep): ${counts[2] ?? 0}`);
  console.log(`class 3 consistent (dead / keeps-nothing): ${counts[3] ?? 0}`);
  console.log(`class 4 consistent (may-retain / may-retain): ${counts[4] ?? 0}`);
  console.log(`class 5 unclassified on my side: ${counts[5] ?? 0}`);
  if ((counts[1] ?? 0) + (counts[2] ?? 0) + (counts[5] ?? 0) > 0) process.exit(1);
}
