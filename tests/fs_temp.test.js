// fs::temp_dir and fs::temp_file on every backend, and the boundary they must not cross.
//
// The temp directory is inside the sandbox root on purpose: it reaches nothing outside the root,
// so the confinement every other fs:: call already obeys covers it and no capability is needed.
// That keeps one rule for the whole namespace instead of a second one for one helper. On Android
// the root is the app's own files directory, so this is app-private storage with no new
// permission.
//
// Both sides are asserted: the directory is where the rule says it is and a file written there
// reads back, and a path that climbs out of it is fs::outside_root, so the helper did not open a
// hole. Nothing is deleted behind the program's back either: the test checks from outside that
// the files are still there after the process has exited, which is the documented discipline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, chmodSync, writeFileSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';

const root = mkdtempSync(join(tmpdir(), 'ruu-fstemp-'));
// Two directories for the conditions the doc states rather than discovers: a root the program
// cannot write, and a root where .ruu-tmp already exists as a file.
const ro = join(root, 'ro');
const collide = join(root, 'collide');
mkdirSync(ro);
mkdirSync(collide);
chmodSync(ro, 0o555);
writeFileSync(join(collide, '.ruu-tmp'), '');
test.after(() => {
  chmodSync(ro, 0o755);
  rmSync(root, { recursive: true, force: true });
});
const BIN = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const haveZig = getBackend('llvm').available().ok;
const rootReal = realpathSync(root);
const TEMP = `${rootReal}/.ruu-tmp`;

const PROGRAM = `
fn main() {
  var d = "";
  match fs::temp_dir() {
    Ok(p) => { print("dir [" + p + "]"); d = p; }
    Err(e) => { print("dir " + e.code); }
  }
  match fs::temp_file("ruutest") {
    Ok(p) => {
      print("file1 [" + p + "]");
      match fs::write_text(p, "hi") {
        Ok(_) => { print("write ok"); }
        Err(e) => { print("write " + e.code); }
      }
      match fs::read_text(p) {
        Ok(t) => { print("read [" + t + "]"); }
        Err(e) => { print("read " + e.code); }
      }
    }
    Err(e) => { print("file1 err " + e.code); }
  }
  match fs::temp_file("ruutest") {
    Ok(p) => { print("file2 [" + p + "]"); }
    Err(e) => { print("file2 err " + e.code); }
  }
  match fs::temp_cleanup() {
    Ok(n) => { print("cleaned " + to_string(n)); }
    Err(e) => { print("clean " + e.code); }
  }
  match fs::temp_file("keepme") {
    Ok(p) => { print("kept [" + p + "]"); }
    Err(e) => { print("kept err " + e.code); }
  }
  match fs::list_dir(d + "/../../etc") {
    Ok(_) => { print("escape ALLOWED"); }
    Err(e) => { print("escape " + e.code); }
  }
  match fs::temp_file("a/b") {
    Ok(_) => { print("slash ALLOWED"); }
    Err(e) => { print("slash " + e.code); }
  }
}
`;
const src = join(root, 'temp.ruu');
writeFileSync(src, PROGRAM);

const run = (argv, cwd = root) => spawnSync(argv[0], argv.slice(1), { cwd, encoding: 'utf8' });

// Only the first line, for the runs in the two odd roots: the rest of the program is unchanged.
function firstLine(res, where) {
  assert.equal(res.status, 0, `${where}: ${res.stderr}`);
  return res.stdout.split('\n')[0];
}
function conditions(argv, where) {
  assert.equal(firstLine(run(argv, ro), `${where} in a root it cannot write`), 'dir fs::permission',
    'a root the program cannot write must be fs::permission, not a panic and not a fallback');
  assert.equal(firstLine(run(argv, collide), `${where} over a .ruu-tmp that is a file`), 'dir fs::not_a_dir');
}

// The contract, once, for whichever backend produced the output.
function answers(res, where) {
  assert.equal(res.status, 0, `${where}: ${res.stderr}`);
  const l = res.stdout.split('\n').filter((x) => x !== '');
  assert.equal(l[0], `dir [${TEMP}]`, where);
  assert.match(l[1], new RegExp(`^file1 \\[${TEMP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/ruutest-\\d+\\.tmp\\]$`), where);
  assert.equal(l[2], 'write ok', where);
  assert.equal(l[3], 'read [hi]', where);
  assert.match(l[4], /^file2 \[.*\]$/, where);
  assert.notEqual(l[4], l[1], `${where}: two temp files took the same name`);
  // At least its own two: the four backends share this root, so a file another one left behind
  // would be cleaned too, and the point is that its own files are gone.
  assert.match(l[5], /^cleaned [2-9]\d*$/, `${where}: temp_cleanup must remove the files it made`);
  assert.match(l[6], /^kept \[.*\]$/, where);
  assert.equal(l[7], 'escape fs::outside_root', `${where}: the temp directory must not be a way out of the root`);
  assert.equal(l[8], 'slash std::bad_arg', where);
  assert.equal(l.length, 9, `${where}: ${JSON.stringify(res.stdout)}`);
  // Nothing deleted behind the program's back: both files are still there now that it has exited.
  // The two files the program cleaned up are gone because the program removed them, and the one it
  // made afterwards is still there: nothing is deleted behind a program's back.
  assert.ok(!existsSync(l[1].slice('file1 ['.length, -1)), `${where}: temp_cleanup left file1 behind`);
  assert.ok(!existsSync(l[4].slice('file2 ['.length, -1)), `${where}: temp_cleanup left file2 behind`);
  const kept = l[6].slice('kept ['.length, -1);
  assert.ok(existsSync(kept), `${where}: a temp file the program did not clean was deleted for it`);
}

test('the interpreter: temp inside the root, a file that survives, no way out', () => {
  const argv = [process.execPath, BIN, 'run', src];
  answers(run(argv), 'interpreter');
  conditions(argv, 'interpreter');
});

test('the js backend: the same', () => {
  const out = join(root, 'js');
  const b = run([process.execPath, BIN, 'build', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  const argv = [process.execPath, join(out, 'program.mjs')];
  answers(run(argv), 'js');
  conditions(argv, 'js');
});

test('the native build: the same', { skip: !haveZig && 'no zig to build the native backend' }, () => {
  const out = join(root, 'llvm');
  const b = run([process.execPath, BIN, 'build', '--backend=llvm', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  const argv = [join(out, 'program')];
  answers(run(argv), 'llvm');
  conditions(argv, 'llvm');
});

test('the wasm build: the same, or the difference named', { skip: !haveZig && 'no zig to build the wasm backend' }, () => {
  const out = join(root, 'wasm');
  const b = run([process.execPath, BIN, 'build', '--backend=wasm', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  const argv = [process.execPath, join(out, 'program.mjs')];
  answers(run(argv), 'wasm');
  conditions(argv, 'wasm');
});

// A root that has not used the temp directory yet. fs::temp_cleanup goes through the same temp
// directory helper fs::temp_dir does, so on a fresh root it answers 0 rather than an error, and the
// directory exists afterwards. Three backends already behaved this way; the js backend answered
// fs::not_found here, which tests/std_differential.test.js found by sweeping the call on both sides.
const BEFORE = `fn main() {
  match fs::temp_cleanup() { Ok(n) => { print("clean " + to_string(n)); } Err(e) => { print("clean " + e.code); } }
}
`;
function beforeAnswers(res, dir, where) {
  assert.equal(res.status, 0, `${where}: ${res.stderr}`);
  assert.equal(res.stdout.trim(), 'clean 0', `${where}: cleanup on a root that has not used the temp directory yet`);
  assert.ok(existsSync(join(dir, '.ruu-tmp')), `${where}: cleanup goes through the temp directory helper, which creates it`);
}
const freshDir = () => mkdtempSync(join(root, 'fresh-'));
const writeBefore = (d) => { const f = join(d, 'b.ruu'); writeFileSync(f, BEFORE); return f; };

test('the interpreter: cleanup on an unused root answers 0, not an error', () => {
  const d = freshDir();
  const f = writeBefore(d);
  beforeAnswers(run([process.execPath, BIN, 'run', f], d), d, 'interpreter');
});

test('the js backend: the same', () => {
  const d = freshDir();
  const f = writeBefore(d);
  const out = join(d, 'js');
  const b = run([process.execPath, BIN, 'build', `--out=${out}`, f], d);
  assert.equal(b.status, 0, b.stderr);
  beforeAnswers(run([process.execPath, join(out, 'program.mjs')], d), d, 'js');
});

test('the native build: the same', { skip: !haveZig && 'no zig to build the native backend' }, () => {
  const d = freshDir();
  const f = writeBefore(d);
  const out = join(d, 'llvm');
  const b = run([process.execPath, BIN, 'build', '--backend=llvm', `--out=${out}`, f], d);
  assert.equal(b.status, 0, b.stderr);
  beforeAnswers(run([join(out, 'program')], d), d, 'llvm');
});

test('the wasm build: the same', { skip: !haveZig && 'no zig to build the wasm backend' }, () => {
  const d = freshDir();
  const f = writeBefore(d);
  const out = join(d, 'wasm');
  const b = run([process.execPath, BIN, 'build', '--backend=wasm', `--out=${out}`, f], d);
  assert.equal(b.status, 0, b.stderr);
  beforeAnswers(run([process.execPath, join(out, 'program.mjs')], d), d, 'wasm');
});
