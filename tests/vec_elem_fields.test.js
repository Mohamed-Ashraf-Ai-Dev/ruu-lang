// A Vec whose element struct owns array fields: what the elements cost per push. Fixtures live in
// tests/vec-elem-fields/.
//
// The rule these rows pin: freeing a Vec is not freeing its header and buffer. Each element is a
// block of its own, and an element struct that owns fields owns blocks under it as well, so the
// release walks the elements, frees each one's field blocks, then the element, then the buffer,
// then the header. In that order on purpose: a pass that freed the buffer first would leave the
// walk over freed memory, so a skipped element free has to show up as a leak and never as a read of
// freed bytes.
//
// drop_lit was 3.00 blocks and 144.00 B per push before this: the element's struct block plus its
// two 64 B arrays. kept_vec is the control that must stay green - the Vec leaves the block, so its
// elements are the caller's and nothing may be freed at the callee's scope end. It is asserted on
// the printed checksum, because a wrong free there is a wrong number, not a block count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/vec-elem-fields');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the Vec element-field free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test is the only regression guard for the Vec element-field free and must not be skipped silently');
}

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vec-elem-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function build(name, iterations, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('build(2000)', `build(${iterations})`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name} exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), stdout: r.stdout.trim() };
}

test('a Vec of struct literals with owned fields frees each element and its fields', { timeout: 600000 }, () => {
  requireToolchain();
  const so = shim();
  const a = build('drop_lit', 2000, so), b = build('drop_lit', 4000, so);
  // The per-iteration figure, not the absolute one: the runtime holds one fixed block of its own.
  assert.equal(a.blocks, b.blocks, `${a.blocks} blocks at 2,000 pushes and ${b.blocks} at 4,000: elements are being retained`);
  assert.equal(a.bytes, b.bytes, `${a.bytes} B at 2,000 pushes and ${b.bytes} at 4,000: element field blocks are being retained`);
  assert.equal(a.stdout, '2000');
});

test('a Vec that leaves the block keeps its elements', { timeout: 600000 }, () => {
  requireToolchain();
  const so = shim();
  const r = build('kept_vec', 2000, so);
  assert.equal(r.stdout, '20000.0 2000', 'the caller read a different value: something freed an element the Vec still holds');
});
