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
import { mkdtempSync, writeFileSync, rmSync, existsSync, realpathSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';

const root = mkdtempSync(join(tmpdir(), 'ruu-fstemp-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const BIN = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const haveZig = getBackend('llvm').available().ok;
const rootReal = realpathSync(root);
const TEMP = `${rootReal}/.ruu-tmp`;

const PROGRAM = `
fn main() {
  let d = core::unwrap_or(fs::temp_dir(), "");
  print("dir [" + d + "]");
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

const run = (argv) => spawnSync(argv[0], argv.slice(1), { cwd: root, encoding: 'utf8' });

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
  assert.equal(l[5], 'escape fs::outside_root', `${where}: the temp directory must not be a way out of the root`);
  assert.equal(l[6], 'slash std::bad_arg', where);
  assert.equal(l.length, 7, `${where}: ${JSON.stringify(res.stdout)}`);
  // Nothing deleted behind the program's back: both files are still there now that it has exited.
  const f1 = l[1].slice('file1 ['.length, -1);
  const f2 = l[4].slice('file2 ['.length, -1);
  assert.ok(existsSync(f1), `${where}: the program's temp file was deleted for it`);
  assert.ok(existsSync(f2), `${where}: the program's second temp file was deleted for it`);
  assert.equal(readFileSync(f1, 'utf8'), 'hi', where);
}

test('the interpreter: temp inside the root, a file that survives, no way out', () => {
  answers(run([process.execPath, BIN, 'run', src]), 'interpreter');
});

test('the js backend: the same', () => {
  const out = join(root, 'js');
  const b = run([process.execPath, BIN, 'build', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  answers(run([process.execPath, join(out, 'program.mjs')]), 'js');
});

test('the native build: the same', { skip: !haveZig && 'no zig to build the native backend' }, () => {
  const out = join(root, 'llvm');
  const b = run([process.execPath, BIN, 'build', '--backend=llvm', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  answers(run([join(out, 'program')]), 'llvm');
});

test('the wasm build: the same, or the difference named', { skip: !haveZig && 'no zig to build the wasm backend' }, () => {
  const out = join(root, 'wasm');
  const b = run([process.execPath, BIN, 'build', '--backend=wasm', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  answers(run([process.execPath, join(out, 'program.mjs')]), 'wasm');
});
