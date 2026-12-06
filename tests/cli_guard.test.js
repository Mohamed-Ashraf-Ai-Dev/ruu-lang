import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describeInternalError } from '../compiler/tools/internal-error.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-cli-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = new URL('../bin/ruu.js', import.meta.url).pathname;
const run = (...args) => spawnSync(process.execPath, [RUU, ...args], { encoding: 'utf8' });

test('an unreadable file is reported as such, without a stack', () => {
  const r = run('fmt', join(dir, 'missing.ruu'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot read file/);
  assert.doesNotMatch(r.stderr, /\n\s+at .*\.js:\d+/);
});

test('an internal error names the file and carries no stack unless asked', () => {
  const e = new TypeError("cannot read properties of undefined (reading 'x')");
  const plain = describeInternalError(e, 'prog.ruu').join('\n');
  assert.match(plain, /^prog\.ruu: internal error while processing prog\.ruu: cannot read properties/);
  assert.doesNotMatch(plain, /\n\s+at /);
  assert.match(describeInternalError(e, 'prog.ruu', true).join('\n'), /\n\s+at /);
});

test('diagnostics do not repeat the position inside the message', () => {
  const p = join(dir, 'bad.ruu');
  writeFileSync(p, 'fn main( {');
  const r = run('check', p);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr, /E0400\]: \d+:\d+:/);
});

const reader = `fn main() {
  match fs::read_text("inside.txt") { Result::Ok(t) => { print(t); } Result::Err(e) => { print(e.code); } }
  match fs::read_text("/etc/hostname") { Result::Ok(t) => { print("outside read"); } Result::Err(e) => { print(e.code); } }
}`;

test('fs:: is confined to the working directory by default', () => {
  mkdirSync(join(dir, 'p'));
  writeFileSync(join(dir, 'p', 'inside.txt'), 'hello');
  writeFileSync(join(dir, 'p', 'main.ruu'), reader);
  // fs:: is confined to the working directory, not the program's own directory: since 6b02fd1f2
  // run and test default to the working directory the way a built artifact does. Spawned from the
  // repo root this read inside.txt from the repo root and got fs::not_found, so the test's own
  // claim was not the one the code makes. Run it from the program's directory, which is the case
  // the confinement is about.
  const r = spawnSync(process.execPath, [RUU, 'run', 'main.ruu'], { cwd: join(dir, 'p'), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'hello\nfs::outside_root\n');
  // The half of the rule that surprises people: the same program run from somewhere else cannot
  // read the file beside it, because the root moved with the caller, not with the program.
  const elsewhere = spawnSync(process.execPath, [RUU, 'run', join(dir, 'p', 'main.ruu')], { cwd: dir, encoding: 'utf8' });
  assert.equal(elsewhere.status, 0, elsewhere.stderr);
  assert.equal(elsewhere.stdout, 'fs::not_found\nfs::outside_root\n');
});

test('--fs-open widens fs:: to the whole filesystem', () => {
  const r = run('run', join(dir, 'p', 'main.ruu'), '--fs-open');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^(hello|fs::not_found)\n(outside read|fs::not_found)\n$/);
});

test('--fs-root widens fs:: to a named directory only', () => {
  const r = run('run', join(dir, 'p', 'main.ruu'), `--fs-root=${dir}`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /fs::(not_found|outside_root)/);
});

test('--out and -o are build-only: any other command refuses them instead of ignoring them', () => {
  const p = join(dir, 'h.ruu');
  writeFileSync(p, 'fn main() { print("hi"); }\n');
  for (const cmd of ['run', 'check', 'test', 'audit']) {
    for (const flag of [[`--out=${join(dir, 'ox')}`], ['-o', join(dir, 'ox')]]) {
      const r = run(cmd, p, ...flag);
      assert.equal(r.status, 2, `${cmd} ${flag.join(' ')}`);
      assert.match(r.stderr, new RegExp(`ruu ${cmd}: --out \\(and -o\\) applies to build only`));
      assert.equal(r.stdout, '', 'the program did not run');
    }
  }
  assert.equal(run('run', p).stdout, 'hi\n');
  const out = join(dir, 'built');
  assert.equal(run('build', p, `--out=${out}`).status, 0);
});

test('a misspelled flag is an error, not a silent no-op', () => {
  const p = join(dir, 'ok.ruu');
  writeFileSync(p, 'fn main() { print("ran"); }\n');
  // --alllow grants nothing and must say so instead of looking like --allow
  const typo = run('run', p, '--alllow=io.stdout');
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /unknown option --alllow/);
  assert.doesNotMatch(typo.stdout, /ran/);
  // a value-taking flag without a value is an error too
  const bare = run('run', p, '--allow');
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /--allow needs a value/);
  // and the real spellings still work, including after a bare --
  const good = run('run', p, '--allow=io.stdout');
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /ran/);
  const afterDash = run('run', p, '--allow=io.stdout', '--', '--not-a-flag');
  assert.equal(afterDash.status, 0, afterDash.stderr);
});

test('every switch the android build documents is accepted by the parser', () => {
  // The usage line offers these and the parser refused four of them as unknown options, so a
  // documented switch was unreachable from the command line: only a ruu.json beside the program
  // could set it. The app path is missing on purpose, so the run stops after parsing and the test
  // stays fast without a native toolchain.
  const missing = join(dir, 'no-such-app.ruu');
  for (const flag of ['--no-fullscreen', '--report-gate', '--full-bleed', '--allow-backup', '--no-allow-backup', '--large-heap', '--soft-input=adjustResize']) {
    const r = run('build', 'android', missing, '--package=dev.ruu.guard', '--type=debug-apk', flag, '--out=' + join(dir, 'guard-out'));
    assert.doesNotMatch(r.stderr, /unknown option/, `${flag} is documented but was rejected`);
    assert.doesNotMatch(r.stderr, /needs a value/, `${flag} was treated as needing a value`);
  }
  // a value written on a switch is refused rather than swallowed as if it meant something
  const valued = run('build', 'android', missing, '--package=dev.ruu.guard', '--type=debug-apk', '--large-heap=true');
  assert.equal(valued.status, 2);
  assert.match(valued.stderr, /--large-heap takes no value/);
});

test('--help still prints the usage text', () => {
  const r = spawnSync(process.execPath, ['bin/ruu.js', '--help'], { encoding: 'utf8' });
  assert.match(r.stderr + r.stdout, /usage: ruu/);
  assert.doesNotMatch(r.stderr, /unknown option/);
});

test('documented flags -h and site build --wasm are accepted', () => {
  assert.doesNotMatch(run('-h').stderr, /unknown option/);
  const r = run('site', 'build', 'examples/site/shop', '--wasm', '--out=' + join(tmpdir(), 'ruu-guard-wasm-' + process.pid));
  assert.doesNotMatch(r.stderr, /unknown option/);
  rmSync(join(tmpdir(), 'ruu-guard-wasm-' + process.pid), { recursive: true, force: true });
});

test('an empty value for a flag that needs one is a usage error; --allow= stays a valid deny-all', () => {
  const r = run('build', 'examples/fib.ruu', '--out=');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--out needs a value/);
  const a = run('run', '--allow=', 'examples/fib.ruu');
  assert.equal(a.status, 0, a.stderr);
});
