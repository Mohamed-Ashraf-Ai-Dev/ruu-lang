// tz:: - zone-aware time off a generated table, the same answer on every backend.
//
// A clock is the one place where "same on every backend" cannot be checked by running a test on one
// machine: the host's zoneinfo, the phone's, and a browser's Intl all drift apart silently. So the rules
// are read once by tools/tzgen.py into compiler/stdruu/tz_table.ruu and the evaluator is a binary search
// in Ruu. These tests pin three things: the text at a fixed instant (never now(), so the test cannot
// fail in March for a reason nobody can reproduce), the two places Cairo's clocks are not a function of
// the wall clock - the spring gap and the autumn repeated hour - and the table being exactly what the
// generator produces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.tzz-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// 2026-07-01T12:00:00Z: Cairo is on EEST (+03:00), London on BST, New York on EDT, Kolkata never
// changes. One instant, four wall clocks.
const T = 1782907200;
// Cairo's spring-forward: the clocks go from 00:00 to 01:00 on 24 April 2026, so local 00:30 that day
// never happened. Its autumn change: on 29 October 2026 the clocks go back at 24:00, so local 23:30
// happens twice, once at +03:00 and once at +02:00.
const GAP_LOCAL = 1776990600; // 2026-04-24T00:30 as a wall-clock number
const AMB_LOCAL = 1793316600; // 2026-10-29T23:30 as a wall-clock number
const AMB_EARLIER = 1793305800; // +03:00, 20:30Z
const AMB_LATER = 1793309400; // +02:00, 21:30Z

const SRC = `import tz;
fn main() {
  print(tz::tzdata_version());
  match tz::format_iso("Africa/Cairo", ${T}) { Ok(s) => { print(s) } Err(e) => { print(e.code) } }
  match tz::format_iso("UTC", ${T}) { Ok(s) => { print(s) } Err(e) => { print(e.code) } }
  match tz::format_iso("Europe/London", ${T}) { Ok(s) => { print(s) } Err(e) => { print(e.code) } }
  match tz::format_iso("America/New_York", ${T}) { Ok(s) => { print(s) } Err(e) => { print(e.code) } }
  match tz::format_iso("Asia/Kolkata", ${T}) { Ok(s) => { print(s) } Err(e) => { print(e.code) } }
  // A local time that does not exist is refused, never shifted.
  match tz::to_utc("Africa/Cairo", ${GAP_LOCAL}) { Ok(v) => { print("shifted " + to_string(v)) } Err(e) => { print(e.code) } }
  // A local time that happens twice: the earlier occurrence by default, the later one when the caller
  // names the offset it means.
  match tz::to_utc("Africa/Cairo", ${AMB_LOCAL}) { Ok(v) => { print(to_string(v)) } Err(e) => { print(e.code) } }
  match tz::to_utc_with("Africa/Cairo", ${AMB_LOCAL}, 7200) { Ok(v) => { print(to_string(v)) } Err(e) => { print(e.code) } }
  match tz::to_utc_with("Africa/Cairo", ${AMB_LOCAL}, 10800) { Ok(v) => { print(to_string(v)) } Err(e) => { print(e.code) } }
  // A local time that exists exactly once is the same answer with or without a preference.
  match tz::to_utc_with("Africa/Cairo", ${T} + 10800, 7200) { Ok(v) => { print(to_string(v)) } Err(e) => { print(e.code) } }
  print(to_string(tz::has_zone("Africa/Cairo")) + "," + to_string(tz::has_zone("Mars/Olympus")));
}
`;

const WANT = [
  '2026f',
  '2026-07-01T15:00:00+03:00',
  '2026-07-01T12:00:00+00:00',
  '2026-07-01T13:00:00+01:00',
  '2026-07-01T08:00:00-04:00',
  '2026-07-01T17:30:00+05:30',
  'tz::gap',
  String(AMB_EARLIER),
  String(AMB_LATER),
  String(AMB_EARLIER),
  String(T),
  'true,false',
].join('\n');

for (const backend of ['js', 'llvm']) {
  test(`zone time prints exactly this on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const f = join(dir, 'prog.ruu');
    writeFileSync(f, SRC);
    const out = join(dir, `prog-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 120000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), WANT, r.stdout);
  });
}

// The committed table must be exactly what the generator produces: not "it parses", because the first
// hand-fix, or the first regenerate against a different tzdata with the version string edited by hand,
// leaves a table that is neither what the generator says nor what the data says.
const ROW = /^\s*v\.push\(\((-?\d+), (-?\d+), "([^"]*)"\)\);/;
const FIELDS = ['utc_second', 'offset_seconds', 'abbreviation'];

// Name the first difference as zone, row and field. A bare byte offset is a test the next person skips.
// The generation date is the one line that legitimately differs between two runs of the same data, so it
// is blanked on both sides rather than compared: everything else, including the tzdata version, must match
// exactly. A test that failed every midnight would be turned off within a week.
const DATED = /^\/\/ generated: \d{4}-\d{2}-\d{2}$/;
const undate = (text) => text.split('\n').map((l) => (DATED.test(l) ? '// generated: (date)' : l));

function firstDifference(committed, generated) {
  const a = undate(committed);
  const b = undate(generated);
  let zone = '(header)';
  let row = 0;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const ca = a[i];
    const cb = b[i];
    const z = /^\/\/ (\S+): (\d+) transitions/.exec(ca || '');
    if (z) { zone = z[1]; row = 0; }
    if (ca === cb) { if (ROW.test(ca || '')) row++; continue; }
    if (ca === undefined) return `${zone}: the committed table ends at line ${i + 1}, the generator writes more (row ${row + 1})`;
    if (cb === undefined) return `${zone}: the committed table has an extra line ${i + 1} (row ${row + 1}): ${ca.trim().slice(0, 60)}`;
    const ra = ROW.exec(ca);
    const rb = ROW.exec(cb);
    if (ra && rb) {
      for (let k = 0; k < 3; k++) {
        if (ra[k + 1] !== rb[k + 1]) {
          return `${zone}, row ${row + 1} (utc_second ${ra[1]}): ${FIELDS[k]} is ${ra[k + 1]} in the committed table, the generator says ${rb[k + 1]}`;
        }
      }
    }
    return `line ${i + 1} differs:\n  committed: ${ca.trim().slice(0, 120)}\n  generated: ${cb.trim().slice(0, 120)}`;
  }
  return null;
}

test('the diff message names the zone, the row and the field', () => {
  const table = readFileSync(join(root, 'compiler/stdruu/tz_table.ruu'), 'utf8');
  const lines = table.split('\n');
  const at = lines.findIndex((l) => /^\/\/ Africa\/Cairo:/.test(l));
  assert.ok(at >= 0, 'the Cairo section is in the table');
  // Negative control: move one offset by an hour and check the report points at it.
  const first = lines.findIndex((l, i) => i > at && ROW.test(l));
  assert.ok(first > at, 'the Cairo section has rows');
  const bent = lines.slice();
  bent[first] = bent[first].replace(/\((-?\d+), (-?\d+),/, (m, s, o) => `(${s}, ${Number(o) + 3600},`);
  assert.notEqual(bent[first], lines[first], 'the negative control changed a row');
  const msg = firstDifference(bent.join('\n'), table);
  assert.match(msg, /Africa\/Cairo, row 1/, msg);
  assert.match(msg, /offset_seconds/, msg);
});

// The generator reads compiler/stdruu/tzdata/, never the host's /usr/share/zoneinfo. That distinction is
// the point of the pin: with the host as the input this test went red because a CI runner's image had a
// newer tzdata than the committed table, which is a false red and would have been turned off. The two
// tests below are the two directions: the table must match a fresh generation from the pinned input, and
// the generation must not change when the machine's zone database is pointed somewhere else.
const GENERATOR = join(root, 'tools/tzgen.py');
const TABLE = join(root, 'compiler/stdruu/tz_table.ruu');

function generate(env) {
  return spawnSync('python3', [GENERATOR], { encoding: 'utf8', timeout: 120000, env: { ...process.env, ...env } });
}

test('the committed table is exactly what tools/tzgen.py produces from the pinned tzdata', (t) => {
  const gen = generate({});
  if (gen.error || gen.status !== 0) return t.skip('python3 is not available in this environment');
  const committed = readFileSync(TABLE, 'utf8');
  const diff = firstDifference(committed, gen.stdout);
  assert.equal(diff, null, `compiler/stdruu/tz_table.ruu is not what tools/tzgen.py produces: ${diff}`);
});

test('the generation does not depend on the machine\'s zone database', (t) => {
  // TZPATH is what python's zoneinfo searches; pointing it at nothing proves the generator is not
  // reading the host. TZ picks the machine's own zone for anything that asks the process for local time.
  const base = generate({});
  if (base.error || base.status !== 0) return t.skip('python3 is not available in this environment');
  const moved = generate({ TZPATH: '/nonexistent-zoneinfo', TZ: 'Asia/Tokyo', PYTHONTZPATH: '/nonexistent-zoneinfo' });
  assert.equal(moved.status, 0, moved.stderr);
  assert.equal(moved.stdout, base.stdout, 'the table changed when the machine\'s zone database was moved, so the machine is an input');
});

test('the version line and the pinned VERSION file agree', () => {
  const version = readFileSync(join(root, 'compiler/stdruu/tzdata/VERSION'), 'utf8').trim();
  const table = readFileSync(TABLE, 'utf8');
  assert.match(version, /^\d{4}[a-z]$/, `VERSION should hold a release like 2026f, not ${JSON.stringify(version)}`);
  assert.ok(table.includes(`pub const TZDATA_VERSION: string = "${version}";`), `tz_table.ruu does not carry the pinned version ${version}`);
  const generator = readFileSync(GENERATOR, 'utf8');
  assert.ok(generator.includes('ZoneInfo.from_file'), 'tools/tzgen.py should read the vendored files with ZoneInfo.from_file');
  assert.ok(!/from zoneinfo import[^\n]*TZPATH/.test(generator), 'tools/tzgen.py imports TZPATH, which searches the host zone database');
});
