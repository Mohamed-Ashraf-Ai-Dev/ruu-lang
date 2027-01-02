// What to do about each diagnostic, in one sentence, for docs/ERRORS.md.
//
// The message tells a reader what went wrong; this tells them what to change. It is data rather than
// prose in the generator so that a code without advice is a build failure rather than a gap nobody
// notices: tools/gen-errors.mjs throws when a code it finds has no entry here and no family default.
//
// Rules for an entry: say the fix, not the rule; name the construct to write; one sentence.

export const ADVICE = {
  // names and declarations
  E0100: 'Check the spelling and the scope: an item from another module needs `import` and the module prefix (`util::add`), and a standard function needs its module (`string::trim`, not `trim`).',
  E0101: 'Name a type that is declared in this file or imported: a struct, enum, trait or primitive type.',
  E0102: 'Two items share a name in one scope: rename one, or move it into a module.',
  E0103: 'A type alias cannot be defined in terms of itself; write the type out, or use a struct.',
  E0104: 'A struct stored by value cannot contain itself: its size would be infinite. Hold the field behind `?` (an optional), `Vec` or a `&` reference, which each store it behind a pointer.',

  // types, expressions, calls, patterns, traits
  E0200: 'There are no implicit conversions: make both sides the same type, or write the conversion with `as` where the value comes from a variable.',
  E0201: 'One operand has the wrong type for the operator: read the two types in the message and convert the side that is wrong (`as` for numbers, `&` to borrow).',
  E0202: 'Annotate the binding or the parameter: `let x: int64 = ...`, or a function signature, so the type is decided by the code rather than guessed.',
  E0203: '`let` needs a value: write `let x = <expr>;`, or `var x: T;` if you meant an uninitialised mutable local.',
  E0204: 'Every path through the function has to return: add `return ...;` at the end, or make the last expression the value.',
  E0205: 'An `if` used as a value needs both arms: add `else { ... }`, or make the `if` a statement by dropping its value.',
  E0206: '`break` and `continue` belong inside `while`, `loop` or `for`; move the statement into the loop or remove it.',
  E0207: 'That conversion is not one of the allowed ones: convert through a type that is (integer to `decimal` to `money`), or read the value as the type you need.',
  E0208: 'The field, element or method does not exist on that type: check the name against the struct, enum or trait definition, including its `pub` visibility.',
  E0209: 'An index is an unsigned integer: declare the index `uint64` (`var i: uint64 = 0;`) or convert it with `as uint64`.',
  E0210: 'The literal does not fit the type the context expects: change the literal, widen the type (`let n: int64 = 300;`), or write the conversion with `as` from a variable.',
  E0211: 'Division on `decimal` or `money` has to name its rounding: write `div_round(a, b, scale, mode)` with one of `down`, `up`, `floor`, `ceil`, `half_up`, `half_down`, `half_even`.',
  E0212: 'The pattern describes a different shape than the value: match the fields, variants or arity the value actually has.',
  E0213: 'The `match` leaves a case out: add the missing arm, or a `_ => { ... }` arm if the remaining cases share one answer.',
  E0214: '`for` needs a range, an array, a `Vec` or an iterator: iterate `0..n` over the length, or collect the values into a `Vec` first.',
  E0215: 'The struct literal is missing a field: name every field the struct declares, or build it through a function that fills the rest.',
  E0216: 'The call passes the wrong number of arguments: count the parameters in the declaration, including `&self` when you call a method as a function.',
  E0217: 'The value is not a function, closure or method: check the name, and call it with `()` if you meant to call it.',
  E0218: 'The index is past the end of the array: use an index the array has, or a `Vec` with `get`, which returns an optional.',
  E0219: 'The pattern takes a different number of values than the initialiser gives: match the tuple or struct arity, or use `..` where it is allowed.',
  E0220: 'The impl has to implement every method the trait declares: add the missing one, or give the trait a default body.',
  E0221: 'The impl signature has to match the trait exactly: same parameter types, same return type, same `&self` or `&mut self`.',
  E0222: 'A method the trait does not declare cannot live in its impl: move it to a plain `impl Type { ... }` block.',
  E0223: '`impl` targets a struct, enum or primitive: to add methods to a generic, implement them on the type it instantiates.',
  E0224: '`Self` is only a name inside an `impl` block: write the type name, or move the function into the impl.',
  E0225: 'The method is not defined for that type: check the spelling, and that the type or trait it comes from is imported.',
  E0226: 'That is an associated function, not a method: call it as `Type::name(...)` instead of `value.name(...)`.',
  E0227: 'An assignment is a statement, not a value: compute the value first, then assign it, and give the condition a comparison.',
  E0228: 'The binding is never read: use it, prefix it with `_` (`let _x = ...`) to say it is on purpose, or delete it.',
  E0229: 'The expression has no effect on its own: assign it, return it, or delete the statement.',
  E0230: 'The type argument has to implement the trait the bound names: implement the trait for it, or use a type that already does.',
  E0231: 'Annotate the type arguments: `Vec::<int64>::new()` or a typed binding, so the instantiation is decided by the code.',
  E0232: 'The type takes a different number of type arguments: count them in the declaration.',
  E0233: 'A generic is instantiating itself without end: break the cycle with a concrete type at one level.',
  E0234: 'An impl with type parameters has to target a generic struct or enum: drop the parameters, or make the target generic.',
  E0235: 'A `Result` is being dropped, so a failure would be silent: handle it with `?`, `match`, or say it is deliberate with `let _ = ...`.',
  E0236: 'The condition cannot change, so one arm is dead: delete the branch, or say in a comment why it is there; a value that came back from a call, a parameter and a mutable binding never reach this check.',
  E0237: 'A field default has to be a value the declaration can supply on its own: write a literal (`0`, `""`, `false`, `none`, `-1`), and build anything computed in a function that returns the struct instead.',
  E0238: 'A generic struct cannot carry a default, because its field types are only known once it is instantiated: name the field in the literal, or give the concrete type a non-generic constructor that fills it.',
  E0239: 'A parameter default has to be a value the declaration can supply on its own: write a literal (`0`, `""`, `false`, `none`), and compute anything else inside the function.',
  E0240: 'A named argument has to name a parameter the function declares: check the spelling against the declaration, or pass the value by position.',
  E0241: 'Positional arguments come first and each parameter is given once: move the positional values to the front, or name every argument after the first named one.',
  E0242: 'A trait and the implementation of its method must use the same parameter names, because a caller that holds the trait writes the name the trait declares: rename one side to match the other.',
  E0243: "A trait and the implementation of its method must declare the same default for a parameter, because a caller that holds the trait fills in the trait's default and a caller holding the concrete type fills in the implementation's: give both the same value, or neither.",
  E0244: "An associated constant belongs to the type, so its value is fixed while the program is compiled: give it a literal (`const N: int32 = 4;`), and if the value is computed at run time make it an ordinary constant or a function instead.",
  E0246: "An associated constant is written once for the type, and an impl with type parameters stands for many types at once, so there is no single value to give: write the constant on a concrete type, or give the generic type a parameter that carries the value.",
  E0247: "Equality on a primitive is its value, and arithmetic and every collection in the language are built on it: a program that could make two equal int64s compare unequal would not be giving a type its own meaning, it would be breaking the meaning the type already has. Implement Eq on a struct or an enum, whose equality is a rule the type author owns - a normalised complex number, a money value, a string compared without case. A primitive already has ==.",
  E0245: "A comptime constant is computed while the program is compiled, so it can only use what is available then: pure computation over values and other constants. Reading a file, the clock, the program's arguments or the network happens at run time, so move that work into the program or make the value an ordinary constant. The refusal is decided by the capability table (`fs.read`, `fs.write`, `time.clock`, `os.args`, `net.connect`, `random`, `process.spawn`, `ffi`) and reported at the call, including a call inside a helper function: a build must be a function of its sources, and a value that came from outside them makes two builds of the same sources differ.",

  // mutability, secret values, unsafe
  E0300: 'A `&T` cannot be mutated through: take `&mut T`, or make the binding a mutable place with `var`.',
  E0301: '`secret` values are compared with `crypto::secret_eq`, not `==`, so the comparison takes the same time whatever the values are.',
  E0303: 'A `secret` cannot become a string: keep it a `secret`, and reveal it only inside `unsafe` with `crypto::reveal` when that is the point.',
  E0304: 'Only a place can be assigned or borrowed mutably: bind the value with `let`/`var` first, then assign to the binding.',
  E0305: '`old(...)` only means something inside an `ensure` clause: move it there, or keep the previous value in a local.',
  E0310: 'Wrap the call in `unsafe { ... }`: calling C is the author\'s promise, so the language asks for it in writing.',
  E0311: 'Only a `secret` can be shielded: drop `shield` for ordinary values, which are copied normally.',
  E0312: 'A shielded value cannot be copied: borrow it (`&s`), or pass the binding itself.',
  E0313: 'A shielded value cannot be passed by value: change the parameter to `&secret`, or reveal it where it is used.',
  E0312: 'A shielded value cannot be copied: borrow it (`&s`), or pass the binding itself.',

  // parsing, modules, imports, visibility
  E0400: 'The parser stopped at the position in the message: read the token it names, check the line above for an unclosed `{`, `(` or `"`, and remember that `seal`, `ref` and `where` are reserved and have no meaning yet.',
  E0401: 'The import names a file that is not there: check the path against the resolution rule (the entry file\'s directory, then the module roots in `ruu.json`), and that the file ends in `.ruu`.',
  E0402: 'Two files answer the same import: keep one, or rename one so the module name is unambiguous.',
  E0403: 'Two imports want the same alias: rename one with `import x as y;`.',
  E0404: 'The item is private: mark it `pub` in the module that declares it, or move the code that uses it.',
  E0405: 'That import is not allowed or does not resolve: import a module file or a standard module, and drop the alias if it names a standard namespace.',
  E0410: 'Annotate the closure parameter: `|a: int64| ...`.',

  // optionals
  E0500: '`?` and `core::unwrap` need an optional or a `Result`: unwrap the value you have, or use `??` if you meant a fallback.',
  E0501: 'The enclosing function has to return an optional or a `Result` for `?` to return from: change the return type, or handle the value with `match` or `??`.',

  // trait objects
  E0601: 'A trait method used through a trait object takes `&self` or `&mut self`: change the declaration to a reference.',
  E0602: 'A primitive cannot be a trait object by value: take `&dyn Trait` instead.',

  // ownership, borrows, definite assignment
  E0700: 'The value was moved already: borrow it (`&x`) where you pass it, or make a copy with `core::clone` for a `Vec`.',
  E0701: 'The value is moved twice: move it once, or pass a reference; a handle that is consumed (`join`, `close`) cannot be used again.',
  E0702: 'A borrow is still live: end the borrow before reading or writing the place (a borrow ends at its last use), or copy the value you need.',
  E0703: 'The reference would outlive the value: return the value itself, or take the reference as a parameter so the caller owns the value.',
  E0704: 'A borrowed place cannot be moved out of: clone it, or restructure so the owner moves.',
  E0705: 'A borrowed place cannot be assigned: end the borrow first, then assign.',
  E0706: 'The value may be read before it is assigned: give it an initial value at the declaration, or assign on every path.',
  E0707: 'The reference outlives the value it borrows: move the value out of the block with it, or keep the reference inside the block.',
  E0708: 'A borrowed parameter belongs to the caller, so it cannot be kept: take it by value if the function stores or returns it, or copy the bytes with a clone.',
  E0709: '`borrowed` is a promise that the callee only reads the value: drop `mut`, pass a move type by value or as `&T`, and use it only on a Ruu function parameter (an extern parameter is already the caller\'s).',

  // concurrency and library collections
  E0710: 'A `Vec` element store replaces the block the slot already holds, and the compiler could not prove the slot owns it: store into a vector this function built with `Vec::new()` or `Vec::from([...])`, index it and `push` into it without borrowing it, handing it to a call or binding it to a second name - and `push` a value rather than overwriting a slot you already filled.',
  E0800: 'A concurrency handle is move-only and consumed once (`join`, `close`, `await`): pass it by value, do not clone or format it, and check the async gate in docs/CONCURRENCY.md.',
  E0801: 'A library collection is built with its constructor (`Vec::new()`, `Vec::from([...])`), not a struct literal.',

  'E-REFUSED': 'The command line asked for something the tool refuses: the message names the flag and the alternative, so change the flag rather than the program.',

  // unsupported constructs, C ABI
  E0900: 'This version does not implement that construct: `docs/SPEC.md` S3.10 and S12.3 list what is refused, and each has a shape that works instead.',
  E0901: 'A C boundary type has to be a scalar, a `string`, a callback, or a struct of scalars: pass the rest as a pointer and a length, or copy the fields you need.',
};

// Defaults for the families whose codes are generated elsewhere (audit, dependencies, the command
// line). A code in one of these families is answered by its family unless ADVICE has its own entry.
export const FAMILY = {
  'E-A': 'An audit finding, not a compile error: change the construct the finding names, or record why it stays. `ruu audit` is a set of heuristics, not a proof.',
  'E-B': 'This backend cannot compile that construct: build with `--backend=interpreted` or `--backend=js`, or replace it with one `docs/BACKENDS.md` lists for this backend.',
  'E-C': 'A capability is missing: add the named capability to `ruu.caps.json` for that package, or pass `--allow=<capability>`.',
  'E-D': 'The problem is in the project\'s dependencies, not the program: run `ruu verify`, fix `ruu.lock` or `ruu.json` as the message says, and `docs/PACKAGES.md` has the contract.',
  'E-M': 'The command needs an entry point: add `fn main() { }`, or run `ruu check` if you only want to type-check.',
  'E-P': 'Fix the project file or the dependency as the message says; `docs/PACKAGES.md` has the whole contract.',
};

export function adviceFor(code) {
  if (ADVICE[code]) return ADVICE[code];
  const family = Object.keys(FAMILY).find((p) => code.startsWith(p));
  return family ? FAMILY[family] : null;
}
