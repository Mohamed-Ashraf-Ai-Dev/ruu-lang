// apk/build_android.js: `ruu build android` — full in-house APK pipeline:
//   .so via the llvm backend (--android-gfx), the prebuilt wrapper dex exactly as built,
//   binary AXML manifest, minimal resources.arsc when an icon is given, STORED zip,
//   APK Signature Scheme v2 (in-house). The SDK is never used to build.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, linkSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sourceDigest, recordedDigest } from '../../../tools/wrapper-src-digest.mjs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import { writeZip } from './zip.js';
import { signApkV2, makeSelfSignedCert, generateRsaKey } from './sign.js';
import { writeManifest, writeArsc, CONFIG_CHANGES_ROTATION } from './axml.js';
import { writeResourceTable } from './resources.js';
import { splashEntries, SPLASH_STYLE, SPLASH_ICON, THEME_FULLSCREEN, THEME_WINDOWED } from './splash.js';
import { widgetEntries, widgetFiles, widgetReceiver, WIDGET_INFO, WIDGET_LAYOUT, WIDGET_TEXT_ID } from './widget.js';
import { softInputMode, manifestViolations, hasPermission, packageProblem, CHANNEL_INTENTS } from './manifest-attrs.js';
import { resolve } from 'node:path';
import { blank } from '../../audit/native-use.js';
import { writeManifestPb, writeResourcesPb, bundleConfigPb } from './proto.js';
import { jarSign } from './jar_sign.js';
import { KNOWN_PERMISSIONS } from './platform-permissions.js';

// The wrapper's own Java package. It never changes: the activity is declared in the
// manifest by this full class name and the .so exports Java_dev_ruu_app0_Program_run,
// so the app's package name (its install identity) touches neither the dex nor the
// native symbols. SDK-style activities work the same way (com.unity3d.player.*,
// org.libsdl.app.*): the activity class lives in the library's package, not the app's.
const WRAPPER_PKG = 'dev.ruu.app0';

// The wrapper's manifest components, keyed by the channel function that needs them. Every one is
// a class that exists in the wrapper dex: a declared receiver with no class is a component that
// silently never fires, which is exactly the failure mode an alarm cannot survive.
const RECEIVER_ALARM = { name: `${WRAPPER_PKG}.AlarmReceiver`, exported: false, actions: ['dev.ruu.app0.ALARM_FIRE'] };
// Exported because the system sends BOOT_COMPLETED; the action is a protected broadcast, so no
// other app can forge it.
const RECEIVER_BOOT = { name: `${WRAPPER_PKG}.BootReceiver`, exported: true, actions: ['android.intent.action.BOOT_COMPLETED'] };
// The foreground service. dataSync (1) is the type that matches "the app is finishing work it
// started"; API 34+ requires a type to be declared and a matching permission to be held.
const SERVICE_WORK = { name: `${WRAPPER_PKG}.WorkService`, exported: false, foregroundServiceType: 1 };
// The job service the scheduler binds. android:permission is not optional here: JobSchedulerService
// refuses to schedule a job whose service does not require BIND_JOB_SERVICE, and it reads that
// attribute out of the parsed manifest, not out of this file.
const SERVICE_JOB = {
  name: `${WRAPPER_PKG}.RuuJobService`,
  exported: false,
  permission: 'android.permission.BIND_JOB_SERVICE',
};

// What each channel function needs from the platform. A permission is added to an app's manifest
// only when the program can actually reach the call that needs it: an alarm permission on a
// calculator is a store problem and looks like spyware to the person installing it. Default is
// none of them.
//
// The scan is lexical (comments and strings blanked first, see audit/native-use.js), and a
// program cannot call channel::alarm_set without writing its name, so a name that is absent
// cannot be called. A raw channel::call("alarm", ...) is the one shape the scan cannot see:
// that app must pass --permission=android.permission.SCHEDULE_EXACT_ALARM itself.
export const CHANNEL_NEEDS = {
  notify: {
    permissions: ['android.permission.POST_NOTIFICATIONS'],
  },
  gps: {
    // Both, always. Android 12+ asks the user for precise or approximate location, and an app that
    // declares only FINE gets no approximate option. COARSE is also what a location foreground
    // service needs.
    permissions: ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
  },
  work_enqueue: {
    // A scheduled job is persisted across a reboot, and setPersisted(true) without this permission
    // throws when the job is scheduled.
    permissions: ['android.permission.RECEIVE_BOOT_COMPLETED'],
    services: [SERVICE_JOB],
  },
  work_periodic: {
    permissions: ['android.permission.RECEIVE_BOOT_COMPLETED'],
    services: [SERVICE_JOB],
  },
  camera_open: {
    // The live camera (Camera2) opens the device itself, so the app needs CAMERA. camcap does not:
    // there the camera app the user already trusts holds the permission, not this one.
    permissions: ['android.permission.CAMERA'],
  },
  alarm_set: {
    permissions: [
      'android.permission.SCHEDULE_EXACT_ALARM',   // exact delivery from API 31 (special access, may be refused)
      'android.permission.POST_NOTIFICATIONS',     // the alarm is delivered as a notification
      'android.permission.USE_FULL_SCREEN_INTENT', // over the lock screen where the platform allows it
      'android.permission.RECEIVE_BOOT_COMPLETED', // so a restart does not lose the alarm
    ],
    receivers: [RECEIVER_ALARM, RECEIVER_BOOT],
  },
  wake_acquire: {
    permissions: ['android.permission.WAKE_LOCK'],
  },
  app_apk: {
    // Copying an installed app's APK needs the same visibility apps_list does: without it the package
    // manager answers NameNotFoundException for an app that is installed and extractable.
    permissions: ['android.permission.QUERY_ALL_PACKAGES'],
  },
  apps_list: {
    // Every installed package, including the ones with no launcher icon. On API 30+ package
    // visibility hides any package this app did not declare, and the narrower MAIN/LAUNCHER intent
    // app_icon declares misses a system app with no launcher entry - so an extractor that listed 719
    // packages through the old per-app path would see a fraction of them here. QUERY_ALL_PACKAGES is
    // the declaration that covers the list, and Play restricts it to apps whose core purpose needs it
    // (an extractor, a launcher), so a listing has to state that use case.
    permissions: ['android.permission.QUERY_ALL_PACKAGES'],
  },
  vibrate: {
    permissions: ['android.permission.VIBRATE'],
  },
  vibrate_pattern: {
    permissions: ['android.permission.VIBRATE'],
  },
  fsvc_start: {
    permissions: [
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_DATA_SYNC', // required from API 34 for the dataSync type
    ],
    services: [SERVICE_WORK],
  },
  net: {
    permissions: ['android.permission.ACCESS_NETWORK_STATE'],
  },
  record_start: {
    permissions: ['android.permission.RECORD_AUDIO'],
  },
  // The capabilities added on 6 December. Each entry is keyed by the Ruu function a program calls,
  // so a program that never calls one never declares what it needs: a calculator does not ask for
  // the contact list, and an app that only draws does not advertise that it accepts a share.
  loc_watch: {
    // A continuous watch reads the same two permissions gps does. FINE is the precise fix the
    // listener delivers; COARSE is what Android 12+ offers when the user picks "approximate", and
    // an app that declares only FINE gets no approximate option at all.
    permissions: ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
  },
  contacts_find: {
    permissions: ['android.permission.READ_CONTACTS'],
  },
  sms_send: {
    permissions: ['android.permission.SEND_SMS'],
  },
  sms_inbox: {
    permissions: ['android.permission.READ_SMS'],
  },
  call_watch: {
    // Two permissions for one feature, and they answer different questions. READ_PHONE_STATE is
    // what makes PhoneStateListener fire at all: for an app targeting API 31+, listen() throws
    // SecurityException without it. READ_CALL_LOG is what puts the calling number in the callback -
    // the platform's own documentation for onCallStateChanged says an app without it "will be
    // passed an empty string". So an app with only the first knows the phone is ringing and not who
    // is calling, which is exactly the question the app that asked for this exists to answer; a
    // build that declared only the first would look finished and never work.
    permissions: ['android.permission.READ_PHONE_STATE', 'android.permission.READ_CALL_LOG'],
  },
  call_screen: {
    // The first platform-bound service in the wrapper. The system binds it by class name, so three
    // things have to be in the manifest or the feature is silent: the <service> itself, the
    // BIND_SCREENING_SERVICE permission (the platform binds only a service that requires it, and
    // that permission is what stops any other app binding us), and the
    // android.telecom.CallScreeningService action (which is how the platform finds it). No runtime
    // permission: screening asks for none; the user chooses the screening app in Settings instead.
    services: [{
      name: `${WRAPPER_PKG}.RuuCallScreen`,
      // exported, unlike every other service here, and for a reason: the system binds this one from
      // the telecom process, which is a different app, and a non-exported component cannot be bound
      // from outside its own app at all. The BIND_SCREENING_SERVICE permission below is what keeps
      // that safe - only the system holds it, so no other app can bind us.
      exported: true,
      permission: 'android.permission.BIND_SCREENING_SERVICE',
      actions: ['android.telecom.CallScreeningService'],
    }],
  },
  share_seq: {
    // No permission: the filter is the declaration. A share arrives through an intent-filter on the
    // activity, and the activity also needs launchMode singleTop so a share that arrives while the
    // app is open reaches onNewIntent instead of starting a second copy of the program.
    shareIn: true,
    singleTop: true,
  },
  shortcut_set: {
    // No permission either: a dynamic shortcut is an intent the app hands the launcher. It needs
    // singleTop for the same reason a share does - the shortcut must reach the running program.
    singleTop: true,
  },
  // A widget needs no permission and no component this table can name: its receiver carries a
  // meta-data resource whose id the build assigns while it writes the resource table, so buildAndroid
  // adds that receiver itself (widget.js) and both manifest writers get it through mergeComponents
  // like every other component. These rows exist so the source scan recognises the functions.
  widget_set: {},
  widget_state: {},
  // toast, battery and open need nothing: a Toast, the sticky battery broadcast and an ACTION_VIEW
  // intent are all reachable without a permission.
};

// The channel functions a program mentions, from its own sources only. The stdruu module that
// implements the channel (compiler/stdruu/channel.ruu) defines every one of these names, so
// scanning it would report everything as used; only the program and its own dependencies count.
const STDRUU = fileURLToPath(new URL('../../stdruu/', import.meta.url));
export function channelUses(modules) {
  const used = new Set();
  // Every channel that has a derived need of any kind, not only the ones that need a permission or a
  // component. pick, share, open and camcap ask for nothing in the manifest except the <queries>
  // intent that lets them resolve on API 30+, so scanning only CHANNEL_NEEDS left them out of `used`
  // and their <queries><intent> was never written: the wrapper fired an implicit intent the platform
  // had filtered out, and the program saw "no_handler" for an app that was installed and callable.
  const names = [...new Set([...Object.keys(CHANNEL_NEEDS), ...Object.keys(CHANNEL_INTENTS)])];
  for (const m of modules.values()) {
    if (!m.file) continue;
    const abs = resolve(m.file);
    if (abs.startsWith(STDRUU)) continue;
    let src;
    try { src = readFileSync(abs, 'utf8'); } catch { continue; }
    const text = blank(src);
    for (const n of names) {
      if (used.has(n)) continue;
      if (new RegExp(`\\bchannel::${n}\\b`).test(text)) used.add(n);
    }
  }
  return used;
}

// The network entry points a program can reach by name: Ruu's own net:: (http, sockets, dns) and
// the wrapper's android::http_get/http_post. Both end in a socket on the phone, and a socket without
// INTERNET is a SecurityException at run time, so the permission follows this scan the same way a
// channel's permissions follow channelUses.
const NET_RE = /\bnet::[a-z_]+|\bandroid::http_(?:get|post)\b/;
export function networkUses(modules) {
  for (const m of modules.values()) {
    if (!m.file) continue;
    const abs = resolve(m.file);
    if (abs.startsWith(STDRUU)) continue;
    let src;
    try { src = readFileSync(abs, 'utf8'); } catch { continue; }
    if (NET_RE.test(blank(src))) return true;
  }
  return false;
}

// The manifest's permission list: what the project asked for, plus what the program's own calls
// need. INTERNET is added here rather than left to the author, because the failure it prevents is a
// run-time SecurityException with nothing at build time to show for it.
export function manifestPermissions(userPerms, channelPerms, network, log) {
  const out = [...new Set([...(userPerms || []), ...(channelPerms || [])])];
  if (network && !hasPermission(out, 'android.permission.INTERNET')) {
    out.push('android.permission.INTERNET');
    log?.('manifest: android.permission.INTERNET (this program calls net:: or android::http)');
  }
  return out;
}

// A project may declare components of its own (ruu.json "services"/"receivers"). The wrapper's are
// generated from what the program calls; these are the ones no source scan can see, so the project
// file is the only place they can come from. A name the wrapper already declares is refused rather
// than merged: that is exactly how a hand-written JobService without android:permission used to
// shadow the wrapper's and ship unable to schedule.
export function mergeComponents(wrapperOnes, projectOnes, kind) {
  const out = [...wrapperOnes];
  const names = new Set(out.map((v) => v.name));
  for (const c of projectOnes || []) {
    if (names.has(c.name)) {
      throw new Error(`ruu.json declares a ${kind} "${c.name}", which the wrapper also declares for this program: a component has one declaration, and a second one that disagrees with the first is a component the platform will refuse. Rename it, or drop it and let the wrapper's stand.`);
    }
    names.add(c.name);
    out.push(c);
  }
  return out;
}

// The manifest additions for a set of used channel functions: permissions, receivers, services,
// each deduplicated and in a stable order.
export function wrapperNeeds(used) {
  const permissions = new Set();
  const receivers = new Map();
  const services = new Map();
  let shareIn = false;
  let singleTop = false;
  for (const fn of [...used].sort()) {
    const need = CHANNEL_NEEDS[fn];
    if (!need) continue;
    for (const p of need.permissions ?? []) permissions.add(p);
    for (const r of need.receivers ?? []) receivers.set(r.name, r);
    for (const v of need.services ?? []) services.set(v.name, v);
    // Two things a program needs from the manifest that are not permissions: an intent-filter that
    // lets another app send it something, and the launch mode that keeps that something on the
    // activity that is already running. Both are per-capability, so both come from this one table.
    if (need.shareIn) shareIn = true;
    if (need.singleTop) singleTop = true;
  }
  return {
    permissions: [...permissions].sort(),
    receivers: [...receivers.values()],
    services: [...services.values()],
    shareIn,
    singleTop,
  };
}

// The wrapper dex is copied into every APK byte for byte, so a Java change that was not followed by
// tools/build-wrapper.sh would ship nothing: an emulator run once showed the menu with no autorun
// marker while the Java source did have the branch, because the dex in the tree was older than the
// source. This used to be checked by mtime, which cannot work: a git checkout stamps every file in
// the tree within the same second, in checkout order, so a fresh dex can look older than the Java
// beside it and an edited Java can look the same age as a stale dex. The check is now the same
// source digest tools/build-wrapper.sh records beside the dex: if the recorded digest is the digest
// of the Java in the tree, the dex is the one that Java built, whatever the clocks say. If it is
// not, the build rebuilds and refuses to ship if it cannot.
function wrapperDex(log) {
  const dexUrl = new URL('./wrapper/classes.dex', import.meta.url);
  const digestUrl = new URL('./wrapper/classes.dex.java-sha256', import.meta.url);
  const want = sourceDigest();
  const have = recordedDigest(fileURLToPath(digestUrl));
  if (existsSync(dexUrl) && have === want) return readFileSync(dexUrl);
  const script = fileURLToPath(new URL('../../../tools/build-wrapper.sh', import.meta.url));
  log?.(`wrapper classes.dex was built from different Java (recorded ${have ?? 'nothing'}, sources ${want}): rebuilding it with ${script}`);
  const r = spawnSync('bash', [script], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`the wrapper dex was built from different Java than the sources in this tree and tools/build-wrapper.sh failed, so this build would ship a stale wrapper. The rebuild needs a Java compiler (a JDK on PATH, or RUU_ECJ=/path/ecj.jar) and an Android SDK with d8 (ANDROID_HOME, else ANDROID_SDK_ROOT, else a standard SDK directory); the script names the one it could not find:\n${(String(r.stdout) + String(r.stderr)).trim().slice(-1200)}`);
  }
  const after = recordedDigest(fileURLToPath(digestUrl));
  if (!existsSync(dexUrl) || after !== want) throw new Error(`tools/build-wrapper.sh ran but the dex it left does not match the Java in the tree (recorded ${after ?? 'nothing'}, sources ${want})`);
  return readFileSync(dexUrl);
}

// What a --type produces, named as what it is. A bundle is not an APK: `--type=release-aab` used to
// print "apk built: <path>.aab" and "apk: native libraries ...", so a reader who trusts the output
// believes they got an APK. Every message on the build path names the artifact through these, so
// the words cannot drift from the type again.
export function artifactWord(type) { return type === 'release-aab' ? 'aab' : 'apk'; }
export function artifactTitle(type) { return type === 'release-aab' ? 'AAB' : 'APK'; }
// The two lines that name the artifact a build wrote, for the CLI's two call sites (a loose entry and
// a project zip): one function, so neither can print a word the other does not.
export function builtLine(r) { return `${artifactWord(r.type)} built: ${r.outPath}\nsha256 ${r.sha256}\n`; }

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
    splash: raw.splash ?? null,
    permissions: raw.permissions ?? [],
    services: raw.services ?? [],
    receivers: raw.receivers ?? [],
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
    // --lto reaches the llvm emit: on Android the .so is all of the app's code, so it is where
    // link-time optimization has the most to give (see the android branch of crossEmit).
    lto: !!raw.lto,
    gate: !!raw.gate,
    fullBleed: !!raw.fullBleed,
    link: raw.link ?? [],
    links: raw.links ?? [],
    queries: raw.queries ?? [],
    // android:largeHeap and android:windowSoftInputMode are opt-in: a Ruu app ships without them
    // unless the project asks, so the platform default stands (manifest-attrs.js).
    //
    // android:allowBackup is the one attribute whose PLATFORM DEFAULT is not safe here, so it is
    // written as false unless the project asks for true. The wrapper publishes the keyboard's text
    // to kbd_text.txt in the app's files directory on every keystroke - that is how a Ruu program
    // receives text at all - and Auto Backup would take that directory off the device. A project
    // that wants its state to follow the user to a new phone sets allowBackup: true and gets it.
    allowBackup: raw.allowBackup ?? false,
    largeHeap: raw.largeHeap,
    windowSoftInputMode: softInputMode(raw.windowSoftInputMode),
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
  // RUU_KEYSTORE points the default keystore somewhere that survives the machine that made it
  // (a synced folder, an external drive). A signing key that lives only in ~/.ruu dies with the
  // home directory, and an app signed with the replacement key can never be updated over the old
  // one. --keystore on the command line still wins over this.
  const env = process.env.RUU_KEYSTORE;
  if (env && env.trim() !== '') return env;
  return join(homedir(), '.ruu', 'keystore', 'debug.json');
}

// A keystore file only ever appears complete, and it is created rather than overwritten. Every build
// that is not given --keystore needs the default keystore, so on a machine that has never built for
// Android two builds running at once both find it absent and both make one. writeFileSync truncates
// the file it is about to fill, which is how one build read the other's empty keystore and died with
// "ruu build android: Unexpected end of JSON input" (release run 47859410787), and the other half of
// the same race is two different keys: the second APK is then signed by a key that is no longer in
// the file, so it can never be installed over the first.
//
// So the JSON is written to a unique temporary file beside it, and link(2) - which fails with EEXIST
// rather than replacing what is there - is what puts it at the final name. Exactly one creator wins,
// and the loser reads the winner's complete file and signs with the key in it. A rename would not
// do: it replaces whatever is there, so two creators would both "succeed" and the second would
// silently drop the key the first APK was already signed with.
function writeKeystoreTemp(out, body) {
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(out), `.${basename(out)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(tmp, body, { mode: 0o600 });
  return tmp;
}

const keystoreCertSha256 = (certB64) => createHash('sha256').update(Buffer.from(certB64, 'base64')).digest('hex');

export function keygen({ out, alias = 'debug', cn = 'Ruu Debug', passFile = null, force = false, join = false }) {
  // An app's signing key cannot be regenerated: a new key means the installed app can never be
  // updated. So a second keygen for an alias that already exists in this file is refused, and
  // the existing file is left byte for byte as it was, unless the caller passes force.
  //
  // join=true is for the build path, which needs a keystore only in order to sign. A build that
  // found the default keystore absent and then found one here did not ask for a new key: another
  // build won the race the two-build test in tests/android_keystore_race.test.js describes, and the
  // right answer is to sign with the key that is already in the file rather than to refuse. The CLI
  // keeps the refusal, because a person running keygen wants to be told the alias exists.
  if (!force && existsSync(out)) {
    const prev = JSON.parse(readFileSync(out, 'utf8'));
    if (prev.keys && prev.keys[alias]) {
      if (join) return { out, alias, certSha256: keystoreCertSha256(prev.keys[alias].cert_b64) };
      throw new Error(`keystore ${out} already has a key for alias '${alias}'; refusing to replace it (an app signed with the old key could no longer be updated). Use another --out or --alias, or pass --force to replace it on purpose.`);
    }
  }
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
  const before = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null;
  // A key that is already in the file is never replaced here: an APK may already be signed with it,
  // and a replaced key is an app that can never be installed over the old one. The check at the top of
  // this function covers the keystore that was there when keygen was called; this covers the one that
  // appeared while the key was being generated, which is exactly the race. (The first draft of this
  // fix missed that case and the two-build test below caught it: the loser generated a key, found the
  // winner's file, and merged over it, leaving one APK signed by a key the file no longer held.)
  if (before?.keys?.[alias] && !force) return { out, alias, certSha256: keystoreCertSha256(before.keys[alias].cert_b64) };
  const ks = before ?? { type: 'ruu-keystore-v1', keys: {} };
  ks.keys[alias] = rec;
  const tmp = writeKeystoreTemp(out, JSON.stringify(ks, null, 2));
  try {
    if (before) {
      // Adding an alias to a keystore that is already there: the rename still keeps a reader from
      // ever seeing a half-written file, which is the other half of the failure this is here to stop.
      renameSync(tmp, out);
      return { out, alias, certSha256: keystoreCertSha256(rec.cert_b64) };
    }
    try {
      linkSync(tmp, out);
      return { out, alias, certSha256: keystoreCertSha256(rec.cert_b64) };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    // Another build created the keystore between the read and the link. Its file is complete,
    // because a keystore only ever appears through a link of a complete temporary, so sign with the
    // key that is in it rather than the one just generated.
    const won = JSON.parse(readFileSync(out, 'utf8'));
    if (won.keys?.[alias]) return { out, alias, certSha256: keystoreCertSha256(won.keys[alias].cert_b64) };
    // It has the file but not this alias: add ours and keep theirs.
    won.keys = { ...(won.keys ?? {}), [alias]: rec };
    const tmp2 = writeKeystoreTemp(out, JSON.stringify(won, null, 2));
    try { renameSync(tmp2, out); } finally { rmSync(tmp2, { force: true }); }
    return { out, alias, certSha256: keystoreCertSha256(rec.cert_b64) };
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function loadKey({ keystorePath, alias = 'debug', passFile = null }) {
  const ks = JSON.parse(readFileSync(keystorePath, 'utf8'));
  const rec = ks.keys?.[alias];
  if (!rec) {
    // The keystore is this file's own JSON format, so the aliases it holds are right here:
    // naming them, and the keygen call that adds one, is what the reader needs next.
    const have = Object.keys(ks.keys ?? {});
    const which = have.length ? `the aliases in it are ${have.map((a) => `'${a}'`).join(', ')}` : 'it holds no keys yet';
    throw new Error(`keystore ${keystorePath} has no alias '${alias}': ${which}. Add one with 'ruu keygen --out=${keystorePath} --alias=${alias} --cn="Your Name"'`);
  }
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

// A deep link, declared as "scheme://host/path" or "scheme:" (host and path optional).
//   myapp://open           scheme myapp, host open
//   myapp://open/detail    scheme myapp, host open, pathPrefix /detail
//   myapp:                 scheme myapp, any host
// http and https are refused by name: Android gives those to a browser unless the app verifies
// domain ownership with assetlinks.json, which this build cannot do, and claiming one would take
// links away from the browser on the device.
export function parseLink(spec) {
  const s = String(spec).trim();
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):(?:\/\/([^/\s]+))?(\/[^\s]*)?$/.exec(s);
  if (!m) throw new Error(`--links '${s}' is not a link: write it as scheme://host or scheme: (for example myapp://open)`);
  const scheme = m[1].toLowerCase();
  if (scheme === 'http' || scheme === 'https') {
    throw new Error(`--links '${s}': a Ruu app cannot claim http or https. Android grants those only to an app that proves it owns the domain (assetlinks.json), which this build does not do, and claiming one would take links away from the browser. Use a scheme of your own, like myapp://open`);
  }
  if (scheme.length < 2) throw new Error(`--links '${s}': the scheme '${scheme}' is too short; Android wants at least two characters (myapp, not a)`);
  const host = m[2];
  if (host !== undefined && !/^[A-Za-z0-9.*-]+$/.test(host)) throw new Error(`--links '${s}': the host '${host}' is not a host name (letters, digits, dots and dashes)`);
  const pathPrefix = m[3];
  return { scheme, host, pathPrefix };
}
export function parseLinks(list) { return (list ?? []).flatMap((x) => String(x).split(',')).filter((x) => x.trim()).map(parseLink); }

// A package name in <queries>. Only declared names can be there: a name built at run time cannot be
// listed in a manifest, and open_app of an undeclared package answers no_handler on Android 11+.
export function parseQueries(list) {
  const out = [];
  for (const raw of (list ?? []).flatMap((x) => String(x).split(','))) {
    const q = raw.trim();
    if (!q) continue;
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(q)) throw new Error(`--queries '${q}' is not a package name (like com.whatsapp)`);
    if (!out.includes(q)) out.push(q);
  }
  return out;
}

// Assets that only a build flag puts in the package. Both output paths write them from this one
// table, because the wrapper finds them by name in assets/: a flag that reached the APK and not the
// AAB is the same project behaving differently depending on which --type was asked for.
export const BUILD_ASSETS = {
  fullBleed: { name: 'assets/ruu_fullbleed', text: 'full bleed requested at build time\n' },
  gate: { name: 'assets/ruu_gate', text: 'report gate requested at build time\n' },
};

// A PROJECT'S OWN assets/ DIRECTORY, walked recursively, as zip entries at the names the project
// gave them. This is how a model, a font or any other data file ships inside the app instead of
// being pushed into the app's files directory by hand after install: `asset::read` and
// `asset::read_range` reach anything under assets/ by name, and until this existed only the two
// build-time markers below were ever packaged.
//
// STORED, NOT DEFLATED, and that is load-bearing rather than an oversight. compiler/backend/apk/
// zip.js writes method 0 in both the local header and the central directory, which is what makes
// asset::read_range's seek work at all: a stored entry's payload sits at a fixed offset that the
// AssetManager will open and read from a given position, and a deflated one does not. A later
// "optimisation" that compresses a 19 MB model would break the seek, and the failure on a phone
// would be a read that returns the wrong bytes or nothing at all, with no obvious cause. The cost of
// not compressing is exactly the size of the files: the zip is the sum of them plus headers.
//
// Sorted, so two builds of the same project produce the same package: a zip whose entry order
// follows the filesystem's is a zip that differs from itself between machines.
export function readProjectAssets(appFile) {
  const dir = join(dirname(appFile), 'assets');
  const out = [];
  const walk = (abs, rel) => {
    let ents;
    try { ents = readdirSync(abs, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) {
      const childAbs = join(abs, e.name);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      // A symlink is followed only when it points at a file: a link to a directory is a way to walk
      // out of the project or into a cycle, and neither belongs in a package.
      if (e.isDirectory()) walk(childAbs, childRel);
      else if (e.isFile()) out.push({ name: `assets/${childRel}`, data: readFileSync(childAbs) });
    }
  };
  walk(dir, '');
  return out;
}

// The manifest a build declares, as one object both writers read: the APK's binary AXML writer
// (axml.js writeManifest) and the AAB's protobuf one (proto.js writeManifestPb).
//
// This used to be assembled twice, once inline in buildAndroid and once inline in buildAab, and the
// two drifted: orientation, minSdk and targetSdk were written into the APK's manifest and dropped by
// the AAB's, so a ruu.json asking for landscape or for minSdk 21 built one app as an APK and a
// different app as a bundle, with nothing in the output saying so. One spec, two writers: a field
// cannot reach one output only, and a test can compare the two outputs field by field.
//
// The one field the writers treat differently on purpose is `debuggable`, which is not in here: a
// debug APK must stay debuggable for `adb shell run-as`, and a bundle must never be debuggable, so
// buildAndroid adds it to the APK spec alone.
export function manifestSpec(raw) {
  return {
    pkg: raw.pkg,
    versionCode: raw.versionCode ?? 1,
    versionName: raw.versionName ?? '1.0',
    label: raw.label ?? raw.pkg,
    iconResId: raw.iconPath ? 0x7f010000 : 0,
    // The activity theme is also the post-splash theme (the platform has no second one), so a project
    // with a launch screen points it at the style the resource table assigns, which carries the same
    // colour as the window background in both configs.
    themeResId: raw.themeStyleId ?? (raw.fullscreen ? THEME_FULLSCREEN : THEME_WINDOWED),
    permissions: raw.permissions ?? [],
    activity: `${WRAPPER_PKG}.MainActivity`,
    // Rotation must not restart the program: the activity handles the configuration changes itself
    // (see CONFIG_CHANGES_ROTATION in axml.js) and the wrapper hands the new surface size to Ruu.
    configChanges: CONFIG_CHANGES_ROTATION,
    // singleTop keeps a deep link, a share or a shortcut on the activity that is already running
    // (onNewIntent) instead of starting a second instance of the app - a second instance is a
    // second run of main() with its own state, and the share that caused it would land on a
    // program that had just started instead of the one the user was looking at.
    launchMode: (raw.links ?? []).length || raw.singleTop ? 1 : undefined,
    // An app that reads a share declares the ACTION_SEND filter; see manifest-attrs.js SHARE_FILTER.
    receiveShare: !!raw.receiveShare,
    links: raw.links ?? [],
    queries: raw.queries ?? [],
    receivers: raw.receivers ?? [],
    services: raw.services ?? [],
    // Which channels the program can reach; manifest-attrs.js turns that into <queries><intent> and
    // <uses-feature> entries.
    channels: raw.channels ?? [],
    // Whether the program reaches the network by name (net::, android::http); manifestViolations
    // uses it to insist on INTERNET.
    network: !!raw.network,
    allowBackup: raw.allowBackup,
    largeHeap: raw.largeHeap,
    windowSoftInputMode: raw.windowSoftInputMode,
    orientation: raw.orientation ?? null,
    minSdk: raw.minSdk,
    // RUU_TARGET_SDK is the only way to move the target SDK, so it is read in one place: both
    // writers default to 35, and a value from the command line or ruu.json wins over the env.
    targetSdk: raw.targetSdk ?? (Number(process.env.RUU_TARGET_SDK) || undefined),
  };
}
// The ABIs one APK carries, in this order. arm64-v8a first, because that is the library every
// build before x86_64 shipped and its bytes must not change; x86_64 is what makes the emulator
// run the code natively instead of through Google's ARM translation (and what lets a lighter
// google_atd image, which has no translation layer, install the APK at all: it answers an
// arm64-only APK with INSTALL_FAILED_NO_MATCHING_ABIS).
export const ANDROID_ABIS = [
  { abi: 'arm64-v8a', target: 'aarch64-linux-android' },
  { abi: 'x86_64', target: 'x86_64-linux-android' },
];

// opts: { appFile, pkg, label, iconPath, permissions[], versionCode, versionName,
//         type: 'debug-apk'|'release-apk'|'release-aab', keystorePath, keyAlias, passFile,
//         outDir, compileFileToIr, getBackend, projectFor, capabilityErrors, loadFile, capList, log }
export async function buildAndroid(opts) {
  const {
    appFile, pkg, label, iconPath, permissions, versionCode = 1, versionName = '1.0',
    type = 'debug-apk', lto = false, fullscreen = true, orientation = null, minSdk, targetSdk, keystorePath, keyAlias, passFile, outDir,
    compileFileToIr, getBackend, projectFor, capabilityErrors, loadFile, capList, netAllow = [], link = [], gate = false, fullBleed = false, log,
    links = [], queries = [], allowBackup, largeHeap, windowSoftInputMode, splash = null,
    services: projectServices = [], receivers: projectReceivers = [],
  } = opts;
  if (type !== 'debug-apk' && type !== 'release-apk' && type !== 'release-aab') throw new Error(`unknown --type '${type}' (known: debug-apk, release-apk, release-aab)`);
  // classes.dex is used verbatim (see axml.js): the wrapper keeps its own package, so
  // no string table, index or offset in it depends on the app's package name.

  // The rule, not just the verdict: Android wants a reverse-domain name and the app name is
  // what a reader types first.
  // The same rule the project file uses (manifest-attrs.js packageProblem), so a flag and a ruu.json
  // cannot disagree about what a package name is.
  const pkgProblem = packageProblem(pkg);
  if (pkgProblem) throw new Error(`--package '${pkg}' ${pkgProblem}`);

  const backend = getBackend('llvm');
  const avail = backend.available();
  if (!avail.ok) throw new Error(`backend 'llvm' is not available here: ${avail.reason}`);
  const buildCtx = await projectFor(appFile);
  const programModules = loadFile(appFile, buildCtx).modules;
  const capErrs = await capabilityErrors(appFile, programModules);
  if (capErrs.length) throw new Error(capErrs.join('\n'));
  const { optimized } = compileFileToIr(appFile, buildCtx);
  if (!optimized.env.fns.has('main')) throw new Error('app has no main()');
  const soFiles = [];
  for (const { abi, target } of ANDROID_ABIS) {
    let artifact;
    try {
      artifact = backend.emit(optimized, {
        link, target, jniClass: `${WRAPPER_PKG}.Program`,
        ...androidEmitPolicy(capList(), netAllow),
        // Android: the OS app sandbox is the boundary, so os::env/os::args and absolute app-data paths work by default
        mode: 'release', lto, title: pkg,
      });
    } catch (e) {
      // A checkout that has the arm64 vendored archives but not the x86_64 ones keeps building the
      // arm64-only APK it built before this ABI existed: the failure names a missing archive for
      // this target, and refusing the whole build would be a regression for a working setup. Any
      // other failure - a compiler error, a missing toolchain, a rejected construct - is a real one
      // and stops the build, because an x86_64 library that silently does not exist is exactly the
      // failure this ABI is here to end.
      const missingArchive = e?.name === 'UnsupportedByBackend' && /archive/i.test(e.message);
      // A second way the same thing happens: the target links but the linker cannot resolve a symbol
      // in this toolchain. Run 47607312554 hit exactly that on every android example -
      // "cross-compiling for x86_64-linux-android failed: ld.lld: error: undefined symbol:
      // __tls_get_addr" - and because only a missing archive was tolerated, thirteen example builds
      // went red on a library that is an addition, not a requirement. The arm64 library is what
      // every build before this ABI shipped, so a toolchain that cannot make the x86_64 one gets the
      // arm64-only APK it got before, with the reason in the log.
      const crossLinkFailed = /cross-compiling for [a-z0-9_]+-linux-android failed/.test(String(e?.message ?? ''));
      if ((missingArchive || crossLinkFailed) && abi !== ANDROID_ABIS[0].abi) {
        log?.(`${artifactWord(type)}: no ${abi} native library (${String(e.message).split('\n')[0]}); the ${artifactTitle(type)} carries ${soFiles.map((s) => s.abi).join(', ') || 'no ABI'} only`);
        continue;
      }
      throw e;
    }
    // What the backend could not include, said out loud in the build's own output: a tree with a
    // half-built vendor directory produces a smaller library and a working APK, which is the kind of
    // difference nobody finds until something text-shaped fails on a device.
    for (const w of artifact.warnings ?? []) log?.(`warning: ${w}`);
    const soFile = artifact.files.find((f) => f.path.endsWith('.so'));
    if (!soFile) throw new Error(`llvm backend did not produce a .so for ${target}`);
    // Emulated TLS leaves an undefined __emutls_get_address in the .so; Android's linker then refuses
    // to load the whole library and the app opens to nothing. Refuse to package such a library.
    // x86_64 is emulated on purpose and defines the function in the runtime (see the RUU_ANDROID
    // block in llvm.js), so the name being present there is the library's own code, not a hole; the
    // symbol table is what says which, and tests/android_abi.test.js checks that it is defined and
    // that no TLS symbol is left undefined.
    if (abi !== 'x86_64' && Buffer.from(soFile.contents).includes('__emutls_get_address')) {
      throw new Error(`the Android library for ${abi} references __emutls_get_address (emulated thread-local storage). Android cannot resolve it, so the app would fail to load on the device. The build must use native TLS for this target (-fno-emulated-tls).`);
    }
    soFiles.push({ abi, contents: soFile.contents });
  }
  log?.(`${artifactWord(type)}: native libraries for ${soFiles.map((s) => s.abi).join(', ')}`);

  const dex = wrapperDex(log);

  // Permissions and components follow usage: what the program can actually call decides what the
  // manifest declares. An app that never sets an alarm ships without an alarm permission.
  const used = channelUses(programModules);
  const needs = wrapperNeeds(used);
  // A widget is the one capability whose declarations depend on resource ids the build itself assigns:
  // the receiver's meta-data points at the AppWidgetProviderInfo, and the layout's view id has to be
  // the one the program updates. So the resource table is written first, here, and the ids it returns
  // are what the manifest and the wrapper's asset file carry. The table, the receiver and the asset
  // file are computed once and handed to the writers, so an output cannot carry half of it.
  const widgetOn = used.has('widget_set') || used.has('widget_state');
  const resEntries = [];
  if (iconPath) resEntries.push({ type: 'mipmap', name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' });
  if (widgetOn) resEntries.push(...widgetEntries());
  // The launch screen is resources too: one style, written in two configs (the API 31 splash
  // attributes, and the same colour as the window background everywhere). It is in this list and not
  // in a file of its own so the manifest's android:theme points at the id this table assigns.
  if (splash) resEntries.push(...splashEntries(splash, fullscreen ? THEME_FULLSCREEN : THEME_WINDOWED));

  const resTable = resEntries.length ? writeResourceTable(pkg, resEntries) : null;
  const themeStyleId = splash ? resTable.ids.get(`style/${SPLASH_STYLE}`) : undefined;
  const widgetIds = widgetOn ? {
    info: resTable.ids.get(`xml/${WIDGET_INFO}`),
    layout: resTable.ids.get(`layout/${WIDGET_LAYOUT}`),
    text: resTable.ids.get(`id/${WIDGET_TEXT_ID}`),
  } : null;

  const network = networkUses(programModules);
  const allPerms = manifestPermissions(permissions, needs.permissions, network, log);
  if (needs.permissions.length) log?.(`manifest: ${needs.permissions.join(', ')} (from the channel calls this program can reach)`);
  // A name the platform does not define is not a permission: it is never granted, never listed in
  // settings, and it fails neither the build nor the install, so the app just quietly lacks the
  // access someone thought they asked for. Warn and name it. Not an error: a third-party permission
  // (com.example.permission.X) is real and simply unknown to this list.
  const unknownPerms = allPerms.filter((p) => {
    const name = typeof p === 'string' ? p : p?.name;
    return name && name.startsWith('android.permission.') && !KNOWN_PERMISSIONS.has(name);
  }).map((p) => (typeof p === 'string' ? p : p.name));
  for (const name of unknownPerms) {
    log?.(`warning: ${name} is not a permission the Android platform defines (checked API ${targetSdk ?? 35}); it will never be granted. Check the spelling, or drop it.`);
  }
  const deepLinks = parseLinks(links);
  const openQueries = parseQueries(queries);
  if (deepLinks.length) log?.(`manifest: deep links ${deepLinks.map((l) => `${l.scheme}://${l.host ?? '*'}`).join(', ')} (launchMode singleTop)`);
  if (openQueries.length) log?.(`manifest: <queries> ${openQueries.join(', ')}`);
  const spec = manifestSpec({
    pkg, versionCode, versionName, label: label ?? pkg, iconPath, fullscreen, orientation, minSdk, targetSdk,
    permissions: allPerms, network,
    receivers: mergeComponents([...(needs.receivers || []), ...(widgetOn ? [widgetReceiver(widgetIds.info)] : [])], projectReceivers, 'receiver'),
    services: mergeComponents(needs.services, projectServices, 'service'),
    // The three opt-in attributes: accepted by the CLI and by ruu.json since they were added, and
    // dropped here until the AAB audit, so neither output carried them and nothing said so.
    allowBackup, largeHeap, windowSoftInputMode, themeStyleId,
    links: deepLinks, queries: openQueries,
    // The two manifest facts that are not permissions: the share filter, and the launch mode that
    // keeps a share or a shortcut on the running activity (wrapperNeeds, above).
    receiveShare: needs.shareIn,
    singleTop: needs.singleTop,
    // The channels this program can reach decide which implicit intents the <queries> element has to
    // cover: package visibility filters implicit resolution too (manifest-attrs.js).
    channels: [...used],
  });
  // A release APK must not be debuggable: a debugger can attach to it and `adb shell run-as`
  // can read its private data, and Play refuses it. A debug APK must stay debuggable, because
  // run-as is the only way to read an app's own files off a CI emulator.
  // The same resolved spec goes to both writers: buildAab used to get the unresolved one, so a
  // release bundle carried debuggable=true while the APK of the same project did not.
  const resolved = { ...spec, debuggable: type === 'debug-apk' };
  // Refuse to package a manifest the platform will refuse to honour. Every entry here is a failure
  // that would otherwise surface on a phone: a job that never schedules, a socket that throws, a
  // foreground service that cannot start.
  const bad = manifestViolations(resolved);
  if (bad.length) throw new Error(`the generated manifest would not work on a device:\n  ${bad.join('\n  ')}`);
  const manifest = writeManifest(resolved);

  if (type === 'release-aab') return buildAab({ spec: resolved, iconPath, fullBleed, gate, dex, sos: soFiles, keystorePath, keyAlias, passFile, outDir, log, splash, resources: resEntries, resourceIds: resTable?.ids ?? null, widget: widgetOn ? { ids: widgetIds, entries: resEntries, files: widgetFiles(widgetIds) } : null, projectAssets: readProjectAssets(appFile) });

  const entries = [{ name: 'AndroidManifest.xml', data: manifest, align: 4 }];
  entries.push({ name: 'classes.dex', data: dex, align: 4 });
  // The report gate ("1. Load the library only / 2. ... / 3. Run the program") is the test harness.
  // A normal build opens straight into the program; only an explicit --report-gate build carries
  // this marker, which the wrapper looks for in its assets.
  // --full-bleed: the surface covers the whole window, under the system bars; the wrapper then applies no insets.
  if (fullBleed) entries.push({ name: BUILD_ASSETS.fullBleed.name, data: Buffer.from(BUILD_ASSETS.fullBleed.text) });
  if (gate) entries.push({ name: BUILD_ASSETS.gate.name, data: Buffer.from(BUILD_ASSETS.gate.text) });
  if (resTable) {
    entries.push({ name: 'resources.arsc', data: resTable.table, align: 4 });
    if (iconPath) entries.push({ name: 'res/mipmap-xxxhdpi/ic_launcher.png', data: readFileSync(iconPath) });
    if (splash?.iconPath) entries.push({ name: `res/mipmap-xxxhdpi/${SPLASH_ICON}.png`, data: readFileSync(splash.iconPath) });
    if (widgetOn) {
      for (const f of widgetFiles(widgetIds)) entries.push({ name: f.path, data: f.data });
      // The wrapper has no R class, so the ids it references at run time travel in an asset file: the
      // launcher inflates the layout by id, and RemoteViews addresses the TextView by id.
      entries.push({ name: 'assets/ruu_widget_ids', data: Buffer.from(`layout ${widgetIds.layout}\ntext ${widgetIds.text}\n`) });
    }
  }
  // THE PROJECT'S assets/, at the names the project gave them. One list for both output types (see
  // the AAB below), because a project whose data file ships in the APK and not the bundle is the
  // same project behaving differently depending on which --type was asked for.
  const projectAssets = readProjectAssets(appFile);
  for (const a of projectAssets) {
    if (entries.some((e) => e.name === a.name)) throw new Error(`assets/ name collision: the project's ${a.name} is already a build-time asset; rename the project's file`);
    entries.push(a);
  }
  for (const s of soFiles) entries.push({ name: `lib/${s.abi}/libprogram.so`, data: s.contents, align: 16384 });

  const { zip, cdStart, cdEnd } = writeZip(entries);

  let ksPath = keystorePath;
  let alias = keyAlias ?? (type === 'debug-apk' ? 'debug' : 'release');
  if (!ksPath) {
    ksPath = keystoreDefaultPath();
    if (!existsSync(ksPath)) {
      // join: another build may create this keystore between the check above and the call below,
      // which is the race tests/android_keystore_race.test.js exists for. A build signs with the key
      // that is there rather than refusing; only an explicit keygen refuses an existing alias.
      const k = keygen({ out: ksPath, alias: 'debug', cn: 'Ruu Debug', join: true });
      log(`ruu keygen: generated debug key (${k.certSha256.slice(0, 16)}...) -> ${ksPath}`);
    }
  }
  const { keyObj, cert } = loadKey({ keystorePath: ksPath, alias, passFile });
  const signed = signApkV2(zip, cdStart, cdEnd, keyObj, cert);

  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${pkg}-${type === 'debug-apk' ? 'debug' : 'release'}.apk`);
  writeFileSync(outPath, signed);
  const sha = createHash('sha256').update(signed).digest('hex');
  return { outPath, sha256: sha, pkg, type, keystore: ksPath, alias, abis: soFiles.map((s) => s.abi) };
}

// release-aab: base module with proto manifest + resources.pb, JAR (v1) signed. Bundletool turns it into split/universal APKs.
// The bundle's table, from the APK's entry list: a file resource is a PNG (fileType 1) or compiled XML
// (2), an entry with a value instead of a path is an id, and a style is ONE entry carrying a value per
// config - which is what keeps the API 31 splash and the default one on the single id the manifest
// points at. Exported so a test can hold both writers to the same ids.
export function resourcePbEntries(resources, ids) {
  const resolve = (ref) => {
    const id = ids?.get(ref);
    if (id === undefined) throw new Error(`resources.pb: '${ref}' is not an entry in the APK's table, so the bundle cannot reference it`);
    return id;
  };
  const out = [];
  const seen = new Set();
  for (const e of resources) {
    const key = `${e.type}/${e.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const variants = resources.filter((v) => v.type === e.type && v.name === e.name);
    if (e.items !== undefined) {
      out.push({
        name: e.name, type: e.type,
        configs: variants.map((v) => ({
          sdkVersion: v.config?.sdkVersion ?? 0,
          // A style item that names another entry carries a string ref here and an id in the table; the
          // bundle needs the id, and it must be the id the APK's table assigned.
          style: { parent: v.parent, items: v.items.map((it) => (it.ref !== undefined ? { ...it, ref: resolve(it.ref) } : it)) },
        })),
      });
    } else if (e.path !== undefined) {
      out.push({ name: e.name, type: e.type, path: e.path, density: e.type === 'mipmap' ? 640 : undefined, fileType: e.type === 'mipmap' ? 1 : 2 });
    } else {
      out.push({ name: e.name, type: e.type, idEntry: true });
    }
  }
  return out;
}

function buildAab({ spec, iconPath, fullBleed = false, gate = false, dex, sos, keystorePath, keyAlias, passFile, outDir, log, splash = null, resources = [], resourceIds = null, widget = null, projectAssets = [] }) {
  const manifestPb = writeManifestPb(spec);
  const payload = [
    { name: 'BundleConfig.pb', data: bundleConfigPb() },
    { name: 'base/manifest/AndroidManifest.xml', data: manifestPb },
    { name: 'base/dex/classes.dex', data: dex },
  ];
  // assets/ in the base module is assets/ in every APK bundletool builds from it, so the two
  // build-time markers the wrapper reads by name ship here too.
  if (fullBleed) payload.push({ name: `base/${BUILD_ASSETS.fullBleed.name}`, data: Buffer.from(BUILD_ASSETS.fullBleed.text) });
  if (gate) payload.push({ name: `base/${BUILD_ASSETS.gate.name}`, data: Buffer.from(BUILD_ASSETS.gate.text) });
  // The bundle's resource table, from the same entries the APK's table was written from: one list, so
  // an id the manifest references is the id both outputs assign. fileType 2 marks the widget's two
  // documents as compiled XML; an id entry is an empty Id message.
  // The bundle's table is the APK's list, entry for entry, so the two outputs cannot assign different
  // ids to the same name. A file resource is a PNG (fileType 1) or compiled XML (2); an entry with a
  // value instead of a path is an id; a style is ONE entry carrying a value per config, which is what
  // keeps the API 31 splash and the default one on the single id the manifest points at.
  const resPb = resourcePbEntries(resources, resourceIds);
  if (resPb.length) {
    payload.push({ name: 'base/resources.pb', data: writeResourcesPb(spec.pkg, resPb, 'ruu') });
    if (iconPath) payload.push({ name: 'base/res/mipmap-xxxhdpi/ic_launcher.png', data: readFileSync(iconPath) });
    if (splash?.iconPath) payload.push({ name: `base/res/mipmap-xxxhdpi/${SPLASH_ICON}.png`, data: readFileSync(splash.iconPath) });
    if (widget) {
      for (const f of widget.files) payload.push({ name: `base/${f.path}`, data: f.data });
      payload.push({ name: 'base/assets/ruu_widget_ids', data: Buffer.from(`layout ${widget.ids.layout}\ntext ${widget.ids.text}\n`) });
    }
  }
  // The project's own assets, in the base module's assets/, which is assets/ in every APK the
  // bundle produces: the same names the APK path writes, from the same walk.
  for (const a of projectAssets) {
    if (payload.some((e) => e.name === `base/${a.name}`)) throw new Error(`assets/ name collision: the project's ${a.name} is already a build-time asset; rename the project's file`);
    payload.push({ name: `base/${a.name}`, data: a.data });
  }
  for (const s of sos) payload.push({ name: `base/lib/${s.abi}/libprogram.so`, data: s.contents });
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
  const outPath = join(outDir, `${spec.pkg}-release.aab`);
  writeFileSync(outPath, zip);
  return { outPath, sha256: createHash('sha256').update(zip).digest('hex'), pkg: spec.pkg, type: 'release-aab', keystore: ksPath, alias, abis: sos.map((s) => s.abi) };
}
