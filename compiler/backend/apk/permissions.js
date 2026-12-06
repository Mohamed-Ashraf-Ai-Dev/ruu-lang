// The permission list a manifest declares, in the one shape both writers read.
//
// A permission is not just a name. <uses-permission> also carries android:maxSdkVersion, and for the
// storage permissions that attribute is the whole difference between a correct declaration and one
// that is wrong on half the devices in use: READ_EXTERNAL_STORAGE does not exist as a grantable
// permission from API 33 (it is replaced by READ_MEDIA_*), and WRITE_EXTERNAL_STORAGE has not been
// grantable since API 29 except for the legacy flag. Declaring them with no ceiling asks for
// permissions the platform will never grant, which is invisible at build time and at install time.
//
// So the APK writer (axml.js) and the AAB writer (proto.js) both call normalizePermissions() and
// both emit the same list. A test compares the two manifests, because a store build that declares a
// different app than the debug build is the kind of difference nobody notices until review.

// name -> the highest API level at which the declaration still means anything.
export const MAX_SDK = {
  'android.permission.READ_EXTERNAL_STORAGE': 32,  // replaced by READ_MEDIA_IMAGES/VIDEO/AUDIO on 33
  'android.permission.WRITE_EXTERNAL_STORAGE': 28, // not grantable from 29 without requestLegacyExternalStorage
};

// The media permissions that replace READ_EXTERNAL_STORAGE from API 33. A project that asks for
// READ_EXTERNAL_STORAGE gets these too, or it loses access to the user's photos on a new device.
export const READ_MEDIA = [
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_AUDIO',
];

// Accepts strings, or {name, maxSdkVersion} objects, and returns [{name, maxSdkVersion}] sorted by
// name with the ceiling filled in from MAX_SDK. An explicit maxSdkVersion always wins: a project that
// wants READ_EXTERNAL_STORAGE with no ceiling (a tool that ships to old devices only) can say so.
export function normalizePermissions(list) {
  const out = new Map();
  for (const p of list || []) {
    const name = typeof p === 'string' ? p : p && p.name;
    if (!name) continue;
    const given = typeof p === 'string' ? undefined : p.maxSdkVersion;
    const maxSdkVersion = given === undefined ? MAX_SDK[name] : given;
    const prev = out.get(name);
    // A duplicate keeps the more specific ceiling: an explicit number over the table's default.
    if (prev && prev.maxSdkVersion !== undefined && maxSdkVersion === undefined) continue;
    out.set(name, maxSdkVersion === undefined ? { name } : { name, maxSdkVersion });
  }
  return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// The full set for a list of requested names: the storage ceiling, plus the media permissions that
// replaced READ_EXTERNAL_STORAGE on API 33 when a project asks for storage read access.
export function withStorageSplit(list) {
  const names = (list || []).map((p) => (typeof p === 'string' ? p : p && p.name)).filter(Boolean);
  const extra = names.includes('android.permission.READ_EXTERNAL_STORAGE') ? READ_MEDIA : [];
  return normalizePermissions([...list || [], ...extra]);
}
