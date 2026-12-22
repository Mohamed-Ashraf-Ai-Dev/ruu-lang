// A CONCURRENCY CALL THAT NAMES A WORKER THIS PROGRAM DOES NOT COMPILE IS A REFUSAL AT THE CALL
// SITE, NOT THE STRING "undefined" IN THE ARTIFACT.
//
// The js backend wrote `JSON.stringify(this.fnNames.get(worker))` straight into the emitted
// program. A miss became `spawnInt64(import.meta.url,"undefined",...)`, and the missed name was
// also added to the module's export list, so the artifact ended up exporting `undefined as
// undefined`. It compiled, it ran, and it failed somewhere else with no mention of the worker.
//
// A miss in emission is worse than a miss in a proof: a proof's miss costs a leak and shows up as
// a number in the gate, an emission's miss costs a wrong program and shows up as nothing. That is
// the sentence this file exists to keep true.
//
// The miss is not reachable from valid source today - the checker refuses a worker that is not a
// top-level fn (E0800), and a qualified name is resolved before the backend sees it - so the
// contract is pinned on the resolver itself, and the end-to-end case below proves the call site
// still resolves a real worker to the name the program compiled it under.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { workerFnName } from '../compiler/backend/js.js';

const call = (op) => ({ type: 'Call', callee: { type: 'Path', segments: ['concurrent', op] }, args: [] });

test('a worker this program does not compile is refused, and the refusal names it', () => {
  const fnNames = new Map([['wa', '$f_wa']]);
  // The hit is unchanged: a real worker resolves to the name it was compiled under.
  assert.equal(workerFnName(fnNames, call('spawn_int64'), 'wa'), '$f_wa');
  // A miss is a throw that names the worker and the call, for every shape a miss can take: a name
  // that is not in the table, and the two ways there is no name at all.
  for (const worker of ['nobody', null, undefined]) {
    assert.throws(
      () => workerFnName(fnNames, call('spawn_int64'), worker),
      (err) => {
        assert.match(err.message, /concurrent::spawn_int64/, `the refusal names the call: ${err.message}`);
        assert.match(err.message, /names worker '(nobody|\(none\))'/, `the refusal names the worker: ${err.message}`);
        return true;
      },
      `a miss for ${JSON.stringify(worker)} must throw`,
    );
  }
  // The mutex path takes its worker from the call node rather than from an argument, so it is the
  // one that could miss with no argument at all.
  assert.throws(() => workerFnName(fnNames, call('mutex_update'), null), /concurrent::mutex_update/);
});

test('the emitted program names a real worker by its compiled name and never "undefined"', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-js-worker-'));
  try {
    const file = join(dir, 'm.ruu');
    writeFileSync(file, `fn wa(x: int64) -> int64 { return x + 1; }
fn main() {
  let t = concurrent::spawn_int64(wa, 0);
  print(to_string(concurrent::join_int64(t)));
}
`);
    const out = join(dir, 'o');
    const b = spawnSync(process.execPath, [new URL('../bin/ruu.js', import.meta.url).pathname, 'build', file, `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const emitted = readFileSync(join(out, 'program.mjs'), 'utf8');
    assert.match(emitted, /spawnInt64\(import\.meta\.url,"\$f_wa"/, 'the worker crosses as the name it was compiled under');
    assert.doesNotMatch(emitted, /"undefined"/, 'no lookup miss reached the artifact as the string "undefined"');
    assert.doesNotMatch(emitted, /export \{undefined/, 'and the module does not export an undefined name');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
