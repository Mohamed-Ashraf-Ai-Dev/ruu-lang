// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// Where a video comes from, and what to refuse by name.
//
// Three kinds are allowed: a content:// uri (what a picker hands back), an http(s) url, and a path
// inside the app's own directory. Everything else - a javascript: or data: uri, a scheme this
// wrapper knows nothing about - is refused with a word instead of being handed to the platform and
// failing somewhere with no reason attached. A network url needs android.permission.INTERNET in the
// manifest, which the build adds only for net:: / android::http calls; docs/ANDROID_PLATFORM.md says
// so next to the call.
//
// No android import: this is a decision about a string, so it is tested on a JVM.
final class VideoSource {
  static final String URL = "url";
  static final String CONTENT = "content";
  static final String FILE = "file";

  private VideoSource() { }

  static String kind(String src) {
    String t = src == null ? "" : src.trim();
    if (t.startsWith("content://")) return CONTENT;
    if (t.startsWith("http://") || t.startsWith("https://")) return URL;
    if (t.startsWith("file://")) return FILE;
    if (t.indexOf("://") >= 0) return "unsupported";
    // A scheme without "//" is still a scheme: javascript:, data: and mailto: are all refusals, and
    // a first version that only looked for "://" quietly treated them as relative file names.
    int colon = t.indexOf(':');
    if (colon > 0 && colon < 32 && Character.isLetter(t.charAt(0))) {
      boolean scheme = true;
      for (int i = 0; i < colon; i++) {
        char c = t.charAt(i);
        if (!(Character.isLetterOrDigit(c) || c == '+' || c == '-' || c == '.')) { scheme = false; break; }
      }
      if (scheme) return "unsupported";
    }
    return FILE;
  }

  // null when the source can be played, otherwise the reason, as the word the reply carries.
  static String problem(String src) {
    if (src == null || src.trim().length() == 0) return "empty_src";
    String k = kind(src);
    if ("unsupported".equals(k)) return "unsupported_scheme";
    return null;
  }

  // The path a file:// source names, and any other path as it was given: the caller resolves a
  // relative one against the app's files directory.
  static String path(String src) {
    String t = src == null ? "" : src.trim();
    if (t.startsWith("file://")) return t.substring(7);
    return t;
  }
}
