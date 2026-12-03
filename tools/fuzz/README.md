# Differential fuzzing: interpreter vs JavaScript backend

`differential.mjs` generates random but type-correct Ruu programs, runs each one through
`ruu run` and through `ruu build --backend=js` followed by node, and compares stdout, stderr
and exit status byte for byte. Any difference is reported as a bug: the two sides are
supposed to be the same language.

Run it from the repository root:

```
node tools/fuzz/differential.mjs --seed 1 --count 200
```

Options:

- `--seed N` first seed. Program N uses seed N, so every program is reproducible:
  `--seed S --count 1` regenerates exactly the program a finding came from.
- `--count N` how many programs to generate (seeds seed..seed+count-1).
- `--timeout MS` per-run cap for `ruu run`, `ruu build` and the compiled program, so a hang
  on either side becomes a finding instead of stalling the hunt.
- `--out DIR` where findings go (default `fuzz-findings/`).
- `--max-lines N` cap on statements in `main` (default 40).
- `--no-shrink` record the whole program instead of minimizing it. Shrinking is the
  expensive part, and the seed reproduces the program, so a hunt and its minimization can
  be split: hunt with `--no-shrink`, then re-run the finding's seed without it.
- `--probe` do not fuzz; instead list which constructs the backend accepts today, so the
  generator can be grown deliberately rather than by guessing.

## What a difference looks like

Classes, in the order they are checked:

- `timeout` one side did not finish within `--timeout`.
- `build-failed` the backend failed on a program the interpreter ran, without a located
  `E-BACKEND` diagnostic. A located `E-BACKEND` refusal is a declared gap in the backend's
  subset and is skipped, not reported.
- `stdout` stdout differs.
- `status` exit status differs.
- `stderr-location` stderr differs only in file:line:col. Still a bug: trap positions are
  part of the language's behavior, so this is reported, not folded away.
- `stderr` stderr text differs.

A program the front end rejects is the generator's bug, not a finding: it is counted as
invalid and skipped, so a hunt is never a list of the generator's own mistakes. A rising
invalid count means the generator drifted from the checker's rules.

## Deduplication

One live bug otherwise fills every report with itself. The first differing line pair
(interpreter vs compiled) is the failure signature; a repeat of a signature is counted as a
duplicate, and only the first occurrence is shrunk and written out. The summary line prints
both counts.

## Shrinking

Each first-occurrence finding is minimized by deleting lines while the same signature
survives. Matching the signature rather than the class keeps the repro on the bug that was
reported when one program trips two bugs. Deletion works in blocks, largest first, ending
with single lines; a removal that breaks the syntax lands in another class and is never
kept. Line-based deletion cannot unbalance braces, so a dead declaration whose lines
interleave with a live one can survive; what remains is still small enough to read.

Each finding is a directory named `<class>-seed<N>` containing:

- `program.ruu` the minimized program
- `interp.stdout` / `interp.stderr` the interpreter's output
- `compiled.stdout` / `compiled.stderr` the compiled program's output
- `meta.json` the seed, the class, both exit statuses, and the repro commands

## Growing the generator

The generator only emits constructs the js backend accepts today (run `--probe` for the
list): arithmetic on all integer widths including casts, shifts and min/-1 edges, decimals
and `div_round` in all seven rounding modes, money, structs with invariants and `&mut`
methods, enums and match, tuples, arrays with variable indices, `Vec`, references, closures
with captures, contracts with `require`/`ensure`/`old`, `?` on `Result`, error values passed
around as values, and the string, math and collections natives.

When a hunt stops finding new signatures, that is the time to teach the generator a new
construct, not to run more seeds. When a construct starts finding the same bug on every
program, the dedup counter keeps the report honest; fix the bug, then hunt again.
