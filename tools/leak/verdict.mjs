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
// IS THE RATE A RATE AT THIS SIZE? A per-iteration figure measured over one pair of sizes is a rate at
// that pair and nowhere else: six rows in this table read 2.00 blocks / 21.0 B on three trees at
// n=20,000 and doubled only at n=100,000, while every ceiling they were judged against had been pinned
// at the smaller size. So the row is measured over two pairs - (n/2, n) and (n, 2n) - and the two BLOCK
// slopes must agree, because blocks are the quantity this repo asserts everywhere ("blocks match
// exactly and blocks are the assertion").
//
// WHY BLOCKS AND NOT BYTES. A fixture whose own input grows with the loop index has a byte rate that
// genuinely grows with n - `to_string(i) + "-owned"` is one character longer at n=100,000 than at
// n=20,000 - and that is the fixture's text, not a defect. Judging bytes would red every such row for
// a property of its own source. The byte pair is PRINTED either way, so the movement is visible rather
// than absorbed.
//
// RED BY DEFAULT, DECLARED ESCAPE, AND THE DECLARATION MUST NAME THE MECHANISM. A row whose block
// slopes disagree is NOT A RATE AT THIS n and fails. It can be declared with `nDependent`, and the
// declaration is not the word: it names the mechanism, in the same shape as the `why` on a row that is
// above zero. A declaration with no mechanism is itself a failure, because a declaration nobody can
// check is how a strict rule becomes a rule people delete.
export const N_DEPENDENT_MIN_MECHANISM = 40;

export function sizeInvariant(r, floors = {}) {
  // A bounded row is not a rate at all - its rate falls with n by design - so it is never asked.
  if (r.kind === 'bounded') return null;
  if (typeof r.blocksPer !== 'number' || typeof r.blocksPerHalf !== 'number') return null;
  if (r.blocksPer === r.blocksPerHalf) return null;
  const decl = floors.nDependent ?? r.nDependent;
  const mech = typeof decl === 'string' ? decl.trim() : '';
  const pairText = `${exactNum(r.blocksPerHalf)} blocks/call between n/2 and n against ${exactNum(r.blocksPer)} between n and 2n`
    + ` (bytes ${exactNum(r.bytesPerHalf)} against ${exactNum(r.bytesPer)})`;
  if (mech.length >= N_DEPENDENT_MIN_MECHANISM) return `n-dependent, declared: ${pairText} - ${mech}`;
  // A declaration that is present and says nothing is not the same as no declaration: somebody tried,
  // and the message has to say what is missing rather than repeat the default.
  if (decl !== undefined && decl !== null) return `NOT A RATE AT THIS n, AND THE DECLARATION NAMES NO MECHANISM: ${pairText} - declared "${mech}", which is under the ${N_DEPENDENT_MIN_MECHANISM}-character minimum a mechanism needs`;
  return `NOT A RATE AT THIS n: ${pairText} - a per-iteration figure that moves with the size is a total, not a rate; declare it with nDependent naming the mechanism, or fix the shape`;
}

export function judge(r, floors = {}) {
  const floor = floors.floor ?? r.floor ?? 0;
  const floorBlocks = floors.floorBlocks ?? r.floorBlocks ?? 0;
  // A bounded row is not a rate at all - its rate falls with n by design - so it is never asked to be
  // size-invariant. Everything else is asked before it is judged on its value, because a number that
  // is not a rate cannot be compared to a floor or a ceiling.
  const si = sizeInvariant(r, floors);
  if (si) return si;
  if (r.expect === 'freed') return exactFreed(r) ? 'zero' : `LEAK (exact counter): ${pairResidual(r)}`;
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
    const under = !(r.bytesPer >= floor && r.blocksPer >= floorBlocks);
    if (under) return r.expect === 'leak' ? `LEAK MISSING (under its ${floor} floor)` : `RETENTION LOST (under its ${floor} floor)`;
    return r.expect === 'leak' ? `leak, declared (floor ${floor})` : `retained, declared (floor ${floor})`;
  }
  return 'unknown expectation';
}
