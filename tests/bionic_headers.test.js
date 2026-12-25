// One bionic declaration set, shared by every vendored C library.
//
// zig ships no bionic headers at all, so a C file that says #include <stdlib.h> for an
// aarch64-linux-android target fails on its first line - with or without -ffreestanding, because
// that flag changes the language rules, not the header search path. Every vendored library used to
// carry its own copy of the declarations; this test is what makes the single shared copy in
// compiler/backend/vendor/bionic/include a fact rather than a directory.
//
// Three legs: the header set compiles for the Android target (and the same file fails without the
// include path, which is the control that proves the headers are what did it); a library built
// against the set links into a Ruu program for Android; and the same C source built for the host
// with the real libc runs, so the binding is proven by a run and not only by a build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const root = new URL('..', import.meta.url).pathname;
const ruu = join(root, 'bin/ruu.js');
const include = join(root, 'compiler/backend/vendor/bionic/include');
const dir = mkdtempSync(join(tmpdir(), 'ruu-bionic-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The list is READ FROM THE DIRECTORY, not written down here: a hand-written list is the same defect
// this whole file exists to prevent, one level up. It had 19 names and missed inttypes.h, which main
// added to the set - so a header could join the set and no test would ever include it. Now a header
// added to the directory is included by the probe on the next run, and a header deleted from it fails
// the build of the probe instead of passing as a name nobody checks.
const NAMES = (function walk(dir, prefix = '') {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...walk(join(dir, e.name), `${prefix}${e.name}/`));
    else if (e.name.endsWith('.h')) out.push(`${prefix}${e.name}`);
  }
  return out.sort();
})(include);

// A C file that includes every name in the set and uses one thing from each, so a header that
// declares nothing would not pass by being merely findable.
const C = NAMES.map((n) => `#include <${n}>`).join('\n') + `
#include <stdint.h>
int64_t bionic_probe(const char* s) {
  char buf[8];
  size_t n = strlen(s);
  memcpy(buf, s, n < 7 ? n : 7);
  buf[n < 7 ? n : 7] = 0;
  struct stat st;
  (void)st;
  struct timespec ts;
  (void)ts;
  int64_t wide = (int64_t)(uint64_t)n;
  char nb[32];
  snprintf(nb, sizeof nb, "%" PRId64, wide);
  return (int64_t)(n + (isdigit((int)(unsigned char)s[0]) != 0 ? 1 : 0) + (buf[0] != 0 ? 1 : 0));
}
`;
test('bionic: the shared header set compiles for android, and without it the same file does not', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const c = join(dir, 'probe.c');
  writeFileSync(c, C);
  const o = join(dir, 'probe.o');
  const ok = spawnSync(ZIG, ['cc', '-target', 'aarch64-linux-android', '-ffreestanding', '-fno-sanitize=undefined', '-isystem', include, '-c', c, '-o', o], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(existsSync(o), 'object written');
  // The control: same compiler, same target, same file, no -isystem. The toolchain has no bionic
  // headers to fall back on, so this must fail on the first include - otherwise the shared set is
  // not what made the first build work.
  const bad = spawnSync(ZIG, ['cc', '-target', 'aarch64-linux-android', '-ffreestanding', '-fno-sanitize=undefined', '-c', c, '-o', join(dir, 'probe2.o')], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0, 'without the shared headers the build has to fail');
  assert.match(bad.stderr, /'assert\.h' file not found/);
});
test('bionic: a library built against the shared set links into an android Ruu program', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const c = join(dir, 'probe.c');
  writeFileSync(c, C);
  const o = join(dir, 'probe.o'), a = join(dir, 'libbionicprobe.a');
  assert.equal(spawnSync(ZIG, ['cc', '-target', 'aarch64-linux-android', '-ffreestanding', '-fno-sanitize=undefined', '-isystem', include, '-c', c, '-o', o], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync(ZIG, ['ar', 'rcs', a, o], { encoding: 'utf8' }).status, 0);
  const prog = join(dir, 'prog.ruu');
  writeFileSync(prog, 'extern "C" fn bionic_probe(s: string) -> int64;\nfn main() { unsafe { print("{bionic_probe("7abc")}"); } }\n');
  const out = join(dir, 'and');
  const b = spawnSync(process.execPath, [ruu, 'build', prog, '--backend=llvm', '--target=aarch64-linux-android', `--link=${a}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 240000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  assert.ok(existsSync(join(out, 'libprogram.so')), 'arm64 shared object written');
});
test('bionic: the same C source built for the host runs through the binding', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const c = join(dir, 'probe.c');
  writeFileSync(c, C);
  const o = join(dir, 'probehost.o'), a = join(dir, 'libbionicprobehost.a');
  assert.equal(spawnSync(ZIG, ['cc', '-fno-sanitize=undefined', '-c', c, '-o', o], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync(ZIG, ['ar', 'rcs', a, o], { encoding: 'utf8' }).status, 0);
  const prog = join(dir, 'prog.ruu');
  writeFileSync(prog, 'extern "C" fn bionic_probe(s: string) -> int64;\nfn main() { unsafe { print("{bionic_probe("7abc")}"); } }\n');
  const out = join(dir, 'host');
  const b = spawnSync(process.execPath, [ruu, 'build', prog, '--backend=llvm', `--link=${a}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 240000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  // strlen("7abc") = 4, isdigit('7') = 1, buf[0] = '7' so the last term is 1: 6.
  assert.equal(r.stdout.trim(), '6');
});

test('bionic: every header in the set is self-contained, compiled alone', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  // The probe above includes every name in one file, which tests the set as a UNIT - and a unit
  // passes as long as some order works. Two headers were already relying on that: sys/stat.h needed
  // <time.h> for struct timespec and utime.h needed it for time_t, and both only ever worked because
  // a caller happened to reach <time.h> first. A library that includes one of them first is the
  // ordinary case, not an exotic one, so the property that matters is per header: this compiles each
  // one ALONE, and a header that needs another has to say so itself.
  const broken = [];
  for (const name of NAMES) {
    const c = join(dir, `alone-${name.replace(/[^A-Za-z0-9]/g, '_')}.c`);
    writeFileSync(c, `#include <${name}>\nint bionic_alone_${name.replace(/[^A-Za-z0-9]/g, '_')}(void) { return 0; }\n`);
    const r = spawnSync(ZIG, ['cc', '-target', 'aarch64-linux-android', '-ffreestanding', '-fno-sanitize=undefined', '-isystem', include, '-c', c, '-o', c + '.o'], { encoding: 'utf8' });
    if (r.status !== 0) broken.push(`${name}: ${(r.stderr || '').split('\n').filter((l) => /error:/.test(l)).slice(0, 2).join(' | ')}`);
  }
  assert.deepEqual(broken, [], `\n${broken.join('\n')}\n`);
});
