#!/usr/bin/env node
// Stdlib coverage of the conformance suite.
//
//   node conformance/coverage.mjs [--json] [--ns=math,string] [--uncovered] [--strict]
//
// The conformance suite is the evidence that one program behaves the same on every backend,
// so a stdlib function no conformance program calls has no cross-backend evidence at all.
// This reads the stdlib signature tables (`std/signatures.js` plus the crypto table in
// `compiler/semantic/stdlib.js`) and counts, for every function, whether a `.ruu` file calls
// it in the conformance programs, in the examples, or in the test tree.
//
// A function is "covered" when some file in that tree contains `ns::name`. Macros, aliases and
// `use`-imported bare names are not followed, so the counts are a lower bound: a function
// reported as uncovered may still be reached indirectly.
//
// --strict exits 1 when a function is called nowhere in any of the three trees (that is a real
// gap: nothing in the repository exercises it), 0 otherwise. Functions covered only by tests
// or examples, but not by conformance, are listed but do not fail --strict.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const strict = args.includes('--strict');
const onlyUncovered = args.includes('--uncovered');
const nsFilter = (args.find((a) => a.startsWith('--ns=')) ?? '').slice(5).split(',').filter(Boolean);

// ---------- the stdlib surface ----------
function namesFrom(file) {
  const src = readFileSync(join(ROOT, file), 'utf8');
  const out = new Set();
  for (const m of src.matchAll(/'([a-z_]+::[a-z0-9_]+)'\s*:/g)) out.add(m[1]);
  return [...out];
}

const surface = [...new Set([...namesFrom('std/signatures.js'), ...namesFrom('compiler/semantic/stdlib.js')])].sort();
if (surface.length === 0) {
  console.error('coverage: no stdlib signatures found (std/signatures.js, compiler/semantic/stdlib.js)');
  process.exit(3);
}

// ---------- the trees that could call them ----------
function ruuFiles(dir, acc = []) {
  let entries;
  try { entries = readdirSync(join(ROOT, dir)); } catch { return acc; }
  for (const e of entries) {
    const rel = join(dir, e);
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) ruuFiles(rel, acc);
    else if (e.endsWith('.ruu') || e.endsWith('.md')) acc.push(rel);
  }
  return acc;
}

const trees = {
  conformance: ruuFiles('conformance/programs'),
  examples: ruuFiles('examples'),
  tests: ruuFiles('tests'),
};

const text = {};
for (const [name, files] of Object.entries(trees)) {
  text[name] = files.map((f) => ({ file: f, src: readFileSync(join(ROOT, f), 'utf8') }));
}

function callers(name) {
  const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  const hits = [];
  for (const [tree, files] of Object.entries(text)) {
    for (const f of files) if (re.test(f.src)) hits.push({ tree, file: f.file });
  }
  return hits;
}

const rows = [];
for (const name of surface) {
  if (nsFilter.length && !nsFilter.some((ns) => name.startsWith(ns + '::'))) continue;
  const hits = callers(name);
  const inTree = (t) => hits.filter((h) => h.tree === t).map((h) => h.file);
  rows.push({
    name,
    conformance: inTree('conformance'),
    examples: inTree('examples'),
    tests: inTree('tests'),
  });
}

const covered = rows.filter((r) => r.conformance.length > 0);
const uncovered = rows.filter((r) => r.conformance.length === 0);
const dead = rows.filter((r) => r.conformance.length === 0 && r.examples.length === 0 && r.tests.length === 0);

// per-namespace rollup
const byNs = new Map();
for (const r of rows) {
  const ns = r.name.slice(0, r.name.indexOf('::'));
  const e = byNs.get(ns) ?? { ns, total: 0, covered: 0 };
  e.total++;
  if (r.conformance.length) e.covered++;
  byNs.set(ns, e);
}
const nsRows = [...byNs.values()].sort((a, b) => b.total - a.total || a.ns.localeCompare(b.ns));

if (asJson) {
  console.log(JSON.stringify({
    surface: rows.length,
    covered_by_conformance: covered.length,
    uncovered_by_conformance: uncovered.length,
    called_nowhere: dead.length,
    namespaces: nsRows,
    rows,
  }, null, 2));
} else {
  const pct = ((covered.length / rows.length) * 100).toFixed(1);
  console.log(`stdlib surface: ${rows.length} functions`);
  console.log(`conformance: ${covered.length} covered (${pct}%), ${uncovered.length} not called by any conformance program`);
  console.log(`called nowhere in conformance, examples or tests: ${dead.length}`);
  console.log('');
  console.log('namespace        total  conformance');
  for (const n of nsRows) console.log(`${n.ns.padEnd(16)} ${String(n.total).padStart(5)}  ${String(n.covered).padStart(11)}`);
  const show = onlyUncovered ? uncovered : rows;
  if (show.length) {
    console.log('');
    console.log(onlyUncovered ? 'not called by any conformance program:' : 'per function (c=conformance, e=examples, t=tests):');
    for (const r of show) {
      const where = [r.conformance.length ? 'c' : '-', r.examples.length ? 'e' : '-', r.tests.length ? 't' : '-'].join('');
      console.log(`  ${where}  ${r.name}`);
    }
  }
}

process.exit(strict && dead.length > 0 ? 1 : 0);
