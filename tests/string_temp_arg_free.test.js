// A string a caller BUILT and hands to a callee as a temporary argument is freed right after the call,
// when the callee provably does not keep it.
//
// It was never freed: the fresh marker on the value was only consumed by print, len, a concatenation
// and a comparison, so `take(to_string(i))` and `take("x" + to_string(i))` left one block per call with
// no owner at all. `print(to_string(i))` freed the same block, which is what made this a hole in one
// consumer and not a broken free path.
//
// The control is the callee that KEEPS the parameter (it stores the pointer in a global Vec), where a
// free would be a use-after-free on the next call. It must keep leaking, and it is the fixture that
// catches a rule that freed every temporary argument.
//
// The second shape here is the proof, not the free: a helper that measures its parameter through a
// QUALIFIED native (`string::byte_len`). The walk used to refuse any callee with more than one segment,
// so every chain through a std call answered "may keep it" and no caller above it ever freed anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const dir = mkdtempSync(join(tmpdir(), 'strtemparg-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function shim(name, src) {
  const so = join(dir, name);
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak', src), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${src} build failed: ${r.stderr}`);
  return so;
}

function build(name, n) {
  const src = readFileSync(join(root, 'tests/string-temp-arg', `${name}.ruu`), 'utf8').replace(/NNNN/g, String(n));
  const d = mkdtempSync(join(dir, `${name}-${n}-`));
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: build failed: ${b.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_main(');
  const body = ir.slice(ir.lastIndexOf('define', start), ir.indexOf('\n}', start));
  return { dir: out, body };
}

function run(out, so, env = {}) {
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, ...env } });
  assert.equal(r.status, 0, `run failed: ${r.stderr}`);
  return r;
}

const plainFrees = (body) => (body.match(/call void @ruu_rt_free\(/g) ?? []).length;

test('a temporary string handed to a callee that only reads it is freed after the call', { timeout: 900000 }, () => {
  const live = shim('mtrack_live.so', 'mtrack_live.c');
  const dfree = shim('dfree.so', 'dfree.c');

  const read = build('temp_read', 2000);
  // The exact block: the register handed to the call is the one that is freed, and it is freed after
  // the call. Counting frees in the body would count print's own to_string as well.
  const argOf = (body, fn) => /call i64 @ruuf_\w+\(ptr (%[\w.]+)\)/.exec(body.slice(body.indexOf(`@${fn}(`) > 0 ? body.indexOf(`call i64 @${fn}(`) : 0))?.[1];
  const taken = argOf(read.body, 'ruuf_take');
  assert.ok(taken, 'temp_read: the call takes a temporary string');
  assert.ok(read.body.includes(`call void @ruu_rt_free(ptr ${taken})`), `temp_read: ${taken} is freed`);
  assert.ok(read.body.indexOf(`call void @ruu_rt_free(ptr ${taken})`) > read.body.indexOf('call i64 @ruuf_take('), 'temp_read: the free is emitted after the call');
  assert.equal(run(read.dir, dfree).stderr.match(/DFREE fires=(\d+)/)?.[1], '0', 'temp_read: no block freed twice');

  const concat = build('temp_concat', 2000);
  assert.ok(concat.body.indexOf('call void @ruu_rt_free(') > concat.body.indexOf('@ruu_rt_concat('), 'temp_concat: the concatenation result is freed');
  assert.equal(run(concat.dir, dfree).stderr.match(/DFREE fires=(\d+)/)?.[1], '0', 'temp_concat: no block freed twice');

  // The leak number, by subtraction on one binary: the temporary no longer survives the call.
  const perIteration = (name) => {
    const a = run(build(name, 2000).dir, live).stderr.match(/LIVE total=(\d+) bytes=(\d+)/);
    const b = run(build(name, 4000).dir, live).stderr.match(/LIVE total=(\d+) bytes=(\d+)/);
    assert.ok(a && b, `${name}: no counter line`);
    return { blocks: (Number(b[1]) - Number(a[1])) / 2000, bytes: (Number(b[2]) - Number(a[2])) / 2000 };
  };
  const r = perIteration('temp_read');
  assert.equal(r.blocks, 0, `temp_read: blocks per iteration ${r.blocks} want 0`);
  const c = perIteration('temp_concat');
  assert.equal(c.blocks, 0, `temp_concat: blocks per iteration ${c.blocks} want 0`);
  const q = perIteration('chain_qualified');
  assert.equal(q.blocks, 0, `chain_qualified: blocks per iteration ${q.blocks} want 0`);

  // The control: a callee that keeps the parameter. The caller must not free it, and the block stays
  // with the memo - one block per iteration, which is the safe direction, not a regression.
  const kept = build('temp_kept', 2000);
  const keptArg = argOf(kept.body, 'ruuf_keep');
  assert.ok(keptArg, 'temp_kept: the call takes a temporary string');
  assert.ok(!kept.body.includes(`call void @ruu_rt_free(ptr ${keptArg})`), `temp_kept: ${keptArg} is NOT freed, the callee keeps it`);
  const k = perIteration('temp_kept');
  assert.equal(k.blocks, 1, `temp_kept: blocks per iteration ${k.blocks} want 1 (the retained block)`);
  const keptOut = run(kept.dir, dfree);
  assert.match(keptOut.stdout, /^[0-9]+ 2000/, 'temp_kept: the program still reads its memo');
});
