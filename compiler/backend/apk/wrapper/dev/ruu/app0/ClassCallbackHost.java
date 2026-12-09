// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The host for every callback whose type is a class, with no android.* import, so a JVM can put each
// decision in front of a test (tests/call_watch_host.test.js, tests/callback_host.test.js).
//
// Why this exists. Every listener the bridge can attach is a java.lang.reflect.Proxy (Bridge.makeProxy)
// and a Proxy can only stand in for an interface. Some of the platform's callbacks are classes:
// PhoneStateListener is one, and CallScreeningService and NotificationListenerService are bound
// Services the platform binds by class name. None of those can be reached by reflection at all - the
// wrapper has to subclass them - and before this file each such callback would have grown its own copy
// of the same four decisions: how a value becomes one token in an event line, how a missing value is
// said, how a read answers, and how a request's first word and its event id are read. Copies drift, and
// a drifted copy is a callback whose read answers a shape its own channel function cannot parse.
//
// What stays specific to one callback: the platform subclass (CallStateWatch is 60 lines of
// PhoneStateListener), the name of its method, and the words in its own replies. Everything else is
// here, in one place, so a second callback of this shape is a subclass and a table row and nothing else.
//
// The wire shapes, unchanged from the call watch, because androidapi::next_event already reads them:
//   event   <id> L <method> s<value> n s<value> ...      one line, posted through Bridge.postEvent
//   read    ok <v0> <v1> ... <seq> <age_ms>             a missing value is "-", never an empty token
//   watch   ok watching <words...>                      the caller's own words, one token each
//   stop    ok stopped <count>
final class ClassCallbackHost {
  private ClassCallbackHost() { }

  // One token of an event line. "s<esc>" for a value that arrived, "n" for one that did not: a program
  // has to be able to tell "the platform gave me nothing" from "the platform gave me an empty string",
  // and those are different facts everywhere this host is used.
  static String eventToken(String value) {
    if (value == null) return "n";
    return "s" + Bridge.esc(value);
  }

  // One line for the bridge's ring buffer: the event id the program chose, the kind the platform's
  // own proxied listeners write ("L"), the method name, then one token per value.
  static String eventLine(long id, String method, String[] values) {
    StringBuilder sb = new StringBuilder();
    sb.append(id).append(" L ").append(method);
    for (int i = 0; i < values.length; i++) sb.append(' ').append(eventToken(values[i]));
    return sb.toString();
  }

  // The newest sample, in the shape a read answers: every field one token, a missing one "-", then the
  // sequence number and how long ago it arrived. The field count never changes, so a caller can split
  // on spaces without asking how many values this callback happens to carry.
  static String readReply(String[] values, long seq, long ageMs) {
    StringBuilder sb = new StringBuilder("ok");
    for (int i = 0; i < values.length; i++) {
      String v = values[i];
      sb.append(' ').append(v == null || v.length() == 0 ? "-" : Bridge.esc(v));
    }
    sb.append(' ').append(seq).append(' ').append(ageMs);
    return sb.toString();
  }

  // "ok watching <words...>": the state now, and whatever the callback promises about what it will
  // deliver. The words are the callback's own; the prefix is the channel's, and channel.ruu checks it.
  static String watchReply(String... words) {
    StringBuilder sb = new StringBuilder("ok watching");
    for (int i = 0; i < words.length; i++) sb.append(' ').append(words[i]);
    return sb.toString();
  }

  static String stoppedReply(long count) { return "ok stopped " + count; }

  // The first word of a request payload: "watch", "read", "stop", or whatever the caller wrote.
  static String op(String rest) {
    String t = rest == null ? "" : rest.trim();
    int sp = t.indexOf(' ');
    return sp < 0 ? t : t.substring(0, sp);
  }

  // The event id a "watch <id>" carries, or -1 when there is not one. The program chooses it, the same
  // way androidapi::watch does, so its own drain can tell this producer's events apart.
  static long watchId(String rest) {
    String t = rest == null ? "" : rest.trim();
    int sp = t.indexOf(' ');
    if (sp < 0) return -1L;
    try { return Long.parseLong(t.substring(sp + 1).trim()); } catch (NumberFormatException e) { return -1L; }
  }
}
