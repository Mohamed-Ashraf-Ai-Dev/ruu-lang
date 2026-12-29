// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The standard library registry.
//
// Contract with the compiler (the same one std/vec.js uses for `Vec`):
//
//   MODULES              an array of module specifiers, relative to this file.
//   module.register(reg) every module exports this and calls
//                        reg.define(name, arity, fn) once per function.
//
// `name` is the qualified name a Ruu program writes, e.g. 'math::abs_int'.
// `arity` is the exact number of arguments. `fn` receives the evaluated
// arguments as interpreter values (see std/values.js) and returns an
// interpreter value.
//
// `createRegistry()` returns the object handed to every register():
//
//   reg.define(name, arity, fn)  register one function (duplicate names throw)
//   reg.get(name)                {name, arity, fn} or undefined
//   reg.has(name) / reg.names()  membership / sorted names
//   reg.arity(name)              the declared arity
//   reg.call(name, args)         run a function; returns Err('std::arity') when
//                                the argument count is wrong instead of throwing
//   reg.out(text) / reg.err(text)  write to the registry's streams
//   reg.readStdin(all)           read a line (all=false) or the rest (all=true)
//   reg.fsRoot                   the filesystem root, or null
//   reg.now()                    the clock, in milliseconds since the epoch
//   reg.args / reg.env(name)     the program's arguments, and an environment variable or undefined
//
// A registry can be created with its own streams and clock, which is how the
// tests check io, filesystem and time without touching the real ones.

import * as core from './core.js';
import * as sdl from './sdl.js';
import * as collections from './collections.js';
import * as math from './math.js';
import * as string from './string.js';
import * as io from './io.js';
import * as filesystem from './filesystem.js';
import * as time from './time.js';
import * as json from './json.js';
import * as binary from './binary.js';
import * as testing from './testing.js';
import * as os from './os.js';
import * as processMod from './process.js';
import * as ffi from './ffi.js';
import * as network from './network.js';
import * as image from './image.js';
import * as text from './text.js';
import * as sqlite from './sqlite.js';
import * as zip from './zip.js';
import * as regex from './regex.js';
import * as reflect from './reflect.js';
import * as wasm from './wasm.js';
import * as float from './float.js';
import * as path from './path.js';
import * as rand from './rand.js';
import { readFileSync } from 'node:fs';
import { err, nulRefusal } from './values.js';

export const MODULES = Object.freeze([
  './core.js',
  './collections.js',
  './math.js',
  './string.js',
  './io.js',
  './filesystem.js',
  './time.js',
  './json.js',
  './binary.js',
  './testing.js',
  './os.js',
  './process.js',
  './ffi.js',
  './network.js',
  './image.js',
  './text.js',
  './sqlite.js',
  './zip.js',
  './sdl.js',
  './regex.js',
  './reflect.js',
  './float.js',
  './path.js',
  './rand.js',
  './wasm.js',
]);

const LOADED = [core, collections, math, string, io, filesystem, time, json, binary, testing, os, processMod, ffi, network, image, text, sqlite, zip, regex, reflect, wasm, float, path, rand, sdl ];

function stdinReader() {
  // Only used when the registry is not given a reader: read the process's stdin
  // synchronously, one line at a time.
  let rest = null;
  return (all) => {
    if (rest === null) {
      try {
        rest = readFileSync(0, 'utf8');
      } catch {
        rest = '';
      }
    }
    // stdin is a door like any other: the bytes came from outside, so a NUL in them is data the
    // program must decide about, not a string. The check sits OUTSIDE the try and runs on EVERY
    // call: inside the try, the refusal was caught and became an empty read, and reading stdin
    // again after a refusal would find end-of-file and succeed - both of them the confusion
    // between "the bytes hold a NUL" and "there were no bytes" that the rule exists to prevent.
    if (rest.includes('\0')) nulRefusal('stdin', 'read it as bytes with fs::read_bytes');
    if (all) {
      const out = rest;
      rest = '';
      return out;
    }
    if (rest === '') return null;
    const at = rest.indexOf('\n');
    if (at < 0) {
      const line = rest;
      rest = '';
      return line;
    }
    const line = rest.slice(0, at + 1);
    rest = rest.slice(at + 1);
    return line;
  };
}

export function createRegistry(options = {}) {
  const state = {
    out: options.out ?? ((s) => process.stdout.write(s)),
    err: options.err ?? ((s) => process.stderr.write(s)),
    readStdin: options.readStdin ?? stdinReader(),
    fsRoot: options.fsRoot ? options.fsRoot : null,
    netAllow: options.netAllow ? options.netAllow : [],
    structFields: null,
    structFieldTypes: null,
    caps: options.caps ? options.caps : [],
    now: options.now ?? (() => BigInt(Date.now())),
    args: options.args ?? [],
    env: options.env ?? ((name) => process.env[name]),
  };
  const defs = new Map();

  const reg = {
    define(name, arity, fn) {
      if (typeof name !== 'string' || !name.includes('::')) {
        throw new TypeError(`standard library name must look like "module::function", got ${String(name)}`);
      }
      if (!Number.isInteger(arity) || arity < 0) {
        throw new TypeError(`arity of ${name} must be a non-negative integer`);
      }
      if (typeof fn !== 'function') throw new TypeError(`implementation of ${name} must be a function`);
      if (defs.has(name)) throw new TypeError(`duplicate standard library function ${name}`);
      defs.set(name, { name, arity, fn });
      return reg;
    },
    get(name) { return defs.get(name); },
    has(name) { return defs.has(name); },
    names() { return [...defs.keys()].sort(); },
    arity(name) { const d = defs.get(name); return d ? d.arity : -1; },
    call(name, args) {
      const d = defs.get(name);
      if (!d) return err('std::unknown', `no standard library function named ${name}`);
      const list = args ?? [];
      if (list.length !== d.arity) {
        return err('std::arity', `${name} takes ${d.arity} argument(s), got ${list.length}`);
      }
      return d.fn(...list);
    },
    out(text) { state.out(text); },
    err(text) { state.err(text); },
    readStdin(all = false) { return state.readStdin(all); },
    setOut(fn) { state.out = fn; },
    setErr(fn) { state.err = fn; },
    get fsRoot() { return state.fsRoot; },
    set fsRoot(v) { state.fsRoot = v; },
    get netAllow() { return state.netAllow; },
    set netAllow(v) { state.netAllow = v; },
    get caps() { return state.caps; },
    set caps(v) { state.caps = v; },
    get structFields() { return state.structFields; },
    get structFieldTypes() { return state.structFieldTypes; },
    set structFieldTypes(v) { state.structFieldTypes = v; },
    set structFields(v) { state.structFields = v; },
    now() { return state.now(); },
    get args() { return state.args; },
    set args(v) { state.args = [...v]; },
    env(name) { return state.env(name); },
    signatures: null, // filled in by std/signatures.js when the compiler asks
  };

  for (const mod of LOADED) mod.register(reg);
  return reg;
}

// The table the interpreter dispatches on: name -> (args) => value.
// Built once for the default registry, which writes to stdout/stderr and reads
// the process's stdin.
export function implTable(reg = createRegistry()) {
  const table = Object.create(null);
  for (const name of reg.names()) table[name] = (args) => reg.call(name, args);
  return table;
}

export const STD_IMPL = implTable();
