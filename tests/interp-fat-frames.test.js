// A call frame with thousands of locals, nested thousands deep, used to kill the interpreter
// with "JS heap out of memory" (about 390 KB per frame, against Node's 1 GiB default cap)
// while the compiled backends ran it. The worker now gets a heap sized to the machine, and an
// immutable local costs one map slot. The program here is a smaller cut of the 3000 x 9000
// case so the test stays quick; the full case is in the comment at the bottom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LOCALS = 3000, DEPTH = 4000;
function program(depth = DEPTH) {
  const lines = ['fn deep(n: int64) -> int64 {'];
  for (let i = 0; i < LOCALS; i++) lines.push(`  let a${i}: int64 = n + ${i};`);
  lines.push('  if n == 0 { return a0 + a2999; }', '  let r = deep(n - 1);', '  return r + a1 + a2998;', '}',
    `fn main() { print("{deep(${depth})}"); }`);
  return lines.join('\n');
}
const expectedFor = d => { let s = 2999n; for (let n = 1n; n <= BigInt(d); n++) s += 2n * n + 2999n; return s; };
const expected = expectedFor(DEPTH);

const dir = mkdtempSync(join(tmpdir(), 'ruu-fat-'));
const file = join(dir, 'fat.ruu');
writeFileSync(file, program());
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

test('interpreter runs deep frames with thousands of locals', () => {
  // The 3000 locals below exist to size a frame; most are deliberately never read, so the
  // interpreter's warning pass would fill stderr with E0228 and this test is about the frame.
  const r = spawnSync('node', [ruu, 'run', '--no-warn', file], { encoding: 'utf8', timeout: 100000 });
  assert.equal(r.stderr, '');
  assert.equal(r.stdout.trim(), String(expected));
});

test('the js backend agrees with the interpreter on a depth its stack can hold', () => {
  const small = join(dir, 'small.ruu');
  writeFileSync(small, program(1200));
  const out = join(dir, 'out');
  const b = spawnSync('node', [ruu, 'build', small, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const js = spawnSync('node', [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 100000 });
  const it = spawnSync('node', [ruu, 'run', '--no-warn', small], { encoding: 'utf8', timeout: 100000 });
  assert.equal(js.stdout.trim(), String(expectedFor(1200)), js.stderr.slice(0, 200));
  assert.equal(it.stdout.trim(), js.stdout.trim());
});

test('running out of memory is reported as such, with the knob to turn', () => {
  const r = spawnSync('node', [ruu, 'run', file], { encoding: 'utf8', env: { ...process.env, RUU_HEAP_MB: '64' }, timeout: 100000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ran out of memory \(limit 64 MB\).*RUU_HEAP_MB/);
});
