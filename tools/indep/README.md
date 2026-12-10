# Independent testing

What this directory is: an oracle written from docs/REFERENCE.md, a seeded program generator, and a
runner that compares the model, the interpreter and the three compiled backends on the same
program. The measurements live in COVERAGE.md. This page states the one rule that keeps the lane
honest, because the next person to widen the generator will otherwise build the same shape.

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
