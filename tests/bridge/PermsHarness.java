package dev.ruu.app0;

// The host harness for Perms.state: the four permission words and the decision between them, run on
// a JVM with no phone. The decision is pure - booleans in, a word out - so every case can be put in
// front of it here, including the two that a device run reaches only by hand (the user turning the
// dialog off, and a permission the manifest never asked for).
//
// The cases that matter most:
//   - a permission the manifest does not declare is not_declared, never denied. Reporting it as a
//     denial blames the user for a build bug.
//   - not granted, dialog not available, already asked -> denied_permanently. Reporting it as denied
//     makes an app retry a dialog Android will never show.
//   - not granted, dialog not available, never asked -> denied, because the dialog is still there.
public final class PermsHarness {
  private static int pass = 0, fail = 0;

  private static void t(String what, String want, String got) {
    if (want.equals(got)) { pass++; System.out.println("PASS  " + what + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + what + "\n        want: " + want + "\n        got:  " + got); }
  }

  public static void main(String[] a) {
    // declared, granted, specialAccess, rationale, askedBefore
    t("declared and held", "granted", Perms.state(true, true, false, false, true));
    t("declared and held, special access", "granted", Perms.state(true, true, true, false, false));
    t("not declared, not held", "not_declared", Perms.state(false, false, false, false, false));
    t("not declared, asked before", "not_declared", Perms.state(false, false, false, false, true));
    t("not declared, special access", "not_declared", Perms.state(false, false, true, false, true));
    t("declared, denied, dialog available", "denied", Perms.state(true, false, false, true, true));
    t("declared, denied, dialog available, never asked", "denied", Perms.state(true, false, false, true, false));
    t("declared, denied, dialog gone, asked before", "denied_permanently", Perms.state(true, false, false, false, true));
    t("declared, denied, dialog gone, never asked", "denied", Perms.state(true, false, false, false, false));
    t("special access not held", "denied_permanently", Perms.state(true, false, true, false, true));
    t("special access not held, never asked", "denied_permanently", Perms.state(true, false, true, false, false));

    // Totality: every combination of the inputs answers one of the four words, and nothing else. A
    // fifth word invented here would be a state the query reports and the request does not.
    int combos = 0;
    boolean allFour = true;
    java.util.Set<String> seen = new java.util.HashSet<String>();
    for (int i = 0; i < 32; i++) {
      boolean declared = (i & 1) != 0, granted = (i & 2) != 0, special = (i & 4) != 0;
      boolean rationale = (i & 8) != 0, asked = (i & 16) != 0;
      String w = Perms.state(declared, granted, special, rationale, asked);
      combos++;
      seen.add(w);
      if (!Perms.isState(w)) { allFour = false; System.out.println("FAIL  combination " + i + " answered \"" + w + "\", which is not one of the four"); }
    }
    if (allFour) { pass++; System.out.println("PASS  all " + combos + " input combinations answer one of the four words"); }
    else fail++;
    t("the four words are the four words", "denied,denied_permanently,granted,not_declared",
        new java.util.TreeSet<String>(seen).toString().replace("[", "").replace("]", "").replace(" ", ""));

    // isState refuses everything else, so a wrapper that invents a word is caught by the language.
    t("isState refuses blocked", "false", "" + Perms.isState("blocked"));
    t("isState refuses an empty word", "false", "" + Perms.isState(""));
    t("isState refuses granted with a space", "false", "" + Perms.isState("granted "));

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail != 0) System.exit(1);
  }
}
