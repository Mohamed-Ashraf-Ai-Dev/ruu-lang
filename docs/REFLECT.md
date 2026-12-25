# Reflection

Two primitives read facts about a value the program already holds. Neither changes anything, reads a
field by a name chosen at run time, or finds a type by name.

- `reflect::field_names(s)` - the field names of a struct value, in declaration order.
- `reflect::field_types(s)` - the static type of each field, in the same order.

`field_types` is decided from the checked type, so it says what the struct declares rather than what
a value happens to hold: a `?int64` field reports `?int64`. The llvm and wasm backends have it; the
interpreter and the js runtime have no static field types and refuse by name
(`std::bad_arg: reflect::field_types is not in the interpreter yet`).

**The limit that matters for tools:** a nested struct reports its own name (`WeatherArgs`), not its
fields, so a schema built on this pair describes FLAT parameter structs only. A nested parameter
struct needs a recursive descriptor, which is a bigger builtin and is not in this one.

This is what a tool description can be derived from instead of written beside the function: the
handler takes the struct, the schema is read from the same struct's type, and the checker is what
keeps them the same thing.
