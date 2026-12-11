# Independent testing

What this directory is: an oracle written from docs/REFERENCE.md, a seeded program generator, and a
runner that compares the model, the interpreter and the three compiled backends on the same
program. The measurements live in COVERAGE.md. This page states the one rule that keeps the lane
honest, because the next person to widen the generator will otherwise build the same shape.

## One duplicate commit, on purpose

`3268fec3` in this branch is the same change as `1f465557` in the self-contained contract set: the
interpreter's `callFn` name resolution and the llvm contract site, four lines in two files. It stays
here until that set lands, because the contract fixtures in this branch are red without it, and a
branch whose own tests are red at its own head is not one to queue. Once the set is in, this commit
replays as empty and drops out by itself at the next re-cut. Do not "fix" the duplicate by deleting
either side before then.

## The rule

**A differential that compares generated programs against the generator's own declaration tests the
generator, not the language. It only becomes a differential when the oracle is something other than
the thing that produced the input.**

Two measured instances, both on 10 Dec 2026:

- The generated trap programs declare their own expected trap message, so a model whose `%` message
  read "division by zero" produced no finding when the message was reverted: seed 2, zero findings.
  The comparison was the declaration against itself. The model's message is now pinned directly in
  tests/indep.test.js.
- The generator emitted `/` by zero and never `%`, so a backend printing the division message for
  `%` was unreachable by construction. A gap in the input space is not a gap in coverage; it is an
  absence of coverage that reads as coverage. The operator set is one list now, `TRAP_DIV_OPS` in
  gen.mjs.

## The third rule: an agreement is evidence only if what was agreed on is recorded

**Two runs that both print nothing are identical, and a native binary exiting 0 in a millisecond
having printed nothing is a harness that did not run the program.**

The first version of tools/indep/sweep.mjs compared a run to a second run of the same artifact and
called a pair clean when the bytes matched. It recorded neither the line count nor whether that count
was the one the model expects, so the emptiest possible run passed. Every row now carries both, and a
mismatch fails the sweep.

## The fourth rule: a backend may not print an answer the interpreter did not

**A compiled backend may refuse a program at build or trap at run; it may not print output the
interpreter did not print, and it may not print a prefix of an answer and then fail.**

Failing loudly is a defect of its own kind - it is visible to the author before they ship - but a
wrong or partial answer is silent. This is the property half of every divergence pin in
tests/js_divergences.test.js and tests/contract_name_matrix.test.js: the measured behaviour turns
over when the fix lands, and this rule does not.

The three rules below are one object seen three ways: the instrument must be able to tell you what it
looked at, not only that it was satisfied. The differential whose oracle is the generator measures
the generator. The marker that encodes the failing condition reddens for the search. The sweep that
records only agreement cannot tell agreement about output from agreement about nothing.

## Arguments

Every flag works as `--name=value` and as `--name value`, because both spellings are parsed, not
because one is tolerated. An argument the tool does not recognise is an error: the first version
ignored `--units=a,b` and swept all 52 units while the output looked like a completed run of the
three that were asked for, and a tool that proceeds on an argument it did not parse reports on a run
nobody requested.

## The second rule: a marker locates, it never decides

**A gate that reddens for the wrong reason is worse than no gate, because it reads as coverage in
both directions.**

A test that finds its target by searching the fixture for the whole failing expression turns an edit
that stops the failure into a missing marker: the run goes red, the reason is the search, and every
later assertion in the file never runs.

Measured on 10 Dec 2026 in tests/contract_family.test.js. With a marker that included the failing
condition, editing one fixture so it stopped failing gave 16 pass with 1 file-level failure on one
probe and 0 pass on another: red, and neither red was the trap. The marker now identifies the
statement, never the condition, and a missing marker fails exactly one test with its own message.

The same shape one level down: a rule in the model with no fixture and no generator unit is
present, unexercised, and looks like coverage. Where a rule has no doc line, record it UNSPECIFIED
with the date rather than inventing a citation, and delete a rule the docs contradict instead of
keeping it as a second opinion.
