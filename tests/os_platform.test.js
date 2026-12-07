// os::cwd, os::home_dir, os::cpu_count and os::monotonic_ms on every backend.
//
// Four answers a program needs before it can do anything else and could not get: fs:: resolves a
// relative path against the working directory but never said what it was, and os::env needs the
// env capability, so finding your own config directory meant asking for every secret in the
// environment.
//
// Each answer is checked against the process that produced it, not against a copy of the
// implementation: the working directory is the one this test spawns the program in, the home
// directory is the one this test sets, the cpu count is at least 1 and, on Linux, the native
// build's answer is the number of CPUs /sys/devices/system/cpu/online names, and the clock is
// only asked not to go backwards (and, where sleep really waits, to have moved).
//
// The two stated differences are asserted as differences, never skipped: a wasm module has no
// filesystem of its own, so os::cwd is Err(os::no_cwd), and it has no threads, so os::cpu_count
// is 1. A wasm os::sleep returns at once, which is why the clock's delta is only required to be
// non-negative there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';

const root = mkdtempSync(join(tmpdir(), 'ruu-osplat-'));
const work = join(root, 'work');
const home = join(root, 'home');
mkdirSync(work);
mkdirSync(home);
test.after(() => rmSync(root, { recursive: true, force: true }));

const BIN = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const haveZig = getBackend('llvm').available().ok;
const workReal = realpathSync(work);

const PROGRAM = `
fn main() {
  match os::cwd() {
    Ok(p) => { print("cwd ok [" + p + "]"); }
    Err(e) => { print("cwd err " + e.code); }
  }
  print("home [" + (os::home_dir() ?? "none") + "]");
  print("cpu " + to_string(os::cpu_count()));
  let a = os::monotonic_ms();
  os::sleep(20);
  let b = os::monotonic_ms();
  print("mono delta " + to_string(b - a));
}
`;
const src = join(work, 'platform.ruu');
writeFileSync(src, PROGRAM);

// The environment every run gets: a home directory this test owns, and no trace of the real
// one, so an answer that leaks the host's home is visible.
const withHome = { ...process.env, HOME: home, USERPROFILE: '', HOMEDRIVE: '', HOMEPATH: '' };
const withoutHome = { ...process.env };
for (const k of ['HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH']) delete withoutHome[k];

const run = (argv, env) => spawnSync(argv[0], argv.slice(1), { cwd: work, env, encoding: 'utf8' });

// Every backend prints the same four lines; what differs is the first one and the clock.
function answers(res, where, { cwd, cpuMin, deltaMin, homeLine }) {
  assert.equal(res.status, 0, `${where}: ${res.stderr}`);
  const l = res.stdout.split('\n').filter((x) => x !== '');
  assert.equal(l.length, 4, `${where}: expected four lines, got ${JSON.stringify(res.stdout)}`);
  assert.equal(l[0], cwd, where);
  assert.equal(l[1], homeLine ?? `home [${home}]`, where);
  const cpu = /^cpu (\d+)$/.exec(l[2]);
  assert.ok(cpu, `${where}: ${l[2]}`);
  const n = Number(cpu[1]);
  assert.ok(n >= cpuMin, `${where}: os::cpu_count is ${n}, expected at least ${cpuMin}`);
  const d = /^mono delta (-?\d+)$/.exec(l[3]);
  assert.ok(d, `${where}: ${l[3]}`);
  assert.ok(Number(d[1]) >= deltaMin, `${where}: os::monotonic_ms moved by ${d[1]} ms, expected at least ${deltaMin}`);
  return n;
}

// The count of CPUs /sys/devices/system/cpu/online names ("0-7", "0-3,5-7"), which is the rule
// the native build follows on Linux and Android. Written out here on purpose: it is the contract
// being checked, and a broken range parser shows up as a wrong number rather than as agreement.
function onlineCpus() {
  const text = readFileSync('/sys/devices/system/cpu/online', 'utf8').trim();
  let total = 0;
  for (const part of text.split(',')) {
    const [lo, hi] = part.split('-');
    total += hi === undefined ? 1 : Number(hi) - Number(lo) + 1;
  }
  return total;
}

// The capability boundary, asserted from both sides: the four answer with no grant at all and
// are unchanged by one, and the call next door that reads the same environment table is
// os::denied without --cap=env. A capability nothing can deny is not a capability, so the
// denied side is here too.
const ENVPROG = `
fn main() {
  print("env [" + (os::env("HOME") ?? "none") + "]");
}
`;

// The clock line is a measurement, so it is the one line two runs cannot share; everything else
// must be byte-identical.
const stable = (out) => out.split('\n').map((l) => (l.startsWith('mono delta ') ? 'mono delta <n>' : l)).join('\n');

test('the four need no capability, and a grant changes nothing', () => {
  const bare = run([process.execPath, BIN, 'run', src], withHome);
  assert.equal(bare.status, 0, bare.stderr);
  const granted = run([process.execPath, BIN, 'run', '--cap=args,env', src], withHome);
  assert.equal(granted.status, 0, granted.stderr);
  assert.equal(stable(granted.stdout), stable(bare.stdout), 'interpreter: --cap=args,env changed an os:: answer');
  for (const [dir, extra] of [[join(root, 'js-bare'), []], [join(root, 'js-cap'), ['--cap=args,env']]]) {
    const b = run([process.execPath, BIN, 'build', ...extra, `--out=${dir}`, src], withHome);
    assert.equal(b.status, 0, b.stderr);
    const r = run([process.execPath, join(dir, 'program.mjs')], withHome);
    assert.equal(stable(r.stdout), stable(bare.stdout), `js (${extra.join(' ') || 'no grant'}) disagrees with the interpreter`);
  }
});

// The standing boundary test: this is the fixture that stops the next native from widening the
// rule by accident. os::env is denied in the same run where os::home_dir still answers, so the
// line between "a fact about the process" and "text someone handed the program" is measured
// rather than asserted in prose.
test('os::home_dir needs no env grant while os::env does', () => {
  const f = join(work, 'env.ruu');
  writeFileSync(f, ENVPROG);
  const granted = run([process.execPath, BIN, 'run', '--cap=env', f], withHome);
  assert.equal(granted.status, 0, granted.stderr);
  assert.equal(granted.stdout, `env [${home}]\n`);
  const denied = run([process.execPath, BIN, 'run', f], withHome);
  assert.notEqual(denied.status, 0, 'os::env without the grant must not be a success');
  assert.match(denied.stdout + denied.stderr, /os::denied/);
  // and the same program's os::home_dir answer, in the run that was denied the environment
  const still = run([process.execPath, BIN, 'run', src], withHome);
  assert.match(still.stdout, new RegExp(`^home \\[${home}\\]$`, 'm'), 'home_dir must survive the missing env grant');
});

test('the interpreter: cwd is where the program runs, home is the variable, the clock moves', () => {
  answers(run([process.execPath, BIN, 'run', src], withHome), 'interpreter', {
    cwd: `cwd ok [${workReal}]`,
    cpuMin: 1,
    deltaMin: 15,
  });
});

test('the interpreter: no home variable means none, not an empty path', () => {
  answers(run([process.execPath, BIN, 'run', src], withoutHome), 'interpreter, no HOME', {
    cwd: `cwd ok [${workReal}]`,
    cpuMin: 1,
    deltaMin: 15,
    homeLine: 'home [none]',
  });
});

test('the js backend: the same four answers', () => {
  const out = join(root, 'js');
  const b = run([process.execPath, BIN, 'build', `--out=${out}`, src], withHome);
  assert.equal(b.status, 0, b.stderr);
  answers(run([process.execPath, join(out, 'program.mjs')], withHome), 'js', {
    cwd: `cwd ok [${workReal}]`,
    cpuMin: 1,
    deltaMin: 15,
  });
  answers(run([process.execPath, join(out, 'program.mjs')], withoutHome), 'js, no HOME', {
    cwd: `cwd ok [${workReal}]`,
    cpuMin: 1,
    deltaMin: 15,
    homeLine: 'home [none]',
  });
});

test('the native build: cwd, home, the machine\'s cpu count, a clock that moves', { skip: !haveZig && 'no zig to build the native backend' }, () => {
  const out = join(root, 'llvm');
  const b = run([process.execPath, BIN, 'build', '--backend=llvm', `--out=${out}`, src], withHome);
  assert.equal(b.status, 0, b.stderr);
  const n = answers(run([join(out, 'program')], withHome), 'llvm', {
    cwd: `cwd ok [${workReal}]`,
    cpuMin: 1,
    deltaMin: 15,
  });
  if (process.platform === 'linux' && existsSync('/sys/devices/system/cpu/online')) {
    assert.equal(n, onlineCpus(), 'the native build reads the machine\'s online CPUs');
  }
  answers(run([join(out, 'program')], withoutHome), 'llvm, no HOME', {
    cwd: `cwd ok [${workReal}]`,
    cpuMin: 1,
    deltaMin: 15,
    homeLine: 'home [none]',
  });
});

test('a wasm build has no working directory and one cpu', { skip: !haveZig && 'no zig to build the wasm backend' }, () => {
  const out = join(root, 'wasm');
  const b = run([process.execPath, BIN, 'build', '--backend=wasm', `--out=${out}`, src], withHome);
  assert.equal(b.status, 0, b.stderr);
  const n = answers(run([process.execPath, join(out, 'program.mjs')], withHome), 'wasm', {
    cwd: 'cwd err os::no_cwd',
    cpuMin: 1,
    // os::sleep returns at once on wasm (STDLIB.md), so the clock is only asked not to go back.
    deltaMin: 0,
  });
  assert.equal(n, 1, 'a module without shared memory runs on one core');
  answers(run([process.execPath, join(out, 'program.mjs')], withoutHome), 'wasm, no HOME', {
    cwd: 'cwd err os::no_cwd',
    cpuMin: 1,
    deltaMin: 0,
    homeLine: 'home [none]',
  });
});
