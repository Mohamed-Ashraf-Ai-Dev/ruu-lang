import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

// THE SET OF DOORS IS THE ASSERTION. S2.7 says a string is UTF-8 text and holds no U+0000, and it
// says that a bytes-to-string conversion returns an Err carrying std::nul_in_string. A rule is only
// as good as its coverage: this file names every place a byte sequence can become a string and
// fails when one is added, dropped or reworded. The count is fifteen - fourteen conversions that
// carry std::nul_in_string, plus the string literal, which is refused before any backend runs and
// therefore carries the frontend code E0400 instead.
//
// The rule's sentence lives in ONE constant per tree (std/values.js for the interpreter and the js
// backend, compiler/backend/runtime.js for the second copy, compiler/backend/llvm.js for the C
// side) and every door reads it from there, so no door can drift into its own wording.
const root = process.cwd();
const read = (p) => readFileSync(join(root, p), 'utf8');

// (1) Every door, by file and by the label the message starts with. These are the fourteen.
const DOORS = [
  ['std/binary.js', "nulRefusal('binary::to_utf8'"],
  ['std/filesystem.js', "nulRefusal('fs::read_text'"],
  ['std/network.js', "nulRefusal('net reply body'"],
  ['std/registry.js', "nulRefusal('stdin'"],
  ['compiler/backend/runtime.js', "nulRefusal('binary::to_utf8'"],
  ['compiler/backend/runtime.js', "nulRefusal('fs::read_text'"],
  ['compiler/backend/runtime.js', "nulRefusal('net reply body'"],
  ['compiler/backend/llvm.js', '"std::nul_in_string", "binary::to_utf8: " RUU_NUL_IN_STRING'],
  ['compiler/backend/llvm.js', '"std::nul_in_string", "fs::read_text: " RUU_NUL_IN_STRING'],
  ['compiler/backend/llvm.js', '"std::nul_in_string", "net reply body: " RUU_NUL_IN_STRING'],
  ['compiler/backend/llvm.js', '"std::nul_in_string", "net message: " RUU_NUL_IN_STRING'],
  ['compiler/backend/llvm.js', '"std::nul_in_string", "io::read_line: " RUU_NUL_IN_STRING'],
  ['compiler/backend/llvm.js', '"std::nul_in_string", "io::read_all: " RUU_NUL_IN_STRING'],
  ['compiler/backend/llvm.js', '"std::nul_in_string: a C callback string: " RUU_NUL_IN_STRING'],
];

test('the fourteen conversions are all there, each with the shared sentence', () => {
  for (const [file, needle] of DOORS) {
    assert.ok(read(file).includes(needle), `${file} no longer carries ${needle}`);
  }
  assert.equal(DOORS.length, 14);
});

// (2) Nothing else carries the code. If a fifteenth conversion appears, this count moves and the
// row above has to grow a line; if a door loses its refusal, the count drops.
test('the code appears at exactly the doors and in exactly the three shared definitions', () => {
  const code = 'std::nul_in_string';
  const count = (p) => read(p).split(code).length - 1;
  // A CENSUS OVER SOURCE TEXT HAS TO KNOW WHAT IS CODE AND WHAT IS PROSE. The four assertions below
  // say "this file must not carry its own literal", and a comment explaining the rule is not a door:
  // the patch that put the NUL check after the UTF-8 decode explained itself in a comment that named
  // the code, and this test counted the comment as a door and went red on the code it was protecting.
  // Stripping comments before counting leaves every count above untouched - the comment in
  // std/values.js is still counted by `count` - and makes the four "must be zero" assertions about
  // code rather than about text. The alternative, rewording prose so a search stops seeing it, makes
  // the census greener and the code no better, and visits the same wall on the next comment.
  const codeOnly = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const countCode = (p) => codeOnly(p).split(code).length - 1;
  assert.equal(count('compiler/backend/llvm.js'), 7, 'seven C doors, all naming the code once');
  assert.equal(count('compiler/backend/runtime.js'), 1, 'the runtime helper, and no door re-typing it');
  assert.equal(count('std/values.js'), 2, 'the std helper and the comment that names it');
  for (const p of ['std/binary.js', 'std/filesystem.js', 'std/network.js', 'std/registry.js']) {
    assert.equal(countCode(p), 0, `${p} must go through nulRefusal, not carry its own literal in code`);
  }
  // The whole tree, so a new file cannot slip a door in beside these.
  const tree = ['std/values.js', 'compiler/backend/runtime.js', 'compiler/backend/llvm.js']
    .reduce((n, p) => n + count(p), 0)
    + ['std/binary.js', 'std/filesystem.js', 'std/network.js', 'std/registry.js']
      .reduce((n, p) => n + countCode(p), 0);
  assert.equal(tree, 10, 'seven C doors + the two JS helpers + the comment that names the code');
});

test('the label set is exactly the eight doors, and no label names a backend', () => {
  const labels = new Set();
  for (const p of ['std/binary.js', 'std/filesystem.js', 'std/network.js', 'std/registry.js', 'compiler/backend/runtime.js']) {
    for (const m of read(p).matchAll(/nulRefusal\('([^']+)'/g)) labels.add(m[1]);
  }
  for (const m of read('compiler/backend/llvm.js').matchAll(/"std::nul_in_string", "([A-Za-z:_ ]+): "/g)) labels.add(m[1]);
  for (const m of read('compiler/backend/llvm.js').matchAll(/"std::nul_in_string: ([A-Za-z:_ ]+): "/g)) labels.add(m[1]);
  assert.deepEqual([...labels].sort(), [
    'a C callback string', 'binary::to_utf8', 'fs::read_text', 'io::read_all', 'io::read_line',
    'net message', 'net reply body', 'stdin',
  ]);
  // The sentence is the same everywhere it is written out, so no door can say something different.
  const sentence = 'a string is UTF-8 text and holds no U+0000; bytes is the type that can hold one';
  for (const p of ['std/values.js', 'compiler/backend/runtime.js', 'compiler/backend/llvm.js']) {
    assert.ok(read(p).includes(sentence), `${p} must carry the one sentence verbatim`);
  }
  // A message that names a backend is a message about the machine, and this rule is about the type.
  for (const p of ['std/binary.js', 'std/filesystem.js', 'std/network.js', 'std/registry.js',
    'compiler/backend/runtime.js', 'compiler/backend/llvm.js', 'docs/SPEC.md']) {
    assert.ok(!/nul_in_string[^\n]*(this backend|on llvm|on wasm|on the interpreter)/i.test(read(p)),
      `${p} names a backend next to the code`);
  }
});

// (3) The literal is the fifteenth boundary, and it is refused in the frontend, so it is E0400 on
// every backend rather than a runtime Err on some of them.
test('the literal is E0400 in the frontend, and no backend carries a literal guard', () => {
  const lexer = read('compiler/lexer/lexer.js');
  assert.equal(lexer.split('NUL_IN_LITERAL').length - 1, 3, 'the constant and its two throws');
  assert.ok(/NUL_IN_LITERAL = 'a string literal holds a NUL character, and a string is UTF-8 text that holds no U\+0000/.test(lexer));
  for (const p of ['compiler/backend/llvm.js', 'compiler/backend/wasm.js', 'compiler/backend/js.js', 'compiler/backend/runtime.js']) {
    assert.ok(!read(p).includes('NUL_IN_LITERAL'), `${p} must not carry a literal guard`);
  }
});

// (4) The two doors that no other test reaches. The rest are held by their own tests: binary::to_utf8
// by tests/ffi_traps_documented.test.js and tests/nul_literal_native.test.js, fs::read_text by
// tests/fs_utf8.test.js, net reply body by tests/network.test.js, the literal by
// tests/nul_literal_native.test.js.
const dir = mkdtempSync(join(tmpdir(), 'ruu-doors-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const ENV = { ...process.env, RUU_ZIG: process.env.RUU_ZIG ?? '' };
const show = `fn show(r: Result<string>) {
  match r {
    Ok(s) => print("ok " + s),
    Err(e) => print("err " + e.code),
  }
}
`;

test('stdin: a NUL in the bytes on fd 0 is std::nul_in_string, not an empty read', () => {
  const app = join(dir, 'stdin.ruu');
  writeFileSync(app, `${show}fn main() { show(io::read_line()); show(io::read_all()); }`);
  const input = Buffer.from([0x61, 0x00, 0x62, 0x0a]);
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', app], { encoding: 'utf8', input, env: ENV });
  assert.equal(interp.status, 0, interp.stderr);
  // Both calls refuse, and neither is an empty success: the NULL from the C side means a NUL, and
  // the interpreter refuses the same bytes at the same door.
  assert.deepEqual(interp.stdout.trim().split('\n'), ['err std::nul_in_string', 'err std::nul_in_string']);
  // A genuinely empty read still succeeds, so the refusal cannot be confused with it.
  const empty = spawnSync(process.execPath, ['bin/ruu.js', 'run', app], { encoding: 'utf8', input: '', env: ENV });
  assert.equal(empty.status, 0, empty.stderr);
  // Empty stdin is not a refusal: read_line reports io::eof and read_all reports an empty string,
  // which is the other half of the distinction this test is about.
  assert.deepEqual(empty.stdout.trim().split('\n'), ['err io::eof', 'ok']);
  // And the native backend says the same two lines, so the C door's NULL means a NUL there too.
  const out = join(dir, 'stdin');
  const built = spawnSync(process.execPath, ['bin/ruu.js', 'build', app, '--backend=llvm', `--out=${out}`], { encoding: 'utf8', env: ENV });
  assert.equal(built.status, 0, built.stderr);
  const native = spawnSync(join(out, 'program'), [], { encoding: 'utf8', input, env: ENV });
  assert.equal(native.status, 0, native.stderr);
  assert.deepEqual(native.stdout.trim().split('\n'), ['err std::nul_in_string', 'err std::nul_in_string']);
});

let server;
let PORT;
test.before(async () => {
  const src = `
    const http = require('http');
    const srv = http.createServer((q, r) => { r.writeHead(200); r.end(Buffer.from([0x68, 0x00, 0x69])); });
    srv.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: srv.address().port })));
  `;
  server = spawn(process.execPath, ['-e', src], { stdio: ['ignore', 'pipe', 'inherit'] });
  const first = await new Promise((res) => server.stdout.once('data', res));
  PORT = JSON.parse(String(first)).port;
});
test.after(() => { server?.kill(); });

test('a NUL in a reply body is std::nul_in_string on the interpreter and on llvm', () => {
  const app = join(dir, 'netnul.ruu');
  writeFileSync(app, `${show}fn main() { show(net::http_get("http://127.0.0.1:${PORT}/nul")); }`);
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', `--net-allow=127.0.0.1`, app], { encoding: 'utf8', env: ENV });
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(interp.stdout.trim(), 'err std::nul_in_string');
  const out = join(dir, 'netnul');
  const built = spawnSync(process.execPath, ['bin/ruu.js', 'build', app, `--net-allow=127.0.0.1`, '--backend=llvm', `--out=${out}`], { encoding: 'utf8', env: ENV });
  assert.equal(built.status, 0, built.stderr);
  const native = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: ENV });
  assert.equal(native.status, 0, `expected an Err, not a trap: ${native.stderr}`);
  assert.equal(native.stdout.trim(), 'err std::nul_in_string');
});
