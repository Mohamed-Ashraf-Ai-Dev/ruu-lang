// THE PIPEFAIL CLASS, HELD BY A TEST OVER THE GRAPH RATHER THAN BY A NOTE IN A ROW.
//
// `writer | grep -q` under pipefail is a latent defect: grep exits at the first match, the writer
// takes SIGPIPE, pipefail reports failure, and a guard reads a present string as missing. It is
// latent because it needs pipefail, and bash exports SHELLOPTS, so a script that never sets it
// inherits it from any caller that does. Release run 50774305580 redded on one of these twelve days
// after the row that lists them was opened, because nothing re-evaluated the class when the graph
// changed. This test is what re-evaluates it.
//
// Two assertions, and both matter:
//   1. No live site that is not in the baseline. A new `| grep -q` in a reachable script, or a new
//      `set ... pipefail` in a caller that makes an old site live, fails here and names the caller
//      that made it live.
//   2. No baseline site that has gone. When a site is fixed the baseline must be updated in the same
//      change, so the list shrinks deliberately and cannot quietly stop describing the tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan, liveSites } from '../tools/pf-caller-map.mjs';
import { execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const baseline = new Set(JSON.parse(readFileSync(join(root, 'tests/pipefail_baseline.json'), 'utf8')));
const report = scan(root);
const live = liveSites(report).map((s) => `${s.path}:${s.line}`).sort();
const liveSet = new Set(live);

test('the graph is read at all: a run that finds no setter has not looked', () => {
  // A green over an absence. If the detector stops matching the spellings the tree uses -
  // `set -euo pipefail` and `set -uo pipefail` as well as `set -o pipefail` - then every site below
  // becomes "unreachable" and this file passes while measuring nothing. It found 22 setters when it
  // was written; the assertion is that it still finds some, not that it finds exactly that number.
  assert.ok(report.setters.length > 0, 'no script sets pipefail: the detector is broken, not the tree');
  // And it scanned what git has, not what a directory walk happened to find: the count is compared
  // against the tree's own answer rather than a number typed here, so adding a script does not make
  // this fail and deleting one does not make it pass.
  const tracked = execFileSync('git', ['-C', root, 'ls-files', '*.sh'], { encoding: 'utf8' })
    .split('\n').map((l) => l.trim()).filter(Boolean).length;
  assert.equal(report.scripts.length, tracked, 'the scan must cover every tracked shell script');
});

test('no piped grep -q is live that the baseline does not name', () => {
  const added = live.filter((s) => !baseline.has(s));
  assert.deepEqual(added, [],
    `new live pipefail sites - each one is a guard that can read a present string as missing:\n` +
    added.map((s) => {
      const site = liveSites(report).find((l) => `${l.path}:${l.line}` === s);
      return `  ${s}  (live via ${site.via})\n    ${site.text}`;
    }).join('\n'));
});

test('every site the baseline names is still there', () => {
  const gone = [...baseline].filter((s) => !liveSet.has(s)).sort();
  assert.deepEqual(gone, [],
    `the baseline names sites that are no longer live. If they were fixed, remove them from ` +
    `tests/pipefail_baseline.json in this same change so the list keeps describing the tree; if ` +
    `they moved, the line numbers need re-recording:\n  ${gone.join('\n  ')}`);
});

test('every unreachable script says why, and the reason names what it does not set', () => {
  // A flag is a fact about today. A reason is checkable when the graph moves, and the graph moving
  // is exactly the event that made this row stale.
  const bad = report.scripts
    .filter((s) => !s.reachableFrom && s.sites.length)
    .filter((s) => !s.unreachableBecause || !/pipefail/.test(s.unreachableBecause));
  assert.deepEqual(bad.map((s) => s.path), [],
    'a script with sites and no reachable path must record why, naming the pipefail it does not get');
});
