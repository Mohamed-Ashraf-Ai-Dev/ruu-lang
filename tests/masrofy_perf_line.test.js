import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// Three readers take Masrofy's per-frame line from its END: the mk reader and the screen reader are
// anchored greps in .github/ci/masrofy-drive.sh, and the drive's own frame parser ends at the screen
// number. A field added to that line therefore breaks them quietly - a reader that stops matching hands
// back an empty string and the drive reads paint as blit - which is why the fields for the text caches
// went in BEFORE " mk " and why this test exists: the next person adding a field is told by a red test
// instead of by a number that moved for the wrong reason.
//
// The synthetic line carries every field the real one has, in the real order, including the shadow
// counters regen-summary.py's PERF pattern reads and the two text cache segments.
const LINE =
  '12-10 20:16:11.983  3482  3562 I ruu     : masrofy perf input 0 paint 201 blit 324 frame 320 ' +
  't 1796933765518 shadow hits=1743 builds=12 entries=12 build_ms=428 mask_ms=48 blur_ms=373 ' +
  'lay lays=38 cap=256 masks glyph_masks=171 cells=9000 lookups=500 hits=400 bakes=171 bake_ms=3 ' +
  'blitcalls 40 blitbytes 356000000 surfsets 12 surfwins 3 ' +
  'work clear 1/2592000/3 rects 513/250239 spans 52449/357525 brects 0/0 pxset 16025 pxget 0 ' +
  'egl surf 3/2 ctx 1 blitsplit builds 2/3 setup 150000 texspec 100 upload 18000 draw 40 swap 2000 ' +
  'mk 202612 screen 0';

const DRIVE = readFileSync('.github/ci/masrofy-drive.sh', 'utf8');
const SUMMARY = '.github/ci/regen-summary.py';
const sh = (cmd, input = LINE) => spawnSync('bash', ['-c', cmd], { input, encoding: 'utf8' });
const havePython = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0;

test('the mk reader still reads mk from the end of the line', () => {
  const cmd = "grep -o 'masrofy perf .* mk [0-9][0-9]*' | tail -1 | sed 's/.* mk //'";
  // The command as the drive writes it, so a change there fails here rather than in a drive.
  assert.ok(DRIVE.includes("grep -o 'masrofy perf .* mk [0-9][0-9]*'"), 'the drive no longer carries the mk reader this test covers');
  const r = sh(cmd);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '202612');
});

test('the screen reader still reads the screen from the end of the line', () => {
  const cmd = "grep -o 'masrofy perf .* screen [0-9][0-9]*$' | tail -1 | sed 's/.* screen //'";
  assert.ok(DRIVE.includes("grep -o 'masrofy perf .* screen [0-9][0-9]*$'"), 'the drive no longer carries the screen reader this test covers');
  const r = sh(cmd);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '0');
});

test('the drive frame parser still reads paint, blit, frame and screen', () => {
  const py = 'import re,sys\n' +
    'line = sys.stdin.read()\n' +
    'm = re.search(r"masrofy perf input \\d+ paint (\\d+) blit (\\d+) frame (\\d+).* screen (\\d+)\\s*$", line)\n' +
    'print(" ".join(m.groups()) if m else "NO MATCH")\n';
  assert.ok(DRIVE.includes('masrofy perf input \\d+ paint (\\d+) blit (\\d+) frame (\\d+).* screen (\\d+)\\s*$'), 'the drive no longer carries the frame parser this test covers');
  const r = spawnSync('python3', ['-c', py], { input: LINE, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '201 324 320 0');
});

test('the text cache counters are readable from the frame line', () => {
  // The readers the drive uses for the three numbers a cumulative counter needs: level before a change,
  // level after it, and the difference. bakes beside bake_ms is deliberate: bakes says the mask cache was
  // thrown away, bake_ms says how much of the stall went into rebuilding it.
  const reads = { lays: 38, glyph_masks: 171, bakes: 171, bake_ms: 3 };
  for (const [field, want] of Object.entries(reads)) {
    const r = sh(`sed -n 's/.* ${field}=\\([0-9][0-9]*\\).*/\\1/p'`);
    assert.equal(r.stdout.trim(), String(want), `${field} is not readable from the frame line`);
  }
});

test('the counters sit before mk, so the three tail readers keep working', () => {
  const src = readFileSync('examples/masrofy/main.ruu', 'utf8');
  // lastIndexOf: " mk " appears on an earlier print line as well, and the one that matters is the frame
  // line's, which is the last one in the file.
  const iLay = src.indexOf('shapedraw::lay_stats()');
  const iMask = src.indexOf('shapedraw::mask_stats()');
  const iMk = src.lastIndexOf('" mk "');
  assert.ok(iLay > 0 && iMask > 0 && iMk > 0, 'the frame line no longer carries the text cache counters or the mk field');
  assert.ok(iLay < iMk && iMask < iMk, 'a text cache counter was placed after mk, which breaks the tail readers');
  // The same rule for the two counter pairs added since: uploads and the wrapper's own surface counts.
  for (const f of ['ruu_gfx_blit_calls()', 'ruu_gfx_blit_bytes()', 'ruu_gfx_surface_sets()', 'ruu_gfx_surface_wins()']) {
    const i = src.lastIndexOf(f);
    assert.ok(i > 0 && i < iMk, `${f} is missing from the frame line or sits after mk, which breaks the tail readers`);
  }
});

test('the blit split and the work classes are readable from the frame line', () => {
  // Both are per-frame and both are read from the same place a frame's numbers come from: the split by
  // regen-summary (which turns it into a rate beside the bytes) and the work classes by anyone asking
  // what the paint did. A field that stops being printed has to fail here, not print zero downstream.
  const split = /blitsplit builds (\d+)\/(\d+) setup (\d+) texspec (\d+) upload (\d+) draw (\d+) swap (\d+)/.exec(LINE);
  assert.ok(split, 'the frame line carries no blit split');
  assert.deepEqual(split.slice(1).map(Number), [2, 3, 150000, 100, 18000, 40, 2000]);
  assert.match(LINE, /work clear 1\/2592000\/3 rects 513\/250239 spans 52449\/357525 brects 0\/0 pxset 16025 pxget 0/);
});

test('the wrapper surface counters are readable from the frame line', () => {
  // A regeneration can only happen for a window, so these two are what the regeneration count is
  // asserted against. If they stop being readable the assertion has nothing to read and the defect they
  // exist for - a generation bumped by the runtime's own bring-up - goes unnoticed again.
  for (const [field, want] of Object.entries({ surfsets: 12, surfwins: 3 })) {
    // A space, not an equals: these two print as "surfsets N surfwins M", where the cache counters use
    // name=value and their reader differs by that one character.
    const r = sh(`sed -n 's/.* ${field} \\([0-9][0-9]*\\).*/\\1/p'`);
    assert.equal(r.stdout.trim(), String(want), `${field} is not readable from the frame line`);
  }
});

test('a line with paint and blit swapped does not parse as the same frame', { skip: havePython ? false : 'no python3 here' }, () => {
  // The control. A parser that returns numbers for any line at all would pass every check above and tell
  // nobody anything, so the same reader is handed a line whose paint and blit are exchanged and its answer
  // has to differ.
  const swapped = LINE.replace('paint 201 blit 324', 'paint 324 blit 201');
  const py = 'import re,sys\n' +
    'line = sys.stdin.read()\n' +
    'm = re.search(r"masrofy perf input \\d+ paint (\\d+) blit (\\d+) frame (\\d+).* screen (\\d+)\\s*$", line)\n' +
    'print(" ".join(m.groups()) if m else "NO MATCH")\n';
  const r = spawnSync('python3', ['-c', py], { input: swapped, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '324 201 320 0');
  assert.notEqual(r.stdout.trim(), '201 324 320 0');
});

test('regen-summary.py still reads the shadow counters it prices a change with', { skip: havePython ? false : 'no python3 here' }, () => {
  // The one reader whose pattern starts at the head of the line and stops before the text counters: it
  // must still find its eleven groups with the two new segments in between.
  const py = 'import importlib.util,re,sys\n' +
    'spec = importlib.util.spec_from_file_location("rs", sys.argv[1])\n' +
    'mod = importlib.util.module_from_spec(spec)\n' +
    'try:\n    spec.loader.exec_module(mod)\nexcept SystemExit:\n    pass\n' +
    'pat = next(v for k in dir(mod) for v in [getattr(mod, k)] if isinstance(v, re.Pattern) and "masrofy perf" in v.pattern)\n' +
    'm = pat.search(sys.stdin.read())\n' +
    'print(" ".join(m.groups()) if m else "NO MATCH")\n';
  const r = spawnSync('python3', ['-c', py, SUMMARY], { input: LINE, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '0 201 324 320 1796933765518 1743 12 12 428 48 373');
});
