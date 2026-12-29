import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// A width cache must not answer one face with another face's width.
//
// shape::measure_ltr memoises a width under ttf::face_identity. On main that key is the file length
// plus four header bytes, and the tree contains two faces that agree on both: nulcmap_zero_adv.ttf
// and zero_adv.ttf are 732 bytes each with numTables=10 and searchRange=128, and their advances
// differ (one has zero advances, the other does not). Measured in one process, whichever face is
// measured second is answered with the first one's width.
//
// WHAT THIS ASSERTS IS THE HARM, NOT THE MECHANISM. Not that the identity differs - a test of the
// key alone would pass if someone changed the key and left the memo keyed on the wrong thing - but
// that measure returns the same width for a face whatever was measured before it, and that the two
// faces' widths differ. The rows print the identity too, so the cause is visible beside the harm
// when this fails.
//
// Two processes, one order each, because that is the only arrangement that shows it: within one
// process the memo hides the second face, and across two processes with one face each there is
// nothing to collide with.
const RUU = join(process.cwd(), 'bin', 'ruu.js');

function measure(order) {
  const r = spawnSync(process.execPath, [RUU, 'run', 'tests/face_identity_collision/main.ruu',
    '--cap=env', '--module-root=compiler/stdruu'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, FIC_ORDER: order } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const rows = {};
  for (const line of r.stdout.trim().split('\n')) {
    if (!line.startsWith('row ')) continue;
    const f = {};
    for (const kv of line.trim().split(' ').slice(1)) {
      const i = kv.indexOf('=');
      if (i > 0) f[kv.slice(0, i)] = kv.slice(i + 1);
    }
    rows[f.tag] = f;
  }
  for (const tag of ['A', 'B']) {
    assert.ok(rows[tag], order + ': the probe printed a row for face ' + tag + ': ' + r.stdout);
    assert.equal(rows[tag].ok, 'true', order + ': face ' + tag + ' parses');
  }
  return rows;
}

test('a width measured in one process does not depend on which face was measured first', () => {
  const ab = measure('ab');
  const ba = measure('ba');

  assert.notEqual(Number(ab.A.width), Number(ba.B.width),
    'the two fixture faces must have different advances, or this test cannot tell a cache hit ' +
    'from a coincidence: A=' + ab.A.width + ' B=' + ba.B.width);

  for (const tag of ['A', 'B']) {
    const first = Number(ab[tag].width);
    const last = Number(ba[tag].width);
    assert.equal(first, last,
      'face ' + tag + ' measured ' + first + ' fp when it was measured first and ' + last + ' fp ' +
      'when it was measured second, so the width cache answered it with the other face\'s width ' +
      '(identity ' + ab[tag].id + ' against ' + ba[tag].id + '); the width a face measures is a ' +
      'property of the face, not of what was measured before it');
  }
});
