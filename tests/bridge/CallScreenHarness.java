// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// Every decision in CallScreen.java, on a plain JVM. No android.* on the classpath: what needs the
// platform is RuuCallScreen, and the only thing there is the bind and the CallResponse.
public final class CallScreenHarness {
  private static int pass, fail;

  private static void check(String name, String got, String want) {
    boolean ok = got == null ? want == null : got.equals(want);
    if (ok) { pass++; System.out.println("PASS  " + name + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + name + "  ->  " + got + "  want  " + want); }
  }

  private static void check(String name, boolean got, boolean want) {
    check(name, got ? "true" : "false", want ? "true" : "false");
  }

  public static void main(String[] args) {
    // The policy line, and the three ways a program can get it wrong.
    check("a default alone is a policy", CallScreen.parsePolicy("allow"), "allow");
    check("block is a policy", CallScreen.parsePolicy("block"), "block");
    check("numbers are kept with the default", CallScreen.parsePolicy("  allow  +15550100 +15550101 "), "allow|+15550100|+15550101");
    check("no policy is refused", CallScreen.parsePolicy(""), "error bad_policy");
    check("a word that is not allow or block is refused", CallScreen.parsePolicy("maybe"), "error bad_policy");
    check("a number with a letter in it is refused", CallScreen.parsePolicy("allow +1555010a"), "error bad_number");
    check("a number too short to be one is refused", CallScreen.parsePolicy("allow 12"), "error bad_number");

    // The reply, and what the service will actually do.
    check("the reply says the default and how many are blocked", CallScreen.screenReply("allow|+15550100|+15550101"), "ok screening default=allow blocked=2");
    check("the reply for a bare default", CallScreen.screenReply("block"), "ok screening default=block blocked=0");
    check("a listed number is blocked whatever the default", CallScreen.decisionWord("allow|+15550100", "+15550100"), "block");
    check("a listed number is blocked under block too", CallScreen.decisionWord("block|+15550100", "+15550100"), "block");
    check("an unlisted number takes the default", CallScreen.decisionWord("allow|+15550100", "+15550199"), "allow");
    check("an unlisted number takes a block default", CallScreen.decisionWord("block|+15550100", "+15550199"), "block");
    check("a call with no number is decided by the default", CallScreen.decisionWord("allow|+15550100", null), "allow");
    check("the punctuation a person types does not defeat the list", CallScreen.decisionWord("allow|+15550100", "+1 (555) 0100"), "block");
    check("a list of two matches the second", CallScreen.decisionWord("allow|+15550100|+15550101", "+15550101"), "block");
    check("a prefix of a listed number is not a match", CallScreen.decisionWord("allow|+15550100", "+1555010"), "allow");

    // The event line the program reads, in the shape androidapi::next_event parses.
    check("a screened call is one event line", CallScreen.screenedLine(7, "+15550100", "block"), "7 L onScreenCall s+15550100 sblock");
    check("a call with no number is n, not an empty token", CallScreen.screenedLine(7, "", "allow"), "7 L onScreenCall n sallow");

    // The bind: the system's own Intent, this service's action, and another app asking.
    check("a null action is the system's own bind", CallScreen.bindAccepted(null, "android.telecom.CallScreeningService"), true);
    check("this service's own action is accepted", CallScreen.bindAccepted("android.telecom.CallScreeningService", "android.telecom.CallScreeningService"), true);
    check("another app's action is refused", CallScreen.bindAccepted("com.example.BIND", "android.telecom.CallScreeningService"), false);

    // The lifecycle numbers, including the second bind that must not stack a second registration.
    check("the first bind", CallScreen.bindReply(1, 1), "ok bound live=1 binds=1");
    check("a second bind replaces instead of stacking", CallScreen.bindReply(1, 2), "ok bound live=1 binds=2");
    check("an unbind leaves nothing live", CallScreen.unbindReply(0, 2), "ok unbound live=0 binds=2");
    check("a bind after destroy is refused", CallScreen.bindAfterDestroy(), "error destroyed");

    // The policy in force: set once, read on the binder thread, and a refused set changes nothing.
    CallScreen.resetForTest();
    check("the policy starts as allow", CallScreen.currentPolicy(), "allow");
    check("setting a policy answers what it will do", CallScreen.setPolicy("block +15550100"), "ok screening default=block blocked=1");
    check("the policy in force is the parsed one", CallScreen.currentPolicy(), "block|+15550100");
    check("a refused policy is answered with its word", CallScreen.setPolicy("allow 12"), "error bad_number");
    check("a refused policy leaves the last one in force", CallScreen.currentPolicy(), "block|+15550100");

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail != 0) System.exit(1);
  }
}
