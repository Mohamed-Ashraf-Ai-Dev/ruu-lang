// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// ruu.lock: the resolved graph, written once and then trusted.
//
// A build reads the lock and never re-resolves. What it does check is that deps/ still
// holds exactly the bytes the lock recorded, so "it built yesterday" means the same
// sources today, and a changed vendored file is an error instead of a silent rebuild.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PackageError } from './errors.js';
import { LOCK } from './manifest.js';

export function integrityOf(files) {
  const h = createHash('sha256');
  for (const rel of [...files.keys()].sort()) {
    const bytes = files.get(rel);
    h.update(rel);
    h.update('\0');
    h.update(String(bytes.length));
    h.update('\0');
    h.update(bytes);
    h.update('\n');
  }
  return `sha256-${h.digest('hex')}`;
}

export function makeLock(nodes, rootVersions) {
  const packages = {};
  for (const name of [...nodes.keys()].sort()) {
    const n = nodes.get(name);
    packages[name] = {
      version: n.version,
      source: n.source,
      entry: n.manifest.entry,
      integrity: n.integrity,
      dependencies: n.dependencies,
    };
  }
  const root = {};
  for (const name of Object.keys(rootVersions).sort()) root[name] = rootVersions[name];
  return { lockfileVersion: 1, root, packages };
}

export function writeLock(dir, lock) {
  writeFileSync(join(dir, LOCK), `${JSON.stringify(lock, null, 2)}\n`);
}

export function readLock(dir) {
  const path = join(dir, LOCK);
  if (!existsSync(path)) return null;
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new PackageError('E-PKG-0011', `${path}: not valid JSON: ${e.message}`);
  }
  if (raw?.lockfileVersion !== 1 || !raw.packages || typeof raw.packages !== 'object') {
    throw new PackageError('E-PKG-0011', `${path}: not a ruu.lock this version understands (lockfileVersion ${raw?.lockfileVersion})`);
  }
  for (const [name, pkg] of Object.entries(raw.packages)) {
    if (!pkg || typeof pkg.version !== 'string' || typeof pkg.integrity !== 'string' || !pkg.source) {
      throw new PackageError('E-PKG-0011', `${path}: entry for '${name}' is incomplete`);
    }
  }
  return raw;
}
