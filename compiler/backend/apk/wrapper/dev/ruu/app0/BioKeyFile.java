// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The file a biometric-gated key writes: a version byte, the IV length, the IV, then the ciphertext.
//
//   byte 0      version (1)
//   byte 1      IV length in bytes (12 for GCM)
//   byte 2..    the IV
//   then        the ciphertext, which for GCM already carries its tag
//
// One self-describing blob, so a program never has to know which mode the wrapper chose, and a file
// that is truncated or from a future version is refused by a name rather than handed to a cipher.
//
// No android import: this is a byte layout and two rules, so it is tested on a JVM.
final class BioKeyFile {
  static final int VERSION = 1;
  static final int MAX_BYTES = 1048576;

  private BioKeyFile() { }

  static byte[] pack(byte[] iv, byte[] ct) {
    if (iv == null || ct == null) return null;
    byte[] out = new byte[2 + iv.length + ct.length];
    out[0] = (byte) VERSION;
    out[1] = (byte) iv.length;
    System.arraycopy(iv, 0, out, 2, iv.length);
    System.arraycopy(ct, 0, out, 2 + iv.length, ct.length);
    return out;
  }

  static boolean valid(byte[] f) {
    if (f == null || f.length < 3) return false;
    if (f[0] != VERSION) return false;
    int n = f[1] & 0xff;
    if (n < 1 || n > 32) return false;
    return f.length > 2 + n;
  }

  static byte[] iv(byte[] f) {
    if (!valid(f)) return null;
    int n = f[1] & 0xff;
    byte[] out = new byte[n];
    System.arraycopy(f, 2, out, 0, n);
    return out;
  }

  static byte[] ciphertext(byte[] f) {
    if (!valid(f)) return null;
    int n = f[1] & 0xff;
    byte[] out = new byte[f.length - 2 - n];
    System.arraycopy(f, 2 + n, out, 0, out.length);
    return out;
  }

  // A key alias is a file name inside the Android keystore, so it is kept to what a keystore and a
  // log line both handle. null when the alias is usable.
  static String aliasProblem(String alias) {
    if (alias == null || alias.length() == 0) return "empty_alias";
    if (alias.length() > 64) return "long_alias";
    for (int i = 0; i < alias.length(); i++) {
      char c = alias.charAt(i);
      boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
          || c == '_' || c == '-' || c == '.';
      if (!ok) return "bad_alias";
    }
    return null;
  }

  // The words a biokey event can carry: the two outcomes, then the prompt's own words, which are
  // Biometrics' and are not redefined here.
  static boolean isEventWord(String s) {
    return "sealed".equals(s) || "opened".equals(s) || Biometrics.isWord(s);
  }
}
