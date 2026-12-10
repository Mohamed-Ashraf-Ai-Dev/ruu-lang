// The detector the leak fixtures need, tested on programs whose answer is known before it runs.
//
// A leak row that waits for a crash cannot tell a fix from a double free: in a release build a double
// free frequently does not abort, it corrupts, or it silently succeeds because the block was
// recycled, and the failure surfaces somewhere unrelated. tools/leak/mtrack_df.c records every block
// it hands out, every block it is asked to free, and reports a second free of a block it has already
// seen released - plus a free of a pointer it never allocated.
//
// Two things about the shim are load-bearing and are what this file pins:
//   * it reports AT DETECTION, because the C library aborts the process on its own double-free check
//     before any destructor runs - an exit-time report never prints on the program that matters;
//   * a clean program reports double=0 unknown=0, so a row can assert both directions at once: the
//     memory did not grow AND nothing was freed twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const dir = mkdtempSync(join(tmpdir(), 'ruu-df-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function shim() {
  assert.ok(have('cc'), 'a C compiler is missing: the double-free detector is built from tools/leak/mtrack_df.c and cannot be skipped');
  const so = join(dir, 'mtrack_df.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_df.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function program(name, source) {
  const c = join(dir, `${name}.c`);
  writeFileSync(c, source);
  const exe = join(dir, name);
  const b = spawnSync('cc', ['-o', exe, c], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  return exe;
}

test('a deliberate double free is reported at detection, not at exit', () => {
  const so = shim();
  const exe = program('double', `#include <stdlib.h>
#include <stdio.h>
int main(void) { char *a = malloc(32); free(a); free(a); printf("unreachable\\n"); return 0; }
`);
  const r = spawnSync(exe, [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  // The C library aborts on its own check; that is the point - the detector's line has to be there
  // anyway, which it can only be if it is printed when the second free arrives.
  assert.match(r.stderr, /FREE DOUBLE p=0x[0-9a-f]+ /, `no double-free report: ${r.stderr}`);
  assert.ok(r.status !== 0, 'the program was expected to abort on its own double free');
});

// The one place a row is allowed to conclude anything about a free: the detector's own summary line
// must be there, and it must name frees it actually observed. Silence and cleanliness are the same
// output, and a shim that failed to link - or that sat beside a binary calling the C library's free
// directly - produces exactly the output of a clean run. A row that passes on an absent line is the
// empty-file gate wearing the detector's hat.
function detectorReport(stderr) {
  const m = /FREE total=(\d+) double=(\d+) unknown=(\d+)/.exec(stderr);
  assert.ok(m, `the detector reported nothing, so this row has no evidence either way: ${stderr}`);
  assert.match(stderr, /LIVE total=\d+ bytes=\d+/, 'the leak counter must still report, so one shim answers both questions');
  return { total: Number(m[1]), double: Number(m[2]), unknown: Number(m[3]) };
}

const CLEAN = `#include <stdlib.h>
#include <stdio.h>
int main(void) { char *a = malloc(32); char *b = malloc(64); free(a); free(b); printf("ok\\n"); return 0; }
`;

test('a clean program reports its frees, no double free and no unknown free', () => {
  const so = shim();
  const exe = program('clean', CLEAN);
  const r = spawnSync(exe, [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ok/);
  const got = detectorReport(r.stderr);
  assert.equal(got.double, 0, `a clean program reported ${got.double} double frees`);
  assert.equal(got.unknown, 0, `a clean program reported ${got.unknown} unknown frees`);
  // A shim that is not intercepting reports zero of everything, which looks identical to clean. The
  // program frees twice, so a working shim has to have seen at least two.
  assert.ok(got.total >= 2, `the detector saw ${got.total} frees in a program that frees twice: it is not intercepting`);
});

test('a run without the shim fails the same assertion, so silence is not read as cleanliness', () => {
  const exe = program('nosim', CLEAN);
  const r = spawnSync(exe, [], { encoding: 'utf8' });   // deliberately not preloaded
  assert.equal(r.status, 0, r.stderr);
  assert.equal(/FREE total=/.test(r.stderr), false, 'the detector reported without being loaded, which cannot happen');
  assert.throws(() => detectorReport(r.stderr), /the detector reported nothing/);
});
