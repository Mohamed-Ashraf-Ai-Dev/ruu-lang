// Wasm GC: a flag-built page program keeps live roots and collects unreachable host/program blocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const root = mkdtempSync(join(tmpdir(), 'ruu-wasm-gc-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const zig = getBackend('wasm').available();
const opts = { skip: !zig.ok && `wasm backend unavailable: ${zig.reason}` };

function build(name, src, gc = true) {
  const file = join(root, `${name}.ruu`), out = join(root, `${name}-out`);
  writeFileSync(file, src);
  const env = { ...process.env, ...(gc ? { RUU_WASM_GC: '1', RUU_WASM_GC_TEST: '1' } : {}) };
  const r = spawnSync(process.execPath, [cli, 'build', '--backend=wasm', `--out=${out}`, file], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  writeFileSync(join(out, 'host.mjs'), name === 'stress' ? stressHost : host);
  return out;
}
function run(out, env = {}) {
  return spawnSync(process.execPath, ['--expose-gc', join(out, 'program.mjs')], { encoding: 'utf8', env: { ...process.env, ...env } });
}

const host = `let cb;
export default {
 out: s => process.stdout.write(s), err: s => process.stderr.write(s),
 listen: f => { cb = f; }, text: s => s, blob: n => 'x'.repeat(n),
 run: async instance => {
   if (!globalThis.__ruuGcTest(0)) throw new Error('gc test hook missing');
   cb();
   const freed = globalThis.__ruuGcRun();
   cb();
   if (freed < 512) throw new Error('collector freed only ' + freed);
 }
};`;
// THE GARBAGE THIS FIXTURE MAKES HAS TO BE GARBAGE THE COLLECTOR CAN SEE. It used to be a
// `let fresh = blob(512)` whose block nobody freed, so the collector found it unreachable and
// reclaimed it - the assertion below measured a leak. The emitter now frees a host-handed string at
// the binding's scope end, so that block never reaches a collection and `freed >= 512` measured the
// allocator instead of the collector. The callback now overwrites a global struct's string field
// four times: each overwritten block is unreachable and nothing frees it at a scope end, so the
// collection is what reclaims them and the number means what it says.
const program = `extern "js" fn listen(cb: fn());
extern "js" fn text(s: string) -> string;
extern "js" fn blob(n: int32) -> string;
struct Box { s: string }
var keep: string = "static-" + "keep";
var last: Box = Box { s: "" };
fn main() {
  var n = 0;
  listen(|| {
    n += 1;
    var i = 0;
    while i < 4 { last = Box { s: blob(512) }; i += 1; }
    let s = text("interned-value");
    print(to_string(string::byte_len(last.s)) + ":" + s + ":" + keep + ":" + to_string(n));
  });
}`;
const stressHost = `let listeners = [];
export default {
 out: s => process.stdout.write(s), err: s => process.stderr.write(s),
 listen: f => { listeners.push(f); },
 run: async instance => {
   if (!globalThis.__ruuGcTest(0)) throw new Error('gc test hook missing');
   listeners = listeners.filter((_, i) => i % 2 === 0);
   globalThis.gc();
   await new Promise(r => setTimeout(r, 20));
   globalThis.__ruuGcRun();
   listeners[0]();
   listeners[listeners.length - 1]();
   if (listeners.length !== 100) throw new Error('lost listeners');
 }
};`;
const stressProgram = `extern "js" fn listen(cb: fn());
fn main() {
  var i = 0;
  while i < 200 {
    let label = "handler-" + to_string(i);
    listen(|| { print(label); });
    i += 1;
  }
}`;

test('flag-built collector frees garbage and keeps callback, interned and static roots', opts, () => {
  const out = build('basic', program);
  const r = run(out);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '512:interned-value:static-keep:1\n512:interned-value:static-keep:2\n');
});

test('many event listeners stay callable across a JS GC and a wasm collection', opts, () => {
  const out = build('stress', stressProgram);
  const r = run(out);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'handler-0\nhandler-198\n');
});

test('the collector is off without the build flag', opts, () => {
  const out = build('off', program, false);
  writeFileSync(join(out, 'host.mjs'), `export default { out: s => process.stdout.write(s), err: s => process.stderr.write(s), listen: f => {}, text: s => s, blob: n => 'x'.repeat(n), run: () => { if (globalThis.__ruuGcRun() !== 0 || globalThis.__ruuGcTest(0) !== false) process.exit(1); } };
`);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

