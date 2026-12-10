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

The same shape one level down: a rule in the model with no fixture and no generator unit is
present, unexercised, and looks like coverage. Where a rule has no doc line, record it UNSPECIFIED
with the date rather than inventing a citation, and delete a rule the docs contradict instead of
keeping it as a second opinion.
