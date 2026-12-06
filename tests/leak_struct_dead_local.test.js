// The reads-only guard behind every struct free answers two questions with one predicate: does
// anything that reads this value keep a pointer to it, and is the value still reachable at all.
// They want opposite defaults. No uses means nothing proven about keeping, which is why the guard
// used to refuse; it also means the block cannot be reached by anybody, which is the strongest
// possible evidence for ownership. Folding the second into the first kept a fresh struct that
// nothing read alive, 64 B per redraw on the kit page (`let t = kit::dark()`).
//
// The positive below is dead and must be freed. The negative looks identical from the caller's side
// - the caller never reads the struct either - but its one use hands the struct to a callee that
// stores it, so the free must decline. A guard that only checked "no reads" would pass the positive
// and quietly free a block a Vec now holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const cc = (() => { try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const skip = !zig || !cc || process.platform !== 'linux' ? { skip: 'needs zig, cc and linux (LD_PRELOAD)' } : {};
const dir = mkdtempSync(join(tmpdir(), 'ruu-leak-dl-'));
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
function live(name, n) {
  const src = readFileSync(join(root, 'tests', 'leak-minimal', `${name}.ruu`), 'utf8');
  assert.ok(/i < 100 /.test(src), `${name} has the loop bound the test rewrites`);
  const f = join(dir, `${name}_${n}.ruu`);
  writeFileSync(f, src.replace('i < 100 ', `i < ${n} `));
  const out = join(dir, `o_${name}_${n}`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', f, '-o', out, '--backend=llvm', `--module-root=${mod}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: out, env: { ...process.env, LD_PRELOAD: trackerSo(), MALLOC_PERTURB_: '165', GFX_DIR: '.' } });
  assert.equal(r.status, 0, `${name} ran: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, 'tracker printed a total');
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

test('a fresh struct nothing reads is freed: live blocks and bytes do not grow with the count', { ...skip, timeout: 300000 }, () => {
  const a = live('struct_dead_local_pos', 100), b = live('struct_dead_local_pos', 400);
  assert.equal(b.blocks, a.blocks, `holds ${b.blocks - a.blocks} more blocks after 300 more calls`);
  assert.equal(b.bytes, a.bytes, `holds ${b.bytes - a.bytes} more bytes after 300 more calls`);
});

test('a fresh struct handed to a callee that stores it is not freed', { ...skip, timeout: 300000 }, () => {
  const a = live('struct_dead_local_neg', 100), b = live('struct_dead_local_neg', 400);
  assert.ok(b.bytes - a.bytes >= 300 * 64, `grew by only ${b.bytes - a.bytes} bytes over 300 calls, so the stored struct was freed`);
});
