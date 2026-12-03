# Module variables

`var NAME: T = expr;` declares a mutable module variable. It is private unless
marked `pub`. Imports share that module's variable within an execution context.
Local bindings shadow module variables normally.

Variables initialize once before entry, in dependency-module order and then source
order. Initializers may call functions. Reading a variable whose initializer has
not completed traps at the read. Initialization failure stops entry.

Each worker starts fresh variables by running the initializers. The parent's
modified variables are not copied into it. Async tasks in the same worker share
that worker's variables. Native storage is thread-local; native concurrency is
still outside this patch's execution coverage.

Closures resolve module variables by name, not by capturing their values. They may
read, assign, mutate and borrow them. A global Vec of callbacks can be pushed to,
read and invoked from closures. Moving a non-Copy global out is rejected. Module
variables cannot store references; a reference to a global cannot be retained in
a binding or returned. A direct call may borrow a global for its duration.

## Borrowing helper boundary

Passing a Copy scalar by value is an ordinary call, with no global-borrow rule.
Borrowing a global directly for a native Vec method is allowed. A user helper
that receives a global borrow must be a non-escaping leaf: no closures or indirect
calls, no calls to other user helpers, and no reference-containing result. Read-only
Vec.len/is_empty inside that helper are allowed. This is deliberately conservative:
the compiler does not yet prove interprocedural reference escape. A helper that
returns a closure or stores one could otherwise retain the borrow after the call.

Prefer resolving globals by name in helpers/closures. That pattern is not a borrow
escape and is how the web example keeps a subscriber list. A global Vec<fn()> is
not moved when you push a callback, ask its length or call one of its Copy function
values. See `examples/web/reactive_store.ruu` and `examples/web/README.md`.

Rejected examples:

```ruu-fail
var values:Vec<int64> =Vec::new();
fn take()->Vec<int64>{return values;} // E0704: moves non-Copy storage out
var number:int64=0;
fn bad(){let reference=&number;} // E0703: retained global reference
```

Initialize globals without starting threads in their initializers. Each worker
runs initializers afresh, so an initializer that starts a worker can recursively
start more workers. Initialization is per context, not a cross-worker singleton.
