// apk/build_android.js: `ruu build android` — full in-house APK pipeline:
//   .so via the llvm backend (--android-gfx), the prebuilt wrapper dex exactly as built,
//   binary AXML manifest, minimal resources.arsc when an icon is given, STORED zip,
//   APK Signature Scheme v2 (in-house). The SDK is never used to build.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { writeZip } from './zip.js';
import { signApkV2, makeSelfSignedCert, generateRsaKey } from './sign.js';
import { writeManifest, writeArsc } from './axml.js';
import { writeManifestPb, writeResourcesPb, bundleConfigPb } from './proto.js';
import { jarSign } from './jar_sign.js';

// The wrapper's own Java package. It never changes: the activity is declared in the
// manifest by this full class name and the .so exports Java_dev_ruu_app0_Program_run,
// so the app's package name (its install identity) touches neither the dex nor the
// native symbols. SDK-style activities work the same way (com.unity3d.player.*,
// org.libsdl.app.*): the activity class lives in the library's package, not the app's.
const WRAPPER_PKG = 'dev.ruu.app0';

// The wrapper dex is copied into every APK byte for byte, so a Java change that was not followed by
// tools/build-wrapper.sh would ship nothing: an emulator run once showed the menu with no autorun
// marker while the Java source did have the branch, because the dex in the tree was older than the
// source. Recency is the check that actually prevents that, so the build makes it: when any wrapper
// source is newer than the dex, rebuild it here and fail rather than ship a stale one. A fresh dex
// is used as it is, byte for byte.
function wrapperDex(log) {
  const dexUrl = new URL('./wrapper/classes.dex', import.meta.url);
  const sources = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p); else if (e.name.endsWith('.java')) sources.push(p);
    }
  };
  walk(fileURLToPath(new URL('./wrapper/dev/', import.meta.url)));
  const newest = sources.reduce((m, f) => Math.max(m, statSync(f).mtimeMs), 0);
  // A git checkout gives every file the same time, in checkout order, so the dex can look a few
  // milliseconds older than the Java beside it. Only a real gap (an edit with no rebuild) is stale.
  const SLACK_MS = 5000;
  if (existsSync(dexUrl) && statSync(dexUrl).mtimeMs + SLACK_MS >= newest) return readFileSync(dexUrl);
  const script = fileURLToPath(new URL('../../../tools/build-wrapper.sh', import.meta.url));
  log?.(`wrapper classes.dex is older than its Java source: rebuilding it with ${script}`);
  const r = spawnSync('bash', [script], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`the wrapper dex is older than its Java source and tools/build-wrapper.sh failed, so this build would ship a stale wrapper. Fix the Java build first (needs a JDK or ecj plus an Android SDK with d8):\n${(String(r.stdout) + String(r.stderr)).trim().slice(-1200)}`);
  }
  if (!existsSync(dexUrl) || statSync(dexUrl).mtimeMs + SLACK_MS < newest) throw new Error('tools/build-wrapper.sh ran but wrote no classes.dex newer than the wrapper source');
  return readFileSync(dexUrl);
}

// Capability policy of every Android build; the regression test builds a host binary with the same policy.
export function androidEmitPolicy(extraCaps = [], netAllow = []) {
  return { androidGfx: true, fsRoot: undefined, fsOpen: true, netAllow, caps: [...new Set(['env', 'args', ...extraCaps])] };
}

// Single assembly point for build options so every entry route (CLI file
// build, zip project build) feeds buildAndroid identical fields by construction.
export function androidBuildArgs(raw) {
  // A program that reaches the network needs Android's INTERNET permission. Without it every
  // socket call fails at run time with EACCES on the phone, long after a build that looked
  // fine, so refuse the build instead and name the flag.
  const netHosts = raw.netAllow ?? [];
  const perms = raw.permissions ?? [];
  if (netHosts.length > 0 && !perms.includes('android.permission.INTERNET')) {
    throw new Error(`net:: is enabled (--net-allow=${netHosts.join(',')}) but the manifest has no android.permission.INTERNET, so every socket call would fail on the phone: add --permission=android.permission.INTERNET (or "permissions": ["android.permission.INTERNET"] in a project file)`);
  }
  return {
    appFile: raw.appFile,
    pkg: raw.pkg ?? 'dev.ruu.app0',
    label: raw.label,
    iconPath: raw.iconPath,
    permissions: raw.permissions ?? [],
    versionCode: raw.versionCode ?? 1,
    versionName: raw.versionName ?? '1.0',
    type: raw.type ?? 'debug-apk',
    fullscreen: raw.fullscreen ?? true,
    orientation: raw.orientation ?? null,
    minSdk: raw.minSdk,
    targetSdk: raw.targetSdk,
    keystorePath: raw.keystorePath,
    keyAlias: raw.keyAlias,
    passFile: raw.passFile,
    netAllow: raw.netAllow ?? [],
    gate: !!raw.gate,
    fullBleed: !!raw.fullBleed,
    link: raw.link ?? [],
    outDir: raw.outDir ?? 'build',
    compileFileToIr: raw.compileFileToIr,
    getBackend: raw.getBackend,
    projectFor: raw.projectFor,
    capabilityErrors: raw.capabilityErrors,
    loadFile: raw.loadFile,
    capList: raw.capList ?? (() => []),
    log: raw.log ?? (() => {}),
  };
}

export function keystoreDefaultPath() {
  return join(homedir(), '.ruu', 'keystore', 'debug.json');
}

export function keygen({ out, alias = 'debug', cn = 'Ruu Debug', passFile = null }) {
  const key = generateRsaKey();
  const cert = makeSelfSignedCert(key, cn);
  const rec = { cn, created: new Date().toISOString(), cert_b64: cert.toString('base64') };
  const pkcs8 = key.export({ format: 'der', type: 'pkcs8' });
  if (passFile) {
    const pass = readFileSync(passFile, 'utf8').replace(/\r?\n$/, '');
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const k = scryptSync(pass, salt, 32);
    const c = createCipheriv('aes-256-gcm', k, iv);
    const data = Buffer.concat([c.update(pkcs8), c.final()]);
    rec.enc = { kdf: 'scrypt', salt_b64: salt.toString('base64'), iv_b64: iv.toString('base64'), tag_b64: c.getAuthTag().toString('base64'), data_b64: data.toString('base64') };
  } else {
    rec.pkcs8_b64 = pkcs8.toString('base64');
  }
  const ks = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { type: 'ruu-keystore-v1', keys: {} };
  ks.keys[alias] = rec;
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  writeFileSync(out, JSON.stringify(ks, null, 2), { mode: 0o600 });
  return { out, alias, certSha256: createHash('sha256').update(cert).digest('hex') };
}

export function loadKey({ keystorePath, alias = 'debug', passFile = null }) {
  const ks = JSON.parse(readFileSync(keystorePath, 'utf8'));
  const rec = ks.keys?.[alias];
  if (!rec) throw new Error(`keystore ${keystorePath} has no alias '${alias}'`);
  const cert = Buffer.from(rec.cert_b64, 'base64');
  let pkcs8;
  if (rec.enc) {
    if (!passFile) throw new Error(`keystore alias '${alias}' is passphrase-protected: pass --keystore-pass-file <path>`);
    const pass = readFileSync(passFile, 'utf8').replace(/\r?\n$/, '');
    const k = scryptSync(pass, Buffer.from(rec.enc.salt_b64, 'base64'), 32);
    const d = createDecipheriv('aes-256-gcm', k, Buffer.from(rec.enc.iv_b64, 'base64'));
    d.setAuthTag(Buffer.from(rec.enc.tag_b64, 'base64'));
    try {
      pkcs8 = Buffer.concat([d.update(Buffer.from(rec.enc.data_b64, 'base64')), d.final()]);
    } catch {
      throw new Error(`keystore '${alias}': wrong passphrase or corrupt keystore file`);
    }
  } else {
    pkcs8 = Buffer.from(rec.pkcs8_b64, 'base64');
  }
  return { keyObj: createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' }), cert, cn: rec.cn ?? 'Ruu Debug' };
}

// opts: { appFile, pkg, label, iconPath, permissions[], versionCode, versionName,
//         type: 'debug-apk'|'release-apk'|'release-aab', keystorePath, keyAlias, passFile,
//         outDir, compileFileToIr, getBackend, projectFor, capabilityErrors, loadFile, capList, log }
export async function buildAndroid(opts) {
  const {
    appFile, pkg, label, iconPath, permissions, versionCode = 1, versionName = '1.0',
    type = 'debug-apk', fullscreen = true, orientation = null, minSdk, targetSdk, keystorePath, keyAlias, passFile, outDir,
    compileFileToIr, getBackend, projectFor, capabilityErrors, loadFile, capList, netAllow = [], link = [], gate = false, fullBleed = false, log,
  } = opts;
  if (type !== 'debug-apk' && type !== 'release-apk' && type !== 'release-aab') throw new Error(`unknown --type '${type}' (known: debug-apk, release-apk, release-aab)`);
  // classes.dex is used verbatim (see axml.js): the wrapper keeps its own package, so
  // no string table, index or offset in it depends on the app's package name.

  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(pkg)) throw new Error(`--package '${pkg}' is not a valid Java package name`);

  const backend = getBackend('llvm');
  const avail = backend.available();
  if (!avail.ok) throw new Error(`backend 'llvm' is not available here: ${avail.reason}`);
  const buildCtx = await projectFor(appFile);
  const capErrs = await capabilityErrors(appFile, loadFile(appFile, buildCtx).modules);
  if (capErrs.length) throw new Error(capErrs.join('\n'));
  const { optimized } = compileFileToIr(appFile, buildCtx);
  if (!optimized.env.fns.has('main')) throw new Error('app has no main()');
  const artifact = backend.emit(optimized, {
    link, target: 'aarch64-linux-android', jniClass: `${WRAPPER_PKG}.Program`,
    ...androidEmitPolicy(capList(), netAllow),
    // Android: the OS app sandbox is the boundary, so os::env/os::args and absolute app-data paths work by default
    mode: 'release', lto: false, title: pkg,
  });
  const soFile = artifact.files.find((f) => f.path.endsWith('.so'));
  if (!soFile) throw new Error('llvm backend did not produce a .so');
  // Emulated TLS leaves an undefined __emutls_get_address in the .so; Android's linker then refuses
  // to load the whole library and the app opens to nothing. Refuse to package such a library.
  if (Buffer.from(soFile.contents).includes('__emutls_get_address')) {
    throw new Error('the Android library references __emutls_get_address (emulated thread-local storage). Android cannot resolve it, so the app would fail to load on the device. The build must use native TLS for this target (-fno-emulated-tls).');
  }

  const dex = wrapperDex(log);

  const manifest = writeManifest({
    pkg, versionCode, versionName, label: label ?? pkg,
    iconResId: iconPath ? 0x7f010000 : 0, themeResId: fullscreen ? 0x0103012a : 0x01030129,
    permissions, activity: `${WRAPPER_PKG}.MainActivity`, orientation,
    minSdk, targetSdk: targetSdk ?? (Number(process.env.RUU_TARGET_SDK) || undefined),
  });

  if (type === 'release-aab') return buildAab({ fullscreen, orientation, minSdk, targetSdk, pkg, label: label ?? pkg, iconPath, permissions, versionCode, versionName, dex, so: soFile.contents, keystorePath, keyAlias, passFile, outDir, log });

  const entries = [{ name: 'AndroidManifest.xml', data: manifest, align: 4 }];
  entries.push({ name: 'classes.dex', data: dex, align: 4 });
  // The report gate ("1. Load the library only / 2. ... / 3. Run the program") is the test harness.
  // A normal build opens straight into the program; only an explicit --report-gate build carries
  // this marker, which the wrapper looks for in its assets.
  // --full-bleed: the surface covers the whole window, under the system bars; the wrapper then applies no insets.
  if (fullBleed) entries.push({ name: 'assets/ruu_fullbleed', data: Buffer.from('full bleed requested at build time\n') });
  if (gate) entries.push({ name: 'assets/ruu_gate', data: Buffer.from('report gate requested at build time\n') });
  if (iconPath) {
    const iconData = readFileSync(iconPath);
    const arsc = writeArsc(pkg, [{ name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' }]);
    entries.push({ name: 'resources.arsc', data: arsc, align: 4 });
    entries.push({ name: 'res/mipmap-xxxhdpi/ic_launcher.png', data: iconData });
  }
  entries.push({ name: 'lib/arm64-v8a/libprogram.so', data: soFile.contents, align: 16384 });

  const { zip, cdStart, cdEnd } = writeZip(entries);

  let ksPath = keystorePath;
  let alias = keyAlias ?? (type === 'debug-apk' ? 'debug' : 'release');
  if (!ksPath) {
    ksPath = keystoreDefaultPath();
    if (!existsSync(ksPath)) {
      const k = keygen({ out: ksPath, alias: 'debug', cn: 'Ruu Debug' });
      log(`ruu keygen: generated debug key (${k.certSha256.slice(0, 16)}...) -> ${ksPath}`);
    }
  }
  const { keyObj, cert } = loadKey({ keystorePath: ksPath, alias, passFile });
  const signed = signApkV2(zip, cdStart, cdEnd, keyObj, cert);

  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${pkg}-${type === 'debug-apk' ? 'debug' : 'release'}.apk`);
  writeFileSync(outPath, signed);
  const sha = createHash('sha256').update(signed).digest('hex');
  return { outPath, sha256: sha, pkg, type, keystore: ksPath, alias };
}

// release-aab: base module with proto manifest + resources.pb, JAR (v1) signed. Bundletool turns it into split/universal APKs.
function buildAab({ fullscreen, pkg, label, iconPath, permissions, versionCode, versionName, dex, so, keystorePath, keyAlias, passFile, outDir, log }) {
  const manifestPb = writeManifestPb({
    pkg, versionCode, versionName, label, iconResId: iconPath ? 0x7f010000 : 0, themeResId: fullscreen ? 0x0103012a : 0x01030129,
    permissions, activity: `${WRAPPER_PKG}.MainActivity`, targetSdk: Number(process.env.RUU_TARGET_SDK) || undefined,
  });
  const payload = [
    { name: 'BundleConfig.pb', data: bundleConfigPb() },
    { name: 'base/manifest/AndroidManifest.xml', data: manifestPb },
    { name: 'base/dex/classes.dex', data: dex },
  ];
  if (iconPath) {
    payload.push({ name: 'base/resources.pb', data: writeResourcesPb(pkg, [{ name: 'ic_launcher', type: 'mipmap', path: 'res/mipmap-xxxhdpi/ic_launcher.png', density: 640 }], 'ruu') });
    payload.push({ name: 'base/res/mipmap-xxxhdpi/ic_launcher.png', data: readFileSync(iconPath) });
  }
  payload.push({ name: 'base/lib/arm64-v8a/libprogram.so', data: so });
  const ksPath = keystorePath ?? keystoreDefaultPath();
  const alias = keyAlias ?? 'release';
  if (!existsSync(ksPath)) throw new Error(`release-aab needs a signing key: no keystore at ${ksPath}. Run \`ruu keygen --out=${ksPath} --alias=${alias} --cn="Your Name"\` or pass --keystore/--key-alias/--keystore-pass-file`);
  const { keyObj, cert, cn } = loadKey({ keystorePath: ksPath, alias, passFile });
  const sig = jarSign(payload, keyObj, cert, cn);
  const all = [
    { name: 'META-INF/MANIFEST.MF', data: sig.manifest },
    { name: 'META-INF/RUU.SF', data: sig.sf },
    { name: 'META-INF/RUU.RSA', data: sig.rsa },
    ...payload,
  ];
  const { zip } = writeZip(all);
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${pkg}-release.aab`);
  writeFileSync(outPath, zip);
  return { outPath, sha256: createHash('sha256').update(zip).digest('hex'), pkg, type: 'release-aab', keystore: ksPath, alias };
}
