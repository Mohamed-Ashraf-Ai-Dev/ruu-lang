# Ruu language specification

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

Version 1.0.0. This document says what a Ruu program means and what an implementation must do with
it. It is written against the compiler in this repository, not against an intention, and where the
two disagree section 15 says which side this document considers defective rather than describing the
behaviour as if it were intended.

`docs/REFERENCE.md` is the same language written to be read while programming, with a runnable
snippet under every rule. This page is the normative one: numbered clauses, the diagnostics each
rule produces, and the evidence for each claim. Where the two could be read differently, this page
wins and `docs/REFERENCE.md` is the defect.

## 0. How to read this document

**S0.1** A numbered clause (`S3.4`, `S10.2`) is normative. Text that follows a clause without a
number is explanatory: it says why the rule is what it is, gives an example, or records evidence.
Where the two could be read as disagreeing, the clause wins and the prose is the defect.

**S0.2** Every clause that forbids something says so with the word MUST NOT or MUST refuse, and names
the diagnostic code it is reported with. A behaviour that is not forbidden by a clause is allowed,
and an implementation MUST NOT refuse it without a clause that says it may.

**S0.3** A refusal is part of the language, not an implementation detail: a program the clauses below
do not allow MUST be refused with the code named there, before it runs. Section 14 lists every code
with what it refuses and what to do about it, generated from the compiler's own registry so the list
cannot drift from the messages a reader meets.

**S0.4** This document is written against one tree and says which: commit `92d6aee9` of the main
branch with the documentation branch merged in, December 2026. Every clause whose evidence is a run
names the test that runs it (S1.7). Where the implementation and this document disagree, section 15 says which side this
document considers defective. A divergence that section 15 does not name is a defect in this
document.

**S0.5** The specification is written in three kinds of statement, and a reader can tell them apart:
normative clauses (S0.1), explanatory prose, and evidence pointers of the form "pinned by
`tests/x.test.js`". Nothing else is a claim.

## 1. Scope and conformance

**S1.1** This specification covers Ruu 1.0.0: the source language, the diagnostics a conforming
implementation reports, the run-time behaviour of a well-formed program, and the boundary between
Ruu and the platform (capabilities, the filesystem root, the C ABI and the JavaScript host).

**S1.2** The words MUST, MUST NOT, SHOULD and MAY are normative. Everything else is description.

**S1.3** A conforming implementation MUST accept exactly the programs the front end accepts: the
lexer, the parser, the module loader, the type checker and the ownership pass, in that order. A
program those passes accept is *well-formed*. A program they reject is not a Ruu program, whatever
it does elsewhere.

**S1.4** The reference interpreter (`ruu run`, backend `interpreted`) MUST run every well-formed
program and MUST be the definition of its behaviour. A compiled backend (`js`, `llvm`, `wasm`) MAY
refuse a well-formed program with a located `E-BACKEND` diagnostic; it MUST NOT accept a program and
then differ from the reference in any observable way. The one thing the interpreter cannot run is a
call into a C library (`extern "C"` or `ffi::`): it has no way to load one, so it traps at the call
with `[extern]` rather than pretending otherwise (S10.4).

**S1.5** Observable behaviour is: the bytes on stdout, the bytes on stderr, the exit status, and for
a trap the kind, the message and the file:line:column. Nothing else is observable, and nothing else
is compared by the conformance suite (`conformance/run.js`, `conformance/MATRIX.md`). This clause is
about programs every backend accepts: where a clause names a difference between backends (S9.1 for
threads, S10.4 for C calls), that clause is the narrower rule and the difference it names is
permitted.

**S1.6** A backend that refuses MUST say where: an `E-BACKEND` diagnostic carries a file, a line and
a column, or the file and the construct when the construct has no single position. Silence is not a
refusal: a build that stops without a located diagnostic is a defect in the implementation.

**S1.7** Evidence for this page, in the order it was checked: `tests/docs_examples.test.js` compiles
every Ruu program printed in the documentation and compares the output the page claims;
`node conformance/run.js` compares every conformance program across backends; the `tests/*.test.js`
suite is the compiler's own contract. Section 13 maps each part of this page to the test that pins
it.

**S1.8** Informative companions: `docs/REFERENCE.md` (usage), `docs/TYPES.md` (the type rules with
checked examples), `docs/GRAMMAR.md` (the grammar the parser accepts), `docs/STDLIB.md` (the
standard library), `docs/BACKENDS.md` (what each backend supports), `docs/CONCURRENCY.md` (the
concurrency gates), `docs/C_ABI.md` (the C boundary), `docs/CAPABILITIES.md` (the capability
check), `docs/ERRORS.md` (every diagnostic), `docs/STABILITY.md` (what is stable, experimental and
missing).

## 2. Source text

**S2.1** A source file is a sequence of bytes that MUST decode as UTF-8. It is a sequence of items
(S5); whitespace and comments separate tokens and carry no other meaning.

**S2.2** Line and column numbers are 1-based. A column counts characters (Unicode scalar values),
not bytes: in `let سعر` the reported column of the refused character is its character position.
Diagnostics name a file, a line and a column, and the CLI prints the source line under them with a
single caret at the column.

**S2.3** Two comment forms exist: `//` to the end of the line, and `/* ... */`, which nests. An
unterminated block comment is `E0400` ("unterminated block comment") at its opening `/*`.

**S2.4** An identifier starts with an ASCII letter or `_` and continues with ASCII letters, digits
or `_`. Non-ASCII characters are refused in an identifier with `E0400` ("unexpected character"), even
though strings hold any Unicode. Identifiers are case-sensitive.

**S2.5** The reserved words are `let var const fn return if else while for in loop break continue
match struct enum trait impl module import pub true false none async await unsafe shield seal rule
require ensure invariant assert verify atomic old extern move ref mut as where type dyn`. A reserved
word is still a valid name after `::` (`testing::require`), because a path segment is not a binding.
`ref`, `seal` and `where` are reserved with no meaning yet, and `seal` is refused by the parser with
`E0400`.

**S2.6** Literals:

| Form | Meaning |
|---|---|
| `123`, `1_000`, `0x1F`, `0b1010` | integer, arbitrary precision until it is given a type; `_` is a separator anywhere between digits |
| `1.5`, `1.5e3` | `float64` (or `float32` under an expected type) |
| `19.99d` | `decimal`, kept as text until it is a value, so it never passes through a float |
| `"..."` | `string`, UTF-8 |
| `true`, `false`, `none` | `bool` and the empty optional |

**S2.7** A string literal's escapes are `\n \r \t \0 \\ \" \'` and `\u{...}`. `\0` and `\u{0}` are
recognised and refused, because a string never holds one: **a `string` is UTF-8 text and contains no
U+0000, on every backend.** `bytes` is the type for arbitrary bytes, U+0000 included, so a program
that must carry one keeps it in `bytes` and decides for itself what the bytes mean.

This is one rule rather than a rule per backend, and it is enforced at the doors that would admit a
NUL. A string literal containing U+0000 is refused where it is written, on every backend, because the
source text says something a `string` cannot hold.

Every conversion from `bytes` to `string` refuses one at the conversion, at run time, and what the
program OBSERVES is an `Err` value carrying the code `std::nul_in_string` - not a trap. A trap and an
`Err` are different observables (S1.5), so the mechanism is part of the rule: data that arrived from
outside is something a program handles, and every function at this boundary already returns a
`Result`. The refusal names the door that refused and the way to keep the bytes: `fs::read_text` says
to read the file with `fs::read_bytes`, `binary::to_utf8` says the same about its argument, and stdin
is no exception - a program that reads a NUL from a pipe is refused exactly as one that reads it from
a file.

ONE DOOR CANNOT RETURN A VALUE: a string handed to a program by a C callback (`extern "C"`) arrives
through a signature that returns no `Result`, so that door traps instead, carrying the same code and
the same sentence. It is the only exception, and it is stated here rather than discovered.

The doors are listed in one place in the tree and the conformance suite asserts the SET rather than an
example of each: a conversion from bytes to string that is not on that list fails the suite, because a
door added without the refusal is how a NUL would get back into a `string`.

**S2.8** A `{expr}` inside a string literal is an interpolation hole; the expression is evaluated and
its `to_string` is inserted. `{{` and `}}` write a literal brace. A hole holds any expression,
including a call: `"n is {n}, doubled {n * 2}"`.

**S2.9** A program that `ruu run`, `ruu test` or `ruu build` is asked to execute MUST have a top-level
`fn main`; without one the CLI reports `E-MAIN`. `ruu check` does not need one.

**S2.10** Refused by this section: a non-ASCII character in an identifier (`E0400`), an unterminated block comment (`E0400`), `seal`, `ref` or `where` used as a name (`E0400`), and a string literal containing U+0000 (`E0400`, S2.7). None of the four is a difference between backends: every backend refuses all four.

## 3. Types

**S3.1** The primitive types and their value sets:

| Type | Values |
|---|---|
| `int8`, `int16`, `int32`, `int64`, `int128` | signed two's-complement integers of that width |
| `uint8`, `uint16`, `uint32`, `uint64`, `uint128` | unsigned integers of that width |
| `float32`, `float64` | IEEE-754 binary floating point |
| `bool` | `true`, `false` |
| `string` | a UTF-8 string value; a copy type |
| `bytes` | a byte sequence; a copy type |
| `decimal` | an exact decimal: an unscaled integer and a scale |
| `money` | the same representation as `decimal`, a distinct type |
| `timestamp` | an instant; converts to and from `int64` with `as` |
| `secret` | an opaque secret value (S3.7) |
| `secure_id`, `proof`, `verified` | opaque; can be declared, passed and returned, nothing more |

**S3.2** `decimal` and `money` are exact: they never pass through a float. A literal `19.99d` is
carried as its digits and a scale. `+`, `-` and `*` are exact on both. `/` is refused with `E0211`
("needs an explicit rounding rule"); the only division is `div_round(a, b, scale, mode)`, where
`mode` is one of `down`, `up`, `floor`, `ceil`, `half_up`, `half_down`, `half_even`. `money + money`
and `money - money` are `money`; `money * decimal` and `decimal * money` are `money`;
`money + decimal` is `E0201`.

**S3.3** There are no implicit conversions between any two types. A conversion is written with `as`,
and only these are allowed: integer to integer, integer to float, float to float, float to integer,
integer to `decimal`, `decimal` to integer or float or `money`, `money` to `decimal`, `timestamp` to
`int64` and `int64` to `timestamp`. Anything else is `E0207`; a float to `decimal` conversion is
refused by name, because a binary float has no exact decimal value. A narrowing integer conversion
traps at run time when the value does not fit (`[overflow]`), it does not wrap.

**S3.4** An integer literal takes the type its context expects and MUST fit it, which is checked at
compile time: `let a: int8 = 128;` is `E0210` ("literal 128 does not fit in int8 (-128..127)").
Arithmetic on values, not literals, is checked at run time by the interpreter and every backend: a
result that does not fit traps with `[overflow]` and never wraps.

**S3.5** The composite types are `?T` (optional), `&T` and `&mut T` (shared and mutable reference),
`[T]` (slice-like array), `[T; N]` (fixed array), `(A, B, ...)` (tuple), `fn(A) -> B` (function
value), named structs, named enums, `Vec<T>`, `&dyn Trait` and `&mut dyn Trait`, and user generic
types.

**S3.6** `secret` values are opaque. They MUST NOT be compared with `==` (`E0301`), converted with
`as` (`E0303`) or converted to a string (`E0303`), and a value that contains a `secret` inherits
those refusals. `crypto::secret_eq` compares two secrets in constant time. `shield let` and
`shield var` bind a secret the checker will not let you copy (`E0312`) or pass by value (`E0313`);
only a `secret` can be shielded (`E0311`).

**S3.7** Copy types are defined structurally, and the definition is normative because it decides
when a value moves:

- every primitive type is a copy type, including `string` and `bytes`;
- `unit`, `never`, references, function values and ranges are copy types;
- `?T`, `[T]`, `[T; N]`, tuples, structs and enums are copy types when every element or field is;
- `Vec<T>` is never a copy type, and neither is a struct or enum that contains one;
- `&dyn Trait` is not a copy type;
- every concurrency handle is not a copy type.

**S3.8** Type inference fills in what the context determines and refuses to guess: `E0202` when a
binding's type cannot be inferred, `E0231` when type arguments cannot be inferred, `E0232` for the
wrong number of type arguments.

**S3.9** Generics are monomorphised: every distinct list of type arguments is checked as its own
concrete copy. Consequences, all normative: a generic function that is never instantiated is not
type-checked beyond its syntax; a body error is reported at the instantiation; bounds are checked
when an instance is created (`E0230`); instantiation is capped (`E0233`) so a generic that
instantiates itself terminates the compiler instead of hanging it.

**S3.10** Not supported, and refused rather than approximated: generic traits, `where` clauses,
associated types, const generics (`E0900`), and async outside the gate in S9.4 (`E0800`).

**S3.11** Refused by this section: any conversion outside S3.3 (`E0207`), a `float64` to `decimal` by name (`E0207`), a literal that does not fit its type (`E0210`), `==`, `as` or a string conversion on a value containing a `secret` (`E0301`, `E0303`), copying or passing a shielded value (`E0312`, `E0313`), a type that cannot be inferred (`E0202`), generic traits, `where` clauses, associated types and const generics (`E0900`), and `async` outside the gate in S9.4 (`E0800`).

## 4. Expressions and statements

**S4.1** Operator precedence, loosest first: assignment, range, `??`, `||`, `&&`, equality,
comparison, `|`, `^`, `&`, shifts, `+ -`, `* / %`, `as`, unary, postfix (call, index, field, `?`).

**S4.2** Arithmetic on integers is checked. `/` and `%` by zero trap with `[divzero]`; a result out
of range traps with `[overflow]`. `%` on `money` and `decimal` is refused (`E0201`), and so is `/`
(`E0211`).

**S4.3** `if` is an expression and needs an `else` to have a value (`E0205`). `match` MUST be
exhaustive for an enum or `bool` (`E0213`); on any other type it needs a `_` arm. An arm may carry a
guard, `pattern if expr`, evaluated only after the pattern matches, so it can read what the pattern
bound.

**S4.4** Loops are `while`, `loop` and `for x in iterable`. `break` and `continue` outside a loop are
`E0206`. A `for` needs a range, an array, a `Vec` or an iterator (`E0214` otherwise).

**S4.5** A closure is `|a: T, b: U| expr` or a block body, has a function type, and captures the
enclosing bindings it uses by reference. A closure that captures a `Vec` keeps the borrow for as
long as the closure lives (S6.4). A closure parameter whose type cannot be inferred is `E0410`.

**S4.6** `?` unwraps an optional and returns `none` from the enclosing function, or unwraps a
`Result` and returns its `Err`; it needs an optional or `Result` operand (`E0500`) and an enclosing
function that can return one (`E0501`). `?.` reads a field of an optional or calls a method on it,
and gives `none` when the receiver is `none` without evaluating the arguments. `??` supplies a
fallback for `none`.

**S4.7** `unsafe { ... }` is required around every call to an `extern "C"` function and every
`ffi::` native (`E0310`). It is a promise by the author, not a check: nothing inside it is verified
beyond types.

**S4.8** `atomic { ... }` is a rollback transaction in one execution context: if the block traps, the
module variables it assigned are restored. It is not a lock, not a memory-ordering primitive, and
not a thread-safety mechanism (S9.1).

**S4.9** `assert cond;` and `verify cond;` are checked in every build mode, including
`--mode=release`; a false condition traps with `[contract]` and the message "assert failed: ..." or
"verify failed: ...". The two differ only in that word. Both may carry a message expression.

**S4.10** Refused by this section: `/` or `%` by zero (a `[divzero]` trap), a result outside the type's range (an `[overflow]` trap), `%` on `decimal` or `money` (`E0201`), an `if` without `else` used as a value (`E0205`), a `match` that is not exhaustive (`E0213`), `break` or `continue` outside a loop (`E0206`), `?` on a value that is not an optional or a `Result` (`E0500`) or in a function that cannot return one (`E0501`), and a call to an `extern "C"` function outside `unsafe` (`E0310`).

## 5. Declarations

**S5.1** An item is a function, struct, enum, trait, impl, constant, module variable, type alias,
module declaration or import, and may be marked `pub` (S7.4). Items are top-level; there are no
nested function declarations.

**S5.2** A function is `fn name(params) -> T` with an optional body, optional contracts (S8.3) and
an optional `async` (S9.4). Parameters are `name: T`; a parameter may be a reference (`&T`, `&mut
T`), or marked `borrowed`, which promises the callee does not keep it: the value belongs to the
caller, and returning it, placing it in a struct literal or assigning it into a field or element is
`E0708`. `borrowed` with `mut`, `borrowed` on a move type, and `borrowed` on an `extern` parameter
are `E0709`. A function that can reach its end without returning a value is `E0204`.

**S5.3** A struct is `struct Name { field: T, ..., invariant expr }`. The invariant is checked when
a struct literal is built and after every assignment to one of its fields. A known divergence: when
the construction is dead code the optimizer removes the `let` and the check goes with it, so an
invariant holds at every construction the program actually performs, not at every construction in
the source (`docs/STABILITY.md`, "An invariant is checked only when the value is used"). A struct
literal missing a field that has no default is `E0215`. A field may carry a default, `field: T = literal`, and a struct literal may then omit it; the omitted field holds the value the declaration gives, and a field the literal does name keeps the value it names, including when that value equals the default. The default is part of the declaration and not of any literal: it is a constant literal, anything else is `E0237`, and a generic struct may not declare one (`E0238`) because its field types are not known until it is instantiated.

**S5.4** An enum is a set of variants, each with zero or more payload types. A variant is built as
`Name::Variant(args)` or `Self::Variant(args)` inside an `impl` for `Name`.

**S5.5** `impl Type { ... }` adds methods to a struct, an enum or a primitive. `self` is taken by
value (a copy), `&self`, `&mut self` or `mut self`; `x.m()` borrows automatically, and a `&mut self`
method needs a mutable place (`E0300`, `E0304`). `Type::m(&x, args)` is the same call written out.

**S5.6** `trait Name { fn sig(...) -> T; }` declares methods; `impl Name for Type { ... }` implements
them. The impl MUST provide exactly the trait's methods with identical signatures: a missing method
is `E0220`, a mismatched signature `E0221`, a method the trait does not declare `E0222`, and a parameter name the trait and the implementation spell differently `E0242` - the names are part of the signature because a caller that holds the trait writes the name the trait declares. A trait
method may have a default body, which an impl inherits unless it overrides it. A trait is usable as
a bound (`impl<T: Trait>`) and as a type behind a reference (`&dyn Trait`, `&mut dyn Trait`), with
dispatch through a vtable; a trait-object method that takes `self` by value is `E0601`.

**S5.7** `const NAME: T = expr;` is a compile-time constant; `var NAME: T = expr;` is a module
variable with the restrictions in `docs/MODULE_VARS.md`. Duplicate declarations in one scope or
module are `E0102`. `type A = B;` is an alias, and an alias that refers to itself is `E0103`.

**S5.8** `extern "C" fn name(...) -> T;` declares a C function and `extern "js" fn name(...) -> T;`
declares a host function (S10). An extern function cannot be generic (`E0901`).

**S5.9** Refused by this section: a duplicate declaration (`E0102`), a type alias that refers to itself (`E0103`), a struct that contains itself by value (`E0104`), a struct literal missing a field that has no default (`E0215`), a field default that is not a constant literal (`E0237`), a field default on a generic struct (`E0238`), an impl that omits a trait method (`E0220`), one whose signature differs (`E0221`), one that adds a method the trait does not declare (`E0222`), a trait-object method taking `self` by value (`E0601`), a generic `extern` (`E0901`), and an impl with type parameters whose target is not generic (`E0234`).

## 6. Ownership, moves and storage duration

**S6.1** Every value has exactly one owner. Binding a non-copy value with `let`, assigning it,
passing it as an argument, returning it, storing it in a field or an element, and matching it
against a pattern that takes it apart all MOVE it; after a move the source place MUST NOT be used
again (`E0700`) and MUST NOT be moved again (`E0701`). Copy types (S3.7) are copied instead, and the
source stays usable.

**S6.2** A reference borrows instead of moving. `&T` allows reading, `&mut T` allows mutation and
requires a mutable place. While a place is borrowed the program MUST NOT read, write, move or
re-borrow it in a conflicting way (`E0702`, `E0704`, `E0705`).

**S6.3** A borrow ends at the last use of the reference, so a temporary borrow lasts one statement.
A reference MUST NOT outlive the value it borrows: returning one from the function that owns the
value is `E0703`, and letting one outlive its block (directly, through a struct field, or through a
closure capture) is `E0707`. Storing a borrow into a place that outlives the value's block, reached
through a parameter, is also `E0703`: it is refused where the borrow is stored, or where it is handed
to a call that stores it.

**S6.4** The control-flow rules are part of the definition: a move inside one branch is visible after
the branch unless that branch returns; a move inside a loop body does not escape the loop; and
`print`/`to_string` read their argument without consuming it.

**S6.5** A binding MUST be assigned before it is read (`E0706`).

**S6.6** The ownership pass has stated limits, and a conforming implementation is allowed to accept
what they leave open: a reference laundered through a call that returns one of its parameters
(`let r = id(&b);`) and a reference stored in a field of a struct local are not tracked. Those
programs can hold a reference to a dead value. `tools/fuzz_ownership.mjs` generates the shapes,
`tests/fuzz_ownership.test.js` fails if any of them changes behaviour.

**S6.7** Storage duration is not part of the language's semantics and Ruu has no destructors, no
`drop` function and no user-defined finalizer:

- a moved-from value is unusable, but its storage is not released at the move;
- the interpreter and the `js` backend rely on the host's garbage collector;
- the `llvm` and `wasm` backends free the shapes listed in `docs/STABILITY.md` (plain string
  temporaries, scalar `Vec` locals on every exit path, the old buffer when a `Vec` grows, and the
  other shapes the leak check measures), and everything else is reclaimed when the process ends;
- a program that allocates without bound is stopped by the operating system, not by the language:
  there is no memory cap on a growing `Vec`.

A program that needs a resource released MUST release it explicitly (`sql::close`, `ffi::close`,
`fs::` operations, and the `E-A120` audit finding names the ones it can see).

**S6.8** `core::clone(&v)` makes an owned copy of a `Vec`. Concurrency handles refuse `core::clone`;
only their explicit `clone_*` operations duplicate a handle, and those duplicate the reference to
one runtime object, not the object.

**S6.9** Refused by this section: use after a move (`E0700`), a second move (`E0701`), a read, write or re-borrow that conflicts with a live borrow (`E0702`, `E0704`, `E0705`), a reference that outlives its value (`E0703`, `E0707`), a read before assignment (`E0706`), and `core::clone` of a concurrency handle (`E0800`). The holes S6.6 states are the only programs with a reference to a dead value that a conforming implementation MAY accept; section 15 records a third that this implementation accepts and must not.

## 7. Modules

**S7.1** `module path;` declares a file as a module; `import path;` makes another module's `pub`
items visible, prefixed by the module's name. The prefix is the LAST segment of the path: `import
a.b;` makes an item `triple` reachable as `b::triple`, not `a::b::triple`. `import path as name;`
renames the prefix.

**S7.2** Resolution is normative and deliberately narrow. `import lib.util;` looks for, in this
order, `lib/util.ruu` and `lib/util/mod.ruu` in (a) the entry file's directory and (b) each
directory the project declares as a module root (`"modules"` in `ruu.json`, or `--module-root`),
nearest first. It MUST NOT look next to the importing file and MUST NOT search above the entry
directory. A name that resolves to two files is `E0402`, which names both; a name that resolves
nowhere is `E0401`, which lists every file it looked for.

**S7.3** One module may ship one file per backend or surface: `gfx.ruu` next to `gfx.ruu`,
`gfx.wasm.ruu`, `gfx.js.ruu` or `gfx.canvas.ruu`. `import gfx;` reads the variant for the backend
being built (or the surface it draws on, before the backend), falling back to `gfx.ruu`. `ruu run`,
`check` and `test` resolve as `interpreted`. A plain file beside a suffixed one is one module in two
variants; two files with the same suffix are still `E0402`.

**S7.4** Only `pub` items cross a module boundary; a private item is `E0404`, and that includes a
struct field, a method and an associated function. A method in a trait impl follows its trait and
needs no `pub` of its own. An import alias that is already used is `E0403`; an import that is not
allowed (aliasing a std namespace, for example) is `E0405`.

**S7.5** Imports are not transitive: a module sees its own items, its imports and nothing else. A
cycle links instead of hanging. The loader renames each module's items to a qualified name and hands
the checker one merged program, so after linking nothing in the pipeline knows that modules exist.

**S7.6** Modules that ship with the compiler (`import iter;`, `import kit;`, and the rest of
`compiler/stdruu/`) are found when no module of that name exists next to the program, so a program's
own `iter.ruu` wins.

**S7.7** Refused by this section: an import that resolves nowhere (`E0401`), two files that answer one import (`E0402`), an alias already in use (`E0403`), a private item crossing a module boundary (`E0404`), and an import that is not allowed (`E0405`).

## 8. Errors, contracts and traps

**S8.1** Two mechanisms are separate and MUST NOT be confused. A `Result<T, E>` or an `Option<T>` is
a value the program inspects and handles. A trap is a run-time failure that ends the program with
exit status 1; it cannot be caught, converted or ignored, and the only way to prevent one is a check
before the operation.

**S8.2** `?` propagates an `Err` or a `none` (S4.6). `core::unwrap` on an empty optional or a failed
`Result` traps (`[unwrap]`). There is no `try`/`catch` and no exception type.

**S8.3** Contracts are part of a function's signature: `require expr` before the body, `ensure expr`
after it, and `old(expr)` inside an `ensure` to name the value an expression had on entry. Inside
`ensure`, `result` names the return value; outside it, `result` is not a name (`E0100`), and `old()`
outside `ensure` is `E0305`. A failed contract traps with `[contract]`.

**S8.4** The trap kinds a conforming implementation can raise are `overflow`, `divzero`, `bounds`,
`contract`, `unwrap`, `cast`, `init`, `type`, `arith`, `stack`, `timeout`, `std`, `crypto`,
`extern`, `concurrency`, `gc`, `eval` and `internal`. `docs/ERRORS.md` lists the messages each one
is raised with. A trap message MUST carry the file, line and column of the failing operation.

**S8.5** A backend MUST reproduce the reference's traps, not replace them: the same kind, message
and location. A backend that cannot is refusing the program (`E-BACKEND`), which is the honest
alternative.

**S8.6** Refused by this section: any construct that catches a trap (none exists), `old()` outside an `ensure` clause (`E0305`), `result` outside an `ensure` clause (`E0100`), and a backend that cannot reproduce a trap exactly: it MUST refuse the program (`E-BACKEND`) rather than approximate it.

## 9. Concurrency

**S9.1** Concurrency uses real workers. The interpreter and the `js` backend use Node worker threads;
native `llvm` uses POSIX threads on Linux and macOS, Win32 threads on Windows and bionic pthreads on
Android (the Windows and Android builds are compile- and link-verified only, never run here).
Browser JavaScript and `wasm` refuse every concurrency operation by name. `atomic { }` (S4.8) is not
part of this model.

**S9.2** Every concurrency handle is opaque and move-only: `JoinInt64`, `SenderInt64`,
`ReceiverInt64`, `SenderString`, `ReceiverString`, `SenderBytes`, `ReceiverBytes`, `AtomicInt64`,
`AtomicBool`, `MutexInt64`, `FutureInt64`, `TaskInt64`. A handle cannot be constructed by hand,
cloned with `core::clone`, formatted, or smuggled through a container that copies; joining,
closing and awaiting consume it exactly once. `E0800` is the diagnostic for handle misuse.

**S9.3** The implemented operations are the ones `docs/CONCURRENCY.md` lists, gate by gate:
`spawn_int64`/`join_int64`; bounded channels of `int64`, `string` and `bytes` with
`send`/`recv`/`try_send`/`try_recv`/`clone_sender`/`close_sender`/`close_receiver` and
`spawn_sender_*`/`spawn_receiver_*`; `spawn_string`/`spawn_bytes` with owned payloads and `int64`
results; `atomic_int64`, `atomic_bool` with load/store/add/swap/compare-swap, all sequentially
consistent; `mutex_int64` with `mutex_update` and `mutex_try_update`. Channel capacity is 1 to
1048576. Disconnect is a trap, never a fabricated zero. Locks are not reentrant; a failing callback
poisons its mutex.

**S9.4** `async fn f(n: int64) -> int64` returns a `FutureInt64`; calling it runs nothing, and
`await` consumes the future and runs it. The gate is int64 in and out, `async fn main()` as the
entry point, `await` as a `let` initializer, a return value or a statement, and `concurrent::sleep_int64`
for a timer. Structured tasks add `start_int64`, `task_result` and `cancel_task`, with cancellation
at await and timer boundaries. Outside the gate the diagnostic is `E0800`; async methods, generics,
contracts, references, destructuring and `await` inside other expressions are refused. On `llvm`
and `wasm` an await runs on the calling thread with no scheduler, so side effects happen in the
order the awaits are written; `start_int64`/`task_result`/`cancel_task` are refused there
(`E-BACKEND`).

**S9.5** Not implemented, and not implied by what is: general `Send` payloads beyond the listed
ones, `Future<T>` for any other `T`, async channel and lock wakeups, weaker memory orderings, timed
locks, and recovery from a poisoned mutex. A worker is not a security sandbox: it inherits the
parent's filesystem and environment permissions.

**S9.6** Refused by this section: using a handle after it is consumed (`E0701`), cloning or formatting a handle (`E0800`), any async construct outside the gate in S9.4 (`E0800`), the structured task extension on `llvm` and `wasm` (`E-BACKEND`), every concurrency operation on `wasm` and the browser page (`E-BACKEND`), and a worker in a program that has module variables.

**S9.7** A module variable is initialised once per execution context: once for the program, and
afresh in each worker. A worker MUST NOT inherit the parent's modifications and the parent MUST NOT
see the worker's; async tasks inside one worker share that worker's variables. `docs/MODULE_VARS.md`
states the whole rule, and this clause is its concurrency half. A backend that cannot provide it MUST
refuse a program that combines a module variable with a worker, rather than sharing the variable:
`llvm` does, with `concurrent workers are refused in a program with module-level variables: a worker
starts with its own copy of them, a native thread would share them`. Verified on this tree: with
`var counter: int64 = 0;` set to 41 before `concurrent::spawn_int64`, the worker reads 0 and the
parent still reads 41 on the interpreter and on `js`.

## 10. The FFI boundary

**S10.1** `extern "C"` declares a function in a C library linked at build time. The allowed
parameter and return types are `bool`, `int8`..`int64`, `uint8`..`uint64`, `float32`, `float64`,
`string`, unit (return only), a callback, and a struct whose every field is a scalar; everything else
is `E0901` (`Vec`, `Result`, secrets, raw pointers, generics, nested aggregates). Three shapes widen
that list for the C side's own conventions: `cstr`, a parameter that crosses as one NUL-terminated
`const char*` instead of pointer plus length; `bytes(len)`, a parameter that crosses as one pointer
whose count the C side reads from the named integer parameter beside it; and `owned bytes(len)`, a
return that hands Ruu a C buffer together with the length the library wrote through an integer
out-parameter, which is the only shape that carries bytes containing a NUL (S10.4). An out parameter
is `&mut T` over any of those scalars and crosses as a C pointer of that width; the value the C side
wrote is copied back into the local the caller passed, widened to the program's own int64, float64 or
bool. The argument MUST be mutable (`E0901` on a shared `&T`), because foreign code writes through
it. A struct whose every field is a scalar crosses the same way and is copied back field by field; a
struct with an owned field is refused. The count parameter of `bytes(len)` and of `owned bytes(len)` MAY be any integer width, read or
written.

**S10.2** A `string` parameter crosses as two C arguments, `const char* ptr` and a byte length
(`int64_t` on 64-bit targets, `int32_t` on 32-bit ones). A `string` result is a NUL-terminated
`char*` the C side allocated with the C library's own allocator; Ruu adopts it and frees it with
`free()`. A NULL result traps (`[extern]`), and so does a bool that is not 0 or 1. The NUL
terminator is searched for with a cap (`RUU_C_STRLEN_CAP`, 64 MB by default), so a missing
terminator is a located trap rather than an unbounded read.

**S10.3** A callback parameter is a top-level `fn` with up to three scalar parameters returning a
scalar or unit, crossing as a plain C function pointer through a generated thunk; a callback string
arrives as a pointer and a length and is copied into an owned Ruu string before the callback runs.
Closures and method values cannot cross. A trap inside a callback ends the program.

**S10.4** Linking is explicit: `--link=<path>` names a static archive or object for the target,
repeatable, and nothing is searched for. A missing file, or an extern whose symbol no library and no
libc provides, is a located error (`E-BACKEND`, naming the symbol and the archive). The interpreter
does not refuse such a program at compile time: it traps at the call with `[extern]` ("extern "C"
functions need the native llvm backend; build with --backend=llvm --link=<library>"), and
`--backend=js` and `--backend=wasm` refuse it at build time with a located `E-BACKEND`, because
neither can call a C library.

**S10.5** `ffi::open`, `ffi::sym`, `ffi::call_i64` and `ffi::call_f64` reach a library chosen at run
time, with up to six arguments in the two integer or two float shapes. Nothing checks the symbol's
real signature: a wrong shape is undefined behaviour. The call MUST sit in an `unsafe` block
(`E0310`), and a build that runs under a capability policy MUST be granted `ffi` (`E-C001` names the
missing grant); a build with no policy at all is not gated by a grant. `extern "C"` is gated by the
same capability, and the interpreter cannot load a library at all: `ffi::open` answers
`Err(ffi::unsupported_backend)` there.

**S10.6** The host boundary (`extern "js"`, and the wasm host) is a second ABI with its own rules:
`bool`/`int32`/`uint32` are `i32`, `int64` is `i64`, `float64` is `f64`, a `string` is a pointer to
NUL-terminated UTF-8, and `bytes` is a pointer to a block laid out as a 64-bit little-endian length
followed by the data. A string or bytes value the host returns MUST be allocated with the module's
exported `ruu_alloc(n)`.

**S10.7** `ruu_alloc` is the runtime's own allocator, and its contract matters to a host or a C
caller: a returned pointer has a 16-byte header immediately before it, is 16-byte aligned, and its
storage is zeroed. The header records the size class, so the runtime frees a block without being
told its size, and a pointer that was not made by this allocator is handed to libc's `free`
instead. A caller MUST NOT write before the returned pointer, free it with libc's `free` on a
target where the runtime owns it, or keep it after the value is consumed. On native targets the
runtime allocates through libc, so a buffer from a C library is freed with `free()` normally.

**S10.8** Refused by this section: a parameter or return type outside S10.1 (`E0901`), a closure or method value crossing as a callback (`E0901`), a symbol no library defines (`E-BACKEND`, naming the symbol and the archive), a call to `extern "C"` from the interpreter (a `[extern]` trap at the call), and a C call from `js` or `wasm` (`E-BACKEND`). A `string` or `bytes` result the host allocated with anything other than `ruu_alloc` is not refused: it is undefined behaviour.

## 11. Execution environment and capabilities

**S11.1** A program's reach into the platform is declared and checked before it runs. Every `std`
native belongs to a capability: `fs.read`, `fs.write`, `io.stdin`, `io.stdout`, `os.env`,
`os.exit`, `os.args`, `time.clock`, `random`, `process.spawn`, `net.connect`, `ffi`. The check is
static, over every loaded source file, on `check`, `run`, `test` and `build`, for every backend.

**S11.2** A violation is `E-C001`, naming the package, the native, the capability and the file, line
and column of the first mention, and nothing runs or builds.

**S11.3** Grants come from `ruu.caps.json` in the project root, which lists the root program and each
package. With that file present, a package it does not list gets nothing; without it, nothing is
restricted (the check is opt-in). `--allow=<cap,...>` is a ceiling for the whole process and can
only narrow. `--allow=` grants nothing. An unknown capability, an unknown field or invalid JSON is a
usage error with exit status 2.

**S11.4** Four capabilities are denied by default on every backend, and a grant is needed for
each: `os::env` (`--cap=env`), `os::args` (`--cap=args`), starting a child program (`--cap=spawn`),
and the network (`net.connect` plus `--net-allow=<host>`). Without the grant the operation answers
`os::denied`, `process::denied` or a net error instead of running. On a built artifact the trap
says which grant the binary is missing ("this binary was built without the capability: rebuild with
`--cap=args`"). The Android build is the one place the grant is the default: its build policy
grants `os::env`, `os::args` and an open filesystem, because an app needs them to reach its own
directory and the wrapper's bridge files (`docs/ANDROID.md`).

**S11.5** `fs::` is confined to the working directory by default; `--fs-root=<dir>` moves the root,
`--fs-root=program` makes it the program's own directory, and `--fs-open` removes the confinement.

**S11.6** The capability check is a static allow-list, not a sandbox. Nothing is re-checked while the
program runs; `extern` and `unsafe` reach code the compiler cannot see; a package granted a
capability can lend it through its own public functions; and a worker inherits its parent's
permissions. `docs/CAPABILITIES.md` states the same limits, and `docs/SECURITY.md` says what the
model does and does not protect.

**S11.7** A program's exit status is its own; a trap is exit status 1 with the trap on stderr; a
refused program is exit status 1 with a diagnostic; a bad command line is exit status 2. stdout is
the program's output only, and diagnostics go to stderr.

**S11.8** Refused by this section: a native whose capability was not granted (`E-C001` at build, or `os::denied`, `process::denied`, `net::denied` at run time), a path outside the filesystem root (`fs::outside_root`), an unknown capability name or an invalid `ruu.caps.json` (a usage error, exit 2), and a grant above the process ceiling (`E-C001`).

## 12. Stability of this specification

**S12.1** A clause is *stable* when the behaviour it describes is tested, depended on by several
parts of the compiler and the standard library, and would only change deliberately. The stable set
is the table at the top of `docs/STABILITY.md`; the experimental set is the rest of that page, and
a program that relies on an experimental feature SHOULD have a fallback.

**S12.2** Experimental parts of this specification, named so that nobody reads them as promises:
concurrency (S9), cross-target native builds, `--backend=wasm --target=html`, `ruu site serve`,
scalar extern callbacks and module-level variables, `ruu fmt`, `ruu audit`, the language server,
cryptography in the browser page, and the memory reclamation described in S6.7.

**S12.3** `E0900` is the specification's own escape hatch: a construct the checker has no rule for
is refused, never accepted by accident. A program that hits `E0900` has found something this version
does not implement.

**S12.4** Version 1.0.0 makes no source-compatibility promise for later versions; before 1.0.0 a
minor bump could break source compatibility on purpose (`docs/RELEASING.md`).

## 13. Where each part is checked

| Clause | Pinned by |
|---|---|
| S2 lexical structure | `tests/docs_examples.test.js`, `tests/reserved_words.test.js`, `tests/fuzz_grammar.test.js` |
| S3 types and conversions | `tests/checker.test.js`, `tests/generics.test.js`, `tests/cast_reference_provenance.test.js`, `tests/decimal_overflow_native.test.js`, `tests/type_name_roundtrip.test.js` |
| S4 expressions | `tests/interpreter.test.js`, `tests/interp.test.js`, `tests/match_expr_return.test.js`, `tests/match_shadowing.test.js`, `tests/closures.test.js`, `tests/optional_chain.test.js`, `tests/optional_match.test.js`, `tests/destructure.test.js` |
| S5 declarations | `tests/checker.test.js`, `tests/traits.test.js`, `tests/struct_reference_provenance.test.js` |
| S6 ownership | `tests/ownership.test.js`, `tests/ownership_early_return.test.js`, `tests/closure_capture_scope.test.js`, `tests/fuzz_ownership.test.js`, `tools/fuzz_ownership.mjs` |
| S6.7 storage duration | `tests/vec_drop.test.js`, `tests/vec_drop_for.test.js`, `tests/vec_drop_params.test.js`, `tests/leak_zero.test.js`, `tools/leak-check.mjs` |
| S7 modules | `tests/modules.test.js`, `docs/REFERENCE.md` §13 (built and run by `tests/reference.test.js`) |
| S8 diagnostics and traps | `tests/frontend_codes.test.js`, `tests/frontend_diagnostics.test.js`, `tests/frontend_messages.test.js`, `tests/diagnostic_cascades.test.js`, `tests/stack_trap.test.js`, `tests/trap_relative_paths.test.js`, `docs/ERRORS.md` |
| S9 concurrency | `tests/concurrency_threads.test.js`, `tests/concurrency_payloads.test.js`, `tests/concurrency_payloads_native.test.js`, `tests/concurrency_bool_trylock.test.js`, `tests/concurrency_bool_native.test.js`, `docs/CONCURRENCY.md` |
| S10 FFI | `tests/c_abi.test.js`, `tests/ffi_dlopen.test.js`, `docs/C_ABI.md` |
| S11 capabilities | `tests/capabilities.test.js`, `tests/capabilities_host.test.js`, `docs/CAPABILITIES.md` |
| S12 stability | `docs/STABILITY.md`, `tests/frontend_codes.test.js` |
| cross-backend agreement | `node conformance/run.js`, `conformance/MATRIX.md` |

## 14. Every refusal, in one table

**S14.1** This section lists every diagnostic the compiler can report, what it refuses, and what to
do about it. The table is generated from the compiler's own code registry and from the advice data in
`tools/error-advice.mjs` by `tools/gen-spec-errors.mjs`, and `tests/spec_errors.test.js` fails when it
stops matching, so a code cannot exist in the compiler and be missing here.

<!-- BEGIN GENERATED: node tools/gen-spec-errors.mjs -->

| Code | What it refuses | What to do |
| --- | --- | --- |
| `E0100` | unknown name, variant, associated function, or standard library path | Check the spelling and the scope: an item from another module needs `import` and the module prefix (`util::add`), and a standard function needs its module (`string::trim`, not `trim`). |
| `E0101` | unknown type, trait, or struct name | Name a type that is declared in this file or imported: a struct, enum, trait or primitive type. |
| `E0102` | declaration already exists in this scope, module, or impl | Two items share a name in one scope: rename one, or move it into a module. |
| `E0103` | a type alias refers to itself | A type alias cannot be defined in terms of itself; write the type out, or use a struct. |
| `E0104` | a struct contains itself by value | A struct stored by value cannot contain itself: its size would be infinite. Hold the field behind `?` (an optional), `Vec` or a `&` reference, which each store it behind a pointer. |
| `E0200` | type mismatch | There are no implicit conversions: make both sides the same type, or write the conversion with `as` where the value comes from a variable. |
| `E0201` | operand or literal type is wrong for the operator | One operand has the wrong type for the operator: read the two types in the message and convert the side that is wrong (`as` for numbers, `&` to borrow). |
| `E0202` | cannot infer a type; annotate it | Annotate the binding or the parameter: `let x: int64 = ...`, or a function signature, so the type is decided by the code rather than guessed. |
| `E0203` | 'let' without an initial value | `let` needs a value: write `let x = <expr>;`, or `var x: T;` if you meant an uninitialised mutable local. |
| `E0204` | function can reach its end without returning a value | Every path through the function has to return: add `return ...;` at the end, or make the last expression the value. |
| `E0205` | 'if' without 'else' has no value | An `if` used as a value needs both arms: add `else { ... }`, or make the `if` a statement by dropping its value. |
| `E0206` | 'break' or 'continue' outside a loop | `break` and `continue` belong inside `while`, `loop` or `for`; move the statement into the loop or remove it. |
| `E0207` | explicit conversion is not allowed between these types | That conversion is not one of the allowed ones: convert through a type that is (integer to `decimal` to `money`), or read the value as the type you need. |
| `E0208` | no such field, element, or member on this type | The field, element or method does not exist on that type: check the name against the struct, enum or trait definition, including its `pub` visibility. |
| `E0209` | index has the wrong type | An index is an unsigned integer: declare the index `uint64` (`var i: uint64 = 0;`) or convert it with `as uint64`. |
| `E0210` | integer literal does not fit the type | The literal does not fit the type the context expects: change the literal, widen the type (`let n: int64 = 300;`), or write the conversion with `as` from a variable. |
| `E0211` | division on decimals or money needs an explicit rounding rule | Division on `decimal` or `money` has to name its rounding: write `div_round(a, b, scale, mode)` with one of `down`, `up`, `floor`, `ceil`, `half_up`, `half_down`, `half_even`. |
| `E0212` | pattern does not match the value being matched | The pattern describes a different shape than the value: match the fields, variants or arity the value actually has. |
| `E0213` | non-exhaustive match | The `match` leaves a case out: add the missing arm, or a `_ => { ... }` arm if the remaining cases share one answer. |
| `E0214` | value cannot be iterated | `for` needs a range, an array, a `Vec` or an iterator: iterate `0..n` over the length, or collect the values into a `Vec` first. |
| `E0215` | struct literal is missing fields | The struct literal is missing a field: name every field the struct declares, or build it through a function that fills the rest. |
| `E0216` | wrong number of arguments | The call passes the wrong number of arguments: count the parameters in the declaration, including `&self` when you call a method as a function. |
| `E0217` | value is not callable | The value is not a function, closure or method: check the name, and call it with `()` if you meant to call it. |
| `E0218` | constant index is out of bounds | The index is past the end of the array: use an index the array has, or a `Vec` with `get`, which returns an optional. |
| `E0219` | pattern takes a different number of values apart than the initialiser provides | The pattern takes a different number of values than the initialiser gives: match the tuple or struct arity, or use `..` where it is allowed. |
| `E0220` | trait implementation is missing a method the trait declares | The impl has to implement every method the trait declares: add the missing one, or give the trait a default body. |
| `E0221` | trait method signature does not match the trait | The impl signature has to match the trait exactly: same parameter types, same return type, same `&self` or `&mut self`. |
| `E0222` | method is not declared by the trait being implemented | A method the trait does not declare cannot live in its impl: move it to a plain `impl Type { ... }` block. |
| `E0223` | impl target must be a struct, enum, or primitive type | `impl` targets a struct, enum or primitive: to add methods to a generic, implement them on the type it instantiates. |
| `E0224` | 'Self' used outside an impl block | `Self` is only a name inside an `impl` block: write the type name, or move the function into the impl. |
| `E0225` | type or trait has no such method | The method is not defined for that type: check the spelling, and that the type or trait it comes from is imported. |
| `E0226` | associated function called as a method | That is an associated function, not a method: call it as `Type::name(...)` instead of `value.name(...)`. |
| `E0227` | assignment where a value is expected, such as a condition | An assignment is a statement, not a value: compute the value first, then assign it, and give the condition a comparison. |
| `E0228` | binding is declared and never used | The binding is never read: use it, prefix it with `_` (`let _x = ...`) to say it is on purpose, or delete it. |
| `E0229` | expression statement has no effect | The expression has no effect on its own: assign it, return it, or delete the statement. |
| `E0230` | type does not implement a trait bound | The type argument has to implement the trait the bound names: implement the trait for it, or use a type that already does. |
| `E0231` | cannot infer type arguments; annotate the type | Annotate the type arguments: `Vec::<int64>::new()` or a typed binding, so the instantiation is decided by the code. |
| `E0232` | wrong number of type arguments | The type takes a different number of type arguments: count them in the declaration. |
| `E0233` | too many generic instantiations (a generic type may be instantiating itself) | A generic is instantiating itself without end: break the cycle with a concrete type at one level. |
| `E0234` | impl with type parameters must target a generic struct or enum | An impl with type parameters has to target a generic struct or enum: drop the parameters, or make the target generic. |
| `E0235` | a Result value is thrown away, so its failure would be silent | A `Result` is being dropped, so a failure would be silent: handle it with `?`, `match`, or say it is deliberate with `let _ = ...`. |
| `E0236` | a condition is fixed by the source, so the body never runs or always runs | The condition cannot change, so one arm is dead: delete the branch, or say in a comment why it is there; a value that came back from a call, a parameter and a mutable binding never reach this check. |
| `E0237` | struct field default value is not a constant literal | A field default has to be a value the declaration can supply on its own: write a literal (`0`, `""`, `false`, `none`, `-1`), and build anything computed in a function that returns the struct instead. |
| `E0238` | a generic struct cannot have a field default | A generic struct cannot carry a default, because its field types are only known once it is instantiated: name the field in the literal, or give the concrete type a non-generic constructor that fills it. |
| `E0239` | parameter default value is not a constant literal | A parameter default has to be a value the declaration can supply on its own: write a literal (`0`, `""`, `false`, `none`), and compute anything else inside the function. |
| `E0240` | a named argument does not name a parameter | A named argument has to name a parameter the function declares: check the spelling against the declaration, or pass the value by position. |
| `E0241` | named and positional arguments cannot be resolved together | Positional arguments come first and each parameter is given once: move the positional values to the front, or name every argument after the first named one. |
| `E0242` | a trait method and its implementation disagree about a parameter name | A trait and the implementation of its method must use the same parameter names, because a caller that holds the trait writes the name the trait declares: rename one side to match the other. |
| `E0243` | a trait method and its implementation disagree about a parameter default | A trait and the implementation of its method must declare the same default for a parameter, because a caller that holds the trait fills in the trait's default and a caller holding the concrete type fills in the implementation's: give both the same value, or neither. |
| `E0244` | an associated constant value is not a constant literal | An associated constant belongs to the type, so its value is fixed while the program is compiled: give it a literal (`const N: int32 = 4;`), and if the value is computed at run time make it an ordinary constant or a function instead. |
| `E0245` | a comptime constant could not be evaluated while the program was compiled | A comptime constant is computed while the program is compiled, so it can only use what is available then: pure computation over values and other constants. Reading a file, the clock, the program's arguments or the network happens at run time, so move that work into the program or make the value an ordinary constant. The refusal is decided by the capability table (`fs.read`, `fs.write`, `time.clock`, `os.args`, `net.connect`, `random`, `process.spawn`, `ffi`) and reported at the call, including a call inside a helper function: a build must be a function of its sources, and a value that came from outside them makes two builds of the same sources differ. |
| `E0246` | an associated constant cannot be declared on an impl with type parameters | An associated constant is written once for the type, and an impl with type parameters stands for many types at once, so there is no single value to give: write the constant on a concrete type, or give the generic type a parameter that carries the value. |
| `E0247` | Eq cannot be implemented for a primitive type | Equality on a primitive is its value, and arithmetic and every collection in the language are built on it: a program that could make two equal int64s compare unequal would not be giving a type its own meaning, it would be breaking the meaning the type already has. Implement Eq on a struct or an enum, whose equality is a rule the type author owns - a normalised complex number, a money value, a string compared without case. A primitive already has ==. |
| `E0300` | cannot mutate or borrow through a shared reference | A `&T` cannot be mutated through: take `&mut T`, or make the binding a mutable place with `var`. |
| `E0301` | values containing 'secret' cannot be compared with '==' | `secret` values are compared with `crypto::secret_eq`, not `==`, so the comparison takes the same time whatever the values are. |
| `E0303` | values containing 'secret' cannot be converted to a string | A `secret` cannot become a string: keep it a `secret`, and reveal it only inside `unsafe` with `crypto::reveal` when that is the point. |
| `E0304` | not an assignable place | Only a place can be assigned or borrowed mutably: bind the value with `let`/`var` first, then assign to the binding. |
| `E0305` | old() used outside an 'ensure' clause | `old(...)` only means something inside an `ensure` clause: move it there, or keep the previous value in a local. |
| `E0310` | foreign C function called outside an 'unsafe' block | Wrap the call in `unsafe { ... }`: calling C is the author's promise, so the language asks for it in writing. |
| `E0311` | only 'secret' values can be shielded | Only a `secret` can be shielded: drop `shield` for ordinary values, which are copied normally. |
| `E0312` | a shielded value cannot be copied | A shielded value cannot be copied: borrow it (`&s`), or pass the binding itself. |
| `E0313` | a shielded value cannot be passed by value | A shielded value cannot be passed by value: change the parameter to `&secret`, or reveal it where it is used. |
| `E0400` | the source cannot be tokenized or parsed: lexical or syntax error, in any file | The parser stopped at the position in the message: read the token it names, check the line above for an unclosed `{`, `(` or `"`, and remember that `seal`, `ref` and `where` are reserved and have no meaning yet. |
| `E0401` | cannot find or read a module file | The import names a file that is not there: check the path against the resolution rule (the entry file's directory, then the module roots in `ruu.json`), and that the file ends in `.ruu`. |
| `E0402` | two files resolve to the same module import | Two files answer the same import: keep one, or rename one so the module name is unambiguous. |
| `E0403` | import alias already used in this module | Two imports want the same alias: rename one with `import x as y;`. |
| `E0404` | item is private to its module | The item is private: mark it `pub` in the module that declares it, or move the code that uses it. |
| `E0405` | import is not allowed or not resolvable | That import is not allowed or does not resolve: import a module file or a standard module, and drop the alias if it names a standard namespace. |
| `E0410` | cannot infer a closure parameter type; annotate it | Annotate the closure parameter: `\|a: int64\| ...`. |
| `E0500` | '?' or core::unwrap needs an optional value | `?` and `core::unwrap` need an optional or a `Result`: unwrap the value you have, or use `??` if you meant a fallback. |
| `E0501` | '?' needs the enclosing function to return an optional | The enclosing function has to return an optional or a `Result` for `?` to return from: change the return type, or handle the value with `match` or `??`. |
| `E0601` | trait object method takes self by value; declare it with &self | A trait method used through a trait object takes `&self` or `&mut self`: change the declaration to a reference. |
| `E0602` | a primitive cannot be a trait object by value; take a reference instead | A primitive cannot be a trait object by value: take `&dyn Trait` instead. |
| `E0700` | value used after it was moved | The value was moved already: borrow it (`&x`) where you pass it, or make a copy with `core::clone` for a `Vec`. |
| `E0701` | value moved twice | The value is moved twice: move it once, or pass a reference; a handle that is consumed (`join`, `close`) cannot be used again. |
| `E0702` | value read, written, or borrowed while it is borrowed | A borrow is still live: end the borrow before reading or writing the place (a borrow ends at its last use), or copy the value you need. |
| `E0703` | reference would outlive what it points to (local, temporary, or module var) | The reference would outlive the value: return the value itself, or take the reference as a parameter so the caller owns the value. |
| `E0704` | moving out of a borrowed place | A borrowed place cannot be moved out of: clone it, or restructure so the owner moves. |
| `E0705` | assigning to a borrowed place | A borrowed place cannot be assigned: end the borrow first, then assign. |
| `E0706` | value may be read before it is assigned | The value may be read before it is assigned: give it an initial value at the declaration, or assign on every path. |
| `E0707` | a reference outlives the value it borrows | The reference outlives the value it borrows: move the value out of the block with it, or keep the reference inside the block. |
| `E0708` | a borrowed parameter is kept past the call | A borrowed parameter belongs to the caller, so it cannot be kept: take it by value if the function stores or returns it, or copy the bytes with a clone. |
| `E0709` | borrowed is not allowed on this parameter | `borrowed` is a promise that the callee only reads the value: drop `mut`, pass a move type by value or as `&T`, and use it only on a Ruu function parameter (an extern parameter is already the caller's). |
| `E0710` | element write cannot prove it owns the value it replaces | A `Vec` element store replaces the block the slot already holds, and the compiler could not prove the slot owns it: store into a vector this function built with `Vec::new()` or `Vec::from([...])`, index it and `push` into it without borrowing it, handing it to a call or binding it to a second name - and `push` a value rather than overwriting a slot you already filled. |
| `E0800` | concurrency handle misuse, or an unsupported construct in an async function | A concurrency handle is move-only and consumed once (`join`, `close`, `await`): pass it by value, do not clone or format it, and check the async gate in docs/CONCURRENCY.md. |
| `E0801` | library collections cannot be built with a struct literal | A library collection is built with its constructor (`Vec::new()`, `Vec::from([...])`), not a struct literal. |
| `E0900` | construct not supported by the checker yet | This version does not implement that construct: `docs/SPEC.md` S3.10 and S12.3 list what is refused, and each has a shape that works instead. |
| `E0901` | extern "C" parameter or return type is not allowed by the C ABI | A C boundary type has to be a scalar, a `string`, a callback, or a struct of scalars: pass the rest as a pointer and a length, or copy the fields you need. |
| `E-A000` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-A100` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-A101` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-A102` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-A103` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-A104` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-A105` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-A110` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-A120` | a code from the command line, the audit or the package layer | An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof. |
| `E-C001` | a code from the command line, the audit or the package layer | A capability is missing: add the named capability to `ruu.caps.json` for that package, or pass `--allow=<capability>`. |
| `E-D001` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D002` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D003` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D004` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D005` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D006` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D007` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D008` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D009` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D100` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D101` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D110` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-D111` | a code from the command line, the audit or the package layer | The problem is in the project's dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract. |
| `E-REFUSED` | a code from the command line, the audit or the package layer | The command line asked for something the tool refuses: the message names the flag and the alternative, so change the flag rather than the program. |

<!-- END GENERATED -->

**S14.2** Eight of the refusals a person meets first, each with the smallest program that provokes
it and the diagnostic it prints. The rest of the table above is generated; these are here because a
reader who has just met a code wants a program to compare theirs against. Every one of them is run by
`tests/docs_examples.test.js`, which fails if the program stops being refused or the diagnostic
changes.

```ruu-fail
fn main() {
  print(to_string(nope));
}
```

```text
2:19: error[E0100]: unknown name 'nope'; define it with `fn nope(...)`, import the module that provides it, or check the spelling
   |
 2 |   print(to_string(nope));
   |                   ^
```

```ruu-fail
fn main() {
  let a: int8 = 128;
  print(to_string(a));
}
```

```text
2:17: error[E0210]: literal 128 does not fit in int8 (-128..127)
   |
 2 |   let a: int8 = 128;
   |                 ^
```

```ruu-fail
fn main() {
  let a: decimal = 1.0d;
  let b = a / a;
  print(to_string(b));
}
```

```text
3:13: error[E0211]: '/' on decimal needs an explicit rounding rule; use div_round(a, b, scale, mode)
   |
 3 |   let b = a / a;
   |             ^
```

```ruu-fail
fn main() {
  let b = true;
  match b {
    true => { print("yes"); }
  }
}
```

```text
3:3: error[E0213]: non-exhaustive match on bool
   |
 3 |   match b {
   |   ^
```

```ruu-fail
fn main() {
  let s = crypto::secret_from_bytes(crypto::utf8("k"));
  if s == s { print("same"); }
}
```

```text
3:8: error[E0301]: values containing a 'secret' cannot be compared with '=='; use crypto::secret_eq
   |
 3 |   if s == s { print("same"); }
   |        ^
```

```ruu-fail
fn main() {
  let v: Vec<int64> = Vec::from([1, 2]);
  let w = v;
  print(to_string(v.len()));
}
```

```text
4:19: error[E0700]: 'v' was moved and cannot be used here
   |
 4 |   print(to_string(v.len()));
   |                   ^
```

```ruu-fail
fn main() {
  let v: Vec<int64> = Vec::from([1]);
  let a = v;
  let b = v;
  print(to_string(a.len()));
}
```

```text
4:11: error[E0701]: 'v' was already moved
   |
 4 |   let b = v;
   |           ^
```

`docs/ERRORS.md` is the same data in the form a person wants with a code already in hand: the full
message text, the emit site, and the trap kinds.

## 15. Where this specification and the implementation disagree

**S15.1** Calling something a divergence needs a standard, and this document has three, in this
order. A backend that ACCEPTS a well-formed program and then behaves differently from the reference
interpreter is a defect in that backend, because S1.4 makes the interpreter the definition and S8.5
forbids replacing its traps. A program that no clause allows and the implementation accepts is a
defect in the implementation. A backend that REFUSES a well-formed program with a located
`E-BACKEND` is permitted by S1.4 and is not a divergence at all, however inconvenient the refusal
is. Each row below names the clause or the document that establishes the intent, so a reader can
check the claim rather than take it.

### Defects: the implementation does what the clauses forbid

| What happens | Established by | Which side is defective |
|---|---|---|

### Permitted differences: two backends accept different programs, and that is the rule

| What happens | Established by |
|---|---|
| The structured task extension (`start_int64`, `task_result`, `cancel_task`) runs on the interpreter and `js` and is refused on `llvm` and `wasm` | S9.4 makes the refusal permitted and the interpreter's behaviour the reference |
| A trait object over an enum builds on the interpreter and `js` and is refused on `llvm` and `wasm` | S5.6 allows the construct; S1.4 allows a backend to refuse a well-formed program with a located `E-BACKEND` |
| `const B: int64 = A + 1;` where `A` is another `const` prints on the interpreter and `js` and is refused on `llvm` with `E-BACKEND` | S1.4 again: the refusal is permitted. Run here. It is a portability gap, not a divergence, and the open question below is whether it should stay permitted |

### Open questions: the language has not decided, and a document that pretended otherwise would be inventing a rule

**S15.2** Each of these is a place where two behaviours exist and no clause picks one. They are not
defects, because a defect needs a standard, and writing one of them into this page as a rule is a
language decision rather than a documentation decision.

- **Whether every backend must accept a `const` initialised from another `const`.** S5.7 makes a
  `const` a compile-time constant, which reads as though naming another constant is allowed, but
  S1.4 lets `llvm` refuse. Deciding it either way changes S1.4's scope for every construct, so it
  is one decision and not a patch to `llvm`.
- **What a module variable means to a worker.** Decided, and written down in `docs/MODULE_VARS.md`
  and in S9.7: initialised afresh per worker, the parent's modifications not inherited, and a
  backend that cannot provide that refuses the program. It is listed here only because it was
  briefly recorded as a divergence in this document, which was wrong: the rule is stated, the
  interpreter and `js` follow it, and `llvm` refuses such programs with
  `E-BACKEND: concurrent workers are refused in a program with module-level variables`.

**S15.3** A divergence that is not in this section is a defect in this document. Adding a row is a
normative act: it names the standard the behaviour is measured against, and the fix follows.

## 16. Conformance

**S16.1** An implementation conforms to this specification for Ruu 1.0.0 if it accepts exactly the
programs the front end accepts (S1.3), runs them with the observable behaviour S1.5 defines, refuses
the rest with the codes section 14 lists, and reproduces the reference's traps exactly (S8.5).

**S16.2** The reference implementation is the interpreter in this tree. A compiled backend MAY refuse
a well-formed program with a located `E-BACKEND` and MUST NOT accept one and then differ from the
reference. The four backends this tree ships are the `interpreted` one, `js`, `llvm` and `wasm`; the
cross-backend comparison is `conformance/run.js` and its recorded run is `conformance/MATRIX.md`.

**S16.3** A test that skips because a toolchain is missing is not a passing conformance run. The
gates that need zig say so when they skip, and a release check has to be run where they do not.
