# Every gate row, made to fail on purpose

A row that has never been red is a row nobody has tested. This file records, for each row of
`tools/leak-check.mjs`, the mutation that makes it fail, what red it is expected to show, and what it
actually showed. Measured on 7ee7631f, llvm backend, host x86_64 linux, at n=20,000 unless a line says
otherwise. Every mutation was applied, run, and reverted; the tree was checked clean after each.

## The mutations

| id | what it changes | what it isolates |
| --- | --- | --- |
| A | `tools/leak/mtrack_live.c`: `free()` no longer decrements the live count | the free side of the accounting |
| B | a fixture's branch is disabled, so the shape retains nothing | the shape's own leak |
| C | `retain_vec_exit.ruu`: `keep.push()` never runs | (did not move the row - see below) |
| D | a shape's inner loop runs zero iterations | whether the row exercises the shape at all |
| E | an extra `Vec` inside the same scope | nothing: the compiler drops it each iteration |
| F | `exit_probe.c`: the C block is freed | the control's leak |
| G | one extra 64 B C allocation per iteration (`ruu_leak_c()`) | a +1 block regression |
| floor | `mtrack_live.c`: allocations are no longer counted | the allocation floor |

## The table

| row | declared | mutation | expected red | observed |
| --- | --- | --- | --- | --- |
| vecint | freed | A | LEAK | LEAK, 2.00 blocks / 88.00 B |
| vecint | freed | D | SHAPE DID NOT RUN | COULD NOT MEASURE: 20,013 allocations, floor 40,000 |
| vecgrow | freed | A | LEAK | LEAK, 5.00 / 984.00 |
| string | freed | A | LEAK | LEAK, 2.00 / 19.00 |
| vecstring | freed | A | LEAK | LEAK, 2.00 / 88.00 |
| structstring | freed | A | LEAK | LEAK, 1.00 / 16.00 |
| closurevec | freed | A | LEAK | LEAK, 5.00 / 112.00 |
| movevec | freed | A | LEAK | LEAK, 7.00 / 184.00 |
| vecvec | freed | A | LEAK | LEAK, 4.00 / 176.00 |
| stringarg | leak, 1 block / 8 B | A | LEAK GREW | LEAK GREW, 2 blocks over n against 1 |
| veccallback | freed | A | LEAK | LEAK, 3.00 / 112.00 |
| holders-source-first | leak, 1 / 32 | A | LEAK GREW | LEAK GREW, 8 blocks |
| holders-source-first | leak, 1 / 32 | B | LEAK MISSING | LEAK MISSING, 0.00 / 0.00, 1 vacuous (run before the allocation floor landed) |
| holders-source-first | leak, 1 / 32 | B2 (retention dropped, allocations kept) | LEAK MISSING | COULD NOT MEASURE: 120,016 allocations, floor 160,000 |
| holders-copy-first | leak, 1 / 32 | A | LEAK GREW | LEAK GREW, 8 blocks |
| holders-copy-first | leak, 1 / 32 | B (branch disabled) | LEAK MISSING | COULD NOT MEASURE: 16 allocations, floor 160,000 |
| mixed-push | leak, 1 / 32 | A | LEAK GREW | LEAK GREW, 6 blocks |
| mixed-push | leak, 1 / 32 | B (loop skipped) | LEAK MISSING | COULD NOT MEASURE: 17 allocations, floor 120,000 |
| copy-count-shared | leak, 1 / 32 | A | LEAK GREW | LEAK GREW, 8 blocks |
| copy-count-shared | leak, 1 / 32 | B (loop skipped) | LEAK MISSING | COULD NOT MEASURE: 22 allocations, floor 160,000 |
| rebind-push | leak, 2 / 64 | A | LEAK GREW | LEAK GREW, 6 blocks |
| rebind-push | leak, 2 / 64 | B (loop skipped) | LEAK MISSING | COULD NOT MEASURE: 13 allocations, floor 120,000 |
| rebind-push | leak, 2 / 64 | G | LEAK GREW (+1) | LEAK GREW, 3 blocks over n against 2 |
| retain-vec-exit | retained, 2 / 101.11 | A | RETENTION GREW (+1) | RETENTION GREW, 40,001 blocks against 40,000 |
| retain-vec-exit | retained, 2 / 101.11 | C | RETENTION LOST | **did not move: 2.00 / 88.00 - the row is not a control** |
| opt-unwrap-float | freed (red today) | - | goes green when fixed | LEAK, 1.00 / 8.00 |
| opt-unwrap-struct | freed (red today) | - | goes green when fixed | LEAK, 3.00 / 64.00 |
| control-c-retain | retained, 1 / 64 | F | RETENTION LOST | RETENTION LOST, 0 blocks |
| control-c-retain | retained, 1 / 64 | A | **inapplicable** | unchanged at 1.00 / 64.00, correctly: this path has no frees |
| holders-literal | freed | A | LEAK | LEAK, 6.00 / 208.00 |
| vecint | freed | floor | COULD NOT MEASURE | COULD NOT MEASURE: 0 allocations, floor 40,000 |

## What the pass found

1. A declared-leak row could not fail on magnitude: it had a floor and no ceiling. Fixed.
2. `LEAK MISSING` was unreachable; a shape that stopped leaking reported `THE SHAPE DID NOT RUN`,
   because "did it run" was inferred from the live block count. The program's own echo is the
   ran-evidence now. Fixed.
3. `retain-vec-exit` is not a control: mutation C leaves it at 2.00 blocks, so its slope is not the
   outer Vec's retention. It is kept as a declared-leak row for the nested-owned-field defect, and
   `control-c-retain` is the control.
4. A freed row could not tell "frees" from "allocates nothing" (mutation D). The allocation floor is
   per row now, at the shape's own measured allocation count. Fixed.
5. `string` and `stringarg` allocated nothing per iteration: their concat was folded before codegen.
   Fixed by building the input from a runtime value; `stringarg` then exposed a real leak (a string
   passed to a function leaks one block per call, todo-01M9G7G5QR6R2A5N7532KPBCD).
6. The first C control was deleted by the optimizer (a `malloc` whose result is unused). A fixture
   whose only effect is an allocation must make the result observable.

## The one clause this pass could not exercise, and why

`LEAK MISSING` - the red that says a shape stopped leaking, which is what a FIX looks like - can only be
reached by a shape whose allocations stay at their declared count while its live blocks fall. No fixture
mutation does that: removing the retention also removes the allocations that built it, so the row refuses
as COULD NOT MEASURE (mutation B2: 120,016 allocations against a floor of 160,000) before the leak clause
is ever evaluated. That ordering is right for the case it exists for - a real fix frees the payload and
keeps allocating it, so the floor still passes and the row reports LEAK MISSING - but it means the clause
is proved only by reasoning about the fix, not by a mutation. The day the first leak in this file is
fixed, that row is the proof; until then it is named here rather than counted as done.

## Rules this pass produced

- A mutation isolates only the mechanism it removes; every other path that accounts for the same
  quantity survives it. Name those paths before trusting a clean result.
- A row is done when a named mutation reds it and the red is the one that was predicted. A red from a
  different cause (a program that stopped running, a fixture that never allocated) is a finding.
- A declared number is a measurement, not a tolerance. Both edges are derived from it: blocks exact
  over the whole run, bytes within one allocation quantum of the maximum measured across sizes.
- A fixture whose only effect is an allocation must make that allocation observable, or the compiler
  may delete it and the counter will read a zero that was never produced.
