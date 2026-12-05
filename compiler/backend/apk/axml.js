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

const A_THEME = 0x01010000;
const A_NAME = 0x01010003;
const A_LABEL = 0x01010001;
const A_ICON = 0x01010002;
const A_VERSION_CODE = 0x0101021b;
const A_VERSION_NAME = 0x0101021c;
const A_MIN_SDK = 0x0101020c;
const A_TARGET_SDK = 0x01010270;
const A_EXPORTED = 0x01010010;
const A_SCREEN_ORIENTATION = 0x01010227;
const A_EXTRACT_NATIVE_LIBS = 0x010104ea; // android:extractNativeLibs
const A_DEBUGGABLE = 0x0101000f; // android:debuggable
const A_FOREGROUND_SERVICE_TYPE = 0x01010599; // android:foregroundServiceType (aapt2 dump of android-35)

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
  const strings = [
    'manifest', 'uses-sdk', 'uses-permission', 'application', 'activity', 'intent-filter', 'action', 'category',
    'package', 'versionCode', 'versionName', 'name', 'label', 'icon', 'minSdkVersion', 'targetSdkVersion', 'exported', 'screenOrientation',
    'receiver', 'service', 'foregroundServiceType',
    spec.pkg, spec.versionName, spec.label, spec.activity,
    'android.intent.action.MAIN', 'android.intent.category.LAUNCHER',
    ...(spec.receivers || []).map((r) => r.name),
    ...(spec.receivers || []).flatMap((r) => r.actions || []),
    ...(spec.services || []).map((v) => v.name),
    ...(spec.services || []).flatMap((v) => v.actions || []),
    ...spec.permissions,
    ANDROID,
  ];
  const sp = stringPool(strings);
  const i = (s) => sp.idx.get(s);
  const resMapIds = [A_THEME, A_NAME, A_LABEL, A_ICON, A_VERSION_CODE, A_VERSION_NAME, A_MIN_SDK, A_TARGET_SDK, A_EXPORTED, A_SCREEN_ORIENTATION, A_EXTRACT_NATIVE_LIBS, A_DEBUGGABLE, A_FOREGROUND_SERVICE_TYPE];
  // attribute name indices must be the first resMapIds.length strings; rebuild pool with that guarantee
  const nameStrs = ['theme', 'name', 'label', 'icon', 'versionCode', 'versionName', 'minSdkVersion', 'targetSdkVersion', 'exported', 'screenOrientation', 'extractNativeLibs', 'debuggable', 'foregroundServiceType'];
  const all = [...nameStrs, ...strings.filter((s) => !nameStrs.includes(s))];
  const sp2 = stringPool(all);
  const j = (s) => sp2.idx.get(s);

  const A = (n, raw, type, data) => attr(j(ANDROID), j(n), raw, type, data);
  const chunks = [];
  chunks.push(Buffer.concat([chunkHeader(0x0100, 16, 24), u32(0xffffffff), u32(0xffffffff), u32(j(ANDROID)), u32(j(ANDROID))])); // start ns
  chunks.push(startEl(j('manifest'), [
    attr(0xffffffff, j('package'), j(spec.pkg), T_STRING, j(spec.pkg)),
    A('versionCode', 0xffffffff, T_INT_DEC, spec.versionCode),
    A('versionName', j(spec.versionName), T_STRING, j(spec.versionName)),
  ]));
  chunks.push(startEl(j('uses-sdk'), [
    A('minSdkVersion', 0xffffffff, T_INT_DEC, spec.minSdk ?? 24),
    A('targetSdkVersion', 0xffffffff, T_INT_DEC, spec.targetSdk ?? 35),
  ]));
  chunks.push(endEl(j('uses-sdk')));
  for (const p of spec.permissions) {
    chunks.push(startEl(j('uses-permission'), [A('name', j(p), T_STRING, j(p))]));
    chunks.push(endEl(j('uses-permission')));
  }
  const appAttrs = [];
  if (spec.themeResId) appAttrs.push(A('theme', 0xffffffff, T_REF, spec.themeResId)); // sorted by attr id: theme (0x01010000) first
  appAttrs.push(A('label', j(spec.label), T_STRING, j(spec.label)));
  if (spec.iconResId) appAttrs.push(A('icon', 0xffffffff, T_REF, spec.iconResId));
  // extractNativeLibs=true: the installer must unpack lib/<abi>/*.so into the app's
  // lib directory. Without it an uncompressed library can end up never extracted,
  // and System.loadLibrary then fails at run time with no clue at install time.
  // debuggable=true so `adb shell run-as <pkg>` works: it is the only way to read the app's own
  // files (steps.txt, crash.txt, resp.txt) off a CI emulator. These are demo/test APKs.
  if (spec.debuggable !== false) appAttrs.push(A('debuggable', 0xffffffff, T_INT_BOOL, 0xffffffff));
  appAttrs.push(A('extractNativeLibs', 0xffffffff, T_INT_BOOL, 0xffffffff));
  chunks.push(startEl(j('application'), appAttrs));
  const actAttrs = [
    A('name', j(spec.activity), T_STRING, j(spec.activity)),
    A('exported', 0xffffffff, T_INT_BOOL, 0xffffffff),
  ];
  if (spec.orientation) {
    const ORIENT = { landscape: 0, portrait: 1 };
    const ov = ORIENT[spec.orientation];
    if (ov === undefined) throw new Error(`writeManifest: unsupported orientation '${spec.orientation}'`);
    actAttrs.push(A('screenOrientation', 0xffffffff, T_INT_DEC, ov));
  }
  chunks.push(startEl(j('activity'), actAttrs));
  chunks.push(startEl(j('intent-filter'), []));
  chunks.push(startEl(j('action'), [A('name', j('android.intent.action.MAIN'), T_STRING, j('android.intent.action.MAIN'))]));
  chunks.push(endEl(j('action')));
  chunks.push(startEl(j('category'), [A('name', j('android.intent.category.LAUNCHER'), T_STRING, j('android.intent.category.LAUNCHER'))]));
  chunks.push(endEl(j('category')));
  chunks.push(endEl(j('intent-filter')));
  chunks.push(endEl(j('activity')));
  // Receivers and services come after the activity and before </application>. Both are declared
  // from the build spec rather than hard-coded, so a service the wrapper does not implement is
  // never advertised: the wrapper's own set is passed by build_android.js.
  for (const r of (spec.receivers || [])) {
    chunks.push(startEl(j('receiver'), [
      A('name', j(r.name), T_STRING, j(r.name)),
      A('exported', 0xffffffff, T_INT_BOOL, r.exported ? 0xffffffff : 0),
    ]));
    const acts = r.actions || [];
    if (acts.length > 0) {
      chunks.push(startEl(j('intent-filter'), []));
      for (const a of acts) {
        chunks.push(startEl(j('action'), [A('name', j(a), T_STRING, j(a))]));
        chunks.push(endEl(j('action')));
      }
      chunks.push(endEl(j('intent-filter')));
    }
    chunks.push(endEl(j('receiver')));
  }
  for (const v of (spec.services || [])) {
    const attrs = [
      A('name', j(v.name), T_STRING, j(v.name)),
      A('exported', 0xffffffff, T_INT_BOOL, v.exported ? 0xffffffff : 0),
    ];
    // foregroundServiceType is a flags int: dataSync=1, mediaPlayback=2, mediaProjection=4,
    // phoneCall=8, location=16, connectedDevice=32, mediaCapture=128, microphone=256, camera=64.
    if (v.foregroundServiceType) attrs.push(A('foregroundServiceType', 0xffffffff, T_INT_DEC, v.foregroundServiceType));
    chunks.push(startEl(j('service'), attrs));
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
  pkg.write(pkgName, 12, 'utf16le'); // name follows the 8-byte chunk header + 4-byte package id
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
