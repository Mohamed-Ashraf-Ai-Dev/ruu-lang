import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A string local pushed into a Vec was freed by nobody: the block that bound it does not drop a
// value a Vec keeps, and the Vec freed only its header and buffer because its proof refused the
// shape. The proof now accepts it when the binding is a string this body built and the push is its
// ONE mention, and it accepts element reads that are consumed by the expression they sit in. Three
// controls hold the boundary: a read bound to a name, a second mention of the local, and one local
// pushed into two Vecs all stay refused, and each is a shape where freeing would free a live block.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const FIX = new URL('./', import.meta.url).pathname;
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vk-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const llvm = getBackend('llvm');
const haveLlvm = llvm.available().ok;
const skip = haveLlvm ? {} : { skip: `llvm backend unavailable: ${llvm.available().reason}` };

const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (path) => {
  const out = join(dir(), path.replace(/[\/.]/g, '_'));
  const b = spawnSync(process.execPath, [BIN, 'build', join(FIX, `${path}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${path}: ${b.stdout}${b.stderr}`);
  return out;
};
const run = (out, so) => {
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', ...(so ? { LD_PRELOAD: so } : {}) },
  });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  return { out: r.stdout, blocks: m ? Number(m[1]) : null, bytes: m ? Number(m[2]) : null };
};
const mainHasElemsFree = (out) => {
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_main(');
  return /call void @ruu_rt_vec_free_elems\(/.test(ir.slice(start, ir.indexOf('\n}', start)));
};

test('a string local pushed once into a Vec is freed by the Vec, after the reads', skip, () => {
  const so = shim();
  const r = run(build('vec-string-elems/kept_readback'), so);
  assert.equal(r.out, 'e0=0\ne1=7\ne2=14\n', 'every element reads back before the free, with glibc perturbing freed memory');
  assert.equal(r.blocks, 2, `the three element strings are gone at exit beside the 2 singletons, saw ${r.blocks}`);
  assert.ok(mainHasElemsFree(build('vec-string-elems/kept_readback')), 'the free is the element walk');
});

test('the linear shape the same: one push, one read, nothing left live', skip, () => {
  const so = shim();
  const r = run(build('vec-string-kept/linear'), so);
  assert.equal(r.out.trim(), 'kept=7');
  assert.equal(r.blocks, 2, `saw ${r.blocks} blocks`);
});

for (const [name, prints] of [['bound_read', 't=7\n'], ['two_mentions', 's=9\n'], ['pushed_twice', 'a=4\nb=4\n']]) {
  test(`refused: ${name}`, skip, () => {
    const so = shim();
    const out = build(`vec-string-kept/${name}`);
    const r = run(out, so);
    assert.equal(r.out, prints, 'the strings print after the block they were built in');
    assert.equal(r.blocks, 3, `the pushed string stays live beside the 2 singletons, saw ${r.blocks}`);
    assert.equal(mainHasElemsFree(out), false, 'the Vec keeps the shallow free');
  });
}
