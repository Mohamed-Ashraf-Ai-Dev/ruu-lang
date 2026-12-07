# parallel - concurrent work in Ruu

Three real concurrent workloads: hashing a directory tree on N threads (checked
against a serial reference digest), N threads incrementing one atomic (checked
exactly), and a worker producing items through a channel.

```
parallel hash <dir> [--workers=N]   # parallel SHA-256 over the tree, compared with serial
parallel counter [--workers=N]      # N threads x 50,000 atomic increments, exact total
parallel pipeline                   # one worker, 1,000 items through a channel
```

## Running it

```
node bin/ruu.js run  apps/parallel/main.ruu --cap=args -- hash apps --workers=4
node bin/ruu.js test apps/parallel/tests.ruu
node bin/ruu.js build apps/parallel/main.ruu --backend=llvm --out=/tmp/par --cap=args
/tmp/par/program counter --workers=8
```

## Measured, on this machine

```
$ /tmp/par/program counter --workers=8
workers      8
increments   400000
expected     400000
match        yes

$ /tmp/par/program hash big2 --workers=4      # 200 files x 512 KiB = 100 MiB
bytes        104857600
serial       140 ms
parallel     144 ms
serial sha   55ce90a3...00286f
parallel sha 55ce90a3...00286f
match        yes
```

**This machine has one CPU** (`nproc` = 1), so wall-clock speedup cannot be shown
here: four workers and one worker take the same time on a single core. What the
run does prove is correctness under real threads: the atomic total is exact
(8 x 50,000 = 400,000, no lost updates), and the parallel digest equals the serial
digest byte for byte, so every file was hashed exactly once with the right content.
A timing comparison needs a multi-core machine; the program prints both numbers.

On the interpreter, worker startup dominates (about 120 ms per worker), so
`hash` on a small tree is slower than serial there; the native build starts a
worker in about a millisecond.

## What it exercised in Ruu

`concurrent::spawn_string` (a top-level `fn(string) -> int64` on a real thread),
`spawn_atomic_int64`, `spawn_sender_string`, `atomic_int64` / `clone_atomic` /
`atomic_add` / `atomic_load`, `channel_string`, `send_string`, `recv_string`,
`close_sender_string`, `close_receiver_string`, `join_int64`; `JoinInt64` as a
move-only handle; time measurement with `time::now_millis`; files and crypto
inside a worker; a serial reference implementation for the same work.

## What Ruu was missing, and what was done about it

1. **A worker takes one string and returns one int64. Nothing else crosses.** So a
   worker cannot be given both a work queue and a result channel, and cannot return
   a string or a struct. **Workaround:** the chunk carries its own part number on
   its first line and the worker writes its digest lines to `parts/<n>.txt`; the
   parent reassembles. A real job system needs `spawn` with a typed payload and a
   typed result, or a shared queue plus a shared result channel.

2. **`try_recv_string` traps when the sender has closed and the channel is empty** -
   documented behaviour, not a bug (`docs/CONCURRENCY.md:277-286` follows the int64
   channels). A consumer cannot use `try_recv` to find the end of a stream: the drain
   loop dies with `runtime error [concurrency] channel sender disconnected` on the
   iteration after the producer returns. With a live sender an empty channel returns
   `none` normally. **What this program does instead:** the consumer receives exactly
   the number of items the producer sends, with blocking `recv_string`. A consumer that
   does not know the count up front needs either a sentinel message or a `recv` that
   reports the closed-and-empty state as `none` rather than a trap - that last one is a
   feature request, not a defect. The compiler lane has pinned the trap as a test citing
   `docs/CONCURRENCY.md:277-286`, so the behaviour is now covered and cannot drift
   silently.

3. **A `Vec<JoinInt64>` cannot be iterated.**
   `for j in jobs { join(j); }` is `error[E0800]: iteration cannot copy concurrency
   handles; consume endpoints explicitly`, which is correct but means every join
   loop is `while jobs.len() > 0 { let j = jobs.remove(0); ... }`. `remove(0)` is
   O(n); there is no `pop`-in-a-for. Minor.

4. **The close functions are per payload type** (`close_sender` is int64 only,
   `close_sender_string`, `close_sender_bytes`), so the wrong one is a type error
   with a clear message. Fine, but a generic `close` over the endpoint type would be
   one name instead of six.

5. `parts/` has to be cleaned by hand before a run: there is no `fs::remove_dir_all`,
   so stale part files from a previous run would be counted. The program lists and
   removes them one by one.
