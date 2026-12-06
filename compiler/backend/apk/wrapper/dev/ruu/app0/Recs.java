// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// Where a recording is written, decided in one place and without an Activity, so a JVM can check it.
//
// The language names files the way a program sees them: "rec.m4a" and "files/rec.m4a" both mean the
// app's own files directory. The recorder needs an absolute path. On a device the relative one was
// handed straight to MediaRecorder.setOutputFile, which resolved it against the process's working
// directory - "/" - and answered FileNotFoundException "files/rec.m4a: open failed: ENOENT".
final class Recs {
  private Recs() { }

  // The absolute path for a name a program gave. "files/" is the program's own prefix for the app's
  // files directory, so it is stripped rather than becoming a directory called files inside it. A
  // path that is already absolute is left alone: a program that knows where it wants the file is
  // not overruled.
  static String resolve(String filesDir, String name) {
    String n = name == null ? "" : name.trim();
    while (n.startsWith("./")) n = n.substring(2);
    if (n.startsWith("files/")) n = n.substring("files/".length());
    if (n.length() == 0) return "";
    if (n.startsWith("/")) return n;
    String dir = filesDir == null ? "" : filesDir;
    while (dir.endsWith("/")) dir = dir.substring(0, dir.length() - 1);
    if (dir.length() == 0) return "";
    return dir + "/" + n;
  }

  // The directory the file lives in, so the caller can create it before the recorder opens the
  // file. A missing directory is the failure that reached a device; creating it is cheaper than
  // explaining ENOENT to whoever reads the log, and the check that follows still answers bad_path
  // instead of letting the recorder throw.
  static String parentOf(String path) {
    if (path == null) return "";
    int slash = path.lastIndexOf('/');
    if (slash <= 0) return "";
    return path.substring(0, slash);
  }
}
