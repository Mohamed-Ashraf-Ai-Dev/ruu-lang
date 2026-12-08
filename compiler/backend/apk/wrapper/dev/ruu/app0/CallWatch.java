// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The decisions behind the call watch, with no android.* import, so a JVM can put every one of them
// in front of a test (tests/call_watch_host.test.js). What needs the platform is in
// CallStateWatch.java: a PhoneStateListener subclass, because the callback Android wants here is a
// class and a java.lang.reflect.Proxy can only stand in for an interface.
//
// The shapes themselves - how a value becomes one token, how a missing value is said, how a read
// answers, how a request's first word and event id are read - are ClassCallbackHost's, because every
// class-typed callback needs the same four decisions and a second copy of them is a second thing to
// drift. What is here is only what is about a call.
//
// The state numbers are the platform's, written as literals on purpose. TelephonyManager
// .CALL_STATE_IDLE / CALL_STATE_RINGING / CALL_STATE_OFFHOOK are 0 / 1 / 2 in every release since
// API 1 (aosp-mirror platform_frameworks_base, telephony/java/android/telephony/TelephonyManager
// .java, android-15.0.0_r1, lines 6420/6426/6432), and a class that imported android.telephony to
// read the constants could not be compiled or run on a host at all.
final class CallWatch {
  static final int IDLE = 0;
  static final int RINGING = 1;
  static final int OFFHOOK = 2;

  private CallWatch() { }

  // "idle" | "ringing" | "offhook", and "unknown" for a state this build has never heard of: the
  // platform adds values, and a program that branches on the word must be able to see one it does
  // not know instead of having it called idle.
  static String stateName(int state) {
    if (state == IDLE) return "idle";
    if (state == RINGING) return "ringing";
    if (state == OFFHOOK) return "offhook";
    return "unknown";
  }

  // One line into the wrapper's one ring buffer (Bridge.postEvent), in the shape a proxied listener
  // already writes:
  //   <id> L onCallStateChanged s<state> s<number>
  // so androidapi::next_event reads it with no change at all: kind "listener", event_method
  // "onCallStateChanged", and the state and the number as its two values.
  //
  // A missing number is the token "n", not an empty string. They are different facts: the platform
  // hands an app without READ_CALL_LOG an empty string for every call, and a program that has to
  // say "I could not tell you who" must be able to tell that from a number that arrived empty.
  static String eventLine(long id, int state, String number) {
    return ClassCallbackHost.eventLine(id, "onCallStateChanged", new String[] { stateName(state), value(number) });
  }

  // "ok watching <state> numbers=<0|1>". numbers says whether this app will be given the calling
  // number at all, answered when the watch starts instead of discovered during a call: 1 means
  // READ_CALL_LOG is held, 0 means every callback will carry no number.
  static String watchReply(String state, boolean numbers) {
    return ClassCallbackHost.watchReply(state, "numbers=" + (numbers ? "1" : "0"));
  }

  // "ok <state> <number|-> <seq> <age_ms>", the same shape as a location fix line: every field one
  // token, and a number that did not arrive is "-" so the field count never changes.
  static String readReply(String state, String number, long seq, long ageMs) {
    return ClassCallbackHost.readReply(new String[] { state, value(number) }, seq, ageMs);
  }

  static String stoppedReply(long count) { return ClassCallbackHost.stoppedReply(count); }

  // The first word of a request payload: "watch", "read", "stop", or whatever the caller wrote.
  static String op(String rest) { return ClassCallbackHost.op(rest); }

  // The event id a "watch <id>" carries, or -1 when there is not one. The program chooses it, the
  // same way androidapi::watch does, so its own drain can tell this producer's events apart.
  static long watchId(String rest) { return ClassCallbackHost.watchId(rest); }

  // A number the platform gave as an empty string is a number that did not arrive: null, so the
  // token is "n" in an event and "-" in a read, and never a value nobody said.
  private static String value(String number) {
    String n = number == null ? "" : number.trim();
    return n.length() == 0 ? null : n;
  }
}
