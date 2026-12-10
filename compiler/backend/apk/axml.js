// apk/axml.js: binary AndroidManifest.xml writer + minimal resources.arsc writer.
// Pure JS, no SDK: produces bytes that aapt2/apksigner (verification only) accept.

function u16(n) { const b = Buffer.alloc(2); b.writeUInt16LE(n & 0xffff); return b; }
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }
function chunkHeader(type, headerSize, size) { return Buffer.concat([u16(type), u16(headerSize), u32(size)]); }

// UTF-8 string pool (sorted not required; dedup applied).
function stringPool(strings) {
  const uniq = [];
  const idx = new Map();
  for (const s of strings) if (!idx.has(s)) { idx.set(s, uniq.length); uniq.push(s); }
  const dataParts = [];
  const offsets = [];
  let off = 0;
  for (const s of uniq) {
    const b = Buffer.from(s, 'utf8');
    offsets.push(off);
    const lenBytes = b.length < 128 ? [b.length] : [0x80 | (b.length >> 8), b.length & 0xff];
    const ulenBytes = s.length < 128 ? [s.length] : [0x80 | (s.length >> 8), s.length & 0xff];
    const ent = Buffer.concat([Buffer.from(ulenBytes), Buffer.from(lenBytes), b, Buffer.from([0])]);
    dataParts.push(ent);
    off += ent.length;
  }
  const headerSize = 28;
  const stringsStart = headerSize + uniq.length * 4;
  let size = stringsStart + off;
  const pad = (4 - (size % 4)) % 4;
  size += pad;
  const header = Buffer.concat([
    chunkHeader(0x0001, headerSize, size),
    u32(uniq.length), u32(0), u32(0x00000100), u32(stringsStart), u32(0),
  ]);
  return { buf: Buffer.concat([header, ...offsets.map(u32), ...dataParts, Buffer.alloc(pad)]), idx };
}

// android attr resource ids. Every one here is checked against android-35's android.jar: read the
// int constants out of android.R$attr in the platform jar, not out of memory. A wrong id does not
// fail the build - the platform simply ignores an attribute it does not know - so a mistake here is
// silent until someone runs the app. android:screenOrientation was 0x01010227, which is
// android:privateImeOptions, so "orientation" in ruu.json never locked anything; it is 0x0101001e.
const A_THEME = 0x01010000;
const A_LABEL = 0x01010001;
const A_ICON = 0x01010002;
import { withStorageSplit } from './permissions.js';
import { applicationAttributes, usesFeatures, queryIntents, SHARE_FILTER } from './manifest-attrs.js';

const A_NAME = 0x01010003;
const A_DEBUGGABLE = 0x0101000f; // android:debuggable
const A_EXPORTED = 0x01010010;
const A_LAUNCH_MODE = 0x0101001d; // android:launchMode
const A_SCREEN_ORIENTATION = 0x0101001e; // android:screenOrientation (was 0x01010227: privateImeOptions)
const A_PERMISSION = 0x01010006;
// android:maxSdkVersion (0x01010271): the highest API level at which a <uses-permission> still means
// anything. Without it the storage permissions ask for grants the platform stopped handing out.
const A_MAX_SDK_VERSION = 0x01010271; // android:permission
const A_CONFIG_CHANGES = 0x0101001f; // android:configChanges
const A_MIME_TYPE = 0x01010026; // android:mimeType, on <data> and in <queries>
// android:resource (0x01010025): on <meta-data>, and the only way a widget receiver points at its
// AppWidgetProviderInfo. An attribute with no id here is one the platform reads as absent.
const A_RESOURCE = 0x01010025;
const A_SCHEME = 0x01010027; // android:scheme, on <data>
const A_HOST = 0x01010028; // android:host, on <data>
const A_PATH_PREFIX = 0x0101002b; // android:pathPrefix, on <data>
const A_VERSION_CODE = 0x0101021b;
const A_VERSION_NAME = 0x0101021c;
const A_MIN_SDK = 0x0101020c;
const A_TARGET_SDK = 0x01010270;
const A_EXTRACT_NATIVE_LIBS = 0x010104ea; // android:extractNativeLibs
const A_FOREGROUND_SERVICE_TYPE = 0x01010599; // android:foregroundServiceType (aapt2 dump of android-35)

// android:configChanges flags, from ActivityInfo's CONFIG_* constants: the activity handles these
// changes itself instead of being destroyed and recreated. A recreation re-runs main() and throws
// away everything the program was holding, so a rotation would restart the app; declaring the set
// keeps the process and the program alive and lets the wrapper hand the new surface size to Ruu.
// orientation 0x0080 | keyboardHidden 0x0020 | screenLayout 0x0100 | screenSize 0x0400 |
// smallestScreenSize 0x0800.
export const CONFIG_CHANGES_ROTATION = 0x0080 | 0x0020 | 0x0100 | 0x0400 | 0x0800;
// Everything a canvas app should handle itself: it redraws from its own state every frame and has no
// resource layout to re-inflate. Declaring only rotation|screenSize meant any other change - a
// dark-mode switch, a density or font-scale change, a locale change, the system applying its insets
// on a cold start - was handled by tearing the activity down and building a new one, which is the
// relaunch that produced the duplicate render thread. Bits from ActivityInfo.CONFIG_*:
// locale 0x0004, touchscreen 0x0008, keyboard 0x0010, navigation 0x0040, uiMode 0x0200,
// density 0x1000, layoutDirection 0x2000, fontScale 0x4000, colorMode 0x40000000.
export const CONFIG_CHANGES_CANVAS = CONFIG_CHANGES_ROTATION
  | 0x0004 | 0x0008 | 0x0010 | 0x0040 | 0x0200 | 0x1000 | 0x2000 | 0x4000 | 0x40000000;
// android:launchMode values: 0 standard, 1 singleTop, 2 singleTask, 3 singleInstance.
const LAUNCH_MODE_SINGLE_TOP = 1;

// The wrapper's JobScheduler service, declared in every app's manifest. JobScheduler refuses to run
// a job whose service is not declared, and the refusal is a log line nobody sees, so the entry is
// unconditional: a declared service that nothing uses costs nothing, and a missing one is a day
// lost on a phone with no error to read. android:permission BIND_JOB_SERVICE is held by the system
// alone, so no other app can bind to it. The class lives in the wrapper's own package (never the
// app's): the manifest names it fully qualified, so --package does not touch it.
export const JOB_SERVICE = { name: 'dev.ruu.app0.RuuJobService', exported: false, permission: 'android.permission.BIND_JOB_SERVICE' };
export function withJobService(services) {
  // An entry for the same service that the spec already carries is not a reason to skip the
  // wrapper's: skipping it is how a hand-written entry without the permission used to win, and a
  // JobService without BIND_JOB_SERVICE is a job that can never be scheduled.
  const out = (services || []).map((v) => (v && v.name === JOB_SERVICE.name
    ? { ...v, exported: v.exported ?? JOB_SERVICE.exported, permission: JOB_SERVICE.permission }
    : v));
  if (!out.some((v) => v.name === JOB_SERVICE.name)) out.push(JOB_SERVICE);
  return out;
}

const T_STRING = 0x03;
const T_INT_DEC = 0x10;
const T_INT_BOOL = 0x12;
const T_REF = 0x01;

function attr(ns, name, raw, type, data) {
  return Buffer.concat([u32(ns), u32(name), u32(raw), u16(8), Buffer.from([0, type]), u32(data)]);
}
function startEl(nameIdx, attrs, nsIdx) {
  const size = 36 + attrs.length * 20;
  return Buffer.concat([
    chunkHeader(0x0102, 16, size),
    u32(0xffffffff), u32(0xffffffff), // line, comment
    u32(nsIdx ?? 0xffffffff), u32(nameIdx),
    u16(20), u16(20), u16(attrs.length), u16(0), u16(0), u16(0),
    ...attrs,
  ]);
}
function endEl(nameIdx, nsIdx) {
  return Buffer.concat([chunkHeader(0x0103, 16, 24), u32(0xffffffff), u32(0xffffffff), u32(nsIdx ?? 0xffffffff), u32(nameIdx)]);
}

// manifest spec: { pkg, versionCode, versionName, label, iconResId (0 if none), permissions: [names], activity }
export function writeManifest(spec) {
  const ANDROID = 'http://schemas.android.com/apk/res/android';
  // Both writers read this list through normalizePermissions(), so the APK and the AAB declare the
  // same permissions with the same ceilings (permissions.js explains why the ceiling matters).
  const perms = withStorageSplit(spec.permissions);
  const services = withJobService(spec.services);
  const strings = [
    'manifest', 'uses-sdk', 'uses-permission', 'application', 'activity', 'intent-filter', 'action', 'category',
    'package', 'versionCode', 'versionName', 'name', 'label', 'icon', 'minSdkVersion', 'targetSdkVersion', 'exported', 'screenOrientation',
    'receiver', 'service', 'foregroundServiceType', 'uses-feature', 'required', 'intent', 'mimeType',
    'enableOnBackInvokedCallback', 'supportsRtl', 'allowBackup', 'largeHeap', 'requestLegacyExternalStorage',
    'queries', 'data', 'configChanges', 'launchMode', 'scheme', 'host', 'pathPrefix', 'meta-data',
    spec.pkg, spec.versionName, spec.label, spec.activity,
    'android.intent.action.MAIN', 'android.intent.category.LAUNCHER',
    'android.intent.action.VIEW', 'android.intent.category.DEFAULT', 'android.intent.category.BROWSABLE',
    'android.intent.action.SEND', 'text/plain',
    ...(spec.receivers || []).map((r) => r.name),
    ...(spec.receivers || []).flatMap((r) => r.actions || []),
    ...(spec.receivers || []).flatMap((r) => (r.metaData || []).map((m) => m.name)),
    ...services.map((v) => v.name),
    ...services.flatMap((v) => v.actions || []),
    ...services.flatMap((v) => v.permission ? [v.permission] : []),
    ...perms.map((p) => p.name),
    ...(spec.queries || []),
    ...(spec.features ?? usesFeatures(spec.permissions)),
    ...(spec.queryIntents ?? queryIntents(spec.channels)).flatMap((q) => [q.action, q.category, q.scheme, q.mimeType].filter(Boolean)),
    ...(spec.links || []).flatMap((l) => [l.scheme, l.host, l.pathPrefix].filter(Boolean)),
    ANDROID,
  ];
  const sp = stringPool(strings);
  const i = (s) => sp.idx.get(s);
  // New ids are appended so the string indices of the names already here do not move: the bytes of
  // a manifest that declares none of the new attributes stay the same.
  // The resource map, and the attribute names it covers, in the same order: attribute name index k is
  // the string at nameStrs[k] and carries the resource id resMapIds[k]. PackageParser identifies a
  // manifest attribute by that resource id and ignores one with no id, so a name that is emitted but
  // missing here is a declaration that reads correctly and does nothing.
  const resMapIds = [A_THEME, A_NAME, A_LABEL, A_ICON, A_VERSION_CODE, A_VERSION_NAME, A_MIN_SDK, A_TARGET_SDK, A_EXPORTED, A_SCREEN_ORIENTATION, A_EXTRACT_NATIVE_LIBS, A_DEBUGGABLE, A_FOREGROUND_SERVICE_TYPE, A_CONFIG_CHANGES, A_LAUNCH_MODE, A_SCHEME, A_HOST, A_PATH_PREFIX, A_PERMISSION, A_MAX_SDK_VERSION, 0x0101028e,
    // The <application> attributes the audit added, then uses-feature's own; each id checked against
    // platform-35's android.jar (manifest-attrs.js ATTR).
    0x0101066c, 0x010103af, 0x01010280, 0x0101035a, 0x01010603, 0x0101022b,
    // mimeType was in the string list and not in this one, so every <data android:mimeType> this
    // writer emitted carried a name and no resource id - and PackageParser identifies an attribute
    // by its resource id, so the <queries> entries for share, camcap and pick matched nothing. The
    // AAB writer had the id; the parity test compared values and never ids, which is how a whole
    // attribute could be present in one output and dead in the other.
    A_MIME_TYPE, A_RESOURCE];
  const nameStrs = ['theme', 'name', 'label', 'icon', 'versionCode', 'versionName', 'minSdkVersion', 'targetSdkVersion', 'exported', 'screenOrientation', 'extractNativeLibs', 'debuggable', 'foregroundServiceType', 'configChanges', 'launchMode', 'scheme', 'host', 'pathPrefix', 'permission', 'maxSdkVersion', 'required',
    'enableOnBackInvokedCallback', 'supportsRtl', 'allowBackup', 'largeHeap', 'requestLegacyExternalStorage', 'windowSoftInputMode', 'mimeType', 'resource'];
  const all = [...nameStrs, ...strings.filter((s) => !nameStrs.includes(s))];
  const sp2 = stringPool(all);
  const j = (s) => sp2.idx.get(s);

  const A = (n, raw, type, data) => attr(j(ANDROID), j(n), raw, type, data);
  const chunks = [];
  // aapt writes attributes in ascending resource-id order, and Android's AXML reader binary-searches
  // that order: an attribute written out of order is present in the file and invisible to
  // PackageParser. This is not cosmetic - the JobService's android:permission (0x01010006) used to
  // be written after android:exported (0x01010010), and a device then reported the service as
  // requiring no permission at all while the manifest plainly contained it.
  const resIdOf = (a) => { const k = a.readUInt32LE(4); return k < resMapIds.length ? resMapIds[k] : 0xffffffff; };
  const el = (nameIdx, attrs, nsIdx) => startEl(nameIdx, [...attrs].sort((x, y) => resIdOf(x) - resIdOf(y)), nsIdx);
  chunks.push(Buffer.concat([chunkHeader(0x0100, 16, 24), u32(0xffffffff), u32(0xffffffff), u32(j(ANDROID)), u32(j(ANDROID))])); // start ns
  chunks.push(el(j('manifest'), [
    attr(0xffffffff, j('package'), j(spec.pkg), T_STRING, j(spec.pkg)),
    A('versionCode', 0xffffffff, T_INT_DEC, spec.versionCode),
    A('versionName', j(spec.versionName), T_STRING, j(spec.versionName)),
  ]));
  chunks.push(el(j('uses-sdk'), [
    A('minSdkVersion', 0xffffffff, T_INT_DEC, spec.minSdk ?? 24),
    A('targetSdkVersion', 0xffffffff, T_INT_DEC, spec.targetSdk ?? 35),
  ]));
  chunks.push(endEl(j('uses-sdk')));
  for (const p of perms) {
    const pattrs = [A('name', j(p.name), T_STRING, j(p.name))];
    // Ascending resource id: name (0x01010003) before maxSdkVersion (0x01010271), as aapt2 writes them.
    if (p.maxSdkVersion !== undefined) pattrs.push(A('maxSdkVersion', 0xffffffff, T_INT_DEC, p.maxSdkVersion));
    chunks.push(el(j('uses-permission'), pattrs));
    chunks.push(endEl(j('uses-permission')));
  }
  // <queries>: the packages this app may look up. Without it Android 11+ filters package visibility,
  // so PackageManager.getLaunchIntentForPackage (channel::open_app) returns null for a third-party
  // app that is installed and callable, and the program sees "no_handler" for no reason it can see.
  // Only what the app declares: a package name built at run time cannot be listed here, and the
  // honest limit is that open_app fails for it (docs/ANDROID_PLATFORM.md says so).
  const qIntents = spec.queryIntents ?? queryIntents(spec.channels);
  if ((spec.queries && spec.queries.length) || qIntents.length) {
    chunks.push(el(j('queries'), []));
    for (const q of (spec.queries || [])) {
      chunks.push(el(j('package'), [A('name', j(q), T_STRING, j(q))]));
      chunks.push(endEl(j('package')));
    }
    // Implicit intents the wrapper fires resolve through the same visibility rules, so they are
    // declared here too (manifest-attrs.js says which ones and why).
    for (const qi of qIntents) {
      chunks.push(el(j('intent'), []));
      chunks.push(el(j('action'), [A('name', j(qi.action), T_STRING, j(qi.action))]));
      chunks.push(endEl(j('action')));
      // A <category> inside <queries><intent> is how app_icon sees the launcher apps it draws: an
      // intent in <queries> matches on action AND category, and without the category a MAIN/LAUNCHER
      // entry would match every app with a MAIN activity instead of the ones with an icon.
      if (qi.category) {
        chunks.push(el(j('category'), [A('name', j(qi.category), T_STRING, j(qi.category))]));
        chunks.push(endEl(j('category')));
      }
      if (qi.scheme || qi.mimeType) {
        const dattrs = [];
        if (qi.scheme) dattrs.push(A('scheme', j(qi.scheme), T_STRING, j(qi.scheme)));
        if (qi.mimeType) dattrs.push(A('mimeType', j(qi.mimeType), T_STRING, j(qi.mimeType)));
        chunks.push(el(j('data'), dattrs));
        chunks.push(endEl(j('data')));
      }
      chunks.push(endEl(j('intent')));
    }
    chunks.push(endEl(j('queries')));
  }
  // <uses-feature required="false">: what a declared permission implies the app needs, said out loud
  // so Play does not filter the listing down to devices that have the hardware.
  for (const f of (spec.features ?? usesFeatures(spec.permissions))) {
    chunks.push(el(j('uses-feature'), [
      A('name', j(f), T_STRING, j(f)),
      A('required', 0xffffffff, T_INT_BOOL, 0),
    ]));
    chunks.push(endEl(j('uses-feature')));
  }
  // Every <application> attribute, from the one table both writers read (manifest-attrs.js), in
  // ascending resource-id order the way aapt2 writes them.
  const appEntries = [];
  if (spec.themeResId) appEntries.push({ id: A_THEME, buf: A('theme', 0xffffffff, T_REF, spec.themeResId) });
  appEntries.push({ id: A_LABEL, buf: A('label', j(spec.label), T_STRING, j(spec.label)) });
  if (spec.iconResId) appEntries.push({ id: A_ICON, buf: A('icon', 0xffffffff, T_REF, spec.iconResId) });
  for (const a of applicationAttributes(spec)) {
    appEntries.push({ id: a.id, buf: A(a.name, 0xffffffff, a.kind === 'bool' ? T_INT_BOOL : T_INT_DEC, a.kind === 'bool' ? (a.value ? 0xffffffff : 0) : a.value) });
  }
  const appAttrs = appEntries.sort((x, y) => x.id - y.id).map((e) => e.buf);
  // extractNativeLibs=true: the installer must unpack lib/<abi>/*.so into the app's
  // lib directory. Without it an uncompressed library can end up never extracted,
  // and System.loadLibrary then fails at run time with no clue at install time.
  // debuggable=true so `adb shell run-as <pkg>` works: it is the only way to read the app's own
  // files (steps.txt, crash.txt, resp.txt) off a CI emulator. These are demo/test APKs.

  chunks.push(el(j('application'), appAttrs));
  // Activity attributes in ascending attr-id order, the way aapt2 writes them.
  const actAttrs = [
    A('name', j(spec.activity), T_STRING, j(spec.activity)),
    A('exported', 0xffffffff, T_INT_BOOL, 0xffffffff),
  ];
  // singleTop: a deep link that arrives while the app is running is delivered to onNewIntent on the
  // activity that is already there instead of starting a second instance of the app (a second
  // instance is a second process run of main(), with its own screen stack and its own state).
  if (spec.launchMode !== undefined) actAttrs.push(A('launchMode', 0xffffffff, T_INT_DEC, spec.launchMode));
  if (spec.orientation) {
    const ORIENT = { landscape: 0, portrait: 1 };
    const ov = ORIENT[spec.orientation];
    if (ov === undefined) throw new Error(`writeManifest: unsupported orientation '${spec.orientation}'`);
    actAttrs.push(A('screenOrientation', 0xffffffff, T_INT_DEC, ov));
  }
  // configChanges: the activity handles these changes itself, so Android does not destroy and
  // recreate it - which would re-run main() and lose the program's state - and the wrapper instead
  // gets surfaceChanged with the new size, which it publishes to Ruu as files/screen.txt.
  const cc = spec.configChanges ?? CONFIG_CHANGES_ROTATION;
  actAttrs.push(A('configChanges', 0xffffffff, T_INT_DEC, cc));
  chunks.push(el(j('activity'), actAttrs));
  chunks.push(el(j('intent-filter'), []));
  chunks.push(el(j('action'), [A('name', j('android.intent.action.MAIN'), T_STRING, j('android.intent.action.MAIN'))]));
  chunks.push(endEl(j('action')));
  chunks.push(el(j('category'), [A('name', j('android.intent.category.LAUNCHER'), T_STRING, j('android.intent.category.LAUNCHER'))]));
  chunks.push(endEl(j('category')));
  chunks.push(endEl(j('intent-filter')));
  // The share filter: an app that reads a share declares ACTION_SEND with DEFAULT and a text/plain
  // data element. Without the filter the app is not in any share sheet at all; without DEFAULT the
  // system will not start it for an implicit intent; without the mime type the filter matches
  // nothing. One description, both writers (manifest-attrs.js SHARE_FILTER).
  if (spec.receiveShare) {
    chunks.push(el(j('intent-filter'), []));
    for (const a of SHARE_FILTER.actions) {
      chunks.push(el(j('action'), [A('name', j(a), T_STRING, j(a))]));
      chunks.push(endEl(j('action')));
    }
    for (const c of SHARE_FILTER.categories) {
      chunks.push(el(j('category'), [A('name', j(c), T_STRING, j(c))]));
      chunks.push(endEl(j('category')));
    }
    for (const d of SHARE_FILTER.data) {
      const dattrs = [];
      if (d.scheme) dattrs.push(A('scheme', j(d.scheme), T_STRING, j(d.scheme)));
      if (d.mimeType) dattrs.push(A('mimeType', j(d.mimeType), T_STRING, j(d.mimeType)));
      chunks.push(el(j('data'), dattrs));
      chunks.push(endEl(j('data')));
    }
    chunks.push(endEl(j('intent-filter')));
  }
  // Deep links: one VIEW filter per declared scheme. DEFAULT is what lets the system start the
  // activity for an implicit intent; BROWSABLE is what lets a link tapped in a browser reach it.
  for (const l of (spec.links || [])) {
    chunks.push(el(j('intent-filter'), []));
    chunks.push(el(j('action'), [A('name', j('android.intent.action.VIEW'), T_STRING, j('android.intent.action.VIEW'))]));
    chunks.push(endEl(j('action')));
    for (const cat of ['android.intent.category.DEFAULT', 'android.intent.category.BROWSABLE']) {
      chunks.push(el(j('category'), [A('name', j(cat), T_STRING, j(cat))]));
      chunks.push(endEl(j('category')));
    }
    const dattrs = [A('scheme', j(l.scheme), T_STRING, j(l.scheme))];
    if (l.host) dattrs.push(A('host', j(l.host), T_STRING, j(l.host)));
    if (l.pathPrefix) dattrs.push(A('pathPrefix', j(l.pathPrefix), T_STRING, j(l.pathPrefix)));
    chunks.push(el(j('data'), dattrs));
    chunks.push(endEl(j('data')));
    chunks.push(endEl(j('intent-filter')));
  }
  chunks.push(endEl(j('activity')));
  // Receivers and services come after the activity and before </application>. Both are declared
  // from the build spec rather than hard-coded, so a service the wrapper does not implement is
  // never advertised: the wrapper's own set is passed by build_android.js.
  for (const r of (spec.receivers || [])) {
    chunks.push(el(j('receiver'), [
      A('name', j(r.name), T_STRING, j(r.name)),
      A('exported', 0xffffffff, T_INT_BOOL, r.exported ? 0xffffffff : 0),
    ]));
    const acts = r.actions || [];
    if (acts.length > 0) {
      chunks.push(el(j('intent-filter'), []));
      for (const a of acts) {
        chunks.push(el(j('action'), [A('name', j(a), T_STRING, j(a))]));
        chunks.push(endEl(j('action')));
      }
      chunks.push(endEl(j('intent-filter')));
    }
    // <meta-data android:name android:resource>: how a widget receiver points at the compiled
    // AppWidgetProviderInfo. Without the resource attribute the launcher has a receiver it cannot
    // describe, so the widget never appears in the picker and nothing says why.
    for (const m of (r.metaData || [])) {
      const mattrs = [A('name', j(m.name), T_STRING, j(m.name))];
      if (m.resourceId !== undefined) mattrs.push(A('resource', 0xffffffff, T_REF, m.resourceId));
      chunks.push(el(j('meta-data'), mattrs));
      chunks.push(endEl(j('meta-data')));
    }
    chunks.push(endEl(j('receiver')));
  }
  for (const v of services) {
    const attrs = [
      A('name', j(v.name), T_STRING, j(v.name)),
      A('exported', 0xffffffff, T_INT_BOOL, v.exported ? 0xffffffff : 0),
    ];
    // A permission the system holds and no other app does: the service cannot be bound from outside.
    if (v.permission) attrs.push(A('permission', j(v.permission), T_STRING, j(v.permission)));
    // foregroundServiceType is a flags int: dataSync=1, mediaPlayback=2, mediaProjection=4,
    // phoneCall=8, location=16, connectedDevice=32, mediaCapture=128, microphone=256, camera=64.
    if (v.foregroundServiceType) attrs.push(A('foregroundServiceType', 0xffffffff, T_INT_DEC, v.foregroundServiceType));
    chunks.push(el(j('service'), attrs));
    // A service can carry actions too, and for the platform-bound ones the action IS the handle: the
    // system finds a CallScreeningService by android.telecom.CallScreeningService and by nothing else.
    // Without the intent-filter the entry is a service nobody ever binds - silent, not broken-looking.
    const sacts = v.actions || [];
    if (sacts.length > 0) {
      chunks.push(el(j('intent-filter'), []));
      for (const a of sacts) {
        chunks.push(el(j('action'), [A('name', j(a), T_STRING, j(a))]));
        chunks.push(endEl(j('action')));
      }
      chunks.push(endEl(j('intent-filter')));
    }
    chunks.push(endEl(j('service')));
  }
  chunks.push(endEl(j('application')));
  chunks.push(endEl(j('manifest')));
  chunks.push(Buffer.concat([chunkHeader(0x0101, 16, 24), u32(0xffffffff), u32(0xffffffff), u32(j(ANDROID)), u32(j(ANDROID))])); // end ns

  const resMap = Buffer.concat([chunkHeader(0x0180, 8, 8 + resMapIds.length * 4), ...resMapIds.map(u32)]);
  const body = Buffer.concat([sp2.buf, resMap, ...chunks]);
  return Buffer.concat([chunkHeader(0x0003, 8, 8 + body.length), body]);
}

// Minimal resources.arsc: one package, one type (mipmap), one string-valued entry
// per icon path. entries: [{ name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png', type: 'mipmap' }]
// resource id assigned: 0x7f010000 + index (type id 1).
export function writeArsc(pkgName, entries) {
  const valuePool = stringPool(entries.map((e) => e.path));
  const typePool = stringPool(['mipmap']);
  const keyPool = stringPool(entries.map((e) => e.name));
  const NO_CONFIG = Buffer.alloc(64);
  NO_CONFIG.writeUInt32LE(64, 0); // config size

  const typeSpecFlags = entries.map(() => 0);
  const typeSpec = Buffer.concat([
    chunkHeader(0x0202, 16, 16 + entries.length * 4),
    Buffer.from([1, 0]), u16(0), u32(entries.length), ...typeSpecFlags.map(u32),
  ]);
  const entBytes = [];
  const entOffsets = [];
  let off = 0;
  for (const e of entries) {
    entOffsets.push(off);
    entBytes.push(Buffer.concat([
      u16(8), u16(0), u32(keyPool.idx.get(e.name)), // ResTable_entry
      u16(8), Buffer.from([0, T_STRING]), u32(valuePool.idx.get(e.path)), // Res_value
    ]));
    off += 16;
  }
  const headerSize = 20 + 64; // chunk header + id/res + entryCount + entriesStart + ResTable_config
  const entriesStart = headerSize + entries.length * 4;
  const typeSize = entriesStart + off;
  const typeChunk = Buffer.concat([
    chunkHeader(0x0201, headerSize, typeSize),
    Buffer.from([1, 0]), u16(0), u32(entries.length), u32(entriesStart),
    NO_CONFIG,
    ...entOffsets.map(u32),
    ...entBytes,
  ]);
  const pkgHeaderSize = 288;
  const typeStringsOff = pkgHeaderSize;
  const keyStringsOff = typeStringsOff + typePool.buf.length;
  const pkgBody = Buffer.concat([typePool.buf, keyPool.buf, typeSpec, typeChunk]);
  const pkg = Buffer.concat([
    chunkHeader(0x0200, pkgHeaderSize, pkgHeaderSize + pkgBody.length),
    u32(0x7f), Buffer.alloc(256), // id + name (utf16, zeroed: filled below)
    u32(typeStringsOff), u32(1), u32(keyStringsOff), u32(entries.length),
    u32(0),
  ]);
  // The package name in a resources.arsc header is char16[128]: 127 characters and a NUL. The name
  // itself may be up to 255 (manifest-attrs.js packageProblem), and Android resolves these resources
  // by id rather than by this string, so a longer name is truncated here rather than refused or
  // written past the end of the field.
  pkg.write(pkgName.length > 127 ? pkgName.slice(0, 127) : pkgName, 12, 'utf16le'); // name follows the 8-byte chunk header + 4-byte package id
  const pkgFull = Buffer.concat([pkg.subarray(0, pkgHeaderSize), pkgBody]);
  // fix: chunkHeader inside pkg already sized to header+body
  const table = Buffer.concat([
    chunkHeader(0x0002, 12, 12 + valuePool.buf.length + pkgFull.length),
    u32(1), valuePool.buf, pkgFull,
  ]);
  return table;
}

// No dex patching here, on purpose. The wrapper classes ship in a fixed package
// (dev.ruu.app0) and the manifest names the activity by its full class name, so
// classes.dex goes into every APK byte for byte as d8 produced it. An earlier
// version rewrote the string table to move the wrapper into the app's package:
// it appended the rewritten string_data items after map_list, which the dex
// format forbids (map_list is the last item in the file), and every app whose
// package name was not the same length as the placeholder died on the phone with
// a ClassNotFoundException before its first line ran. Fixed package + a fully
// qualified android:name has no such failure mode and needs no index rewriting.
