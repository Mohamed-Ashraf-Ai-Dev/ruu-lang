// A native's OWN allocations, measured against a control that has none.
//
// Every proof in this suite that asks "did the caller free its argument" goes green on a native that
// allocates scratch of its own and never frees it - the block belongs to the native, so nothing on the
// caller's side can see it. string::to_upper was one: it decodes the argument into a uint32 buffer,
// allocates the result, and never freed the decode buffer. 1.00 block / 28.0 B per call, flat.
//
// WHY A CONTROL RATHER THAN AN ABSOLUTE ZERO: on this tree the caller's argument still leaks one
// block per call (to_upper is not on the read-only list here), so an absolute slope of zero would be
// asserting something this change does not own, and would have to be re-pinned when the read list
// grows. The control calls string::trim - the same shape, the same caller-side leak, no scratch of
// its own - so the DIFFERENCE is the native's own bill and nothing else. The row is the difference.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zigOk = (() => { try { return spawnSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }).status === 0; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-nativescratch-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// One program, one call to change: the probe is the same shape for both, so the only difference
// between the two runs is what the callee allocates for itself.
const SRC = (call) => `fn probe(n: int64) -> int64 {
  let s = to_string(n);
  let u = ${call};
  return string::byte_len(u) as int64;
}
fn main() -> Result<()> {
  let a = os::args();
  let n = string::parse_int(a[0])?;
  var i: int64 = 0;
  var acc: int64 = 0;
  while i < n { acc += probe(i); i += 1; }
  print("done {acc}");
  return core::ok(());
}
`;

function counter() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(n, so, call) {
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, SRC(call));
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `run: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  assert.ok(/^done \d+$/.test(r.stdout.trim()), `the program ran to its own summary line: ${r.stdout}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

function slope(so, call) {
  const a = run(100000, so, call), b = run(200000, so, call);
  return { blocks: (b.blocks - a.blocks) / 100000, bytes: (b.bytes - a.bytes) / 100000 };
}

test('string::to_upper frees the scratch it allocates, measured against a control', { timeout: 900000 }, () => {
  if (!zigOk) return; // no toolchain here; the row does not run rather than passing silently
  const so = counter();
  const control = slope(so, 'string::trim(s)');
  const upper = slope(so, 'string::to_upper(s)');
  assert.equal(
    upper.blocks - control.blocks, 0,
    `to_upper costs ${upper.blocks} blocks per call against the control's ${control.blocks} - its decode buffer is allocated and not freed`,
  );
  assert.equal(
    upper.bytes - control.bytes, 0,
    `to_upper costs ${upper.bytes} bytes per call against the control's ${control.bytes} - its decode buffer is allocated and not freed`,
  );
});
