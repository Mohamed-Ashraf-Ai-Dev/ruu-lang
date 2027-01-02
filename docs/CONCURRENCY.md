# Concurrency

## Contract and staged delivery

Concurrency uses real workers, not an inline queue called threads. The interpreter
and Node JavaScript backend use Node worker threads. Native LLVM uses the platform's own
threads: POSIX threads on Linux and macOS, Win32 threads on Windows, bionic pthreads on
Android (the Windows and Android builds are compile- and link-verified only, never run).
Browser JavaScript and WASM refuse a concurrency operation, because they have no
implementation with the same contract.

The existing `atomic { ... }` syntax is a rollback transaction in one execution
context. It is not a cross-thread lock or a memory-ordering primitive.

Stages are gated by deterministic tests before the next stage is enabled:

1. Worker threads: spawn/join, owned inputs and results, non-copy join handles.
   The first executable gate is `concurrent::spawn_int64(worker, input)` and
   `concurrent::join_int64(handle)`, where worker is a top-level
   `fn(int64) -> int64`. Later gates add general Send values and move closures.
2. Channels: typed bounded FIFO channels, owned messages, sender duplication,
   close/disconnect, blocking send/receive and nonblocking try operations.
3. Shared state: `Mutex<T>` with scoped access and poison reporting; int64 and
   bool atomics with sequential consistency first. No unsynchronized shared vars.
4. Async functions and await: lazy owned futures, structured cancellation, an
   executor and channel/timer wakeups. Await is suspension, never polling in a loop.

Only the implemented gates below are language capabilities. General payloads and
the remaining design stages are not implied by the int64 implementations.

## Ownership and Send

A join handle is move-only. Joining consumes it exactly once. Returning it or
passing it transfers the right to join. Copying, cloning, printing, aggregate
construction or field access must not forge a handle. Spawn transfers ownership
of its input. Worker output transfers back at join. References cannot cross the
worker boundary, including references nested inside structs or captured closures.

Send is structural: integers, bool, floats, owned strings/bytes, tuples, arrays,
Vec and structs/enums of Send fields qualify. Secret buffers, external pointers,
references and non-move closures do not. A shared Mutex/atomic/channel endpoint
is Send only through its runtime-managed handle, never by cloning raw memory.
The first gate only accepts int64, so its Send proof is explicit and small.
User-defined Send declarations will not bypass structural checking.

## Lifetime, failure and determinism

Spawn starts work before returning. Join waits without running the worker on the
calling thread. It establishes a happens-before edge for the result. Worker traps
become located concurrency traps in the joining thread, with no host stack leak.
A worker does not inherit the parent's mutable globals, references or local scopes.
Output ordering between independent workers is unspecified. Tests assert joined
results, barriers and FIFO order rather than sleep durations or output races.

A dropped unjoined first-gate handle does not cancel the worker. Workers do not
keep the parent process alive; orderly completion requires join. A process exit
can therefore abandon unjoined work. Structured scopes will provide automatic
join/cancellation in a later gate. This limit is explicit, not silent detachment
masquerading as completion.

Channels transfer each message once. A closed empty channel reports disconnect.
Mutex access cannot outlive its guard or cross await. Locks are not reentrant.
Atomics begin with sequential consistency; weaker orderings need separate tests
and an explicit API extension. Deadlocks are possible with blocking channels and
locks, and are not converted into fabricated successful results.

## Backend handoff

The first native ABI needs spawn of a static function trampoline plus owned int64
argument, an opaque move-only handle, and consuming join returning int64 or a
located worker-failure trap. No C callback can unwind across the boundary.
Native tests must prove worker overlap with a barrier, join-once checking,
negative Send cases and worker-trap propagation. Windows and Android builds alone
do not establish executed thread correctness on those targets.

## Implemented gate: int64 workers

The interpreter and emitted Node JavaScript programs implement:

```ruu
fn square(n: int64) -> int64 { return n * n; }
fn main() {
  let job = concurrent::spawn_int64(square, 7);
  print(to_string(concurrent::join_int64(job)));
}
```

`JoinInt64` is opaque and move-only. It cannot be constructed or cloned, including
when nested in an aggregate, and formatting it is a compile error. This gate does
not accept closures, references or arbitrary payload types. WASM and browser
HTML refuse these operations.

Native LLVM runs `spawn_int64` and `join_int64` on POSIX threads (Linux and macOS
executables). The worker is a static `fn(int64) -> int64` started through a pthread
trampoline; the handle is an opaque runtime pointer; `join_int64` is `pthread_join`,
which orders the result after the worker's writes. A worker trap or `os::exit` is
recorded and re-raised as a located `[concurrency] worker failed: ...` trap at the
join, with the same stdout, stderr and exit as the interpreter (no unwinding crosses
the thread boundary; the worker thread ends by a jump to its own trampoline). Workers
run on a 256 MiB stack, so runaway recursion is the usual clean `[stack]` trap
reported at join (its message differs from the interpreter's engine message). Limits:
`async fn`/`await` in the int64 gate described below run on LLVM and WASM too, on the
calling thread, with no scheduler behind them; the structured task extension
(`start_int64`, `task_result`, `cancel_task`) stays refused on LLVM (channels, atomics and
mutexes are described below); WASM
refuses every `concurrent::` call at build time; the Android and Windows targets build them
(bionic pthreads and Windows threads, build-verified only, never run here); a program with module-level
variables refuses workers (the interpreter gives a worker its own copy, a thread would
share them); stdin and the `wasm::` framebuffer/state functions trap inside a worker
because their process-wide state is not synchronised; an unjoined handle's worker is
not waited for. Each handle leaks a small record (about 48 bytes) after join.

Native LLVM also runs the int64 channels, atomics and mutexes on those threads:
`channel_int64`, `send_int64`, `recv_int64`, `try_send_int64`, `try_recv_int64`,
`clone_sender`, `close_sender`, `close_receiver`, `spawn_sender_int64`,
`spawn_receiver_int64`, `atomic_int64`, `clone_atomic`, `atomic_load`, `atomic_store`,
`atomic_add`, `spawn_atomic_int64`, `mutex_int64`, `clone_mutex`, `mutex_update` and
`spawn_mutex_int64`. A channel is a bounded ring buffer under one pthread mutex with two
condition variables; every wait re-checks its state, so a close wakes all waiters. The
trap texts and the close, drain and disconnect rules are the interpreter's. A worker
closes the endpoint it was given when it returns, traps or exits. An atomic is a C11
sequentially consistent cell (`atomic_add` wraps and returns the old value). A mutex is
a pthread mutex plus a poison flag; a trap inside a `mutex_update` callback (also inside
a worker) poisons and unlocks it and is re-raised at the `mutex_update` call as
`[concurrency] [kind] message`, as the interpreter does, and later access traps
`mutex poisoned`. Limits: locks are not reentrant (a callback that locks its own mutex
deadlocks, as on the interpreter); `os::exit` inside a callback in a worker poisons the
mutex and is reported at join (not compared with the interpreter); the channel
buffer is freed when both ends are closed, endpoint, atomic and mutex records are never
freed. Node builds include `ruu-concurrency.mjs`; keep it
beside the generated program and runtime. Worker output may interleave, and worker
filesystem/environment permissions are those of the parent process. A worker is
not a security sandbox. Joining a worker that calls `os::exit` reports worker
failure rather than exiting the joining thread.

The implementation uses shared completion state for blocking join, so it does not
depend on the joining thread's event loop processing a worker message. Tests use a
two-worker barrier to prove overlap without timing a CPU loop. Startup failures
and checked traps are tested; out-of-memory/host termination can still terminate
the process and are not recoverable language guarantees.

## Implemented gate: bounded int64 channels

`concurrent::channel_int64(capacity: int64)` returns `(SenderInt64, ReceiverInt64)`.
Capacity is 1 through 1048576. The original gate has one sender and one receiver. Sender duplication and receiver
transfer are provided by the extension below; other payload types remain pending.

`send_int64(&sender, value)` blocks while full. `recv_int64(&receiver)` blocks while
empty and returns the next value. Places are borrowed implicitly. `close_sender`
and `close_receiver` consume their endpoint. Receivers drain queued values after
sender close, then report disconnect as a located concurrency trap. Sending after
receiver close reports disconnect. Disconnect is not a fabricated zero value.

`spawn_sender_int64(worker, sender)` transfers a sender to a top-level
`fn(SenderInt64) -> int64` and returns a `JoinInt64`. The worker closes its sender
when it returns, traps or exits normally, including waking a blocked receiver.
Ignoring an endpoint does not automatically close it in this gate: use explicit
close, or transfer it to a worker and join. Out-of-memory and abrupt host termination
remain process failures, not guaranteed disconnect notifications.

This gate uses real shared memory and blocking Atomics waits. Tests cover capacity
one backpressure, exact FIFO sequence, draining, worker failure and receiver close.
Nonblocking operations and sender duplication are still pending.

## Implemented gate: shared int64 scalars

`atomic_int64(value)` creates an opaque `AtomicInt64`; `clone_atomic(&handle)`
creates another handle to the same scalar. `atomic_load`, `atomic_store` and
`atomic_add` are sequentially consistent. Add returns the previous value and
wraps at int64 width, deliberately unlike checked ordinary arithmetic.
`spawn_atomic_int64(fn(AtomicInt64)->int64, handle)` moves a handle to a worker.

`mutex_int64(value)` creates an opaque `MutexInt64`; `clone_mutex` shares it.
`mutex_update(&handle, fn(int64)->int64)` holds the lock for a top-level callback
and stores/returns its result. The callback receives a scalar copy, never an
escaping guard or raw reference. A callback failure poisons the mutex; subsequent
access traps. `spawn_mutex_int64(fn(MutexInt64)->int64, handle)` moves one handle
into a worker. Locks are not reentrant. The language checks that callbacks are
static functions; it does not prove the absence of indirect lock recursion.

Generic `core::clone` is refused for all concurrency handles. Only the explicit
shared-scalar clone operations duplicate these handles. This is an int64-only
scoped-update gate, not general `Mutex<T>`, atomics for bool, try-lock or recovery
from poison. Abrupt host termination while holding a lock is not recoverable.

## Implemented gate: lazy int64 async functions

Top-level `async fn f(n:int64)->int64` calls return an opaque move-only
`FutureInt64`. Calling does not execute the body. `async fn main()` is the unit
entry point; the command and emitted Node program run it to completion.
`await future` consumes the future and suspends. `concurrent::sleep_int64(ms)`
creates a timer future returning zero; its executor uses a timer wakeup, not
blocking sleep or repeated polling. Await twice and cloning futures are errors.
An unawaited future never starts, so dropping it has no effects to cancel.

This gate allows await as a let initializer, return value or expression statement,
with if statements and while/loop control flow. Async parameters/results are int64
except unit main. Async methods, generics, contracts, references, destructuring,
closures and await inside other expressions are refused. Blocking concurrent
operations are refused directly in async bodies; synchronous functions may still
block, so callers must not hide blocking work behind ordinary functions.

The original lazy gate runs one await chain. The structured task extension below
adds overlapping tasks and cancellation. Async channel/lock wakeups and general
Future<T> remain pending.

The lazy gate runs on all four surfaces: the interpreter and the `js` backend as before, and
`llvm` and `wasm` through the lowering added for it. On `llvm` and `wasm` a call to an async
function builds a task and runs nothing; `await` runs the body on the calling thread and
returns its int64. There is no scheduler, no other thread and no overlap, so side effects
happen in the order the awaits are written, which is what the interpreter does. A trap
inside the body reports the same text and the same source position on all four. `async fn
main()` is allowed. The structured task extension (`start_int64`, `task_result`,
`cancel_task`) is refused on `llvm` and `wasm` with a located `E-BACKEND`; the `js` backend
runs it. Nothing here makes CPU work parallel on any surface: threads are still
`concurrent::spawn_int64`.

## Implemented gate: structured int64 tasks

Within an async function, `start_int64(future)` consumes a future, starts its
synchronous prefix immediately and returns an opaque move-only `TaskInt64`.
`task_result(task)` consumes the task and returns a future to await its result.
`cancel_task(task)` consumes the handle and requests cancellation. At each future
scope exit, unconsumed children are cancelled and drained before exit completes.
Unobserved child errors are discarded at that cleanup boundary; await task_result
when failure needs to propagate. A task-result future that is dropped does not
remove the child from its owning scope, so cleanup still owns it.

Cancellation is cooperative at await and timer boundaries. Cancelling clears
pending timers, does not interrupt synchronous CPU loops and does not roll back
side effects already performed. Started tasks can overlap timer waits on one event
loop; this is not a claim that async CPU work runs in parallel. Threads remain the
parallel CPU API. The structured task gate uses scope-local cancellation state,
not a global mutable current-task variable.

## Implemented extension: channel sender duplication and try operations

`clone_sender(&sender)` creates another counted sender. Disconnect occurs only
after every sender has closed or its owning worker has returned. Multiple workers
serialize FIFO insertion under a lock; ordering between producers is unspecified,
but each producer retains its own send order. `spawn_receiver_int64` moves the
receiver to `fn(ReceiverInt64)->int64`; worker exit closes it and wakes blocked
senders. Receiver duplication is not supported.

`try_send_int64(&sender, value)` returns false when full, true on delivery and
traps on disconnect. `try_recv_int64(&receiver)` returns none when empty, a present
int64 on delivery and traps on disconnect. Neither operation blocks. Tests exercise
two producers, counted close, receiver transfer, empty/full and real values.

Reusable closures cannot capture any concurrency handle, including handles nested
in aggregates or references. A consuming-closure type is not implemented, and
allowing a reusable closure to consume a captured join/endpoint would defeat the
move check. Pass handles to ordinary functions instead.

A `move` closure can. It owns a copy of each capture - `move` copies at the moment
the closure is made - so the handle it holds is the same lock, the same queue or
the same cell, and calling it twice is two uses of one handle, which is what a
handle is for. Measured: a move closure that captures a mutex, called twice, then
the outer scope locking the same mutex, prints 1, 2, 3 on the interpreter, `js`
and `llvm`. The one handle a move closure may not capture is a join handle: a copy
of a join handle is a second join of the same worker, so join it where it was
spawned. Both refusals are `E0800`, and the sentence names the capture.

The first move checker conservatively refuses consuming an outer concurrency
handle inside a repeating loop. Create/receive the owned handle inside that loop,
or consume it outside. Borrowed send/recv/atomic operations are unaffected. This
avoids accepting repeated join/close/await from a single outer owner without
claiming general loop ownership proofs.

Handle containers cannot use copying array/Vec indexing, Vec.get or iteration.
Use consuming Vec.pop/remove or move a tuple/struct field instead. Matching an
optional/enum containing a handle consumes the scrutinee; optional unwrap/coalesce
also consume handle-containing inputs. These restrictions prevent aliases to the
same supposedly unique join/endpoint through older value-container operations.

Identity casts of owned handles transfer ownership. Generic standard-library value
helpers other than consuming Result construction reject handle-containing inputs;
they predate handle ownership and must not copy through a shared Result/reference.
Use a consuming match to extract a Result payload.

## Implemented extension: string and bytes channels and spawn payloads

Four more opaque, move-only handles: `SenderString`, `ReceiverString`, `SenderBytes`,
`ReceiverBytes`. The API mirrors the int64 one, one name per payload:
`channel_string(capacity)`, `send_string`, `recv_string`, `try_send_string`
(false when full), `try_recv_string` (`?string`), `clone_sender_string`,
`close_sender_string`, `close_receiver_string`, `spawn_sender_string`,
`spawn_receiver_string`, and the same with `_bytes`. A string or bytes value is owned by
the message: it is copied into the channel at send and copied out at receive, so no
reference crosses threads. `spawn_string(worker, input)` and `spawn_bytes(worker, input)`
start a top-level `fn(string) -> int64` or `fn(bytes) -> int64` with an owned copy of the
input and return the same `JoinInt64`. Worker results stay int64. The Send checks, the move
rules, the counted sender close, the disconnect traps and the capacity range 1 to 1048576
are those of the int64 channels. Endpoints of one payload type cannot be passed to the
operations of another.

`spawn_vec_int64(worker, input)` starts a top-level `fn(Vec<int64>) -> int64` with an owned COPY of
the Vec and returns the same `JoinInt64`. The worker's copy is its own: a push inside the worker does
not reach the caller's Vec, which is still usable after the call. That copy is the whole point of the
call - a worker that mutated the caller's buffer would be a data race the type system cannot see - and
it is where the three hosted and native paths differ in mechanism and agree in result: the two JS
backends hand the value across as structured clone, and `llvm` clones the block with
`ruu_rt_vec_clone` at the spawn site because native threads share an address space.

`spawn_owned(worker, x)` does the same for a value of your own type: `worker` is a top-level
`fn(T) -> int64` where T is the type of `x`, and the worker gets an owned COPY - a struct's Vec
field is the worker's own, so a push inside the worker does not change the parent's value. A
payload that cannot be copied is refused at the call, naming the field: a function value cannot be
revived on the other side, a handle is a runtime object rather than data, and a `secret` would be
copied out of the type that guards it. wasm has no threads, so it refuses the operation by name.

This name is a SHORTHAND, not a fourth mechanism: it is `spawn(move || ...)` with a `Vec<int64>`
payload, in the same way `spawn_int64` is that form with an int64 payload and `spawn_string` and
`spawn_bytes` are it with those. When the general form lands, these four are documented as its
degenerate cases and the question of removing them is taken then - the same question, on the same
terms, that already covers the other three.

Capacity bounds the message count. The bytes buffer is a fixed ring of
`clamp(capacity * 1024, 64 KiB, 16 MiB)` bytes, each message costing its length plus
4 bytes. A send blocks while the count or the free bytes would be exceeded. A message
larger than the ring minus 4 bytes could never fit, so it traps (`exceeds the channel
limit`) instead of blocking forever. A string travels as UTF-8; the empty string is kept, and
a string holds no NUL character on any backend (SPEC S2.7), so a channel cannot carry one.
There is no timeout and no select. The interpreter, Node js
and native LLVM (Linux and macOS) run these operations with the same output and the same
traps, including the `exceeds the channel limit` trap and the byte-budget blocking. WASM, Android, Windows and the browser target
have no threads and refuse these operations by name, as they do the int64 ones. Tests:
`tests/concurrency_payloads.test.js`, `tests/concurrency_payloads_native.test.js`.

## Implemented extension: bool atomics and non-blocking mutex update

`AtomicBool` is an opaque, move-only handle like `AtomicInt64`. `atomic_bool(value)`
creates it, `clone_atomic_bool(&handle)` shares the same cell, `atomic_load_bool`,
`atomic_store_bool`, `atomic_swap_bool(&h, value)` (returns the previous value) and
`atomic_compare_swap_bool(&h, expected, new)` (stores `new` only if the cell equals
`expected`, and returns the previous value either way, so the swap happened exactly when
the result equals `expected`) are sequentially consistent.
`spawn_atomic_bool(fn(AtomicBool) -> int64, handle)` moves a handle into a worker. Generic
`core::clone` is refused, as for the other handles.

`mutex_try_update(&mutex, fn(int64) -> int64)` takes the lock once. If another thread
holds it, it returns `none` at once and does not call the function; otherwise it runs the
top-level callback like `mutex_update` and returns the stored result. A poisoned mutex
traps, and a callback that fails poisons it, the same as `mutex_update`. There is no timed
lock and no way to look at the lock state without trying it. Locks are still not
reentrant: calling `mutex_try_update` on the mutex whose callback is running returns
`none`, it does not deadlock. The interpreter, Node js and native LLVM (Linux and macOS) run
these operations with the same results and traps; WASM, Android, Windows and the browser target
have no threads and refuse them by name. Tests: `tests/concurrency_bool_trylock.test.js`,
`tests/concurrency_bool_native.test.js`.
