import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { ROOT, RUU, HAVE_ZIG, tmp, clean, interp } from './_fourway.js';
import { skipWithoutZig } from './helpers/toolchain.js';

// `ruu build --backend=wasm` links with -s unless --mode=debug: no DWARF and no name section.
// Before this, 1.57 MB of a 1.59 MB hello world and of a 1.71 MB game were debug info.
// These tests check the sections of the files and that behaviour (stdout, stderr, exit code, the
// located trap) is the same stripped, unstripped and in the interpreter. They do not test -Os.
const dir = tmp();
test.after(() => clean(dir));
const skip = skipWithoutZig();
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 180000, cwd: ROOT, ...opts });
const HELLO = join(dir, 'hello.ruu');
writeFileSync(HELLO, 'fn main() { print("hello"); }\n');
const TRAP = join(ROOT, 'tests', 'game', 'wasm_trap.ruu');

// names of the custom sections and the sizes of all sections of a wasm file
function sections(file) {
  const b = readFileSync(file);
  let i = 8;
  const leb = () => { let r = 0, s = 0; for (;;) { const c = b[i++]; r |= (c & 0x7f) << s; s += 7; if (!(c & 0x80)) return r; } };
  const out = [];
  while (i < b.length) {
    const id = b[i++]; const n = leb(); const st = i;
    let name = String(id);
    if (id === 0) { const l = leb(); name = b.subarray(i, i + l).toString(); }
    out.push({ id, name, size: n });
    i = st + n;
  }
  return out;
}

// node prints a WASI ExperimentalWarning with its pid on stderr; that is not program output
function realStderr(s) {
  return s.split('\n').filter((l) => !/\(node:\d+\) ExperimentalWarning/.test(l) && !/--trace-warnings/.test(l)).join('\n');
}

function build(src, name, extra = []) {
  const out = join(dir, name);
  const b = sh(process.execPath, [RUU, 'build', '--backend=wasm', `--out=${out}`, ...extra, src]);
  assert.equal(b.status, 0, b.stderr);
  const wasm = join(out, 'program.wasm');
  const r = sh(process.execPath, [join(out, 'program.mjs')]);
  return { wasm, out: r.stdout, err: r.stderr, status: r.status, stderr: b.stderr, stdout: b.stdout };
}

test('default wasm build has no debug sections and no name section', { skip }, () => {
  const d = build(HELLO, 'hello-default');
  const names = sections(d.wasm).map((s) => s.name);
  assert.ok(names.includes('10'), 'has a code section (id 10)');
  assert.deepEqual(names.filter((n) => n.startsWith('.debug') || n === 'name'), []);
  const size = readFileSync(d.wasm).length;
  assert.ok(size < 100000, `hello wasm is ${size} bytes`);
  assert.equal(d.out, 'hello\n');
});

test('--mode=release is stripped too, with no note about ignored flags', { skip }, () => {
  const d = build(HELLO, 'hello-release', ['--mode=release']);
  assert.deepEqual(sections(d.wasm).map((s) => s.name).filter((n) => n.startsWith('.debug') || n === 'name'), []);
  assert.doesNotMatch(d.stderr, /ignores them/);
});

test('--mode=debug keeps the debug sections and the function names', { skip }, () => {
  const d = build(HELLO, 'hello-debug', ['--mode=debug']);
  const names = sections(d.wasm).map((s) => s.name);
  for (const n of ['.debug_info', '.debug_line', 'name']) assert.ok(names.includes(n), `${n} present`);
  assert.ok(readFileSync(d.wasm).length > 1000000);
  assert.doesNotMatch(d.stderr, /ignores them/);
  assert.equal(d.out, 'hello\n');
});

test('behaviour is identical stripped, unstripped and interpreted: output, located trap, exit code', { skip }, () => {
  const want = interp(TRAP);
  assert.notEqual(want.status, 0);
  assert.match(want.out, /^before\n1\n2\n3\n/);
  const a = build(TRAP, 'trap-default');
  const b = build(TRAP, 'trap-debug', ['--mode=debug']);
  assert.equal(a.out, want.out);
  assert.equal(b.out, want.out);
  assert.equal(a.status, b.status);
  assert.equal(realStderr(a.err), realStderr(b.err), 'stderr (the trap message) is the same stripped and unstripped');
  assert.match(a.err, /\d+:\d+/, 'the trap names a source position');
});

test('the html target is stripped as well', { skip }, () => {
  const out = join(dir, 'html');
  const b = sh(process.execPath, [RUU, 'build', '--backend=wasm', '--target=html', `--out=${out}`, HELLO]);
  assert.equal(b.status, 0, b.stderr);
  const html = readFileSync(join(out, 'program.html'), 'utf8');
  const m = html.match(/const WASM_B64\s*=\s*"([A-Za-z0-9+/=]+)"/);
  assert.ok(m);
  const f = join(dir, 'html.wasm');
  writeFileSync(f, Buffer.from(m[1], 'base64'));
  assert.deepEqual(sections(f).map((s) => s.name).filter((n) => n.startsWith('.debug') || n === 'name'), []);
  assert.ok(html.length < 200000, `html is ${html.length} bytes`);
});
