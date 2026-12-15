// `let b = fs::read_bytes(p)?` in a loop leaked TWO blocks per read: the bytes payload and the
// Result wrapper that carried it. It was invisible on the native backend, where the heap grows, and
// it showed up as a wasm read budget - 2,096 bytes taken out of a fixed region per read, about
// 8,060 reads before the region was gone, which is what capped the AI lane at about 8 MB.
//
// Measured on llvm, host x86_64, counter at -O1, 1 KiB file: 2.00 blocks / ~1,052 B per read before
// the fix, 0.00 / 0.00 after, with the program printing the same total at both sizes.
//
// PLUMBING, so the next person does not read it as a bug: the interpreter refuses a path outside its
// root (fs::outside_root) and refuses an argument that is not after a bare `--`, and it needs
// --cap=args before it will read os::args. So every case writes its data file into a temp directory
// and runs with that directory as its cwd, and the interpreter call is
// `ruu run prog.ruu --cap=args -- <n>`. The llvm build needs --fs-open for the same reason.
//
// The three gates that had to move, each reverted and watched separately (the numbers are in the
// commit that added this file): the bytes type gate in the let free, the Result wrapper freed in
// `?`, and the fresh-Result row in the owned-return table. This test pins the result; the legal
// shapes in tests/bytes_free_cases/ pin what the widening must NOT free.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const zig = process.env.RUU_ZIG || 'zig';
const haveZig = (() => { try { execFileSync(zig, ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dir = mkdtempSync(join(tmpdir(), 'ruu-bytes-read-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The file and the program live in the same directory, and every run happens with that directory as
// its cwd: the interpreter refuses a path outside its root (fs::outside_root), so an absolute path
// into /tmp would make this test about the sandbox instead of about the leak.
const DATA = join(dir, 'data.bin');
writeFileSync(DATA, Buffer.alloc(1024, 7));
const SRC = join(dir, 'read_loop.ruu');
writeFileSync(SRC, `fn main() -> Result<()> {
  let a = os::args(); let n = string::parse_int(a[0])? as int32;
  var i: int32 = 0; var acc: int64 = 0;
  while i < n { let b = fs::read_bytes("data.bin")?; acc = acc + (binary::len(b) as int64); i = i + 1; }
  print("done {n} {acc}");
  return core::ok(());
}
`);

const runIn = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', cwd: dir, timeout: 180000, ...opts });

test('the interpreter reads the file and prints the total it read', () => {
  const r = runIn(process.execPath, [cli, 'run', SRC, '--cap=args', '--', '100']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'done 100 102400\n');
});

test('a loop of fs::read_bytes costs nothing per read on llvm', { skip: !haveZig ? 'no zig for the llvm backend' : false, timeout: 600000 }, () => {
  const out = join(dir, 'llvm-out');
  const b = runIn(process.execPath, [cli, 'build', SRC, '--backend=llvm', `--out=${out}`, '--cap=args', '--fs-open']);
  assert.equal(b.status, 0, b.stderr);
  // The counter is built at -O1 and that is part of the number's provenance: at -O2 the shim's own
  // calloc folds into the definition of calloc and the program hangs instead of counting.
  const so = join(dir, 'mtrack.so');
  const cc = execFileSync(zig, ['cc', '-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
  assert.ok(cc !== null, 'the counter must build');
  const live = (n) => {
    const r = runIn(join(out, 'program'), [String(n)], { env: { ...process.env, LD_PRELOAD: so } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `done ${n} ${n * 1024}\n`, 'the program prints the same total it read');
    const m = /^LIVE total=(\d+) bytes=(\d+)/m.exec(r.stderr);
    assert.ok(m, `the counter printed nothing usable: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]) };
  };
  const a = live(1000), z = live(2000);
  // A slope, not a total: two sizes, and the per-read cost is the difference over the difference.
  const perRead = (z.blocks - a.blocks) / 1000;
  assert.ok(perRead <= 0.01, `fs::read_bytes added ${perRead.toFixed(2)} blocks per read (1000: ${a.blocks}, 2000: ${z.blocks})`);
  const bytesPerRead = (z.bytes - a.bytes) / 1000;
  assert.ok(bytesPerRead <= 8, `fs::read_bytes added ${bytesPerRead.toFixed(1)} bytes per read`);
});

// THE LEGAL SHAPES. A bytes local that is aliased, returned or handed to a callee may not be freed
// here, and a widening that frees one of them is a double free rather than a leak. The directory
// fails when empty: an empty negative set would make every widening look safe.
const CASES = join(root, 'tests/bytes_free_cases');
const caseFiles = readdirSync(CASES).filter((f) => f.endsWith('.ruu')).sort();
assert.ok(caseFiles.length > 0, `no legal-shape cases in ${CASES}`);

for (const name of caseFiles) {
  test(`legal shape survives: ${name}`, { skip: !haveZig ? 'no zig for the llvm backend' : false, timeout: 300000 }, () => {
    const file = join(CASES, name);
    const src = readFileSync(file, 'utf8');
    const expected = [...src.matchAll(/^\/\/ expect: (.*)$/gm)].map((m) => m[1]);
    assert.ok(expected.length > 0, `${name} declares no expected output`);
    // The case's own data file goes beside it, and the run happens from this directory.
    writeFileSync(join(dir, 'data.bin'), Buffer.alloc(1024, 7));
    const copy = join(dir, name);
    writeFileSync(copy, src);
    const i = runIn(process.execPath, [cli, 'run', copy]);
    assert.equal(i.status, 0, `${name} on the interpreter: ${i.stderr}`);
    assert.equal(i.stdout, expected.map((l) => l + '\n').join(''), `${name} prints what its header says`);
    const out = join(dir, 'case-' + name);
    const b = runIn(process.execPath, [cli, 'build', copy, '--backend=llvm', `--out=${out}`, '--fs-open']);
    assert.equal(b.status, 0, `${name} build: ${b.stderr}`);
    // MALLOC_CHECK_=3 turns a double free into an abort, which is the direction this widening could
    // fail in: freeing a block someone else still holds.
    const r = runIn(join(out, 'program'), [], { env: { ...process.env, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `${name} on llvm (a double free aborts here): ${r.stderr}`);
    assert.equal(r.stdout, expected.map((l) => l + '\n').join(''), `${name} prints the same answer on llvm`);
  });
}
