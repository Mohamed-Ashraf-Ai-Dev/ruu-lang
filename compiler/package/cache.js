// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The package cache: a per-user directory of fetched git and registry packages.
//
// A cache entry is keyed by something that cannot change meaning: a git entry by repository
// URL plus the full commit, a registry entry by registry URL plus name plus exact version.
// Every entry stores the integrity hash of its tree and is re-hashed on every read, so a
// damaged or edited entry is dropped and fetched again instead of being trusted.
// Path dependencies are never cached: the directory itself is the source.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { integrityOf } from './lock.js';
import { readTree, writeTree } from './sources.js';

const META = 'ruu-cache.json';
const TREE = 'tree';

export function cacheDir(env = process.env) {
  if (env.RUU_CACHE_DIR) return env.RUU_CACHE_DIR;
  if (env.XDG_CACHE_HOME) return join(env.XDG_CACHE_HOME, 'ruu', 'packages');
  return join(homedir(), '.cache', 'ruu', 'packages');
}

export function cacheDisabled(env = process.env) {
  return env.RUU_CACHE === 'off' || env.RUU_CACHE === '0';
}

export function isOffline(env = process.env) {
  return env.RUU_OFFLINE === '1' || env.RUU_OFFLINE === 'true';
}

const h = (s) => createHash('sha256').update(s).digest('hex').slice(0, 24);

export function gitKey(url, commit) {
  return join('git', h(url), commit);
}

export function registryKey(registry, name, version) {
  return join('registry', h(registry.replace(/\/+$/, '')), `${name}@${version}`);
}

// Returns { files, integrity, meta } or null. A hit whose bytes no longer hash to the
// recorded value, or that does not equal `expectIntegrity`, is removed and reported as a miss.
export function cacheRead(key, { expectIntegrity = null, env = process.env } = {}) {
  if (cacheDisabled(env)) return null;
  const dir = join(cacheDir(env), key);
  const metaPath = join(dir, META);
  if (!existsSync(metaPath)) return null;
  try {
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    const files = readTree(join(dir, TREE));
    const actual = integrityOf(files);
    if (actual !== meta.integrity || (expectIntegrity && actual !== expectIntegrity)) {
      rmSync(dir, { recursive: true, force: true });
      return null;
    }
    return { files, integrity: actual, meta };
  } catch {
    rmSync(dir, { recursive: true, force: true });
    return null;
  }
}

// Written to a temp name and renamed, so an interrupted write never leaves a half entry
// that looks complete.
export function cacheWrite(key, files, meta = {}, env = process.env) {
  if (cacheDisabled(env)) return;
  const dir = join(cacheDir(env), key);
  const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`;
  try {
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(join(tmp, TREE), { recursive: true });
    writeTree(join(tmp, TREE), files);
    writeFileSync(join(tmp, META), JSON.stringify({ ...meta, integrity: integrityOf(files) }, null, 2));
    rmSync(dir, { recursive: true, force: true });
    renameSync(tmp, dir);
  } catch {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function dirSize(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    n += e.isDirectory() ? dirSize(p) : statSync(p).size;
  }
  return n;
}

export function cacheList(env = process.env) {
  const root = cacheDir(env);
  const out = [];
  for (const kind of ['git', 'registry']) {
    const kdir = join(root, kind);
    if (!existsSync(kdir)) continue;
    for (const bucket of readdirSync(kdir)) {
      for (const id of readdirSync(join(kdir, bucket))) {
        const dir = join(kdir, bucket, id);
        const metaPath = join(dir, META);
        if (!existsSync(metaPath)) continue;
        let meta = {};
        try { meta = JSON.parse(readFileSync(metaPath, 'utf8')); } catch { /* listed as damaged */ }
        out.push({ kind, id, key: join(kind, bucket, id), name: meta.name ?? null, version: meta.version ?? null, source: meta.source ?? null, integrity: meta.integrity ?? null, bytes: dirSize(dir) });
      }
    }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export function cacheClean(env = process.env) {
  const entries = cacheList(env);
  rmSync(cacheDir(env), { recursive: true, force: true });
  return { removed: entries.length, bytes: entries.reduce((a, e) => a + e.bytes, 0) };
}

// Re-hashes every entry; damaged ones are removed. Returns what was checked and dropped.
export function cacheVerify(env = process.env) {
  const bad = [];
  const entries = cacheList(env);
  for (const e of entries) {
    if (!cacheRead(e.key, { env })) bad.push(e.key);
  }
  return { checked: entries.length, removed: bad };
}
