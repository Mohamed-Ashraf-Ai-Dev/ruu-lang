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

import { withStorageSplit } from './permissions.js';
import { applicationAttributes, usesFeatures, queryIntents, SHARE_FILTER } from './manifest-attrs.js';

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

// android attr resource ids (framework public.xml, stable). Checked against android-35's
// android.jar: android:screenOrientation is 0x0101001e (0x01010227 is privateImeOptions).
const A_NAME = 0x01010003, A_LABEL = 0x01010001, A_ICON = 0x01010002;
const A_VERSION_CODE = 0x0101021b, A_VERSION_NAME = 0x0101021c;
const A_MIN_SDK = 0x0101020c, A_TARGET_SDK = 0x01010270;
const A_EXPORTED = 0x01010010, A_THEME = 0x01010000, A_FOREGROUND_SERVICE_TYPE = 0x01010599;
const A_MAX_SDK_VERSION = 0x01010271; // android:maxSdkVersion, the ceiling on a <uses-permission>
const A_SCREEN_ORIENTATION = 0x0101001e;
const A_CONFIG_CHANGES = 0x0101001f, A_LAUNCH_MODE = 0x0101001d;
const A_PERMISSION = 0x01010006;
const A_AUTHORITIES = 0x01010018, A_GRANT_URI_PERMISSIONS = 0x0101001b;
const A_SCHEME = 0x01010027, A_HOST = 0x01010028, A_PATH_PREFIX = 0x0101002b, A_MIME_TYPE = 0x01010026;
// android:resource, on <meta-data>: how a widget receiver points at its AppWidgetProviderInfo.
const A_RESOURCE = 0x01010025;
// Same rotation set as axml.js: the activity handles these itself instead of being recreated.
const CONFIG_CHANGES_ROTATION = 0x0080 | 0x0020 | 0x0100 | 0x0400 | 0x0800;
// The wrapper's JobScheduler service, declared in every app; see axml.js JOB_SERVICE.
const JOB_SERVICE = { name: 'dev.ruu.app0.RuuJobService', exported: false, permission: 'android.permission.BIND_JOB_SERVICE' };

// Proto AndroidManifest.xml (XmlNode). Same spec shape as axml.js writeManifest.
export function writeManifestPb(spec) {
  const usesSdk = elem('uses-sdk', [
    attr(ANDROID_NS, 'minSdkVersion', String(spec.minSdk ?? 24), A_MIN_SDK, itemPrimInt(spec.minSdk ?? 24)),
    attr(ANDROID_NS, 'targetSdkVersion', String(spec.targetSdk ?? 35), A_TARGET_SDK, itemPrimInt(spec.targetSdk ?? 35)),
  ]);
  // Same normalization as the APK writer (permissions.js), so an AAB and its APK declare the same
  // app: same permission names, same android:maxSdkVersion ceilings.
  const perms = withStorageSplit(spec.permissions).map((p) => {
    const pattrs = [attr(ANDROID_NS, 'name', p.name, A_NAME, itemStr(p.name))];
    if (p.maxSdkVersion !== undefined) {
      pattrs.push(attr(ANDROID_NS, 'maxSdkVersion', String(p.maxSdkVersion), A_MAX_SDK_VERSION, itemPrimInt(p.maxSdkVersion)));
    }
    return elem('uses-permission', pattrs);
  });
  // <uses-feature required="false"> and the queries intents, from the table both writers read.
  const features = (spec.features ?? usesFeatures(spec.permissions)).map((f) =>
    elem('uses-feature', [
      attr(ANDROID_NS, 'name', f, A_NAME, itemStr(f)),
      attr(ANDROID_NS, 'required', 'false', 0x0101028e, itemPrimBool(false)),
    ]));
  const qIntents = spec.queryIntents ?? queryIntents(spec.channels);
  // Every <application> attribute from the same table, sorted by resource id, so the AAB and the APK
  // carry the same declarations (manifest-attrs.js explains each one).
  const appEntries = [];
  if (spec.themeResId) appEntries.push({ id: A_THEME, buf: attr(ANDROID_NS, 'theme', '@android:style/Theme.DeviceDefault.NoActionBar', A_THEME, itemRef(spec.themeResId)) });
  appEntries.push({ id: A_LABEL, buf: attr(ANDROID_NS, 'label', spec.label, A_LABEL, itemStr(spec.label)) });
  if (spec.iconResId) appEntries.push({ id: A_ICON, buf: attr(ANDROID_NS, 'icon', '@mipmap/ic_launcher', A_ICON, itemRef(spec.iconResId)) });
  for (const a of applicationAttributes(spec)) {
    appEntries.push({
      id: a.id,
      buf: attr(ANDROID_NS, a.name, a.kind === 'bool' ? (a.value ? 'true' : 'false') : String(a.value), a.id,
        a.kind === 'bool' ? itemPrimBool(a.value) : itemPrimInt(a.value)),
    });
  }
  const appAttrs = appEntries.sort((x, y) => x.id - y.id).map((e) => e.buf);
  const action = elem('action', [attr(ANDROID_NS, 'name', 'android.intent.action.MAIN', A_NAME, itemStr('android.intent.action.MAIN'))]);
  const category = elem('category', [attr(ANDROID_NS, 'name', 'android.intent.category.LAUNCHER', A_NAME, itemStr('android.intent.category.LAUNCHER'))]);
  const intentFilter = elem('intent-filter', [], [action, category]);
  const activityAttrs = [
    attr(ANDROID_NS, 'name', spec.activity, A_NAME, itemStr(spec.activity)),
    attr(ANDROID_NS, 'exported', 'true', A_EXPORTED, itemPrimBool(true)),
  ];
  if (spec.launchMode !== undefined) activityAttrs.push(attr(ANDROID_NS, 'launchMode', String(spec.launchMode), A_LAUNCH_MODE, itemPrimInt(spec.launchMode)));
  if (spec.orientation) {
    const ov = { landscape: 0, portrait: 1 }[spec.orientation];
    if (ov === undefined) throw new Error(`writeManifestPb: unsupported orientation '${spec.orientation}'`);
    activityAttrs.push(attr(ANDROID_NS, 'screenOrientation', String(ov), A_SCREEN_ORIENTATION, itemPrimInt(ov)));
  }
  activityAttrs.push(attr(ANDROID_NS, 'configChanges', String(spec.configChanges ?? CONFIG_CHANGES_ROTATION), A_CONFIG_CHANGES, itemPrimInt(spec.configChanges ?? CONFIG_CHANGES_ROTATION)));
  const filters = [intentFilter];
  // The share filter, from the same description the APK writer reads: an app whose bundle does not
  // take a share while its APK does is one project behaving differently by --type.
  if (spec.receiveShare) {
    filters.push(elem('intent-filter', [], [
      ...SHARE_FILTER.actions.map((a) => elem('action', [attr(ANDROID_NS, 'name', a, A_NAME, itemStr(a))])),
      ...SHARE_FILTER.categories.map((c) => elem('category', [attr(ANDROID_NS, 'name', c, A_NAME, itemStr(c))])),
      ...SHARE_FILTER.data.map((d) => elem('data', [
        ...(d.scheme ? [attr(ANDROID_NS, 'scheme', d.scheme, A_SCHEME, itemStr(d.scheme))] : []),
        ...(d.mimeType ? [attr(ANDROID_NS, 'mimeType', d.mimeType, A_MIME_TYPE, itemStr(d.mimeType))] : []),
      ])),
    ]));
  }
  for (const l of (spec.links || [])) {
    const dattrs = [attr(ANDROID_NS, 'scheme', l.scheme, A_SCHEME, itemStr(l.scheme))];
    if (l.host) dattrs.push(attr(ANDROID_NS, 'host', l.host, A_HOST, itemStr(l.host)));
    if (l.pathPrefix) dattrs.push(attr(ANDROID_NS, 'pathPrefix', l.pathPrefix, A_PATH_PREFIX, itemStr(l.pathPrefix)));
    filters.push(elem('intent-filter', [], [
      elem('action', [attr(ANDROID_NS, 'name', 'android.intent.action.VIEW', A_NAME, itemStr('android.intent.action.VIEW'))]),
      elem('category', [attr(ANDROID_NS, 'name', 'android.intent.category.DEFAULT', A_NAME, itemStr('android.intent.category.DEFAULT'))]),
      elem('category', [attr(ANDROID_NS, 'name', 'android.intent.category.BROWSABLE', A_NAME, itemStr('android.intent.category.BROWSABLE'))]),
      elem('data', dattrs),
    ]));
  }
  const activity = elem('activity', activityAttrs, filters);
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
    // <meta-data android:name android:resource>, exactly as axml.js writes it for the APK. A widget
    // receiver without it is a receiver the launcher cannot describe, so the widget never appears -
    // and the bundle used to drop it while the APK carried it, which bundletool's own output showed
    // as a manifest with the receiver and no provider pointer.
    for (const m of (r.metaData || [])) {
      const mattrs = [attr(ANDROID_NS, 'name', m.name, A_NAME, itemStr(m.name))];
      if (m.resourceId !== undefined) mattrs.push(attr(ANDROID_NS, 'resource', String(m.resourceId), A_RESOURCE, itemPrimInt(m.resourceId)));
      kids.push(elem('meta-data', mattrs));
    }
    components.push(elem('receiver', rattrs, kids));
  }
  // Same rule as axml.js withJobService: an entry the spec already carries for the job service is
  // completed, never left to shadow the wrapper's.
  const services = (spec.services || []).map((v) => (v && v.name === JOB_SERVICE.name
    ? { ...v, exported: v.exported ?? JOB_SERVICE.exported, permission: JOB_SERVICE.permission }
    : v));
  if (!services.some((v) => v.name === JOB_SERVICE.name)) services.push(JOB_SERVICE);
  for (const v of services) {
    const sattrs = [
      attr(ANDROID_NS, 'name', v.name, A_NAME, itemStr(v.name)),
      attr(ANDROID_NS, 'exported', v.exported ? 'true' : 'false', A_EXPORTED, itemPrimBool(!!v.exported)),
    ];
    if (v.permission) sattrs.push(attr(ANDROID_NS, 'permission', v.permission, A_PERMISSION, itemStr(v.permission)));
    if (v.foregroundServiceType) sattrs.push(attr(ANDROID_NS, 'foregroundServiceType', String(v.foregroundServiceType), A_FOREGROUND_SERVICE_TYPE, itemPrimInt(v.foregroundServiceType)));
    components.push(elem('service', sattrs));
  }
  // Providers, exactly as axml.js writes them: a bundle whose manifest lacks the provider is a
  // release build where the camera call has nowhere to write.
  for (const p of (spec.providers || [])) {
    const pattrs = [
      attr(ANDROID_NS, 'name', p.name, A_NAME, itemStr(p.name)),
      attr(ANDROID_NS, 'authorities', p.authorities, A_AUTHORITIES, itemStr(p.authorities)),
      attr(ANDROID_NS, 'exported', p.exported ? 'true' : 'false', A_EXPORTED, itemPrimBool(!!p.exported)),
    ];
    if (p.grantUriPermissions) pattrs.push(attr(ANDROID_NS, 'grantUriPermissions', 'true', A_GRANT_URI_PERMISSIONS, itemPrimBool(true)));
    components.push(elem('provider', pattrs));
  }
  const application = elem('application', appAttrs, components);
  // <queries> before <application>: the packages this app may look up on Android 11+.
  const queries = ((spec.queries || []).length || qIntents.length)
    ? [elem('queries', [], [
        ...(spec.queries || []).map((q) => elem('package', [attr(ANDROID_NS, 'name', q, A_NAME, itemStr(q))])),
        ...qIntents.map((qi) => elem('intent', [], [
          elem('action', [attr(ANDROID_NS, 'name', qi.action, A_NAME, itemStr(qi.action))]),
          ...(qi.scheme || qi.mimeType
            ? [elem('data', [
                ...(qi.scheme ? [attr(ANDROID_NS, 'scheme', qi.scheme, A_SCHEME, itemStr(qi.scheme))] : []),
                ...(qi.mimeType ? [attr(ANDROID_NS, 'mimeType', qi.mimeType, A_MIME_TYPE, itemStr(qi.mimeType))] : []),
              ])]
            : []),
        ])),
      ])]
    : [];
  const manifest = elem('manifest', [
    attr(null, 'package', spec.pkg, 0, itemStr(spec.pkg)),
    attr(ANDROID_NS, 'versionCode', String(spec.versionCode), A_VERSION_CODE, itemPrimInt(spec.versionCode)),
    attr(ANDROID_NS, 'versionName', spec.versionName, A_VERSION_NAME, itemStr(spec.versionName)),
  ], [usesSdk, ...perms, ...queries, ...features, application], [['android', ANDROID_NS]]);
  return lf(1, manifest); // XmlNode{element}
}

// Proto resources.pb (ResourceTable). entries: [{ name, path, type, density, fileType }] for a file,
// or [{ name, type, idEntry: true }] for an id. fileType: 1 = PNG, 2 = compiled XML.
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
      // Item is a oneof: file = 5, id = 6. A file resource carries the path and its FileReference type
      // (PNG = 1, BINARY_XML = 2 - a layout or an AppWidgetProviderInfo is compiled XML, and saying PNG
      // for one makes bundletool treat it as a bitmap). An id resource carries an empty Id message:
      // nothing reads its value, what matters is that @id/name resolves to a number.
      let item;
      if (e.idEntry) item = lf(6, Buffer.alloc(0));
      else item = lf(5, Buffer.concat([sf(1, e.path), vf(2, e.fileType ?? 1)]));
      const value = lf(4, item);                                            // Value{item}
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
