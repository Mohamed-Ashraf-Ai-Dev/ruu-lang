// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// ONE DEFINITION OF WHAT "LEAK" MEANS. Two tools judge leak rows and both import this:
//
//   tools/leak-check.mjs  the per-PR measurement: builds each program, runs it at n and 2n, judges.
//   tools/leak-gate.mjs   the nightly verdict step: reads that measurement's JSON and judges again.
//
// It is one file because the rule was written twice and the two copies drifted. Both tested the pair
// for an exact zero; only one of them printed the residual that failed. The other printed a bare
// "LEAK (exact counter)" beside a row reading 0.00 blocks/it and 0.00 B/it, which is a message that
// contradicts its own evidence, and it was the copy the nightly actually ran. A rule written as a list
// in two places is the recurring defect in this repo - two hardcoded shape lists, four names, five
// arity sites - so the word LEAK is decided here and nowhere else.

// The pair's raw difference, undivided: the number that failed, not a two-decimal quotient of it.
export const sgn = (v) => (typeof v === 'number' && v > 0 ? `+${v}` : String(v));

// FULL PRECISION. String() round-trips the exact double, so a residual of 0.000004 prints as
// 0.000004 and a smaller one prints in exponent form - never as 0.00 beside a verdict that says LEAK.
export const exactNum = (v) => String(v);

export const pairResidual = (r) =>
  `${sgn(r.exactDeltaBlocks)} blocks and ${sgn(r.exactDeltaBytes)} bytes between n=${r.rowN} and 2n, `
  + `i.e. ${exactNum(r.blocksPer)} blocks/call and ${exactNum(r.bytesPer)} B/call`;

// The exact pair is judged for EQUALITY and has no bar to move: a shape that retains nothing reports
// the same [blocks, bytes] at n and at 2n, because every constant cancels and only a per-iteration
// term survives. A residual that is small enough to print as 0.00 is still a residual, so the verdict
// prints it rather than rounding it away.
export const exactFreed = (r) => r.blocksPer === 0 && r.bytesPer === 0;

// floors: {floor, floorBlocks} for a declared row. leak-check carries them on the row from the table;
// leak-gate looks them up in the same table. Either way there is one comparison, here.
// A FLAT PAIR IS NOT EVIDENCE UNLESS THE SHAPE BUILT SOMETHING. A freed row reads zero when the pair
// at n and 2n is identical, and a fixture that constructs a static literal allocates nothing at all -
// so it reads the same zero as a shape that allocates and frees correctly. The leak side has had the
// counterpart of this guard since the rebind_push near-miss (baselineBlocks < rowN/2 -> THE SHAPE DID
// NOT RUN); the freed side never got one, and main's structstring row has been green on a body that
// cannot allocate since the day it was written.
//
// The signal is the counter's allocs= line: how many times the program asked for memory. A shape
// that builds its value per iteration asks at least once per iteration, so anything under half a
// request per iteration did not build anything worth measuring. Half rather than one because a shape
// may build once per two iterations and still be real; the guard is for ZERO, not for arithmetic.
export const ALLOCS_PER_MIN = 0.5;
export const allocatedSomething = (r) =>
  typeof r.allocsPer === 'number' && r.allocsPer >= ALLOCS_PER_MIN;

// THE CAP'S SENTENCE, IN ONE PLACE, because two readers need it: judge() below, and the line
// tools/leak-check.mjs prints for every row. A second copy of this comparison is how the two tools
// drifted once already.
export function capVerdict(r, floors = {}) {
  const cap = floors.capBytes ?? r.capBytes;
  if (typeof cap !== 'number') return null;
  const atN = floors.atN ?? r.atN ?? r.rowN;
  if (typeof r.boundedBytes !== 'number') {
    return `CAP NOT MEASURED (the row declares ${cap} B at n=${atN} and no total was read: a cap nobody measured is not a pass)`;
  }
  if (r.boundedBytes > cap) {
    return `LEAK OVER ITS CAP (${r.boundedBytes} B at n=${r.boundedAt ?? atN}, cap ${cap} B)`;
  }
  return null;
}

// WHERE A ROW'S PEAK-RSS FIGURE CAN SPEAK AT ALL. One page of peak-RSS swing is the witness's
// resolution, so at a row's own n it is PAGE_SWING_BYTES / n bytes per iteration; at or above the 8 B
// bar the witness cannot decide anything on that row and its count is a coin flip. At n=2,000 that
// resolution is 162.5 B/iteration, twenty times the bar, and the same three rows read
// -6.1 / +41.0 / -14.3, then +63.5 / -4.1 / -30.7, then +6.1 / -100.4 / +20.5 with the exact counter at
// 0.00 / 0.00 throughout - one page of swing, and one of those runs was read as a finding and retracted
// six hours later with no field of any row changed. THE EXACT COUNTER IS THE ONLY READER THAT CAN SPEAK
// AT THAT SIZE.
//
// WHICH n, READ OFF THE ROW RATHER THAN OFF ONE FIELD. This used the table's n and the record's n and
// NOT the record's rowN, so a row that declared only rowN got null, fell through the `res !== null`
// guard, and was classed DECIDABLE at whatever its own n implied. The four bytes rows survived that
// only because their rowN is 100,000, where the answer is 3.25 B and "decidable" is right: the class
// was open and the instance was lucky. Reading whichever field the row declares closes the class
// without an exemption list.
export const PAGE_SWING_BYTES = Math.round(0.31 * 1024 * 1024);
export function rssResolution(row, rec) {
  const n = Number(row?.n ?? rec?.n ?? rec?.rowN ?? 0);
  return n > 0 ? PAGE_SWING_BYTES / n : null;
}
export const rssUndecidable = (row, rec, bar) => {
  const res = rssResolution(row, rec);
  return res !== null && res >= bar;
};

export function judge(r, floors = {}) {
  // A DECLARED TOTAL IS JUDGED FOR EVERY ROW THAT DECLARES ONE, BEFORE THE RATE, because the rate
  // cannot see a one-time allocation and the rows that most need a total are the ones the rate calls
  // clean. A constant allocated once and never freed reads the same at n and at 2n, so it cancels in
  // the pair, sits under any per-iteration ceiling, and clears any floor - every other judgement in
  // this file is a rate judgement and every one of them is blind to it.
  //
  // This check used to live only inside the `kind: 'bounded'` branch below, which meant a row that
  // declared a cap without also calling itself bounded was measured nowhere and judged nowhere: a
  // declaration that could not fail. A cap is a fact about the row, not a property of one kind, so it
  // is read off the row and judged first, and the branch below keeps only its message.
  const capSaid = capVerdict(r, floors);
  if (capSaid) return capSaid;
  const floor = floors.floor ?? r.floor ?? 0;
  const floorBlocks = floors.floorBlocks ?? r.floorBlocks ?? 0;
  if (r.expect === 'freed') {
    if (!exactFreed(r)) return `LEAK (exact counter): ${pairResidual(r)}`;
    // A WRONG ANSWER IS A PROGRAM RED TOO, and the pair cannot see it: a free that lands on the wrong
    // block, a load ordered before the store, a value dropped on the floor - every one of those leaves
    // [blocks, bytes] flat at n and 2n. A row that declares the answer its fixture prints (ranAnswer in
    // tools/leak/shapes.mjs) is judged on that answer HERE, because this is the one place both readers
    // judge from: a rule the measurement applied and the gate did not would pass a row the tool reds,
    // and the gate would then be the reader that says a wrong program is clean.
    if (r.answerWrong) {
      return `THE ANSWER MOVED: ${r.answerWhy ?? `the fixture printed "${r.answerActual}" at n=${r.rowN}, and the row declares "${r.answerExpected}"`}`;
    }
    // Only when the counter could report allocations at all: an older counter prints no allocs= and
    // a null here means "not measured", which must not be read as "allocated nothing".
    if (typeof r.allocsPer === 'number' && !allocatedSomething(r)) {
      return `ALLOCATED NOTHING (${exactNum(r.allocsPer)} allocations per iteration at n=${r.rowN}: the fixture builds no value at run time, so a flat pair proves nothing)`;
    }
    return 'zero';
  }
  if (r.kind === 'bounded') {
    return typeof r.boundedBytes === 'number' && r.boundedBytes <= r.capBytes
      ? `bounded, declared (${r.boundedBytes} B at n=${r.boundedAt}, cap ${r.capBytes} B)`
      : `LEAK OVER ITS CAP (${r.boundedBytes} B at n=${r.boundedAt}, cap ${r.capBytes} B)`;
  }
  // A CEILING IS THE OTHER DIRECTION AND A DIFFERENT DEFECT. A floor holds a declared leak: under it,
  // the leak went away. A ceiling holds a construct we believe clean: over it, a shape that measured
  // flat has started leaking. The two must not print the same sentence, because they are different
  // defects with different owners - one is a fix landing, the other is a regression in code nobody
  // suspected. So a breach is named before the floor logic can call the row stale.
  const ceil = floors.ceil ?? r.ceil;
  const ceilBlocks = floors.ceilBlocks ?? r.ceilBlocks;
  if (typeof ceil === 'number' || typeof ceilBlocks === 'number') {
    if (r.bytesPer > (ceil ?? Infinity) || r.blocksPer > (ceilBlocks ?? Infinity)) {
      return `CEILING BREACHED (over ${ceilBlocks ?? '-'} blocks / ${ceil ?? '-'} B: a construct measured clean has started leaking - not a floor problem, and not a fix landing)`;
    }
  }
  if (r.expect === 'leak' || r.expect === 'retained') {
    // TWO AXES, TWO FLOORS, AND THE LINE MUST NAME THE ONE THAT FAILED. A leak row is judged on
    // bytes per iteration AND on blocks per iteration, and this used to answer "under its N floor"
    // naming only the bytes floor, while the gate's own VACUOUS line quoted the BLOCKS number - so a
    // row above its blocks floor and under its bytes floor produced a line that printed the axis that
    // passed and never mentioned the one that failed. The failing axis is named first, with its
    // number and its floor, and the other axis follows with its own.
    const label = r.expect === 'leak' ? 'LEAK MISSING' : 'RETENTION LOST';
    const bytesUnder = !(r.bytesPer >= floor);
    const blocksUnder = !(r.blocksPer >= floorBlocks);
    const rate = (x) => Number(x).toFixed(2);
    const b = `bytes/iteration ${rate(r.bytesPer)} against a floor of ${floor}`;
    const k = `blocks/iteration ${rate(r.blocksPer)} against a floor of ${floorBlocks}`;
    // A FLOOR IS CALIBRATED AT ONE N, SO A RUN AT ANOTHER N CANNOT ANSWER IT. This is checked before
    // either verdict, because the rate itself moves with the sample: ownership-edge-closure-return
    // reads 26.00 B/iteration at n=100000 and 22.00 at n=2000 against a floor of 23, so `--n` alone
    // turned a pinned leak into "the leak stopped leaking". The honest third answer is UNPROVEN with
    // its reason - not a pass and not a fail - and it is the same shape the device suite uses for a
    // capture it could not take.
    const declaredN = typeof r.declaredN === 'number' ? r.declaredN : r.n;
    if (typeof declaredN === 'number' && typeof r.rowN === 'number' && declaredN !== r.rowN) {
      return `UNPROVEN floor calibrated at n=${declaredN}, measured at n=${r.rowN}: ${b}, ${k}`;
    }
    if (bytesUnder && blocksUnder) return `${label} ${b} and ${k}`;
    if (bytesUnder) return `${label} ${b} (${k}, above its floor)`;
    if (blocksUnder) return `${label} ${k} (${b}, above its floor)`;
    return r.expect === 'leak'
      ? `leak, declared (${b}, ${k})`
      : `retained, declared (${b}, ${k})`;
  }
  return 'unknown expectation';
}
