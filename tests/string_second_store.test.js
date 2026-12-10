// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A string stored into a second aggregate is copied, and the copy is the primitive
// ruu_rt_str_dup. Two claims from two sides, as the rule itself is one claim:
//
//   twotup.ruu  the same binding stored into two tuples emits exactly one copy call, and the
//               program prints what the interpreter prints for the same source
//   one.ruu     the same shape with one store emits no copy call at all - the negative control,
//               because a rule that copies on the first store is a rule that costs every program
//
// The probe is built too: ruu_rt_str_dup is proved on its own (distinct block, same bytes, the
// NUL, len+1 bytes each, nothing retained when the owner frees it), so the primitive cannot rot
// while the store keeps working.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const zig = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'strstore-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const skip = !zig ? 'zig is not available' : false;

function run(file) {
  const r = spawnSync(process.execPath, [resolve('bin/ruu.js'), 'run', file], { encoding: 'utf8' });
  return r.stdout.trim();
}

function build(file, out) {
  const b = spawnSync(process.execPath, [resolve('bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build failed for ${file}: ${b.stderr || b.stdout}`);
  return out;
}

function program(out, env = process.env) {
  return spawnSync(join(out, 'program'), [], { encoding: 'utf8', env });
}

const TWOTUP = resolve('tests/string-second-store/twotup.ruu');
const ONE = resolve('tests/string-second-store/one.ruu');

test('a string stored twice is copied once, and prints what the interpreter prints', { skip }, () => {
  const out = build(TWOTUP, join(dir, 'twotup'));
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const copies = ir.split('call ptr @ruu_rt_str_dup').length - 1;
  assert.equal(copies, 1, 'the second store must emit exactly one copy');
  const native = program(out);
  assert.equal(native.status, 0, native.stderr);
  assert.equal(native.stdout.trim(), run(TWOTUP), 'native and interpreter must agree, digit for digit');
});

test('a string stored once is not copied: the negative control', { skip }, () => {
  const out = build(ONE, join(dir, 'one'));
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const copies = ir.split('call ptr @ruu_rt_str_dup').length - 1;
  assert.equal(copies, 0, 'a first store must not copy');
  assert.equal(program(out).stdout.trim(), run(ONE));
});

test('both fixtures are safe under a checking allocator', { skip }, () => {
  const env = { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' };
  for (const [file, tag] of [[TWOTUP, 'twotup'], [ONE, 'one']]) {
    const out = build(file, join(dir, `${tag}-mc`));
    const r = program(out, env);
    assert.equal(r.status, 0, `${tag} under MALLOC_CHECK_=3: ${r.stderr}`);
    assert.equal(r.stdout.trim(), run(file));
  }
});

test('the copy primitive allocates len+1, copies the bytes and the NUL, and retains nothing', { skip }, () => {
  // The probe links the runtime object the compiler itself emitted, so it exercises the same bytes
  // a Ruu program does. Build one program first so the runtime cache holds a current ruu_rt.o.
  const built = build(ONE, join(dir, 'warm'));
  const rtRoot = join(homedir(), '.cache', 'ruu', 'rt');
  assert.ok(existsSync(rtRoot), 'the runtime cache the compiler just used is missing');
  const newest = readdirSync(rtRoot)
    .map((d) => join(rtRoot, d, 'ruu_rt.c'))
    .filter((p) => existsSync(p))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  assert.ok(newest, 'no ruu_rt.c in the runtime cache');
  const exe = join(dir, 'probe');
  const cc = spawnSync(zig, ['cc', '-O1', resolve('tools/leak/str_dup_probe.c'), newest, '-o', exe], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `probe build failed: ${cc.stderr}`);
  const r = spawnSync(exe, [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /distinct=1 bytes_equal=1 nul_terminated=1 len=5/);
  assert.ok(existsSync(join(built, 'program')));
});
