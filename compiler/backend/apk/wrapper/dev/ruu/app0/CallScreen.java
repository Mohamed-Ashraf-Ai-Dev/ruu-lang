// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The decisions behind call screening, with no android.* import, so a JVM can put every one of them
// in front of a test (tests/call_screen.test.js). What needs the platform is RuuCallScreen.java: a
// CallScreeningService subclass, because the platform binds that service by class name and calls
// onScreenCall on a binder thread - a callback no java.lang.reflect.Proxy can stand in for.
//
// WHY THE DECISION IS NOT A ROUND TRIP TO RUU. onScreenCall has to answer before it returns: the
// platform holds the call until the service replies with a CallResponse. A program's loop runs on the
// UI thread and cannot be asked inside that window, so the program sets a policy before the call
// (channel::call_screen) and this class applies it on the binder thread. Every screened call is then
// posted as one event line for the program to read afterwards - the same ring buffer and the same
// shape the call watch writes, so androidapi::next_event parses it with no change:
//   <id> L onScreenCall s<number|n> s<allow|block>
//
// THE POLICY is one line: a default word ("allow" or "block"), then numbers to block whatever the
// default says. Numbers are compared after the characters a person types are stripped, so a policy
// written "+1 (555) 0100" matches the "+15550100" the platform delivers.
final class CallScreen {
  private CallScreen() { }

  static final String ALLOW = "allow";
  static final String BLOCK = "block";

  // "screen <default> [numbers...]" -> the policy as one canonical string, or "error <word>".
  // The canonical form is what the rest of this file reads: "<default>" or "<default>|<n>|<n>".
  // Every number is checked here rather than at match time: a policy that cannot be applied is
  // refused when it is set, which is a program's own line to read, and not silently at 3am when a
  // call is being screened.
  static String parsePolicy(String rest) {
    String t = rest == null ? "" : rest.trim();
    if (t.length() == 0) return "error bad_policy";
    String[] words = t.split("\\s+");
    String def = words[0];
    if (!ALLOW.equals(def) && !BLOCK.equals(def)) return "error bad_policy";
    StringBuilder sb = new StringBuilder(def);
    for (int i = 1; i < words.length; i++) {
      // A token that is not a number is refused, not repaired. Stripping the punctuation out of
      // "+1555010a" leaves something that looks like a number, and a policy built from it would
      // block a line the program never named - the test that found this expected a refusal.
      if (!looksLikeNumber(words[i])) return "error bad_number";
      String n = digits(words[i]);
      if (n.length() < 3 || n.length() > 20) return "error bad_number";
      sb.append('|').append(n);
    }
    return sb.toString();
  }

  // "ok screening default=<w> blocked=<n>": what the service will do, answered when the policy is set
  // so a program learns the wrapper took it, and not by watching a call go the wrong way.
  static String screenReply(String policy) {
    return "ok screening default=" + defaultOf(policy) + " blocked=" + blockedCount(policy);
  }

  static String defaultOf(String policy) {
    if (policy == null || policy.length() == 0) return ALLOW;
    int bar = policy.indexOf('|');
    return bar < 0 ? policy : policy.substring(0, bar);
  }

  static int blockedCount(String policy) {
    if (policy == null || policy.indexOf('|') < 0) return 0;
    int count = 0;
    for (int i = policy.indexOf('|'); i >= 0; i = policy.indexOf('|', i + 1)) count++;
    return count;
  }

  // "block" when the number is on the policy's list, otherwise the default. A call the platform gave
  // no number for is decided by the default alone: the list cannot match a number nobody has.
  static String decisionWord(String policy, String number) {
    String n = number == null ? "" : digits(number);
    if (n.length() > 0) {
      String suffix = "|" + n;
      if (policy != null && policy.endsWith(suffix)) return BLOCK;
      if (policy != null && policy.indexOf(suffix + "|") > 0) return BLOCK;
    }
    return defaultOf(policy);
  }

  static boolean blocks(String policy, String number) { return BLOCK.equals(decisionWord(policy, number)); }

  // One event line per screened call, in the shape every class callback writes.
  static String screenedLine(long id, String number, String decision) {
    return ClassCallbackHost.eventLine(id, "onScreenCall", new String[] { emptyToNull(number), decision });
  }

  // THE BIND. The platform binds this service with its own Intent; anything else that reaches onBind
  // is another app asking, and the answer is null - a refused bind, which the platform turns into a
  // failed bind rather than a live one. A null action is the system's own bind and is accepted: that
  // is what the framework passes, and refusing it would refuse every real call.
  static boolean bindAccepted(String action, String ownAction) {
    if (action == null || action.length() == 0) return true;
    return action.equals(ownAction);
  }

  // The bind lifecycle, as the numbers a reply carries. A second bind does not stack a second
  // registration: live stays 1 and binds counts how many times the platform came back, which is the
  // one thing that would otherwise be invisible until a call was screened twice.
  static String bindReply(int live, int binds) {
    return "ok bound live=" + live + " binds=" + binds;
  }

  static String unbindReply(int live, int binds) {
    return "ok unbound live=" + live + " binds=" + binds;
  }

  // A bind that arrives after onDestroy is refused with a word: the service object is gone, and a
  // wrapper that answered "ok bound" there would be describing a service the platform cannot reach.
  static String bindAfterDestroy() { return "error destroyed"; }

  // The characters a number is written with: digits, a leading +, and the punctuation a person types
  // between them. Anything else makes the token not a number.
  static boolean looksLikeNumber(String raw) {
    if (raw == null || raw.length() == 0) return false;
    for (int i = 0; i < raw.length(); i++) {
      char ch = raw.charAt(i);
      if (ch >= '0' && ch <= '9') continue;
      if (ch == '+' && i == 0) continue;
      if (ch == ' ' || ch == '-' || ch == '(' || ch == ')' || ch == '.') continue;
      return false;
    }
    return true;
  }

  // The digits of a number, with the punctuation a person types removed and a leading + kept: the
  // comparison is about which line, not about how it was written down.
  static String digits(String raw) {
    if (raw == null) return "";
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < raw.length(); i++) {
      char ch = raw.charAt(i);
      if (ch >= '0' && ch <= '9') sb.append(ch);
      else if (ch == '+' && sb.length() == 0) sb.append(ch);
    }
    return sb.toString();
  }

  // THE POLICY IN FORCE. Set once by the program through the channel, read on the binder thread by
  // the Service. volatile because those are two different threads and the read is a single
  // reference: a half-set policy is the one thing this must never hand to a call.
  private static volatile String policy = ALLOW;

  // Setting a policy parses it first, so what is stored is always a policy this file can apply: a
  // refused line leaves the previous policy in force rather than clearing it, because clearing it
  // would turn a mistyped request into "allow everything".
  static String setPolicy(String rest) {
    String parsed = parsePolicy(rest);
    if (parsed.startsWith("error ")) return parsed;
    policy = parsed;
    return screenReply(parsed);
  }

  static String currentPolicy() { return policy; }

  // For a test that needs to start from a known state, and for nothing else: the wrapper never
  // resets a policy on its own.
  static void resetForTest() { policy = ALLOW; }

  private static String emptyToNull(String v) {
    if (v == null) return null;
    String t = v.trim();
    return t.length() == 0 ? null : t;
  }
}
