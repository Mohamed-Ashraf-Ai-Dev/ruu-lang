// A string a call built can be freed at the caller's scope end only when two things hold: every
// return path of the callee builds a block, and the binding never lets it out. Each program below
// fails without the branch it names - a rule that never fires and a rule that fires and declines
// look identical from the outside, so the positives pin what the free saves and the negatives pin
// that it stays off.
//
// The residue the positives leave is real and named: a builder that starts from string::new and
// appends replaces that initial one-byte buffer inside append_local, which cannot free it because
// the state has no record that it was heap. So the append case holds exactly one block of one byte
// per call, pinned to the iteration count below. Making that zero needs a rule of its own
// ("append_local consumes its argument"), not a looser proof here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STD_TYPES } from '../std/signatures.js';
import { STRING_ARG_KEEPS_NOTHING, STRING_ARG_MAY_RETAIN } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const cc = (() => { try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const skip = !zig || !cc || process.platform !== 'linux' ? { skip: 'needs zig, cc and linux (LD_PRELOAD)' } : {};
const dir = mkdtempSync(join(tmpdir(), 'ruu-leak-str-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const mod = join(root, 'examples', 'demo', 'kitweb');
let tracker = null;
function trackerSo() {
  if (!tracker) {
    tracker = join(dir, 'mtrack_live.so');
    execFileSync('cc', ['-shared', '-fPIC', '-O2', '-o', tracker, join(root, 'tools', 'leak', 'mtrack_live.c'), '-ldl']);
  }
  return tracker;
}
function build(name, n) {
  const src = readFileSync(join(root, 'tests', 'leak-minimal', `${name}.ruu`), 'utf8');
  assert.ok(/i < 100 /.test(src), `${name} has the loop bound the test rewrites`);
  const f = join(dir, `${name}_${n}.ruu`);
  writeFileSync(f, src.replace('i < 100 ', `i < ${n} `));
  const out = join(dir, `o_${name}_${n}`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', f, '-o', out, '--backend=llvm', `--module-root=${mod}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return out;
}
function live(name, n) {
  const out = build(name, n);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: out, env: { ...process.env, LD_PRELOAD: trackerSo(), MALLOC_PERTURB_: '165', GFX_DIR: '.' } });
  assert.equal(r.status, 0, `${name} ran: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, 'tracker printed a total');
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

test('the empty path of a fresh builder is freed: live blocks and bytes do not grow with the count', { ...skip, timeout: 300000 }, () => {
  const a = live('string_fresh_empty', 100), b = live('string_fresh_empty', 400);
  assert.equal(b.blocks, a.blocks, `holds ${b.blocks - a.blocks} more blocks after 300 more iterations`);
  assert.equal(b.bytes, a.bytes, `holds ${b.bytes - a.bytes} more bytes after 300 more iterations`);
});

for (const name of ['string_fresh_append', 'string_earlyret_pos']) {
  test(`${name}: the returned block is freed and only the named one-byte residue stays`, { ...skip, timeout: 300000 }, () => {
    const a = live(name, 100), b = live(name, 400);
    // 300 more calls: one 1 B block each, and nothing else. Without the free this is 300 blocks
    // and 300 * 33 B.
    assert.equal(b.blocks - a.blocks, 300, `${name} grew by ${b.blocks - a.blocks} blocks over 300 calls`);
    assert.equal(b.bytes - a.bytes, 300, `${name} grew by ${b.bytes - a.bytes} bytes over 300 calls`);
  });
}

for (const name of ['string_reassign_neg', 'string_literal_return_neg', 'string_elemvec_neg', 'string_callee_stores_neg', 'string_returns_param_neg']) {
  test(`${name}: the free declines and the block stays`, { ...skip, timeout: 300000 }, () => {
    const a = live(name, 100), b = live(name, 400);
    // A freed shape is flat, so any growth at all is the pass here. The size differs by program
    // (32 B for an append buffer, 2 B for a short repeat), which is why the floor is one byte a call.
    assert.ok(b.bytes - a.bytes >= 300, `${name} grew by only ${b.bytes - a.bytes} bytes over 300 calls, so something was freed that should not have been`);
    assert.ok(b.blocks - a.blocks >= 300, `${name} grew by only ${b.blocks - a.blocks} blocks over 300 calls`);
  });
}

test('two functions that each return the other\'s result are refused, not followed forever', { ...skip, timeout: 300000 }, () => {
  // A cycle in the call graph used to recurse until the compiler died. The build finishing at all is
  // the first half of the pass; the second is that nothing was freed on the strength of the cycle.
  const a = live('string_cycle_neg', 100), b = live('string_cycle_neg', 400);
  assert.ok(b.bytes - a.bytes >= 300, `grew by only ${b.bytes - a.bytes} bytes over 300 calls`);
});

test('every native that can take a string has a recorded decision about the pointer', () => {
  const natives = Object.entries(STD_TYPES).filter(([, sig]) => (sig.params ?? []).some((t) => !!t && t.k === 'prim' && t.name === 'string'));
  // Pinned, not just non-zero: if the predicate stops matching, a `> 0` floor lets the test pass on
  // one entry. 128 is the set the tables were closed against.
  assert.equal(natives.length, 128, `the string-parameter set is ${natives.length} (${natives.map(([n]) => n).join(', ')}); it was 128 when the tables were closed`);
  const missing = [], both = [];
  for (const [name] of natives) {
    const keeps = STRING_ARG_KEEPS_NOTHING.has(name), retain = STRING_ARG_MAY_RETAIN.has(name);
    if (!keeps && !retain) missing.push(name);
    if (keeps && retain) both.push(name);
  }
  assert.deepEqual(missing, [], `natives that take a string and are in neither table (read the C body, then classify: ${missing.join(', ')})`);
  assert.deepEqual(both, [], `natives classified both ways: ${both.join(', ')}`);
});
