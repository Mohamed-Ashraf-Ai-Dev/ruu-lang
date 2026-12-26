// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A type that contains itself, described from its own declaration: the schema must stop at a
// depth instead of recursing until the stack gives out. This is the guard the design asked for -
// a struct that reaches itself through an optional - and it is the one part of nested description
// that a well-behaved program never exercises by accident.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-agent-cycle-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));

const program = join(dir, 'main.ruu');
writeFileSync(program, [
  'import agent_tool;',
  '',
  'struct Node {',
  '  label: string,',
  '  next: ?Node,',
  '}',
  '',
  'fn main() {',
  '  var reg: Vec<agent_tool::TypeInfo> = Vec::new();',
  '  reg.push(agent_tool::describe("Node", reflect::fields::<Node>(), reflect::field_types_of::<Node>()));',
  '  print(agent_tool::object_schema(&reflect::fields::<Node>(), &reflect::field_types_of::<Node>(), &reg, 0));',
  '}',
  '',
].join('\n'));

function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  return { status: p.status, out: `${p.stdout ?? ''}${p.stderr ?? ''}`.trim() };
}

// The expansion runs to depth four (five described levels: depth 0 through 4) and the level below
// that is a bare object: the schema says the type is an object and stops rather than claiming to
// describe it forever. Read off the parsed structure, so the assertion is about the shape and not
// about how many characters happen to match a pattern.
function check(out) {
  let root;
  assert.doesNotThrow(() => { root = JSON.parse(out); }, `the schema must be JSON: ${out.slice(0, 200)}`);
  let node = root;
  let described = 0;
  while (node && node.properties) {
    assert.equal(node.properties.label.type, 'string', 'every described level carries the struct\'s own fields');
    described += 1;
    node = node.properties.next;
  }
  assert.equal(described, 5, 'five levels described, depth 0 through 4');
  assert.deepEqual(node, { type: 'object' }, 'the level below the last described one is a bare object');
}

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`a type that contains itself stops at a depth on ${b}`, { skip }, () => {
    const out = join(dir, b);
    let r;
    if (b === 'interp') {
      r = run(process.execPath, [resolve('bin/ruu.js'), 'run', program, `--module-root=${resolve('compiler/stdruu')}`], dir);
    } else {
      const built = run(process.execPath, [resolve('bin/ruu.js'), 'build', program, `--backend=${b}`, `--out=${out}`, `--module-root=${resolve('compiler/stdruu')}`], dir);
      assert.equal(built.status, 0, built.out);
      r = b === 'llvm'
        ? run(join(out, 'program'), [], dir)
        : run(process.execPath, [join(out, 'program.mjs')], dir);
    }
    assert.equal(r.status, 0, r.out);
    check(r.out);
  });
}
