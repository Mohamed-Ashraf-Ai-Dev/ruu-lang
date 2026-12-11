// The census for the string-parameter classification: the same corpus, classified two ways.
//
//   before  every file on its own, which is what stage 1 did: a module-qualified call cannot resolve
//   after   every file in the program, so `mod::fn` resolves into mod.ruu when that module is present
//
// A call whose module is not in the tree at all - an imported package, a builtin module such as
// string:: or fs::, a file outside the compiled set - stays unknown and is counted under its own
// reason, because that residue is the honest floor of this analysis rather than part of the mass it
// might one day resolve.
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { basename } from 'node:path';
import { parse } from '../compiler/parser/parser.js';
import { classifyProgram, classifyFile } from '../compiler/analysis/param_escape.js';

// usage: node tools/param-census.mjs --count <dir> [--resolve <dir>]...
// --count names the files whose call sites are CENSUSED; --resolve names every file that can be resolved
// into. A census of one app resolved against its own stdlib closure is the shape this is for: the app's
// calls are the population, the stdlib is only there so `shapedraw::circle` is not unknown.
const argv = process.argv.slice(2);
const counted = [], resolving = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--count') counted.push(argv[++i]);
  else if (argv[i] === '--resolve') resolving.push(argv[++i]);
  else { console.error(`unknown argument ${argv[i]}`); process.exit(2); }
}
if (!counted.length) { console.error('usage: node tools/param-census.mjs --count <dir> [--resolve <dir>]...'); process.exit(2); }
const list = (roots) => execSync(`find ${roots.join(' ')} -name '*.ruu'`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean).sort();
const countedFiles = list(counted);
const allFiles = [...new Set([...countedFiles, ...list(resolving.length ? resolving : counted)])];

const units = [];
const countedSet = new Set(countedFiles);
const collisions = new Map();
let unparsed = 0;
for (const f of allFiles) {
  const base = basename(f, '.ruu');
  // A backend variant of a module carries the backend in its filename: engine/gpu/gfx.llvm.ruu provides
  // the module `gfx`, not a module called `gfx.llvm`. Register the name the source says, and the alias.
  const name = base.replace(/\.(llvm|js|wasm|interp)$/, '');
  const isCounted = countedSet.has(f);
  const at = units.findIndex((u) => u.name === name);
  if (at >= 0) {
    collisions.set(name, (collisions.get(name) ?? 1) + 1);
    // THE CENSUS'S OWN FILES WIN A NAME COLLISION. A module called `ui` beside an app that also has a
    // `ui` is the app's ui: the app's call sites are the population, and resolving them into the other
    // file would make every one of them look like a function that does not exist.
    if (!isCounted || units[at].counted) continue;
    units.splice(at, 1);
  }
  try { units.push({ name, ast: parse(readFileSync(f, 'utf8')), path: f, counted: isCounted }); } catch { unparsed++; }
}
const files = allFiles;

const line = (tag, r, extra = '') => {
  const t = r.totals, n = r.calls.length;
  const pct = (x) => (n ? (100 * x / n).toFixed(1) : '0.0');
  console.log(`${tag}  files ${units.length}  calls ${n}  borrow-read ${t['borrow-read']} (${pct(t['borrow-read'])}%)  borrow-store ${t['borrow-store']}  escapes ${t.escapes}  unknown ${t.unknown} (${pct(t.unknown)}%)${extra}`);
};

// before: each file alone
const before = { calls: [], totals: { 'borrow-read': 0, 'borrow-store': 0, escapes: 0, unknown: 0 } };
for (const u of units) {
  if (!u.counted) continue;
  const r = classifyFile(u.ast, u.name);
  for (const c of r.calls) { before.calls.push(c); before.totals[c.cls]++; }
}
const whole = classifyProgram(units);
const after = { calls: whole.calls.filter((c) => units.find((u) => u.name === c.module)?.counted), totals: { 'borrow-read': 0, 'borrow-store': 0, escapes: 0, unknown: 0 }, reasons: new Map() };
for (const c of after.calls) { after.totals[c.cls]++; if (c.cls === 'unknown') after.reasons.set(c.reason, (after.reasons.get(c.reason) ?? 0) + 1); }
line('BEFORE', before);
line('AFTER ', after);
// THE LIKE-FOR-LIKE DELTA. The two censuses do not have the same denominator, and pretending they do
// would be the whole report: resolution tells the classifier what a parameter's TYPE is, and a call
// whose parameter is not a string is not a string-parameter call site at all, so it leaves the count.
// The honest delta is over the call sites present in BOTH censuses, keyed by where they are.
const keyOf = (c, path) => `${path}:${c.line}:${c.col}:${c.argIndex}`;
const beforeMap = new Map();
for (const u of units) for (const c of classifyFile(u.ast, u.name).calls) beforeMap.set(keyOf(c, u.path), c.cls);
const afterMap = new Map();
for (const c of after.calls) {
  const u = units.find((x) => x.name === c.module);
  afterMap.set(keyOf(c, u ? u.path : c.module), c.cls);
}
const transitions = new Map();
for (const [k, b] of beforeMap) {
  if (!afterMap.has(k)) continue;
  const a = afterMap.get(k);
  if (a === b) continue;
  const t = `${b} -> ${a}`;
  transitions.set(t, (transitions.get(t) ?? 0) + 1);
}
const shared = [...beforeMap.keys()].filter((k) => afterMap.has(k)).length;
console.log(`LIKE-FOR-LIKE  call sites in both censuses ${shared}  changed ${[...transitions.values()].reduce((a, b) => a + b, 0)}`);
for (const [t, n] of [...transitions.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${t}  ${n}`);
const d = (k) => after.totals[k] - before.totals[k];
console.log(`DELTA  borrow-read ${d('borrow-read') >= 0 ? '+' : ''}${d('borrow-read')}  borrow-store ${d('borrow-store') >= 0 ? '+' : ''}${d('borrow-store')}  escapes ${d('escapes') >= 0 ? '+' : ''}${d('escapes')}  unknown ${d('unknown') >= 0 ? '+' : ''}${d('unknown')}`);
// HOW MUCH OF THE UNKNOWN MASS IS MODULE-QUALIFIED, which is the lever stage 1.5 pulls.
const unknownCalls = after.calls.filter((c) => c.cls === 'unknown');
const qualified = unknownCalls.filter((c) => c.callee.includes('::'));
console.log(`UNKNOWN split: module-qualified ${qualified.length}  plain ${unknownCalls.length - qualified.length}  (of ${unknownCalls.length} unknown)`);
const topUnknown = new Map();
for (const c of unknownCalls) topUnknown.set(c.callee, (topUnknown.get(c.callee) ?? 0) + 1);
console.log('UNKNOWN top: ' + [...topUnknown.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${k}:${v}`).join('  '));
const reasons = [...after.reasons.entries()].sort((a, b) => b[1] - a[1]);
console.log('UNKNOWN reasons (after): ' + reasons.map(([k, v]) => `${k} ${v}`).join('  '));
if (collisions.size) console.log(`module-name collisions: ${[...collisions.entries()].map(([k, v]) => `${k} x${v}`).join(' ')}`);
console.log(`files ${files.length}  units ${units.length}  unparsed ${unparsed}`);
