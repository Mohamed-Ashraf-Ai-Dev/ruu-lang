// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The wasm framebuffer as a TABLE of surfaces: id 0 stays the geometry surface wasm::fb_init has
// always meant, fb_new adds one, fb_use makes one current, fb_present names the one the page
// shows, fb_free releases one for reuse.
//
// Every check here is on the runtime's own numbers, read through the module's exports - the same
// numbers the page reads - rather than on "it did not crash":
//   - the count of live surfaces and the BYTES they hold, so a table that grows without reusing a
//     freed slot cannot pass as a table that reuses one;
//   - the presented pointer and size, which is what the page draws from, and which must differ
//     from the pointer the program is drawing into when they are different surfaces;
//   - the trap for presenting a surface that is not live. It is a trap and not a fallback: a quiet
//     fallback would show a surface the program did not ask for and report success.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const wasm = getBackend('wasm');
const opts = { skip: !wasm.available().ok && 'wasm backend unavailable (needs zig)' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-wasm-surfaces-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

async function build(name, source) {
  const path = join(dir, `${name}.ruu`);
  writeFileSync(path, source);
  const { optimized } = compileFileToIr(path);
  const artifact = wasm.emit(optimized);
  const bytes = artifact.files.find((f) => f.path === 'program.wasm').contents;
  const { WASI } = await import('node:wasi');
  const wasi = new WASI({ version: 'preview1', args: [], env: {}, returnOnExit: true });
  const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: wasi.wasiImport });
  wasi.initialize(instance);
  return instance.exports;
}

const SURFACES = `
export fn count() -> int32 { return wasm::fb_count(); }
export fn bytes() -> int64 { return wasm::fb_bytes(); }
export fn fresh(w: int32, h: int32) -> int32 { return wasm::fb_new(w, h); }
export fn use(id: int32) { wasm::fb_use(id); }
export fn free(id: int32) { wasm::fb_free(id); }
export fn present(id: int32) { wasm::fb_present(id); }
export fn paint(c: uint32) { wasm::fb_fill(c); }

fn main() {
  wasm::fb_init(4, 4);
}
`;

test('a table of surfaces: id 0 is fb_init, fb_new grows it, a freed slot is reused', opts, async () => {
  const e = await build('surfaces', SURFACES);
  assert.equal(e.ruu_main(), 0);
  // id 0 is the geometry surface, alive and presented by fb_init.
  assert.equal(e.count(), 1);
  assert.equal(e.bytes(), 64n, '4x4 RGBA');
  assert.equal(e.ruu_fb_presented_width(), 4);
  assert.equal(e.ruu_fb_presented_height(), 4);
  assert.equal(e.ruu_fb_presented_ptr(), e.ruu_fb_ptr(), 'fb_init presents the surface it made');

  const a = e.fresh(8, 8);
  const b = e.fresh(2, 2);
  assert.equal(a, 1, 'the first new surface after id 0 is 1');
  assert.equal(b, 2);
  assert.equal(e.count(), 3);
  assert.equal(e.bytes(), 64n + 256n + 16n);

  // Drawing into one and presenting it are different choices, and the page follows the presentation.
  e.use(a);
  e.paint(0xff0000ff);
  e.present(a);
  assert.equal(e.ruu_fb_presented_width(), 8);
  assert.equal(e.ruu_fb_presented_height(), 8);
  e.use(0);
  assert.notEqual(e.ruu_fb_presented_ptr(), e.ruu_fb_ptr(),
    'the page draws the presented surface, not the one the program happens to be drawing into');

  // A freed slot is reused before the table grows, and the buffer it kept is not allocated twice.
  const before = e.bytes();
  e.free(b);
  assert.equal(e.count(), 2);
  assert.equal(e.bytes(), 64n + 256n, 'a freed surface holds nothing');
  const again = e.fresh(2, 2);
  assert.equal(again, b, 'the freed id is the one a new surface takes');
  assert.equal(e.count(), 3);
  assert.equal(e.bytes(), before, 'the reused slot kept its buffer instead of allocating a second');
});

test('presenting a surface that is not live is a located trap, not a fallback', opts, async () => {
  const e = await build('present_freed', SURFACES + `
export fn make_and_free() -> int32 {
  let id: int32 = wasm::fb_new(2, 2);
  wasm::fb_free(id);
  return id;
}
`);
  assert.equal(e.ruu_main(), 0);
  const gone = e.make_and_free();
  assert.throws(() => e.present(gone), /not live|unreachable|abort|exit/i,
    'presenting a freed surface must stop the program, not show a different one');
});

// The interpreter keeps the same table in std/wasm.js, so a program developed with `ruu run` sees
// the same ids, the same counts and the same trap as the wasm module. Without this the two
// implementations could drift and only the browser would notice.
test('the interpreter keeps the same table: same ids, same counts, same trap', () => {
  const path = join(dir, 'parity.ruu');
  writeFileSync(path, `
fn main() {
  wasm::fb_init(4, 4);
  print("{wasm::fb_count()}");
  let a: int32 = wasm::fb_new(8, 8);
  print("{a}");
  print("{wasm::fb_bytes()}");
  wasm::fb_use(a);
  wasm::fb_fill(0xff0000ff);
  wasm::fb_present(a);
  print("{wasm::fb_presented_width()}");
  wasm::fb_free(a);
}
`);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', '--cap=args', path], { encoding: 'utf8' });
  const lines = r.stdout.trimEnd().split('\n');
  assert.deepEqual(lines.slice(0, 4), ['1', '1', '320', '8'],
    'one surface after fb_init, id 1 for the next, 320 bytes (64 + 256), presented width 8');
  assert.match(r.stderr, /wasm::fb_free: that surface is the one the fb_\* calls draw into/,
    'freeing the surface being drawn into traps, and says why');
});
