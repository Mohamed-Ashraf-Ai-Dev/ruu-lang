package dev.ruu.app0;

// The host harness for Touches.java: two simultaneous pointers through the event path, on a JVM.
//
// The events are the tuples the framework hands a touch listener - the raw action, the action index
// and the pointer count - with the raw action carrying the pointer index in its high byte, which is
// the whole reason this class exists. Nothing here needs a phone: the mapping is arithmetic, so a
// wrong one fails in a second instead of in a device run.
public final class TouchesHarness {
  private static int pass = 0, fail = 0;

  private static String feed(int rawAction, int index, int count) {
    StringBuilder b = new StringBuilder();
    for (String line : Touches.plan(rawAction, index, count)) {
      if (b.length() > 0) b.append(' ');
      b.append(line);
    }
    return b.toString();
  }

  private static void t(String name, String got, String want) {
    if (got.equals(want)) { pass++; System.out.println("PASS  " + name + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + name + "\n        want: " + want + "\n        got:  " + got); }
  }

  private static void ok(String name, boolean cond) {
    if (cond) { pass++; System.out.println("PASS  " + name); }
    else { fail++; System.out.println("FAIL  " + name); }
  }

  public static void main(String[] args) {
    // The raw values are what the framework actually hands over, index bits included:
    // ACTION_POINTER_DOWN for the second finger is 0x0105, not 5, and ACTION_POINTER_UP is 0x0106.
    t("finger 0 down", feed(0x0000, 0, 1), "down 0");
    t("finger 1 down", feed(0x0105, 1, 2), "down 1");
    t("two fingers move", feed(0x0002, 0, 2), "move 0 move 1");
    t("finger 1 up", feed(0x0106, 1, 2), "up 1");
    t("finger 0 up", feed(0x0001, 0, 1), "up 0");
    t("cancel with two fingers", feed(0x0003, 0, 2), "cancel 0 cancel 1");

    // One gesture end to end: both pointers must arrive and both must lift. This is the assertion
    // the device script makes against the event stream, made here against the mapping instead.
    StringBuilder g = new StringBuilder();
    g.append(feed(0x0000, 0, 1)).append(' ');
    g.append(feed(0x0105, 1, 2)).append(' ');
    g.append(feed(0x0002, 0, 2)).append(' ');
    g.append(feed(0x0106, 1, 2)).append(' ');
    g.append(feed(0x0001, 0, 1));
    String stream = g.toString();
    t("the whole gesture", stream, "down 0 down 1 move 0 move 1 up 1 up 0");
    ok("both pointers arrived", stream.contains("down 0") && stream.contains("down 1"));
    ok("both pointers lifted", stream.contains("up 0") && stream.contains("up 1"));

    // The unmasked comparison is the bug a device run found, asserted so it cannot come back: the
    // raw second-finger value is not ACTION_POINTER_DOWN, so anything that compares against the
    // constant without masking matches nothing.
    ok("the raw second-finger down is not ACTION_POINTER_DOWN",
       0x0105 != Touches.ACTION_POINTER_DOWN);
    t("the action survives masking", String.valueOf(0x0105 & Touches.ACTION_MASK), "5");

    // A pointer index outside the event's pointers is refused, not read: reading it would report the
    // wrong finger's coordinates and look like a working multi-touch that is silently wrong.
    t("index outside the event", feed(0x0105, 2, 2), "");
    t("negative index", feed(0x0105, -1, 2), "");
    // An action nobody handles produces no line rather than a guessed one.
    t("an unhandled action", feed(0x0004, 0, 1), "");

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail != 0) System.exit(1);
  }
}
