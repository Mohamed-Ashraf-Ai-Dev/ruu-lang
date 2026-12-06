// The x86_64 Android build lowers every __thread access to a call to __emutls_get_address, which
// the runtime defines itself (compiler-rt has no emutls for that triple, and neither native TLS
// model is available there: bionic exports __tls_get_addr only from API 29, and it refuses
// initial-exec access to a TLS symbol defined in a dlopen'd library). That function is ordinary C,
// so it can be run for real on the host: this test extracts it verbatim from compiler/backend/
// llvm.js, compiles the fixture with -femulated-tls - the same lowering clang applies for the
// Android x86_64 target, with the same 32-byte control per variable - and checks that two threads
// each see their own copy of an int, a char buffer, a double and an array.
//
// What this proves: the allocator, the per-thread table, index growth and the template copy behave.
// What it does not: that the Android loader loads the resulting library. That needs a device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-emutls-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const MARK = '// ---- Emulated TLS, x86_64 Android only ----';

test('__emutls_get_address gives each thread its own copy of a __thread variable', { skip: !ZIG && 'set RUU_ZIG' }, () => {
  const src = readFileSync(new URL('../compiler/backend/llvm.js', import.meta.url), 'utf8');
  const start = src.indexOf(MARK);
  assert.ok(start > 0, 'the emulated-TLS block is still in llvm.js (if it moved, move this test with it)');
  const end = src.indexOf('\n#endif', start);
  assert.ok(end > start, 'the emulated-TLS block ends where this test expects');
  const block = src.slice(start, end);
  assert.match(block, /__emutls_get_address/, 'the extracted block defines the function');
  writeFileSync(join(dir, 'emutls_block.c'), block + '\n');
  copyFileSync(new URL('./fixtures/emutls_host_test.c', import.meta.url).pathname, join(dir, 'host_test.c'));

  // Native target, so the binary runs here. -femulated-tls is the flag the Android x86_64 build
  // passes, and clang (zig's) is the only compiler here that understands it.
  const cc = spawnSync(ZIG, ['cc', '-femulated-tls', '-O2', 'host_test.c', '-o', 'host_test', '-lpthread'], { cwd: dir, encoding: 'utf8' });
  assert.equal(cc.status, 0, `compile failed: ${cc.stderr}`);

  const run = spawnSync(join(dir, 'host_test'), [], { encoding: 'utf8', timeout: 30000 });
  assert.equal(run.status, 0, `run failed: ${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /emutls host test: OK/, 'the isolation checks passed');
});
