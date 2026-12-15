#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// How much a field default would save, counted from the tree rather than guessed.
//
// The question this answers: if a field declares a default, a struct literal may leave it out. So
// for each (struct, field) pair, how many literal sites name that field, and is the value the same
// constant at every one of them? A field that every literal of its type names, with the same
// constant everywhere, is one a default would let every one of those literals drop - that is the
// saving, counted in named fields that disappear from the source.
//
// Method, stated so the numbers can be checked rather than believed:
//   - every .ruu file under the tree, minus build output directories;
//   - each one parsed with the compiler's own parser, so "a struct declaration" and "a struct
//     literal" mean what the compiler means by them, not what a regular expression hopes;
//   - structs are keyed by NAME, because a literal only carries the name. Two declarations of the
//     same name in different files are merged and reported, since a literal cannot be attributed to
//     one of them without the module loader;
//   - a field's value counts as "the same constant" when every naming site passes a literal of the
//     same kind and value (IntLit/FloatLit/DecimalLit/StringLit/BoolLit, or a leading minus);
//   - a file that does not parse is counted and named, never skipped in silence.
//
//   node tools/struct-default-candidates.mjs            summary
//   node tools/struct-default-candidates.mjs --fields   one line per (struct, field)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '../compiler/parser/parser.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'out', 'dist', 'target']);

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.ruu')) out.push(p);
  }
  return out;
}

const files = walk(ROOT);

// Every node of a program, without assuming a shape: a field added to a node kind later is walked
// too, so this stays a count of what is in the tree rather than of the kinds this file knows.
function* nodes(n) {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) { for (const x of n) yield* nodes(x); return; }
  yield n;
  for (const v of Object.values(n)) yield* nodes(v);
}

const literalValue = (n) => {
  if (!n) return null;
  if (n.type === 'Unary' && n.op === '-' && n.operand) {
    const inner = literalValue(n.operand);
    return inner === null ? null : `-${inner}`;
  }
  if (['IntLit', 'FloatLit', 'DecimalLit', 'StringLit'].includes(n.type)) return `${n.type}:${n.value}`;
  if (n.type === 'BoolLit') return `BoolLit:${n.value}`;
  if (n.type === 'NoneLit') return 'NoneLit';
  return null;
};

const structs = new Map();   // name -> { fields: Map(name -> {decls:Set(files), defs:Set}), files:Set }
const literals = new Map();  // type name -> [{ file, names: [field], values: Map(field -> const|null) }]
const failed = [];
let filesScanned = 0;

for (const file of files) {
  const rel = relative(ROOT, file);
  let program;
  try {
    program = parse(readFileSync(file, 'utf8'));
  } catch (e) {
    failed.push(`${rel}: ${e.message.split('\n')[0]}`);
    continue;
  }
  filesScanned++;
  for (const n of nodes(program)) {
    if (n.type === 'Struct' && typeof n.name === 'string' && Array.isArray(n.fields)) {
      if (!structs.has(n.name)) structs.set(n.name, { fields: new Map(), files: new Set() });
      const s = structs.get(n.name);
      s.files.add(rel);
      for (const f of n.fields) {
        if (!f || typeof f.name !== 'string') continue;
        if (!s.fields.has(f.name)) s.fields.set(f.name, { decls: new Set(), defs: new Set() });
        const entry = s.fields.get(f.name);
        entry.decls.add(rel);
        if (f.def) entry.defs.add(rel);
      }
    }
    if (n.type === 'StructLit' && Array.isArray(n.path) && Array.isArray(n.fields)) {
      const name = n.path[n.path.length - 1];
      if (typeof name !== 'string') continue;
      if (!literals.has(name)) literals.set(name, []);
      literals.get(name).push({
        file: rel,
        names: n.fields.map((f) => f && f.name).filter((x) => typeof x === 'string'),
        values: new Map(n.fields.filter((f) => f && typeof f.name === 'string').map((f) => [f.name, literalValue(f.value)])),
      });
    }
  }
}

let literalSites = 0;
let namedFieldInstances = 0;
for (const list of literals.values()) {
  literalSites += list.length;
  for (const l of list) namedFieldInstances += l.names.length;
}

// Per (struct, field): how many literals of that struct name it, and is the value the same
// constant at every one of them.
const rows = [];
let alwaysNamed = 0;
let alwaysNamedInstances = 0;
let sameConstant = 0;
let sameConstantInstances = 0;
for (const [type, s] of [...structs].sort((a, b) => a[0].localeCompare(b[0]))) {
  const list = literals.get(type) ?? [];
  if (!list.length) continue;
  for (const [field, entry] of s.fields) {
    const naming = list.filter((l) => l.names.includes(field));
    const values = new Set(naming.map((l) => l.values.get(field)));
    const constant = values.size === 1 && !values.has(null) && !values.has(undefined);
    rows.push({
      type, field,
      literals: list.length,
      naming: naming.length,
      every: naming.length === list.length,
      constant,
      value: constant ? [...values][0] : null,
      declared: entry.defs.size > 0,
    });
    if (naming.length === list.length) { alwaysNamed++; alwaysNamedInstances += naming.length; }
    if (constant && naming.length === list.length) { sameConstant++; sameConstantInstances += naming.length; }
  }
}

if (process.argv.includes('--fields')) {
  for (const r of rows.sort((a, b) => b.naming - a.naming)) {
    console.log(`${r.naming}/${r.literals}  ${r.every ? 'every' : 'some '}  ${r.constant ? `= ${r.value}` : 'varies '}  ${r.type}.${r.field}${r.declared ? '  (declared default)' : ''}`);
  }
  console.log('');
}

console.log(`files parsed:            ${filesScanned} of ${files.length}`);
if (failed.length) {
  console.log(`files NOT parsed:        ${failed.length}`);
  for (const f of failed) console.log(`  ${f}`);
}
console.log(`struct declarations:     ${structs.size} distinct names`);
console.log(`struct literal sites:    ${literalSites}`);
console.log(`named fields in them:    ${namedFieldInstances}`);
console.log(`(struct, field) pairs:   ${rows.length}`);
console.log(`  named by every literal of their type: ${alwaysNamed}, accounting for ${alwaysNamedInstances} named fields`);
console.log(`  ... and given the same constant everywhere: ${sameConstant}, accounting for ${sameConstantInstances} named fields`);

const canvas = structs.get('Canvas');
const canvasLits = literals.get('Canvas') ?? [];
if (canvas) {
  console.log('');
  console.log(`Canvas: declared in ${[...canvas.files].join(', ')}`);
  console.log(`  fields: ${[...canvas.fields.keys()].join(', ')}`);
  console.log(`  literals in the tree: ${canvasLits.length}`);
  for (const f of ['fx0', 'fy0', 'fx1', 'fy1']) {
    const naming = canvasLits.filter((l) => l.names.includes(f)).length;
    console.log(`  literals naming ${f}: ${naming}`);
  }
}
