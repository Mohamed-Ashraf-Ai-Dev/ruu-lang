// Every directory under compiler/backend/vendor is built by something, and every name a build step
// carries is a directory that exists.
//
// This is the vendor half of the class that cost a night on 12 December: a table that is the single
// source of truth, and a new artifact nobody told about it. tools/ci-device-run.sh carried a
// hardcoded list of device scripts, two scripts existed and were executable and were never called,
// and two dispatches would have gone green with sixteen assertions never running. ci.yml's vendor
// loop has the same shape: add a tenth library, forget the loop, and every job that links it fails
// at the link stage for a reason that names a symbol rather than the missing build.
//
// FOUR DIRECTIONS, because one direction alone is what produced the original defect:
//   - a vendor directory that no step builds, and that is not in BUILT_ELSEWHERE with a reason, fails;
//   - a name in the loop or in an explicit `( cd NAME && ... )` line that is not a directory fails;
//   - a BUILT_ELSEWHERE entry that names a directory which is not in the tree fails. This is the
//     direction a list of exceptions most easily loses: if the change an entry excuses is dropped,
//     reverted, or lands in a different order, the entry goes on naming something that is not there
//     and everything stays green;
//   - a BUILT_ELSEWHERE entry that has since joined the loop fails, so an entry cannot outlive its
//     reason. A list with a two-way enumeration is a rule; a list without one is a memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const VENDOR = join(ROOT, 'compiler', 'backend', 'vendor');

// Directories deliberately NOT in the host-archive loop, each with what builds it instead. sdl3 is
// host-only and is built for the target its own job links, which is a different archive from the one
// this loop produces, so adding it here would build the wrong thing rather than nothing.
const BUILT_ELSEWHERE = {
  sdl3: 'the "sdl3 archive (node 22)" job builds it for the target it links',
  bionic: 'a header set the other archives include (-I vendor/bionic/include), not an archive of its own: it has no build.sh and produces no .a',
};

function buildStepBody() {
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const at = ci.indexOf('Build the vendored C libraries');
  assert.ok(at > 0, 'the "Build the vendored C libraries" step is gone from ci.yml; this test reads it by name and will not guess a new one');
  const after = ci.slice(at);
  const start = after.indexOf('run: |');
  assert.ok(start > 0, 'that step has no run: | block');
  const lines = after.slice(start).split('\n').slice(1);
  const body = [];
  for (const line of lines) {
    if (line.trim() !== '' && !line.startsWith('          ')) break; // a dedent ends the block
    body.push(line);
  }
  const text = body.join('\n');
  assert.ok(text.trim() !== '', 'the vendor build step has an empty run body');
  return text;
}

test('every vendor directory is built by the loop, by an explicit line, or by a named job', () => {
  const body = buildStepBody();
  const loop = body.match(/for\s+d\s+in\s+([^;]+);\s*do/);
  assert.ok(loop, 'the vendor build loop is gone; if it was replaced, this test needs the new shape rather than silence');
  const loopNames = loop[1].trim().split(/\s+/);
  const explicit = [...body.matchAll(/\(\s*cd\s+([A-Za-z0-9_.-]+)\s*&&/g)].map((m) => m[1]);
  const named = new Set([...loopNames, ...explicit]);

  const dirs = readdirSync(VENDOR).filter((f) => statSync(join(VENDOR, f)).isDirectory());
  assert.ok(dirs.length > 0, 'the vendor directory is empty, which cannot be right');

  const unbuilt = dirs.filter((d) => !named.has(d) && !(d in BUILT_ELSEWHERE));
  assert.deepEqual(unbuilt, [], `vendor directories that no build step names: ${unbuilt.join(', ')} - add it to the loop, or to BUILT_ELSEWHERE with the job that builds it`);

  const missing = [...named].filter((n) => !dirs.includes(n));
  assert.deepEqual(missing, [], `names the build step carries that are not directories: ${missing.join(', ')}`);

  const stale = Object.keys(BUILT_ELSEWHERE).filter((d) => named.has(d));
  assert.deepEqual(stale, [], `built-elsewhere entries that the loop now builds: ${stale.join(', ')} - delete the entry, or the loop line`);

  const absent = Object.entries(BUILT_ELSEWHERE).filter(([d]) => !dirs.includes(d)).map(([d]) => d);
  assert.deepEqual(absent, [], `BUILT_ELSEWHERE names directories that are not in the tree: ${absent.join(', ')} - the change each entry excuses is gone, so the entry is now a lie`);
});
