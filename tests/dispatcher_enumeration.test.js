// Every switch in compiler/ that dispatches on a node kind is listed in docs/DISPATCHERS.md, with a
// verdict on whether an unknown kind is caught or skipped. This test re-derives the list from the
// source and fails when it changes: a new dispatcher, a dispatcher deleted, or a guard removed from
// one that stops an unknown kind today. It counts by (file, switch expression, class) rather than by
// line, so unrelated edits do not turn it red, and a class change - the interesting one - does.
//
// The classification is the same one the document was written from: a switch is CAUGHT when it has a
// default that throws, or when a <NAME>_KINDS.has(...) check with a throw follows (or precedes) it.
// Everything else is SILENT, and docs/DISPATCHERS.md has to say what its default answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

function jsFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...jsFiles(p));
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}

function scan() {
  const rows = [];
  for (const file of jsFiles(join(root, 'compiler'))) {
    const src = readFileSync(file, 'utf8').split('\n');
    src.forEach((code, i) => {
      const m = code.match(/switch \(([a-zA-Z_]+\.(?:type|k|kind))\)/);
      if (!m) return;
      let depth = 0, started = false, body = [], j = i;
      while (j < src.length) {
        let stop = false;
        for (const ch of src[j]) {
          if (ch === '{') { depth += 1; started = true; }
          else if (ch === '}') { depth -= 1; if (started && depth === 0) { stop = true; break; } }
        }
        body.push(src[j]); j += 1;
        if (stop) break;
      }
      const b = body.join('\n');
      const throws = /default:\s*\{?\s*(throw|return this\.\w+\(|this\.unhandled)/.test(b);
      const after = src.slice(j, j + 4).join('\n');
      const guarded = /[A-Z][A-Z0-9_]*_KINDS\.has\(/.test(after) ||
                      /[A-Z][A-Z0-9_]*_KINDS\.has\(/.test(src.slice(Math.max(0, i - 40), i + 1).join('\n'));
      rows.push({ file: relative(root, file), expr: m[1], cls: throws || guarded ? 'CAUGHT' : 'SILENT' });
    });
  }
  return rows;
}

const EXPECTED = [
  [
    "compiler/audit/audit.js",
    "e.type",
    "SILENT",
    1
  ],
  [
    "compiler/audit/audit.js",
    "node.type",
    "SILENT",
    1
  ],
  [
    "compiler/audit/audit.js",
    "s.type",
    "SILENT",
    1
  ],
  [
    "compiler/backend/js.js",
    "e.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/backend/js.js",
    "n.type",
    "SILENT",
    1
  ],
  [
    "compiler/backend/js.js",
    "p.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/backend/js.js",
    "s.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/backend/llvm.js",
    "e.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/backend/llvm.js",
    "p.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/backend/llvm.js",
    "s.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/backend/llvm.js",
    "syn.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/backend/llvm.js",
    "ty.k",
    "CAUGHT",
    1
  ],
  [
    "compiler/backend/llvm.js",
    "v.type",
    "SILENT",
    1
  ],
  [
    "compiler/interpreter/interpreter.js",
    "e.type",
    "CAUGHT",
    2
  ],
  [
    "compiler/interpreter/interpreter.js",
    "p.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/interpreter/interpreter.js",
    "s.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/ir/lower.js",
    "e.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/ir/print.js",
    "e.type",
    "SILENT",
    1
  ],
  [
    "compiler/ir/print.js",
    "s.type",
    "SILENT",
    1
  ],
  [
    "compiler/ir/print.js",
    "t.type",
    "SILENT",
    1
  ],
  [
    "compiler/ir/takes.js",
    "node.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/lsp/server.js",
    "n.type",
    "SILENT",
    1
  ],
  [
    "compiler/modules/loader.js",
    "n.type",
    "SILENT",
    1
  ],
  [
    "compiler/parser/parser.js",
    "t.kind",
    "CAUGHT",
    1
  ],
  [
    "compiler/semantic/checker.js",
    "e.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/semantic/checker.js",
    "e.type",
    "SILENT",
    4
  ],
  [
    "compiler/semantic/checker.js",
    "it.type",
    "CAUGHT",
    2
  ],
  [
    "compiler/semantic/checker.js",
    "p.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/semantic/checker.js",
    "s.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/semantic/checker.js",
    "t.k",
    "SILENT",
    2
  ],
  [
    "compiler/semantic/checker.js",
    "t.type",
    "CAUGHT",
    3
  ],
  [
    "compiler/semantic/checker.js",
    "tn.type",
    "CAUGHT",
    2
  ],
  [
    "compiler/semantic/ownership.js",
    "e.type",
    "CAUGHT",
    2
  ],
  [
    "compiler/semantic/ownership.js",
    "e.type",
    "SILENT",
    1
  ],
  [
    "compiler/semantic/ownership.js",
    "n.type",
    "SILENT",
    1
  ],
  [
    "compiler/semantic/ownership.js",
    "s.type",
    "CAUGHT",
    1
  ],
  [
    "compiler/semantic/ownership.js",
    "t.k",
    "CAUGHT",
    1
  ],
  [
    "compiler/site/selector.js",
    "sm.k",
    "SILENT",
    1
  ],
  [
    "compiler/types/types.js",
    "a.k",
    "CAUGHT",
    1
  ],
  [
    "compiler/types/types.js",
    "t.k",
    "SILENT",
    1
  ],
  [
    "compiler/types/types.js",
    "t.type",
    "SILENT",
    1
  ]
];

test('the dispatchers on a node kind are exactly the ones docs/DISPATCHERS.md lists', () => {
  const counts = new Map();
  for (const r of scan()) {
    const key = `${r.file}|${r.expr}|${r.cls}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const got = [...counts.entries()].map(([k, n]) => { const [file, expr, cls] = k.split('|'); return [file, expr, cls, n]; })
    .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[2] < b[2] ? -1 : 1);
  assert.deepEqual(got, EXPECTED,
    'a dispatcher on a node kind changed. Update docs/DISPATCHERS.md and this table together: a new ' +
    'switch, a deleted one, or a guard removed from one that stops an unknown kind today.');
});
