// tools/leak/dfree.c is the instrument that says "no block was freed twice" beside a leak number.
// An instrument nobody tests is a script someone wrote once, so its two controls live here: a
// program that frees the same pointer twice must fire, and a thousand malloc/free pairs must report
// zero. The second one is the one that matters - a shim that tracks the history of freed pointers
// instead of the live set fires on every reuse of an address, and a noisy detector gets ignored.
//
// The compiler is optional in this environment: the test skips when `cc` is missing rather than
// failing, because a missing toolchain says nothing about the shim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const src = join(root, 'tools/leak/dfree.c');
const haveCc = spawnSync('cc', ['--version'], { encoding: 'utf8' }).status === 0;

function compile(dir, from, to, extra = []) {
  const r = spawnSync('cc', ['-O0', ...extra, '-o', join(dir, to), from], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return join(dir, to);
}

function run(dir, exe, preload) {
  const r = spawnSync(exe, [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: preload } });
  return `${r.stdout ?? ''}${r.stderr ?? ''}`;
}

test('the double-free shim fires on a real double free and stays quiet on reuse', { skip: !haveCc && 'no cc in this environment' }, () => {
  assert.ok(existsSync(src), `missing ${src}`);
  const dir = mkdtempSync(join(tmpdir(), 'ruu-dfree-'));
  const shim = compile(dir, src, 'dfree.so', ['-shared', '-fPIC']);

  const twice = join(dir, 'twice.c');
  writeFileSync(twice, '#include <stdlib.h>\nint main(void){ char *p = malloc(16); free(p); free(p); return 0; }\n');
  const fires = run(dir, compile(dir, twice, 'twice'), shim);
  assert.match(fires, /DOUBLE FREE 0x/, 'a double free must be named');

  const reuse = join(dir, 'reuse.c');
  writeFileSync(reuse, '#include <stdlib.h>\nint main(void){ for (int i = 0; i < 1000; i++) { char *p = malloc(16); free(p); } return 0; }\n');
  const quiet = run(dir, compile(dir, reuse, 'reuse'), shim);
  assert.match(quiet, /DFREE fires=0/, `1000 malloc/free pairs must not fire, got: ${quiet}`);
});
