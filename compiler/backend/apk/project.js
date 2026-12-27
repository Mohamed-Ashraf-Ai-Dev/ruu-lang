// ruu build android <project.zip>: build an app from a zip that carries its
// whole project: .ruu sources, an app.json manifest, an icon and any assets.
// The manifest drives the same buildAndroid pipeline as `ruu build android
// <app.ruu>`; validation errors here say exactly what is wrong in the zip.
import { readFileSync } from 'fs';
import { parseSplash } from './splash.js';
import { inflateRawSync } from 'zlib';
import { basename, join } from 'path';
import { mkdtempSync, writeFileSync, mkdirSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { buildAndroid, androidBuildArgs, parseLinks, parseQueries } from './build_android.js';
import { packageProblem, PACKAGE_MAX } from './manifest-attrs.js';

// Errors thrown by this module carry a stable key the front end can localize:
//   Error.message === `RUUZIP <key>: <plain english>`
// Keys are part of the tool contract; do not rename without the front end.
export function fail(key, msg) { throw new Error(`RUUZIP ${key}: ${msg}`); }

// Minimal zip reader: central directory + stored/deflate entries, hardened
// against corrupt zips, zip-slip paths and zip bombs.
export function readZip(buf, limits = {}) {
  const maxFileBytes = limits.maxFileBytes ?? 64 * 1024 * 1024;
  const maxTotalBytes = limits.maxTotalBytes ?? 256 * 1024 * 1024;
  if (buf.length < 22) fail('zip.invalid', 'this is not a zip file (too small)');
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65536; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) fail('zip.invalid', 'this is not a zip file (no end-of-central-directory found)');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  // Bytes actually produced by an entry, never bytes its header claims: the declared size is a
  // promise by the zip, and both limits have to hold when the promise is a lie.
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) fail('zip.corrupt', 'the zip is damaged (bad central directory)');
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const usize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const lhoff = buf.readUInt32LE(off + 42);
    if (off + 46 + nameLen > buf.length || lhoff + 30 > buf.length) fail('zip.corrupt', 'the zip is damaged (truncated entry)');
    const name = buf.slice(off + 46, off + 46 + nameLen).toString('utf8');
    if (name.includes('..') || name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.includes('\\')) {
      fail('zip.unsafe_path', `the zip contains an unsafe path '${name}' (paths must stay inside the zip)`);
    }
    const lnameLen = buf.readUInt16LE(lhoff + 26);
    const lextraLen = buf.readUInt16LE(lhoff + 28);
    const dataOff = lhoff + 30 + lnameLen + lextraLen;
    if (dataOff + csize > buf.length) fail('zip.corrupt', 'the zip is damaged (truncated data)');
    if (usize > maxFileBytes) fail('zip.entry_too_large', `file '${name}' is too large (${usize} bytes, max ${maxFileBytes})`);
    const raw = buf.slice(dataOff, dataOff + csize);
    let data;
    if (method === 0) {
      data = raw;
    } else if (method === 8) {
      // usize above is only what the entry header claims. A stream that declares 10 bytes can
      // inflate to hundreds of megabytes, and an uncapped inflate fills memory before any check
      // on the result runs, so the ceiling goes on what inflate actually produces: the smaller of
      // the per-file limit and what is left of the total budget. Passing the ceiling is a named
      // error, never a truncated file: a short file with no error is the worse failure.
      const cap = Math.min(maxFileBytes, maxTotalBytes - total);
      if (cap < 1) fail('zip.total_too_large', `the zip unpacks to more than ${maxTotalBytes} bytes (file '${name}' needs more)`);
      try {
        data = inflateRawSync(raw, { maxOutputLength: cap });
      } catch (e) {
        if (e.code === 'ERR_BUFFER_TOO_LARGE') {
          if (cap < maxFileBytes) fail('zip.total_too_large', `the zip unpacks to more than ${maxTotalBytes} bytes (file '${name}' inflates past what is left of it)`);
          fail('zip.entry_too_large', `file '${name}' inflates past the ${maxFileBytes}-byte limit on one file (its header declares ${usize} bytes)`);
        }
        if (e.message.startsWith('RUUZIP ')) throw e;
        fail('zip.corrupt', `file '${name}' does not decompress (damaged zip)`);
      }
    } else {
      fail('zip.unsupported_compression', `file '${name}' uses an unsupported compression (method ${method}); re-zip with "deflate"`);
    }
    if (data.length > maxFileBytes) fail('zip.entry_too_large', `file '${name}' is too large (${data.length} bytes, max ${maxFileBytes})`);
    if (total + data.length > maxTotalBytes) fail('zip.total_too_large', `the zip unpacks to more than ${maxTotalBytes} bytes`);
    total += data.length;
    // An honest zip's header and data agree. When they do not, say so instead of handing the
    // caller bytes that a different part of the archive denies exist.
    if (data.length !== usize) fail('zip.size_mismatch', `file '${name}' says it is ${usize} bytes but holds ${data.length} (the zip's header and its data disagree)`);
    files.set(name, data);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// `native` is here because it is a project-level declaration like every other key in this list, and
// because leaving it out made an Android build of a project that declares a C library fail at the
// manifest with "unknown field native" - a field the package manifest already accepts. Nothing in
// this file reads it: compiler/package/native.js does, from the same ruu.json, and compiler/backend/
// llvm.js builds and links the library for each Android ABI (aarch64-linux-android, x86_64-linux-android)
// on the way to the .so. Accepting the key here is what lets that path run at all, and an unknown
// key is still refused, so a misspelled "nativ" is still a refusal rather than a library that
// silently compiles nothing.
const KNOWN_KEYS = new Set(['name', 'label', 'package', 'version', 'versionCode', 'versionName', 'entry', 'icon', 'permissions', 'fullscreen', 'fullBleed', 'orientation', 'caps', 'minSdk', 'targetSdk', 'sign', 'keystore', 'keyAlias', 'keystorePassFile', 'type', 'links', 'queries', 'allowBackup', 'largeHeap', 'windowSoftInputMode', 'services', 'receivers', 'splash', 'native', 'netLan', 'netAllow']);

// The components a project may declare for itself. The wrapper's own (the job service, the alarm and
// boot receivers, the foreground service) are generated from what the program calls; these are the
// ones no source scan can infer - a second receiver the app wants, a service of its own. Every field
// is checked here because the manifest writer takes them verbatim, and an attribute Android requires
// but the project forgot (android:exported on a filtered receiver, BIND_JOB_SERVICE on a job service)
// is a refusal on a device: manifestViolations() then has the last word at build time.
const COMPONENT_FIELDS = new Set(['name', 'exported', 'permission', 'foregroundServiceType', 'actions']);
const CLASS_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)+$/;
function parseComponents(list, field) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) fail(`manifest.bad_${field}`, `"${field}" must be a list of component objects`);
  return list.map((c, i) => {
    const where = `"${field}"[${i}]`;
    if (typeof c !== 'object' || c === null || Array.isArray(c)) fail(`manifest.bad_${field}`, `${where} must be an object with at least a "name"`);
    for (const k of Object.keys(c)) {
      if (!COMPONENT_FIELDS.has(k)) fail(`manifest.bad_${field}`, `${where} has an unknown field "${k}" (known: ${[...COMPONENT_FIELDS].join(', ')})`);
    }
    if (typeof c.name !== 'string' || !CLASS_RE.test(c.name)) {
      fail(`manifest.bad_${field}`, `${where}.name must be a fully-qualified class name like "com.example.MyService", not "${String(c.name)}"`);
    }
    if (c.exported !== undefined && typeof c.exported !== 'boolean') fail(`manifest.bad_${field}`, `${where}.exported must be true or false`);
    if (c.permission !== undefined && (typeof c.permission !== 'string' || !c.permission.startsWith('android.permission.'))) {
      fail(`manifest.bad_${field}`, `${where}.permission must be an android.permission.* name`);
    }
    if (c.foregroundServiceType !== undefined && (!Number.isInteger(c.foregroundServiceType) || c.foregroundServiceType < 1)) {
      fail(`manifest.bad_${field}`, `${where}.foregroundServiceType must be a positive integer (dataSync 1, mediaPlayback 2, ...)`);
    }
    if (c.actions !== undefined) {
      if (field === 'services') fail(`manifest.bad_${field}`, `${where}.actions is not supported: the writer emits an intent-filter on a receiver only`);
      if (!Array.isArray(c.actions) || c.actions.some((a) => typeof a !== 'string' || !a)) fail(`manifest.bad_${field}`, `${where}.actions must be a list of non-empty action names`);
    }
    return { name: c.name, exported: c.exported, permission: c.permission, foregroundServiceType: c.foregroundServiceType, actions: c.actions };
  });
}



// A bad splash declaration is a build failure with the field named, not a silently ignored key.
function splashOf(raw) {
  try { return parseSplash(raw); } catch (e) { fail('manifest.bad_splash', e.message); }
}

export function parseManifest(text, zipName) {
  let m;
  try { m = JSON.parse(text); } catch (e) { fail('manifest.invalid_json', `ruu.json is not valid JSON (${e.message})`); }
  if (typeof m !== 'object' || m === null || Array.isArray(m)) fail('manifest.not_object', 'ruu.json must be a JSON object');
  for (const k of Object.keys(m)) if (!KNOWN_KEYS.has(k)) fail('manifest.unknown_field', `unknown field "${k}" in ruu.json (known: ${[...KNOWN_KEYS].join(', ')})`);
  const out = {
    // `name` is the package name (package/manifest.js enforces that), so it cannot also be the
    // launcher label: an Arabic app name is not a legal package name. `label` is the display name,
    // and it falls back to `name` so every project written before this field still builds.
    label: m.label ?? m.name ?? zipName,
    pkg: m.package ?? 'dev.ruu.app0',
    versionCode: m.versionCode ?? 1,
    versionName: m.versionName ?? m.version ?? '1.0',
    entry: m.entry ?? 'main.ruu',
    icon: m.icon ?? null,
    permissions: m.permissions ?? [],
    fullscreen: m.fullscreen ?? true,
    // The same flag --full-bleed sets on the command line. A build option that exists only as a flag
    // disappears the moment someone builds from a project file, which is how a project loses a
    // property it asked for and gets it back only when the right button is pressed.
    fullBleed: m.fullBleed ?? false,
    orientation: m.orientation ?? null,
    caps: m.caps ?? [],
    minSdk: m.minSdk,
    targetSdk: m.targetSdk,
    sign: m.sign ?? null,
    keystore: m.keystore ?? null,
    keyAlias: m.keyAlias ?? null,
    keystorePassFile: m.keystorePassFile ?? null,
    type: m.type ?? null,
    links: m.links ?? [],
    queries: m.queries ?? [],
    // netLan and netAllow are ACCEPTED by KNOWN_KEYS, so a project file that declares them validates -
    // and until this line they were then dropped, which is the worst of both: no error, no effect.
    // Run 52160195247 is what that costs: apps/naql/ruu.json says "netLan": true, the APK was built
    // without RUU_NET_LAN, and the language's own allow-list refused 10.0.2.2 before a socket existed.
    netLan: m.netLan ?? false,
    netAllow: m.netAllow ?? [],
    // Left undefined unless the project says: the manifest then carries the platform default rather
    // than a value Ruu picked (manifest-attrs.js).
    allowBackup: m.allowBackup,
    largeHeap: m.largeHeap,
    windowSoftInputMode: m.windowSoftInputMode,
    // Components the project declares itself (see COMPONENT_FIELDS): the wrapper's own come from the
    // channel scan, these come from the project file.
    services: parseComponents(m.services, 'services'),
    receivers: parseComponents(m.receivers, 'receivers'),
    // The launch screen: a colour, and optionally an image of the app's own. Parsed here so a bad
    // colour fails the build with the field named, not inside the resource writer.
    splash: splashOf(m.splash),
  };
  if (typeof out.label !== 'string' || !out.label) fail('manifest.bad_name', '"name" must be a non-empty string');
  // One rule, shared with the command-line build (manifest-attrs.js packageProblem): dot-separated
  // segments, each starting with a letter, at least two of them, at most Android's 255 characters.
  const pkgProblem = packageProblem(out.pkg);
  if (pkgProblem) fail(out.pkg.length > PACKAGE_MAX ? 'manifest.bad_package_length' : 'manifest.bad_package', `"package" '${out.pkg}' ${pkgProblem}`);
  if (!Number.isInteger(out.versionCode) || out.versionCode < 1) fail('manifest.bad_version_code', '"versionCode" must be a positive integer');
  if (typeof out.versionName !== 'string') fail('manifest.bad_version', '"version" must be a string (like "1.0")');
  if (typeof out.entry !== 'string' || !out.entry.endsWith('.ruu')) fail('manifest.bad_entry', '"entry" must be a .ruu file path inside the zip');
  if (out.icon !== null && typeof out.icon !== 'string') fail('manifest.bad_icon', '"icon" must be a file path inside the zip');
  if (!Array.isArray(out.permissions) || out.permissions.some((p) => typeof p !== 'string' || !p.startsWith('android.permission.'))) fail('manifest.bad_permissions', '"permissions" must be a list of android.permission.* strings');
  if (typeof out.fullscreen !== 'boolean') fail('manifest.bad_fullscreen', '"fullscreen" must be true or false');
  if (typeof out.fullBleed !== 'boolean') fail('manifest.bad_full_bleed', '"fullBleed" must be true or false');
  if (out.orientation !== null && !['portrait', 'landscape'].includes(out.orientation)) fail('manifest.bad_orientation', '"orientation" must be "portrait" or "landscape"');
  if (!Array.isArray(out.caps) || out.caps.some((c) => typeof c !== 'string')) fail('manifest.bad_caps', '"caps" must be a list of capability names (like "env" or "args")');
  if (out.minSdk !== undefined && (!Number.isInteger(out.minSdk) || out.minSdk < 1)) fail('manifest.bad_min_sdk', '"minSdk" must be a positive integer');
  if (out.targetSdk !== undefined && (!Number.isInteger(out.targetSdk) || out.targetSdk < 1)) fail('manifest.bad_target_sdk', '"targetSdk" must be a positive integer');
  if (out.sign !== null && !['debug', 'release'].includes(out.sign)) fail('manifest.bad_sign', '"sign" must be "debug" or "release"');
  if (out.type !== null && !['debug-apk', 'release-apk', 'release-aab'].includes(out.type)) fail('manifest.bad_type', '"type" must be debug-apk, release-apk or release-aab');
  // Deep links: the schemes this app can be opened with, and the packages it may look up on
  // Android 11+. Both are validated by the same functions the command-line flags use, so a project
  // file and a flag cannot disagree about what a valid link or package name is.
  if (!Array.isArray(out.links) || out.links.some((l) => typeof l !== 'string')) fail('manifest.bad_links', '"links" must be a list of link strings (like "myapp://open")');
  try { parseLinks(out.links); } catch (e) { fail('manifest.bad_links', e.message.replace(/^--links /, '"links" ')); }
  if (!Array.isArray(out.queries) || out.queries.some((q) => typeof q !== 'string')) fail('manifest.bad_queries', '"queries" must be a list of package names (like "com.whatsapp")');
  try { parseQueries(out.queries); } catch (e) { fail('manifest.bad_queries', e.message.replace(/^--queries /, '"queries" ')); }
  return out;
}


// A ruu.json that sits beside a loose .ruu entry (ruu build android main.ruu) is the same
// manifest a zip carries. "modules" and "dependencies" belong to the compiler's own reader,
// so they are set aside here; every other key is validated exactly as in a zip.
export function parseBesideManifest(text, label) {
  let m;
  try { m = JSON.parse(text); } catch (e) { fail('manifest.invalid_json', `ruu.json is not valid JSON (${e.message})`); }
  if (typeof m === 'object' && m !== null && !Array.isArray(m)) { delete m.modules; delete m.dependencies; }
  return parseManifest(JSON.stringify(m), label);
}

// Map lower-layer build errors to stable keys. Already-keyed errors pass through.
export function wrapBuildError(e) {
  if (e.message.startsWith('RUUZIP ')) throw e;
  if (/keystore|passphrase|password|decrypt|alias/i.test(e.message)) fail('build.keystore', `signing failed: ${e.message}`);
  fail('build.failed', e.message);
}

export async function buildProjectZip(opts) {
  const { zipPath, type: typeFlag, outDir, log, keystorePath: ksCli, keyAlias: kaCli, passFile: pfCli } = opts;
  const maxZipBytes = opts.maxZipBytes ?? 128 * 1024 * 1024;
  let st;
  try { st = statSync(zipPath); } catch { fail('zip.not_found', `cannot read the zip file '${zipPath}'`); }
  if (st.size > maxZipBytes) fail('zip.too_large', `the zip is too large (${st.size} bytes, max ${maxZipBytes})`);
  const files = readZip(readFileSync(zipPath), { maxFileBytes: opts.maxFileBytes, maxTotalBytes: opts.maxTotalBytes });
  if (files.size === 0) fail('zip.empty', 'the zip is empty');
  const manifestBytes = files.get('ruu.json') ?? files.get('app.json');
  if (!manifestBytes) fail('manifest.missing', 'no ruu.json in the zip root (the manifest that names the app name, package, version, permissions and signing)');
  const m = parseManifest(manifestBytes.toString('utf8'), basename(zipPath).replace(/\.zip$/, ''));
  if (!files.has(m.entry)) fail('manifest.entry_missing', `entry file '${m.entry}' is not in the zip`);
  if (m.icon && !files.has(m.icon)) fail('manifest.icon_missing', `icon '${m.icon}' is not in the zip`);
  if (m.splash?.icon && !files.has(m.splash.icon)) fail('manifest.splash_icon_missing', `splash icon '${m.splash.icon}' is not in the zip`);
  if (m.keystore && !files.has(m.keystore)) fail('manifest.keystore_missing', `keystore '${m.keystore}' is not in the zip`);
  if (m.keystorePassFile && !files.has(m.keystorePassFile)) fail('manifest.keystore_pass_missing', `keystorePassFile '${m.keystorePassFile}' is not in the zip`);
  const type = typeFlag ?? m.type ?? (m.sign === 'release' ? 'release-apk' : 'debug-apk');

  // extract the project to a temp dir so the compiler can resolve imports and assets
  const root = mkdtempSync(join(tmpdir(), 'ruu-project-'));
  for (const [name, data] of files) {
    if (name.endsWith('/')) continue;
    // the zip manifest is build config, not a compiler project file: keep it out
    // of the extraction so the compiler's own ruu.json reader never sees it
    if (name === 'ruu.json' || name === 'app.json') continue;
    const dest = join(root, name);
    mkdirSync(join(dest, '..'), { recursive: true });
    writeFileSync(dest, data);
  }
  let r;
  try {
    r = await buildAndroid(androidBuildArgs({
    appFile: join(root, m.entry),
    pkg: m.pkg, label: m.label, iconPath: m.icon ? join(root, m.icon) : undefined,
    splash: m.splash ? { color: m.splash.color, iconPath: m.splash.icon ? join(root, m.splash.icon) : null } : null,
    permissions: m.permissions, versionCode: m.versionCode, versionName: m.versionName,
    type, fullscreen: m.fullscreen, orientation: m.orientation,
    minSdk: m.minSdk, targetSdk: m.targetSdk,
    keystorePath: ksCli ?? (m.keystore ? join(root, m.keystore) : undefined),
    keyAlias: kaCli ?? (m.keyAlias ?? undefined),
    passFile: pfCli ?? (m.keystorePassFile ? join(root, m.keystorePassFile) : undefined),
    outDir,
    compileFileToIr: opts.compileFileToIr, getBackend: opts.getBackend, projectFor: opts.projectFor,
    capabilityErrors: opts.capabilityErrors, loadFile: opts.loadFile,
    netAllow: opts.netAllow ?? [], netLan: !!(opts.netLan || m.netLan), link: opts.link ?? [], gate: !!opts.gate, fullBleed: !!(opts.fullBleed || m.fullBleed),
    // --lto is the llvm emit's flag and applies to a zip project the same way (see crossEmit's
    // android branch): the .so carries all of the app's code, so it is where LTO pays on Android.
    lto: !!opts.lto,
    links: (opts.links && opts.links.length ? opts.links : m.links), queries: (opts.queries && opts.queries.length ? opts.queries : m.queries),
    allowBackup: m.allowBackup, largeHeap: m.largeHeap, windowSoftInputMode: m.windowSoftInputMode,
    services: m.services, receivers: m.receivers,
    capList: () => m.caps, log,
  }));
  } catch (e) { wrapBuildError(e); }
  return r;
}
