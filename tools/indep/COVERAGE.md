# Generator coverage: what the fuzzer reaches, and what it can prove

Measured 2026-12-09 on branch `test/independent-fuzz-v1` (base tag v1.0.0, `4d199437`).
Corpus: seeds **5000 to 5095**, 96 programs, `--units 3`, four-backend gate (interpreter, js,
llvm, wasm). Counts accumulate in the `coverage.json` the runner writes into its `--out` dir.

A green fuzz run is only evidence about the constructs the corpus actually reached, so this file
records the denominator next to the result. Every number below is out of **273 unit slots**, not
out of 96 programs, because a program carries three units and the units are what the gate
exercises.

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

- **reached**: all 43, distribution above.
- **can fail at all**: measured for 10 of 43 (`tools/indep/mutcheck.mjs`, seed 900), each by a
  narrow mutation of its own generated program, each red for the expected reason with the unmutated
  control green: `arith` (line 2: model "970" got "1455"), `bool` ("false" got "true"), `contract`
  (two mutations: `trap [contract] precondition failed in 'withdraw0'` and `postcondition failed`),
  `dec` ("76.3" got "144.7"), `float` ("0.75" got "2.0"), `i128` ("350680646395977" got
  "1066912539373850480836608"), `loop` ("10" got "15"), `str` ("true" got "false"), `u64` ("49"
  got "17"), `widths` ("-2815476092" got "-4223214138"). Red in this harness looks like a
  model-stdout or model-exit mismatch carrying the value or the trap.
  The remaining 33 are NOT MEASURED, and the tool prints that per unit rather than leaving it out.
  One attempt at `str` was `count("beta", "be")` to `count("beta", "b")`, which changes nothing
  because "beta" holds one "b" as well as one "be": it came back green and the tool refused the
  unit, which is the tool working. The entry was replaced with one that changes the answer.
- **would notice a compiler regression**: not measured for any unit.
- The other 42 program-level mutations are not run yet.

## What this file is not

It is not a claim that the 42 unmeasured units cannot fail, and it is not a claim that the ones
measured are sufficient. A unit whose own program cannot be mutated narrowly enough to answer the
question is to be recorded here with the reason, not given a blunt mutation that would make it
look answered.
