# Generator coverage: what the fuzzer reaches, and what it can prove

Measured 2026-12-09 on branch `test/independent-fuzz-v1` (base tag v1.0.0, `4d199437`).
Corpus: seeds **5000 to 5095**, 96 programs, `--units 3`, four-backend gate (interpreter, js,
llvm, wasm). Counts accumulate in the `coverage.json` the runner writes into its `--out` dir.

A green fuzz run is only evidence about the constructs the corpus actually reached, so this file
records the denominator next to the result. Every number below is out of **273 unit slots**, not
out of 96 programs, because a program carries three units and the units are what the gate
exercises.

**Snapshot note, 11 Dec 2026.** Two units were added after this measurement: `ownedtuplefield` (a
struct field holding a `(int32, string)` built from bindings, returned by a callee that builds the
record) and `ownedvecfield` (a `Vec<int32>` field assigned from a call result, same returned-record
shape). The generator now has 55 unit types with weights summing to 193, so the denominators in this
file (53 types, 185) and every percentage below describe the 2026-12-09 corpus, not the current one.
They are kept as measured history rather than recomputed: the tree they were measured on is the one
they describe. The two new units have no counts in this file yet; they are exercised by the
differential like any other unit, and the seeds that first draw them are in the run log.

## The result of that corpus

96 programs, all clean: 0 findings, 0 REFUSED, 0 slow, 0 invalid, 0 units dropped while
generating. 43 of 43 unit types were exercised at least once. That is what a pass looks like, and
it is the weakest kind of pass: it says the corpus did not break anything, not that the corpus
was strong.

## The distribution, and why it is the finding

```
contract      1  0.37%      tuple         9  3.30%
money         1  0.37%      enum          9  3.30%
closure       2  0.73%      mapset        9  3.30%
contractfail  2  0.73%      blocktail     9  3.30%
widths        2  0.73%      result        8  2.93%
nested        3  1.10%      vecofstruct   7  2.56%
secret        3  1.10%      ownedfield    7  2.56%
u64           3  1.10%      optchain      7  2.56%
vec2          3  1.10%      bytes         7  2.56%
array         4  1.47%      struct        6  2.20%
fnval         4  1.47%      refs          6  2.20%
generic       4  1.47%      leakstr       6  2.20%
opt           4  1.47%      interp        6  2.20%
recursion     4  1.47%      i128          6  2.20%
timestamp     4  1.47%      closurecap    6  2.20%
bool          5  1.83%      secureid      5  1.83%
ifptr         5  1.83%      leakcopy      5  1.83%
trap         10  3.66%      vec          10  3.66%
modvar       10  3.66%      str          11  4.03%
float        11  4.03%      dec          12  4.40%
loop         12  4.40%      unicode      12  4.40%
arith        13  4.76%
```

The distribution is the wrong way round. The constructs a fuzzer most needs to hammer - `contract`,
`contractfail`, `money`, `closure`, `closurecap` - sit at one or two appearances out of 273, while
`arith` sits at thirteen. A budget that spends its draws on the constructs the model already
covers well is green about the part it exercises and silent about the rest, and a reader looking
only at "96 clean, 43 of 43 types" would not see that.

The cause is the generator's weights, not the corpus size: 96 draws giving two units one
appearance each is under-sampling. Raising the weights and re-running the same 96 seeds is the fix
to try first. If the shortfall does not close at the same corpus size, the weights were not the
cause and that is a different finding.

## Three code generators, four runtimes

The four backends are not four witnesses. `compiler/backend/wasm.js` imports `llvmInternals` from
`compiler/backend/llvm.js` and its own header says the accepted subset is the llvm backend's "because
they share one code generator": it assembles the same LLVM IR for wasm32-wasi. So llvm and wasm are
one lowering seen twice, and a green on both is one witness, not two. Counting them separately
over-counts the coverage by a third.

| stage | shared or per-backend | where it lives |
| --- | --- | --- |
| lexing | shared by every runtime | `compiler/lexer/lexer.js` |
| parsing | shared | `compiler/parser/parser.js` |
| type checking | shared | `compiler/semantic/checker.js` |
| ownership and definite-assignment analysis | shared | `compiler/semantic/ownership.js`, `compiler/semantic/definite-assignment.js` |
| IR lowering and the constant folder | shared | `compiler/ir/lower.js`, `compiler/ir/optimize.js` |
| interpretation | its own execution engine over the shared IR | `compiler/interpreter/interpreter.js`, reached through `compiler/backend/interpreted.js` |
| js code generation | per-backend | `compiler/backend/js.js` |
| llvm code generation | per-backend | `compiler/backend/llvm.js` |
| wasm code generation | reuses the llvm generator | `compiler/backend/wasm.js` -> `llvmInternals` |
| runtime and trap messages | per-backend | `compiler/backend/runtime.js` for js; the C runtime for llvm and wasm |

What follows for every differential this lane runs: a front-end bug - lexer, parser, checker,
ownership analysis, lowering - is invisible to all four runtimes, because they all consume the same
front end. The independent comparisons available are interpreter against code generator, and js
against the llvm/wasm generator. That is two real differentials, not six, and the generator should be
aimed at the stages that are shared as deliberately as at the ones that are not.

## Three columns, not one

"Reached" and "can fail" are different questions, and the second splits into two more. A unit
counted as coverage while proving nothing is the same object as a test named for a path it never
reaches.

| column | question | how it is established |
| --- | --- | --- |
| reached | did the corpus generate this unit at all | `coverage.json` from the runner |
| can fail at all | does this unit's own program have an assertion that can go red | a narrow mutation of that unit's generated program only, requiring RED for it and green for the unmutated control |
| would notice a compiler regression | would this unit's program catch a broken compiler | a compiler-level mutation, run against the full set, with its blast radius measured and one red checked by hand |

A unit that passes the second and fails the third can catch a broken program but not a broken
compiler. That distinction is invisible in a green run and it is the honest limit of the fuzzer,
so it belongs in the same table.

## Status of the columns

- **reached**: all 52 of the current generator's unit types (all 43 of the earlier one, distribution
  above).
- **can fail at all**: measured for 52 of 52 (`tools/indep/mutcheck.mjs`, seed 900), each by a
  narrow mutation of its own generated program, each red for the expected reason with the unmutated
  control green. The full run prints `measured 52 unit type(s), not measured 0, 0 failed`. The
  first ten measured were `arith` (line 2: model "970" got "1455"), `bool` ("false" got "true"),
  `contract` (two mutations: `trap [contract] precondition failed in 'withdraw0'` and
  `postcondition failed`), `dec` ("76.3" got "144.7"), `float` ("0.75" got "2.0"), `i128`
  ("350680646395977" got "1066912539373850480836608"), `loop` ("10" got "15"), `str` ("true" got
  "false"), `u64` ("49" got "17"), `widths` ("-2815476092" got "-4223214138"). Red in this harness
  looks like a model-stdout or model-exit mismatch carrying the value or the trap.
  The last one, `mapset`, was the unit that held the map at 51 of 52: its obvious mutations change
  nothing (`map_get` is asked for a key that was just set, so its fallback never runs; `map_has` is
  asked about a literal no seed can make a key), and the mutation that works is the map length,
  `collections::map_len(&m)` to `collections::map_len(&m) + 1`, red as `model "2" got "3"`.
  The unmapped ceiling in that tool is now **0**, so a unit type arriving without a mutation fails
  the workflow instead of spending slack. What that obliges: a new generator unit arrives with its
  mutation in the same commit, or the workflow reddens, and a lane adding a unit mid-PR can see a red
  that is not its bug. The file to edit is the `MUTATIONS` table in `tools/indep/mutcheck.mjs`, and
  the standard is the paragraph you are reading.
  The general lesson from mapset, which applies to every column below: mutate what varies with the
  seed, not what the seed happens to make constant. `map_get` and `map_has` could not be mutated
  because the generated arguments fixed their answers; the length assertion moves on every seed, and
  that is why it is the one that can be broken. Two mutations were refused by the tool before they were
  accepted, which is the tool working: `str`'s `count("beta", "be")` to `count("beta", "b")`
  changes nothing because "beta" holds one "b" as well as one "be", and an early `mapset` attempt
  flipped a literal that was already absent.
- **would notice a compiler regression**: measured by `tools/indep/compilermut.mjs` at seed 900,
  interpreter and js backends, 52 fixtures (102 green fixture/backend pairs after two js pairs that
  were already red at baseline). Each row is one narrow edit to a product source file, applied in a
  throwaway worktree at HEAD, never in the working tree and never committed.

  | mutation | hypothesis | measured | pairs |
  | --- | --- | --- | --- |
  | control: every integer literal is one larger | all backends | interp 42/52, js 40/50 | 82 of 102 |
  | interpreter: int add becomes subtract | interpreter only | interp 18/52, js 4/50 | 22 of 102 |
  | js: i64 add is emitted as sub | js only | on a 10-fixture subset, js 6/10, interp 0/10 | 6 of 20 |
  | parser: `*` binds like `+` | all backends | nothing | 0 of 102 |

  What the table says, in the order it matters:

  - The control is the harness proving itself, not a claim about the corpus: 82 of 102 pairs go red,
    so the tool can see a change at all. The 20 pairs that did not are fixtures that print no value
    derived from an integer literal, which is a fixture property and worth knowing on its own.
  - The interpreter mutation is a SURPRISE, not the hypothesis: it also reddens 4 js pairs. The
    interpreter's integer semantics are shared with the frontend's constant folder, so a change
    there reaches every backend through folded constants rather than through the interpreter alone.
    One of its witnesses is `loop`, and it witnesses by hanging, not by printing a wrong number.
  - The js mutation lands exactly where the hypothesis said (6 of 10 on js, 0 of 10 on interp), and
    the two fixtures that did not notice are the ones whose arithmetic is constant-folded before
    codegen ever sees an add: `arith` and `i128`. A codegen bug in int addition is invisible to the
    fixtures whose additions happen at compile time. Both now carry a line built through an opaque
    helper call, and the full 52-fixture js row at seed 900 reddens 14 of 50 js pairs with arith and
    i128 among the witnesses: 11 by a wrong value, 3 by nontermination.
  - The unit count is fixed by design, not by the seed: unitcheck iterates every name in
    UNIT_NAMES once per run, and the seed varies the values and expression shapes inside each unit.
    So "52 units, 52 ok" at ten seeds is ten runs of fifty-two units and not one program run ten
    times, and the per-seed sha256 of the concatenated generated text proves it - ten distinct
    hashes, seed 900 `199a0db7df3ee36d`, 901 `cda9088a7fa7509c`, 902 `e5938d587adc0494`, 903
    `3d7afacb8537cb2a`, 904 `d9730c883673a417`, 905 `f91fe37f1cd43f87`, 906 `4cf454a8a3c75dd4`,
    907 `16495ce3e6140b17`, 908 `dcdd040ba2370e14`, 909 `e3a6d040f5b6ee81`. Seed 900's arith
    prints `v0` and seed 901's prints `(-28 as int64) - ((0 as int64) + v1)`, which is the
    difference the hashes are summarising.
  - `interp 0 of 52` on that row is a null arm, not a hole: the mutation lives in the js codegen
    path, so an interpreter that never runs that path cannot see it. Recording it as blindness would
    be filing a hole where the table has an expected zero.
  - The parser precedence mutation was GREEN on all 102 pairs, and that was the finding: the
    generator emitted fully parenthesized expressions, so no fixture exercised operator precedence at
    all. Fixed in `gen.mjs` - the parentheses now come from the documented table - and the same
    mutation now reddens 2 of 2 pairs on the arith fixture at seed 903, a seed whose expression mixes
    `+`, `-` and `*`: model "9124" got "11914" on interpreter and js. The gate is the same mutation
    before and after; the difference is the corpus, not the compiler.
  - The js row is a 10-fixture subset, not the full set, and is reported as one: a js fixture that
    hangs costs its whole budget, so the full set is a later run rather than a claim now.
- Every unit type now has a program-level mutation and all of them are run.

## What this file is not

It is not a claim that the 42 unmeasured units cannot fail, and it is not a claim that the ones
measured are sufficient. A unit whose own program cannot be mutated narrowly enough to answer the
question is to be recorded here with the reason, not given a blunt mutation that would make it
look answered.

## Re-run after the weights fix, and why these two tables are not comparable

Measured 2026-12-09, same seed range (**5000 to 5095**, 96 programs, `--units 3`) against the
generator as it is now: 52 unit types instead of 43, and the weights retuned. The backend set was
**js only** for this pass, because coverage is a property of which units were drawn, not of which
backends ran, and the four-backend gate at this corpus size does not fit in one run. The earlier
table above describes a generator that no longer exists; the two distributions are different
generators, not the same one measured twice, so the numbers must not be read side by side as if
one improved on the other.

96 programs, all clean: 0 findings, 24 KNOWN findings (all of them the js primitive trait object),
0 REFUSED, 0 slow, 0 invalid, 0 units dropped while generating. 52 of 52 unit types exercised at
least once.

**Denominator: 267 unit slots**, not 288. A program carries three units, but a trap unit ends the
program and the units chosen after it never run (`if (trap) continue` in `genProgram`), so a
corpus of 96 programs holds fewer slots than 96 x 3. The count that matters is the one that ran.

| unit | draws | unit | draws | unit | draws |
|---|---|---|---|---|---|
| contractfail | 15 | dynvec | 5 | dynbranch | 3 |
| contract | 11 | blocktail | 5 | unicode | 3 |
| widths | 10 | ownedfield | 5 | tuple | 3 |
| money | 9 | dynopt | 5 | trap | 3 |
| nested | 9 | recursion | 5 | generic | 3 |
| mapset | 8 | traitenum | 5 | arith | 2 |
| secureid | 7 | closurecap | 5 | i128 | 2 |
| bytes | 7 | vec2 | 5 | opt | 2 |
| refs | 7 | interp | 5 | timestamp | 2 |
| vecofstruct | 7 | loop | 5 | secret | 1 |
| bool | 7 | enum | 4 | vec | 3 |
| u64 | 6 | array | 4 | fnval | 3 |
| dynfield | 6 | dynval | 4 | str | 3 |
| ifptr | 6 | result | 4 | | |
| dynvecelem | 6 | float | 4 | | |
| closure | 6 | modvar | 4 | | |
| leakcopy | 6 | dec | 4 | | |
| traitprim | 6 | dynret | 4 | | |
| struct | 6 | leakstr | 4 | | |

The constructs the earlier table had at one or two appearances now lead: contractfail 15,
contract 11, widths 10, money 9. arith, which had 13, has 2. That is the whole point of the change.

### Two budgets, two floors, each asserted where it can be met

`secret` drew once in 267 slots, and that is correct behaviour for this corpus rather than a
defect: with the lowest weight at 2 of a total 182, the chance a low-weight unit is never drawn in
267 slots is about 5%, so a fast corpus cannot promise two draws for all 52 types. The weights are
not raised to make that number look even, because raising a weight to reach a draw count is tuning
the measurement until it passes, and it would move the denominator so the next table described yet
another generator.

So there are two floors, and each is an assertion rather than a note:

- **Fast leg, seeds 5000 to 5095, three units per program: every unit type is drawn at least once.**
  That is 52 of 52 today, and `tests/indep.test.js` asserts it ("the fast budget draws every unit
  type at least once"), so a regression that drops any type to zero goes red in the PR. The
  assertion was proved to refuse by setting one unit's weight to 0, which turned it red naming that
  unit, and back to green on restore.
- **Nightly, roughly 290 seeds: two draws for every unit type**, asserted by
  `node tools/indep/run.mjs --seed 5000 --count 290 --units 3 --min-per-unit 2`, which exits 2 with
  a SHORTFALL line naming every unit below the floor. Wiring that command into a nightly job is a
  change to .github/workflows, which belongs to the CI lane rather than to this harness; the command
  and its exit code are the contract.

A floor that cannot be met in the fast budget gets met somewhere and asserted there. It is not
recorded here as an unmet target, because a documented shortfall is the same as no floor at all
once nobody reads the document.

### The sampler is not what shaped the distribution

The shape is the weights, not a bias in `pickWeighted`. Drawing through `genProgram` for 2000
programs (5763 slots) gives a spread of 2.93x between the rarest and the commonest unit and no unit
at zero: arith 70 at the bottom, money 205 at the top. So a rare unit in a 267-slot corpus is small
sample, not a broken draw, and a distribution read from a corpus this size has that much noise in
every cell.

## The llvm compiler-mutation row, all 52 fixtures

Measured 2026-12-10 at `71b5655d`, seed 900, llvm only, x86_64 host. The mutation is one line in
`compiler/backend/llvm.js`: a checked `i64` add is emitted as a subtract. The question is not
whether the suite passes; it is which fixtures can see the compiler being wrong at all.

Baseline before any mutation: **48 of 52 fixture/backend pairs green.** The four that are red
before the mutation are not failures and not coverage: `dynopt`, `traitenum`, `traitprim` and
`dynvecelem` are refused by the llvm backend by name (`E-BACKEND`: dyn dispatch on this receiver,
trait object from this value, no struct named `Sh0`). They are documented backend limits and they
leave the denominator, so the row is measured against 48 pairs, not 52.

The mutation: **15 of 48 green pairs red, llvm 15/48.** Witnesses split 12 by a wrong value and 3
by nontermination, counted apart and never summed into one figure.

| fixture | witness |
|---|---|
| arith | model line 2 "59", got "-45" |
| struct | model line 1 "-11", got "-15" |
| closure | model line 1 "11", got "-9" |
| fnval | model line 1 "6", got "2" |
| refs | model line 2 "15", got "5" |
| nested | model line 2 "5", got "3" |
| modvar | model line 2 "6", got "4" |
| ifptr | model line 3 "14", got "2" |
| array | model line 2 "38", got "-20" |
| vecofstruct | model line 2 "36", got "-36" |
| closurecap | model line 1 "7", got "-5" |
| trap | model expects trap [overflow] "128 does not fit in int8", got no trap, exit 0 |
| loop | nontermination: the counter runs backwards, budget exhausted |
| leakcopy | nontermination, budget exhausted |
| leakstr | nontermination, budget exhausted |

`trap` is worth naming separately: the mutated add does not trap where the model says an int8
overflow must, so the fixture reports a missing trap rather than a wrong number, which is the
failure mode a value comparison cannot see.

The other 33 green pairs are the coverage answer, not a pass. A green pair means that fixture's
program cannot observe this mutation, because its arithmetic does not reach a checked `i64` add:
it is `u64`, `i128`, float, or an untaken branch. `i128` is the clearest case and it is why that
unit now carries its own i128 add mutation rather than being counted as noticing the i64 one.

Artefact evidence, per the rule that a mutation must be shown to change the backend's output and
not merely redden a test: all 15 reds changed the generated artefact. Each carries the sha256 and
byte size of `program`, `program.ll` and `program.o` before and after, printed by the tool with
the red rather than after it, so a red with an unchanged artefact is reported as a false witness
and none of the 15 was one. The arith case, recorded in full earlier: `program.ll` line 576
`add i128` becomes `sub i128`, identical byte sizes, three different hashes.

How the row was run, because the numbers depend on it: in four chunks of the fixture list (13, 13,
13 and 13, the last carrying the four baseline refusals so 9 green pairs), each chunk recomputing
its own baseline, summing to the full 48. A single 52-fixture run outlives one command window on
this harness, and the chunk boundaries are drawn from `UNIT_NAMES` order rather than from anything
the measurement showed. Every chunk was green-then-mutated in the same invocation, so no chunk
compares against a baseline measured at a different tree.

Caveat on every figure: x86_64 emulator plus the CI device job, never real ARM64. The mutation is
in code generation, so a different lowering on another architecture would change which fixtures
see it; nothing here claims otherwise.

## The wasm half, and the stage this tree does not own

Measured 2026-12-10 at `26fdb81b` and its two artefact fixes, seed 900, x86_64 host. Two questions:
does the shared-lowering mutation reach wasm's artefact, and is there any wasm-only stage left in
this tree to mutate.

**The shared lowering, seen from wasm.** The same `i64` checked add emitted as sub, measured on the
wasm backend for two fixtures: `arith` and `struct`, both green before, both red after, with the
same wrong values llvm gives (`59` against `-45`, `-11` against `-15`). The artefact is the point:
`program.ll` changed hash at identical byte size, `program.wasm` changed hash at identical byte
size, and `program.mjs`, the harness, is unchanged. First differing IR line 576
`%t30 = add i128 %t28, %t29` becomes `%t30 = sub i128 %t28, %t29`; for `struct` it is line 644.
So a wasm red is tied to a changed module, not assumed from one, and the module changes because the
lowering changed rather than because the harness did.

The mutation's `expect` names llvm, so a wasm-only run of it reports SURPRISE. That is the tool
being literal about a hypothesis written for a different backend, not a finding; the row above is
read as "the shared lowering changed and wasm's module followed".

**Is there a wasm-only assemble or link stage to mutate?** No, and that is the finding. `wasm.js`
imports `llvmInternals` from `llvm.js`, compiles that same lowering for `wasm32-wasi` with zig, and
links the same C runtime. Assembly and linking are zig's stages, not this tree's; a mutation there
would be a mutation of a third-party toolchain and would belong to zig's own tests, not to ours. The
wasm-only code Ruu does own is the boundary: the harness that runs the module on node's WASI, and
the imports it is given.

**So the boundary is what gets mutated.** One narrow edit in the harness: report exit 0 whatever the
program did. Measured on `trap` and `arith` with both backends in the same run: wasm 1/2 red
(`trap`: the model expects a trap and the program exits 0), llvm 0/2. The artefact says exactly what
a wasm-only mutation should: `program.mjs` changed, 8,901 bytes to 8,871, while `program.ll` and
`program.wasm` are unchanged. That is the one shape of evidence a shared-lowering mutation can never
produce, and it is what makes the wasm row more than a second reading of llvm.

What this means for the row's claims: the wasm column can test the shared lowering and the boundary,
and it cannot test the assembler or the linker. A defect in either would be invisible to every
fixture here, which is worth stating plainly rather than implying the column covers the whole
backend.

## An instrument that measures something else, and reports it confidently

This is a class, not a bug, and it is the class this lane exists to catch, found here in the tool
rather than in the compiler.

The artefact capture resolved its directory from `dirname(cmd[0])`, and `build()` returned `out`
only when the build failed. For llvm that is the program's own directory, correct by accident; for
wasm, whose command is `node`, it is `/usr/bin`. The first wasm artefact diff therefore compared the
host's bin directory with itself, found no difference, and printed **UNCHANGED**, which this tool
renders as "a red with an unchanged artefact is a false witness".

So the instrument did not fail to check. It checked the wrong tree, and then made a confident
accusation against a true witness. That is worse than no check at all: a missing check leaves you
ignorant, and a wrong one gets good work deleted. The same family as a commit message naming a sha
that is not in its own history, and as a pin whose number came out of the compiler it was refereeing
- in each case the instrument measures something other than what it claims, and reports the result
with full confidence.

The lesson is not "return `out` on success", which is the local fix. The lesson is that a capture
must prove it is looking at the tree it names: the wasm artefact has three files and a directory in
it, and the run that accused the witness listed neither. A capture that prints what it captured, with
counts, would have made this visible in the first line of output.

The remaining two defects are ordinary, and each is still a piece of evidence going missing:

- The wasm out dir holds a directory as well as the module, harness and IR, and reading it threw
  EISDIR inside the capture, which lost the artefact for the whole red: a red losing its own
  evidence. Entries are filtered to regular files.
- A minified harness is one line of about nine kilobytes, so one red's first differing line buried
  the table: the evidence existing and being unreadable. Truncated at 240 characters with the real
  length named.
- The wasm out dir holds a directory as well as the module, harness and IR, and reading it threw
  EISDIR inside the capture, which lost the artefact for the whole red. Entries are filtered to
  regular files.
- A minified harness is one line of about nine kilobytes, so one red's first differing line buried
  the table. The line is truncated at 240 characters with its real length named.

The dirty-tree gate also refused this session's own uncommitted edit, by name, which is the first
time it has refused a tree that was genuinely dirty for a reason other than being tested.

## The wasm row at all 52 fixtures

Same mutation, same seed, same host: checked `i64` add emitted as sub in `llvm.js`, measured on the
wasm backend across every fixture. Baseline 48 of 52 pairs green, and the four red before any
mutation are the same four the llvm row names - `dynopt`, `traitenum`, `traitprim`, `dynvecelem` -
because the refusal is the lowering's, and wasm executes the lowering.

**Result: 15 of 48 green pairs red, and they are the same 15 fixtures as the llvm row.** arith,
struct, closure, array, trap, fnval, refs, nested, modvar, ifptr, vecofstruct, closurecap, loop,
leakcopy, leakstr. That identity is the finding, not a coincidence: one lowering, two assemblers, so
a mutation in the lowering must reach both and does.

Where the two backends part company is not which fixtures notice but HOW three of them fail:

| fixture | llvm | wasm |
|---|---|---|
| loop | nontermination, budget exhausted | nontermination, budget exhausted |
| leakcopy | nontermination, budget exhausted | the process dies by a signal, exit null |
| leakstr | nontermination, budget exhausted | the process dies by a signal, exit null |

Same wrong lowering, same fixture, and on llvm the counter runs backwards for ever while on wasm the
program dies quickly. That difference lives below the lowering - in how the assembler lays out the
module and how the runtime reacts - which is exactly the part of the wasm path this tree does not
own. It is recorded rather than explained, because explaining it would mean claiming a stage the
row cannot test.

Artefact evidence per red, as in the llvm row: `program.ll` and `program.wasm` both change hash at
identical byte size and `program.mjs` is unchanged, for all 15. That is the shared-lowering
signature, and it is the opposite of the boundary mutation's signature in the section above.

Run shape, stated because the numbers depend on it: the same four chunks as the llvm row, with the
two fixtures that die by signal measured alone so their budget could not swallow a neighbour.

## The boundary row at all 52 fixtures

The wasm-only mutation - the harness reporting exit 0 whatever the program did - measured on every
fixture. Baseline 48 of 52 green, the same four refusals. Result: **2 of 48 green pairs red, both by
the wrong termination**: `trap` and `contractfail`, each "the model expects a trap and the program
exited 0". llvm, measured in the same invocation on one chunk of 26 pairs, was 0 of 26.

That is the whole red set, and its size is the point. A boundary defect that swallows termination
cannot be seen by any fixture that exits cleanly, however many there are, because a program that
should have run to the end and did looks identical whether the boundary reports its status correctly
or not. Two fixtures in the corpus carry that dimension, and both of them are the ones whose expected
answer is "this must stop".

So the boundary row is a coverage statement about the corpus as much as about the backend: the wasm
boundary is exercised, and only the two fixtures that declare a non-clean termination can report it.
Every other fixture in the corpus is silent on this surface, not because it passed a check but
because it never made one.

## A native green is not the stronger claim

Observation, with its limits attached, because it is the kind of sentence that gets quoted without
them.

Same deliberately corrupted lowering, same fixture: `leakcopy` and `leakstr` never terminate on llvm
and die by a signal within seconds on wasm. The native build lets a broken program run; the sandboxed
runtime stops it. So for a memory-error class, a green on wasm is a stronger statement than a green
on llvm, and "tested on llvm" is not the stronger claim it reads as. Anyone comparing the two columns
should read them the other way round for that class.

The limits, which are part of the observation:

- It comes from a corrupted lowering written for this row. It says how the two runtimes respond to a
  bad program, not that any shipped defect behaves this way.
- It is one fixture pair, not a survey. Nothing here counts how often native execution outruns a
  sandboxed one, and no figure is offered for that.
- It says nothing about the classes where llvm is the stricter check, which is most of them: a native
  build reports wrong values a sandbox cannot see, because the sandbox has no idea what the program
  meant to print.

## The divzero row, and where its provenance lives

`tests/divzero` holds two hand-authored fixtures, `div_zero.ruu` (`/`) and `rem_zero.ruu` (`%`),
and `tests/divzero_contract.test.js` runs each on all four backends. Measured, not assumed:

| fixture | interpreted | js | llvm | wasm |
| --- | --- | --- | --- | --- |
| `div_zero.ruu` | `div_zero.ruu:7:15: runtime error [divzero] division by zero`, exit 1 | the same | the same | the same |
| `rem_zero.ruu` | `rem_zero.ruu:6:15: runtime error [divzero] remainder by zero`, exit 1 | the same | the same | the same |

Both fixtures print `before` first and `after` never, so the trap is at the operator and not at a
call that returns early. The rule the table is evidence for is in docs/REFERENCE.md section 2; the
citation is in the test's own comment. This table belongs here rather than next to the rule: it is
a measurement of four runtimes on one machine, not part of the specification.

The limit: x86_64 emulator and the CI device job only. The real ARM64 device has never been
tested, and nothing in this row depends on the ABI or the hardware - a trap is a diagnostic and an
exit status on every target.

### Re-run after the third termination kind, before and after side by side

The row above was measured before `run.mjs` learned to check a declared build refusal. That change
touches the comparison path, so the row was re-measured rather than assumed to hold.

| | before (10 Dec, earlier) | after (10 Dec, this run) |
| --- | --- | --- |
| baseline green | 48 of 52 | 48 of 52 |
| already red before any mutation | "the same four refusals" | the same four, now named: `dynopt`, `traitenum`, `traitprim`, `dynvecelem`, each a located `E-BACKEND` from wasm |
| red under the mutation | 2 of 48 | 2 of 48 |
| which | `trap`, `contractfail` | `trap`, `contractfail` |
| how | "the model expects a trap and the program exited 0" | `model-exit trapped but exited 0` on both |
| witnesses | wrong value 0, wrong termination 2, nontermination 0 | wrong value 0, wrong termination 2, nontermination 0 |

So the change moved nothing: the same two fixtures are the whole red set, both by the wrong
termination. `llvm` was not re-measured in this run - the earlier `0 of 26` stands as the last
measurement of that column, and it is not a claim about today.

How it was run, because a count without its command is not reproducible: `RUU_ZIG=<zig> node
tools/indep/compilermut.mjs --only="harness reports exit 0" --backends=wasm --units=<list>`, six
invocations covering the 52 units (4 + 18 + 16 + 12 + 1 + 1), each writing `--out` to its own JSON.
A single invocation over all 52 does not fit in the command window this lane runs under; chunking
cannot change a pair's classification, because each chunk runs its own unmutated baseline first,
and the four refusals above were reported by that baseline rather than by a mutation.

The four refusals are the corpus's answer to the question the third termination kind was built for:
each of them can now declare `termination { kind: 'refused', code: 'E-BACKEND', backends: ['wasm'] }`
instead of sitting in a column no assertion reads.

### After the four declarations: the full row, re-measured

Three invocations over the 52 units (24 + 14 + 14), wasm, seed 900, same mutation as above.

| | before the declarations | after the declarations |
| --- | --- | --- |
| baseline green | 48 of 52 | 48 of 52 |
| declared refused | not expressible | 4 of 52: `dynopt`, `traitenum`, `traitprim`, `dynvecelem`, llvm and wasm measured per unit |
| already red before any mutation | 4 of 52, the same four, unnamed | 0 of 52 |
| red under the mutation | 2 of 48 | 2 of 48 |
| which | `trap`, `contractfail` | `trap`, `contractfail` |
| how | "the model expects a trap and the program exited 0" | `model-exit trapped but exited 0` on both |
| witnesses | wrong value 0, wrong termination 2, nontermination 0 | the same |

The four pairs that used to be counted as "already red" are now declared refused, and they no longer
enter the green set: a pair that never built can neither witness a mutation nor be counted as
coverage. So the set the mutation can be seen by is 48 pairs before and 48 after, and the set in the
experiment is 52 in both. What changed is that the four are in it as refusals rather than as
unexplained reds.

Commands, three invocations, each with its own `--out`: `--only="harness reports exit 0"
--backends=wasm --units=<24, then 14, then 14>`, seed 900, `RUU_ZIG` set. llvm was not measured in
this run; the earlier `0 of 26` stands as the last measurement of that column and is not a claim
about today. `git worktree list` after the last invocation showed no `/tmp/cmut-tree-*` left behind.

## The model's coverage, and its stated independence

Two claims, each with a command behind it and a test that fails when it stops being true.

**Coverage.** Over 200 seeds, all 52 unit types are drawn and no unit is dropped while generating:
`node --test tests/model_coverage.test.js` (the third test walks seeds 1..200). A dropped unit is a
construct that was never tested, and a generator that drops one silently reports clean about
programs it never built.

**Independence.** Neither `model.mjs` nor `gen.mjs` imports anything under `compiler/`: asserted by
the second test. A model that reads its rules from the implementation agrees with it by construction
and can never catch it being wrong.

**Citations.** The model has 26 exports. 21 carry a `docs/REFERENCE.md` citation in their own
comment. 5 are marked `UNSPECIFIED (10 Dec 2026)` because the reference does not state them:
`divRound`'s seven rounding modes (the names are documented, what each rounds to is not), the `MVec`
bound messages, `toStr`, `vecToString` and `floatToString`. An unmarked export fails the first test,
which is the gate: deleting one citation reddens the run and names the export at its line.

What this file does NOT claim: that 21 citations mean 21 verified behaviours. A citation says where
the rule came from, and the fixtures say whether the compiler agrees; neither says the doc line is
correct, and a doc line that is wrong would be cited faithfully by a wrong model.

## The 52 units are the model's vocabulary, not the language's

A construct the generator cannot emit is absent from every differential run, and that absence reads
as coverage in exactly the way a `%`-by-zero that only ever emitted `/` did. So the question is not
which units are drawn rarely, it is which constructs can never be drawn at all.

This is a first pass over the reference's own sections against `UNIT_NAMES`, and it is deliberately
not a claim of completeness: it lists what the reference describes and what the generator can reach.

| construct | in the corpus | if not, why |
| --- | --- | --- |
| integers, widths, overflow, u64, i128 | `arith`, `u64`, `widths`, `i128` | covered |
| decimal and money arithmetic | `dec`, `money` | covered |
| strings, unicode, code points | `str`, `unicode` | covered |
| `Vec`, arrays, tuples, structs, enums, optionals, Result | `vec`, `vec2`, `array`, `tuple`, `struct`, `enum`, `opt`, `result` | covered |
| generics, closures, closure captures, owned-field drops | `generic`, `closure`, `closurecap`, `ownedfield` | covered |
| contracts: require, ensure, invariants, assert, verify | `contract`, `contractfail` | covered, and the six trigger sites are in tests/contract_family.test.js rather than in the generator |
| trait objects and dispatch | `dynval`, `dynfield`, `dynret`, `dynvec`, `dynopt`, `dynbranch`, `traitenum`, `traitprim`, `dynvecelem` | covered, and four of them refuse on llvm and wasm by declaration |
| traps, recursion, loops, block tails, pointers in `if` | `trap`, `recursion`, `loop`, `blocktail`, `ifptr` | covered |
| `secret`, `secureid`, timestamps, bytes | `secret`, `secureid`, `timestamp`, `bytes` | covered |
| module-level variables | `modvar` | covered |
| **async and await** | none | not a unit: the checker's gate is narrow (int64 only, no methods, no contracts) and a program that fails the gate is a compile error, so a unit would test the refusal rather than the feature |
| **concurrency: spawn, join, channels, atomics, mutexes** | none | not a unit: needs threads and a wall-clock budget, and the leak fixtures are the only places this lane touches it. A hang in a worker is invisible to every unit here |
| **modules and imports** | none | not a unit: the generator emits one file, and a multi-file program is a different fixture shape (tests/round9_semantics.test.js has one) |
| **`rule` declarations** | none | not a unit: `rule` is a function with a mandatory contract, and the contract family covers the clauses; the extra check is a parse error, not a run-time behaviour |
| **`old()` in ensure** | `tests/contract/old_entry_value.ruu`, its control `old_entry_value_control.ruu`, `tests/iter_old_contract.test.js` | covered 2026-12-10: a postcondition that cannot hold under an `old()` reading the current value, so the fixture passes only if `old()` is the entry value. The control must trap and does. Writing it found a divergence: on a method's postcondition the interpreter names `'bump'` and js, llvm and wasm name `'Counter::bump'`; the reference states the free-function form only |
| **unsafe, atomic, extern C** | none | not a unit: these need a native target and a foreign symbol, so a generated program could only test the interpreter's refusal |
| **json, filesystem, network, process, wasm host functions** | none | not a unit: they need a capability the generator does not have (a file, a socket, a process, a module import object) |
| **iterators (`iter` module)** | unit `iter` (gen.mjs), `tests/iter/iter_streams.ruu`, `tests/iter_old_contract.test.js` | covered 2026-12-10: range/skip/take/filter/map/fold/count/sum/chars/zip/enumerate and `for` with break and continue, expected lines computed from section 15's rules, 9 generated iter programs clean on all four backends and the hand-written fixture agreeing on all four |
| **`core::type_name`, reflect** | partly, through `dynval` | `type_name` itself is not asserted anywhere |
| packages, LSP, site, `fmt` | none | out of scope for a program differential: they are commands, not program behaviour |

The two entries worth acting on are the iterators, which are reachable and missing, and `old()`,
whose value nothing asserts. The rest are unreachable for a stated reason, which is a different fact
from being covered and is written here so it cannot be mistaken for either.

## What a contract failure names, across the four backends

Measured 2026-12-10 on the rebased tip, one fixture per case under `tests/contract/name_*.ruu`,
asserted by `tests/contract_name_matrix.test.js`:

| case | interpreter | js | llvm | wasm |
| --- | --- | --- | --- | --- |
| free function, postcondition | `'abs64'` | `'abs64'` | `'abs64'` | `'abs64'` |
| free function, precondition | `'withdraw'` | `'withdraw'` | `'withdraw'` | `'withdraw'` |
| method, postcondition | `'Counter::bump'` | `'Counter::bump'` | `'Counter::bump'` | `'Counter::bump'` |
| method, precondition | `'Account::withdraw'` | `'Account::withdraw'` | `'Account::withdraw'` | `'Account::withdraw'` |
| invariant broken by a method write | `invariant of 'Account' violated` | same | same | same |

Two facts, and they are different facts. The reference states the free-function form (section 11's
transcripts) and the invariant form (section 5), and those four agree; it states nothing about how a
method's name is formed, so the method rows are measured, not derived. And the first measurement, on
2026-12-10, showed js alone qualifying a method's name in both contract kinds, at the same position
and with the same code as the other three - one defect in js's contract path, not two messages that
drifted. On the ruling that the qualified name is right, the interpreter and llvm moved to it on
2026-12-11 (compiler/interpreter/interpreter.js in `callFn`, compiler/backend/llvm.js at the two
contract sites, reusing the expression that file already builds its keys from at 4651, 4749 and
6371), and wasm followed with no edit of its own because it emits through llvm's `Generator` - a
claim the fixtures confirm rather than the import graph. The table above is the state after that fix,
and the free-function rows are the check that the fallback still prints the bare name.

## The two js divergences this lane owns

Measured 2026-12-11 on the rebased tip, hand-written fixtures so a change to the generator's draw
cannot lose them, asserted by `tests/js_divergences.test.js`:

| program | interpreter | llvm | wasm | js |
| --- | --- | --- | --- | --- |
| a trait object built from an `int32` (`tests/jsdiv/trait_primitive.ruu`) | `i32 7`, exit 0 | build refused, located `E-BACKEND` at the `&n` | same refusal | builds, runs, exit 1, no stdout, `[internal] no implementation of 'show' for this value` |
| a `move` closure that assigns to its capture (`tests/jsdiv/move_capture.ruu`) | `11` then `12`, exit 0 | `11` then `12`, exit 0 | `11` then `12`, exit 0 | builds, runs, exit 1, no stdout, `Assignment to constant variable.` |

Both are the same class: js disagrees with the other three in the direction that hides a program
error. The first is worse than a refusal - llvm and wasm stop the program at build, which the author
sees before shipping, while js accepts it and dies inside its own runtime after it. The second is a
Ruu program dying with a message from the host language: no `runtime error [code]`, no position, no
Ruu framing at all.

The rule this lane holds every divergence to, and it applies to the next one before it is found: **a
backend may not print an answer the interpreter did not print, and may not print a partial answer
and then fail.** Failing is allowed - refusing at build, trapping, exiting non-zero - because a
refusal the author sees is not the same defect as a wrong answer. Printing something the model and
the interpreter do not agree with is never allowed, and printing a prefix of an answer before dying
is the same defect wearing a partial answer. That property is the half of each pin that stays after
a fix; the measured behaviour beside it is the half that turns over.

Each is pinned twice. A property that stays true after the fix (js may never print an answer the
interpreter did not, and may never print a partial answer and then fail) and the current measured
behaviour, which is meant to be turned over by the fix. The first divergence is also in
`tools/indep/known.mjs` as `js-primitive-trait-object`, which is what keeps the generated corpus
green while it is live; the fixture here is the hand-written witness for the same defect, and it
carries the refusal's position derived from the fixture rather than copied.

## Measured again at the current weights, 11 Dec 2026

The snapshot at the top is the 2026-12-09 corpus: 53 types, weights summing to 185. The weights were
raised after it, so the shortfall it describes is a claim about that corpus and not about this one.
Measured on `test/indep-rebased`, same window and same three-unit budget:

```
RUU_ZIG=<zig> node tools/indep/run.mjs --seed 5000 --count 101 --units 3 --backends js --out <dir>
```

101 programs, **292 unit slots**, all **55 of 55** types drawn, 0 findings, 0 invalid, 0 units
dropped, exit 0. One backend (js) plus the interpreter as the reference in every program; llvm and
wasm were not in this run, so this file is not evidence about them.

| unit | 2026-12-09 | now | | unit | 2026-12-09 | now |
| --- | --- | --- | --- | --- | --- | --- |
| contract | 1 (0.37%) | 12 (4.11%) | | closurecap | 6 (2.20%) | 6 (2.05%) |
| money | 1 (0.37%) | 12 (4.11%) | | arith | 13 (4.76%) | 3 (1.03%) |
| closure | 2 (0.73%) | 5 (1.71%) | | opt | 4 (1.47%) | 1 (0.34%) |
| contractfail | 2 (0.73%) | 8 (2.74%) | | vec2 | 3 (1.10%) | 1 (0.34%) |

The answer to the question this file asked - whether raising the weights closes the shortfall at the
same corpus size - is yes for the constructs it named. The two units at one draw in 273 are now at
twelve in 292, and the over-sampled `arith` fell from the top of the table to near the bottom. It is
not yes for the tail as a whole: `opt` and `vec2` each draw once, so "55 of 55 appeared" is still
one appearance for two of them, which is why the nightly keeps a floor (`--min-per-unit`) instead of
reading this table as coverage.

## What this measurement found: a declaration block emitted twice

Seed 5010 draws `i128` twice, and both draws emit the shared helper `fn opaque128`. Two copies of it
is a duplicate declaration, so the front end refused the whole program with E0102 and the slot tested
nothing while the run still reported `clean 96 ... invalid 1`. Over seeds 5000..5999 on the tree
before the fix, 205 of 1000 programs carried a block emitted twice, and none carried two blocks that
differed under one name, so dropping the repeat closes the class.

The fix dedupes a unit's whole declaration block, never a line. A first attempt deduped lines, which
deleted the `}` that closes `twice2` in the `result` unit's block and made 18 of 101 programs
invalid - the front end said `'fn' starts a declaration, which goes at the top level`. Declarations
here are line fragments, and two identical `}` lines inside one block are structure.

Both directions are pinned in `tests/indep.test.js`: seed 5010's program declares `opaque128` once
and is accepted and prints the model's lines, and a block of two functions keeps both closers and is
accepted. A generated program the front end refuses is now exit 2 in `tools/indep/run.mjs` rather
than a count beside a clean run; with the block dedupe removed, `--seed 5010 --count 2` prints
`INVALID: 1 generated program(s) were refused by the front end, so those slots tested nothing` and
exits 2, and the same command on the fixed tree exits 0.
