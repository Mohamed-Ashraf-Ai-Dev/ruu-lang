// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The diagnostic code registry: every E-code the front end can report, in one place.
//
// The numbers are grouped by band so a reader can tell at a glance what kind of problem
// it is, and `tests/frontend_codes.test.js` fails when the compiler emits a code that is
// not declared here or a code here is never emitted. Adding a diagnostic means adding its
// number and one line of meaning in the same change.
//
// Bands:
//   E01xx  names: unknown or duplicate declarations, type names, aliases
//   E02xx  types and expressions: mismatch, inference, calls, patterns, generics, traits
//   E03xx  mutability, borrowing rules, 'secret' and 'unsafe'
//   E04xx  parsing, modules, imports and visibility (E0400 is the parse stage, which the
//          numbers predate: it has always been the parser's code, and docs publish it)
//   E05xx  optionals ('?', core::unwrap)
//   E06xx  trait objects
//   E07xx  ownership, borrows and definite assignment
//   E08xx  concurrency and library collections
//   E09xx  unsupported constructs and the C ABI

export const BANDS = [
  { from: 'E0100', to: 'E0199', title: 'names and declarations' },
  { from: 'E0200', to: 'E0299', title: 'types, expressions, calls, patterns, traits' },
  { from: 'E0300', to: 'E0399', title: 'mutability, secret values, unsafe' },
  { from: 'E0400', to: 'E0499', title: 'parsing, modules, imports, visibility' },
  { from: 'E0500', to: 'E0599', title: 'optionals' },
  { from: 'E0600', to: 'E0699', title: 'trait objects' },
  { from: 'E0700', to: 'E0799', title: 'ownership, borrows, definite assignment' },
  { from: 'E0800', to: 'E0899', title: 'concurrency and library collections' },
  { from: 'E0900', to: 'E0999', title: 'unsupported constructs, C ABI' },
];

export const CODES = {
  E0100: 'unknown name, variant, associated function, or standard library path',
  E0101: 'unknown type, trait, or struct name',
  E0102: 'declaration already exists in this scope, module, or impl',
  E0103: 'a type alias refers to itself',
  E0104: 'a struct contains itself by value',

  E0200: 'type mismatch',
  E0201: 'operand or literal type is wrong for the operator',
  E0202: 'cannot infer a type; annotate it',
  E0203: "'let' without an initial value",
  E0204: 'function can reach its end without returning a value',
  E0205: "'if' without 'else' has no value",
  E0206: "'break' or 'continue' outside a loop",
  E0207: 'explicit conversion is not allowed between these types',
  E0208: 'no such field, element, or member on this type',
  E0209: 'index has the wrong type',
  E0210: 'integer literal does not fit the type',
  E0211: 'division on decimals or money needs an explicit rounding rule',
  E0212: 'pattern does not match the value being matched',
  E0213: 'non-exhaustive match',
  E0214: 'value cannot be iterated',
  E0215: 'struct literal is missing fields',
  E0216: 'wrong number of arguments',
  E0217: 'value is not callable',
  E0218: 'constant index is out of bounds',
  E0219: 'pattern takes a different number of values apart than the initialiser provides',
  E0220: "trait implementation is missing a method the trait declares",
  E0221: 'trait method signature does not match the trait',
  E0222: 'method is not declared by the trait being implemented',
  E0223: 'impl target must be a struct, enum, or primitive type',
  E0224: "'Self' used outside an impl block",
  E0225: 'type or trait has no such method',
  E0226: 'associated function called as a method',
  E0227: 'assignment where a value is expected, such as a condition',
  E0228: "binding is declared and never used",
  E0229: 'expression statement has no effect',
  E0230: 'type does not implement a trait bound',
  E0231: 'cannot infer type arguments; annotate the type',
  E0232: 'wrong number of type arguments',
  E0233: 'too many generic instantiations (a generic type may be instantiating itself)',
  E0234: 'impl with type parameters must target a generic struct or enum',
  E0235: 'a Result value is thrown away, so its failure would be silent',
  E0236: 'a condition is fixed by the source, so the body never runs or always runs',
  E0237: 'struct field default value is not a constant literal',
  E0238: 'a generic struct cannot have a field default',
  E0239: 'parameter default value is not a constant literal',
  E0240: 'a named argument does not name a parameter',
  E0241: 'named and positional arguments cannot be resolved together',
  E0242: 'a trait method and its implementation disagree about a parameter name',
  E0243: 'a trait method and its implementation disagree about a parameter default',
  E0244: 'an associated constant value is not a constant literal',
  E0245: 'a comptime constant could not be evaluated while the program was compiled',
  E0246: 'an associated constant cannot be declared on an impl with type parameters',
  E0247: 'Eq cannot be implemented for a primitive type',

  E0300: 'cannot mutate or borrow through a shared reference',
  E0301: "values containing 'secret' cannot be compared with '=='",
  E0303: "values containing 'secret' cannot be converted to a string",
  E0304: 'not an assignable place',
  E0305: "old() used outside an 'ensure' clause",
  E0310: "foreign C function called outside an 'unsafe' block",
  E0311: "only 'secret' values can be shielded",
  E0312: 'a shielded value cannot be copied',
  E0313: 'a shielded value cannot be passed by value',

  E0400: 'the source cannot be tokenized or parsed: lexical or syntax error, in any file',
  E0401: 'cannot find or read a module file',
  E0402: 'two files resolve to the same module import',
  E0403: 'import alias already used in this module',
  E0404: 'item is private to its module',
  E0405: 'import is not allowed or not resolvable',
  E0410: 'cannot infer a closure parameter type; annotate it',

  E0500: "'?' or core::unwrap needs an optional value",
  E0501: "'?' needs the enclosing function to return an optional",

  E0601: 'trait object method takes self by value; declare it with &self',
  E0602: 'a primitive cannot be a trait object by value; take a reference instead',

  E0700: 'value used after it was moved',
  E0701: 'value moved twice',
  E0702: 'value read, written, or borrowed while it is borrowed',
  E0703: 'reference would outlive what it points to (local, temporary, or module var)',
  E0704: 'moving out of a borrowed place',
  E0705: 'assigning to a borrowed place',
  E0706: 'value may be read before it is assigned',
  E0707: 'a reference outlives the value it borrows',
  E0708: 'a borrowed parameter is kept past the call',
  E0709: 'borrowed is not allowed on this parameter',
  E0710: 'element write cannot prove it owns the value it replaces',

  E0800: 'concurrency handle misuse, or an unsupported construct in an async function',
  E0801: 'library collections cannot be built with a struct literal',

  E0900: 'construct not supported by the checker yet',
  E0901: 'extern "C" parameter or return type is not allowed by the C ABI',
};

// The band a code belongs to, or null for a number outside every band.
export function bandOf(code) {
  for (const b of BANDS) if (code >= b.from && code <= b.to) return b;
  return null;
}

export function describe(code) {
  return CODES[code] ?? null;
}
