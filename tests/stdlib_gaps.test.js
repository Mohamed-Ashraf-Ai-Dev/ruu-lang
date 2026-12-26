// docs/STDLIB-GAPS.md is the map every lane reads to decide what to build, and until this test it was
// prose that drifted: on 25 Dec it said 401 functions across 23 modules where the registry reports 410
// across 24, called `net` "no timeouts" a week after the three bounded waits landed, said os had no
// cwd/home_dir/cpu_count/monotonic clock after 54a8055 added all four, said there was no duration type
// while compiler/stdruu/duration.ruu sat in the tree with 22 functions, and said image could not encode
// while img::encode_png and img::encode_jpg were registered. Fourteen false claims in a file whose
// whole purpose is to be true, and every one of them was a lane about to build something that exists.
//
// So the file is checked in both directions, from the same sources the registry test uses:
//
//   * every `**module (N)**` or `` `module` (N) `` in it must be the count the registry (or, for a
//     bundled Ruu module, `pub fn` in compiler/stdruu/<module>.ruu) reports today;
//   * every name on a `missing:` line must NOT exist - which is the direction that matters, because
//     the batch that adds the function has to move the entry to Closed rather than leave the file
//     saying a program cannot do something it can;
//   * a module named in either place that resolves to nothing is a failure, so a typo cannot pass by
//     being uncheckable.
//
// The counts of what was checked are asserted too. A parser that quietly matches nothing would pass
// every assertion above, which is the defect this repository keeps finding in other people's checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRegistry } from '../std/registry.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const doc = readFileSync(join(root, 'docs/STDLIB-GAPS.md'), 'utf8');

// The registry the interpreter runs, built the same way tests/stdlib_registry.test.js builds it.
const reg = createRegistry({ out: () => {}, err: () => {}, readStdin: () => null });
const publicNames = reg.names().filter((n) => !n.startsWith('wasm::') && !n.includes('::_'));
const countFor = (prefix) => publicNames.filter((n) => n.startsWith(prefix + '::')).length;

// The doc names modules in the spelling a reader uses, which is not always the spelling the registry
// uses: image is img::, sqlite is sql::. The alias is written here once rather than in the doc, so the
// doc stays readable and the check stays exact.
const ALIAS = { image: 'img', sqlite: 'sql' };

// A bundled Ruu module is counted by its `pub fn` lines, the same rule the doc states for itself.
const ruuCount = (name) => {
  const p = join(root, 'compiler/stdruu', `${name}.ruu`);
  if (!existsSync(p)) return null;
  return readFileSync(p, 'utf8').split('\n').filter((l) => l.startsWith('pub fn ')).length;
};

const resolve = (name) => {
  const prefix = ALIAS[name] ?? name;
  if (publicNames.some((n) => n.startsWith(prefix + '::'))) return { kind: 'std', count: countFor(prefix) };
  const n = ruuCount(name);
  if (n !== null) return { kind: 'ruu', count: n };
  return null;
};

test('the inventory line is the count the registry reports', () => {
  const m = doc.match(/Last inventory: (\d+) functions across (\d+) `std\/` modules/);
  assert.ok(m, 'the doc must state its inventory as "Last inventory: N functions across M `std/` modules"');
  const [, stated, statedModules] = m;
  const modules = new Set(publicNames.map((n) => n.split('::')[0]));
  assert.equal(Number(stated), publicNames.length, `the doc says ${stated} functions, the registry has ${publicNames.length}`);
  assert.equal(Number(statedModules), modules.size, `the doc says ${statedModules} modules, the registry has ${modules.size}`);
});

test('every per-module count in the doc is the count the source reports', () => {
  // `**net (17).**` and `` `binio` (13) `` are the two shapes the doc uses.
  const found = [];
  for (const m of doc.matchAll(/\*\*([a-z0-9_]+) \((\d+)\)/g)) found.push({ name: m[1], stated: Number(m[2]) });
  for (const m of doc.matchAll(/`([a-z0-9_]+)` \((\d+)\)/g)) found.push({ name: m[1], stated: Number(m[2]) });
  assert.ok(found.length >= 25, `expected at least 25 module counts in the doc, parsed ${found.length}`);
  const checked = [];
  for (const { name, stated } of found) {
    const r = resolve(name);
    assert.ok(r, `"${name} (${stated})" names no std module and no compiler/stdruu/${name}.ruu, so the count cannot be checked - fix the name or the doc`);
    assert.equal(stated, r.count, `${name}: the doc says ${stated}, the ${r.kind} reports ${r.count}`);
    checked.push(name);
  }
  // A module may be counted twice (fs appears in two lines) and both have to agree, which the loop
  // above enforces; what this reports is how many counts were actually checked.
  assert.equal(checked.length, found.length);
});

test('every name on a missing: line does not exist, and its module does', () => {
  const lines = doc.split('\n').filter((l) => /^\s*missing:/.test(l));
  assert.ok(lines.length >= 9, `expected a missing: line per open entry that has gaps, found ${lines.length}`);
  const names = [];
  for (const line of lines) {
    for (const m of line.matchAll(/`([a-z0-9_]+)::([a-z0-9_]+)`/g)) names.push({ full: `${m[1]}::${m[2]}`, module: m[1] });
  }
  // 24 today: net 2, binary 4, json 3, io 3, string 2, image 2, process 3, rand 3, time 2. The floor
  // is a parser guard, not a pin: a line that parses to nothing would satisfy every assertion below,
  // and a new gap must not have to edit this test. What each name must satisfy is the next loop.
  assert.ok(names.length >= 20, `parsed ${names.length} missing names, expected at least 20 - a parser that matches nothing would pass everything below`);
  for (const line of lines) {
    assert.match(line, /`[a-z0-9_]+::[a-z0-9_]+`/, `a missing: line with no name in it: ${line.trim()}`);
  }
  for (const { full, module } of names) {
    assert.ok(publicNames.some((n) => n.startsWith(module + '::')), `${full} is listed as missing but "${module}" is not a registered module, so the line is a typo rather than a gap`);
    assert.ok(!publicNames.includes(full), `${full} is listed as missing but it EXISTS - the entry belongs in Closed, with the commit that added it`);
  }
});
