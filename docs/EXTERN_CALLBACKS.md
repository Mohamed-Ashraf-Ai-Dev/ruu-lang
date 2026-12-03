# Scalar callbacks

An extern JS callback may have zero to three parameters, each int32, float64,
bool or string, and must return unit. Existing bytes parameters/results on the
extern function itself are unchanged. Bytes, int64, references, nested callbacks
and aggregates are not callback parameter types.

Node/browser JS validates callback arity and every incoming value before calling
Ruu. int32 Numbers become language integers. float64 must be finite; strings must
be NUL-free and have no unmatched UTF-16 surrogates. No implicit scalar coercion
occurs. WASM uses a signature-specific exported trampoline with the same checks.
Invalid JS callback input is a located host trap. The existing WASM host convention
reports callback errors through host.err and returns to the host; it does not
turn them into a successful Ruu callback call or force a process exit.

The interpreter and native LLVM do not supply a JavaScript host and refuse extern
execution. Tests execute all 84 nonempty allowed scalar signatures on NodeJS and
WASM, plus zero parameters and invalid input. Canvas regression tests include
browser JS/WASM operation; these tests do not make native callbacks supported.

## Declarations and limits

```ruu
extern "js" fn on_done(callback:fn());
extern "js" fn on_text(callback:fn(string));
extern "js" fn on_point(callback:fn(float64,float64));
extern "js" fn on_message(callback:fn(bool,string,int32));
```

Each declaration needs a matching JS host implementation. These names are examples,
not built-in events. The host calls the callback with exactly its declared values.
For an executable example using the built-in UI host, see
`examples/web/reactive_store.ruu`: button clicks use `fn()` and input uses
`fn(string)`. Both callbacks update module variables and notify a global
`Vec<fn()>` subscriber list.

The following signatures are rejected at checking, before execution:

- `fn(int32,int32,int32,int32)`: more than three parameters.
- `fn(int64)`, `fn(bytes)` or `fn(Vec<int32>)`: outside the supported scalar ABI.
- `fn(&int32)` or `fn(fn())`: references and nested callbacks are not supported.
- `fn()->int32`: callbacks must return unit.

These limits keep JS and WASM on the same explicit ABI, with no accidental
coercion, borrowed-memory lifetime or aggregate-layout promise. Runtime checks
reject values of the wrong JS type, out-of-range/nonintegral int32 numbers,
nonfinite float64 numbers and invalid strings. Declarations do not convert a
host event's parameters for you. There is no native/interpreter host fallback.
