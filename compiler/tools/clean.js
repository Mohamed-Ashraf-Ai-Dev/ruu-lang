// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `ruu clean`: remove what a build leaves behind.
//
// The only things a build writes are the artifact directories: `build/` from
// `ruu build`, and `.ruu-cache/` for anything a future step wants to keep between runs.
// Clean removes exactly those, inside the directory it is given, and reports what went.
// It refuses to touch anything else: a clean command that guesses is a command that
// deletes work.

import { existsSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ARTIFACTS = ['build', '.ruu-cache'];

export function clean(root = process.cwd()) {
  const base = resolve(root);
  if (base === '/' || base === resolve(process.env.HOME ?? '/')) {
    // A refusal, not a compiler bug: this is the user pointing clean at a directory that is not a
    // project. It carries E-REFUSED so the CLI prints it as one line instead of routing it through
    // the internal-error path, which used to announce a correct refusal as "a bug in ruu".
    const e = new Error(`refusing to clean ${base}: run it inside a project`);
    e.code = 'E-REFUSED';
    throw e;
  }
  const removed = [];
  for (const name of ARTIFACTS) {
    const path = join(base, name);
    if (!existsSync(path)) continue;
    if (!statSync(path).isDirectory()) continue;
    rmSync(path, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}
