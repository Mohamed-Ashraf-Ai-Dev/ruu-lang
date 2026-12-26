// The attributes and elements both manifest writers must agree on, in one place.
//
// The permission audit found the pattern: a declaration that is absent is invisible until a device
// refuses it. The same audit found the writers drifting - the AAB did not emit extractNativeLibs,
// so an installed bundle could fail to unpack its own .so files. So the shared decisions live here,
// and axml.js (APK) and proto.js (AAB) each only encode what this file returns. A parity test walks
// both manifests and fails on any element or attribute that only one of them carries.
//
// Resource ids are android.R.attr values, checked against platform-35's android.jar.

export const ATTR = {
  ENABLE_ON_BACK_INVOKED: 0x0101066c, // android:enableOnBackInvokedCallback
  SUPPORTS_RTL: 0x010103af,           // android:supportsRtl
  ALLOW_BACKUP: 0x01010280,           // android:allowBackup
  LARGE_HEAP: 0x0101035a,             // android:largeHeap
  REQUEST_LEGACY_STORAGE: 0x01010603, // android:requestLegacyExternalStorage
  EXTRACT_NATIVE_LIBS: 0x010104ea,    // android:extractNativeLibs
  DEBUGGABLE: 0x0101000f,             // android:debuggable
  WINDOW_SOFT_INPUT: 0x0101022b,      // android:windowSoftInputMode
  REQUIRED: 0x0101028e,               // android:required, on <uses-feature>
};

// <application> attributes, sorted by resource id, as {name, id, kind, value} where kind is one of
// 'bool', 'int'. label, icon and theme stay in the writers: one encodes them as a string reference
// and the other as a resource id, and that is a format difference, not a value difference.
export function applicationAttributes(spec) {
  const out = [];
  const add = (name, id, kind, value) => out.push({ name, id, kind, value });

  // Predictive back. From Android 16 (API 36) a bundle that targets 36 gets predictive back by
  // default, and then onBackPressed is not called and KEYCODE_BACK is not dispatched at all. The
  // wrapper implements back as onBackPressed, so without this attribute a project that raises
  // targetSdk to 36 loses the back button with nothing failing anywhere.
  add('enableOnBackInvokedCallback', ATTR.ENABLE_ON_BACK_INVOKED, 'bool', false);
  // RTL by default, not as an option: an Arabic app that lays out left to right is wrong out of the
  // box, and a default that has to be switched on is a default nobody switches on.
  add('supportsRtl', ATTR.SUPPORTS_RTL, 'bool', true);
  // Unpack lib/<abi>/*.so on install. Without it a library can end up never extracted and
  // System.loadLibrary fails at run time with nothing at install time to show for it.
  add('extractNativeLibs', ATTR.EXTRACT_NATIVE_LIBS, 'bool', true);
  // Written either way, and the VALUE is what distinguishes the two: true for a debug build, false
  // for a release one. tests/aab_option_matrix.test.js asserts exactly that, in the APK and in the
  // bundle, and it is this repository's older and deliberate rule - an absent attribute would leave
  // the difference invisible in the manifest a reader inspects. A release build therefore still
  // carries `debuggable="false"`, which is the platform's own default written out.
  add('debuggable', ATTR.DEBUGGABLE, 'bool', spec.debuggable !== false);
  // The app's own state following the user to a new phone is the app author's call: the platform
  // default stays unless the project says otherwise, either way.
  if (spec.allowBackup !== undefined) add('allowBackup', ATTR.ALLOW_BACKUP, 'bool', !!spec.allowBackup);
  if (spec.largeHeap) add('largeHeap', ATTR.LARGE_HEAP, 'bool', true);
  // WRITE_EXTERNAL_STORAGE is not grantable on API 29 without the legacy flag. The permission itself
  // carries maxSdkVersion 28, so 29 is the one level where the declaration needs this to work.
  if (hasPermission(spec.permissions, 'android.permission.WRITE_EXTERNAL_STORAGE')) {
    add('requestLegacyExternalStorage', ATTR.REQUEST_LEGACY_STORAGE, 'bool', true);
  }
  if (spec.windowSoftInputMode !== undefined) add('windowSoftInputMode', ATTR.WINDOW_SOFT_INPUT, 'int', spec.windowSoftInputMode);

  return out.sort((a, b) => a.id - b.id);
}

// android:windowSoftInputMode is an int of WindowManager.LayoutParams flags, but a project writes
// the name it reads in the Android docs. A name encoded as an int is not a smaller version of the
// right answer, it is a different mode, so an unknown name is refused here instead of written.
export const SOFT_INPUT_MODES = {
  stateUnspecified: 0x00, stateUnchanged: 0x01, stateHidden: 0x02, stateAlwaysHidden: 0x03,
  stateVisible: 0x04, stateAlwaysVisible: 0x05,
  adjustUnspecified: 0x00, adjustResize: 0x10, adjustPan: 0x20, adjustNothing: 0x30,
};
export function softInputMode(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number') return value;
  const n = SOFT_INPUT_MODES[String(value).trim()];
  if (n === undefined) {
    throw new Error(`--soft-input '${value}' is not a mode Android defines: use ${Object.keys(SOFT_INPUT_MODES).join(', ')}, or the number Android uses for one`);
  }
  return n;
}

const nameOf = (p) => (typeof p === 'string' ? p : p && p.name);
export function hasPermission(list, name) {
  return (list || []).some((p) => nameOf(p) === name);
}

// <uses-feature android:required="false"> for the hardware a declared permission implies.
//
// Play filters a listing by the hardware features an app requires, and it infers requirements from
// permissions: an app that declares CAMERA is shown only on devices with a camera. A Ruu app that
// uses the camera when there is one, and runs without it otherwise, has to say so, or it disappears
// from most listings. Everything here is required="false" for that reason.
const IMPLIED_FEATURES = [
  ['android.permission.CAMERA', ['android.hardware.camera']],
  ['android.permission.RECORD_AUDIO', ['android.hardware.microphone']],
  ['android.permission.ACCESS_FINE_LOCATION', ['android.hardware.location', 'android.hardware.location.gps']],
  ['android.permission.ACCESS_COARSE_LOCATION', ['android.hardware.location']],
  // An app that can send or read SMS is not an app that needs a SIM to run: a tablet with no
  // telephony is a device where the rest of the app still works. Saying so keeps it in the listing.
  ['android.permission.SEND_SMS', ['android.hardware.telephony']],
  ['android.permission.READ_SMS', ['android.hardware.telephony']],
  // Watching call state is the same story as SMS: a tablet with no radio still runs the rest of the
  // app, and Play would otherwise drop the listing from every device without a SIM.
  ['android.permission.READ_PHONE_STATE', ['android.hardware.telephony']],
  ['android.permission.READ_CALL_LOG', ['android.hardware.telephony']],
];

export function usesFeatures(permissions) {
  const out = new Set();
  for (const [perm, features] of IMPLIED_FEATURES) {
    if (hasPermission(permissions, perm)) for (const f of features) out.add(f);
  }
  return [...out].sort();
}

// <queries><intent> for the implicit intents the wrapper fires.
//
// Package visibility on API 30+ filters implicit resolution as well as getLaunchIntentForPackage, so
// a <package> list alone is not enough: ACTION_IMAGE_CAPTURE for camcap, GET_CONTENT for pick, SEND
// for share and VIEW for open all resolve through the same visibility rules, and can throw
// ActivityNotFoundException on a device that has the app.
// Keyed by the Ruu function, not by the wrapper's service name: the source scan (channelUses) looks
// for `channel::<name>` in the program, and `camera_capture` calls the `camcap` service while
// `open_url` calls `open`. Keyed by service name, three of these four never matched anything a
// program can write, so no <queries> element was ever emitted for them.
export const CHANNEL_INTENTS = {
  camera_capture: [{ action: 'android.media.action.IMAGE_CAPTURE' }],
  pick: [{ action: 'android.intent.action.GET_CONTENT' }],
  save_document: [{ action: 'android.intent.action.CREATE_DOCUMENT' }],
  share: [{ action: 'android.intent.action.SEND', mimeType: 'text/plain' }],
  share_file: [{ action: 'android.intent.action.SEND' }],
  open_url: [{ action: 'android.intent.action.VIEW', scheme: 'http' }, { action: 'android.intent.action.VIEW', scheme: 'https' }],
  // app_icon reads the launcher icon of other packages. On API 30+ package visibility hides every
  // package this app has not declared, and PackageManager answers the default icon (or
  // NameNotFoundException) for one it cannot see - so an icon extractor drew the same generic icon
  // for every app on the device and looked like a rasteriser bug. MAIN/LAUNCHER is the narrow
  // declaration: it covers exactly the apps that have a launcher icon, which are the ones an
  // extractor lists. QUERY_ALL_PACKAGES would be wider and is a Play-policy restricted permission.
  app_icon: [{ action: 'android.intent.action.MAIN', category: 'android.intent.category.LAUNCHER' }],
};

// The intent-filter an app that receives a share declares, in one place because both manifest
// writers must emit exactly the same one: an app whose APK takes a share and whose bundle does not
// is one project behaving differently depending on which --type was asked for.
//
// ACTION_SEND with category DEFAULT and a text/plain data element. DEFAULT is what lets the system
// start the activity for an implicit intent; the mime type is what makes the filter match a share
// at all. text/plain is the share a Ruu program can read as text (channel::share_text); a shared
// file arrives as a content:// uri (channel::share_uri) and reading its bytes needs the resolver,
// so */* is not claimed - an app that claims */* appears in every share sheet on the device and can
// read none of the binary ones.
export const SHARE_FILTER = {
  actions: ['android.intent.action.SEND'],
  categories: ['android.intent.category.DEFAULT'],
  data: [{ mimeType: 'text/plain' }],
};

export function queryIntents(usedChannels) {
  const out = [];
  const seen = new Set();
  for (const ch of usedChannels || []) {
    for (const q of CHANNEL_INTENTS[ch] || []) {
      const k = `${q.action}|${q.category || ''}|${q.scheme || ''}|${q.mimeType || ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(q);
    }
  }
  return out;
}

// What Android requires of each element, checked against the resolved spec before either writer runs.
//
// The rule this exists for: an attribute that is missing is not a build error, an install error or a
// warning - it is a refusal on a device, hours later, in a log nobody reads. BIND_JOB_SERVICE was
// missing from the JobService in a manifest that "had" it (written out of resource-id order, see
// axml.js), and the app could not schedule a job at all. So the requirements are written down here,
// once, and the build refuses to package a manifest that breaks them.
//
// Only requirements the platform actually enforces are listed. android:label, android:icon and the
// like are optional, and a spec that omits them is correct.
export function manifestViolations(spec) {
  const bad = [];
  const perms = (spec.permissions || []).map(nameOf).filter(Boolean);
  const has = (p) => perms.includes(p);
  if (!spec.pkg) bad.push('<manifest> has no package');
  if (!spec.activity) bad.push('<application> declares no activity');

  for (const s of spec.services || []) {
    const who = `<service ${s.name || '(no name)'}>`;
    if (!s.name) { bad.push('a <service> has no android:name, so no component can ever bind it'); continue; }
    // android:exported is required from API 31 only where the element carries an intent-filter; a
    // service without one defaults to false, which is what the writer emits.
    if ((s.actions || []).length && s.exported === undefined) bad.push(`${who} has an intent-filter but no android:exported (required from API 31)`);
    // JobSchedulerService refuses to schedule a job whose service does not require BIND_JOB_SERVICE,
    // and it reads that attribute out of the parsed manifest.
    if (/JobService$/.test(s.name) && s.permission !== 'android.permission.BIND_JOB_SERVICE') {
      bad.push(`${who} does not declare android:permission="android.permission.BIND_JOB_SERVICE", so every work_enqueue/work_periodic is refused with "does not require ... permission"`);
    }
    const type = s.foregroundServiceType | 0;
    if (type) {
      if (!has('android.permission.FOREGROUND_SERVICE')) bad.push(`${who} declares foregroundServiceType but the app does not hold android.permission.FOREGROUND_SERVICE`);
      // dataSync is the type the wrapper's WorkService uses; from API 34 each type has its own
      // permission and startForeground throws SecurityException without it.
      if ((type & 1) && !has('android.permission.FOREGROUND_SERVICE_DATA_SYNC')) bad.push(`${who} is a dataSync foreground service but the app does not hold android.permission.FOREGROUND_SERVICE_DATA_SYNC`);
    }
  }

  for (const r of spec.receivers || []) {
    const who = `<receiver ${r.name || '(no name)'}>`;
    if (!r.name) { bad.push('a <receiver> has no android:name, so it can never be delivered a broadcast'); continue; }
    if ((r.actions || []).length && r.exported === undefined) bad.push(`${who} has an intent-filter but no android:exported (required from API 31)`);
  }

  // A program that reaches the network without INTERNET gets a SecurityException on the first call.
  if (spec.network && !has('android.permission.INTERNET')) {
    bad.push('the program calls net:: or android::http but the manifest has no android.permission.INTERNET');
  }
  return bad;
}

// The package name rule Android actually has, in one place, because three copies of it drifted:
// the writer, the project file and the command line each decided for themselves, and one of them
// demanded exactly 12 characters, which no Android package name has to be. A reverse-domain name
// like dev.ruu.atlas is 13 characters and was refused by our own validator.
//
// Android's rule: at least two dot-separated segments, each starting with a letter and continuing
// with letters, digits or underscores. Upper case is allowed by the platform (Java convention
// discourages it, and so does this doc); underscores are allowed and discouraged the same way.
// The length limit is Android's own 255; the resources.arsc name field is tighter than that
// (char16[128]), and writeArsc() is what deals with it, not the validator.
export const PACKAGE_MAX = 255;

// Returns null when the name is fine, or a phrase that completes "<pkg> <phrase>" and says which
// segment is wrong and why.
export function packageProblem(pkg) {
  if (typeof pkg !== 'string' || pkg.length === 0) return 'must be a non-empty string';
  if (pkg.length > PACKAGE_MAX) return `is ${pkg.length} characters; Android's limit is ${PACKAGE_MAX}`;
  const segs = pkg.split('.');
  if (segs.length < 2) return `has one segment; Android needs at least two, like com.example`;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.length === 0) return `has an empty segment ${i + 1}: two dots in a row, a leading dot or a trailing dot`;
    if (!/[A-Za-z]/.test(s[0])) return `segment ${i + 1} ('${s}') starts with '${s[0]}'; every segment must start with a letter`;
    const bad = [...s].find((ch) => !/[A-Za-z0-9_]/.test(ch));
    if (bad !== undefined) return `segment ${i + 1} ('${s}') contains '${bad}'; a segment may hold only letters, digits and underscore`;
  }
  return null;
}
