// The verdict for a test run, as a pure function, so the rules can be fed lies in a test instead of
// being trusted because the runner "looked right" on the last run.
//
// The rule this exists for: a batch that STARTS files and reports results for none of them used to
// print "COMPLETE - 0 tests, 0 fail, 78 files asked". Nothing in that line was false and the whole
// line was a lie: 78 files were asked, no file answered, and it read as a pass.
//
// So a run is complete only when every file asked reported its own summary, the total is not zero,
// and nothing failed. A file that reported zero tests is named in the pass line rather than failed,
// because a file whose tests are all skipped is a legitimate zero and a silent batch is not.
export function verdict(asked, results) {
  const silent = results.filter((r) => !r.reported).map((r) => r.file);
  const empty = results.filter((r) => r.reported && r.tests === 0).map((r) => r.file);
  const tests = results.reduce((n, r) => n + (r.reported ? r.tests : 0), 0);
  const fails = results.reduce((n, r) => n + (r.reported ? r.fail : 0), 0);
  const why = [];
  if (silent.length) why.push(`${silent.length} of ${asked} files printed no summary (${silent.join(', ')})`);
  if (fails) why.push(`${fails} fail`);
  if (tests === 0) why.push('the run produced no results at all');
  if (asked === 0) why.push('no files were asked for');
  return { complete: why.length === 0, why, tests, fails, empty };
}
