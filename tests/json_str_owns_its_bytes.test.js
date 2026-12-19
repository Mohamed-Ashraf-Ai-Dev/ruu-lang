// json::str must own its bytes, and the proof is a COUNT rather than a stale read.
//
// json::str used to wrap the caller's pointer: `js_new(4, (int64_t)(intptr_t)s)`. A JsonValue built
// from a temporary then pointed at a block the caller could drop. That safety purpose is LATENT
// today: no path in this compiler frees the caller's block, so no program can show the stale read.
// What a program can show is the allocation: a value that owns its bytes holds one more live block
// than a value that borrows them. mtrack_live counts live blocks at exit, so the difference between
// two loop lengths is the per-value figure, and it moves by exactly one with the copy.
//
// Measured on 25113b9f, where the copy is already in the tree as js_str_dup(s) (commit 440b38f1,
// "json::str owns its text"), so this file is the measurement rather than the fix:
//   copy removed by hand: 501 blocks for 100 values and 1001 for 200 -> 5 per value, test red
//   copy in place:        601 and 1201 -> 6 per value, the extra one being the copy, test green
// The absolute numbers are this compiler's allocations per iteration; the difference is the copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const shimSrc = new URL('../tools/leak/mtrack_live.c', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-jsonstr-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const have = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' }).status === 0;
const canBuild = Boolean(process.env.RUU_ZIG) && have('cc', ['--version']);

const SRC = (n) => `fn wrap(i: int64) -> JsonValue {
  let t = "k" + to_string(i);
  return json::str(t);
}

fn main() {
  var i: int64 = 0;
  while i < ${n} {
    let v = wrap(i);
    match json::stringify(v) { Ok(s) => { print(s) } Err(e) => { print("ERR " + e.code) } }
    i = i + 1;
  }
}
`;

function liveBlocks(n, shim) {
  const f = join(dir, `n${n}.ruu`);
  writeFileSync(f, SRC(n));
  const out = join(dir, `n${n}`);
  const b = spawnSync(process.execPath, [ruu, 'build', f, '--backend=llvm', `--out=${out}`], { encoding: 'utf8', timeout: 240000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 120000, env: { ...process.env, LD_PRELOAD: shim } });
  assert.equal(r.status, 0, r.stderr);
  const m = /LIVE total=(\d+)/.exec(r.stderr || '');
  assert.ok(m, `mtrack_live printed no LIVE total: ${r.stderr}`);
  return Number(m[1]);
}

test('a JsonValue owns its bytes: one more live block per value than a borrowed one', (t) => {
  if (!canBuild) return t.skip('RUU_ZIG or cc is missing: no llvm toolchain or no C compiler in this environment');
  const shim = join(dir, 'mtrack_live.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', shim, shimSrc, '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);

  const small = liveBlocks(100, shim);
  const large = liveBlocks(200, shim);
  const perValue = (large - small) / 100;
  // 6 is the copy: the caller's string block, the value's own block, the copy, and the stringify
  // result and its internals. The number is a measurement, not a target - what must hold is that the
  // value's bytes are a block of their own.
  assert.equal(perValue, 6, `expected one copy per value (6 blocks per iteration), measured ${perValue}`);
});

test('the value stringifies to the text it was built from', (t) => {
  if (!canBuild) return t.skip('RUU_ZIG is missing: no llvm toolchain in this environment');
  const f = join(dir, 'one.ruu');
  writeFileSync(f, `fn main() {
  let v = json::str("hello");
  match json::stringify(v) { Ok(s) => { print("v=" + s) } Err(e) => { print("ERR " + e.code) } }
}
`);
  const out = join(dir, 'one');
  const b = spawnSync(process.execPath, [ruu, 'build', f, '--backend=llvm', `--out=${out}`], { encoding: 'utf8', timeout: 240000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 60000 });
  assert.match(r.stdout, /^v="hello"$/m);
});
