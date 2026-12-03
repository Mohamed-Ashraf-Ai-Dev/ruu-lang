// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The prelude: the handful of types the standard library's signatures name, declared once
// before the program so a program can write `Result<T>` or `JsonValue` without importing
// anything.
//
// std/ is optional. When std/prelude.js is missing the prelude is empty and everything
// else still works. A file that is there but cannot be loaded or parsed is reported, not
// swallowed: compiling without the prelude turns a broken install into confusing
// "unknown type" errors far from the cause.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from '../parser/parser.js';

// Loads the prelude from `url`. Returns { items, problem }: a missing file is not a
// problem (std/ is optional), while a file that exists but fails to load or parse is one,
// with the real error in the message.
export async function loadPrelude(url = new URL('../../std/prelude.js', import.meta.url)) {
  const path = fileURLToPath(url);
  if (!existsSync(path)) return { items: [], problem: null };
  let mod;
  try {
    mod = await import(url.href);
  } catch (e) {
    return { items: [], problem: `std/prelude.js is present but could not be loaded: ${e?.message ?? e}` };
  }
  if (typeof mod.PRELUDE !== 'string') {
    return { items: [], problem: 'std/prelude.js is present but does not export a PRELUDE string' };
  }
  try {
    return { items: parse(mod.PRELUDE).items, problem: null };
  } catch (e) {
    return { items: [], problem: `the prelude in std/prelude.js does not parse: ${e?.message ?? e}` };
  }
}

const loaded = await loadPrelude();
const items = loaded.items;

// Set when std/prelude.js is present but broken. The checker reports it once, the first
// time it checks a program, so the message lands in the process that does the work (the
// command line runs its work in a worker, which would otherwise print it twice) and never
// on commands that do not need the prelude at all.
export const PRELUDE_PROBLEM = loaded.problem;
export const PRELUDE_ITEMS = items;

function declaredNames(program) {
  const names = new Set();
  for (const it of program.items ?? []) if (it.name) names.add(it.name);
  return names;
}

export function withPrelude(program) {
  if (!items.length) return program;
  const own = declaredNames(program);
  const keep = items.filter((it) => !it.name || !own.has(it.name));
  if (!keep.length) return program;
  return { ...program, items: [...keep, ...program.items] };
}
