// The wasm refusals and the C-side guards cannot drift apart.
//
// compiler/backend/llvm.js wraps the net::, process::, ffi:: and sql:: C in `#if !defined(__wasi__)`
// so a wasm build does not try to compile code that needs sockets, processes, dlopen or SQLite.
// That guard is a SECOND line of defence standing where a first one should be: what actually
// protects the user is the generator refusing the name at build time, before the C is reached. If
// a refusal ever stops being emitted, the guard compiles happily and the program silently gets a
// native that answers something, and nothing would notice.
//
// So each test here asserts the refusal itself, by its own message: the E-BACKEND code, the name
// it names, and the reason it gives. "The build failed" would pass for a syntax error, a missing
// archive or a crash, which is exactly the failure this file exists to catch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-wasmref-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const BIN = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const haveZig = getBackend('llvm').available().ok;

// name, program, the refusal's own words: the code, the name it names, and the reason it gives.
const CASES = [
  {
    name: 'net::',
    program: `fn main() {\n  match net::http_get("http://example.com/") { Ok(_) => { print("ok"); } Err(e) => { print(e.code); } }\n}\n`,
    args: ['--net-allow=example.com'],
    says: ["error[E-BACKEND]", "'net::http_get' is not in this build target", 'net:: needs sockets'],
  },
  {
    name: 'process::',
    program: `fn main() {\n  match process::run(os::args()) { Ok(_) => { print("ok"); } Err(e) => { print(e.code); } }\n}\n`,
    args: ['--cap=args'],
    says: ["error[E-BACKEND]", "'process::run' is not in this build target", 'wasm has no processes'],
  },
  {
    name: 'ffi::',
    program: `fn main() {\n  let r = unsafe { ffi::open("/lib/x.so") };\n  match r { Ok(_) => { print("ok"); } Err(e) => { print(e.code); } }\n}\n`,
    args: [],
    says: ["error[E-BACKEND]", "'ffi::open' is not in this build target", 'wasm has no dynamic loading'],
  },
  {
    name: 'sql::',
    program: `fn main() {\n  match sql::open(":memory:") { Ok(_) => { print("ok"); } Err(e) => { print(e.code); } }\n}\n`,
    args: [],
    says: ["error[E-BACKEND]", "'sql::open' is not in this build target", 'wasm cannot call C libraries'],
  },
];

for (const c of CASES) {
  test(`${c.name} is refused at build time on wasm, by name`, { skip: !haveZig && 'no zig to build the wasm backend' }, () => {
    const src = join(dir, `${c.name.replace(/::/, '')}.ruu`);
    writeFileSync(src, c.program);
    const out = join(dir, `out-${c.name.replace(/::/, '')}`);
    const r = spawnSync(process.execPath, [BIN, 'build', '--backend=wasm', ...c.args, `--out=${out}`, src], { encoding: 'utf8' });
    const said = `${r.stdout}${r.stderr}`;
    assert.notEqual(r.status, 0, `${c.name}: the build must not succeed`);
    for (const phrase of c.says) {
      assert.ok(said.includes(phrase), `${c.name}: the refusal must say ${JSON.stringify(phrase)}, got: ${said.slice(0, 400)}`);
    }
  });
}
