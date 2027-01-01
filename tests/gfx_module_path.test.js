// No file names gfx by its old, llvm-only path.
//
// engine/gpu/gfx.llvm.ruu became engine/gpu/gfx.ruu when the module went backend-neutral, and the point
// of the rename is that a wasm or js build can see it. A stale path in a doc, a bench command or an
// example sends the next person to a file that is not there, and the failure is a confusing module
// resolution error rather than a missing-name error.
//
// tests/shape_split.test.js has a test with almost this name, and it does NOT cover this: it greps for
// the old FUNCTION names left by the ttf, shape and kittext splits, and it skips docs/ entirely. That
// was checked rather than assumed - the sentence "no file names the old path" was in a report before
// this test existed, and it was wrong. This is the guard that makes it true. (The function names are
// not spelled out here because shape_split's own sweep reads every file in the tree, this one
// included, and a comment listing them would make that test red.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const OLD = /gfx\.llvm\.ruu/;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'vendor']);
const SELF = 'tests/gfx_module_path.test.js';

test('no file names engine/gpu/gfx.llvm.ruu, which is now engine/gpu/gfx.ruu', () => {
  const bad = [];
  const walk = (p) => {
    for (const e of readdirSync(p)) {
      if (SKIP_DIRS.has(e)) continue;
      const q = join(p, e);
      if (statSync(q).isDirectory()) { walk(q); continue; }
      if (!/\.(ruu|js|mjs|md|json|sh)$/.test(e)) continue;
      const rel = q.slice(root.length + 1);
      if (rel === SELF) continue;   // this file has to name the path to look for it
      readFileSync(q, 'utf8').split('\n').forEach((l, i) => { if (OLD.test(l)) bad.push(`${rel}:${i + 1}`); });
    }
  };
  walk(root);
  assert.deepEqual(bad, [], `files naming the old path (they resolve to a file that is not there):\n${bad.join('\n')}`);
});

test('and the path it points at exists', () => {
  const p = join(root, 'engine/gpu/gfx.ruu');
  assert.ok(statSync(p).isFile(), 'engine/gpu/gfx.ruu is the backend-neutral module');
  assert.throws(() => statSync(join(root, 'engine/gpu/gfx.llvm.ruu')), 'the llvm-only file is gone, not duplicated');
});
