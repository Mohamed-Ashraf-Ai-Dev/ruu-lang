// files::list_meta and files::list_meta_follow: a directory listing a program can trust.
//
// Three things are pinned here that a hand-written listing gets wrong. The order is byte-wise on
// the UTF-8 bytes of the name, so the four backends agree; the pair below is one where UTF-8 byte
// order and UTF-16 code-unit order disagree, and the test asserts that a UTF-16 sort of the same
// names gives the other order, so the fixture cannot pass by accident. The name is the entry's own
// name, not a path, and the root is not in its own listing. A link is reported as a link until you
// ask for the following listing, and a link that leaves the sandbox root stays a link there too:
// the refusal belongs to the call that reads through it, not to the listing.
//
// The test goes through the Ruu-level API (files::), not the two fs:: natives underneath it,
// because the sort, the name rule and the follow rule are the functions' own contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';

const root = mkdtempSync(join(tmpdir(), 'ruu-fslist-'));
const srcDir = mkdtempSync(join(tmpdir(), 'ruu-fslist-src-'));
test.after(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(srcDir, { recursive: true, force: true });
});
const BIN = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const haveZig = getBackend('llvm').available().ok;

writeFileSync(join(root, 'a.txt'), 'hi');
mkdirSync(join(root, 'sub'));
writeFileSync(join(root, 'sub', 'inner.txt'), 'abc');
symlinkSync('a.txt', join(root, 'lnk.txt'));
symlinkSync('sub', join(root, 'lnkdir'));
symlinkSync('nowhere.txt', join(root, 'dangling'));
symlinkSync('/etc/passwd', join(root, 'out'));
// U+FFFD and U+10000: in UTF-8 the first bytes are 0xEF and 0xF0, so U+FFFD sorts first; in
// UTF-16 the units are 0xFFFD and a D800 surrogate pair, so U+10000 sorts first.
const REPL = 'z\ufffd.txt';
const ASTRAL = 'z\u{10000}.txt';
writeFileSync(join(root, REPL), 'x');
writeFileSync(join(root, ASTRAL), 'y');

const PROGRAM = `
import files;

fn show(tag: string, es: Vec<files::Entry>) {
  print(tag + " count " + to_string(es.len()));
  var i: uint64 = 0;
  while i < es.len() {
    let e = es[i];
    if e.kind == "file" {
      print(tag + " " + e.name + " " + e.kind + " " + to_string(e.size));
    } else {
      print(tag + " " + e.name + " " + e.kind);
    }
    i = i + 1;
  }
}

fn main() {
  show("plain", files::list_meta("."));
  show("follow", files::list_meta_follow("."));
  show("sub", files::list_meta("sub"));
  show("missing", files::list_meta("nope"));
}
`;
const src = join(srcDir, 'list_meta.ruu');
writeFileSync(src, PROGRAM);
const run = (argv) => spawnSync(argv[0], argv.slice(1), { cwd: root, encoding: 'utf8' });

// The expected order, derived from the directory itself with a byte comparator, not typed out.
const names = readdirSync(root);
const byBytes = [...names].sort((a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')));
const byUtf16 = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

test('the fixture discriminates: the two orders disagree on this directory', () => {
  assert.notDeepEqual(byBytes, byUtf16, 'pick names whose UTF-8 and UTF-16 orders differ');
  assert.ok(byBytes.indexOf(REPL) < byBytes.indexOf(ASTRAL), 'U+FFFD before U+10000 in bytes');
  assert.ok(byUtf16.indexOf(ASTRAL) < byUtf16.indexOf(REPL), 'and the other way in UTF-16');
});

function answers(res, where) {
  assert.equal(res.status, 0, `${where}: ${res.stderr}`);
  const lines = res.stdout.split('\n').filter((x) => x !== '');
  const plain = [];
  const follow = [];
  const sub = [];
  let section = plain;
  for (const l of lines) {
    if (l.startsWith('plain count')) { assert.equal(l, `plain count ${byBytes.length}`, where); continue; }
    if (l.startsWith('follow count')) { assert.equal(l, `follow count ${byBytes.length}`, where); section = follow; continue; }
    if (l.startsWith('sub count')) { assert.equal(l, 'sub count 1', where); section = sub; continue; }
    if (l === 'missing count 0') { section = []; continue; }
    section.push(l);
  }
  assert.deepEqual(plain.map((l) => l.split(' ')[1]), byBytes, `${where}: byte order, root excluded`);
  assert.deepEqual(follow.map((l) => l.split(' ')[1]), byBytes, `${where}: same order when following`);
  assert.deepEqual(sub, ['sub inner.txt file 3'], where);
  const find = (rows, name) => {
    const row = rows.find((l) => l.split(' ')[1] === name);
    assert.ok(row, `${where}: ${name} is missing from the listing`);
    return row.split(' ');
  };
  assert.deepEqual(find(plain, 'a.txt'), ['plain', 'a.txt', 'file', '2'], where);
  assert.deepEqual(find(plain, 'sub'), ['plain', 'sub', 'dir'], where);
  // Without following: a link is a link, whatever it points at.
  assert.deepEqual(find(plain, 'lnk.txt'), ['plain', 'lnk.txt', 'link'], where);
  assert.deepEqual(find(plain, 'lnkdir'), ['plain', 'lnkdir', 'link'], where);
  assert.deepEqual(find(plain, 'dangling'), ['plain', 'dangling', 'link'], where);
  assert.deepEqual(find(plain, 'out'), ['plain', 'out', 'link'], where);
  // Following: the two that point inside resolve, the dangling one and the one out of the root
  // stay links, and nothing tried to read through the one that leaves the sandbox.
  assert.deepEqual(find(follow, 'lnk.txt'), ['follow', 'lnk.txt', 'file', '2'], where);
  assert.deepEqual(find(follow, 'lnkdir'), ['follow', 'lnkdir', 'dir'], where);
  assert.deepEqual(find(follow, 'dangling'), ['follow', 'dangling', 'link'], where);
  assert.deepEqual(find(follow, 'out'), ['follow', 'out', 'link'], where);
  // The name is the entry's own name, never a path.
  for (const l of [...plain, ...follow, ...sub]) assert.ok(!l.split(' ')[1].includes('/'), `${where}: ${l}`);
  // The pinned pair, stated as the order itself rather than only inside the derived list.
  const at = (rows, name) => rows.findIndex((l) => l.split(' ')[1] === name);
  assert.ok(at(plain, REPL) < at(plain, ASTRAL), `${where}: U+FFFD before U+10000, the byte order, not UTF-16`);
}

test('the interpreter: byte order, own names, links until you ask', () => {
  answers(run([process.execPath, BIN, 'run', src]), 'interpreter');
});

test('the js backend: the same, and it is where UTF-16 order would have shown up', () => {
  const out = join(srcDir, 'js');
  const b = run([process.execPath, BIN, 'build', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  answers(run([process.execPath, join(out, 'program.mjs')]), 'js');
});

test('the native build: the same', { skip: !haveZig && 'no zig to build the native backend' }, () => {
  const out = join(srcDir, 'llvm');
  const b = run([process.execPath, BIN, 'build', '--backend=llvm', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  answers(run([join(out, 'program')]), 'llvm');
});

test('the wasm build: the same, links out of the sandbox included', { skip: !haveZig && 'no zig to build the wasm backend' }, () => {
  const out = join(srcDir, 'wasm');
  const b = run([process.execPath, BIN, 'build', '--backend=wasm', `--out=${out}`, src]);
  assert.equal(b.status, 0, b.stderr);
  answers(run([process.execPath, join(out, 'program.mjs')]), 'wasm');
});
