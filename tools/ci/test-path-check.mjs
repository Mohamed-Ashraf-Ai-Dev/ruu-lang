// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `node --test` EXITS 0 ON A PATH THAT DOES NOT EXIST. Two real files and two missing ones print
// "# tests 2 / # pass 2 / # fail 0" and exit 0, with no ENOENT and nothing in the output to notice - so
// a green count can be built out of files that were never opened, and the output looks exactly like a
// clean run. That count was quoted to the user as "three files green" when two of the three paths did
// not exist.
//
// A wrapper only protects the next person. This sweeps the invocations ALREADY WRITTEN in the repo -
// scripts, docs, CI steps - plus every tests/ path named anywhere in a comment or a doc, because those
// are what get quoted and what a reader goes looking for. A pointer that does not resolve is either the
// wrong path or a claim that should not be there.
//
// Usage: node tools/ci/test-path-check.mjs [--root .]
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, extname, relative } from 'node:path';

const TEXT = new Set(['.js', '.mjs', '.cjs', '.md', '.yml', '.yaml', '.sh', '.json', '.ruu', '.txt']);
const SKIP = new Set(['.git', 'node_modules', 'build', 'dist', 'native', 'wasm', '.cache']);

export function scan(text) {
  const out = { invocations: 0, paths: [] };
  text.split('\n').forEach((line, i) => {
    const at = line.indexOf('node --test');
    if (at !== -1) {
      out.invocations++;
      const rest = line.slice(at + 'node --test'.length);
      for (const m of rest.matchAll(/(?:^|\s)([A-Za-z0-9._@/-]*\/[A-Za-z0-9._-]+\.(?:test\.js|js|mjs|ruu))\b/g)) {
        out.paths.push({ path: m[1], line: i + 1, kind: 'invocation' });
      }
    }
    // The path is taken WHOLE, including any prefix: `tools/webharness/tests/defects.mjs` is a real
    // file and matching only its tail (`tests/<defects>.mjs`) invented a missing path. A token that starts
    // after a word character or a slash is a fragment of a longer path, not a path of its own.
    for (const m of line.matchAll(/(?:^|[\s`'"(\[])((?:[A-Za-z0-9._@-]+\/)*tests\/[A-Za-z0-9._@/-]+\.(?:test\.js|js|mjs|ruu))\b/g)) {
      // An angle bracket can never be a real path: `tests/<name>.test.js` is how an illustrative
      // example is written, and it is skipped by a property of the TEXT rather than by an entry on a
      // list. A glob is skipped for the same reason - `tests/*.test.js` names a set, not a file.
      if (m[1].includes('*') || m[1].includes('<')) continue;
      out.paths.push({ path: m[1], line: i + 1, kind: 'mention' });
    }
  });
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf('--root');
  const root = at === -1 ? process.cwd() : process.argv[at + 1];
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      if (SKIP.has(e)) continue;
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (TEXT.has(extname(e))) files.push(p);
    }
  };
  walk(root);
  let invocations = 0;
  const missing = [];
  for (const f of files) {
    const r = scan(readFileSync(f, 'utf8'));
    invocations += r.invocations;
    for (const p of r.paths) if (!existsSync(join(root, p.path))) missing.push({ ...p, file: relative(root, f) });
  }
  // AN EMPTY SCAN IS NOT A PASS: it looks like the safest possible answer and it means the sweep saw
  // nothing, which is the one case where passing silently is worst.
  if (invocations === 0) {
    console.error('test-path-check: REFUSE - no `node --test` invocation found anywhere in the repo, so this check saw nothing and cannot certify anything');
    process.exit(1);
  }
  if (missing.length) {
    console.error(`test-path-check: FAIL - ${missing.length} path(s) named in the repo do not exist, and a missing path is a test that never ran:`);
    for (const m of missing) console.error(`  ${m.path}  (${m.file}:${m.line}, ${m.kind})`);
    process.exit(1);
  }
  console.log(`test-path-check: OK - ${invocations} invocation(s) and every tests/ path named in the tree resolves`);
}
