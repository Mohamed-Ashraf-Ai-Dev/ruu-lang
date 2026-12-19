// Where a vendor library's include and shim directories actually are, derived from the build scripts
// that name them rather than written down a second time.
//
// The class this closes: a path with two owners drifts. When the per-library shim headers were folded
// into one shared bionic set, three hand-written test readers still pointed at vendor/<name>/shim and
// kept passing, because the files they read were still there for other reasons - the check that
// exists to catch a moved path never saw it, since the path was written into the check itself.
// Deriving it from the script that carries the -I flag means a test asks the same question the
// compiler does, and nothing needs updating when a tenth vendor appears.
//
// The three spellings the scripts actually use, all of them relative to the script's own directory:
//   -I"$DIR/include"      -isystem "$DIR/../bionic/include"     -isystem $V/shim
//   -Iinclude             -isystem shim
// DIR and V are both "the directory this script lives in" (DIR via cd/pwd, V via dirname).
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const vendorRoot = (root) => join(root, 'compiler', 'backend', 'vendor');

// Every -I / -isystem directory any vendor build script names, as an absolute path, mapped to the
// scripts that named it. A shared set is named by several scripts; that is the point of it.
export function includeDirsNamedByBuildScripts(root) {
  const vendor = vendorRoot(root);
  const found = new Map();
  for (const name of readdirSync(vendor)) {
    const dir = join(vendor, name);
    if (!statSync(dir).isDirectory()) continue;
    const script = join(dir, 'build.sh');
    if (!existsSync(script)) continue;
    const src = readFileSync(script, 'utf8');
    // sdl3 names its include tree as INC="$DIR/include" and passes -I$INC, so a plain variable
    // assignment is one more spelling of the same fact, not a different kind of thing.
    const vars = new Map();
    for (const m of src.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)=["']?\$(?:DIR|V)\/?([^"'\s]*)/gm)) {
      vars.set(m[1], m[2]);
    }
    for (const raw of src.split('\n')) {
      // Quotes are how a script groups a flag list (EXTRA="-ffreestanding -isystem $DIR/shim"), not
      // how it names a path, so they are removed before the flags are read.
      const line = raw.replace(/#.*$/, '').replace(/["']/g, ' ');
      for (const m of line.matchAll(/-[Ii](?:system)?\s*(\S+)/g)) {
        let token = m[1];
        if (!token || token.startsWith('-') || token.startsWith('/') || token.includes('$(')) continue;
        const indirect = /^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(token);
        if (indirect) {
          if (!vars.has(indirect[1])) continue;
          token = vars.get(indirect[1]);
        }
        const rel = token.replace(/^\$(?:DIR|V)\/?/, '');
        if (!rel) continue;
        const p = resolve(dir, rel);
        if (!existsSync(p)) continue;
        if (!found.has(p)) found.set(p, []);
        if (!found.get(p).includes(script)) found.get(p).push(script);
      }
    }
  }
  return found;
}

// The shared bionic header set, found the way the build scripts find it. Throws with what was derived
// rather than returning a default: a silent fallback would be the second owner this file removes.
export function bionicIncludeDir(root) {
  const found = includeDirsNamedByBuildScripts(root);
  const hits = [...found.keys()].filter((p) => /vendor\/bionic\/include$/.test(p));
  if (hits.length !== 1) {
    throw new Error(`expected exactly one bionic include directory named by a build script, found ${hits.length}: ${hits.join(', ')}; derived: ${[...found.keys()].join(', ')}`);
  }
  return { dir: hits[0], namedBy: found.get(hits[0]) };
}
