# Error reference

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

Every diagnostic this compiler can report, with the message it reports it with. The second half of
this page is generated from the compiler's own source by `tools/gen-errors.mjs`, and
`tests/errors_doc.test.js` fails when it stops matching, so the list cannot drift away from the
code it describes. The first half is the part a generated table cannot say: how to read a
diagnostic, and what each family of codes is for.

## How to read a diagnostic

A compile-time diagnostic is four parts: where, how bad, which rule, and what to do about it.

```ruu-fail
fn main() {
  let x: int32 = "a";
}
```

```text
2:18: error[E0200]: expected int32, found string; parse the text with `string::parse_int(...)`
   |
 2 |   let x: int32 = "a";
   |                  ^
```

- `2:18` is the line and the column of the token the diagnostic is about. `ruu check` prints the
  path before it (`app.ruu:2:18:`); a diagnostic from an imported module names that module's file.
- `error[E0200]` is the severity and the code. Only `error` stops a build. `warning` is printed and
  the program still runs: `E0228` (a binding that is never used) and `E0229` (an expression
  statement with no effect) are the two the checker reports.
- The message names the rule, not just the symptom, and usually names the fix.
- The `|` lines are the source line and a caret under the column. There is one caret, not a span,
  and it points at the token that failed.

A run-time failure is a trap. It prints `file:line:col: runtime error [kind] message` and exits
with status 1; the file is printed relative to the working directory, and there is no source
snippet, because the program is already running.

```ruu-fail
fn main() {
  print(to_string(10 / 0));
}
```

```text
2:22: runtime error [divzero] division by zero
```

Every trap kind the interpreter and the compiled runtime can raise is listed under
[Runtime trap kinds](#runtime-trap-kinds) below.

## Exit status

| Status | Meaning |
|---|---|
| 0 | the command did what was asked |
| 1 | the program was refused, failed a test, or trapped: a diagnostic is on stderr |
| 2 | the command line itself was wrong: an unknown flag, a missing value, a bad capability name, an unreadable `ruu.json`, `--link` with a non-llvm backend |
| 141 | `EPIPE` on stdout, the way a command-line program reports a closed pipe |

`ruu run`, `ruu test` and `ruu build` exit with the program's own status only when it runs to
completion; a trap is status 1 and a diagnostic, never the program's own number.

## The families

The `E0xxx` numbers are the front end. They are grouped in bands so a code tells you which pass
reported it, and `compiler/semantic/codes.js` is the one place they are declared: the checker, the
parser, the ownership pass and the module loader all take their numbers from it, and
`tests/frontend_codes.test.js` fails if the compiler emits a code that is not declared there or
declares one that is never emitted.

| Band | Pass | What it is about |
|---|---|---|
| E01xx | checker | names, declarations, type and trait names, aliases |
| E02xx | checker | types, expressions, calls, patterns, generics, traits, contracts |
| E03xx | checker | mutability, borrows through `&`, `secret` values, `unsafe` |
| E04xx | lexer, parser, module loader | tokens, syntax, imports, visibility |
| E05xx | checker | optionals: `?`, `?.`, `core::unwrap` |
| E06xx | checker | trait objects |
| E07xx | ownership pass | moves, borrow conflicts, returned references, definite assignment |
| E08xx | checker, interpreter | concurrency handles, library collections |
| E09xx | checker | constructs the checker refuses instead of guessing (E0900), C ABI types (E0901) |

Three codes are worth knowing by name because they are not defects in your program:

- `E0900` is the checker saying "I have no rule for this". It is how an unsupported construct is
  refused instead of silently accepted. If a program hits it, the construct is not implemented.
- `E0400` is the parse stage: any lexical or syntax error in any file, with the parser's own
  message under it.
- `E0233` is the generic instantiation cap. A generic that instantiates itself terminates with
  this instead of hanging the compiler.

### Outside the front end

The compiler also reports codes that are not `E0xxx`, because they are not about your program's
types:

| Code | From | Meaning |
|---|---|---|
| `E-C001` | `ruu check`/`run`/`test`/`build` | a package used a native it was not granted (docs/CAPABILITIES.md) |
| `E-BACKEND` | a backend | the backend refuses a construct it cannot compile. A refusal, not a crash: it carries the file, line and column like any other diagnostic (docs/BACKENDS.md) |
| `E-MAIN` | the CLI | the program has no `main` function, which `run`, `test` and `build` need |
| `E-D000` … `E-D111` | `ruu audit` | dependency and package findings: lock drift, integrity mismatch, missing `deps/`, advisories (docs/AUDIT.md) |
| `E-A000` … `E-A120` | `ruu audit` | source findings: `unsafe`, secret values reaching a sink, narrowing casts, unclosed handles, taint (docs/AUDIT.md) |

`ruu audit` findings carry a severity of their own (`error`, `warning` or `info`) and do not stop
a build; they are a report, not a gate.

## Where the messages come from

A message is generated at the emit site in the compiler, so the exact wording of a diagnostic is
the string in the source. The generated section below prints every message literal that sits
beside a code, with `${...}` interpolations collapsed to `...`, and the file each one comes from.
A code with several messages reports different things in different situations; the wording is the
contract, and `tests/` pins the important ones by matching the text.

<!-- BEGIN GENERATED: node tools/gen-errors.mjs -->

### E01xx: names and declarations

#### `E0100` unknown name, variant, associated function, or standard library path

Emitted from: `compiler/interpreter/interpreter.js`, `compiler/semantic/checker.js`

Messages:

- `enum '...' has no variant or function '...'...`
- `type '...' has no associated function '...'...`
- `type '...' has no variant '...'...`
- `type '...' has no variant or associated function '...'...`
- `unknown name '...'`
- `unknown name '...'; did you mean ...?`
- `unknown name '...'...`
- `unknown standard library function '...'`
- `Vec has no associated function '...'`

#### `E0101` unknown type, trait, or struct name

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'...' cannot be built with a struct literal; use ...::new() or ...::from([...])`
- `'...' is an enum; construct it with ...::Variant`
- `unknown struct '...'...`
- `unknown trait '...'...`
- `unknown type '...'...`

#### `E0102` declaration already exists in this scope, module, or impl

Emitted from: `compiler/modules/loader.js`, `compiler/semantic/checker.js`

Messages:

- `'...' is already declared in this module`
- `'...' is already declared in this scope`
- `constant '...' is already defined`
- `duplicate field '...'`
- `duplicate variant '...'`
- `each alternative of an or-pattern must bind the same names`
- `field '...' given twice`
- `function '...' is already defined`
- `method '...' is already defined for '...'`
- `method '...' is declared twice in trait '...'`
- `or-pattern alternatives bind '...' at different types`
- `pattern name '...' is already in use; a match pattern cannot reuse the name of a variable, constant or global that is in scope (pick another name)`
- `type '...' is already defined`
- `value '...' is already defined`

#### `E0103` a type alias refers to itself

Emitted from: `compiler/semantic/checker.js`

Message: `type alias '...' refers to itself`

### E02xx: types, expressions, calls, patterns, traits

#### `E0200` type mismatch

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'len' needs an array, string or bytes, found ...`
- `borrowed Vec values cannot be converted to a string; format their elements instead`
- `branches have different types: ... and ...`
- `div_round needs decimal or money operands, found ... and ...`
- `expected ..., found ...`
- `expected a ... value after 'return'`
- `integer literal used as ...; write ....0`
- `testing::eq cannot compare functions: the argument is ...; compare the values the function returns`
- `testing::require takes a Result as its first argument, not ...; use testing::check(condition, "message") to fail on a plain bool, or pass the Result a call returned`

#### `E0201` operand or literal type is wrong for the operator

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'!' needs bool, found ...`
- `'??' needs an optional on the left, found ...`
- `'~' needs an integer, found ...`
- `cannot dereference ...`
- `cannot negate ...`
- `cannot negate a literal of unsigned type ...`
- `functions cannot be compared`
- `operator '...' cannot be applied to ... and ...`
- `ranges need integer bounds, found ...`

#### `E0202` cannot infer a type; annotate it

Emitted from: `compiler/semantic/checker.js`

Messages:

- `cannot infer a type for '...' from ...`
- `cannot infer a type for '...'; add an annotation`
- `cannot infer the element type of an empty array`
- `cannot infer the type of 'none' here`

#### `E0203` 'let' without an initial value

Emitted from: `compiler/semantic/checker.js`

Message: `'let ...' needs an initial value`

#### `E0204` function can reach its end without returning a value

Emitted from: `compiler/semantic/checker.js`

Message: `function '...' can reach its end without returning ...`

#### `E0205` 'if' without 'else' has no value

Emitted from: `compiler/semantic/checker.js`

Message: `'if' without 'else' has no value; add an 'else' branch, or make the branch a statement`

#### `E0206` 'break' or 'continue' outside a loop

Emitted from: `compiler/semantic/checker.js`

Message: `'...' outside of a loop`

#### `E0207` explicit conversion is not allowed between these types

Emitted from: `compiler/semantic/checker.js`

Message: `cannot convert ... to ...`

#### `E0208` no such field, element, or member on this type

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... has no field '...'`
- `a 'dyn ...' value has no fields; call a trait method instead`
- `struct '...' has no field '...'...`
- `tuple has no element ...`

#### `E0209` index has the wrong type

Emitted from: `compiler/semantic/checker.js`

Messages:

- `cannot index ...`
- `index must be an integer, found ...`
- `index must be unsigned, found ...; convert explicitly with \`as\``

#### `E0210` integer literal does not fit the type

Emitted from: `compiler/semantic/checker.js`

Messages:

- `literal ... does not fit in ...`
- `literal ... does not fit in ... (.....)`

#### `E0211` division on decimals or money needs an explicit rounding rule

Emitted from: `compiler/semantic/checker.js`

Message: `'...' on ... needs an explicit rounding rule; use div_round(a, b, scale, mode)`

#### `E0212` pattern does not match the value being matched

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... ... pattern cannot match ...`
- `'...' is a constant, and a constant cannot be used as a match pattern; match a literal, or bind a name and compare it ('n if n == ...')`
- `enum '...' has no variant '...'...`
- `pattern '...' does not belong to ...`
- `some pattern needs exactly one payload pattern`
- `variant '...' has ... field(s), pattern has ...`

#### `E0213` non-exhaustive match

Emitted from: `compiler/semantic/checker.js`

Messages:

- `non-exhaustive match on ...: add a '_' arm`
- `non-exhaustive match on bool`

#### `E0214` value cannot be iterated

Emitted from: `compiler/semantic/checker.js`

Message: `cannot iterate over ...`

#### `E0215` struct literal is missing fields

Emitted from: `compiler/semantic/checker.js`

Message: `missing field(s) in '...': ...`

#### `E0216` wrong number of arguments

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'div_round' takes (a, b, scale, mode)`
- `'len' takes one argument`
- `'to_string' takes one argument`
- `core::ok takes one argument`
- `expected ... argument(s), found ...`
- `expected 1 argument(s), found ...`

#### `E0217` value is not callable

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... is not callable`
- `variant '...' carries data; call it like a function`

#### `E0218` constant index is out of bounds

Emitted from: `compiler/semantic/checker.js`

Message: `index ... is out of bounds for an array of length ...`

#### `E0219` pattern takes a different number of values apart than the initialiser provides

Emitted from: `compiler/semantic/checker.js`

Messages:

- `a let pattern may only name values, as in (a, b) or (a, _)`
- `this pattern takes ... value(s) apart, but the initialiser is ...`

#### `E0220` trait implementation is missing a method the trait declares

Emitted from: `compiler/semantic/checker.js`

Message: `impl of '...' is missing method '...'`

#### `E0221` trait method signature does not match the trait

Emitted from: `compiler/semantic/checker.js`

Message: `method '...' does not match the signature declared in trait '...'`

#### `E0222` method is not declared by the trait being implemented

Emitted from: `compiler/semantic/checker.js`

Message: `'...' is not a method of trait '...'`

#### `E0223` impl target must be a struct, enum, or primitive type

Emitted from: `compiler/semantic/checker.js`

Message: `impl blocks are only supported for structs, enums and primitive types`

#### `E0224` 'Self' used outside an impl block

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'self' can only be used inside an impl block`
- `'Self' can only be used inside an impl block`

#### `E0225` type or trait has no such method

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... has no methods`
- `'...' is a field of '...' that holds a function, not a method; call it as (value....)(...)`
- `'...' is not available on '...' (an impl bound is not satisfied)`
- `trait '...' has no method '...'...`
- `type '...' has no method '...'...`

#### `E0226` associated function called as a method

Emitted from: `compiler/semantic/checker.js`

Message: `'...' is an associated function; call it as ...::...(...)`

#### `E0227` assignment where a value is expected, such as a condition

Emitted from: `compiler/semantic/checker.js`

Message: `an assignment has no value; to compare, write '==' instead of '='`

#### `E0228` binding is declared and never used

Emitted from: `compiler/semantic/checker.js`

Message: `'...' is declared here and never used; remove it, or name it '_...' if that is intended`

#### `E0229` expression statement has no effect

Emitted from: `compiler/semantic/checker.js`

Message: (no literal message at the emit site)

#### `E0230` type does not implement a trait bound

Emitted from: `compiler/semantic/checker.js`

Message: `type ... does not implement trait '...' (required by '...')`

#### `E0231` cannot infer type arguments; annotate the type

Emitted from: `compiler/semantic/checker.js`

Messages:

- `cannot infer the type arguments of '...' for '...'; annotate the type`
- `cannot verify Result::Err payload; expected StdError`
- `cannot work out the element type for argument ...; annotate the type of the value you pass`
- `core::err needs the generic Result type from the prelude`

#### `E0232` wrong number of type arguments

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'...' expects ... type argument(s), found ...`
- `type '...' takes no type arguments`

#### `E0233` too many generic instantiations (a generic type may be instantiating itself)

Emitted from: `compiler/semantic/checker.js`

Messages:

- `too many generic instantiations (is a generic function instantiating itself with ever-growing types?)`
- `too many generic instantiations (is a generic type or function instantiating itself with ever-growing types?)`

#### `E0234` impl with type parameters must target a generic struct or enum

Emitted from: `compiler/semantic/checker.js`

Message: `an impl with type parameters must target a generic struct or enum`

#### `E0235` a Result value is thrown away, so its failure would be silent

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'...' holds ... and is never read, so a failure here would be silent; handle it with '?' or 'match', or discard it on purpose with 'let _ ='`
- `this call returns ... and the value is thrown away, so a failure here would be silent; handle it with '?' or 'match', or discard it on purpose with 'let _ ='`

### E03xx: mutability, secret values, unsafe

#### `E0300` cannot mutate or borrow through a shared reference

Emitted from: `compiler/semantic/checker.js`

Messages:

- `cannot ... through a shared reference`
- `cannot ...: '...' is a constant`
- `cannot ...: '...' is not mutable (declare it with 'var')`
- `cannot call '...', which mutates its receiver, through a shared reference`

#### `E0301` values containing 'secret' cannot be compared with '=='

Emitted from: `compiler/semantic/checker.js`

Message: `values containing a 'secret' cannot be compared with '=='; use crypto::secret_eq`

#### `E0303` values containing 'secret' cannot be converted to a string

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'secret' values cannot be converted with 'as'`
- `values containing a 'secret' cannot be converted to a string`

#### `E0304` not an assignable place

Emitted from: `compiler/semantic/checker.js`

Message: `cannot ...: not an assignable place`

#### `E0305` old() used outside an 'ensure' clause

Emitted from: `compiler/semantic/checker.js`

Message: `old() can only be used inside an 'ensure' clause`

#### `E0310` foreign C function called outside an 'unsafe' block

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'...' calls into foreign code and may only be used inside an 'unsafe' block`
- `'...' is a foreign C function and may only be used inside an 'unsafe' block`
- `crypto::reveal exposes secret bytes and may only be called inside an 'unsafe' block`

#### `E0311` only 'secret' values can be shielded

Emitted from: `compiler/semantic/checker.js`

Message: `only 'secret' values can be shielded, found ...`

#### `E0312` a shielded value cannot be copied

Emitted from: `compiler/semantic/checker.js`

Messages:

- `a shielded value cannot be copied out through a reference`
- `a shielded value cannot be copied; borrow it with & or pass it straight to a crypto function`

#### `E0313` a shielded value cannot be passed by value

Emitted from: `compiler/semantic/checker.js`

Message: `a shielded value cannot be passed by value to this call; pass a reference (&name) or use a crypto function`

### E04xx: parsing, modules, imports, visibility

#### `E0400` the source cannot be tokenized or parsed: lexical or syntax error, in any file

Emitted from: `compiler/lexer/lexer.js`, `compiler/modules/loader.js`, `compiler/parser/parser.js`

Message: (no literal message at the emit site)

#### `E0401` cannot find or read a module file

Emitted from: `compiler/modules/loader.js`

Messages:

- `cannot find module '...'...: looked for .... A module is found in the entry file's directory or in a directory the project declares: list it under "modules" in ruu.json next to the entry file, or pass --module-root=<dir> on the command line. If it is a package that is not installed yet, add it with 'ruu add <name>' first. A file named <name>.<backend>.ruu is the implementation for that backend or surface...; the recognised suffixes are ....`
- `cannot read module file ...: ...`

#### `E0402` two files resolve to the same module import

Emitted from: `compiler/modules/loader.js`

Message: `module '...' is defined more than once...: .... A module name must name one file of each kind across the entry directory and the declared module roots: keep one copy, or reach the other by package name. A file named <name>.<backend>.ruu is the implementation for that backend, so two of the same suffix are still a duplicate.`

#### `E0403` import alias already used in this module

Emitted from: `compiler/modules/loader.js`

Messages:

- `'...' is already imported in this module`
- `module '...' has more than one implementation and this build names no backend for it: .... Pass --backend=<id> (or --target=html for the canvas surface) so the build reads the one it is for; the recognised suffixes are ....`

#### `E0404` item is private to its module

Emitted from: `compiler/interpreter/interpreter.js`, `compiler/modules/loader.js`, `compiler/semantic/checker.js`

Messages:

- `... of '...' is not marked 'pub' and is private to its module`
- `'...' is not exported by module '...'`
- `pub item '...' names '...', which is not marked 'pub'`
- `type '...' is not exported by module '...'`

#### `E0405` import is not allowed or not resolvable

Emitted from: `compiler/modules/loader.js`

Message: (no literal message at the emit site)

#### `E0410` cannot infer a closure parameter type; annotate it

Emitted from: `compiler/semantic/checker.js`

Message: `cannot infer the type of closure parameter '...'; annotate it`

### E05xx: optionals

#### `E0500` '?' or core::unwrap needs an optional value

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'?' needs an optional value, found ...`
- `core::unwrap needs an optional value, found ...`

#### `E0501` '?' needs the enclosing function to return an optional

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'?' needs the enclosing function to return an optional, but it returns ...; to read the optional here, use '?? <fallback>' or a 'match'`
- `'?' on a Result needs the enclosing function to return a Result, but it returns ...`

### E06xx: trait objects

#### `E0601` trait object method takes self by value; declare it with &self

Emitted from: `compiler/semantic/checker.js`

Message: `'...' takes self by value, so it cannot be called on a trait object; declare it with &self`

#### `E0602` a primitive cannot be a trait object by value; take a reference instead

Emitted from: `compiler/semantic/checker.js`

Message: `a ... cannot be a '...' trait object by value: a primitive carries no type tag at run time, so dispatch has nothing to read. Take a reference instead (declare the parameter or binding as '&...'), or wrap the value in a struct`

### E07xx: ownership, borrows, definite assignment

#### `E0700` value used after it was moved

Emitted from: `compiler/semantic/ownership.js`

Messages:

- `'...' was moved and cannot be borrowed`
- `'...' was moved and cannot be used here`
- `cannot assign to '...': the value it belongs to was moved`

#### `E0701` value moved twice

Emitted from: `compiler/semantic/ownership.js`

Messages:

- `'...' was already moved`
- `'...' was already partially moved`
- `cannot consume an outer concurrency handle in a repeating loop; create or receive it inside the loop`

#### `E0702` value read, written, or borrowed while it is borrowed

Emitted from: `compiler/semantic/checker.js`, `compiler/semantic/ownership.js`

Messages:

- `cannot borrow '...' ... while it is already borrowed ...`
- `cannot pass module var '...' mutably to '...', which writes '...' at ...:...; the parameter and the module var are the same object`
- `cannot read '...' while it is borrowed mutably`

#### `E0703` reference would outlive what it points to (local, temporary, or module var)

Emitted from: `compiler/semantic/checker.js`, `compiler/semantic/ownership.js`

Messages:

- `a global borrow requires a non-escaping leaf function with no closures or indirect calls`
- `explicit references to module vars cannot escape; pass the global place directly to a borrowing function`
- `module vars cannot store references`

#### `E0704` moving out of a borrowed place

Emitted from: `compiler/semantic/ownership.js`

Messages:

- `cannot move '...' while it is borrowed`
- `cannot move a non-Copy module var out; borrow it instead`
- `cannot move out of '...'; copy it or borrow instead`

#### `E0705` assigning to a borrowed place

Emitted from: `compiler/semantic/ownership.js`

Message: `cannot assign to '...' while it is borrowed`

#### `E0706` value may be read before it is assigned

Emitted from: `compiler/semantic/definite-assignment.js`

Message: `'...' may be read before it is assigned`

#### `E0707` a reference outlives the value it borrows

Emitted from: `compiler/semantic/ownership.js`

Message: `cannot store a reference in '...': it is reached through a reference, so the borrow would outlive this call; store the value itself, or take ownership of it`

### E08xx: concurrency and library collections

#### `E0800` concurrency handle misuse, or an unsupported construct in an async function

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... is not supported in async functions yet`
- `async destructuring is not supported in this gate`
- `async functions must be called directly in this gate`
- `async gate requires int64 parameters/results, unit main and no contracts`
- `async main is an entry point and cannot be called`
- `async task operations require an async function`
- `async test functions are not supported by the synchronous test runner`
- `await must be a let initializer, return value or statement in this gate`
- `await requires an async function`
- `await requires an owned FutureInt64`
- `await-containing blocks must be statements in this gate`
- `await-containing if must be a statement in this gate`
- `blocking concurrency operations cannot run inside async functions in this gate`
- `closures cannot capture concurrency handles until consuming closures are implemented`
- `concurrency handles are opaque and cannot be constructed`
- `concurrency handles cannot be cloned`
- `concurrency operations are not allowed in contracts`
- `contracts cannot observe or consume concurrency handles`
- `generic async functions are not supported`
- `generic standard-library value helpers cannot read concurrency handles; use explicit consuming operations`
- `indexing cannot copy concurrency handles; use Vec.pop or remove`
- `iteration cannot copy concurrency handles; consume endpoints explicitly`
- `join_int64 takes one owned JoinInt64 handle`
- `mutex_try_update requires a top-level fn(int64) -> int64`
- `mutex_update requires a top-level fn(int64) -> int64`
- `opaque concurrency types cannot have user impl blocks`
- `references in async functions are not supported in this gate`
- `spawn_int64 takes a top-level worker and an int64 input`
- `this expression cannot contain await in the first async gate`
- `this name is reserved for opaque concurrency handles`
- `unknown concurrency operation '...'`
- `Vec.get cannot copy a concurrency handle; use pop or remove`
- `worker handles cannot be converted to strings`
- `worker must be a top-level fn(...) -> int64; references and capturing closures are not Send in this gate`

#### `E0801` library collections cannot be built with a struct literal

Emitted from: `compiler/semantic/checker.js`

Message: `... is a library collection and cannot be built with a struct literal; use collections::...()`

### E09xx: unsupported constructs, C ABI

#### `E0900` construct not supported by the checker yet

Emitted from: `compiler/semantic/checker.js`

Message: `... is not supported by the checker yet`

#### `E0901` extern "C" parameter or return type is not allowed by the C ABI

Emitted from: `compiler/semantic/checker.js`

Messages:

- `extern "C" parameter '...' must be a fixed-width integer, float32, float64, bool, string (passed as a pointer and a byte length), a callback fn with scalar-or-string parameters and a scalar or unit result, or a struct with only scalar fields (passed by value)`
- `extern "C" return type must be unit, bool, a fixed-width integer, float32, float64, string (an owned, NUL-terminated pointer the C side allocated with the C library\'s own allocator) or a struct with only scalar fields (returned by value)`
- `extern functions cannot be generic`
- `extern functions must have a semicolon, no body, async marker or contracts`
- `extern JS functions must be called directly, not used as values`
- `extern JS signatures support bool, string, bytes, int32, uint32, int64, float64, unit returns, and unit-returning callback parameters with 0 to 3 int32/float64/bool/string arguments only`
- `main cannot be an extern function`
- `supported extern ABI is "js"`

### Codes outside the E0xxx registry

#### `E-A000`

Emitted from: `compiler/audit/audit.js`

#### `E-A100`

Emitted from: `compiler/audit/audit.js`

Messages:

- `unsafe block: the checks this block bypasses are the author's responsibility`

#### `E-A101`

Emitted from: `compiler/audit/audit.js`

Messages:

- `crypto::reveal turns a secret into plain bytes and is only allowed inside unsafe`

#### `E-A102`

Emitted from: `compiler/audit/audit.js`

Messages:

- `... of a secret would write it out in the clear`

#### `E-A103`

Emitted from: `compiler/audit/audit.js`

Messages:

- `casting ... to ... narrows: a value that does not fit traps at run time`

#### `E-A104`

Emitted from: `compiler/audit/audit.js`

Messages:

- `old() only means something inside an ensures clause`

#### `E-A105`

Emitted from: `compiler/audit/audit.js`

Messages:

- `... on a constant condition is either always true or never reached`

#### `E-A110`

Emitted from: `compiler/audit/audit.js`

#### `E-A120`

Emitted from: `compiler/audit/audit.js`

Messages:

- `... from ... is never closed with ... in this function; the runtime frees it at process exit, but it leaks while the program runs`

#### `E-C001`

Emitted from: `compiler/lsp/server.js`

#### `E-D001`

Emitted from: `compiler/audit/deps.js`

Messages:

- `ruu.json lists ... dependenc... (...) but there is no ruu.lock, so nothing pins what they contain`

#### `E-D002`

Emitted from: `compiler/audit/deps.js`

Messages:

- `'...' is in ruu.json but not in ruu.lock`
- `'...' is in ruu.lock but not in ruu.json`
- `ruu.json requires ...@... but ruu.lock holds ...@...`

#### `E-D003`

Emitted from: `compiler/audit/deps.js`

Messages:

- `deps/... does not match ruu.lock (lock ..., disk ...)`

#### `E-D004`

Emitted from: `compiler/audit/deps.js`

Messages:

- `deps/... is missing (ruu.lock expects ...@...)`

#### `E-D005`

Emitted from: `compiler/audit/deps.js`

Messages:

- `deps/... is not listed in ruu.lock: code is vendored that no one pinned`

#### `E-D006`

Emitted from: `compiler/audit/deps.js`

Messages:

- `... depends on '...', which ruu.lock does not hold`
- `deps/...: ...`
- `deps/.../ruu.json is named '...'`
- `deps/.../ruu.json is version ... but ruu.lock says ...`

#### `E-D007`

Emitted from: `compiler/audit/deps.js`

Messages:

- `... is a symlink; vendored packages must be plain files`

#### `E-D008`

Emitted from: `compiler/audit/deps.js`

Messages:

- `... comes from a path outside the project (...); the lock pins its bytes, but the source can change under a later \`ruu add\``
- `... is locked to git ref '...', which is not a full commit hash; a tag can be moved`

#### `E-D009`

Emitted from: `compiler/audit/deps.js`

Messages:

- `ruu.lock has a dependency cycle: ...`

#### `E-D100`

Emitted from: `compiler/audit/deps.js`

Messages:

- `...@... matches advisory ... (affects ..., from ...)`

#### `E-D101`

Emitted from: `compiler/audit/deps.js`

Messages:

- `advisory ... in ...: ...`
- `advisory #... in ... needs "id", "package" and "versions"`
- `advisory file ... cannot be read: ...`
- `advisory file ... must hold an "advisories" array`

#### `E-D110`

Emitted from: `compiler/audit/deps.js`

Messages:

- `...@... can reach: ...`

#### `E-D111`

Emitted from: `compiler/audit/deps.js`

Messages:

- `...@... can ... (...)`

#### `E-REFUSED`

Emitted from: `bin/ruu.js`, `compiler/tools/clean.js`

### Runtime trap kinds

#### `[arith]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `scale ... is too large (max 38)`
- `unknown rounding mode "..."`

#### `[bounds]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `index ... out of bounds for length ...`

#### `[cast]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `cannot convert ... to ...`

#### `[concurrency]`

Raised from: `compiler/backend/llvm.js`


Messages:

- `channel capacity must be between 1 and 1048576`
- `channel endpoint is invalid or moved`
- `join handle is invalid or already joined`
- `mutex poisoned`

#### `[contract]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `... failed: ...`
- `invariant of '...' violated`
- `postcondition failed in '...'`
- `precondition failed in '...'`

#### `[crypto]`

Raised from: `compiler/backend/llvm.js`


Messages:

- `AES-256-GCM key must be 32 bytes`
- `AES-256-GCM nonce must be 12 bytes`
- `ChaCha20-Poly1305 key must be 32 bytes`
- `ChaCha20-Poly1305 nonce must be 12 bytes`
- `Ed25519 seed must be 32 bytes`
- `entropy source failed`
- `HKDF output length out of range`
- `invalid hex string`
- `randomBytes: length must be 0..65536`
- `seal requires a non-empty context`

#### `[divzero]`

Raised from: `compiler/backend/llvm.js`, `compiler/interpreter/interpreter.js`


Messages:

- `division by zero`
- `remainder by zero`

#### `[eval]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `constant '...' depends on itself`

#### `[extern]`

Raised from: `compiler/backend/llvm.js`, `compiler/interpreter/interpreter.js`


Messages:

- `a C callback passed a bad string pointer or length`
- `a C callback string contains a NUL byte`
- `a C function returned a null string pointer`
- `extern "C" functions need the native llvm backend; build with --backend=llvm --link=<library>`
- `extern JS functions require the JS backend; build with --backend=js`

#### `[init]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `module var '...' read before initialization`

#### `[internal]`

Raised from: `compiler/backend/llvm.js`, `compiler/interpreter/interpreter.js`


Messages:

- `... is not a place`
- `'...' is not assignable`
- `bad decimal operator`
- `bad integer operator`
- `no implementation of '...' for '...'`
- `no match arm matched`
- `no method '...' on '...'`

#### `[match]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `the interpreter has no case for a '...' pattern: add one, because a pattern nobody evaluates answers "does not match" for every value`

#### `[overflow]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `integer overflow: ... does not fit in ...`
- `shift by ... is out of range for ...`

#### `[stack]`

Raised from: `compiler/backend/llvm.js`, `compiler/interpreter/interpreter.js`


Messages:

- `call depth limit exceeded`

#### `[std]`

Raised from: `compiler/backend/llvm.js`, `compiler/interpreter/interpreter.js`


Messages:

- `...: ... (...)`
- `binary::repeat: the repeated buffer would be too large`
- `binary::to_utf8: a NUL character in a string is not supported on this backend`
- `binary::zero: length is too large on this backend (max 1073741824)`
- `out of memory`
- `time::is_leap_year: year is out of range (time::out_of_range)`

#### `[timeout]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `test execution limit exceeded`

#### `[type]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `cannot read field '...' from this value`
- `Result::Err payload must be StdError`

#### `[unwrap]`

Raised from: `compiler/interpreter/interpreter.js`


Messages:

- `core::unwrap on none`

#### `[wasm]`

Raised from: `compiler/backend/llvm.js`


Messages:

- `an array holds 0..16777216 values`
- `array handle is not a live array`
- `array index is out of range`
- `at most 1024 arrays`
- `call wasm::fb_init first`
- `state slot is outside 0..4095`
- `the framebuffer must be 1..16777216 pixels`

<!-- END GENERATED -->
