// A container built by Vec::from([literal, ...]) allocates a block of its own for every element.
// Freeing the container released its pointer buffer and none of the elements, so the elements and
// whatever they owned stayed: one block per element even when the element struct owns nothing at
// all, two with an owned Vec field, three with that field's elements.
//
// The row that matters is the first one, because it needs no ownership to fail: Vec::from of plain
// scalar structs leaks one block per element per iteration on the unfixed compiler.
//
// The free is the one push already had - the element walk - reaching one more initializer shape.
// It is granted only when every element is a struct literal written in this block and the binding is
// only read afterwards, which is the same reads-only proof the pushed shape uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'examples/leak/copy_struct_owned_vec.ruu');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-copyvec-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim(name, src) {
  const d = tempDir();
  const so = join(d, name);
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, src), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function build(so) {
  const d = tempDir();
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=llvm', '--cap=args', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  return (n) => {
    const r = spawnSync(join(d, 'out/program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
    assert.equal(r.status, 0, `exited ${r.status}: ${r.stdout}${r.stderr}`);
    // Only mtrack_live.c prints the LIVE line; the dfree shim reports on its own, so a missing
    // counter is not a failure here - the caller decides which instrument it asked for.
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    return { blocks: m ? Number(m[1]) : 0, bytes: m ? Number(m[2]) : 0, out: r.stdout.trim(), err: r.stderr };
  };
}

test('a Vec::from of structs frees the element blocks it allocated', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the Vec::from element free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counters are built from tools/leak/*.c)');
  const live = shim('mtrack_live.so', 'tools/leak/mtrack_live.c');
  const run = build(live);
  const a = run(2000), b = run(4000);
  assert.equal(a.out, 'done copy-struct-owned-vec 2000');
  assert.equal(b.out, 'done copy-struct-owned-vec 4000');
  assert.equal(((b.blocks - a.blocks) / 2000).toFixed(2), '0.00', `blocks per iteration ${(b.blocks - a.blocks) / 2000}`);
  assert.equal(((b.bytes - a.bytes) / 2000).toFixed(2), '0.00', `bytes per iteration ${(b.bytes - a.bytes) / 2000}`);
});

test('the element free does not double free', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing');
  assert.ok(have('cc'), 'a C compiler is missing');
  const dfree = shim('dfree.so', 'tools/leak/dfree.c');
  const run = build(dfree);
  const r = run(2000);
  assert.match(r.err, /DFREE fires=0/, `dfree reported fires: ${r.err}`);
});
