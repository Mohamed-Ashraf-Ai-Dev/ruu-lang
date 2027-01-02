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
  // A DECLARED TOTAL HAS TWO SIDES, AND THIS HAD ONE UNTIL 2 JAN. capBytes reds a total that grows; a
  // total that FALLS - a chunk that started being freed, a fixture that stopped taking nodes - passed
  // the cap in silence, which is the same hole a rate row would have with a floor and no ceiling. The
  // map arena chunk's rows carry both, and the number is the same on each side: the cap IS the
  // measurement, so any movement in either direction is a red.
  const floorB = floors.floorBytes ?? r.floorBytes;
  if (typeof cap !== 'number' && typeof floorB !== 'number') return null;
  const atN = floors.atN ?? r.atN ?? r.rowN;
  if (typeof r.boundedBytes !== 'number') {
    return `CAP NOT MEASURED (the row declares ${cap ?? floorB} B at n=${atN} and no total was read: a cap nobody measured is not a pass)`;
  }
  if (typeof cap === 'number' && r.boundedBytes > cap) {
    return `LEAK OVER ITS CAP (${r.boundedBytes} B at n=${r.boundedAt ?? atN}, cap ${cap} B)`;
  }
  if (typeof floorB === 'number' && r.boundedBytes < floorB) {
    return `UNDER ITS DECLARED TOTAL (${r.boundedBytes} B at n=${r.boundedAt ?? atN}, declared at least ${floorB} B) - the shape no longer allocates what it declares: a total that falls is a fix landing or a shape that stopped running, and either way a person moves the row in tools/leak/shapes.mjs with a reason that names the commit`;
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
  // A DECLARED KNOWN DEFECT IS REPORTED, NOT RED, AND IT GOES STALE LIKE ANY OTHER DECLARATION.
  // A row can pin a defect that is open on this tree - the local half of the module-var store is one:
  // a place stored into a local that outlives its block is not copied, so clear() frees the block and
  // the print reads it. The fixture prints its value and declares the value it SHOULD print, so the
  // symptom is an answer mismatch rather than a shrug at a flat count. Judged here, in the one place
  // both readers judge from, and judged in both directions: while the defect is open the row says so
  // and is not a red; the moment the answer becomes the one it should print, the declaration is stale
  // and the row IS a red, because a fix that lands without removing the declaration would leave the
  // table claiming a defect that no longer exists.
  if (r.knownDefect) {
    if (r.answerWrong) return `KNOWN DEFECT (declared, ${r.knownDefect.row}): the fixture printed "${r.answerActual}" at n=${r.rowN} where it should print "${r.answerExpected}" - ${r.knownDefect.why}`;
    if (r.answerExpected != null) return `STALE DEFECT DECLARATION (${r.knownDefect.row}): this row declares a defect that no longer reproduces - it prints the answer it should, so remove knownDefect from the row and the todo with it`;
  }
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
    // THE BAND IS NAMED WHEN THE ROW DECLARES ONE. A row that pins a total on both sides is a row
    // where any movement is a red, so its line says so: "declared 1,642,636..1,642,636 B" reads as
    // the exact number it is, and a reader can see that the row is not a cap with slack under it.
    const band = typeof r.floorBytes === 'number' ? `declared ${r.floorBytes}..${r.capBytes} B` : `cap ${r.capBytes} B`;
    return typeof r.boundedBytes === 'number' && r.boundedBytes <= r.capBytes
      ? `bounded, declared (${r.boundedBytes} B at n=${r.boundedAt}, ${band})`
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
    const under = !(r.bytesPer >= floor && r.blocksPer >= floorBlocks);
    if (under) return r.expect === 'leak' ? `LEAK MISSING (under its ${floor} floor)` : `RETENTION LOST (under its ${floor} floor)`;
    return r.expect === 'leak' ? `leak, declared (floor ${floor})` : `retained, declared (floor ${floor})`;
  }
  return 'unknown expectation';
}
