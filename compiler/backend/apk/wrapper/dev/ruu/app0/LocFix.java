// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// One continuous-location fix, as the text the wrapper writes and the program reads.
//
//   <count> <lat_e6> <lon_e6> <acc_m> <age_ms> <provider>
//
// Six fields on one line, so the whole fix is one atomic rename and a program never reads half of
// one. Count moves once per delivered update: that is what a program watches to know a new fix
// arrived, the same way camera_seq does for frames. Thousandths of a degree are gone: a fix is
// written as millionths of a degree in an integer, because a phone that parses a float out of a
// text protocol is a phone that will one day parse "nan".
//
// No android import: the format is a decision, so it is tested on a JVM.
final class LocFix {
  private LocFix() { }

  static String line(long count, double lat, double lon, float accuracyM, long ageMs, String provider) {
    String p = provider == null || provider.length() == 0 ? "-" : provider.replace(' ', '_');
    return count + " " + Math.round(lat * 1000000d) + " " + Math.round(lon * 1000000d) + " "
        + (long) accuracyM + " " + ageMs + " " + p;
  }

  static boolean isFix(String t) {
    if (t == null) return false;
    String s = t.trim();
    if (s.length() == 0) return false;
    String[] f = s.split(" ");
    if (f.length < 6) return false;
    for (int i = 0; i < 5; i++) {
      try { Long.parseLong(f[i]); } catch (Throwable x) { return false; }
    }
    return true;
  }

  static long count(String t) { return num(t, 0); }

  static double lat(String t) { return num(t, 1) / 1000000d; }

  static double lon(String t) { return num(t, 2) / 1000000d; }

  static long accuracyM(String t) { return num(t, 3); }

  static long ageMs(String t) { return num(t, 4); }

  static String provider(String t) {
    if (!isFix(t)) return "";
    String[] f = t.trim().split(" ");
    return "-".equals(f[5]) ? "" : f[5];
  }

  private static long num(String t, int i) {
    if (!isFix(t)) return 0;
    String[] f = t.trim().split(" ");
    try { return Long.parseLong(f[i]); } catch (Throwable x) { return 0; }
  }
}
