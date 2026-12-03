// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// LSP parity with the checker: diagnostics equal `ruu check`, dot completion filters by
// prefix, and documentSymbol lists this file's top-level declarations. Host-verified only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Analysis, toLspDiagnostics } from '../compiler/lsp/server.js';

const BIN = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const src = 'struct P { x: int32 }\nfn helper() -> int32 { return 1; }\nfn main() {\n  let p = 1 +;\n  let q: string = helper();\n}\n';

test('LSP diagnostics match ruu check (code, line, column)', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-lsp-par-'));
  const f = join(d, 'a.ruu');
  writeFileSync(f, src);
  const out = spawnSync(process.execPath, [BIN, 'check', f], { encoding: 'utf8' });
  const cli = [...(out.stdout + out.stderr).matchAll(/:(\d+):(\d+): (?:error|warning)\[(\w+)\]/g)].map((m) => `${m[3]}@${m[1]}:${m[2]}`);
  const a = new Analysis(f, src);
  const lsp = (toLspDiagnostics(a).get(f) ?? []).map((x) => `${x.code}@${x.range.start.line + 1}:${x.range.start.character + 1}`);
  assert.ok(cli.length > 0);
  assert.deepEqual(lsp, cli);
});

test('dot completion filters by the typed prefix', () => {
  const a = new Analysis('/tmp/ruu-lsp-par/m.ruu', 'fn main() {\n  let q = 2;\n  q.zzqq\n}\n', () => '');
  const items = a.completion(2, 8);
  assert.ok(items.every((i) => i.label.startsWith('zzqq')));
});

test('documentSymbols lists top-level declarations', () => {
  const ok = 'struct P { x: int32 }\nfn helper() -> int32 { return 1; }\nfn main() {\n}\n';
  const a = new Analysis('/tmp/ruu-lsp-par/m.ruu', ok, () => '');
  const names = a.documentSymbols().map((s) => s.name);
  assert.deepEqual(names, ['P', 'helper', 'main']);
  assert.ok(names.includes('P') && names.includes('helper') && names.includes('main'));
  const h = a.documentSymbols().find((s) => s.name === 'helper');
  assert.equal(h.range.start.line, 1);
});
