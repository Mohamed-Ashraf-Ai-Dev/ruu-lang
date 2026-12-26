// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A tool description that reaches into a nested type: the caller names the type once with
// reflect::fields::<T>() and reflect::field_types_of::<T>(), and the schema expands it in place,
// field by field, with the same rules as the top level (optional fields described, not required).
//
// The expected JSON is spelled out in full, so a change in the recursion reddens this rather than
// passing quietly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-agent-nested-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));

const program = join(dir, 'main.ruu');
writeFileSync(program, [
  'import agent_tool;',
  '',
  'struct Filter {',
  '  field: string,',
  '  value: string,',
  '  negate: ?bool,',
  '}',
  '',
  'struct SearchArgs {',
  '  query: string,',
  '  filters: Vec<Filter>,',
  '  limit: ?uint64,',
  '}',
  '',
  'fn main() {',
  '  var reg: Vec<agent_tool::TypeInfo> = Vec::new();',
  '  reg.push(agent_tool::describe("Filter", reflect::fields::<Filter>(), reflect::field_types_of::<Filter>()));',
  '  print(agent_tool::tool_with("search", "Search with filters", SearchArgs { query: "", filters: Vec::new(), limit: none }, &reg));',
  '}',
  '',
].join('\n'));
const cmd = resolve('bin/ruu.js');
const moduleRoot = resolve('compiler/stdruu');

const EXPECTED = '{"name":"search","description":"Search with filters","parameters":{"type":"object",'
  + '"properties":{"query":{"type":"string"},'
  + '"filters":{"type":"array","items":{"type":"object","properties":{"field":{"type":"string"},'
  + '"value":{"type":"string"},"negate":{"type":"boolean"}},"required":["field","value"]}},'
  + '"limit":{"type":"integer"}},"required":["query","filters"]}}';

function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  return { status: p.status, out: `${p.stdout ?? ''}${p.stderr ?? ''}`.trim() };
}

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`a nested parameter type is described field by field on ${b}`, { skip }, () => {
    const out = join(dir, b);
    let r;
    if (b === 'interp') {
      r = run(process.execPath, [cmd, 'run', program, `--module-root=${moduleRoot}`], dir);
    } else {
      const built = run(process.execPath, [cmd, 'build', program, `--backend=${b}`, `--out=${out}`, `--module-root=${moduleRoot}`], dir);
      assert.equal(built.status, 0, built.out);
      r = b === 'llvm'
        ? run(join(out, 'program'), [], dir)
        : run(process.execPath, [join(out, 'program.mjs')], dir);
    }
    assert.equal(r.status, 0, r.out);
    assert.equal(r.out, EXPECTED);
  });
}
