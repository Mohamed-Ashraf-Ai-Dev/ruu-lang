// An out-of-range string::slice returns Err, and does not trap.
//
// docs/REFERENCE.md says string::slice returns Result<string>, so a bad range cannot also end the
// process: the code it returns is std::out_of_range. This is the value dimension of the same
// construct the divzero fixtures cover on the termination dimension, and nothing in the corpus
// exercised it before: the model's own rule for it was a trap, dead code with no call site, and
// deleting that rule is only half the correction - the class stays uncovered until something
// asserts the Err and its payload.
//
// The shapes are the four a caller can reach: an end past the string, a reversed range, the last
// legal end, and an empty range at the end. The two ends print and the two errors carry their own
// messages, so a run that trapped loses the lines after it and a run that returned Ok prints the
// Ok branch instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = join(root, 'tests/slice_range/slice_range.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-slice-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECTED = [
  'before',
  'past-end std::out_of_range: end 9 is past the end of the string (5)',
  'reversed std::out_of_range: start 3 is after end 1',
  'edge ello',
  'empty []',
  'after',
];

const build = (backend) => {
  const out = join(dir, backend);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', source,
    `--backend=${backend}`, `--out=${out}`], { cwd: root, encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, `${backend}: build failed: ${b.stdout}${b.stderr}`);
  return out;
};

const runArtifact = (out) => {
  const native = join(out, 'program');
  const harness = join(out, 'program.mjs');
  const [cmd, args] = existsSync(native) ? [native, []] : [process.execPath, [harness]];
  return spawnSync(cmd, args, { cwd: out, encoding: 'utf8', timeout: 120000 });
};

for (const backend of ['interpreted', 'js', 'llvm', 'wasm']) {
  test(`an out-of-range slice returns Err and exits 0 on ${backend}`, () => {
    const r = backend === 'interpreted'
      ? spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', source], { cwd: root, encoding: 'utf8', timeout: 120000 })
      : runArtifact(build(backend));
    const got = r.stdout.trimEnd().split('\n');
    for (let i = 0; i < EXPECTED.length; i++) {
      assert.equal(got[i], EXPECTED[i],
        `${backend}: line ${i + 1} must be ${JSON.stringify(EXPECTED[i])}, got ${JSON.stringify(got[i] ?? null)} - a trap would lose the lines after it and an Ok would print the Ok branch`);
    }
    assert.equal(got.length, EXPECTED.length, `${backend}: the program must run to the end, so exactly ${EXPECTED.length} lines print`);
    assert.equal(r.stderr.trim(), '', `${backend}: an Err is not a diagnostic, so nothing goes to stderr`);
    assert.equal(r.status, 0, `${backend}: the program handled the Err and returned, so it ends 0`);
  });
}
