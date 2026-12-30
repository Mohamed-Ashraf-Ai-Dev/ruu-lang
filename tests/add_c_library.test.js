// `ruu add --c`: one command that binds an existing C library - resolve the archive, prove every
// symbol is exported, write the module, wire the manifest - so a project builds with no flags.
//
// The library is compiled here, from C written here, with the same zig the compiler uses. Nothing
// in this file depends on a system library being installed: a test that needs zlib is a test that
// skips on the runner that matters, and a skip that reports as ok is worse than no test.
//
// Five cases: the happy path (and it asserts the VALUE, not that the program ran), the module the
// command writes, and the three refusals - a library that does not exist, a symbol the archive does
// not export, and a shared object - because the refusals are the half a person actually reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const skip = ZIG ? false : 'needs RUU_ZIG and the llvm backend';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-add-c-'));
const cache = join(dir, 'cache');
test.after(() => rmSync(dir, { recursive: true, force: true }));

// One small C library, compiled in the test: two functions, one of them returning a string, so the
// binding covers both shapes a first binding has.
const LIB_C = [
  'int triple(int x) { return x * 3; }',
  'const char* greeting(void) { return "hello from C"; }',
  // A buffer parameter: this is the shape that made a pub extern "C" in a module an internal
  // compiler error (the type walk did not know bytes(len)), so a binding without one would let the
  // command's test pass while the thing it depends on is broken.
  'int first_byte(const char* p, int n) { return n > 0 ? (unsigned char)p[0] : -1; }',
  '',
].join('\n');

// The archive, built with the same zig the compiler links with. `zig cc -c` then `zig ar rcs`: no
// system ar, no system libc in the archive, nothing to be missing on a runner.
function archive() {
  const a = join(dir, 'libtriple.a');
  if (existsSync(a)) return a;
  const src = join(dir, 'triple.c');
  writeFileSync(src, LIB_C);
  const cc = spawnSync(ZIG, ['cc', '-c', src, '-o', join(dir, 'triple.o')], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `zig cc -c: ${cc.stderr}`);
  const ar = spawnSync(ZIG, ['ar', 'rcs', a, join(dir, 'triple.o')], { encoding: 'utf8' });
  assert.equal(ar.status, 0, `zig ar rcs: ${ar.stderr}`);
  assert.ok(existsSync(a), 'the archive exists');
  return a;
}

function project(name, files = {}) {
  const p = join(dir, name);
  mkdirSync(p, { recursive: true });
  for (const [f, body] of Object.entries(files)) writeFileSync(join(p, f), body);
  writeFileSync(join(p, 'ruu.json'), JSON.stringify({ name: name.replace(/[^A-Za-z0-9_]/g, '_'), version: '1.0.0', entry: 'main.ruu' }, null, 2));
  return p;
}

const add = (p, args) => spawnSync(process.execPath, [cli, 'add', ...args], {
  cwd: p, encoding: 'utf8', timeout: 120000,
  env: { ...process.env, RUU_ZIG: ZIG, RUU_CACHE_DIR: cache },
});

const BINDING = [
  '# what this program uses of the library',
  'triple: int64(x: int64)',
  'greeting: borrowed string()',
  'first_byte: int32(buf: bytes(len), len: int32)',
  '',
].join('\n');

const MAIN = [
  'import triple;',
  'fn main() {',
  '  unsafe {',
  '    print(to_string(triple::triple(14)));',
  '    print(triple::greeting());',
  '    let abc = binary::from_utf8("abc");',
  '    print(to_string(triple::first_byte(abc, 3)));',
  '  }',
  '}',
  '',
].join('\n');

test('one command binds a C library, and the build needs no --link afterwards', { skip }, () => {
  const p = project('happy', { 'main.ruu': MAIN, 'lib.binding': BINDING });
  const a = archive();
  const r = add(p, [`--c=${a}`, '--symbols=lib.binding']);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /bound 3 symbols/, r.stdout);
  assert.match(r.stdout, /every symbol is exported by the archive/, r.stdout);

  // The module is the module a person would have written: one pub extern "C" per symbol, in the
  // spellings docs/C_ABI.md documents.
  const mod = readFileSync(join(p, 'c', 'triple', 'mod.ruu'), 'utf8');
  assert.match(mod, /pub extern "C" fn triple\(x: int64\) -> int64;/, mod);
  assert.match(mod, /pub extern "C" fn greeting\(\) -> borrowed string;/, mod);
  assert.match(mod, /pub extern "C" fn first_byte\(buf: bytes\(len\), len: int32\) -> int32;/, mod);

  // The manifest carries both halves, so the next build needs nothing on the command line.
  const manifest = JSON.parse(readFileSync(join(p, 'ruu.json'), 'utf8'));
  assert.deepEqual(manifest.modules, ['c']);
  assert.deepEqual(manifest.link, [a]);

  // No --link here on purpose: this is the flag a person had to remember, and forgetting it is the
  // failure the command exists to remove.
  const b = spawnSync(process.execPath, [cli, 'build', 'main.ruu', '--backend=llvm', `--out=${join(p, 'out')}`], {
    cwd: p, encoding: 'utf8', timeout: 180000,
    env: { ...process.env, RUU_ZIG: ZIG, RUU_CACHE_DIR: cache },
  });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  assert.match(b.stdout, /linked C libraries .*libtriple\.a/, b.stdout);

  // THE VALUE, NOT THE EXIT CODE, and the three values are three different shapes of proof: 42 is
  // an arithmetic result (14 * 3, so a wrong argument or a wrong symbol shows), "hello from C" is a
  // pointer to a string the C side owns (so the borrowed-string rule is exercised), and 97 is the
  // first byte of "abc" through a buffer with an explicit length (so bytes(len) is exercised). A
  // binding that got any one of them wrong prints something else and exits 0, which is exactly what
  // an "assert it ran" test would have accepted.
  const run = spawnSync(join(p, 'out', 'program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, '42\nhello from C\n97\n');
});

test('the command is idempotent: a second run does not duplicate the manifest entries', { skip }, () => {
  const p = project('twice', { 'main.ruu': MAIN, 'lib.binding': BINDING });
  const a = archive();
  assert.equal(add(p, [`--c=${a}`, '--symbols=lib.binding']).status, 0);
  assert.equal(add(p, [`--c=${a}`, '--symbols=lib.binding']).status, 0);
  const manifest = JSON.parse(readFileSync(join(p, 'ruu.json'), 'utf8'));
  assert.deepEqual(manifest.modules, ['c']);
  assert.deepEqual(manifest.link, [a]);
});

test('a library that is not there is refused by name, with the paths it looked in', { skip }, () => {
  const p = project('missing-lib', { 'main.ruu': MAIN, 'lib.binding': BINDING });
  const r = add(p, ['--c=nosuchlibxyz', '--symbols=lib.binding']);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /no C library named 'nosuchlibxyz' was found/, r.stderr);
  assert.match(r.stderr, /looked for libnosuchlibxyz\.a in: /, r.stderr);
  assert.ok(!existsSync(join(p, 'c')), 'nothing was written');
});

test('a symbol the archive does not export is refused by name, with the count it did find', { skip }, () => {
  const p = project('missing-symbol', {
    'main.ruu': MAIN,
    'lib.binding': 'triple: int64(x: int64)\nnot_in_the_library: unit()\n',
  });
  const r = add(p, [`--c=${archive()}`, '--symbols=lib.binding']);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /does not export this symbol: not_in_the_library/, r.stderr);
  assert.match(r.stderr, /the archive defines \d+ symbols; 'nm -g --defined-only /, r.stderr);
  assert.ok(!existsSync(join(p, 'c')), 'nothing was written');
});

test('a shared object is refused, and the refusal says what to do instead', { skip }, () => {
  const p = project('shared', { 'main.ruu': MAIN, 'lib.binding': BINDING });
  const so = join(dir, 'libfake.so');
  writeFileSync(so, 'not really a shared object, but the name is what the command refuses on');
  const r = add(p, [`--c=${so}`, '--symbols=lib.binding']);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /is a shared object, and a build links an archive statically/, r.stderr);
  assert.match(r.stderr, /ffi::open\(path\)/, r.stderr);
  assert.ok(!existsSync(join(p, 'c')), 'nothing was written');
});
