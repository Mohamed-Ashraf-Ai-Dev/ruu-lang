// fs::entry_kind and fs::read_link: what a path is, without following it.
//
// The rule this file pins is the one that took three backends to get wrong: reporting a link is
// not following it. A link whose target is outside the sandbox root is still a link here, and the
// refusal belongs to the call that follows it, which is fs::read_text on the same path and is
// fs::outside_root on every backend. Two failures came out of that: a helper that only handled a
// path with a slash in it, so a bare name fell through to the whole-path resolver, and the same
// case again in the C. The probe root below has a bare name on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';

const root = mkdtempSync(join(tmpdir(), 'ruu-fslink-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const BIN = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const haveZig = getBackend('llvm').available().ok;

writeFileSync(join(root, 'f.txt'), 'hi');
mkdirSync(join(root, 'sub'));
symlinkSync('f.txt', join(root, 'lnk'));
symlinkSync('/etc/passwd', join(root, 'out'));
// A pair that points at each other: a cyclic chain must refuse, and refuse quickly, on every
// backend rather than hanging in a resolver.
symlinkSync('cyc2', join(root, 'cyc1'));
symlinkSync('cyc1', join(root, 'cyc2'));

const PROGRAM = `
fn main() {
  print(core::unwrap_or(fs::entry_kind("f.txt"), "err"));
  print(core::unwrap_or(fs::entry_kind("sub"), "err"));
  print(core::unwrap_or(fs::entry_kind("lnk"), "err"));
  print(core::unwrap_or(fs::entry_kind("out"), "err"));
  print(core::unwrap_or(fs::read_link("lnk"), "err"));
  print(core::unwrap_or(fs::read_link("out"), "err"));
  match fs::read_text("lnk") { Ok(t) => { print("read lnk [" + t + "]"); } Err(e) => { print("read lnk " + e.code); } }
  match fs::read_text("out") { Ok(_) => { print("read out ALLOWED"); } Err(e) => { print("read out " + e.code); } }
  match fs::read_text("cyc1") { Ok(_) => { print("cyc ALLOWED"); } Err(e) => { print("cyc " + e.code); } }
  print(core::unwrap_or(fs::entry_kind("cyc1"), "err"));
  match fs::entry_kind("nope") { Ok(k) => { print("nope " + k); } Err(e) => { print("nope " + e.code); } }
  match fs::read_link("f.txt") { Ok(t) => { print("link of a file [" + t + "]"); } Err(e) => { print("link of a file " + e.code); } }
}
`;
const src = join(root, 'link.ruu');
writeFileSync(src, PROGRAM);
const run = (argv) => spawnSync(argv[0], argv.slice(1), { cwd: root, encoding: 'utf8' });

const EXPECT = [
  'file',            // f.txt, a regular file
  'dir',             // sub
  'link',            // lnk, a link to f.txt: reported as a link, not as what it points at
  'link',            // out, a link to /etc/passwd: still a link, and the bare-name case
  'f.txt',           // read_link gives the target text as written, never resolved
  '/etc/passwd',     // and the same for a link that leaves the root
  'read lnk [hi]',   // following it is allowed when the target is inside the root
  'read out fs::outside_root', // following it is not, and that is where the refusal belongs
  'cyc fs::io',      // a cyclic link refuses, and the same code on every backend, rather than hanging
  'link',            // and it is still a link when you only ask what it is
  'nope fs::not_found',
  'link of a file fs::io', // not a link: the platform's own error, not an invented one
];

function answers(res, where) {
  assert.equal(res.status, 0, `${where}: ${res.stderr}`);
  const l = res.stdout.split('\n').filter((x) => x !== '');
  assert.deepEqual(l, EXPECT, where);
}

test('the interpreter: a link is a link, following it is the caller\'s problem', () => {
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

test('the wasm build: the same', { skip: !haveZig && 'no zig to build the wasm backend' }, () => {
  const out = join(root, 'wasm');
  const b = run([process.execPath, BIN, 'build', '--backend=wasm', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  answers(run([process.execPath, join(out, 'program.mjs')]), 'wasm');
});
