# tests/fixtures

EVERY FILE HERE IS A CONFORMANCE EXAMPLE. The sweeps prove the three backends agree with the
interpreter and prove nothing about cost.

Measured on 29 December, over the 121 `.ruu` files here: 82 of them are named by no test at all and
run only because a directory walk reaches them - 78 in `std_llvm/`, swept by `tests/std_llvm.test.js`,
and 4 in `std_audit/`, swept by `tests/std_audit.test.js`. For each of those the sweep asserts that the
build exits 0 and that stdout, stderr and status equal the interpreter's, on js, llvm and wasm. That is
a differential, and FOR A FIXTURE WHOSE SUBJECT IS AN ALLOCATION IT IS THE WRONG ORACLE, because all
four backends leaking identically passes.

Two of the 82 state a cost claim in their own header, and both are pinned by
`tests/swept_fixture_claims.test.js`, which measures them through the real allocator at two iteration
counts instead of comparing their output:

- `std_llvm/vec_filter_map_owns.ruu` - "a filter or map result owns its header, its buffer and its
  element blocks".
- `std_llvm/closure_inline_argument_env.ruu` - "the loop below is flat at n=2000 and n=4000".

A FIXTURE WRITTEN TO GUARD A NUMBER BELONGS WHERE A COUNTER IS ASSERTED - `tests/leak-check` rows
(`tools/leak/shapes.mjs`) or a test that builds `tools/leak/mtrack_live.c` and reads its LIVE line. A
green sweep line is not evidence about cost, and reading one as evidence is the defect this file
exists to stop.

The other 80 are conformance examples and that is a legitimate job: they cover the std surface on every
backend. They are not measurements, and nothing here should be read as one.
