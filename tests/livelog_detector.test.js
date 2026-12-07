// tools/leak/livelog.c is the instrument that says a block came back at a drop point rather than
// "not at exit". An exit total cannot tell a block freed at the drop from one that was never
// allocated, or from one the runtime frees during teardown: all three end at the same number.
// The log can, because the free is written before the allocations that follow it.
//
// Its controls live here, and they test the property the log is used for rather than the log's
// shape: a free must appear before a later allocation, and the live count must come back to zero
// when every block is freed. A shim that only reported at exit would pass a "there is a log" test
// and fail the first one.
//
// The compiler is optional in this environment: the test skips when `cc` is missing rather than
// failing, because a missing toolchain says nothing about the shim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const src = join(root, 'tools/leak/livelog.c');
const haveCc = spawnSync('cc', ['--version'], { encoding: 'utf8' }).status === 0;

function compile(dir, from, to, extra = []) {
  const r = spawnSync('cc', ['-O0', ...extra, '-o', join(dir, to), from], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return join(dir, to);
}

function run(exe, preload, env = {}) {
  const r = spawnSync(exe, [], { encoding: 'utf8', env: { ...process.env, ...env, LD_PRELOAD: preload } });
  return r.stderr ?? '';
}

// One event per line: kind, usable bytes, live blocks, live bytes.
function events(log) {
  const out = [];
  for (const line of log.split('\n')) {
    const m = line.match(/^([MCRF]) (\d+) (\d+) (\d+)$/);
    if (m) out.push({ kind: m[1], bytes: Number(m[2]), live: Number(m[3]), liveBytes: Number(m[4]) });
  }
  return out;
}

test('the order log places a free before the allocation that follows it', { skip: !haveCc && 'no cc in this environment' }, () => {
  assert.ok(existsSync(src), `missing ${src}`);
  const dir = mkdtempSync(join(tmpdir(), 'ruu-livelog-'));
  const shim = compile(dir, src, 'livelog.so', ['-shared', '-fPIC']);

  // A block comes back before a bigger one is asked for. In a real program the first free is the
  // drop at a scope end and the second allocation is the work that happens after it.
  const prog = join(dir, 'order.c');
  writeFileSync(prog, [
    '#include <stdlib.h>',
    'int main(void){',
    '  char *a = malloc(1032); free(a);',
    '  char *b = malloc(8200); free(b);',
    '  return 0;',
    '}',
    '',
  ].join('\n'));
  const log = run(compile(dir, prog, 'order'), shim);
  const ev = events(log);
  assert.ok(ev.length >= 4, `expected the four events to be logged, got: ${log}`);

  const freed = ev.findIndex((e) => e.kind === 'F' && e.bytes === 1032);
  const after = ev.findIndex((e) => e.kind === 'M' && e.bytes === 8200);
  assert.ok(freed >= 0, `the 1032-byte free must be in the log, got: ${log}`);
  assert.ok(after >= 0, `the 8200-byte allocation must be in the log, got: ${log}`);
  assert.ok(freed < after, 'the free must be written before the later allocation');

  // Every block freed: the log must end at zero, or the totals cannot be trusted.
  assert.equal(ev.at(-1).live, 0, `the log must end with no live blocks, got: ${log}`);
});

test('the order log counts a block once per live region, not once per allocation', { skip: !haveCc && 'no cc in this environment' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-livelog-'));
  const shim = compile(dir, src, 'livelog.so', ['-shared', '-fPIC']);
  const prog = join(dir, 'steady.c');
  writeFileSync(prog, [
    '#include <stdlib.h>',
    'int main(void){',
    '  char *p = malloc(64); char *q = malloc(64);',
    '  free(p); free(q);',
    '  return 0;',
    '}',
    '',
  ].join('\n'));
  const ev = events(run(compile(dir, prog, 'steady'), shim));
  const mallocs = ev.filter((e) => e.kind === 'M' && e.bytes >= 64 && e.bytes <= 72).length;
  assert.equal(mallocs, 2, `two 64-byte allocations, got: ${JSON.stringify(ev)}`);
  assert.equal(ev.at(-1).live, 0, 'both blocks must be gone at the end');
  assert.equal(ev.at(-1).liveBytes, 0, 'no bytes may be left over');
});
