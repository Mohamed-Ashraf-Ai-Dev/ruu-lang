package dev.ruu.app0;

import java.io.File;

// The naming half of the file picker: what a picked file is called once it is in the app's own
// storage, and what happens when a second pick has the same name.
//
// This class imports nothing from android.* on purpose, so the rules can be run and tested on a
// plain JVM (tests/picked_names.test.js) instead of only on a phone. The copying itself is in
// Picked.java, which needs the platform.
final class PickedNames {

  private PickedNames() { }

  static final int MAX_NAME = 100;

  // A name that is safe to create in the app's own directory: one path segment, no control
  // characters, nothing the filesystem or a shell would read as structure, and never "." or "..".
  // Anything that cannot be salvaged becomes "picked" rather than an error: the file is what
  // matters, and a picker that refuses a file because of its name is worse than one that renames it.
  static String clean(String raw) {
    if (raw == null) return "picked";
    String s = raw;
    int slash = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    if (slash >= 0) s = s.substring(slash + 1);
    StringBuilder b = new StringBuilder(s.length());
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c < 0x20 || c == 0x7f) continue;
      if (c == '/' || c == '\\' || c == ':' || c == '*' || c == '?' || c == '"' || c == '<'
          || c == '>' || c == '|') continue;
      b.append(c);
    }
    s = b.toString().trim();
    while (s.startsWith(".")) s = s.substring(1);
    s = s.trim();
    if (s.length() == 0) return "picked";
    if (s.length() > MAX_NAME) {
      String ext = extensionOf(s);
      if (ext.length() > 10) ext = "";
      int keep = MAX_NAME - ext.length();
      if (keep < 1) keep = 1;
      s = s.substring(0, keep) + ext;
    }
    return s;
  }

  // "photo.jpg" -> ".jpg"; "notes" -> "". A dot file has no extension once clean() has run.
  static String extensionOf(String name) {
    int dot = name.lastIndexOf('.');
    if (dot <= 0 || dot == name.length() - 1) return "";
    return name.substring(dot);
  }

  // "photo.jpg", 3 -> "photo-3.jpg"; "video", 3 -> "video-3". Never overwrites: the picker hands
  // back a new path every time, so a program cannot lose a file it picked five minutes ago because
  // it picked another one with the same name.
  static String withSuffix(String name, int n) {
    String ext = extensionOf(name);
    String base = ext.length() == 0 ? name : name.substring(0, name.length() - ext.length());
    if (base.length() == 0) base = "picked";
    return base + "-" + n + ext;
  }

  // The first name in dir that is not taken yet.
  static String unique(File dir, String name) {
    if (!new File(dir, name).exists()) return name;
    for (int n = 1; n < 10000; n++) {
      String candidate = withSuffix(name, n);
      if (!new File(dir, candidate).exists()) return candidate;
    }
    // A directory holding ten thousand copies of one name is not a naming problem any more; fall
    // back to the clock so the copy still lands somewhere new instead of failing.
    return withSuffix(name, (int) (System.currentTimeMillis() % 1000000000L));
  }
}
