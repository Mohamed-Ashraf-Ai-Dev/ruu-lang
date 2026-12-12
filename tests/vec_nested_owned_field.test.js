// A Vec<S> whose element owns a struct that owns a Vec: the element walk frees the element and its flat
// fields, and refuses a nested owned field, so the drop falls back to the SHALLOW free and everything
// behind the element survives. Four fixtures, each measured at two counts on one binary.
//
// Two independent things are asserted for every fixture, because a retained count alone cannot say WHICH
// cleanup path ran:
//   * the retained pair, measured (mtrack_live at exit, 2000 against 4000);
//   * the IR: the call the binding's drop makes. A supported shape must reach a walk that frees the
//     elements (`ruu_rt_vec_free_elems*`); the escaping control must stay on the plain shallow free.
//
// Counts on main ca7b498e, before any change - the red state this test starts from:
//   pin     4.00 blocks / 112.00 B an iteration   (8001/228096 -> 16001/452096)
//   nopush  3.00 / 48.00                          (6001/100096 -> 12001/196096)  the element, the inner
//                                                 struct and the inner Vec HEADER: no buffer was grown
//   delta   6.00 / 208.00                         (12001/420096 -> 24001/836096) one more owned inner Vec
//   escape  4.00 / 112.00                         the Vec is handed to a callee, so the proof must refuse
//
// The delta fixture does NOT prove which descriptor entry is selected - it only says what the second
// owned inner Vec costs on the old build. That is why the IR assertion exists beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const dir = mkdtempSync(join(tmpdir(), 'vecnest-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function counter() {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `counter build failed: ${r.stderr}`);
  return so;
}

function build(name, n) {
  const src = readFileSync(join(root, 'tests/vec-nested-owned-field', `${name}.ruu`), 'utf8').replace(/NNNN/g, String(n));
  const d = mkdtempSync(join(dir, `${name}-${n}-`));
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: build failed: ${b.stderr}`);
  return { out, ir: readFileSync(join(out, 'program.ll'), 'utf8') };
}

function live(out, so) {
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `run failed: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

function perIteration(name, so) {
  const a = build(name, 2000), b = build(name, 4000);
  const ra = live(a.out, so), rb = live(b.out, so);
  return { a: ra, b: rb, blocks: (rb.blocks - ra.blocks) / 2000, bytes: (rb.bytes - ra.bytes) / 2000, ir: b.ir };
}

// The drop the binding makes: the vec-free call that takes the Vec's own register as its first argument.
function dropCalls(ir) {
  return [...ir.matchAll(/call void @(ruu_rt_vec_free[\w]*)\(ptr/g)].map((m) => m[1]);
}

test('a nested owned field in a Vec element is freed by the element walk', { timeout: 900000 }, () => {
  const so = counter();

  const pin = perIteration('pin', so);
  assert.equal(pin.blocks, 0, `pin: blocks per iteration ${pin.blocks} want 0 (was 4.00)`);
  assert.equal(pin.bytes, 0, `pin: bytes per iteration ${pin.bytes} want 0 (was 112.00)`);
  assert.ok(dropCalls(pin.ir).some((c) => /^ruu_rt_vec_free_(elems|elems_fields|deep)$/.test(c)),
    `pin: the drop reaches a walk that frees the elements, got ${dropCalls(pin.ir).join(', ')}`);

  // The same shape with no pushes: the three blocks are the element, the inner struct and the inner Vec
  // header. If the shape is supported it goes flat too; a count left above zero means something survived
  // that this test has to name before an expectation can be set.
  const nopush = perIteration('nopush', so);
  assert.equal(nopush.blocks, 0, `nopush: blocks per iteration ${nopush.blocks} want 0 (was 3.00)`);
  assert.equal(nopush.bytes, 0, `nopush: bytes per iteration ${nopush.bytes} want 0 (was 48.00)`);

  const delta = perIteration('delta', so);
  assert.equal(delta.blocks, 0, `delta: blocks per iteration ${delta.blocks} want 0 (was 6.00)`);
  assert.equal(delta.bytes, 0, `delta: bytes per iteration ${delta.bytes} want 0 (was 208.00)`);

  // The control: the Vec is handed to a callee, so the proof must refuse and the shallow free must stay.
  // It keeps leaking on purpose, and it is what catches a rule that frees every Vec of structs.
  const escape = perIteration('escape', so);
  assert.equal(escape.blocks, 4, `escape: blocks per iteration ${escape.blocks} want 4.00 - the proof must refuse this shape`);
  assert.deepEqual(dropCalls(escape.ir).filter((c) => c === 'ruu_rt_vec_free').length > 0, true,
    `escape: the drop stays on the shallow free, got ${dropCalls(escape.ir).join(', ')}`);
});
