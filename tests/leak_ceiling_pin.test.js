// Every ceiling in tools/leak/shapes.mjs is a measurement taken at the size the gate runs, plus one
// quantum of that measurement. The quantum is one block (or one byte) over the whole run, so it is
// 1/n - and that means the ceiling is only correct at the n it was measured at.
//
// That went wrong once, and a comment is what let it: the shapes file said "the rate does not depend
// on n", somebody pinned every ceiling at n=20,000 on the strength of it, and the gate - which runs
// --n=100000, ci.yml:2424 - then read fifteen ceiling breaches on rows that had not moved. The rate
// DOES depend on n for a fixture that builds a string from the loop index: ownership-interaction
// reads 20.00 B per iteration at n=20,000 and 21.00 B at n=100,000, one byte for the extra digit.
//
// So the pin is a value rather than a sentence, and this test holds it to the two things that can
// silently disagree with it: the size CI runs, and the size each row declares.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES, CEILING_PIN_N, runSize } from '../tools/leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The command the leak gate job runs. Read out of the workflow rather than restated here, because a
// second copy of the number is a second place for it to be wrong.
function ciLeakGateN() {
  const yml = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  const m = yml.match(/node tools\/leak-gate\.mjs[^\n]*--n=(\d+)/);
  assert.ok(m, 'no `node tools/leak-gate.mjs ... --n=N` line in ci.yml, so this test cannot check the pin against the size CI runs');
  return Number(m[1]);
}

test('the ceilings are pinned at the size the leak gate job runs', () => {
  const ciN = ciLeakGateN();
  assert.equal(CEILING_PIN_N, ciN,
    `the ceilings are pinned at n=${CEILING_PIN_N} but ci.yml runs the gate at n=${ciN}: a ceiling taken at another size reds rows that have not moved`);
});

test('every declared leak row has a ceiling, because a floor alone certifies a regression', () => {
  const leaks = SHAPES.filter((s) => s.expect === 'leak');
  assert.ok(leaks.length > 0, 'no declared leak rows at all, so this test is checking nothing');
  for (const s of leaks) {
    assert.equal(typeof s.ceilBlocks, 'number', `${s.shape} is a declared leak with no ceilBlocks: a row that binds only from below passes at any leak above its floor`);
    assert.equal(typeof s.ceil, 'number', `${s.shape} is a declared leak with no ceil: a row that binds only from below passes at any leak above its floor`);
  }
});

// THE CENSUS, AS ONE FACT. The loop above reports the first offending row; this states the whole
// table's answer in a single assertion, so the sentence "zero declared-leak rows without a ceiling"
// is something the suite holds rather than something a reader of a printout believes. It is written
// as an equality against an empty list rather than a count, because a count beside the thing it
// counts goes stale: the day a row is added the number is wrong, and the wrong number is then read
// as the table having changed shape. An empty list cannot go stale.
test('the census is zero declared-leak rows without a ceiling', () => {
  const missing = SHAPES.filter((s) => s.expect === 'leak'
    && !(typeof s.ceil === 'number' && typeof s.ceilBlocks === 'number'));
  assert.deepEqual(missing.map((s) => s.shape), [],
    'these declared-leak rows have a floor and no ceiling, so each of them passes at any leak above its floor');
});

// AND THE HOLE THE FILTER LEAVES. Every assertion above filters on `expect === 'leak'`, so a row can
// escape the rule by being re-labelled `freed` - which is exactly the edit that would be made by
// somebody whose row went red. A floor on a freed row is not a second, weaker statement: verdict.mjs
// returns from the exact-pair comparison before it reads the floor at all, so the field is inert and
// declaring it is the appearance of a bound that is not there. So the invariant is stated over EVERY
// row: a floor requires a ceiling, whatever the row calls itself.
test('no row carries a one-directional floor, whichever expectation it declares', () => {
  const oneWay = SHAPES.filter((s) => (typeof s.floor === 'number' || typeof s.floorBlocks === 'number')
    && !(typeof s.ceil === 'number' && typeof s.ceilBlocks === 'number'));
  assert.deepEqual(oneWay.map((s) => s.shape), [],
    'these rows carry a floor without a ceiling: a freed row is judged by its exact pair and does not need a floor, and a declared-leak row without a ceiling binds one way only');
});

test('each ceiling was pinned at the size its row actually runs at', () => {
  for (const s of SHAPES.filter((x) => typeof x.ceilBlocks === 'number')) {
    const ran = runSize(s);
    const pinned = s.pinN ?? CEILING_PIN_N;
    assert.equal(pinned, ran,
      `${s.shape} declares ${s.n !== undefined ? `n=${s.n}` : s.capN !== undefined ? `capN=${s.capN}` : 'no size'} and runs at ${ran}, but its ceiling was pinned at ${pinned}: the quantum is 1/${pinned} while the run is 1/${ran}`);
  }
});

test('a row that declares a size declares one the gate will honour at CI\'s size', () => {
  for (const s of SHAPES) {
    if (s.n === undefined) continue;
    assert.ok(s.n <= CEILING_PIN_N,
      `${s.shape} declares n=${s.n}, above the gate's ${CEILING_PIN_N}: at CI's size the row would not run where it says it does. A ceiling on the size is \`capN\`, which is a different word because it is a different thing`);
  }
});

// THE CAP, IN TWO PARTS. A cap is a belt against the counter's table, and a belt that quietly shortens
// a measurement is the defect above one level down. So a cap says why, a counter cap carries the load
// the arithmetic gives, and a cap may not bind at the size the gate runs.
const COUNTER_CAP = (() => {
  const c = readFileSync(join(root, 'tools', 'leak', 'mtrack_live.c'), 'utf8');
  const m = c.match(/#define CAP \(1u\s*<<\s*(\d+)\)/);
  assert.ok(m, 'no `#define CAP (1u<<N)` in tools/leak/mtrack_live.c, so this test cannot check a load figure against the table it names');
  return 1 << Number(m[1]);
})();

test('a row with a cap says why, and a counter cap carries the load the table arithmetic gives', () => {
  const REASONS = new Set(['counter-capacity', 'cost', 'history']);
  const capped = SHAPES.filter((s) => s.capN !== undefined);
  assert.ok(capped.length > 0, 'no capped rows at all, so this test is checking nothing');
  for (const s of capped) {
    assert.ok(REASONS.has(s.capReason),
      `${s.shape} carries capN=${s.capN} with capReason ${JSON.stringify(s.capReason)}: a cap with no stated reason is a guess wearing a field name, and whoever reads it next will trust it`);
    if (s.capReason !== 'counter-capacity') continue;
    const pinN = s.pinN ?? CEILING_PIN_N;
    const rate = s.ceilBlocks - 1 / pinN;   // the ceiling is the measurement plus one quantum
    const blocksAtCap = rate * s.capN;
    const load = blocksAtCap / COUNTER_CAP;
    assert.ok(Math.abs(load - s.capLoad) < 0.0005,
      `${s.shape}: ${rate} blocks/iteration x capN ${s.capN} = ${blocksAtCap} blocks, which is load ${load.toFixed(3)} of the counter's ${COUNTER_CAP} slots, but the row declares capLoad ${s.capLoad}`);
    assert.ok(s.capLoad < 0.95,
      `${s.shape}: capLoad ${s.capLoad} is at or past the measured cliff - the instrument reported no lost insert at load 0.954 and saturation at load 1.000`);
  }
});

test('a cap may not bind below the size the gate runs, because that is a shorter run wearing the gate name', () => {
  for (const s of SHAPES) {
    if (s.capN === undefined || s.n !== undefined) continue;   // a row that declares its own n measures there by design
    assert.ok(s.capN >= CEILING_PIN_N,
      `${s.shape} is capped at ${s.capN} while the gate runs ${CEILING_PIN_N}: the row would silently measure at ${s.capN} and the verdict would still say ${CEILING_PIN_N}. Raise the cap, or declare n: ${s.capN} if the row is meant to measure at its own size`);
  }
});
