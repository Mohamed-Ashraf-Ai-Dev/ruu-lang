// Building a string in a loop is the ordinary way to write a report, a dump or a log. It is
// linear only if the compiler folds `s = s + a + b` into the runtime's amortised append
// (ruu_rt_append_local, capacity doubling). Before that fold, only the two-operand shape
// `s = s + one` matched, so the natural chain fell back to a fresh malloc and a full copy per
// iteration: quadratic time and quadratic transient allocation. A dump that worked on a small
// surface was OOM-killed on a real one.
//
// This test would have caught it: 250k appends of a 21-byte chunk is 5 MB, which is fast when
// folded and takes minutes (and gigabytes) when it copies. The time budget is deliberately
// loose - a slow machine must not fail it - but a return to per-row copying misses it by
// orders of magnitude, not by a few percent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const llvm = getBackend('llvm');
const avail = llvm.available();
const opts = avail.ok ? {} : { skip: `zig unavailable: ${avail.reason}` };
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const N = 250000;
const CHUNK = '0123456789abcdefghij\n';   // 21 bytes
const EXPECT = N * CHUNK.length;

// The chain is the point: `s = s + chunk + "\n"` is what a dump or a report actually writes,
// and it parses as `(s + chunk) + "\n"`. The old matcher only recognised `s = s + one`, so this
// shape copied the whole string twice per row.
const SRC = `
fn main() {
  var s = "";
  let chunk = "0123456789abcdefghij";
  var i: int64 = 0;
  while i < ${N} { s = s + chunk + "\\n"; i += 1; }
  print(to_string(string::byte_len(s)));
}
`;

test('a string built in a loop is linear: the append folds into the runtime builder', opts, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-append-'));
  try {
    const src = join(dir, 'main.ruu');
    writeFileSync(src, SRC);
    const out = join(dir, 'prog');
    const started = Date.now();
    const b = spawnSync(process.execPath, [RUU, 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(b.status, 0, b.stderr);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
    const elapsed = Date.now() - started;
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), String(EXPECT), 'the built string has every byte');
    assert.ok(elapsed < 60000, `building ${EXPECT} bytes took ${elapsed}ms; per-row copying is quadratic and cannot finish this fast`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
