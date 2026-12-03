import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { profile, checkMode, MODES, ModeError } from '../compiler/backend/modes.js';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-modes-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const zig = getBackend('llvm').available();
const has = (cmd) => spawnSync(cmd, ['--version']).status === 0;
const native = zig.ok && has('readelf') && process.platform === 'linux' ? {} : { skip: 'needs zig, readelf and Linux' };

const FIB = `fn fib(n: uint32) -> uint64 {
  if n < 2 { return n as uint64; }
  var a: uint64 = 0;
  var b: uint64 = 1;
  for i in 1..n { let next = a + b; a = b; b = next; }
  return b;
}
fn main() { print(to_string(fib(10))); }
`;
const src = join(dir, 'fib.ruu');
writeFileSync(src, FIB);

function build(extra, file = src, out = 'o') {
  const o = join(dir, out + Math.random().toString(36).slice(2));
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', file, '--backend=llvm', `--out=${o}`, ...extra], { encoding: 'utf8' });
  return { ...r, out: o, bin: join(o, 'program') };
}
const readelf = (flag, f) => spawnSync('readelf', [flag, '-W', f], { encoding: 'utf8' }).stdout;

test('profile: release is the documented default flag set', () => {
  const p = profile();
  assert.equal(p.mode, 'release');
  assert.equal(p.optFlag, '-O1');
  assert.deepEqual(p.cflags, ['-fstack-protector-strong', '-D_FORTIFY_SOURCE=2']);
  assert.ok(p.ldflags.includes('-Wl,--strip-all') && p.ldflags.includes('-Wl,-z,relro') && p.ldflags.includes('-Wl,-z,now') && p.ldflags.includes('-Wl,-z,noexecstack'));
  assert.deepEqual(p.pie, ['-pie']);
});

test('profile: every mode keeps PIE, RELRO, noexecstack and a stack protector', () => {
  for (const m of MODES) {
    const p = profile(m);
    assert.deepEqual(p.pie, ['-pie'], m);
    for (const f of ['-Wl,-z,relro', '-Wl,-z,now', '-Wl,-z,noexecstack']) assert.ok(p.ldflags.includes(f), `${m} ${f}`);
    assert.ok(p.cflags.some((f) => f.startsWith('-fstack-protector')), m);
  }
});

test('profile: debug and audit keep symbols, release and hardened strip', () => {
  assert.equal(profile('debug').strip, false);
  assert.equal(profile('audit').strip, false);
  assert.equal(profile('release').strip, true);
  assert.equal(profile('hardened').strip, true);
  assert.ok(profile('debug').cflags.includes('-g'));
  assert.equal(profile('debug').optFlag, '-O0');
});

test('profile: hardened adds stack-all, clash protection, zero init; cf-protection only on x86', () => {
  const x = profile('hardened', { arch: 'x86_64' });
  for (const f of ['-fstack-protector-all', '-fstack-clash-protection', '-ftrivial-auto-var-init=zero', '-fcf-protection=full']) assert.ok(x.cflags.includes(f), f);
  assert.ok(!profile('hardened', { arch: 'aarch64' }).cflags.includes('-fcf-protection=full'));
  assert.ok(profile('audit').cflags.includes('-fsanitize=undefined') && profile('audit').cflags.includes('-fsanitize-trap=undefined'));
});

test('profile: --lto reaches the ir, runtime and link steps; debug+lto and unknown modes are refused', () => {
  const p = profile('release', { lto: true });
  assert.ok(p.irFlags.includes('-flto') && p.cflags.includes('-flto') && p.ldflags.includes('-flto'));
  assert.throws(() => profile('debug', { lto: true }), ModeError);
  assert.throws(() => checkMode('fast'), /unknown --mode 'fast'/);
});

test('CLI: unknown mode and debug+lto exit 2 with a message, before anything is built', () => {
  let r = build(['--mode=fast']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown --mode 'fast'; known modes: debug, release, audit, hardened/);
  r = build(['--mode=debug', '--lto']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--lto cannot be combined with --mode=debug/);
});

test('CLI: --mode on the js backend says it has no effect', () => {
  const o = join(dir, 'jsout');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=js', '--mode=hardened', `--out=${o}`], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stderr, /only change the llvm backend's flags; backend 'js' ignores them/);
});

test('CLI: --mode=audit refuses a program with an audit warning, and builds a clean one', () => {
  const bad = join(dir, 'narrow.ruu');
  writeFileSync(bad, 'fn main() { let a: int64 = 300; let b = a as int8; print(to_string(b)); }\n');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', bad, '--backend=js', '--mode=audit', `--out=${join(dir, 'a1')}`], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /warning\[E-A103\]/);
  assert.match(r.stderr, /--mode=audit refuses to build: 1 audit finding/);
  const ok = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=js', '--mode=audit', `--out=${join(dir, 'a2')}`], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
});

for (const mode of MODES) {
  test(`native ${mode}: runs, is PIE with RELRO and a non-executable stack, symbols as the mode says`, native, () => {
    const r = build([`--mode=${mode}`]);
    assert.equal(r.status, 0, r.stderr);
    const run = spawnSync(r.bin, { encoding: 'utf8' });
    assert.equal(run.stdout, '55\n');
    assert.match(readelf('-h', r.bin), /Type:\s+DYN/);
    const ph = readelf('-l', r.bin);
    assert.match(ph, /GNU_RELRO/);
    assert.match(ph, /GNU_STACK\s+0x0+ 0x0+ 0x0+ 0x0+ 0x[0-9a-f]+ RW /);
    assert.match(readelf('-d', r.bin), /BIND_NOW/);
    const sections = readelf('-S', r.bin);
    const keeps = mode === 'debug' || mode === 'audit';
    assert.equal(/\.symtab/.test(sections), keeps, `${mode} symtab`);
    assert.equal(/\.debug_info/.test(sections), keeps, `${mode} debug_info`);
  });
}

test('native hardened: same source, same bytes; more endbr64 than release', native, () => {
  const a = build(['--mode=hardened']);
  const b = build(['--mode=hardened']);
  assert.ok(readFileSync(a.bin).equals(readFileSync(b.bin)), 'two hardened builds are byte-identical');
  if (has('objdump')) {
    const count = (f) => (spawnSync('objdump', ['-d', f], { encoding: 'utf8' }).stdout.match(/endbr64/g) ?? []).length;
    assert.ok(count(a.bin) > count(build([]).bin), 'hardened has CET landing pads that release does not');
  }
});

test('native --lto: builds, runs, same output, in release and hardened', native, () => {
  for (const m of ['release', 'hardened']) {
    const r = build([`--mode=${m}`, '--lto']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(spawnSync(r.bin, { encoding: 'utf8' }).stdout, '55\n');
    assert.match(readelf('-l', r.bin), /GNU_RELRO/);
  }
});

test('native debug has the stack protector symbol the runtime needs (symbols kept)', native, () => {
  const r = build(['--mode=debug']);
  assert.match(readelf('-s', r.bin), /__stack_chk/);
});

test('native default build equals --mode=release', native, () => {
  const a = build([]);
  const b = build(['--mode=release']);
  assert.ok(readFileSync(a.bin).equals(readFileSync(b.bin)));
});
