// Protobuf wire writer + AAB proto encoders (manifest + resources.pb).
// Schema: aapt2 Resources.proto / Configuration.proto (authoritative copies in /tmp/apk/aab-ref/).
// Verified field numbers against an aapt2 2.19 proto-format reference dump.

function v(n) { // varint (BigInt-safe)
  n = BigInt(n);
  const out = [];
  do { let b = Number(n & 0x7fn); n >>= 7n; if (n !== 0n) b |= 0x80; out.push(b); } while (n !== 0n);
  return Buffer.from(out);
}
const key = (f, w) => v((f << 3) | w);
const vf = (f, n) => Buffer.concat([key(f, 0), v(n)]);                    // varint field
const lf = (f, buf) => Buffer.concat([key(f, 2), v(buf.length), buf]);    // length-delimited field
const sf = (f, s) => lf(f, Buffer.from(s, 'utf8'));                       // string field

const ANDROID_NS = 'http://schemas.android.com/apk/res/android';

// Item builders (Item = oneof: ref=1, str=2, file=5, prim=7)
const itemStr = (s) => lf(2, sf(1, s));                                    // Item{str{value}}
const itemRef = (id) => lf(1, vf(2, id));                                  // Item{ref{id}} (type REFERENCE=0 default)
const itemPrimInt = (n) => lf(7, vf(6, n));                                // Item{prim{int_decimal_value}}
const itemPrimBool = (b) => lf(7, vf(8, b ? 1 : 0));                       // Item{prim{boolean_value}}

// XmlAttribute: 1 namespace_uri, 2 name, 3 value, 5 resource_id, 6 compiled_item
function attr(ns, name, value, resId, item) {
  const parts = [];
  if (ns) parts.push(sf(1, ns));
  parts.push(sf(2, name));
  if (value !== null && value !== undefined) parts.push(sf(3, value));
  if (resId) parts.push(vf(5, resId));
  if (item) parts.push(lf(6, item));
  return Buffer.concat(parts);
}

// XmlElement: 1 namespace_declaration, 2 namespace_uri, 3 name, 4 attribute, 5 child
function elem(name, attrs, children, nsDecls) {
  const parts = [];
  for (const [prefix, uri] of (nsDecls || [])) {
    parts.push(lf(1, Buffer.concat([sf(1, prefix), sf(2, uri)])));
  }
  parts.push(sf(3, name));
  for (const a of (attrs || [])) parts.push(lf(4, a));
  for (const c of (children || [])) parts.push(lf(5, lf(1, c))); // XmlNode{element}
  return Buffer.concat(parts);
}

// android attr resource ids (framework public.xml, stable)
const A_NAME = 0x01010003, A_LABEL = 0x01010001, A_ICON = 0x01010002;
const A_VERSION_CODE = 0x0101021b, A_VERSION_NAME = 0x0101021c;
const A_MIN_SDK = 0x0101020c, A_TARGET_SDK = 0x01010270;
const A_EXPORTED = 0x01010010, A_THEME = 0x01010000, A_FOREGROUND_SERVICE_TYPE = 0x01010599;
const A_SCREEN_ORIENTATION = 0x01010227;

// Proto AndroidManifest.xml (XmlNode). Same spec shape as axml.js writeManifest.
export function writeManifestPb(spec) {
  const usesSdk = elem('uses-sdk', [
    attr(ANDROID_NS, 'minSdkVersion', String(spec.minSdk ?? 24), A_MIN_SDK, itemPrimInt(spec.minSdk ?? 24)),
    attr(ANDROID_NS, 'targetSdkVersion', String(spec.targetSdk ?? 35), A_TARGET_SDK, itemPrimInt(spec.targetSdk ?? 35)),
  ]);
  const perms = spec.permissions.map((p) =>
    elem('uses-permission', [attr(ANDROID_NS, 'name', p, A_NAME, itemStr(p))]));
  const appAttrs = [];
  if (spec.themeResId) appAttrs.push(attr(ANDROID_NS, 'theme', '@android:style/Theme.DeviceDefault.NoActionBar', A_THEME, itemRef(spec.themeResId)));
  appAttrs.push(
    attr(ANDROID_NS, 'label', spec.label, A_LABEL, itemStr(spec.label)));
  if (spec.iconResId) appAttrs.push(attr(ANDROID_NS, 'icon', '@mipmap/ic_launcher', A_ICON, itemRef(spec.iconResId)));
  const action = elem('action', [attr(ANDROID_NS, 'name', 'android.intent.action.MAIN', A_NAME, itemStr('android.intent.action.MAIN'))]);
  const category = elem('category', [attr(ANDROID_NS, 'name', 'android.intent.category.LAUNCHER', A_NAME, itemStr('android.intent.category.LAUNCHER'))]);
  const intentFilter = elem('intent-filter', [], [action, category]);
  const activityAttrs = [
    attr(ANDROID_NS, 'name', spec.activity, A_NAME, itemStr(spec.activity)),
    attr(ANDROID_NS, 'exported', 'true', A_EXPORTED, itemPrimBool(true)),
  ];
  if (spec.orientation) activityAttrs.push(attr(ANDROID_NS, 'screenOrientation', spec.orientation, A_SCREEN_ORIENTATION, itemStr(spec.orientation)));
  const activity = elem('activity', activityAttrs, [intentFilter]);
  // Receivers and services, declared from the build spec exactly as axml.js does for the APK, so
  // the AAB and the APK advertise the same components.
  const components = [activity];
  for (const r of (spec.receivers || [])) {
    const rattrs = [
      attr(ANDROID_NS, 'name', r.name, A_NAME, itemStr(r.name)),
      attr(ANDROID_NS, 'exported', r.exported ? 'true' : 'false', A_EXPORTED, itemPrimBool(!!r.exported)),
    ];
    const acts = r.actions || [];
    const kids = acts.length === 0 ? [] : [elem('intent-filter', [], acts.map((a) =>
      elem('action', [attr(ANDROID_NS, 'name', a, A_NAME, itemStr(a))])))];
    components.push(elem('receiver', rattrs, kids));
  }
  for (const v of (spec.services || [])) {
    const sattrs = [
      attr(ANDROID_NS, 'name', v.name, A_NAME, itemStr(v.name)),
      attr(ANDROID_NS, 'exported', v.exported ? 'true' : 'false', A_EXPORTED, itemPrimBool(!!v.exported)),
    ];
    if (v.foregroundServiceType) sattrs.push(attr(ANDROID_NS, 'foregroundServiceType', String(v.foregroundServiceType), A_FOREGROUND_SERVICE_TYPE, itemPrimInt(v.foregroundServiceType)));
    components.push(elem('service', sattrs));
  }
  const application = elem('application', appAttrs, components);
  const manifest = elem('manifest', [
    attr(null, 'package', spec.pkg, 0, itemStr(spec.pkg)),
    attr(ANDROID_NS, 'versionCode', String(spec.versionCode), A_VERSION_CODE, itemPrimInt(spec.versionCode)),
    attr(ANDROID_NS, 'versionName', spec.versionName, A_VERSION_NAME, itemStr(spec.versionName)),
  ], [usesSdk, ...perms, application], [['android', ANDROID_NS]]);
  return lf(1, manifest); // XmlNode{element}
}

// Proto resources.pb (ResourceTable). entries: [{ name, path, type:'mipmap', density }]
// ids: package 0x7f, type id 1, entry id = index.
export function writeResourcesPb(pkgName, entries, toolName) {
  const types = new Map(); // type name -> { id, entries: [] }
  for (const e of entries) {
    if (!types.has(e.type)) types.set(e.type, { id: types.size + 1, entries: [] });
    types.get(e.type).entries.push(e);
  }
  const typeMsgs = [];
  for (const [tname, t] of types) {
    const entryMsgs = t.entries.map((e, i) => {
      const config = e.density ? vf(18, e.density) : Buffer.alloc(0);       // Configuration.density
      const fileRef = Buffer.concat([sf(1, e.path), vf(2, 1)]);             // FileReference{path, type=PNG}
      const value = lf(4, lf(5, fileRef));                                  // Value{item{file}}
      const configValue = Buffer.concat([lf(1, config), lf(2, value)]);     // ConfigValue
      return Buffer.concat([lf(1, vf(1, i)), sf(2, e.name), lf(6, configValue)]); // Entry{id, name, config_value}
    });
    typeMsgs.push(Buffer.concat([lf(1, vf(1, t.id)), sf(2, tname), ...entryMsgs.map((m) => lf(3, m))]));
  }
  const pkg = Buffer.concat([lf(1, vf(1, 0x7f)), sf(2, pkgName), ...typeMsgs.map((m) => lf(3, m))]);
  const parts = [lf(2, pkg)];
  if (toolName) parts.push(lf(4, sf(1, toolName)));                         // ToolFingerprint{tool}
  return Buffer.concat(parts);
}

// BundleConfig.pb: Bundletool{version}. Minimal config; bundletool fills defaults.
export function bundleConfigPb() {
  return lf(1, sf(2, '1.18.3'));
}
