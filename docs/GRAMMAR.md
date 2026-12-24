# Ruu grammar (implemented subset)

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

This file describes only what `compiler/parser/parser.js` accepts today.

```ebnf
program    = item*
item       = ['pub'] ( module | import | fn | struct | enum | trait | impl | alias | const )
module     = 'module' path ';'            import = 'import' path ['as' ident] ';'
fn         = ['async'] 'fn' ident [generics] '(' params ')' ['->' type]   (params may start with self, mut self, &self, &mut self inside impl/trait)
param      = ['borrowed'] ['mut'] ident ':' type
             { 'require' expr | 'ensure' expr } ( block | ';' in traits )
struct     = 'struct' ident [generics] '{' { field | 'invariant' expr } '}'
field      = ['pub'] ident ':' type ['=' literal]
enum       = 'enum' ident [generics] '{' variant { ',' variant } '}'
trait      = 'trait' ident '{' fn-signature* '}'
impl       = 'impl' [generics] [type 'for'] type '{' fn* '}'
type       = ident ['<' type,+ '>'] | '?' type | '&' ['mut'] type | '[' type [';' int] ']'
           | '(' type,* ')' | 'fn' '(' type,* ')' ['->' type]
stmt       = let | var | return | break | continue | while | loop | for | assert | verify | expr ';'
expr       = assignment > range > binary > cast('as') > unary > postfix > primary
primary    = literal | path | struct-literal | '(' expr ')' | tuple | array | block | closure
           | if | match | 'unsafe' block | 'atomic' block | 'old' '(' expr ')'
postfix    = call | index | '.' field | '?.' field [call] | '?' (try)
pattern    = '_' | literal | range | binding | Variant ['(' pattern,* ')'] | tuple | pattern '|' pattern
arm        = pattern ['if' expr] '=>' expr
```

A match arm may carry a guard, `pattern if expr`, and the guard is evaluated only after the
pattern matches, so it can read the names the pattern bound.

Operator precedence, loosest to tightest: assignment, range, `??`, `||`, `&&`, equality,
comparison, `|`, `^`, `&`, shifts, `+ -`, `* / %`, `as`, unary, postfix.

Literals: ints (BigInt, decimal / `0x` / `0b` / `_` separators), floats (with an optional
exponent), decimals (`19.99d`, kept as text so they never pass through a float), strings with
`\n \r \t \0 \\ \" \'` and `\u{...}` plus `{expr}` interpolation holes (`{{` and `}}` write a
literal brace), `true`, `false`, `none`. Comments: `//` and nested `/* */`.

A program that uses both:

```ruu
enum Shape { Circle(int64), Square(int64) }

fn main() {
  let n = 3;
  print("n is {n}, doubled {n * 2}");
  let s = Shape::Circle(4);
  match s {
    Shape::Circle(r) if r > 3 => { print("big {r}"); }
    Shape::Circle(r) => { print("small {r}"); }
    Shape::Square(r) => { print("square {r}"); }
  }
}
```

```text
n is 3, doubled 6
big 4
```

The guard here reads `r`, which its own pattern bound. That runs on the interpreter and on the
`js` backend, which prints the same thing.

Parsed and implemented: `shield`, closures, `?`, `?.`, `atomic`, `unsafe`, `assert`,
`verify`, `require`, `ensure`, `rule`, `old`, `invariant`, `module` and `import` (resolved by the
module loader before checking).

Parsed and refused: async features outside the int64 gate (see CONCURRENCY.md), and `seal`
(E0400 from the parser).

## Closures, optionals and results (implemented)

- A closure is `|a: int32, b: int32| expr` or a block body. It has a function type
  (`fn(int32) -> int32`), can be stored, passed and returned, and captures the enclosing
  variables by reference.
- `?` unwraps an optional and returns `none` from the enclosing function, or unwraps a
  `Result` and returns its `Err`.
- `?.` reads a field of an optional, or calls a method on it when a call follows (`p?.get()`),
  and gives `none` when the optional is `none`; a `none` receiver skips the call and its
  arguments.
- `??` supplies a fallback for a `none`.

```ruu
struct Point { x: int32, y: int32 }

fn half(x: int32) -> ?int32 {
  if x % 2 != 0 { return none; }
  return x / 2;
}

fn quarter(x: int32) -> ?int32 {
  return half(half(x)?)?;
}

fn origin() -> ?Point { return none; }

fn main() {
  print(to_string(quarter(16) ?? -1));   // 4
  print(to_string(quarter(3) ?? -1));    // -1
  print(to_string(origin()?.x ?? -1));   // -1
  let add = |a: int32, b: int32| a + b;
  print(to_string(add(2, 3)));           // 5
}
```


## Named arguments (implemented)

- An argument may be written `ident = expr`, naming the parameter it fills:
  `greet(greeting = "sabah", name = "mona")`. Named arguments may come in any order after the
  positional ones; a positional argument may not follow a named one. The parser emits the form
  without resolving it - it has no signature - and the checker matches the names against the
  callee's parameters, filling any defaulted parameter the call leaves out.
- A name that is not a parameter is an error (E0240) that names the word and the nearest parameter;
  a repeated name or a positional argument after a named one is E0241.

## Methods and traits (implemented)

- `impl Type { ... }` for user structs, enums and the built-in `Vec<T>`.
  Inside, `Self` names the type (in types, struct literals and `Self::Variant` /
  `Self::assoc_fn`).
- Methods take `self` (by value, copied), `&self`, `&mut self` or `mut self`.
  `x.m(args)` auto-borrows; `&mut self` methods need a mutable place (E0300 / E0304).
  `Type::m(&x, args)` also works.
- `trait Name { fn sig(...) -> T; }` and `impl Name for Type { ... }`. The impl must provide
  exactly the trait's methods with identical signatures (E0220, E0221, E0222).
- A trait method may have a default body; an `impl` that omits it inherits the default and can
  override it. A method may have its own type parameters (`fn pair<T>(&self, x: T, y: T)`).
- A trait is a bound (`impl<T: Trait> ...`) and a type (`&dyn Trait`, `&mut dyn Trait`), with
  dispatch through the vtable. Bounds are satisfied by an `impl` block, including
  `impl Trait for int32` and friends.
- Not supported: generic traits (`trait Box<T>`), async methods.

## Generics (implemented, by monomorphization)

- Generic functions, structs, enums and `impl<T> Type<T>` blocks, with `T: Trait + Other` bounds.
- Every distinct list of type arguments gets its own concrete copy (`Pair<int32,string>`), checked
  like ordinary code. Consequences: a generic function that is never used is not type-checked
  beyond its syntax; an operation the type argument does not support (`a + b` on `bool`) is
  reported at the instantiation; the same body error can be reported once per instance.
- Type arguments are inferred from the arguments (literals follow the other arguments), from
  the expected type (`let x: Opt<int32> = Opt::Nothing;`), or given explicitly
  (`id::<int64>(7)`, `Pair::<int8, int8> { a: 1, b: 2 }`). E0231 when none of these fixes them.
- Bounds are checked when an instance is created (E0230). A failed instance is dropped, so it
  cannot produce follow-on errors. `impl<T: Bound> Type<T>` provides its methods only where the
  bound holds.
- Instantiation is capped (E0233) so runaway polymorphic recursion terminates.
- Not supported: generic traits, where-clauses, associated types, const generics.

## Reserved words

These words cannot be used as names for variables, functions, fields, types or parameters:

`let var const fn return if else while for in loop break continue match struct enum trait
impl module import pub true false none async await unsafe shield seal rule require ensure
invariant assert verify atomic old extern move ref mut as where type dyn`

A reserved word is still allowed after `::` (`testing::require` is a call). `ref`, `seal` and
`where` are reserved for later and have no meaning yet, as do the tokens `@`, `#` and `...`.
Using one gives an error such as `expected identifier, found 'seal' ('seal' is a reserved word
and cannot be used as a name)`. Anywhere else, the error says the same thing in the same way: `unexpected keyword 'seal' ('seal'
is reserved for later and has no meaning yet)`, or `expected ';', found '@' ('@' is reserved for later
and has no meaning yet)`.
