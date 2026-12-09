package dev.ruu.app0;

import android.content.Context;
import android.telephony.TelephonyManager;
import java.util.regex.Pattern;

// The host harness for the call watch: CallWatch's decisions, and CallStateWatch end to end through
// the bridge's own event buffer. tests/call_watch_host.test.js compiles and runs it.
//
// android.telephony is a stand-in here (tests/call_watch_stubs), not the platform, and it is shaped
// like platform-35's class: one callback method, onCallStateChanged(int, String). The stub delivers
// the two answers developer.android.com documents for it - the number when the app holds
// READ_CALL_LOG, and an empty string when it does not - so what this proves is that the wrapper's
// class posts the documented line for each of them, that the line drains through the same q path a
// proxied listener's does, and that the watch/read/stop replies are exactly the strings the channel
// parses. What it cannot prove is that Android really calls it that way on a phone; that needs a
// device.
public final class CallWatchHarness {
  private static int pass = 0, fail = 0;

  private static void t(String what, Object got, Object want) {
    if (java.util.Objects.equals(want, got)) { pass++; System.out.println("PASS  " + what + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + what + "\n        want: " + want + "\n        got:  " + got); }
  }

  // The five escapes Bridge.esc writes, undone here by a third implementation: if the two ever
  // disagreed, the line this harness compares against the documented one would not match.
  private static String unesc(String s) {
    StringBuilder sb = new StringBuilder(s.length());
    int i = 0;
    while (i < s.length()) {
      char c = s.charAt(i);
      if (c == '%' && i + 2 < s.length()) {
        String hex = s.substring(i + 1, i + 3);
        int v = Integer.parseInt(hex, 16);
        sb.append((char) v);
        i += 3;
      } else { sb.append(c); i += 1; }
    }
    return sb.toString();
  }

  // Everything the bridge's buffer holds, as the program sees it: q answers one escaped value whose
  // lines are the events, so this undoes the outer escape and leaves the inner ones in place - the
  // same thing androidapi::fill_pending does before it parses each token.
  private static String drain() {
    String r = Bridge.handle("q");
    if (!r.startsWith("ok s")) return "ERR " + r;
    return unesc(r.substring(4));
  }

  private static boolean readIs(String prefix) {
    String r = CallStateWatch.read();
    return r != null && r.startsWith(prefix) && Pattern.matches(".* \\d+$", r);
  }

  public static void main(String[] args) {
    // ---- the decisions CallWatch owns ----
    t("state 0 is idle", CallWatch.stateName(0), "idle");
    t("state 1 is ringing", CallWatch.stateName(1), "ringing");
    t("state 2 is offhook", CallWatch.stateName(2), "offhook");
    t("a state the platform has not defined", CallWatch.stateName(9), "unknown");
    t("the line a ring posts", CallWatch.eventLine(7, 1, "+15551234567"),
        "7 L onCallStateChanged sringing s+15551234567");
    t("a number with a space in it", CallWatch.eventLine(7, 1, "012 345"),
        "7 L onCallStateChanged sringing s012%20345");
    t("no number is null, not empty", CallWatch.eventLine(7, 2, ""),
        "7 L onCallStateChanged soffhook n");
    t("a null number", CallWatch.eventLine(7, 0, null), "7 L onCallStateChanged sidle n");
    t("watch reply with numbers", CallWatch.watchReply("idle", true), "ok watching idle numbers=1");
    t("watch reply without numbers", CallWatch.watchReply("idle", false), "ok watching idle numbers=0");
    t("read reply", CallWatch.readReply("ringing", "+15551234567", 3, 12),
        "ok ringing +15551234567 3 12");
    t("read reply with no number", CallWatch.readReply("ringing", "", 3, 12), "ok ringing - 3 12");
    t("stopped reply", CallWatch.stoppedReply(4), "ok stopped 4");
    t("op of a watch", CallWatch.op("watch 7"), "watch");
    t("op with spaces around it", CallWatch.op("  read "), "read");
    t("the event id a watch carries", CallWatch.watchId("watch 7"), Long.valueOf(7));
    t("a watch with no id", CallWatch.watchId("watch"), Long.valueOf(-1));
    t("a watch id that is not a number", CallWatch.watchId("watch seven"), Long.valueOf(-1));

    // ---- the callback: a class, started through the service path, drained the way Ruu drains ----
    TelephonyManager phone = new TelephonyManager();
    Context ctx = new Context(phone);
    t("read before any callback", CallStateWatch.read(), null);
    t("start", CallStateWatch.start(ctx, 42, true), "ok watching idle numbers=1");
    t("the listener is registered", Boolean.valueOf(phone.watching()), Boolean.TRUE);
    t("nothing is posted before a call", drain(), "");

    // The callback an app with READ_CALL_LOG receives: the number, through the one method.
    phone.deliver(TelephonyManager.CALL_STATE_RINGING, "+15551234567");
    t("a ring is one event, with the number", drain(),
        "42 L onCallStateChanged sringing s+15551234567");
    t("read after the ring", Boolean.valueOf(readIs("ok ringing +15551234567 1 ")), Boolean.TRUE);

    // The callback an app without it receives: the same method, an empty string for the number.
    phone.deliverWithoutNumber(TelephonyManager.CALL_STATE_OFFHOOK);
    t("offhook with no number is one event too", drain(),
        "42 L onCallStateChanged soffhook n");
    t("read after the offhook", Boolean.valueOf(readIs("ok offhook - 2 ")), Boolean.TRUE);

    // A second start replaces the listener instead of stacking a second one: the count restarts and
    // one change is still one event, which is the failure a stacked registration would produce.
    t("restart", CallStateWatch.start(ctx, 5, false), "ok watching offhook numbers=0");
    phone.deliver(TelephonyManager.CALL_STATE_IDLE, "");
    t("one listener, one event", drain(), "5 L onCallStateChanged sidle n");

    t("stop counts the callbacks it delivered", Long.valueOf(CallStateWatch.stop(ctx)), Long.valueOf(1));
    t("stopped means unregistered", Boolean.valueOf(phone.watching()), Boolean.FALSE);
    phone.deliver(TelephonyManager.CALL_STATE_RINGING, "+15551234567");
    t("a stopped watch posts nothing", drain(), "");
    t("stopping twice is not an error", Long.valueOf(CallStateWatch.stop(ctx)), Long.valueOf(1));

    // A device with no telephony service answers null, which svcCall turns into
    // "error no_telephony_service": a tablet without a radio is not an exception.
    t("no telephony service", CallStateWatch.start(new Context(null), 1, true), null);

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail > 0) System.exit(1);
  }
}
