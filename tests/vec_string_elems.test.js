import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A Vec<string> used to free its header and its buffer and leave every element string behind: 2.00
// blocks and 10.00 B per iteration, one block per element string, on a fixture whose header and
// buffer are flat. The element kind now selects ruu_rt_vec_free_elems, which already existed in the
// runtime and was never asked for on this type.
//
// Two fixtures, because a count cannot tell a correct free from a free at the wrong block end:
//   built_*    every element is a string built inside the push expression, nothing reads them back,
//              so the Vec owns them and frees them at its own block end. Measured 0 per iteration.
//   kept_readback  a string local is pushed and its own block ends while the Vec still holds the
//              pointer, then every element is read back and printed with glibc perturbing freed
//              memory. The rule must refuse this shape: the strings have to come back correct. That
//              is what says the accepted shape's free is at the Vec's block end and not earlier.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const FIX = new URL('./vec-string-elems/', import.meta.url).pathname;
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vs-')); dirs.push(d); return d; };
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
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [BIN, 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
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

test('a Vec<string> whose elements this block built frees them: 0 blocks per call at two counts', skip, () => {
  const so = shim();
  const a = run(build('built_2000'), so);
  const b = run(build('built_4000'), so);
  assert.equal(a.out.trim(), '4000', 'the 2000-iteration run prints its own answer');
  assert.equal(b.out.trim(), '8000', 'the 4000-iteration run prints its own answer');
  assert.equal(b.blocks - a.blocks, 0, `the element strings added ${b.blocks - a.blocks} blocks over 2000 extra iterations (${a.blocks} -> ${b.blocks})`);
  assert.equal(b.bytes - a.bytes, 0, `the element strings added ${b.bytes - a.bytes} B over 2000 extra iterations (${a.bytes} -> ${b.bytes})`);
});

test('the free is the Vec\'s element walk, not the shallow one', skip, () => {
  const out = build('built_2000');
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_main(');
  const body = ir.slice(start, ir.indexOf('\n}', start));
  assert.match(body, /call void @ruu_rt_vec_free_elems\(/, 'main frees the Vec through the element walk');
});

test('a string kept by a Vec survives its own block end and is read back correct', skip, () => {
  const so = shim();
  const r = run(build('kept_readback'), so);
  assert.equal(r.out, 'e0=0\ne1=7\ne2=14\n', 'every element reads back after the local that pushed it went out of scope');
  // The string local is pushed once and its one mention is the push, so the Vec owns it and frees it
  // with the element walk at the Vec's block end (vec_string_kept.test.js holds the boundary: the
  // shapes where freeing would free a live block still keep the shallow free). Only the 2 singletons
  // every program carries stay live. Before the kept-local rule this pinned 5 blocks and NO element
  // walk, the 3 element strings leaking; the print assertion above is what says the strings were
  // freed at the Vec's block end and not before the reads.
  assert.equal(r.blocks, 2, `expected only the 2 singletons live, saw ${r.blocks} blocks`);
  const ir = readFileSync(join(build('kept_readback'), 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_main(');
  const body = ir.slice(start, ir.indexOf('\n}', start));
  assert.match(body, /call void @ruu_rt_vec_free_elems\(/, 'the kept-by-a-Vec shape is freed by the element walk');
});
