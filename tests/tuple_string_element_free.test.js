// A TUPLE FIELD HOLDING A STRING IS FREED AS TWO THINGS: THE BLOCK AND THE ELEMENT.
// ownedStructFieldFrees' tuple arm registers `kind: 'tuple'`, and that kind emits one
// ruu_rt_free of the block (llvm.js:8805-8809), which is the whole of it only for scalar
// elements. Measured on a76eb528, one helper called N times, `struct H { p: (string, int64) }`
// with the string written INLINE in the literal: 201/7,986 at n=200 and 2,001/44,986 at
// n=2,000 - 1.00 block and 20.44 B per call - while the same tuple with scalar elements read
// flat 1/4,096. The count is what identifies the leak: 1.00 per call and not 2.00 means the
// block WAS freed and the string element is what survives, so this is a missing element free
// and not a missing registration.
//
// THE VETOES ARE THE POINT, because the element free is a free of somebody else's buffer if the
// grant is careless. A slot is freed only when the literal's value for it passes freshStringValue,
// the predicate the string-field branch already asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const head = 'struct H { p: (string, int64), n: int64 }\n';
const mainOf = (n) => `fn main() { var i: int32 = 0; var acc: int64 = 0; while i < ${n} { acc += k(i); i += 1; } print(to_string(acc)); }\n`;

function measure(fnBody, n) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-tup-'));
  dirs.push(d);
  const so = join(d, 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, `the allocation counter must build: ${c.stdout}${c.stderr}`);
  const src = join(d, 'm.ruu');
  writeFileSync(src, head + fnBody + '\n' + mainOf(n));
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  const live = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr + r.stdout);
  assert.ok(live, `the counter did not report: ${r.stdout} ${r.stderr}`);
  return { status: r.status, blocks: Number(live[1]), bytes: Number(live[2]), out: r.stdout.trim() };
}

test('a tuple field holding a string built inline is freed: floor at two counts', { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing: this row is about emitted frees and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const body = 'fn k(n: int32) -> int64 { var h = H { p: (to_string(n) + "xxxxxxxxxxxxxxxx", 1), n: 1 }; return len(h.p.0) as int64; }';
  const a = measure(body, 2000);
  const b = measure(body, 4000);
  assert.equal(a.status, 0, 'the program ran');
  assert.equal(a.out, b.out.replace(/^\d+$/, a.out), 'both runs print an answer');
  // 1 block / 4,096 B is the runtime's own stdout buffer; the tuple block and the element string
  // are both above it if either is still live, which is what the base read (2,001 blocks).
  assert.equal(a.blocks, 1, `${a.blocks} blocks live at n=2000`);
  assert.equal(b.blocks, 1, `${b.blocks} blocks live at n=4000`);
  assert.equal(a.bytes, 4096, `${a.bytes} B live at n=2000`);
  assert.equal(b.bytes, 4096, `${b.bytes} B live at n=4000`);
  assert.equal(b.blocks - a.blocks, 0, 'no block per iteration');
});

test('a tuple of scalars keeps its block free: the control', { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing');
  assert.ok(have('cc'), 'a C compiler is missing');
  const body = 'fn k(n: int32) -> int64 { var h = H2 { p: (n as int64, 1), n: 1 }; return h.p.0; }';
  const d = mkdtempSync(join(tmpdir(), 'ruu-tup2-'));
  dirs.push(d);
  const so = join(d, 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const src = join(d, 'm.ruu');
  writeFileSync(src, 'struct H2 { p: (int64, int64), n: int64 }\n' + body + '\n' + mainOf(2000));
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  const live = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr + r.stdout);
  assert.ok(live, r.stdout + r.stderr);
  assert.equal(Number(live[1]), 1, 'a scalar tuple leaves only the stdout buffer');
});

test('a string element that points at static bytes is not freed', { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing');
  assert.ok(have('cc'), 'a C compiler is missing');
  // lit() returns a literal: the element points at the program's static bytes. Freeing those is a
  // crash, so the grant must not reach this slot - and the block is still freed, so the count is
  // the floor rather than the base's 2,001.
  const body = 'fn lit() -> string { return "staticbytes"; }\n'
    + 'fn k(n: int32) -> int64 { var h = H { p: (lit(), 1), n: 1 }; return len(h.p.0) as int64; }';
  const m = measure(body, 2000);
  assert.equal(m.status, 0, `a static-bytes element was freed: ${m.out}`);
  assert.equal(m.out, String(11 * 2000), 'the value is right, so nothing was corrupted');
  assert.equal(m.blocks, 1, `${m.blocks} blocks live: the block is freed and the static bytes are not`);
});

test('a string element that is the caller\'s parameter is not freed, and its block still is', { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing');
  assert.ok(have('cc'), 'a C compiler is missing');
  // The caller hands its own buffer to the callee, so the slot is not fresh and the element is not
  // freed here. The base read 2.00 blocks per call - the tuple block AND the string. One of those
  // two is this row's, so the count must drop to 1.00: the remaining string belongs to the
  // parameter-ownership row and is recorded here rather than asserted away.
  const d = mkdtempSync(join(tmpdir(), 'ruu-tup3-'));
  dirs.push(d);
  const so = join(d, 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const src = join(d, 'm.ruu');
  writeFileSync(src, head
    + 'fn k(s: string, n: int32) -> int64 { var h = H { p: (s, 1), n: 1 }; return len(h.p.0) as int64; }\n'
    + 'fn main() { var i: int32 = 0; var acc: int64 = 0; while i < 2000 { var s: string = to_string(i) + "xxxxxxxxxxxxxxxx"; acc += k(s, i); i += 1; } print(to_string(acc)); }\n');
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  const live = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr + r.stdout);
  assert.ok(live, r.stdout + r.stderr);
  assert.equal(r.status, 0, 'the program ran');
  assert.equal(r.stdout.trim(), '38890', 'the value is right, so the caller\'s buffer was not corrupted');
  assert.equal(Number(live[1]), 2001, `${live[1]} blocks live: the tuple block is freed, the caller's string is not this row's to free`);
});
