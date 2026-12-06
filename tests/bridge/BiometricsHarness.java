package dev.ruu.app0;

// The host harness for Biometrics: the platform's error codes turned into the seven words, on a JVM
// with no phone and no sensor. The decision is pure - an int in, a word out - so every code the
// platform documents can be put in front of it here, instead of one at a time on a device.
//
// The case that matters most: a phone with no reader, or nothing enrolled, must answer unavailable
// and never failed. "failed" means a real touch that did not match, and an app that says a
// fingerprint did not match when the phone has no fingerprint reader is worse than one that says
// nothing at all.
public final class BiometricsHarness {
  private static int pass = 0, fail = 0;

  private static void t(String what, String want, String got) {
    if (want.equals(got)) { pass++; System.out.println("PASS  " + what + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + what + "\n        want: " + want + "\n        got:  " + got); }
  }

  public static void main(String[] a) {
    // The cancellations, all three ways the user can end a prompt without authenticating.
    t("user cancelled", "cancelled", Biometrics.fromError(Biometrics.ERROR_USER_CANCELED));
    t("system cancelled", "cancelled", Biometrics.fromError(Biometrics.ERROR_CANCELED));
    t("negative button", "cancelled", Biometrics.fromError(Biometrics.ERROR_NEGATIVE_BUTTON));

    // Too many attempts, and too many for good: both lock the sensor out rather than failing a touch.
    t("lockout", "locked_out", Biometrics.fromError(Biometrics.ERROR_LOCKOUT));
    t("permanent lockout", "locked_out", Biometrics.fromError(Biometrics.ERROR_LOCKOUT_PERMANENT));

    t("timeout", "timed_out", Biometrics.fromError(Biometrics.ERROR_TIMEOUT));

    // Nothing usable: this is the one that must never read as a failed authentication.
    t("no biometrics enrolled", "unavailable", Biometrics.fromError(Biometrics.ERROR_NO_BIOMETRICS));
    t("no hardware", "unavailable", Biometrics.fromError(Biometrics.ERROR_HW_NOT_PRESENT));
    t("hardware unavailable", "unavailable", Biometrics.fromError(Biometrics.ERROR_HW_UNAVAILABLE));
    t("unable to process", "unavailable", Biometrics.fromError(Biometrics.ERROR_UNABLE_TO_PROCESS));
    t("no space", "unavailable", Biometrics.fromError(Biometrics.ERROR_NO_SPACE));

    // Anything the platform reports that is none of the above is an error, not a guess.
    t("vendor error", "error", Biometrics.fromError(Biometrics.ERROR_VENDOR));
    t("an unknown code", "error", Biometrics.fromError(999));

    // canAuthenticate: 0 is success, everything else is a reason there is nothing to show.
    t("can authenticate", "succeeded", Biometrics.fromCanAuthenticate(0));
    t("nothing enrolled", "unavailable", Biometrics.fromCanAuthenticate(11));
    t("no hardware", "unavailable", Biometrics.fromCanAuthenticate(12));
    t("hardware busy", "unavailable", Biometrics.fromCanAuthenticate(1));

    // Totality: every code from -2 to 20 answers one of the seven words, and "failed" is never one
    // of them - failed is only ever a real touch, which no error code means.
    boolean allWords = true, noFailed = true;
    for (int code = -2; code <= 20; code++) {
      String w = Biometrics.fromError(code);
      if (!Biometrics.isWord(w)) { allWords = false; System.out.println("FAIL  code " + code + " answered \"" + w + "\""); }
      if (Biometrics.FAILED.equals(w)) { noFailed = false; System.out.println("FAIL  code " + code + " answered failed, which no error code means"); }
    }
    if (allWords) { pass++; System.out.println("PASS  every code answers one of the seven words"); } else fail++;
    if (noFailed) { pass++; System.out.println("PASS  no error code answers failed"); } else fail++;

    // isWord refuses everything else, so a wrapper that invents a word is caught by the language.
    t("isWord refuses failed (it is a word)", "true", "" + Biometrics.isWord("failed"));
    t("isWord refuses blocked", "false", "" + Biometrics.isWord("blocked"));
    t("isWord refuses an empty word", "false", "" + Biometrics.isWord(""));

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail != 0) System.exit(1);
  }
}
