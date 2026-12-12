import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// process::run and process::spawn: start a child program under --cap=spawn, and agree across the
// interpreter, the js artifact and the native llvm binary on the exit code, the signal
// convention and the errors. Nothing here needs a network or a device.
const dir = mkdtempSync(join(tmpdir(), 'ruu-process-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const ZIG = process.env.RUU_ZIG;
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;

function write(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  return p;
}

// The interpreter and the js artifact, compared on stdout, stderr and exit code.
function both(src, cap = '--cap=spawn') {
  const p = write(src);
  const interp = run([RUU, 'run', cap, p]);
  const out = join(dir, `o${n++}`);
  const b = run([RUU, 'build', cap, p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.stdout, interp.stdout, 'stdout');
  assert.equal(js.stderr, interp.stderr, 'stderr');
  assert.equal(js.status, interp.status, 'exit code');
  return interp;
}

// The native binary, when this machine has a zig toolchain to build one with.
function native(src, cap = '--cap=spawn') {
  const p = write(src);
  const out = join(dir, `n${n++}`);
  const b = run([RUU, 'build', cap, p, '--backend=llvm', `--out=${out}`]);
  assert.equal(b.status, 0, `llvm compiles it: ${b.stderr}`);
  return spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
}

const EXIT = (code) => `fn main() {
  let v: Vec<string> = Vec::from(["sh", "-c", "exit ${code}"]);
  let r = process::run(&v);
  if core::is_ok(&r) { print("status " + to_string(core::unwrap_or(&r, -1))); } else { print("err " + core::error_code(&r)); }
}`;

test('process::run gives the child exit code on the interpreter and the js backend', () => {
  assert.equal(both(EXIT(7)).stdout, 'status 7\n');
  assert.equal(both(EXIT(0)).stdout, 'status 0\n');
});
test('a child killed by a signal gives 128 + the signal number, as a shell does', () => {
  const src = `fn main() {
  let v: Vec<string> = Vec::from(["sh", "-c", "kill -TERM $$"]);
  let r = process::run(&v);
  if core::is_ok(&r) { print("status " + to_string(core::unwrap_or(&r, -1))); } else { print("err " + core::error_code(&r)); }
}`;
  assert.equal(both(src).stdout, 'status 143\n');
});
test('a program that does not exist is an Err, not a trap', () => {
  const src = `fn main() {
  let v: Vec<string> = Vec::from(["/nonexistent/ruu-no-such-program"]);
  let r = process::run(&v);
  print(to_string(core::is_err(&r)) + " " + core::error_code(&r));
}`;
  assert.equal(both(src).stdout, 'true process::not_found\n');
});
test('a name on no PATH directory is not_found on every backend, and a file that cannot be executed is denied', () => {
  // Two conditions a program acts differently on: "it is not installed" and "you may not run it".
  // node reports EACCES for a missing name in some environments and posix_spawnp says ENOENT, so
  // without the probe the same condition answered two different codes.
  const missing = `fn main() {
  let v: Vec<string> = Vec::from(["ruu-no-such-program-anywhere"]);
  let r = process::run(&v);
  print(to_string(core::is_err(&r)) + " " + core::error_code(&r));
}`;
  assert.equal(both(missing).stdout, 'true process::not_found\n');
  const nat = native(missing);
  assert.equal(nat.stdout, 'true process::not_found\n', 'llvm agrees with the other two');

  const notExec = join(dir, 'not-executable.sh');
  writeFileSync(notExec, '#!/bin/sh\necho hi\n');
  const denied = `fn main() {
  let v: Vec<string> = Vec::from(["${notExec}"]);
  let r = process::run(&v);
  print(to_string(core::is_err(&r)) + " " + core::error_code(&r));
}`;
  assert.equal(both(denied).stdout, 'true process::denied\n');
  assert.equal(native(denied).stdout, 'true process::denied\n');
});

test('a child writing to a closed pipe does not print the SIGPIPE complaint it inherited', () => {
  // This runtime ignores SIGPIPE so a socket write is an EPIPE the code can see, and an ignored
  // disposition SURVIVES exec: every child used to inherit it, so a child writing into a pipe the
  // reader closed got EPIPE and said "yes: standard output: Broken pipe" where a shell would have
  // let it die quietly. The child's own words are the assertion, because the leak showed up as
  // extra bytes in whatever the child was writing to.
  const src = `fn main() {
  let v: Vec<string> = Vec::from(["sh", "-c", "yes a | head -c 10 > /dev/null"]);
  let r = process::run(&v);
  print("status " + to_string(core::unwrap_or(&r, -1)));
}`;
  const interp = both(src);
  assert.equal(interp.stdout, 'status 0\n');
  assert.doesNotMatch(interp.stderr, /Broken pipe|broken pipe/, 'the child inherited an ignored SIGPIPE');
  const nat = native(src);
  assert.equal(nat.stdout, 'status 0\n');
  assert.doesNotMatch(nat.stderr, /Broken pipe|broken pipe/, 'the native child inherited an ignored SIGPIPE');
});

test('argv[0] is looked up on PATH, so "sh" finds /bin/sh', () => {
  const src = `fn main() {
  let v: Vec<string> = Vec::from(["sh", "-c", "printf pathed"]);
  let r = process::run(&v);
  print(to_string(core::is_ok(&r)));
}`;
  // The child inherits this program's stdout, so "pathed" arrives in the same stream.
  assert.equal(both(src).stdout, 'pathedtrue\n');
});
test('without --cap=spawn both calls are denied with process::denied', () => {
  const src = `fn main() {
  let v: Vec<string> = Vec::from(["sh", "-c", "exit 0"]);
  let r = process::run(&v);
  let s = process::spawn(&v);
  print(core::error_code(&r) + " " + core::error_code(&s));
}`;
  assert.equal(both(src, '--cap=env').stdout, 'process::denied process::denied\n');
});
test('an empty argv is a bad argument, not a crash', () => {
  const src = `fn main() {
  let v: Vec<string> = Vec::new();
  let r = process::run(&v);
  print(to_string(core::is_err(&r)) + " " + core::error_code(&r));
}`;
  assert.equal(both(src).stdout, 'true std::bad_arg\n');
});
test('process::spawn starts the child and does not wait for it', () => {
  const mark = join(dir, 'spawned.txt');
  const src = `fn main() {
  let v: Vec<string> = Vec::from(["sh", "-c", "echo ran > ${mark}"]);
  let s = process::spawn(&v);
  if core::is_ok(&s) { print("pid " + to_string(core::unwrap_or(&s, 0) > 0)); } else { print("err " + core::error_code(&s)); }
}`;
  assert.equal(both(src).stdout, 'pid true\n');
  // The child is a separate process; give it a moment to finish its write.
  const deadline = Date.now() + 5000;
  while (!existsSync(mark) && Date.now() < deadline) spawnSync('sleep', ['0.02']);
  assert.equal(existsSync(mark), true, 'the spawned child ran');
  assert.equal(readFileSync(mark, 'utf8'), 'ran\n');
});
test('the native llvm binary agrees on the exit code, the signal and the errors', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  assert.equal(native(EXIT(7)).stdout, 'status 7\n');
  assert.equal(native(EXIT(0)).stdout, 'status 0\n');
  const sig = `fn main() {
  let v: Vec<string> = Vec::from(["sh", "-c", "kill -TERM $$"]);
  let r = process::run(&v);
  if core::is_ok(&r) { print("status " + to_string(core::unwrap_or(&r, -1))); } else { print("err " + core::error_code(&r)); }
}`;
  assert.equal(native(sig).stdout, 'status 143\n');
  const missing = `fn main() {
  let v: Vec<string> = Vec::from(["/nonexistent/ruu-no-such-program"]);
  let r = process::run(&v);
  print(to_string(core::is_err(&r)) + " " + core::error_code(&r));
}`;
  assert.equal(native(missing).stdout, 'true process::not_found\n');
  // Without the capability the native build traps with the same code the other backends return.
  const denied = native(EXIT(0), '--cap=env');
  assert.equal(denied.status, 1);
  // A built binary cannot be granted a capability at run time, so the fix it names is a rebuild,
  // not a run flag. The split is the same one cap.test.js makes for os::env and os::args.
  assert.match(denied.stderr, /process::run: process::run needs the capability: this binary was built without the capability: rebuild with --cap=spawn \(process::denied\)/);
});
test('the native llvm binary starts a child that keeps running on its own', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const mark = join(dir, 'native-spawned.txt');
  const src = `fn main() {
  let v: Vec<string> = Vec::from(["sh", "-c", "echo ran > ${mark}"]);
  let s = process::spawn(&v);
  if core::is_ok(&s) { print("pid " + to_string(core::unwrap_or(&s, 0) > 0)); } else { print("err " + core::error_code(&s)); }
}`;
  assert.equal(native(src).stdout, 'pid true\n');
  const deadline = Date.now() + 5000;
  while (!existsSync(mark) && Date.now() < deadline) spawnSync('sleep', ['0.02']);
  assert.equal(readFileSync(mark, 'utf8'), 'ran\n');
});
test('wasm refuses process:: at build time', () => {
  const p = write(EXIT(0));
  const out = join(dir, `w${n++}`);
  const b = run([RUU, 'build', '--cap=spawn', p, '--backend=wasm', `--out=${out}`]);
  assert.notEqual(b.status, 0);
  assert.match(b.stderr, /'process::run' is not in this build target: process:: starts a child program/);
});
test('two gates, like os::: a ruu.caps.json grant and --cap=spawn, and --allow= can take it away', () => {
  const d = mkdtempSync(join(dir, 'proj-'));
  const p = join(d, 'p.ruu');
  writeFileSync(p, EXIT(3));
  writeFileSync(join(d, 'ruu.caps.json'), JSON.stringify({ root: ['process.spawn'] }));
  // The policy file lets the name compile; --cap=spawn is what lets the call run.
  assert.equal(run([RUU, 'run', '--cap=spawn', p]).stdout, 'status 3\n');
  assert.equal(run([RUU, 'run', p]).stdout, 'err process::denied\n');
  // --allow is a ceiling over the policy file: nothing outside it is granted to anyone.
  const refused = run([RUU, 'run', '--cap=spawn', '--allow=fs.read', p]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /needs the 'process\.spawn' capability/);
});
