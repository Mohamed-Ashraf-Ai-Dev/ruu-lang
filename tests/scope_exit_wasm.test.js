// THE SCOPE-EXIT FIX ON WASM. compiler/backend/llvm.js is the code generator for TWO backends - llvm
// and wasm (compiler/backend/wasm.js shares it) - so every ownership fix in it reaches wasm for free.
// Nothing proved that it did, and this file is that proof. It is a leak bar, not a smoke test: the
// wasm instance's own exported memory must be IDENTICAL at n and at 2n, so a block retained once per
// iteration is red by a margin of n blocks.
//
// TWO BACKENDS, NOT FOUR, and the reason is worth stating where the claim is made: js.js and
// interpreted.js contain no free or release code at all (grep -c 'free|release' returns 0 in both), so
// there is no ownership model in them to be invisible in. A fix in this generator can only be missing
// from wasm, and wasm is what this file measures.
//
// THE ROWS. The same fixtures tests/scope_exit_fixtures.test.js measures on the host, because a fix
// proved on one lowering and assumed on another is exactly the assumption this file exists to remove:
//   struct_tail  the block's Vec local and the struct literal's own block (native: was 3.00 blocks /
//                544.00 B per iteration, now 0.00 / 0.00)
//   string_tail  the block's Vec local (native: was 2.00 / 536.00, now 0.00 / 0.00)
//   prim_tail    THE TYPE CONTROL: the same body with a primitive tail was already freed before the
//                fix. It is flat at BOTH heads - which is the point: it says the growth the other two
//                rows show at the base is the tail's type and not the loop, and if this row ever goes
//                red the bar is measuring something other than the fix
//
// WHAT THIS FILE DOES NOT PROVE, stated because a green bar reads as a complete answer. It proves the
// instance's memory does not GROW between n and 2n; it does not count blocks, because wasm has no
// malloc interposer and the exact counter used on the host does not exist here. A leak smaller than one
// wasm page that also fits inside the growth already asked for at n would hide from it. And it covers
// the three shapes it builds - not an ownership disagreement on a path these fixtures never execute.
//
// THE HARNESS IS COPIED, NOT IMPORTED: tests/leak_zero.test.js owns it and this file carries its own
// copy rather than reaching into another test's internals. If the two ever disagree, leak_zero's is the
// original.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const MEM_HARNESS = `import { readFileSync, writeSync } from 'node:fs';
import { WASI } from 'node:wasi';
process.emitWarning = () => {};
const wasi = new WASI({ version: 'preview1', args: ['program', ...process.argv.slice(2)], env: { ...process.env, RUU_CWD: process.cwd() }, preopens: { '/': '/' }, returnOnExit: true });
const bytes = readFileSync(new URL('./program.wasm', import.meta.url));
let memory = null;
// fd_write is done here with a fresh view on every call, not left to node:wasi: node:wasi keeps
// its own view of the wasm memory, and a program that grows the heap while it is printing makes
// that view stale - the host then dies inside the import with no error of its own (a segfault, not
// a trap). The shipped program.mjs shims this for the same reason.
const imports = { ...wasi.wasiImport };
const originalWrite = imports.fd_write;
imports.fd_write = (fd, iovs, count, written) => {
  if (fd !== 1 && fd !== 2) return originalWrite(fd, iovs, count, written);
  const view = new DataView(memory.buffer);
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    const ptr = view.getUint32(iovs + i * 8, true), len = view.getUint32(iovs + i * 8 + 4, true);
    if (len) { writeSync(fd, new Uint8Array(memory.buffer, ptr, len)); total += len; }
  }
  new DataView(memory.buffer).setUint32(written, total, true);
  return 0;
};
const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: imports });
memory = instance.exports.memory;
let code = 0;
try { code = wasi.start(instance); } catch (e) { process.stdout.write('MEMBYTES=-1 code=threw ' + String(e && e.message).slice(0, 120) + '\\n'); process.exit(0); }
process.stdout.write('MEMBYTES=' + memory.buffer.byteLength + ' code=' + code + '\\n');
`;

// The instance's wasm memory after the program exits, or null when it did not finish: a run that
// cannot report is never read as zero growth.
const wasmRun = (dir, n) => {
  const r = spawnSync(process.execPath, [join(dir, 'mem.mjs'), String(n)], { encoding: 'utf8', timeout: 300000 });
  const m = /MEMBYTES=(\d+) code=(\d+)/.exec(r.stdout || '');
  const answer = (/^acc -?\d+$/m.exec(r.stdout || '') || [])[0];
  if (!m || m[1] === '-1' || m[2] !== '0') return { bytes: null, answer, why: (r.stdout || '') + (r.stderr || '') };
  return { bytes: Number(m[1]), answer, why: '' };
};

// WHY N IS 20000 AND NOT THE NATIVE SUITE'S 2000. The wasm instance's heap is pre-grown to about
// 32 MiB before the program starts, and the allocator only asks for more when that is exhausted, so a
// leak that fits inside the pre-grown heap is invisible to this bar: at n=2000 against 4000 the
// unfixed compiler retains about 544 B per iteration and the instance reports the SAME 33,685,504
// bytes both times. It crosses at 20000 against 40000, where the unfixed compiler reports 33,685,504
// then 100,794,368. Measured, both trees, command in the PR body.
const N = 20000;
const ROWS = [
  { name: 'struct_tail', answer: (n) => `acc ${64 * n}` },
  { name: 'string_tail', answer: (n) => `acc ${2 * n}` },
  { name: 'prim_tail', answer: (n) => `acc ${64 * n}` },
];

test('the scope-exit fix reaches wasm: no growth between n and 2n, and the answer stays right', { skip: !zig, timeout: 600000 }, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-scopeexit-wasm-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const row of ROWS) {
    const out = join(d, row.name);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/scope-exit', `${row.name}.ruu`), '--backend=wasm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${row.name}: wasm build failed: ${b.stdout}${b.stderr}`);
    writeFileSync(join(out, 'mem.mjs'), MEM_HARNESS);
    const small = wasmRun(out, N);
    const big = wasmRun(out, N * 2);
    assert.ok(small.bytes !== null, `${row.name} at n=${N}: the run did not finish: ${small.why}`);
    assert.ok(big.bytes !== null, `${row.name} at n=${N * 2}: the run did not finish: ${big.why}`);
    // The program's own answer first: a run that leaked nothing but computed the wrong number is not a
    // pass, and an ownership bug shows up as a wrong answer before it shows up as memory.
    assert.equal(small.answer, row.answer(N), `${row.name} at n=${N}: the program printed ${small.answer}`);
    assert.equal(big.answer, row.answer(N * 2), `${row.name} at n=${N * 2}: the program printed ${big.answer}`);
    // Then the bar, exact: the big run may not take a single byte more than the small one.
    assert.ok(big.bytes <= small.bytes,
      `${row.name}: the wasm instance's memory grew ${big.bytes - small.bytes} bytes between n=${N} and n=${N * 2}. The heap is grown in steps, so that number is an upper bound on what was retained rather than the per-iteration figure - the point is that a fixed compiler grows by zero`);
  }
});
