// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// What app_icon decides that does not need Android: which package names are legal, where the cached
// PNG lives, whether a cached one is still good, the size of the square it is drawn into, the reply
// line, and which cache entries to drop when the directory grows past its bound.
//
// No android import, so a JVM test drives the same source the wrapper ships
// (tests/app_icon_host.test.js). AppIcons.java is the part that needs a Drawable and a Bitmap.
final class AppIcon {
  // 128 px on both sides. An adaptive icon's artwork is 108dp with a 72dp safe zone, so 128 px is
  // at or above the safe zone at every density, and a sixty-app list stays a few hundred KB of PNG
  // instead of tens of MB.
  static final int SIZE = 128;

  // One PNG per package, in the app's own files directory. Bounded twice, by count and by bytes: a
  // device with sixty small icons and one with sixty large ones are different problems, and a bound
  // on only one of them lets the other grow without end.
  static final String CACHE_DIR = "icons";
  static final int MAX_FILES = 96;
  static final long MAX_BYTES = 4L * 1024L * 1024L;

  private AppIcon() { }

  // A package name PackageManager will answer for: two or more dot-separated segments, each starting
  // with a letter. Checked here rather than at the platform, because a name carrying a space or a
  // '|' would also break the "<path> <w> <h> <bytes>" reply the program parses, and a name carrying
  // ".." or "/" would pick a file outside the cache.
  static boolean packageOk(String pkg) {
    if (pkg == null) return false;
    int n = pkg.length();
    if (n < 3 || n > 255) return false;
    int segStart = 0;
    int dots = 0;
    for (int i = 0; i < n; i++) {
      char c = pkg.charAt(i);
      if (c == '.') {
        if (i == segStart) return false; // an empty segment: "com..a", ".a", "a."
        dots++;
        segStart = i + 1;
        continue;
      }
      boolean alpha = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
      if (i == segStart) {
        if (!alpha) return false; // a segment must start with a letter
      } else if (!(alpha || (c >= '0' && c <= '9') || c == '_')) {
        return false;
      }
    }
    if (segStart == n) return false; // a trailing dot: "com.example."
    return dots >= 1;
  }

  // Where the wrapper keeps the rasterised icon for a package. Safe as a file name because
  // packageOk has already refused every character a path would read as structure.
  static String cachePath(String pkg) {
    return CACHE_DIR + "/" + pkg + ".png";
  }

  // Where a program's dest lands, relative to the app's files directory, or null when it is not a
  // path app_icon will write: "files/" is stripped the way appFile does it, an absolute path is
  // refused (app_icon writes only inside the app's own directory, so nothing it writes is outside
  // the sandbox), and "." or ".." is refused because a dest that climbs is a caller bug, not a
  // feature. Spaces are allowed; the reply is parsed from the right for that reason.
  static String destPath(String dest) {
    if (dest == null) return null;
    String d = dest.trim();
    if (d.startsWith("files/")) d = d.substring(6);
    if (d.length() == 0) return null;
    if (d.startsWith("/")) return null;
    String[] segs = d.split("/", -1);
    for (int i = 0; i < segs.length; i++) {
      String s = segs[i];
      if (s.length() == 0 || s.equals(".") || s.equals("..")) return null;
    }
    return d;
  }

  // A cached PNG is good until the app itself changes: an update can replace its icon, and
  // PackageInfo.lastUpdateTime is the one timestamp that moves when it does. A zero-length file is
  // never good - a rasterise that died mid-write leaves one, and a rename is what keeps that from
  // happening, but the check costs nothing and covers a file copied in by something else.
  static boolean cacheFresh(long bytes, long mtime, long pkgUpdated) {
    return bytes > 0 && mtime >= pkgUpdated;
  }

  // The pixel size from a PNG's first 32 bytes (signature, then the IHDR chunk). Read from the file
  // rather than remembered in a side file, so a cache hit answers with the size of the PNG that is
  // really on disk. null when the bytes are not a PNG header.
  static int[] pngSize(byte[] head) {
    if (head == null || head.length < 24) return null;
    int[] sig = { 137, 80, 78, 71, 13, 10, 26, 10 };
    for (int i = 0; i < 8; i++) {
      if ((head[i] & 0xff) != sig[i]) return null;
    }
    if (head[12] != 'I' || head[13] != 'H' || head[14] != 'D' || head[15] != 'R') return null;
    int w = be32(head, 16);
    int h = be32(head, 20);
    if (w <= 0 || h <= 0) return null;
    return new int[] { w, h };
  }

  // The reply line. The three numbers are last and a path may contain spaces, which is why the
  // program reads them from the right (channel.ruu says so where it parses this).
  static String reply(String path, int w, int h, long bytes) {
    return "ok " + path + " " + w + " " + h + " " + bytes;
  }

  // Which cache entries to delete, oldest first, so a program that asks for the icon of every app on
  // the device does not leave a directory that grows without end. The file just written is never in
  // the answer: dropping the icon the caller is about to be handed is worse than being over the
  // bound by one file, and the next write drops it if it is still the oldest.
  //
  // Ties on the timestamp are broken by name so the same directory always produces the same answer.
  static String[] evict(String[] names, long[] sizes, long[] mtimes, String keep) {
    if (names == null) return new String[0];
    int n = names.length;
    if (sizes != null && sizes.length < n) n = sizes.length;
    if (mtimes != null && mtimes.length < n) n = mtimes.length;
    if (n == 0) return new String[0];

    long total = 0;
    int count = n;
    for (int i = 0; i < n; i++) {
      if (sizes[i] > 0) total += sizes[i];
    }

    int[] order = new int[n];
    int m = 0;
    for (int i = 0; i < n; i++) {
      if (keep == null || !keep.equals(names[i])) order[m++] = i;
    }
    // Insertion sort by (mtime, name): at most a hundred entries, and the order has to be exactly
    // reproducible for the test to mean anything.
    for (int i = 1; i < m; i++) {
      int k = order[i];
      int j = i - 1;
      while (j >= 0 && after(names[order[j]], mtimes[order[j]], names[k], mtimes[k])) {
        order[j + 1] = order[j];
        j--;
      }
      order[j + 1] = k;
    }

    int drop = 0;
    while ((count > MAX_FILES || total > MAX_BYTES) && drop < m) {
      int idx = order[drop++];
      if (sizes[idx] > 0) total -= sizes[idx];
      count--;
    }
    String[] out = new String[drop];
    for (int i = 0; i < drop; i++) out[i] = names[order[i]];
    return out;
  }

  // True when a sorts after b: later mtime, or the same mtime and a larger name.
  private static boolean after(String an, long am, String bn, long bm) {
    if (am != bm) return am > bm;
    return an.compareTo(bn) > 0;
  }

  private static int be32(byte[] b, int off) {
    return ((b[off] & 0xff) << 24) | ((b[off + 1] & 0xff) << 16) | ((b[off + 2] & 0xff) << 8) | (b[off + 3] & 0xff);
  }
}
