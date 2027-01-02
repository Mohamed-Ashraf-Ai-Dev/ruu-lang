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

### A commit that exists only in a worktree does not exist

A commit is saved when a ref on the origin holds it, not when `git log` prints it. Worktrees are
scratch: they share one repository, and the gitdir entry of every one of them lives inside the
primary clone. Delete the primary clone and every worktree becomes `fatal: not a git repository` in
the same instant, taking whatever they held - uncommitted or committed and unpushed - with them.

So push the ref as soon as the commit is worth keeping, even when the pull request is not ready. An
unpushed commit and no commit at all are the same thing the moment the directory goes.

Worked example, 2 January 2027: the working machine reached 97% of its 30 GB cap while six CI runs
were in flight. Clearing space removed the primary clone, `/tmp/wf11`, and thirteen worktrees went
with it in one command. Origin was untouched - every branch was still at the sha that had been
reported - but one commit existed only locally, the fix for #914's red lane. It survived only
because the changed file had been copied to `/tmp` to be run twice, and it was re-committed from
that copy.

Two rules follow from it:

- **The primary clone is never what you delete under disk pressure.** Prune worktrees instead,
  oldest first, with `git worktree remove <path>`, so the gitdir entry goes with the tree. An
  `rm -rf` of a worktree leaves the entry behind and the next `git worktree add` refuses the path.
- **Read the room before a run, not after it fails.** `tools/disk-room.sh` prints the free space,
  the worktree count and their sizes, lists them oldest first, and exits 1 when either number is
  past its limit (`--need-mb`, `--max-worktrees`). It reads and never deletes: the prune commands it
  prints are for you to run, oldest first, and the primary clone is never among them. Run it before
  a batch of builds rather than discovering the cap mid-flight, when the thing you delete is
  whatever is nearest and the nearest thing is the one everything else points at.

### A sha in a header is not a date

A lane that reads a ref and quotes it states the sha **and the moment it was read**, and when the sha
is not live main, how far behind it is:

    main = f454d766ee8ee2b336a7693b977e0e7a9e8c0495 (live main, 2027-01-02T07:52:10Z)
    main = 3f2f2493883218147433a3f10c5b2b04c93e0dac (28 commits behind live main, read 2026-12-31T23:41Z)

The second line is the one that matters, because it is the one a reader cannot get from a bare sha. A
sha in a header is not a date and not a distance: it reads as current whether it is four minutes or
four days old, and the difference is invisible exactly when it is largest.

Two failures make a clone answer about the wrong tree, and both are silent:

- **A clone of a working tree.** On 25 December two lanes cloned another lane's working tree, so their
  `origin/main` was that tree's local branch, 1423 commits from the real one, and they started rebasing
  onto a history that was not main. Nothing in the output of a clone says which kind it is; only the
  origin URL does.
- **A fetch that cannot update.** A fetch into a ref that is not a fast-forward is a no-op: no error, no
  output, exit 0. On 1 January the census clone carried a corrupt pack, its `git fetch origin main` had
  changed nothing for days, and 46 refs were measured against a main 28 commits old and reported as "at
  main". Every command it broke exited zero.

Which arm has actually been watched is narrower than what the check covers: a filesystem-path origin has
been reproduced and refused, and a stamp that disagrees with the live sha has been reproduced and refused,
but a silent no-op fetch has not - the read-back below compares the clone's ref against the sha the origin
advertises, so it should catch one, and nobody has yet watched it fire. Treat that arm as unproven until
someone does.

So before any ancestry claim, verify the clone, and let the wrapper print the line you will quote:

    node tools/ci/clone-provenance.mjs --repo <clone>          # origin is a URL, not a working tree
    node tools/ci/read-at.mjs --repo <clone>                   # stamps '<sha> (live main, <time>)'

`read-at.mjs` reads the ref live, fetches it, compares what the clone holds against what the origin
advertises, and refuses to print a stamp when they differ. It exits 1 for a wrong clone and 2 when the
check could not run - a check that could not run is not a pass. Quote its line rather than a sha you
remember.

**And re-prove rather than cite.** A proof that a fetch works has a half-life of one landing: the line
above was true at 07:52Z, and by the next morning it named a main that no longer existed, because a
landing moved main between the proof and the report. That is not an argument for proving less often -
it is the argument for the stamp carrying its time, so that a stale proof is visible as one.

### The identity that lands is the one on both columns

`ci.yml` refuses a pull request whose commits do not carry
`Mohamed Ashraf <255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com>` in BOTH the author and
the committer column. That check runs after the push and on a fifty-minute gate, so run the same
check locally first, in the same command as the push:

    bash tools/check-identity.sh origin/main..HEAD && git push <remote> <branch>

The `&&` is the whole point: a refused check then leaves nothing pushed, and the push cannot happen
on its own.

Set the identity in the environment, not on the command line. `-c user.email=...` beats every
config in the repository, so `git config user.email` reads correctly while the commit carries
something else:

    GIT_AUTHOR_NAME="Mohamed Ashraf" \
    GIT_AUTHOR_EMAIL="255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com" \
    GIT_COMMITTER_NAME="Mohamed Ashraf" \
    GIT_COMMITTER_EMAIL="255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com" \
    git commit -F message.txt

An amend does not repair an author: `git commit --amend --no-edit` keeps the author column from the
commit being amended, so a commit made with the wrong address keeps it through any number of
amends. `--reset-author` is what rewrites both columns from the environment.

Worked example, 2 January 2027, three attempts at one commit: `-c user.email` produced
`Mohamed-Ashraf-Ai-Dev@users.noreply.github.com` - the noreply address without the `255666083+`
prefix - and the guard refused it; `--amend --no-edit` kept that author and the guard refused
again; `--amend --reset-author` with both columns in the environment pushed. Nothing reached origin
on either refusal, which is the guard earning its place: each refusal happened in the same command
as the push it stopped.
