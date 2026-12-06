// The outside_root refusal is printed by three runtimes: the interpreter's std/filesystem.js, the
// interpreter's compiler/backend/runtime.js, and the C runtime the compiled backends share
// (compiler/backend/llvm.js). fs_natives compares a built binary against the interpreter byte for
// byte, so the sentence has to be identical in all three or that comparison goes red for a reason
// nobody can act on. This test is what stops a fourth copy appearing with different wording: it
// fails on any occurrence that is not the same sentence, and on a count that is not three.
//
// It was written because a third copy was found the slow way - two sites were patched, the fixture
// was run, and it still printed the old sentence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const self = fileURLToPath(import.meta.url);
const NEEDLE = 'path escapes the filesystem root:';
const TAIL = '(the root is fixed when the program starts; pass --fs-root=<dir> or --fs-open to widen it)';
const SITES = 3;

function sources(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(js|ruu|c|h)$/.test(e.name) && p !== self) out.push(p);
  }
  return out;
}

test('the outside_root refusal is one sentence, in exactly the three runtimes that print it', () => {
  const hits = [];
  for (const f of sources(root)) {
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (line.includes(NEEDLE)) hits.push({ file: relative(root, f), line: line.trim() });
    }
  }
  assert.equal(hits.length, SITES,
    `expected ${SITES} sites printing the refusal, found ${hits.length}:\n${hits.map((h) => `  ${h.file}: ${h.line}`).join('\n')}`);
  for (const h of hits) {
    assert.ok(h.line.includes(TAIL), `${h.file} prints a different sentence: ${h.line}`);
  }
});
