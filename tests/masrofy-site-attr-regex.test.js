// The site-attr step reads the instrument's reliability line out of a device log. That line gains fields
// as the instrument learns more (free_sites was added beside drop_missed), and a pattern that names the
// fields in order silently stops matching the line it exists to read: run 48833046374 refused with "no
// SITEINSTR lost= line" for a line that was printed, and the only fault was the pattern.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const script = readFileSync('.github/ci/masrofy-site-attr.sh', 'utf8');
const re = /grep -oE '(SITEINSTR lost=.*?)' "\$SHOTS\/site-\$tag-log\.txt"/.exec(script);
assert.ok(re, 'the reliability grep is not in masrofy-site-attr.sh any more, so this test guards nothing');
const pattern = new RegExp(re[1]);

const lines = [
  'SITEINSTR lost=0 cap=524288 used=251747 grows=4 tab_bytes=8388608 drop_missed=465135',
  'SITEINSTR lost=0 cap=524288 used=276620 grows=4 tab_bytes=8388608 free_sites=568 drop_missed=463971',
  'SITEINSTR lost=3 cap=524288 used=1 grows=1 tab_bytes=8388608 free_sites=1 drop_missed=2 UNRELIABLE: the survivor table lost inserts, so the live column under-counts',
];
for (const line of lines) {
  test(`the pattern reads a reliability line it was not written for: ${line.slice(0, 40)}...`, () => {
    const m = pattern.exec(line);
    assert.ok(m, `the pattern does not match: ${line}`);
    assert.equal(m[0].startsWith('SITEINSTR lost='), true);
  });
}
test('and it does not match a table line that is not a reliability line', () => {
  assert.equal(pattern.test('SITEINSTR table rows=507 path=/data/user/0/x/files/site-table.txt'), false);
});
