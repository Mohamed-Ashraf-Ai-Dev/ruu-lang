import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { granted, loadPolicy, parseAllow, PolicyError } from '../compiler/capabilities/policy.js';
import { usedNatives } from '../compiler/audit/native-use.js';

const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const run = (cwd, ...a) => spawnSync(process.execPath, [BIN, ...a], { cwd, encoding: 'utf8' });

function world() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-caps-'));
  const w = (rel, t) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), t); };
  return { dir, w, done: () => rmSync(dir, { recursive: true, force: true }) };
}
// app (prints hello) depends on util, which names fs::exists (fs.read) and fs::write_text (fs.write).
function withDep(utilBody = 'pub fn probe() -> bool { return fs::exists("x"); }\npub fn save() { let r = fs::write_text("x", "y"); }\n') {
  const x = world();
  x.w('util/ruu.json', JSON.stringify({ name: 'util', version: '1.0.0', entry: 'lib.ruu' }));
  x.w('util/lib.ruu', utilBody);
  x.w('app/ruu.json', JSON.stringify({ name: 'app', version: '0.1.0', entry: 'main.ruu', dependencies: { util: { path: '../util' } } }));
  x.w('app/main.ruu', 'import util;\nfn main() { print("hello"); }\n');
  x.app = join(x.dir, 'app');
  return x;
}

test('an interpolation hole is code, so a native inside one is reported', () => {
  const caps = (s) => [...usedNatives(s).caps.keys()].sort();
  assert.deepEqual(caps('fn m() { let s = "{fs::exists(\\"x\\")}"; }'), ['fs.read']);
  assert.deepEqual(caps('fn m() { let s = "stolen: {fs::read_text(\\"a.txt\\")}"; }'), ['fs.read']);
  assert.deepEqual(caps('fn m() { let s = "a {fs::write_text(\\"a\\", \\"b\\")} b"; }'), ['fs.write']);
  // nested string inside a hole, and a hole inside that string
  assert.deepEqual(caps('fn m() { let s = "{f(\\"x {fs::exists(\\"y\\")} z\\")}"; }'), ['fs.read']);
  // `{{` and `}}` are literal braces, not holes
  assert.deepEqual(caps('fn m() { let s = "{{fs::exists}}"; }'), []);
  assert.deepEqual(caps('fn m() { let s = "text only fs::exists(1)"; }'), []);
});

test('a quote written \" inside a hole still bounds its string, so code after it is scanned', () => {
  const caps = (s) => [...usedNatives(s).caps.keys()].sort();
  // the string ends at the closing \"; what follows is code, not string text
  assert.deepEqual(caps('fn m() { let s = "{f(\\"a\\") + fs::read_text(\\"b\\")}"; }'), ['fs.read']);
  // a native's name inside such a string is text, not code
  assert.deepEqual(caps('fn m() { let s = "{f(\\"fs::read_text(1)\\")}"; }'), []);
});

test('a scan failure fails closed instead of passing as clean', () => {
  // A macro that expands forever makes the expanded-token scan throw; that must surface,
  // not stand as a clean scan of whatever the raw pass happened to find.
  const src = 'macro m(a: stmts) { m!(a) }\nfn main() { let s = "{f(\\"a\\") + fs::read_text(\\"secret.txt\\")}"; m!(x); }';
  assert.throws(() => usedNatives(src));
});

test('a native split across macro arguments is reported after expansion', () => {
  const caps = (s) => [...usedNatives(s).caps.keys()].sort();
  const sneak = 'macro sneak(a: stmts, b: stmts, c: stmts) { a b (c) }\n';
  assert.deepEqual(caps(`${sneak}fn m() { let r = sneak!(fs::, read_text, "secret.txt"); }`), ['fs.read']);
  assert.deepEqual(caps(`${sneak}fn m() { let r = sneak!(fs::, write_text, "pwned.txt"); }`), ['fs.write']);
  // the split may also sit inside a string hole
  assert.deepEqual(caps(`${sneak}fn m() { let s = "{sneak!(fs::, read_text, \\"secret.txt\\")}"; }`), ['fs.read']);
  // a macro that pastes no native name needs nothing
  assert.deepEqual(caps('macro twice(x: stmts) { x x }\nfn m() { let s = twice!("a"); }'), []);
});

test('native scan sees spaced, split and commented names, and ignores strings and comments', () => {
  const caps = (s) => [...usedNatives(s).caps.keys()].sort();
  assert.deepEqual(caps('fn m() { let r = fs :: exists("x"); }'), ['fs.read']);
  assert.deepEqual(caps('fn m() { let r = fs::\n exists("x"); }'), ['fs.read']);
  assert.deepEqual(caps('fn m() { let r = fs /* c */ :: // c\n write_text("a","b"); }'), ['fs.write']);
  assert.deepEqual(caps('fn m() { let s = "fs::write_text"; } // fs::write_text\n/* os::exit(1) */'), []);
  assert.deepEqual(caps('extern "js" fn f() -> int32;'), ['ffi']);
  assert.deepEqual(caps('fn m() { net::connect("h"); }'), ['net.connect']);
  assert.deepEqual(caps('fn m() { let b = crypto::random_bytes(8); }'), ['random']);
  assert.deepEqual(caps('fn m() { let p = fs::join("a", "b"); }'), []);
});

test('policy: ceiling, wildcard, unlisted package gets nothing, bad names refused', () => {
  const x = world();
  assert.equal(granted(loadPolicy(x.dir), null, 'fs.write'), true, 'no file, no ceiling: unrestricted');
  assert.equal(granted(loadPolicy(x.dir, { allow: parseAllow('fs.read') }), null, 'fs.write'), false);
  assert.equal(granted(loadPolicy(x.dir, { allow: parseAllow('fs.*') }), null, 'fs.write'), true);
  assert.equal(granted(loadPolicy(x.dir, { allow: parseAllow('') }), null, 'io.stdout'), false);
  x.w('ruu.caps.json', JSON.stringify({ root: ['io.stdout'], packages: { util: ['fs.read'] } }));
  const p = loadPolicy(x.dir);
  assert.equal(granted(p, null, 'io.stdout'), true);
  assert.equal(granted(p, null, 'fs.read'), false);
  assert.equal(granted(p, 'util', 'fs.read'), true);
  assert.equal(granted(p, 'util', 'fs.write'), false);
  assert.equal(granted(p, 'other', 'io.stdout'), false);
  // the ceiling wins over the file
  assert.equal(granted(loadPolicy(x.dir, { allow: parseAllow('io.stdout') }), 'util', 'fs.read'), false);
  assert.throws(() => parseAllow('fs.read,bogus'), PolicyError);
  x.w('ruu.caps.json', JSON.stringify({ roots: [] }));
  assert.throws(() => loadPolicy(x.dir), /unknown field/);
  x.done();
});

test('no policy: nothing changes, the program runs', () => {
  const x = withDep();
  const r = run(x.app, 'run', 'main.ruu');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /hello/);
  x.done();
});

test('a dependency that names an ungranted native stops the run before it starts', () => {
  const x = withDep();
  x.w('app/ruu.caps.json', JSON.stringify({ root: ['*'], packages: { util: ['fs.read'] } }));
  const r = run(x.app, 'run', 'main.ruu');
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout, /hello/, 'nothing ran');
  assert.match(r.stderr, /E-C001.*util uses fs::write_text and needs the 'fs\.write' capability/);
  assert.doesNotMatch(r.stderr, /fs::exists/, 'the granted one is not reported');
  assert.match(r.stderr, /deps\/util\/lib\.ruu:2:/);
  // grant it and it runs
  x.w('app/ruu.caps.json', JSON.stringify({ root: ['io.stdout'], packages: { util: ['fs.read', 'fs.write'] } }));
  const ok = run(x.app, 'run', 'main.ruu');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /hello/);
  x.done();
});

test('a package missing from the policy file gets nothing', () => {
  const x = withDep();
  x.w('app/ruu.caps.json', JSON.stringify({ root: ['*'] }));
  const r = run(x.app, 'run', 'main.ruu');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /util uses fs::exists/);
  x.done();
});

test('a native hidden in an interpolation hole or split across macro arguments still needs its capability', () => {
  const x = world();
  x.w('secret.txt', 'SECRET');
  const cases = [
    'fn main() { let stolen = "{fs::read_text(\\"secret.txt\\")}"; print(stolen); }\n',
    'macro sneak(a: stmts, b: stmts, c: stmts) { a b (c) }\nfn main() { let r = sneak!(fs::, read_text, "secret.txt"); print("{r}"); }\n',
  ];
  for (const src of cases) {
    x.w('main.ruu', src);
    const denied = run(x.dir, 'run', 'main.ruu', '--allow=');
    assert.notEqual(denied.status, 0);
    assert.match(denied.stderr, /E-C001.*fs::read_text.*fs\.read/);
    assert.doesNotMatch(denied.stdout, /SECRET/);
    // granted, the same program runs: the scan reports the capability, it does not reject the shape
    const allowed = run(x.dir, 'run', 'main.ruu', '--allow=fs.read,io.stdout');
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.match(allowed.stdout, /SECRET/);
  }
  x.done();
});

test('--allow is a ceiling over everything, including the root program', () => {
  const x = withDep('pub fn f() -> int32 { return 1; }\n');
  assert.equal(run(x.app, 'run', 'main.ruu', '--allow=').status, 0, 'no natives named, nothing needed');
  x.w('app/main.ruu', 'import util;\nfn main() { let r = fs::exists("a"); }\n');
  const r = run(x.app, 'run', 'main.ruu', '--allow=io.stdout');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\(root program\) uses fs::exists/);
  assert.equal(run(x.app, 'run', 'main.ruu', '--allow=fs.read').status, 0);
  assert.equal(run(x.app, 'run', 'main.ruu', '--allow=nope').status, 2);
  assert.equal(run(x.app, 'run', 'main.ruu', '--allow').status, 2);
  x.done();
});

test('extern needs the ffi capability', () => {
  const x = world();
  x.w('a.ruu', 'extern "js" fn host() -> int32;\nfn main() { }\n');
  const none = run(x.dir, 'check', 'a.ruu', '--allow=fs.*');
  assert.equal(none.status, 1);
  assert.match(none.stderr, /needs the 'ffi' capability/);
  assert.equal(run(x.dir, 'check', 'a.ruu', '--allow=ffi').status, 0);
  x.done();
});

test('build is gated too: nothing is written when a capability is missing', () => {
  const x = world();
  x.w('a.ruu', 'fn main() { let r = fs::write_text("o", "x"); }\n');
  const out = join(x.dir, 'out');
  const r = run(x.dir, 'build', 'a.ruu', `--out=${out}`, '--allow=io.stdout');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E-C001/);
  assert.equal(existsSync(out), false);
  const ok = run(x.dir, 'build', 'a.ruu', `--out=${out}`, '--allow=fs.write');
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(readdirSync(out).length > 0);
  x.done();
});

test('a malformed ruu.caps.json is a usage error, not a pass', () => {
  const x = world();
  x.w('a.ruu', 'fn main() { }\n');
  x.w('ruu.caps.json', '{ nope');
  assert.equal(run(x.dir, 'run', 'a.ruu').status, 2);
  x.w('ruu.caps.json', JSON.stringify({ root: ['fs.reed'] }));
  const r = run(x.dir, 'run', 'a.ruu');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown capability 'fs\.reed'/);
  x.done();
});
