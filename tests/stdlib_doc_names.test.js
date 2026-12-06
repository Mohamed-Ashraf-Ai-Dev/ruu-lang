// The names STDLIB.md and STDLIB-GAPS.md use, held to the code in both directions.
//  1. Every public native is named in STDLIB.md (in full, or in its `run_gid/xadv/xoff` short form).
//  2. Every `module::name` in either document for a real module is a function, a type of a Ruu module,
//     or an error code that appears as a string in the sources; the rest are on a list of names the
//     documents mention on purpose to say they do NOT exist, and each of those is asserted absent, so
//     a gap row that stops being true (os::cwd gets written) turns this test red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SIGNATURES } from '../std/signatures.js';
import { createRegistry } from '../std/registry.js';

const at = (p) => new URL(`../${p}`, import.meta.url);
const stdlib = readFileSync(at('docs/STDLIB.md'), 'utf8');
const gaps = readFileSync(at('docs/STDLIB-GAPS.md'), 'utf8');
const reg = createRegistry({ out: () => {}, err: () => {}, readStdin: () => null });
const natives = reg.names();
const pub = natives.filter((n) => !n.includes('::_') && !n.startsWith('wasm::'));

const ruu = new Map();
for (const f of readdirSync(at('compiler/stdruu')).filter((x) => x.endsWith('.ruu'))) {
  const t = readFileSync(at(`compiler/stdruu/${f}`), 'utf8');
  const s = new Set();
  for (const x of t.matchAll(/^pub (?:fn|struct|enum|const|type) ([A-Za-z_0-9]+)/gm)) s.add(x[1]);
  for (const x of t.matchAll(/^ {2}pub fn ([A-Za-z_0-9]+)/gm)) s.add(x[1]);
  ruu.set(f.slice(0, -4), s);
}
const isFunction = (mod, fn) => natives.includes(`${mod}::${fn}`) || `${mod}::${fn}` in SIGNATURES || !!ruu.get(mod)?.has(fn);

// Every 'module::name' written as a string in the implementations: the error codes.
const sources = [...readdirSync(at('std')).filter((f) => f.endsWith('.js')).map((f) => `std/${f}`),
  ...readdirSync(at('compiler/backend')).filter((f) => f.endsWith('.js')).map((f) => `compiler/backend/${f}`),
  ...readdirSync(at('compiler/stdruu')).filter((f) => f.endsWith('.ruu')).map((f) => `compiler/stdruu/${f}`)];
const codes = new Set();
for (const p of sources) for (const m of readFileSync(at(p), 'utf8').matchAll(/['"`]([a-z][a-z0-9]*::[a-z_][a-z0-9_]*)['"`]/g)) codes.add(m[1]);

// Mentioned to say they are gone or missing. Each is asserted absent below.
const ABSENT = ['shape::draw_ltr', 'ttf::glyph_path', 'net::timeout', 'os::cwd', 'os::home_dir', 'os::cpu_count', 'string::format'];

test('every public native is named in STDLIB.md', () => {
  const named = new Set();
  for (const m of stdlib.matchAll(/\b[a-z][a-z0-9_]*\b/g)) named.add(m[0]);
  for (const m of stdlib.matchAll(/`([a-z0-9_]+(?:\/[a-z0-9_]+)+)/g)) {
    const [first, ...rest] = m[1].split('/');
    const prefix = first.slice(0, first.lastIndexOf('_') + 1);
    for (const r of rest) named.add(prefix + r);
  }
  const missing = pub.filter((n) => !named.has(n.split('::')[1]));
  assert.deepEqual(missing, [], 'natives STDLIB.md never names (json::as_decimal is described in REFERENCE.md; the function list must carry it too)');
});

test('every module::name in the two documents is a function, a Ruu item, an error code, or a listed absence', () => {
  const mods = new Set([...natives.map((n) => n.split('::')[0]), ...ruu.keys()]);
  const bad = new Set();
  for (const text of [stdlib, gaps]) {
    for (const m of text.matchAll(/\b([a-z][a-z0-9_]*)::([a-z_][a-z0-9_]*)\b/g)) {
      const [, mod, fn] = m;
      const name = `${mod}::${fn}`;
      if (fn.endsWith('_')) continue; // a glob such as shape::draw_*
      if (!mods.has(mod) || isFunction(mod, fn) || codes.has(name) || ABSENT.includes(name)) continue;
      bad.add(name);
    }
  }
  assert.ok(codes.size > 100, `only ${codes.size} code strings found: the scan drifted from the sources`);
  assert.deepEqual([...bad].sort(), [], 'names the documents use that name nothing in the code');
});

test('each name the documents say is absent is absent', () => {
  for (const n of ABSENT) {
    const [mod, fn] = n.split('::');
    assert.equal(isFunction(mod, fn), false, `${n} exists now: remove its "missing" or "removed" sentence from the documents and from this list`);
  }
});
