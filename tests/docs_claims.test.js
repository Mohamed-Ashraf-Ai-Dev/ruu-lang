// A document that names a mechanism the tree does not have is worse than no document: it is read as
// proof. Twice in one day (25 December 2026) that happened here - compiler/stdruu/asset.ruu named a
// build function, projectAssets, that did not exist, and tests/android_asset/fake_asset.js claimed to
// serve "the same contract the Java side implements (MainActivity handleChan, the 'asset' branch)"
// when MainActivity had no such branch. Both were found by someone trying to use them.
//
// This test turns those two shapes into reds instead of promising to be careful:
//   1. every service a stdlib module calls on the channel must be one the wrapper dispatches;
//   2. every function a document names next to a file path must exist in that file.
//
// It is deliberately narrow. It reads the call sites and the dispatch list rather than the prose, so
// it cannot be fooled by wording, and it fails by name so the fix is obvious.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const stdruu = join(root, 'compiler', 'stdruu');
const wrapper = join(root, 'compiler', 'backend', 'apk', 'wrapper', 'dev', 'ruu', 'app0');

// The services the wrapper dispatches: MainActivity's `svc.equals("...")` chain, plus the SERVICES
// line it reports from `version`, which is what a device run reads to know what it is talking to.
function dispatched() {
  const java = readdirSync(wrapper).filter((f) => f.endsWith('.java'))
    .map((f) => readFileSync(join(wrapper, f), 'utf8')).join('\n');
  const names = new Set();
  for (const m of java.matchAll(/svc\.equals\("([A-Za-z_]+)"\)/g)) names.add(m[1]);
  for (const m of java.matchAll(/svc\.startsWith\("([A-Za-z_]+)"/g)) names.add(m[1]);
  const services = java.match(/static final String SERVICES =([\s\S]*?);/);
  if (services) for (const m of services[1].matchAll(/"([^"]*)"/g)) {
    for (const n of m[1].trim().split(/\s+/)) if (n) names.add(n);
  }
  return names;
}

// Every service name a stdlib module asks the channel for.
function calls() {
  const out = [];
  for (const f of readdirSync(stdruu).filter((x) => x.endsWith('.ruu'))) {
    const text = readFileSync(join(stdruu, f), 'utf8');
    for (const m of text.matchAll(/channel::call\("([A-Za-z_]+)"/g)) out.push({ file: `compiler/stdruu/${f}`, svc: m[1] });
  }
  return out;
}

test('every service a stdlib module calls is one the wrapper dispatches', () => {
  const have = dispatched();
  const missing = calls().filter((c) => !have.has(c.svc))
    .map((c) => `${c.file} calls the "${c.svc}" service, which MainActivity does not dispatch`);
  assert.deepEqual([...new Set(missing)], [], `\n  ${[...new Set(missing)].join('\n  ')}\n`);
});

// "…(compiler/backend/apk/build_android.js, projectAssets)" and "…(MainActivity handleChan, the
// "asset" branch)" are the two shapes that lied. The first names a path and a function; this reads
// that shape only, in the docs and in the stdlib headers, which is where a reader looks.
const CLAIM = /\(([\w./-]+\.(?:js|mjs|ruu|java|sh|mjs)),\s*([A-Za-z_][A-Za-z0-9_]*)\)/g;

function claims() {
  const files = [
    'docs/ANDROID_PLATFORM.md',
    ...readdirSync(stdruu).filter((f) => f.endsWith('.ruu')).map((f) => `compiler/stdruu/${f}`),
  ];
  const out = [];
  for (const rel of files) {
    const text = readFileSync(join(root, rel), 'utf8');
    for (const m of text.matchAll(CLAIM)) out.push({ doc: rel, path: m[1], name: m[2] });
  }
  return out;
}

test('every function a document names next to a file path exists in that file', () => {
  const bad = [];
  for (const c of claims()) {
    const target = join(root, c.path);
    if (!existsSync(target)) { bad.push(`${c.doc} names ${c.name} in ${c.path}, which does not exist`); continue; }
    const text = readFileSync(target, 'utf8');
    const defined = new RegExp(`(?:export\\s+)?(?:function|fn)\\s+${c.name}\\b`).test(text)
      || new RegExp(`(?:export\\s+)?(?:const|let|var)\\s+${c.name}\\b`).test(text);
    if (!defined) bad.push(`${c.doc} names ${c.name} in ${c.path}, which does not define it`);
  }
  assert.deepEqual([...new Set(bad)], [], `\n  ${[...new Set(bad)].join('\n  ')}\n`);
});
