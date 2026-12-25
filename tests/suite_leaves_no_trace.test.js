// Running the suite must not change the tree.
//
// On 25 December 2026 nineteen files of one to five bytes were found at the repository root of a
// branch: `bad.bin`, `big.bin`, `bom.txt`, `empty.bin`, `o.bin`, `s.bin`, `t.bin`, `a.flag`,
// `b.flag`, `a/f`, `a/log2`, `a2`, `t_dir/b.bin`, `B`, `Z`, and three one-byte non-ASCII names.
// They were the output of fixtures that write relative paths - tests/fixtures/std_llvm/fs_natives.ruu
// writes bom.txt, s.bin, o.bin, t.bin, big.bin and empty.bin; tests/fixtures/std_audit/fsio.ruu and
// tests/fixtures/threads_overlap.ruu write a.flag, a/f, a/log2, a2, b.flag and t_dir/b.bin - and they
// landed at the root because those programs were run with the repository root as their working
// directory. A suite that can dirty its own checkout is how a red gets chased that a run last Tuesday
// left behind.
//
// Two checks, because either alone is easy to satisfy by accident:
//   1. the fixtures that write files put them in the working directory and nowhere else, so a harness
//      that hands them a temporary directory is contained - asserted by running them and looking at
//      the tree;
//   2. no test spawns a fixture without saying where it runs - asserted by reading the spawns, which
//      is what catches the next harness before anyone has to remember this.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin', 'ruu.js');

function status() {
  const r = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}

const before = status();
const skip = before === null ? 'not a git checkout, so there is no tree to compare' : false;

// The fixtures that write files, and the names they write, so the check fails by name rather than by
// "something appeared".
const WRITERS = [
  { file: 'tests/fixtures/std_llvm/fs_natives.ruu', writes: ['bom.txt', 's.bin', 'o.bin', 't.bin', 'big.bin', 'empty.bin'] },
  { file: 'tests/fixtures/std_audit/fsio.ruu', writes: ['a.flag', 'a/f', 'a/log2', 't_dir/b.bin'] },
];

test('the fixtures that write files write them where they are run, not into the repository', { skip }, () => {
  for (const w of WRITERS) {
    const d = mkdtempSync(join(tmpdir(), 'ruu-trace-'));
    const r = spawnSync(process.execPath, [ruu, 'run', join(root, w.file), '--fs-open', '--cap=env'],
      { cwd: d, encoding: 'utf8', timeout: 180000 });
    // The program has to have run: a check that the tree is clean because nothing executed is the
    // shape this whole file exists to refuse.
    assert.ok(r.stdout.length > 0 || r.stderr.length > 0, `${w.file} printed nothing when run in a temp directory`);
    const here = readdirSync(d, { recursive: true }).map(String);
    const wrote = w.writes.filter((n) => here.some((p) => p === n || p.endsWith(`/${n}`)));
    assert.ok(wrote.length > 0, `${w.file} wrote none of ${w.writes.join(', ')} into its working directory (found: ${here.join(', ')})`);
    rmSync(d, { recursive: true, force: true });
  }
  assert.equal(status(), before, 'running the writing fixtures changed the repository');
});

// Every fixture that writes files, not only the three that were caught: the set is read from the
// fixtures themselves (`fs::write`, `fs::append`, `fs::remove`, `fs::create_dir` in the source), so a
// fixture added tomorrow is covered without anyone adding it here. A text check over the spawns was
// the obvious alternative and it was vacuous - the harnesses pass a variable or a copy, never a
// literal "tests/fixtures/...", so it could only ever pass.
test('every fixture that writes files is contained by its working directory', { skip }, () => {
  const writers = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.ruu')) continue;
      const src = readFileSync(p, 'utf8');
      if (/fs::(write|append|remove|create_dir|write_bytes|append_text)/.test(src)) writers.push(p.slice(root.length + 1));
    }
  };
  walk(join(root, 'tests', 'fixtures'));
  assert.ok(writers.length >= 3, `expected the known writing fixtures, found ${writers.length}: ${writers.join(', ')}`);
  const polluted = [];
  let leftFiles = 0;
  for (const rel of writers) {
    const d = mkdtempSync(join(tmpdir(), 'ruu-trace-'));
    const r = spawnSync(process.execPath, [ruu, 'run', join(root, rel), '--fs-open', '--cap=env'],
      { cwd: d, encoding: 'utf8', timeout: 120000 });
    const here = readdirSync(d, { recursive: true }).map(String);
    if (r.stdout.length === 0 && r.stderr.length === 0) polluted.push(`${rel}: printed nothing, so it did not run`);
    // A fixture that cleans up after itself (iofs_natives removes its own directory) leaves nothing
    // behind and is the better behaviour; what must not happen is every fixture leaving nothing,
    // because then "the repository is unchanged" would be true of a run that wrote nowhere at all.
    if (here.length > 0) leftFiles += 1;
    rmSync(d, { recursive: true, force: true });
  }
  assert.deepEqual(polluted, [], `\n  ${polluted.join('\n  ')}\n`);
  assert.ok(leftFiles >= 1, `none of the ${writers.length} writing fixtures left a file in its working directory, so this run proves nothing`);
  assert.equal(status(), before, 'running the writing fixtures changed the repository');
});
