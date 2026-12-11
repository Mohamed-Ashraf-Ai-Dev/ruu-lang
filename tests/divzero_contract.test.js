// Integer division and remainder by zero, on every backend.
//
// The rule is stated in docs/REFERENCE.md section 2, next to the overflow trap: `/` and `%` trap
// with [divzero] at the operator's position and the message names the operator ("division by
// zero" for `/`, "remainder by zero" for `%`). Nothing in the corpus exercised it before this
// file, which is why the model's rule for it sat uncited for as long as it did.
//
// Every assertion here is about the SHAPE of the termination as well as the message: the line
// before the operator must print, the line after it must not, the diagnostic must carry the trap
// code and the operator's position, and the process must end nonzero. A program that failed to
// reach the division would print both lines and fail the first assertion, so a fixture that
// stopped exercising the rule cannot pass as a trap. The expected position is read out of the
// fixture instead of being written down here, so moving a line cannot make this test pass on the
// wrong line.
//
// `interpreted` has no build artifact: it is `ruu run` on the source, and its diagnostic is the
// same one the other three produce.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = join(root, 'tests/divzero');
const dir = mkdtempSync(join(tmpdir(), 'ruu-divzero-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const build = (name, backend) => {
  const out = join(dir, `${name}-${backend}`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', join(fixture, `${name}.ruu`),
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

const runInterpreted = (name) => spawnSync(process.execPath,
  [join(root, 'bin', 'ruu.js'), 'run', join(fixture, `${name}.ruu`)],
  { cwd: root, encoding: 'utf8', timeout: 120000 });

for (const [name, op, message] of [['div_zero', '/', 'division by zero'], ['rem_zero', '%', 'remainder by zero']]) {
  const source = readFileSync(join(fixture, `${name}.ruu`), 'utf8').split('\n');
  const line = source.findIndex((l) => l.includes(`a ${op} b`)) + 1;
  assert.ok(line > 0, `${name}: the fixture must contain the operator this test is about`);

  for (const backend of ['interpreted', 'js', 'llvm', 'wasm']) {
    test(`${op} by zero traps on ${backend}`, () => {
      const r = backend === 'interpreted' ? runInterpreted(name) : runArtifact(build(name, backend));
      assert.deepEqual(r.stdout.trim().split('\n'), ['before'],
        `${name}/${backend}: the line before the operator must print and the line after it must not`);
      assert.match(r.stderr, new RegExp(`runtime error \\[divzero\\] ${message}`),
        `${name}/${backend}: the diagnostic must carry the trap code and the message for ${op}`);
      assert.match(r.stderr, new RegExp(`${name}\\.ruu:${line}:\\d+`),
        `${name}/${backend}: the trap position must be the operator's own line`);
      assert.notEqual(r.status, 0, `${name}/${backend}: the process must end nonzero`);
    });
  }
}
