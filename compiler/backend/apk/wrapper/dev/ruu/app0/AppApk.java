// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// Where an extracted APK lands, and the two numbers the reply carries.
//
// An APK extractor's whole job is this file: the package manager knows an app's APK path, and the
// program needs a copy it can share or save. There is no cache here on purpose - an APK is tens of
// megabytes and a cache of them is how an app fills a phone - so dest is the program's decision,
// defaulting to apks/<pkg>.apk when it does not name one.
//
// No android import: the naming rules are decisions, so they are tested on a JVM.
final class AppApk {
  static final String DIR = "apks";

  // A copy of a 400 MB game APK into the app's own directory is a phone with no space left, and the
  // copy exists only so the program can hand it to the share sheet or the media store. Past this the
  // call refuses with "too_big <bytes>" instead of filling the disk.
  static final long MAX_BYTES = 512L * 1024L * 1024L;

  private AppApk() { }

  static String defaultDest(String pkg) {
    return DIR + "/" + pkg + ".apk";
  }

  // "ok <path> <bytes>", the same two-part shape camera_still answers with, so a program reads one
  // path and one number whatever produced the file.
  static String reply(String path, long bytes) {
    return "ok " + path + " " + bytes;
  }
}
