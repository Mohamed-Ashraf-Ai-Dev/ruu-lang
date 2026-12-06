# Macros

A macro is a compile-time rewrite. It runs on the token stream before the parser, so every backend
(interpreter, js, llvm, wasm) sees ordinary code and needs no support of its own.

```ruu
macro unless(cond, body) { if !cond { body } }

fn main() {
  let x = 1;
  unless!(x > 3, { print("small"); });
}
```

```text
small
```

## Defining

`macro name(p1, p2, ...) { tokens }` at the top level of a file. The definition is removed from the
program. A macro may be used anywhere in the same file, before or after its definition. Macros are
file-local: `import` does not bring a module's macros in (a design limit of this first version).
The body is not checked until it is used; each use is checked as ordinary code.

A parameter is a plain name. `name: kind` is accepted: `ident`, `ty`, `block` and `stmts` paste
the argument as written, any other kind (or none) means an expression.

An `ident` parameter is also replaced after `.` and `::` and before `::`, so it can name a
field, a method, a function or a module: `macro get(f: ident, o) { o.f }` makes `get!(x, p)` read
`p.x`, and `macro callp(f: ident, v) { math::f(v) }` makes `callp!(abs_int, -3)` call
`math::abs_int(-3)`, which returns a `Result<int64>` (`Ok(3)` here). The argument there must be
one name (anything else is an error at the use). The same holds after `?.`. An `ident` parameter
is replaced even when a field or method of that name exists (`macro get(f: ident, o) { o.f }`
with `get!(x, p)` reads `p.x`, not a field called `f`); rename the parameter if you meant the
literal member. Parameters of other kinds
are never replaced in those positions, and no parameter is replaced as a struct field key
(`P { x: x }` keeps its key); a name there is left as written.

## Using

`name!(arg1, arg2)`. Arguments are split at commas outside brackets, and a use inside another
macro's argument, a macro's own body, or the `{...}` hole of a string is expanded too. An
expansion that keeps going (a macro that uses itself) stops with `expands too deeply` after 64
levels.

- In an expression, the use becomes `({ body })`, a block whose last expression is the value:
  `macro double(x) { x * 2 }` gives `double!(a + 1)` the value `(a + 1) * 2`.
- A use that stands alone as a statement (`name!(...);`) is pasted in as statements, with no
  extra block. That is what lets a macro body contain `break`, `continue` and `return` that act
  on the surrounding loop or function. In an expression position those would sit inside a block
  expression, which the js backend compiles as a function, so keep them to statement uses.

An argument that is an expression is wrapped in parentheses when pasted, so it cannot regroup:
`double!(a + b)` is `(a + b) * 2`. A single-token argument is pasted bare.

## Hygiene

A name the body binds itself (`let`, `var`, `for`, a closure parameter, or a tuple `let`) is renamed
on every use (`t` becomes `t__m7`), so it cannot capture or be captured by a name in an argument.
`swap!(t, u)` works although the macro's own temporary is called `t`:

```ruu
macro swap(a, b) { let t = a; a = b; b = t; }
```

Names the body only reads (functions, constants, types, a field after `.` or a path after `::`)
are left alone and resolve where the macro is used. That is the one place hygiene is partial: a
macro that calls a function `helper` finds whatever `helper` is at the use site. Names bound by
`match` arm patterns are not renamed (they are limited to their arm, but the checker's rule that
an arm binding may not shadow an outer local applies, so pick uncommon names).

## Errors

Errors in the expansion point at the use (`name!(` position), because every pasted body token takes
that position; tokens that came from your own arguments keep theirs. Wrong argument count,
two macros of one name, a parameter that is not a name and an unclosed bracket are reported as
parse errors at the definition or the use.

## What it does not do

No macros that define functions, structs or other items; no repetition (`$(...)*`), no pattern
arms, no import or export of macros, no procedural macros that run Ruu code, no expansion in
`ruu fmt` output (the formatter works on the written tokens and leaves macros as they are).
