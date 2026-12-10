// The [contract] family: every trigger site, on every backend.
//
// docs/REFERENCE.md section 11 states the rule for clauses: a failed `require` or `ensure` traps
// with [contract] at the clause itself, not at the statement that caused it. Section 5 states the
// same for a struct invariant, at the literal or the write that broke it, not at the declaration.
// Section 11 also covers `assert` and `verify`, which trap the same way with their own messages.
//
// Six sites, one fixture each, so a failure names the site that moved: an invariant broken by a
// literal, an invariant broken by a write, a precondition, a postcondition, an assert with its
// message, and a verify. Before this file only the precondition was exercised anywhere, by one
// test in tests/indep_targeted.test.js, and the other five messages appeared in no assertion.
//
// The expected line is read out of the fixture, so a fixture that grows a line cannot make this
// pass on the wrong line. The column is pinned as measured, because the documentation gives the
// rule ("the clause itself", "the literal or the write") and not a column, and all four backends
// report the same one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixtureDir = join(root, 'tests/contract');
const dir = mkdtempSync(join(tmpdir(), 'ruu-contract-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const SITES = [
  {
    name: 'invariant_literal',
    marker: 'let a = Account {',
    column: 11,
    message: "invariant of 'Account' violated",
    stdout: ['before'],
    what: 'an invariant broken by a struct literal traps at the literal',
  },
  {
    name: 'invariant_write',
    marker: 'a.balance =',
    column: 13,
    message: "invariant of 'Account' violated",
    stdout: ['before'],
    what: 'an invariant broken by a field write traps at the write',
  },
  {
    name: 'precondition',
    marker: 'require amount <= balance',
    column: 18,
    message: "precondition failed in 'withdraw'",
    stdout: ['70', 'before'],
    what: 'a failed require traps at the clause, after the call that passed it printed',
  },
  {
    name: 'postcondition',
    marker: 'ensure result >= 0',
    column: 17,
    message: "postcondition failed in 'abs'",
    stdout: ['before'],
    what: 'a failed ensure traps at the clause',
  },
  {
    name: 'assert_msg',
    marker: 'assert ',
    column: 3,
    message: 'assert failed: balance went negative',
    stdout: ['before'],
    what: 'a failed assert carries the message it was given',
  },
  {
    name: 'verify',
    marker: 'verify ',
    column: 3,
    message: 'verify failed: condition is false',
    stdout: ['before'],
    what: 'a failed verify carries the runtime message',
  },
];

const build = (name, backend) => {
  const out = join(dir, `${name}-${backend}`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', join(fixtureDir, `${name}.ruu`),
    `--backend=${backend}`, `--out=${out}`], { cwd: root, encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, `${name}/${backend}: build failed: ${b.stdout}${b.stderr}`);
  return out;
};

const runArtifact = (out) => {
  const native = join(out, 'program');
  const harness = join(out, 'program.mjs');
  const [cmd, args] = existsSync(native) ? [native, []] : [process.execPath, [harness]];
  return spawnSync(cmd, args, { cwd: out, encoding: 'utf8', timeout: 120000 });
};

// The marker identifies the line, never the condition, so changing what the construct does cannot
// take the test out of the file: it fails on the trap it should have seen. A missing marker is a
// failure of that one test, not a load-time throw that would hide the other sites.
for (const site of SITES) {
  const lines = readFileSync(join(fixtureDir, `${site.name}.ruu`), 'utf8').split('\n');
  const line = lines.findIndex((l) => l.includes(site.marker)) + 1;

  for (const backend of ['interpreted', 'js', 'llvm', 'wasm']) {
    test(`${site.name}: ${site.what}, on ${backend}`, () => {
      assert.ok(line > 0, `${site.name}: the fixture no longer contains ${JSON.stringify(site.marker)}, so this test cannot find the construct it is about`);
      const r = backend === 'interpreted'
        ? spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', join(fixtureDir, `${site.name}.ruu`)],
          { cwd: root, encoding: 'utf8', timeout: 120000 })
        : runArtifact(build(site.name, backend));
      assert.deepEqual(r.stdout.trim().split('\n'), site.stdout,
        `${site.name}/${backend}: the lines before the trap must print and nothing after it`);
      assert.match(r.stderr, new RegExp(`${site.name}\\.ruu:${line}:${site.column}: runtime error \\[contract\\] ${site.message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'),
        `${site.name}/${backend}: the trap must be [contract] with its own message at line ${line}, column ${site.column}`);
      assert.notEqual(r.status, 0, `${site.name}/${backend}: the process must end nonzero`);
    });
  }
}
