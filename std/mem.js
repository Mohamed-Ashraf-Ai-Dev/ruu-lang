// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// mem: what the program itself is holding.
//
// `mem::live_bytes()` is the bytes the program holds right now, allocated minus freed. It is not
// peak RSS: a freed block stays on the allocator's free list and the process keeps its slack, so a
// program that frees everything can still show a rising footprint, while this number goes back
// down. A program that frees what it allocates ends where it started, which is the shape a leak
// gate needs.
//
// The interpreter runs on the host's garbage collector, so there is no allocated-minus-freed here
// to report. It answers -1, meaning unknown, and never 0, which would read as "used nothing". The
// llvm and wasm backends answer with the real counter.
import { safe } from './values.js';

export function register(reg) {
  reg.define('mem::live_bytes', 0, safe(() => -1n));
}
