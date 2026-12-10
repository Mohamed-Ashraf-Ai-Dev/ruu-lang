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

test('a clean program reports no double free and no unknown free', () => {
  const so = shim();
  const exe = program('clean', `#include <stdlib.h>
#include <stdio.h>
int main(void) { char *a = malloc(32); char *b = malloc(64); free(a); free(b); printf("ok\\n"); return 0; }
`);
  const r = spawnSync(exe, [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ok/);
  const m = /FREE total=(\d+) double=(\d+) unknown=(\d+)/.exec(r.stderr);
  assert.ok(m, `no free line: ${r.stderr}`);
  assert.equal(Number(m[2]), 0, `a clean program reported ${m[2]} double frees`);
  assert.equal(Number(m[3]), 0, `a clean program reported ${m[3]} unknown frees`);
  assert.match(r.stderr, /LIVE total=\d+ bytes=\d+/, 'the leak counter must still report, so one shim answers both questions');
});
