// A flag on `ruu build android` either does something or is refused by name. Nothing in between.
//
// Group A is refused because it cannot take effect on an Android build (--fs-root and --fs-open: the
// app sandbox is the boundary; --mode: an Android build is always release and --type decides what the
// artifact is; --backend other than llvm; --target other than the two Android ABIs; --lto: the backend
// cannot do it for an android target yet). Group B is honoured instead: --warn prints the checker's
// warnings, --emit-ir prints the IR, --emit-ir=raw prints it and stops.
//
// Both directions for each: the refused form exits 2 with the reason before any build work, the
// honourable form reaches the build. The Group B tests run the real CLI, and --emit-ir=raw and --warn
// need no toolchain at all, because a view of the compiler's output is not a build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeZip } from '../compiler/backend/apk/zip.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-flagfx-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const run = (...args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { cwd: root, encoding: 'utf8' });
// The parser and the flag checks run before the file is read, so a path that does not exist is enough
// to prove which side of the check a flag lands on.
const missing = join(dir, 'no-such-program.ruu');

// zig is needed only for the two tests that produce an artifact; the rest run anywhere.
const zig = process.env.RUU_ZIG ?? (() => {
  const r = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return r.status === 0 ? dirname(r.stdout.trim()) : null;
})();
const env = zig ? { ...process.env, PATH: `${zig}:${process.env.PATH ?? ''}` } : process.env;

const clean = join(dir, 'clean.ruu');
writeFileSync(clean, 'fn main() { print("hi from android"); }\n');
const warny = join(dir, 'warny.ruu');
writeFileSync(warny, 'fn main() {\n  let unused = 1;\n  print("hi from android");\n}\n');

// Each entry: the flag, the reason it cannot take effect, and a detail the reason must carry so the
// refusal tells the reader what to do instead.
const REFUSED = [
  ['--fs-root=/tmp', /--fs-root does nothing for an Android build/, /the app can reach|already unconfined/],
  ['--fs-open', /--fs-open does nothing for an Android build/, /nothing to open|already open/],
  ['--mode=debug', /--mode=debug cannot take effect/, /Use --type/],
  ['--mode=audit', /--mode=audit cannot take effect/, /Use --type/],
  ['--backend=js', /--backend=js cannot take effect/, /--backend applies to/],
  ['--target=x86_64-linux', /--target=x86_64-linux cannot take effect/, /aarch64-linux-android, x86_64-linux-android/],
  ['--lto', /--lto is not supported for Android yet/, /--lto applies to a native build/],
];

test('a flag that cannot take effect on an Android build is refused by name, with the reason', () => {
  for (const [flag, why, detail] of REFUSED) {
    const r = run('build', 'android', missing, '--package=dev.ruu.app', flag);
    assert.equal(r.status, 2, `${flag} on an Android build must be a usage error, got ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, why, `${flag} must be refused by name`);
    assert.match(r.stderr, detail, `${flag}'s refusal must say what to do instead`);
    assert.match(r.stderr, /refused rather than ignored/, `${flag}'s refusal must say it is a refusal`);
    // The refusal comes before any build work: no file read, no backend, no compile.
    assert.doesNotMatch(r.stderr, /no such file|ENOENT|backend 'llvm'|RUUZIP/, `${flag} is refused before any build work starts`);
  }
});

test('the value an Android build already uses is accepted rather than refused', () => {
  // Refusing `--backend=llvm` because an Android build is an llvm build would be pedantry; the flag
  // is refused only when it asks for something the build will not do.
  for (const flag of ['--backend=llvm', '--target=aarch64-linux-android', '--target=x86_64-linux-android', '--mode=release']) {
    const r = run('build', 'android', missing, '--package=dev.ruu.app', flag);
    assert.doesNotMatch(r.stderr, /cannot take effect|does nothing for an Android build|not supported for Android yet/, `${flag} must not be refused`);
  }
});

test('--emit-ir=raw prints the IR and writes no artifact, without a toolchain', () => {
  const out = join(dir, 'raw-out');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', 'android', clean, '--package=dev.ruu.fx', '--emit-ir=raw', `--out=${out}`],
    { cwd: root, encoding: 'utf8', env: { ...process.env, RUU_ZIG: join(dir, 'no-zig-here') } });
  assert.equal(r.status, 0, `--emit-ir=raw must not need a backend: ${r.stderr}`);
  assert.match(r.stdout, /; ruu ir/, 'the IR must be printed');
  assert.match(r.stdout, /fn main\(\)/, 'the IR must be the program');
  assert.doesNotMatch(r.stdout, /built:|undefined/, 'a build that wrote nothing must not claim it wrote something');
  assert.equal(existsSync(out), false, '--emit-ir=raw writes no artifact');
});

test('--warn prints the checker warnings; without it they stay held back', () => {
  const base = ['build', 'android', warny, '--package=dev.ruu.fx', '--emit-ir=raw'];
  const on = run(...base, '--warn');
  assert.equal(on.status, 0, on.stderr);
  assert.match(on.stdout + on.stderr, /warning\[E0228\]/, '--warn must print the unused-binding warning');
  assert.match(on.stdout + on.stderr, /'unused' is declared here and never used/, 'the warning must name the binding');
  const off = run(...base);
  assert.doesNotMatch(off.stdout + off.stderr, /E0228/, 'without --warn the warning stays held back');
  const quiet = run('build', 'android', clean, '--package=dev.ruu.fx', '--emit-ir=raw', '--warn');
  assert.doesNotMatch(quiet.stdout + quiet.stderr, /E0228/, 'a clean program has nothing to warn about');
});

test('--emit-ir prints the IR and still builds the APK', { skip: zig ? false : 'set RUU_ZIG to a zig binary directory' }, () => {
  const out = join(dir, 'ir-out');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', 'android', clean, '--package=dev.ruu.fx', '--type=debug-apk', '--emit-ir', `--out=${out}`],
    { cwd: root, encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /; ruu ir/, 'the IR must be printed');
  assert.match(r.stdout, /apk built: .*dev\.ruu\.fx-debug\.apk/, 'the build must still write and name the APK');
  assert.ok(existsSync(join(out, 'dev.ruu.fx-debug.apk')), 'the APK must be on disk');
});

test('the zip route takes the same flags as the loose entry', () => {
  // The defect this guards: the zip route used to keep only the flags its manifest lacked and drop the
  // rest without a word, so a flag that works on main.ruu did nothing on project.zip.
  const entries = (src) => [
    { name: 'ruu.json', data: Buffer.from(JSON.stringify({ entry: 'main.ruu', package: 'dev.ruu.fx' })) },
    { name: 'main.ruu', data: Buffer.from(src) },
  ];
  const zip = join(dir, 'clean.zip');
  writeFileSync(zip, writeZip(entries('fn main() { print("hi from android"); }\n')).zip);
  const warnZip = join(dir, 'warny.zip');
  writeFileSync(warnZip, writeZip(entries('fn main() {\n  let unused = 1;\n  print("hi from android");\n}\n')).zip);

  const out = join(dir, 'zip-raw');
  const raw = run('build', 'android', zip, '--emit-ir=raw', `--out=${out}`);
  assert.equal(raw.status, 0, raw.stderr);
  assert.match(raw.stdout, /; ruu ir/, '--emit-ir=raw must print the IR for a zip project too');
  assert.equal(existsSync(out), false, '--emit-ir=raw writes no artifact for a zip project either');

  const warned = run('build', 'android', warnZip, '--warn', '--emit-ir=raw');
  assert.equal(warned.status, 0, warned.stderr);
  assert.match(warned.stdout + warned.stderr, /warning\[E0228\]/, '--warn must reach the zip route');
  const unwarned = run('build', 'android', warnZip, '--emit-ir=raw');
  assert.doesNotMatch(unwarned.stdout + unwarned.stderr, /E0228/, 'and it must be --warn that turns it on');

  for (const flag of ['--fs-root=/tmp', '--lto', '--mode=debug', '--backend=js', '--target=x86_64-linux']) {
    const r = run('build', 'android', zip, flag);
    assert.equal(r.status, 2, `${flag} must be refused on the zip route too, got ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, /refused rather than ignored/, `${flag} must be refused by name on the zip route`);
  }
});
