// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// reflect: read-only facts about a value that the program already holds. Nothing here
// changes a value, reads a field by a name chosen at run time, or finds a type by name.
//
//   reflect::variant_name(e)   string   the name of the variant an enum value holds
//   reflect::field_names(s)    Vec<string>   the field names of a struct value, in declaration order
//
// `Color::Blue(3)` gives "Blue", `Color::Red` gives "Red", and a Result gives "Ok" or "Err".
// The argument must be an enum value; anything else is std::bad_arg. The compiled backends
// decide it from the static type, so a non-enum argument is refused at build time there.

import { BadArg, safe } from './values.js';

export function register(reg) {
  reg.define('reflect::field_names', 1, safe((v) => {
    const names = v && typeof v === 'object' && v.$s && reg.structFields ? reg.structFields(v.$s) : null;
    if (!names) throw new BadArg('std::bad_arg', 'reflect::field_names needs a struct value');
    return { $vec: names.slice() };
  }));
  // The interpreter has no static field types at the call site, so this refuses by name rather
  // than inventing a type string. The llvm and wasm backends decide it from the checked type.
  reg.define('reflect::field_types', 1, safe((v) => {
    const x = v && typeof v === 'object' && v.$s && reg.structFieldTypes ? reg.structFieldTypes(v.$s) : null;
    if (!Array.isArray(x)) throw new BadArg('std::bad_arg', 'reflect::field_types needs a struct value');
    return { $vec: x.slice() };
  }));
  reg.define('reflect::variant_name', 1, safe((v) => {
    if (v && typeof v === 'object' && v.$e && typeof v.tag === 'string') return v.tag;
    throw new BadArg('std::bad_arg', 'reflect::variant_name needs an enum value');
  }));
}
