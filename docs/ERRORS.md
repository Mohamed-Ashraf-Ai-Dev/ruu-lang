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

- `'...' was renamed to '...': ...`
- `enum '...' has no variant or function '...'...`
- `type '...' has no associated function '...'...`
- `type '...' has no variant '...'...`
- `type '...' has no variant or associated function '...'...`
- `unknown name '...'`
- `unknown name '...'; did you mean ...?`
- `unknown name '...'...`
- `unknown standard library function '...'`
- `Vec has no associated function '...'`

**What to do:** Check the spelling and the scope: an item from another module needs `import` and the module prefix (`util::add`), and a standard function needs its module (`string::trim`, not `trim`).

#### `E0101` unknown type, trait, or struct name

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'...' cannot be built with a struct literal; use ...::new() or ...::from([...])`
- `'...' is an enum; construct it with ...::Variant`
- `unknown struct '...'...`
- `unknown trait '...'...`
- `unknown type '...'...`

**What to do:** Name a type that is declared in this file or imported: a struct, enum, trait or primitive type.

#### `E0102` declaration already exists in this scope, module, or impl

Emitted from: `compiler/modules/loader.js`, `compiler/semantic/checker.js`

Messages:

- `'...' is already declared in this module`
- `'...' is already declared in this scope`
- `'...' is already defined for '...'`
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

**What to do:** Two items share a name in one scope: rename one, or move it into a module.

#### `E0103` a type alias refers to itself

Emitted from: `compiler/semantic/checker.js`

Message: `type alias '...' refers to itself`

**What to do:** A type alias cannot be defined in terms of itself; write the type out, or use a struct.

#### `E0104` a struct contains itself by value

Emitted from: `compiler/semantic/checker.js`

Message: `struct '...' contains itself by value: .... A struct stored by value cannot contain itself, because its size would be infinite; hold the field behind '?' (an optional), 'Vec' or a '&' reference instead`

**What to do:** A struct stored by value cannot contain itself: its size would be infinite. Hold the field behind `?` (an optional), `Vec` or a `&` reference, which each store it behind a pointer.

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

**What to do:** There are no implicit conversions: make both sides the same type, or write the conversion with `as` where the value comes from a variable.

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

**What to do:** One operand has the wrong type for the operator: read the two types in the message and convert the side that is wrong (`as` for numbers, `&` to borrow).

#### `E0202` cannot infer a type; annotate it

Emitted from: `compiler/semantic/checker.js`

Messages:

- `cannot infer a type for '...' from ...`
- `cannot infer a type for '...'; add an annotation`
- `cannot infer the element type of an empty array`
- `cannot infer the type of 'none' here`

**What to do:** Annotate the binding or the parameter: `let x: int64 = ...`, or a function signature, so the type is decided by the code rather than guessed.

#### `E0203` 'let' without an initial value

Emitted from: `compiler/semantic/checker.js`

Message: `'let ...' needs an initial value`

**What to do:** `let` needs a value: write `let x = <expr>;`, or `var x: T;` if you meant an uninitialised mutable local.

#### `E0204` function can reach its end without returning a value

Emitted from: `compiler/semantic/checker.js`

Message: `function '...' can reach its end without returning ...`

**What to do:** Every path through the function has to return: add `return ...;` at the end, or make the last expression the value.

#### `E0205` 'if' without 'else' has no value

Emitted from: `compiler/semantic/checker.js`

Message: `'if' without 'else' has no value; add an 'else' branch, or make the branch a statement`

**What to do:** An `if` used as a value needs both arms: add `else { ... }`, or make the `if` a statement by dropping its value.

#### `E0206` 'break' or 'continue' outside a loop

Emitted from: `compiler/semantic/checker.js`

Message: `'...' outside of a loop`

**What to do:** `break` and `continue` belong inside `while`, `loop` or `for`; move the statement into the loop or remove it.

#### `E0207` explicit conversion is not allowed between these types

Emitted from: `compiler/semantic/checker.js`

Message: `cannot convert ... to ...`

**What to do:** That conversion is not one of the allowed ones: convert through a type that is (integer to `decimal` to `money`), or read the value as the type you need.

#### `E0208` no such field, element, or member on this type

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... has no field '...'`
- `a 'dyn ...' value has no fields; call a trait method instead`
- `struct '...' has no field '...'...`
- `tuple has no element ...`

**What to do:** The field, element or method does not exist on that type: check the name against the struct, enum or trait definition, including its `pub` visibility.

#### `E0209` index has the wrong type

Emitted from: `compiler/semantic/checker.js`

Messages:

- `cannot index ...`
- `index must be an integer, found ...`
- `index must be unsigned, found ...; convert explicitly with \`as\``

**What to do:** An index is an unsigned integer: declare the index `uint64` (`var i: uint64 = 0;`) or convert it with `as uint64`.

#### `E0210` integer literal does not fit the type

Emitted from: `compiler/semantic/checker.js`

Messages:

- `literal ... does not fit in ...`
- `literal ... does not fit in ... (.....)`

**What to do:** The literal does not fit the type the context expects: change the literal, widen the type (`let n: int64 = 300;`), or write the conversion with `as` from a variable.

#### `E0211` division on decimals or money needs an explicit rounding rule

Emitted from: `compiler/semantic/checker.js`

Message: `'...' on ... needs an explicit rounding rule; use div_round(a, b, scale, mode)`

**What to do:** Division on `decimal` or `money` has to name its rounding: write `div_round(a, b, scale, mode)` with one of `down`, `up`, `floor`, `ceil`, `half_up`, `half_down`, `half_even`.

#### `E0212` pattern does not match the value being matched

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... ... pattern cannot match ...`
- `'...' is a constant, and a constant cannot be used as a match pattern; match a literal, or bind a name and compare it ('n if n == ...')`
- `enum '...' has no variant '...'...`
- `pattern '...' does not belong to ...`
- `some pattern needs exactly one payload pattern`
- `variant '...' has ... field(s), pattern has ...`

**What to do:** The pattern describes a different shape than the value: match the fields, variants or arity the value actually has.

#### `E0213` non-exhaustive match

Emitted from: `compiler/semantic/checker.js`

Messages:

- `non-exhaustive match on ...: add a '_' arm`
- `non-exhaustive match on bool`

**What to do:** The `match` leaves a case out: add the missing arm, or a `_ => { ... }` arm if the remaining cases share one answer.

#### `E0214` value cannot be iterated

Emitted from: `compiler/semantic/checker.js`

Message: `cannot iterate over ...`

**What to do:** `for` needs a range, an array, a `Vec` or an iterator: iterate `0..n` over the length, or collect the values into a `Vec` first.

#### `E0215` struct literal is missing fields

Emitted from: `compiler/semantic/checker.js`

Message: `missing field(s) in '...': ...`

**What to do:** The struct literal is missing a field: name every field the struct declares, or build it through a function that fills the rest.

#### `E0216` wrong number of arguments

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'div_round' takes (a, b, scale, mode)`
- `'len' takes one argument`
- `'to_string' takes one argument`
- `argument '...' of this function has no default, so the call has to give it`
- `core::ok takes one argument`
- `expected ... argument(s), found ...`

**What to do:** The call passes the wrong number of arguments: count the parameters in the declaration, including `&self` when you call a method as a function.

#### `E0217` value is not callable

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... is not callable`
- `variant '...' carries data; call it like a function`

**What to do:** The value is not a function, closure or method: check the name, and call it with `()` if you meant to call it.

#### `E0218` constant index is out of bounds

Emitted from: `compiler/semantic/checker.js`

Message: `index ... is out of bounds for an array of length ...`

**What to do:** The index is past the end of the array: use an index the array has, or a `Vec` with `get`, which returns an optional.

#### `E0219` pattern takes a different number of values apart than the initialiser provides

Emitted from: `compiler/semantic/checker.js`

Messages:

- `a let pattern may only name values, as in (a, b) or (a, _)`
- `this pattern takes ... value(s) apart, but the initialiser is ...`

**What to do:** The pattern takes a different number of values than the initialiser gives: match the tuple or struct arity, or use `..` where it is allowed.

#### `E0220` trait implementation is missing a method the trait declares

Emitted from: `compiler/semantic/checker.js`

Message: `impl of '...' is missing method '...'`

**What to do:** The impl has to implement every method the trait declares: add the missing one, or give the trait a default body.

#### `E0221` trait method signature does not match the trait

Emitted from: `compiler/semantic/checker.js`

Message: `method '...' does not match the signature declared in trait '...'`

**What to do:** The impl signature has to match the trait exactly: same parameter types, same return type, same `&self` or `&mut self`.

#### `E0222` method is not declared by the trait being implemented

Emitted from: `compiler/semantic/checker.js`

Message: `'...' is not a method of trait '...'`

**What to do:** A method the trait does not declare cannot live in its impl: move it to a plain `impl Type { ... }` block.

#### `E0223` impl target must be a struct, enum, or primitive type

Emitted from: `compiler/semantic/checker.js`

Message: `impl blocks are only supported for structs, enums and primitive types`

**What to do:** `impl` targets a struct, enum or primitive: to add methods to a generic, implement them on the type it instantiates.

#### `E0224` 'Self' used outside an impl block

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'self' can only be used inside an impl block`
- `'Self' can only be used inside an impl block`

**What to do:** `Self` is only a name inside an `impl` block: write the type name, or move the function into the impl.

#### `E0225` type or trait has no such method

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... has no methods`
- `'...' is a field of '...' that holds a function, not a method; call it as (value....)(...)`
- `'...' is not available on '...' (an impl bound is not satisfied)`
- `trait '...' has no method '...'...`
- `type '...' has no method '...'...`

**What to do:** The method is not defined for that type: check the spelling, and that the type or trait it comes from is imported.

#### `E0226` associated function called as a method

Emitted from: `compiler/semantic/checker.js`

Message: `'...' is an associated function; call it as ...::...(...)`

**What to do:** That is an associated function, not a method: call it as `Type::name(...)` instead of `value.name(...)`.

#### `E0227` assignment where a value is expected, such as a condition

Emitted from: `compiler/semantic/checker.js`

Message: `an assignment has no value; to compare, write '==' instead of '='`

**What to do:** An assignment is a statement, not a value: compute the value first, then assign it, and give the condition a comparison.

#### `E0228` binding is declared and never used

Emitted from: `compiler/semantic/checker.js`

Message: `'...' is declared here and never used; remove it, or name it '_...' if that is intended`

**What to do:** The binding is never read: use it, prefix it with `_` (`let _x = ...`) to say it is on purpose, or delete it.

#### `E0229` expression statement has no effect

Emitted from: `compiler/semantic/checker.js`

Message: (no literal message at the emit site)

**What to do:** The expression has no effect on its own: assign it, return it, or delete the statement.

#### `E0230` type does not implement a trait bound

Emitted from: `compiler/semantic/checker.js`

Message: `type ... does not implement trait '...' (required by '...')`

**What to do:** The type argument has to implement the trait the bound names: implement the trait for it, or use a type that already does.

#### `E0231` cannot infer type arguments; annotate the type

Emitted from: `compiler/semantic/checker.js`

Messages:

- `cannot infer the type arguments of '...' for '...'; annotate the type`
- `cannot verify Result::Err payload; expected StdError`
- `cannot work out the element type for argument ...; annotate the type of the value you pass`
- `core::err needs the generic Result type from the prelude`

**What to do:** Annotate the type arguments: `Vec::<int64>::new()` or a typed binding, so the instantiation is decided by the code.

#### `E0232` wrong number of type arguments

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'...' expects ... type argument(s), found ...`
- `type '...' takes no type arguments`

**What to do:** The type takes a different number of type arguments: count them in the declaration.

#### `E0233` too many generic instantiations (a generic type may be instantiating itself)

Emitted from: `compiler/semantic/checker.js`

Messages:

- `too many generic instantiations (is a generic function instantiating itself with ever-growing types?)`
- `too many generic instantiations (is a generic type or function instantiating itself with ever-growing types?)`

**What to do:** A generic is instantiating itself without end: break the cycle with a concrete type at one level.

#### `E0234` impl with type parameters must target a generic struct or enum

Emitted from: `compiler/semantic/checker.js`

Message: `an impl with type parameters must target a generic struct or enum`

**What to do:** An impl with type parameters has to target a generic struct or enum: drop the parameters, or make the target generic.

#### `E0235` a Result value is thrown away, so its failure would be silent

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'...' holds ... and is never read, so a failure here would be silent; handle it with '?' or 'match', or discard it on purpose with 'let _ ='`
- `this call returns ... and the value is thrown away, so a failure here would be silent; handle it with '?' or 'match', or discard it on purpose with 'let _ ='`

**What to do:** A `Result` is being dropped, so a failure would be silent: handle it with `?`, `match`, or say it is deliberate with `let _ = ...`.

#### `E0236` a condition is fixed by the source, so the body never runs or always runs

Emitted from: `compiler/semantic/checker.js`

Message: `this ... condition is always false, so the body never runs; if that is deliberate, say why in a comment or delete the branch`

**What to do:** The condition cannot change, so one arm is dead: delete the branch, or say in a comment why it is there; a value that came back from a call, a parameter and a mutable binding never reach this check.

#### `E0237` struct field default value is not a constant literal

Emitted from: `compiler/semantic/checker.js`

Message: `the default for field '...' of '...' must be a constant literal - a number, a string, 'true', 'false', a decimal or 'none' - because a default is a value the declaration supplies, not an expression evaluated where the literal is written`

**What to do:** A field default has to be a value the declaration can supply on its own: write a literal (`0`, `""`, `false`, `none`, `-1`), and build anything computed in a function that returns the struct instead.

#### `E0238` a generic struct cannot have a field default

Emitted from: `compiler/semantic/checker.js`

Message: `field '...' of generic struct '...' cannot have a default value: a default is a value the declaration supplies, and a generic declaration's field types are only known once it is instantiated`

**What to do:** A generic struct cannot carry a default, because its field types are only known once it is instantiated: name the field in the literal, or give the concrete type a non-generic constructor that fills it.

#### `E0239` parameter default value is not a constant literal

Emitted from: `compiler/semantic/checker.js`

Message: `the default for parameter '...' of '...' must be a constant literal - a number, a string, 'true', 'false', a decimal or 'none' - because a default is a value the declaration supplies, not an expression evaluated where the call is written`

**What to do:** A parameter default has to be a value the declaration can supply on its own: write a literal (`0`, `""`, `false`, `none`), and compute anything else inside the function.

#### `E0240` a named argument does not name a parameter

Emitted from: `compiler/semantic/checker.js`

Message: `a named argument needs a function whose parameters have names; this callee has none to match`

**What to do:** A named argument has to name a parameter the function declares: check the spelling against the declaration, or pass the value by position.

#### `E0241` named and positional arguments cannot be resolved together

Emitted from: `compiler/semantic/checker.js`

Messages:

- `a positional argument cannot follow a named one; name this argument too, or move it before the first named one`
- `parameter '...' is given twice: once by name here, and once earlier`

**What to do:** Positional arguments come first and each parameter is given once: move the positional values to the front, or name every argument after the first named one.

#### `E0242` a trait method and its implementation disagree about a parameter name

Emitted from: `compiler/semantic/checker.js`

Message: `method '...' names parameter ... '...' in trait '...' but '...' in this implementation; a caller that holds the trait writes '...', so the two must agree`

**What to do:** A trait and the implementation of its method must use the same parameter names, because a caller that holds the trait writes the name the trait declares: rename one side to match the other.

#### `E0243` a trait method and its implementation disagree about a parameter default

Emitted from: `compiler/semantic/checker.js`

Messages:

- `method '...' declares no default for parameter ..., but trait '...' gives it ...; a caller that holds the trait leaves it out, so the two must agree`
- `method '...' gives parameter ... a default of ... here but ... in trait '...'; the trait's declaration is the one a caller holding the trait uses, so the two must agree`
- `method '...' gives parameter ... a default of ..., but trait '...' declares none; a caller that holds the trait cannot leave it out, so the two must agree`

**What to do:** A trait and the implementation of its method must declare the same default for a parameter, because a caller that holds the trait fills in the trait's default and a caller holding the concrete type fills in the implementation's: give both the same value, or neither.

#### `E0244` an associated constant value is not a constant literal

Emitted from: `compiler/semantic/checker.js`

Message: `the value of constant '...' of '...' must be a constant literal - a number, a string, 'true', 'false', a decimal or 'none' - because a constant is a value the declaration supplies, not an expression evaluated where it is read`

**What to do:** An associated constant belongs to the type, so its value is fixed while the program is compiled: give it a literal (`const N: int32 = 4;`), and if the value is computed at run time make it an ordinary constant or a function instead.

#### `E0245` a comptime constant could not be evaluated while the program was compiled

Emitted from: `compiler/interpreter/interpreter.js`

Messages:

- `element ... of the comptime constant '...' is ..., and every element of a table has to be a number, a string, a bool or none: the table is baked into the program as literals`
- `the comptime constant '...' calls '...', which needs the '...' capability: a comptime expression is evaluated while the program is compiled, so it can only compute from values and other constants - a file, the clock, the arguments, the network or a random source would make the build depend on something that is not one of its sources`
- `the comptime constant '...' computed ... element..., but its type says ...: a table is baked at the length it declares, never truncated and never padded`
- `the comptime constant '...' computed ..., and a comptime constant has to be a number, a string, a bool or none: it is baked into the program as a literal`
- `the comptime constant '...' could not be evaluated while the program was compiled: ...`

**What to do:** A comptime constant is computed while the program is compiled, so it can only use what is available then: pure computation over values and other constants. Reading a file, the clock, the program's arguments or the network happens at run time, so move that work into the program or make the value an ordinary constant. The refusal is decided by the capability table (`fs.read`, `fs.write`, `time.clock`, `os.args`, `net.connect`, `random`, `process.spawn`, `ffi`) and reported at the call, including a call inside a helper function: a build must be a function of its sources, and a value that came from outside them makes two builds of the same sources differ.

#### `E0246` an associated constant cannot be declared on an impl with type parameters

Emitted from: `compiler/semantic/checker.js`

Message: `constant '...' cannot be declared on an impl with type parameters: its type would only be known once the type is instantiated`

**What to do:** An associated constant is written once for the type, and an impl with type parameters stands for many types at once, so there is no single value to give: write the constant on a concrete type, or give the generic type a parameter that carries the value.

#### `E0247` Eq cannot be implemented for a primitive type

Emitted from: `compiler/semantic/checker.js`

Message: `'Eq' cannot be implemented for the primitive type '...': its equality is its value, so redefining it would let two equal numbers compare unequal. Implement Eq on a struct or an enum, where equality is your own rule`

**What to do:** Equality on a primitive is its value, and arithmetic and every collection in the language are built on it: a program that could make two equal int64s compare unequal would not be giving a type its own meaning, it would be breaking the meaning the type already has. Implement Eq on a struct or an enum, whose equality is a rule the type author owns - a normalised complex number, a money value, a string compared without case. A primitive already has ==.

### E03xx: mutability, secret values, unsafe

#### `E0300` cannot mutate or borrow through a shared reference

Emitted from: `compiler/semantic/checker.js`

Messages:

- `cannot ... through a shared reference`
- `cannot ...: '...' is a constant`
- `cannot ...: '...' is not mutable (declare it with 'var')`
- `cannot call '...', which mutates its receiver, through a shared reference`

**What to do:** A `&T` cannot be mutated through: take `&mut T`, or make the binding a mutable place with `var`.

#### `E0301` values containing 'secret' cannot be compared with '=='

Emitted from: `compiler/semantic/checker.js`

Messages:

- `a trait object cannot be compared with '==': the type behind it is chosen where the value is built, so this cannot tell whether it holds a secret. Compare a trait method's result, or the fields you mean`
- `values containing a 'secret' cannot be compared with '=='; use crypto::secret_eq`

**What to do:** `secret` values are compared with `crypto::secret_eq`, not `==`, so the comparison takes the same time whatever the values are.

#### `E0303` values containing 'secret' cannot be converted to a string

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'secret' values cannot be converted with 'as'`
- `a trait object cannot be converted to a string: the type behind it is chosen where the value is built, so this cannot tell whether it holds a secret. Call a trait method and format its result instead`
- `values containing a 'secret' cannot be converted to a string`

**What to do:** A `secret` cannot become a string: keep it a `secret`, and reveal it only inside `unsafe` with `crypto::reveal` when that is the point.

#### `E0304` not an assignable place

Emitted from: `compiler/semantic/checker.js`

Message: `cannot ...: not an assignable place`

**What to do:** Only a place can be assigned or borrowed mutably: bind the value with `let`/`var` first, then assign to the binding.

#### `E0305` old() used outside an 'ensure' clause

Emitted from: `compiler/semantic/checker.js`

Message: `old() can only be used inside an 'ensure' clause`

**What to do:** `old(...)` only means something inside an `ensure` clause: move it there, or keep the previous value in a local.

#### `E0310` foreign C function called outside an 'unsafe' block

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'...' calls into foreign code and may only be used inside an 'unsafe' block`
- `'...' is a foreign C function and may only be used inside an 'unsafe' block`
- `crypto::reveal exposes secret bytes and may only be called inside an 'unsafe' block`

**What to do:** Wrap the call in `unsafe { ... }`: calling C is the author's promise, so the language asks for it in writing.

#### `E0311` only 'secret' values can be shielded

Emitted from: `compiler/semantic/checker.js`

Message: `only 'secret' values can be shielded, found ...`

**What to do:** Only a `secret` can be shielded: drop `shield` for ordinary values, which are copied normally.

#### `E0312` a shielded value cannot be copied

Emitted from: `compiler/semantic/checker.js`

Messages:

- `a shielded value cannot be copied out through a reference`
- `a shielded value cannot be copied; borrow it with & or pass it straight to a crypto function`

**What to do:** A shielded value cannot be copied: borrow it (`&s`), or pass the binding itself.

#### `E0313` a shielded value cannot be passed by value

Emitted from: `compiler/semantic/checker.js`

Message: `a shielded value cannot be passed by value to this call; pass a reference (&name) or use a crypto function`

**What to do:** A shielded value cannot be passed by value: change the parameter to `&secret`, or reveal it where it is used.

### E04xx: parsing, modules, imports, visibility

#### `E0400` the source cannot be tokenized or parsed: lexical or syntax error, in any file

Emitted from: `compiler/lexer/lexer.js`, `compiler/modules/loader.js`, `compiler/parser/parser.js`

Message: (no literal message at the emit site)

**What to do:** The parser stopped at the position in the message: read the token it names, check the line above for an unclosed `{`, `(` or `"`, and remember that `seal`, `ref` and `where` are reserved and have no meaning yet.

#### `E0401` cannot find or read a module file

Emitted from: `compiler/modules/loader.js`

Messages:

- `cannot find module '...'...: looked for .... A module is found in the entry file's directory or in a directory the project declares: list it under "modules" in ruu.json next to the entry file, or pass --module-root=<dir> on the command line. If it is a package that is not installed yet, add it with 'ruu add <name>' first. A file named <name>.<backend>.ruu is the implementation for that backend or surface...; the recognised suffixes are ....`
- `cannot read module file ...: ...`

**What to do:** The import names a file that is not there: check the path against the resolution rule (the entry file's directory, then the module roots in `ruu.json`), and that the file ends in `.ruu`.

#### `E0402` two files resolve to the same module import

Emitted from: `compiler/modules/loader.js`

Message: `module '...' is defined more than once...: .... A module name must name one file of each kind across the entry directory and the declared module roots: keep one copy, or reach the other by package name. A file named <name>.<backend>.ruu is the implementation for that backend, so two of the same suffix are still a duplicate.`

**What to do:** Two files answer the same import: keep one, or rename one so the module name is unambiguous.

#### `E0403` import alias already used in this module

Emitted from: `compiler/modules/loader.js`

Messages:

- `'...' is already imported in this module`
- `module '...' has more than one implementation and this build names no backend for it: .... Pass --backend=<id> (or --target=html for the canvas surface) so the build reads the one it is for; the recognised suffixes are ....`

**What to do:** Two imports want the same alias: rename one with `import x as y;`.

#### `E0404` item is private to its module

Emitted from: `compiler/interpreter/interpreter.js`, `compiler/modules/loader.js`, `compiler/semantic/checker.js`

Messages:

- `... of '...' is not marked 'pub' and is private to its module`
- `'...::...' was renamed to '...': ...`
- `'...' is not exported by module '...'`
- `pub item '...' names '...', which is not marked 'pub'`
- `type '...' is not exported by module '...'`

**What to do:** The item is private: mark it `pub` in the module that declares it, or move the code that uses it.

#### `E0405` import is not allowed or not resolvable

Emitted from: `compiler/modules/loader.js`

Message: (no literal message at the emit site)

**What to do:** That import is not allowed or does not resolve: import a module file or a standard module, and drop the alias if it names a standard namespace.

#### `E0410` cannot infer a closure parameter type; annotate it

Emitted from: `compiler/semantic/checker.js`

Message: `cannot infer the type of closure parameter '...'; annotate it`

**What to do:** Annotate the closure parameter: `|a: int64| ...`.

### E05xx: optionals

#### `E0500` '?' or core::unwrap needs an optional value

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'?' needs an optional value, found ...`
- `core::unwrap needs an optional value, found ...`

**What to do:** `?` and `core::unwrap` need an optional or a `Result`: unwrap the value you have, or use `??` if you meant a fallback.

#### `E0501` '?' needs the enclosing function to return an optional

Emitted from: `compiler/semantic/checker.js`

Messages:

- `'?' needs the enclosing function to return an optional, but it returns ...; to read the optional here, use '?? <fallback>' or a 'match'`
- `'?' on a Result needs the enclosing function to return a Result, but it returns ...`

**What to do:** The enclosing function has to return an optional or a `Result` for `?` to return from: change the return type, or handle the value with `match` or `??`.

### E06xx: trait objects

#### `E0601` trait object method takes self by value; declare it with &self

Emitted from: `compiler/semantic/checker.js`

Message: `'...' takes self by value, so it cannot be called on a trait object; declare it with &self`

**What to do:** A trait method used through a trait object takes `&self` or `&mut self`: change the declaration to a reference.

#### `E0602` a primitive cannot be a trait object by value; take a reference instead

Emitted from: `compiler/semantic/checker.js`

Message: `a ... cannot be a '...' trait object by value: a primitive carries no type tag at run time, so dispatch has nothing to read. Take a reference instead (declare the parameter or binding as '&...'), or wrap the value in a struct`

**What to do:** A primitive cannot be a trait object by value: take `&dyn Trait` instead.

### E07xx: ownership, borrows, definite assignment

#### `E0700` value used after it was moved

Emitted from: `compiler/semantic/ownership.js`

Messages:

- `'...' was moved and cannot be borrowed`
- `'...' was moved and cannot be used here`
- `cannot assign to '...': the value it belongs to was moved`

**What to do:** The value was moved already: borrow it (`&x`) where you pass it, or make a copy with `core::clone` for a `Vec`.

#### `E0701` value moved twice

Emitted from: `compiler/semantic/ownership.js`

Messages:

- `'...' was already moved`
- `'...' was already partially moved`
- `cannot consume an outer concurrency handle in a repeating loop; create or receive it inside the loop`

**What to do:** The value is moved twice: move it once, or pass a reference; a handle that is consumed (`join`, `close`) cannot be used again.

#### `E0702` value read, written, or borrowed while it is borrowed

Emitted from: `compiler/semantic/checker.js`, `compiler/semantic/ownership.js`

Messages:

- `cannot borrow '...' ... while it is already borrowed ...`
- `cannot pass module var '...' mutably to '...', which writes '...' at ...:...; the parameter and the module var are the same object`
- `cannot read '...' while it is borrowed mutably`

**What to do:** A borrow is still live: end the borrow before reading or writing the place (a borrow ends at its last use), or copy the value you need.

#### `E0703` reference would outlive what it points to (local, temporary, or module var)

Emitted from: `compiler/semantic/checker.js`, `compiler/semantic/ownership.js`

Messages:

- `a global borrow requires a non-escaping leaf function with no closures or indirect calls`
- `cannot hand a reference to '...' to '...', which stores it in a container: it borrows a place this call owns, so it dies when the call returns and the container would hold a dead reference`
- `cannot hand a reference to '...' to '...', which stores it in a container: it is a parameter this call owns, so it dies when the call returns and the container would hold a dead reference`
- `cannot return '...': it holds a borrow of a value this call owns, so it would outlive the frame that owns that value`
- `cannot return what '...' builds from '...': its parameter '...' holds a reference into a place this call owns, so the aggregate would outlive the frame that owns that place`
- `cannot store a borrow of '...' through '...': the borrow belongs to this call and the place it is stored in outlives the call`
- `explicit references to module vars cannot escape; pass the global place directly to a borrowing function`
- `module vars cannot store references`

**What to do:** The reference would outlive the value: return the value itself, or take the reference as a parameter so the caller owns the value.

#### `E0704` moving out of a borrowed place

Emitted from: `compiler/semantic/ownership.js`

Messages:

- `cannot move '...' while it is borrowed`
- `cannot move a non-Copy module var out; borrow it instead`
- `cannot move out of '...'; copy it or borrow instead`

**What to do:** A borrowed place cannot be moved out of: clone it, or restructure so the owner moves.

#### `E0705` assigning to a borrowed place

Emitted from: `compiler/semantic/ownership.js`

Message: `cannot assign to '...' while it is borrowed`

**What to do:** A borrowed place cannot be assigned: end the borrow first, then assign.

#### `E0706` value may be read before it is assigned

Emitted from: `compiler/semantic/definite-assignment.js`

Message: `'...' may be read before it is assigned`

**What to do:** The value may be read before it is assigned: give it an initial value at the declaration, or assign on every path.

#### `E0707` a reference outlives the value it borrows

Emitted from: `compiler/semantic/ownership.js`

Message: `cannot store a reference in '...': it is reached through a reference, so the borrow would outlive this call; store the value itself, or take ownership of it`

**What to do:** The reference outlives the value it borrows: move the value out of the block with it, or keep the reference inside the block.

#### `E0708` a borrowed parameter is kept past the call

Emitted from: `compiler/semantic/checker.js`

Message: `'...' is a borrowed parameter, so it cannot be ...: the caller keeps it and frees it when the call returns; take it by value if this function keeps it, or copy the bytes with a clone`

**What to do:** A borrowed parameter belongs to the caller, so it cannot be kept: take it by value if the function stores or returns it, or copy the bytes with a clone.

#### `E0709` borrowed is not allowed on this parameter

Emitted from: `compiler/semantic/checker.js`

Messages:

- `parameter '...' is borrowed and 'mut', which disagree: a borrowed value is the caller's, so the callee may not write it; drop 'mut', or take it by value if the function changes it`
- `parameter '...' is borrowed but its type ... is a move type: lending a move type needs the rule that says the caller cannot free it during the call, which the language does not have yet; take '&...' or pass it by value`
- `parameter '...' of extern function '...' cannot be borrowed: a parameter crossing the C ABI is already the caller's, and 'borrowed' on a declaration says who owns a RESULT`

**What to do:** `borrowed` is a promise that the callee only reads the value: drop `mut`, pass a move type by value or as `&T`, and use it only on a Ruu function parameter (an extern parameter is already the caller's).

#### `E0710` element write cannot prove it owns the value it replaces

Message: (no literal message at the emit site)

**What to do:** A `Vec` element store replaces the block the slot already holds, and the compiler could not prove the slot owns it: store into a vector this function built with `Vec::new()` or `Vec::from([...])`, index it and `push` into it without borrowing it, handing it to a call or binding it to a second name - and `push` a value rather than overwriting a slot you already filled.

### E08xx: concurrency and library collections

#### `E0800` concurrency handle misuse, or an unsupported construct in an async function

Emitted from: `compiler/semantic/checker.js`

Messages:

- `... is not supported in async functions yet`
- `a ... cannot travel to a worker: .... Share a handle instead of copying it, or send owned data through one`
- `a move closure cannot capture '...': a copy of a join handle is a second join of the same worker; join it where it was spawned`
- `a reusable closure cannot capture a concurrency handle: a handle can be consumed by one call and used by the next, and a closure that is called more than once cannot promise it will not; make it a move closure`
- `a Vec<...> cannot travel to a worker: '...' is a runtime handle, not data. Share a handle instead - concurrent::clone_mutex, concurrent::clone_atomic or a channel endpoint - and send owned data through it`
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
- `spawn_owned takes a top-level worker and one value to send`
- `spawn_vec_int64 carries a Vec<int64> in this gate, found a Vec<...>`
- `spawn_vec_int64 takes a top-level worker and a Vec<int64> input`
- `this expression cannot contain await in the first async gate`
- `this name is reserved for opaque concurrency handles`
- `unknown concurrency operation '...'`
- `Vec.get cannot copy a concurrency handle; use pop or remove`
- `worker handles cannot be converted to strings`
- `worker must be a top-level fn(...) -> int64; references and capturing closures are not Send in this gate`
- `worker must be a top-level fn(Vec<int64>) -> int64; references and capturing closures are not Send in this gate`

**What to do:** A concurrency handle is move-only and consumed once (`join`, `close`, `await`): pass it by value, do not clone or format it, and check the async gate in docs/CONCURRENCY.md.

#### `E0801` library collections cannot be built with a struct literal

Emitted from: `compiler/semantic/checker.js`

Message: `... is a library collection and cannot be built with a struct literal; use collections::...()`

**What to do:** A library collection is built with its constructor (`Vec::new()`, `Vec::from([...])`), not a struct literal.

### E09xx: unsupported constructs, C ABI

#### `E0900` construct not supported by the checker yet

Emitted from: `compiler/semantic/checker.js`

Message: `... is not supported by the checker yet`

**What to do:** This version does not implement that construct: `docs/SPEC.md` S3.10 and S12.3 list what is refused, and each has a shape that works instead.

#### `E0901` extern "C" parameter or return type is not allowed by the C ABI

Emitted from: `compiler/semantic/checker.js`

Messages:

- `extern "C" fn '...' returns a string, so the declaration must say which side owns it: '-> owned string' when the C side allocated it with the C allocator and Ruu frees it, or '-> borrowed string' when the C side keeps it - a static buffer, a literal, a pointer into a library's own memory - and Ruu copies the bytes instead. There is no default because guessing it is heap corruption with no diagnostic: a borrowed pointer freed by us aborts the program in the allocator, which is what every C getter (sqlite3_errmsg, strerror, getenv) does.`
- `extern "C" fn '...' returns cstr, which is the spelling a borrowed string takes on the way to the C ABI, not one a declaration writes: write '-> borrowed string' (the C side keeps the pointer and Ruu copies the bytes) or '-> owned string' (the C side allocated it and Ruu frees it)`
- `extern "C" fn '...' says '...' on a return that is not a string: owned and borrowed apply to a string return only, because they say which side frees the pointer`
- `extern "C" parameter '...' is a borrow of a type that cannot cross: an out parameter is '&mut' over bool, int8..int64, uint8..uint64, float32 or float64 (one C pointer of that width), or over a struct whose every field is one of those scalars (a pointer to the C record, copied back field by field)`
- `extern "C" parameter '...' is a shared borrow '&...' where an out parameter needs '&mut ...': C writes through the pointer, so the binding behind it must be a 'var' - a shared borrow would let a C function change a binding the program declared immutable`
- `extern "C" parameter '...' is bytes(...) and '...' is not an integer parameter of this declaration: the count has to be an \`&mut\` integer the C side writes (\`&mut int64\`, \`&mut uint32\`, ...) or a plain integer it reads, because a bytes(...) parameter crosses as ONE pointer and carries no length of its own`
- `extern "C" parameter '...' is bytes(...), so the count lives in the parameter named '...' - and this declaration has no such parameter. Declare it in the same signature, as \`&mut int64\` (or any other integer width) if the C side writes the count or \`int64\` if it only reads one`
- `extern "C" parameter '...' must be a fixed-width integer, float32, float64, bool, string (passed as a pointer and a byte length), bytes (the same, without a NUL requirement), &mut int64 (a C int64_t* the C side writes through), a callback fn with scalar-or-string parameters and a scalar or unit result, or a struct with only scalar fields (passed by value)`
- `extern "C" return bytes(...) names '...', which is not a parameter of this declaration; the length must come from an &int64 parameter the library writes`
- `extern "C" return bytes(...) names parameter '...', whose type is '...': the length must come from an integer out parameter the library writes ('&mut int64', '&mut uint32', ...)`
- `extern "C" return of bytes must carry its length: write `-> owned bytes(len)` or `-> borrowed bytes(len)`, where `len` is an &int64 parameter of this declaration. A char* carries no length, so a bare bytes return cannot know where the buffer ends - and unlike string it cannot fall back on a NUL terminator`
- `extern "C" return of bytes must say who owns the pointer, exactly like a string return: `-> owned bytes(len)` when the C side allocated it and Ruu may free it, or `-> borrowed bytes(len)` when the library owns it and Ruu only copies it`
- `extern "C" return type must be unit, bool, a fixed-width integer, float32, float64, owned string or borrowed string (see docs/FFI.md: owned is a NUL-terminated pointer the C side allocated with the C library\'s own allocator, borrowed is one the C side keeps and Ruu copies), bytes(len) (a C buffer whose length the library wrote through the named parameter), or a struct with only scalar fields (returned by value)`
- `extern functions cannot be generic`
- `extern functions must have a semicolon, no body, async marker or contracts`
- `extern JS functions must be called directly, not used as values`
- `extern JS signatures support bool, string, bytes, int32, uint32, int64, float64, unit returns, and unit-returning callback parameters with 0 to 3 int32/float64/bool/string arguments only`
- `main cannot be an extern function`
- `supported extern ABI is "js"`

**What to do:** A C boundary type has to be a scalar, a `string`, a callback, or a struct of scalars: pass the rest as a pointer and a length, or copy the fields you need.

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
- `a C function returned a null pointer with a non-zero length`
- `a C function returned a null string pointer`
- `extern "C" functions need the native llvm backend; build with --backend=llvm --link=<library>`
- `extern JS functions require the JS backend; build with --backend=js`
- `std::nul_in_string: a C callback string:`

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
