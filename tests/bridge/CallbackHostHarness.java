package dev.ruu.app0;

// The host harness for ClassCallbackHost: the four decisions every class-typed callback shares, with no
// android.* anywhere, so a plain JVM can hold them. tests/callback_host.test.js compiles and runs it.
//
// Each case prints its own line and its own answer, so a failure names the decision that broke instead
// of a count. The last line is the tally the test reads.
public final class CallbackHostHarness {
  private static int pass = 0;
  private static int fail = 0;

  private static void eq(String name, String want, String got) {
    if (want.equals(got)) { pass++; System.out.println("PASS  " + name + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + name + "  ->  " + got + "  (want " + want + ")"); }
  }

  public static void main(String[] args) {
    // An event line: one token per value, "n" for a value that did not arrive, escapes for the ones
    // that did. A space in a value must not become a field boundary.
    eq("an event line is id, kind, method, then one token per value",
      "42 L onCallStateChanged sringing s+15551234567",
      ClassCallbackHost.eventLine(42, "onCallStateChanged", new String[] { "ringing", "+15551234567" }));
    eq("a missing value is n, not an empty token",
      "42 L onX n s",
      ClassCallbackHost.eventLine(42, "onX", new String[] { null, "" }));
    eq("a value with a space stays one token",
      "1 L onX sJohn%20Doe",
      ClassCallbackHost.eventLine(1, "onX", new String[] { "John Doe" }));

    // A read reply: every field one token, "-" for a missing one, then seq and age.
    eq("a read answers fields, then seq and age",
      "ok ringing - 3 12",
      ClassCallbackHost.readReply(new String[] { "ringing", null }, 3, 12));
    eq("an empty value reads as - as well",
      "ok idle - 0 5",
      ClassCallbackHost.readReply(new String[] { "idle", "" }, 0, 5));

    // The two fixed replies and the request parsing.
    eq("a watch reply is the caller's own words after the channel's prefix",
      "ok watching ringing numbers=1",
      ClassCallbackHost.watchReply("ringing", "numbers=1"));
    eq("a stop reply carries the count", "ok stopped 4", ClassCallbackHost.stoppedReply(4));
    eq("the op is the first word", "watch", ClassCallbackHost.op("  watch 9  "));
    eq("an empty request has an empty op", "", ClassCallbackHost.op(null));
    eq("the watch id is the second word", "9", Long.toString(ClassCallbackHost.watchId("watch 9")));
    eq("a watch with no id is -1", "-1", Long.toString(ClassCallbackHost.watchId("watch")));
    eq("an id that is not a number is -1", "-1", Long.toString(ClassCallbackHost.watchId("watch x")));

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail != 0) System.exit(1);
  }
}
