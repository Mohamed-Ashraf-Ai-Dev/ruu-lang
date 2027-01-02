# Contributing to Ruu

Ruu is a compiler written in JavaScript. It has no build step, no dependencies and no
transpiler: the files under `compiler/`, `std/`, `crypto/` and `bin/` are the source, and
`node bin/ruu.js` runs them directly.

## Get set up

    git clone https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang
    cd ruu-lang
    node --version        # 20 or newer
    npm test

For the full suite, put a zig toolchain on the `PATH`. The `llvm` backend drives the
`clang` inside a zig distribution, and the native and wasm tests need it:

    cd /tmp && mkdir -p zig && cd zig
    curl -fsSL -o zig.tar.xz https://ziglang.org/download/0.17.1/zig-x86_64-linux-0.17.1.tar.xz
    tar -xf zig.tar.xz --strip-components=1
    export PATH=/tmp/zig:$PATH

`RUU_ZIG=/path/to/zig` works too. Without a toolchain the llvm and wasm tests skip, or
fail where they assert a build (docs/STABILITY.md); with one, the whole suite passes.
`docs/BACKENDS.md` has the details.

## Where things live

    bin/ruu.js                 the CLI: argument parsing and the seventeen commands
    compiler/lexer/            tokens and the lexer
    compiler/parser/           the parser and AST
    compiler/semantic/         the type checker, ownership pass, std signatures
    compiler/ir/               lowering, the optimizer, IR printing, the IR runner
    compiler/backend/          interpreted, js, llvm and the runtime they share
    compiler/format/           the formatter behind `ruu fmt`
    compiler/audit/            the checks behind `ruu audit`
    std/                       the standard library, registered in std/registry.js
    crypto/                    the reference cryptographic primitives
    examples/                  the example programs, used as test material
    tests/                     node:test suites
    docs/                      grammar, types, architecture, standard library, backends, crypto

## Rules the code keeps

- **The interpreter is the semantic reference.** Every backend is tested by running the
  same program both ways and comparing stdout and exit status. A backend that cannot
  compile a construct must refuse it with a located `E-BACKEND` diagnostic. Approximating
  is a bug.
- **Diagnostics carry a code.** `E0200` for types, `E07xx` for ownership, `E-BACKEND` for a
  backend refusal, and so on. A new check gets a code, a message and a test.
- **No dependencies.** `package.json` has no `dependencies` or `devDependencies`, and adding
  one needs a conversation first.
- **`std/` is loaded relative to the package, never the working directory.** Imports in
  `compiler/` and `std/` resolve through `import.meta.url`, so `ruu` works from any
  directory once installed. Do not introduce `process.cwd()` into a module path.

## Tests

    npm test                              # the whole suite
    node --test tests/lexer.test.js       # one file
    node --test --test-name-pattern=Vec   # one test

Add a test with every behaviour change. For a compiler bug, the test should fail on the
code before your fix. `tests/` is the only place that may import from `compiler/` directly;
everything else goes through the CLI.

## Style

- ES modules, two-space indent, single quotes, semicolons.
- Comments explain why, not what. The tree is already written this way; match it.
- Keep a public behaviour change out of a refactor commit.

## Packaging

`npm pack` must keep working, and the tarball must be installable on its own:

    npm pack
    npm i -g --prefix /tmp/prefix ./ruu-lang-<version>.tgz
    cd /tmp && PATH=/tmp/prefix/bin:$PATH ruu run fib.ruu

`crypto/` is in `files` because `std/` imports it. Removing it from `files` produces a
package that installs and then fails at import time. The CI workflow runs this smoke test
on every push.

## Sending a change

Open a pull request that says what broke, what you changed and how you tested it. Paste the
commands you ran. If a claim in the README is now wrong, fix the README in the same pull
request; the documentation is part of the change.

### Stage by path, never `git add -A`

`git add -A` stages everything in the working tree: files a tool wrote while you were working, and
files that belong to a branch you are not on. That has contaminated two pull requests here. Stage the
paths you changed, and read `git status` before you commit. An unexpected untracked file is a
question about where it came from, not something to sweep into the commit.

### Build the file you unioned

When a merge conflicts in a `.ruu` file and the resolution is a union - both sides' blocks kept, side
by side in one scope - the file must be BUILT as part of resolving it, before the merge is pushed.

The suites that cover the modules the file uses are not enough. On #274 the merge of current main
into the Arabic block work passed four suites: `arabic_classes` 4/4, `gsub_tags` 2/2, the kitfont
sentinel derived and discriminating, `arabic_hb` 0 of 361 strings different. None of them builds
`examples/android-arabic/main.ruu`, and that file did not compile - the union put main's canvas block
and the branch's control block in one function, both opening with `var cc = gfx::new_canvas(1080,
400)`, and the compiler answered `E0102: 'cc' is already declared in this scope` at main.ruu:264.

A union is exactly where two blocks that each compiled end up in one scope, so it is where a green
over the suites is most likely to be green over an absence. Build the file.

### Attribute a red by swapping one file

When a job goes red on a branch that changes more than one thing, do not guess which change did it
and do not bisect with a rebuild per commit. Swap one file for its version at an older commit,
rerun the suite that was red, and see whether the red clears.

Worked example, 21 December 2026: #438's CI run 50776699495 had seven jobs red - smoke, all four
test lanes, `kitfont device artifact` and `arabic positioning against the font`. Replacing
`compiler/backend/llvm.js` with its version at `5b90647f`, and touching nothing else, turned every
one of them green:

| suite | at the head | with `llvm.js` at `5b90647f` |
| --- | --- | --- |
| `tests/arabic_hb.test.js` | 2 fail | 2 pass |
| `tests/kitfont_device.test.js` | 1 fail | 1 pass |
| `tests/network.test.js` | 1 fail | 12 pass |
| `tests/leak_struct_fields.test.js` | 1 fail | 0 fail |
| `tests/ttf_cmap12.test.js` | 1 fail | 0 fail |

Seven jobs, one file, one commit. Bisecting the branch's twenty-five commits with a full CI run
each would have cost seven runs from a shared runner pool that was at that moment starving main's
own post-merge certification.

Two rules make the swap mean something: change exactly one file, and rerun the suite that was red
rather than one you chose. If the red clears, that file holds the defect and the next question is
where inside it. If it does not, the swap has excluded that file, and that is a result too - it
costs one local run instead of one CI run to learn.

### A push to a pull request branch cancels the runs already queued on it

`ci.yml`'s concurrency group is `ci-<event>-<ref>` with `cancel-in-progress` true for
`pull_request`. A second push to the same branch is a new event in the same group, so it cancels
the run in flight and every run still queued at the previous head.

That is what makes "one head per PR while a run is queued" a rule about keeping evidence alive
rather than a preference. If a gate is queued at head A and you push head B, the run that would
have reported on A is cancelled, and a cancelled run measured nothing: the green you were waiting
for never arrives and the red you would have had to read is never printed.

So wait for the queued run to report, or for every run at that head to report, before re-heading.
When the queued run is the required one, wait for that one specifically - the other workflows at
the same head can report first, and pushing on those cancels the same group. Worked example:
#438 at `5e0928bdc` had four runs queued and `android-startup` reported success first; a push
then would have cancelled the `CI` run, which was the required gate, along with the arabic device
stage and the device bridge, all still queued at that head.

### Regenerate the catalogue in the commit that changes a message

Two documents are generated from the compiler's own messages: `docs/ERRORS.md` by
`node tools/gen-errors.mjs`, and the refusal table in `docs/SPEC.md` by
`node tools/gen-spec-errors.mjs`. Both take `--check`, and `tests/errors_doc.test.js` and
`tests/spec_errors.test.js` run it, so a stale document is a red whose failure message names the
generator to run.

A commit that changes any message those catalogues are built from regenerates the document in the
same commit. Not in a follow-up commit, and not with a note that the document is behind.

Both costs of skipping it were paid in one night. #893 changed a refusal message and left
`docs/SPEC.md` stale. #922 changed two error messages, one gaining an ellipsis and one losing a
clause, and left `docs/ERRORS.md` stale; its test lane went red on `1 !== 0` in
`tests/errors_doc.test.js` carrying the generator's own sentence. Each was a one-line
regeneration, and each cost a gate run and a re-head.

The regeneration belongs in the commit because the diff is where a reviewer reads what a message
now says. As a second commit it is a diff nobody reads, and the run in between is a gate that
cannot go green.

If you do not know whether your change reaches a message, run both generators without `--check`
and commit whatever they rewrite. An empty diff is the answer that it did not.

### A number in a fixture comment is a prediction; a number in a row is an assertion

The leak fixtures open with a PREDICTION, written before the fixture's first run, and the row in
`tools/leak/shapes.mjs` carries the ASSERTION, set from what the gate printed at that tree. The two
are allowed to disagree, and the disagreement is the finding rather than a mistake to tidy up.

`examples/leak/window_param_iter.ruu` predicts, in its own comment, `freed, 0.00 blocks / 0.00 B`,
and it measures 2.00 blocks / 88.00 B an iteration. That gap is a leak nobody had measured before
the row existed, and it is only visible because both numbers were kept.

So do not edit the prediction to match the measurement: it records what the change was believed to
do, and the next reader comparing the two learns where the belief was wrong. And do not edit the row
to match the prediction: the row is what the gate checks, and moving it to a believed number is
re-pinning a gate to make it green, which is the one thing a row may never do.

### Check that the batch is the union of its members

Concurrency is about not destroying a gate; this is about not trusting one.

A batch pull request carries several changes, each as its own merge commit. The gate tests the
tree, and a merge resolution that quietly kept one side produces a tree that tests fine and ships
someone else's intent. The batch's own shape is the only thing that can catch that. It is the
failure mode batching has and a single-item pull request does not.

So before the gate, measure the shape. `git diff --stat main <batch>` must list exactly the union
of the members' own file sets, with each member's set computed against ITS OWN merge-base with
main so no rebase noise enters:

```
for m in <member1> <member2> <member3>; do
  git diff --name-only "$(git merge-base main "$m")" "$m"
done | sort -u > /tmp/union

git diff --name-only main <batch> | sort > /tmp/batch

comm -23 /tmp/batch /tmp/union   # must be empty: nothing in the batch that no member changes
comm -13 /tmp/batch /tmp/union   # must be empty: nothing a member changes that the batch dropped
```

Both directions must be empty, and both are worth running separately: the first catches a file
swept in from someone else's working tree, the second catches a member whose change was half
resolved away and whose other half still compiles.

Worked example, batch 3 on 18 December: 13 files in the diff, 13 in the union, `comm` empty in
both directions.

Each member stays its own merge commit - no squashing. Attribution is what batching costs, and
keeping the members separate is how most of it is bought back: `git diff <batch> <one-of-them>`
still answers exactly what the other members added, which is the question you ask when one of them
turns out to be wrong.

### A skipped job is not a passing job

Paths filters save the pool by not starting jobs a change cannot affect. The cost is that a skipped
job and a job that passed look the same on the run summary: both leave the check green. If a filter
is narrower than the diff, the run reports success over work it never did, and nothing on the
summary distinguishes that from success over work it did.

So read the job list, not the conclusion. For every required context, confirm it RAN. A `skipped`
conclusion on a context the diff reaches is a red whatever the run says. This repository has nine
required contexts - smoke (node 22), bridge harness (jvm), pack and install from the tarball,
android surface (push), every example compiles for android, game bench debug APK from this head,
docs examples and reference, arabic positioning against the font, test (node 22) - and a change to
`compiler/`, `tests/`, `tools/`, `.github/workflows/`, `docs/` or `examples/` has a claim on all
nine. The device stages are not required; a skip there is expected and is not what this is about.

The run summary cannot show the difference between a skip and a pass. The job list is the only
place it shows.

Worked example: the 21 December batch (#505) carries the paths-filtered `ci.yml` it will itself be
judged by, so its gate is the first run under the new filters - the run deciding whether the filters
are right. A green there is only worth something after its job list has been read.
