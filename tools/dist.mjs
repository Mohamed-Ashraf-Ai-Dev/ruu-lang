#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Builds the standalone release tarballs described in docs/DISTRIBUTION.md: one
// ruu-lang-<version>-<platform>.tar.gz per platform, each carrying a Node.js runtime, the
// ruu package and a launcher, so a user needs no Node, no npm and no PATH setup beyond
// adding bin/. Native builds (--backend=llvm/wasm) still need zig; see the doc.
//
//   node tools/dist.mjs --platforms=all
//   node tools/dist.mjs --platforms=linux-x64,darwin-arm64 [--node-version=22.23.5]
//                        [--out=dist] [--cache=.dist-cache]
//
// Every downloaded Node.js distribution is verified against the SHASUMS256.txt published
// next to it on nodejs.org before it is unpacked. The run ends with SHA256SUMS.txt in the
// output directory, in `sha256sum -c` format, covering every tarball it built.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

// The platforms a release ships. `node` names the nodejs.org dist suffix; `win` selects
// the .zip distribution and the .cmd launcher; the rest are .tar.gz with a sh launcher.
const PLATFORMS = {
  'linux-x64': { node: 'linux-x64' },
  'linux-arm64': { node: 'linux-arm64' },
  'darwin-x64': { node: 'darwin-x64' },
  'darwin-arm64': { node: 'darwin-arm64' },
  'win-x64': { node: 'win-x64', win: true },
};

// The package.json `files` list, resolved to what actually sits in the tarball's lib/. Entries
// beginning with '!' are npm's exclusions, not paths: packagePathIncluded() below applies them.
const PACKAGE_FILES = [...(PKG.files ?? []), 'package.json'].filter((e) => !e.startsWith('!'));

// A vendored archive under compiler/backend/vendor/ is a build output, not source: .gitignore
// keeps it out of git (compiler/backend/vendor/*/lib*.a), and it has to stay out of the artifacts
// for two reasons. It is built by zig on the machine that needs it, for that machine's target, so
// one packed here is the wrong architecture in every other platform's tarball - a linux
// libsqlite-host.a inside the darwin-arm64 tarball is a link error instead of the refusal that
// names build.sh. And its presence would make the artifact's size and checksum depend on whether
// the build machine ever ran a sqlite or TLS program. npm needs the same rule in package.json's
// files list, because npm does not apply .gitignore to a directory that list names.
export function packagePathIncluded(rel) {
  return !/^compiler\/backend\/vendor\/.*\.a$/.test(rel.replace(/\\/g, '/'));
}

function parseArgs(argv) {
  const opts = { platforms: null, nodeVersion: process.version.slice(1), out: 'dist', cache: '.dist-cache' };
  for (const a of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(a);
    if (!m) usage(`unrecognized argument '${a}' (everything is --name=value)`);
    const [, k, v] = m;
    if (k === 'platforms') opts.platforms = v;
    else if (k === 'node-version') opts.nodeVersion = v.replace(/^v/, '');
    else if (k === 'out') opts.out = v;
    else if (k === 'cache') opts.cache = v;
    else usage(`unknown option --${k}`);
  }
  if (!opts.platforms) usage('--platforms is required: a comma list, or "all"');
  const names = opts.platforms === 'all' ? Object.keys(PLATFORMS) : opts.platforms.split(',');
  for (const n of names) if (!PLATFORMS[n]) usage(`unknown platform '${n}'; known: ${Object.keys(PLATFORMS).join(', ')}`);
  return { ...opts, names };
}

function usage(msg) {
  if (msg) console.error(`dist: ${msg}`);
  console.error('usage: node tools/dist.mjs --platforms=<list|all> [--node-version=<v>] [--out=<dir>] [--cache=<dir>]');
  process.exit(2);
}

function sh(cmd, args, o = {}) {
  try {
    return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...o });
  } catch (e) {
    throw new Error(`'${cmd} ${args.join(' ')}' failed:\n${String(e.stderr ?? e.message).slice(0, 800)}`);
  }
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

async function download(url, to) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`downloading ${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(to, buf);
  return buf;
}

// The nodejs.org checksum file is the only checksum source trusted for a Node.js
// download; a tarball that is not listed there, or hashes differently, stops the build.
async function fetchNode(version, plat, cacheDir) {
  const base = `https://nodejs.org/dist/v${version}`;
  const file = `node-v${version}-${plat.node}.${plat.win ? 'zip' : 'tar.gz'}`;
  const cached = join(cacheDir, file);
  const sums = join(cacheDir, `SHASUMS256-v${version}.txt`);
  if (!existsSync(sums)) await download(`${base}/SHASUMS256.txt`, sums);
  const line = readFileSync(sums, 'utf8').split('\n').find((l) => l.trim().endsWith(` ${file}`));
  if (!line) throw new Error(`${file} is not listed in ${base}/SHASUMS256.txt`);
  const want = line.trim().split(/\s+/)[0];
  if (!existsSync(cached)) await download(`${base}/${file}`, cached);
  const got = sha256(cached);
  if (got !== want) {
    rmSync(cached, { force: true });
    throw new Error(`sha256 mismatch for ${file}: nodejs.org lists ${want}, the download hashed ${got} (the cached file was deleted; try again)`);
  }
  return cached;
}

const SH_LAUNCHER = `#!/bin/sh
# ruu: self-contained launcher. Uses the Node.js runtime bundled in this package; no
# system Node.js is needed. A zig distribution unpacked next to this directory (zig/) is
# picked up for --backend=llvm and --backend=wasm; see docs/DISTRIBUTION.md.
set -eu
here=\${0%/*}; [ "$here" = "$0" ] && here=.
here=$(CDPATH= cd -- "$here" && pwd)
exec "$here/../runtime/bin/node" "$here/../lib/bin/ruu.js" "$@"
`;

const CMD_LAUNCHER = `@echo off
rem ruu: self-contained launcher. Uses the Node.js runtime bundled in this package; no
rem system Node.js is needed. A zig distribution unpacked next to this directory (zig\\)
rem is picked up for --backend=llvm and --backend=wasm; see docs\\DISTRIBUTION.md.
"%~dp0..\\runtime\\node.exe" "%~dp0..\\lib\\bin\\ruu.js" %*
`;

function installText(platform, version) {
  return `ruu ${version} for ${platform} - a self-contained distribution

Contents
  bin/ruu, bin/ruu.cmd   launchers (use the one your shell understands)
  runtime/             the Node.js runtime the launchers run (nothing is installed system-wide)
  lib/                 the ruu package: the compiler, the standard library, docs and examples

Install
  Unpack this archive anywhere and put its bin/ directory on your PATH, or call
  bin/ruu directly. Nothing else is needed for running and checking programs or for
  --backend=js.

Native and WebAssembly builds
  --backend=llvm and --backend=wasm drive the clang inside a zig distribution. Install
  zig 0.17.1 either by setting RUU_ZIG to the zig binary, by putting zig on your PATH, or
  by unpacking a zig distribution next to this file as zig/.

Check
  bin/ruu --version
  bin/ruu run lib/examples/fib.ruu

The Node.js runtime in runtime/ is the official build from https://nodejs.org/dist/ and
its license is in runtime/LICENSE.
`;
}

async function buildPlatform(version, name, opts, workDir) {
  const plat = PLATFORMS[name];
  const label = `ruu-lang-${PKG.version}-${name}`;
  const stage = join(workDir, label);
  mkdirSync(join(stage, 'bin'), { recursive: true });
  mkdirSync(join(stage, 'runtime'), { recursive: true });
  mkdirSync(join(stage, 'lib'), { recursive: true });

  // The runtime: the official Node.js distribution, checksum-verified, unpacked flat.
  const dist = await fetchNode(version, plat, opts.cacheDir);
  const unpack = join(workDir, `unpack-${name}`);
  mkdirSync(unpack, { recursive: true });
  if (plat.win) {
    sh('unzip', ['-q', dist, '-d', unpack]);
  } else {
    sh('tar', ['-xzf', dist, '-C', unpack]);
  }
  const children = readdirSync(unpack);
  if (children.length !== 1) throw new Error(`the Node.js distribution for ${name} did not unpack to a single directory`);
  for (const entry of readdirSync(join(unpack, children[0]))) {
    renameSync(join(unpack, children[0], entry), join(stage, 'runtime', entry));
  }

  // The package, exactly the files the npm tarball ships.
  for (const entry of PACKAGE_FILES) {
    const from = join(ROOT, entry);
    if (!existsSync(from)) throw new Error(`package.json files entry '${entry}' does not exist in the tree`);
    cpSync(from, join(stage, 'lib', entry), {
      recursive: true,
      filter: (src) => packagePathIncluded(relative(ROOT, src)),
    });
  }

  writeFileSync(join(stage, 'bin', 'ruu'), SH_LAUNCHER);
  chmodSync(join(stage, 'bin', 'ruu'), 0o755);
  writeFileSync(join(stage, 'bin', 'ruu.cmd'), CMD_LAUNCHER);
  writeFileSync(join(stage, 'INSTALL.txt'), installText(name, PKG.version));

  const tarball = join(opts.outDir, `${label}.tar.gz`);
  // Files and directories in stable order, no absolute paths, root entry is the label dir.
  sh('tar', ['-czf', tarball, '--sort=name', '-C', workDir, label]);
  return tarball;
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const outDir = resolve(opts.out);
  const cacheDir = resolve(opts.cache);
  mkdirSync(outDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  const workDir = mkdtempSync(join(tmpdir(), 'ruu-dist-'));
  try {
    const sums = [];
    for (const name of opts.names) {
      const tarball = await buildPlatform(opts.nodeVersion, name, { outDir, cacheDir }, workDir);
      const line = `${sha256(tarball)}  ${basename(tarball)}`;
      sums.push(line);
      console.log(`${basename(tarball)}  ${(statSync(tarball).size / 1024 / 1024).toFixed(1)} MB`);
    }
    writeFileSync(join(outDir, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
    console.log(`SHA256SUMS.txt written for ${sums.length} artifact(s) in ${outDir}`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`dist: ${e.message}`); process.exit(1); });
}
