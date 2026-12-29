// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The small prelude of types that standard-library signatures refer to.
//
// These are ordinary Ruu declarations. The compiler is expected to check them
// once, before the program, so a program can name `Result`, `StdError` and the
// JSON tree without importing anything. They add no runtime behaviour of their
// own: the library builds the same shapes the interpreter already uses for
// structs and enums.
//
// Keep this file in step with std/signatures.js; tests/stdlib_registry.test.js
// checks that every type named there is declared here.

export const PRELUDE = `// Ruu prelude: types used by the standard library signatures.
struct StdError {
  code: string,
  message: string,
}

enum Result<T> { Ok(T), Err(StdError) }

enum JsonValue {
  Null,
  Bool(bool),
  Int(int64),
  Float(float64),
  Str(string),
  Arr(JsonArray),
  Obj(JsonObject),
}

struct JsonArray {
  items: Vec<JsonValue>,
}

struct JsonObject {
  keys: Vec<string>,
  vals: Vec<JsonValue>,
}

struct Map {
  keys: Vec<string>,
  values: Vec<int64>,
}

struct StrMap {
  keys: Vec<string>,
  values: Vec<string>,
}

struct StrSet {
  items: Vec<string>,
}

// The operator traits. Declared here so an impl names a trait the compiler knows without an import,
// the way Result and StdError are known without one. The method is what the operator means:
// a + b is a.add(b).
pub trait Add {
  fn add(self, o: Self) -> Self;
}

pub trait Sub {
  fn sub(self, o: Self) -> Self;
}

// Division returns Self like the others: what a zero divisor means is the implementing type's
// contract, and a type that cannot answer it must trap with a position rather than return a sentinel.
pub trait Div {
  fn div(self, o: Self) -> Self;
}

// Remainder carries the same contract as division: a zero divisor is the type's own answer, and a
// type that cannot answer it must trap with a position rather than return a sentinel.
pub trait Rem {
  fn rem(self, o: Self) -> Self;
}

// Multiplication. A matrix times a matrix, a money amount times a rate, a complex number times a
// complex number: each has its own rule and the operator means the method.
pub trait Mul {
  fn mul(self, o: Self) -> Self;
}

// Equality, for a type whose equality is its own rule: a complex number kept normalised, a money type
// that rounds to the cent, a string compared without case. The operator means the method, so a == b
// is a.eq(b) and a != b is its negation - != is never a second method, so a type cannot be given two
// ways to disagree with itself. The method must answer for EVERY pair of values of the type: an
// equality that can trap is unusable in a match arm, and a match arm is half of why this exists.
pub trait Eq {
  fn eq(self, o: Self) -> bool;
}

// A total order on a type, for the library functions that sort and search: cmp returns a negative
// number when self comes before o, zero when they are equal in that order, and a positive number
// when it comes after. It must answer for every pair of values, and it must be consistent - a
// comparator that answers differently for the same pair makes a sort's result arbitrary.
pub trait Ord {
  fn cmp(&self, o: Self) -> int64;
}
`;

export default PRELUDE;
