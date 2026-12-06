package dev.ruu.app0;

// The host harness for Bridge.java: the protocol, the value model, batching and every error code,
// run on a JVM with no phone and no android.jar. tests/bridge_jvm.test.js compiles and runs it.
//
// It exercises the protocol and the value model on a JVM, where the classes named below exist. Android classes are absent here, so an android.* case answers no_class, which
// is the same answer the phone gives for a class that is not there. This proves the marshalling and
// the error surface, not the platform's policy on hidden APIs.
public final class BridgeHarness {
  private static int pass = 0, fail = 0;

  private static void t(String req, String want) {
    String got = Bridge.handle(req);
    if (got.equals(want)) { pass++; System.out.println("PASS  " + req + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + req + "\n        want: " + want + "\n        got:  " + got); }
  }

  private static void has(String req, String needle) {
    String got = Bridge.handle(req);
    if (got.contains(needle)) { pass++; System.out.println("PASS  " + req + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + req + "\n        want it to contain: " + needle + "\n        got:  " + got); }
  }

  private static String id(String req) {
    String got = Bridge.handle(req);
    if (got.startsWith("ok h")) { System.out.println("note  " + req + "  ->  " + got); return got.substring(3); }
    fail++;
    System.out.println("FAIL  " + req + " should have produced a handle, got: " + got);
    return "h0";
  }

  // Signatures in any order: reflection promises no order across JVMs, and a newer JDK adds
  // methods, so an exact list or an exact count would fail on a different java than this one.
  private static void sigs(String req, String want) {
    String got = Bridge.handle(req);
    String[] g = got.replaceFirst("^ok n=\\d+ ", "").split(";");
    String[] w = want.split(";");
    java.util.Arrays.sort(g);
    java.util.Arrays.sort(w);
    if (java.util.Arrays.equals(g, w)) { pass++; System.out.println("PASS  " + req + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + req + "\n        want (any order): " + want + "\n        got:  " + got); }
  }

  private static void sigCount(String req, int min, String needle) {
    String got = Bridge.handle(req);
    java.util.regex.Matcher m = java.util.regex.Pattern.compile("^ok n=(\\d+) ").matcher(got);
    if (m.find() && Integer.parseInt(m.group(1)) >= min && got.contains(needle)) {
      pass++; System.out.println("PASS  " + req + "  ->  n=" + m.group(1) + " (>= " + min + "), lists " + needle);
    } else {
      fail++; System.out.println("FAIL  " + req + "\n        want n >= " + min + " and " + needle
          + "\n        got:  " + (got.length() > 160 ? got.substring(0, 160) + "..." : got));
    }
  }

  // An Activity in the one way that matters here: a method no Context has. The getter is here for
  // the same reason as the setter - screen::locked() reads it back, and a getter that only a device
  // can exercise is a getter that is wrong on a device and nowhere else. It starts at -1, which is
  // ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED: 0 would be landscape, so an unlocked app would
  // report itself locked to landscape and nothing here would notice.
  public static final class FakeActivity {
    public int requested = -1;
    public void setRequestedOrientation(int which) { requested = which; }
    public int getRequestedOrientation() { return requested; }
  }

  public static void main(String[] a) throws Exception {
    // C with no host: the honest answer, not a null that fails later at the call site.
    t("C", "error internal no_context_host");

    // static fields and methods, and overload resolution by score
    t("G java.lang.Boolean TRUE", "ok z1");
    t("G java.lang.Integer MAX_VALUE", "ok i2147483647");
    String out = id("G java.lang.System out");
    t("s java.lang.Integer toHexString i255", "ok sff");
    t("s java.lang.Math max i3 i7", "ok i7");
    t("s java.lang.Math max j3 j7", "ok j7");
    t("s java.lang.String valueOf i42", "ok s42");
    t("s java.lang.Integer parseInt s42", "ok i42");
    t("s java.lang.Math max i3 i7 i9", "error no_method max/3 static");

    // an instance method asked for as a static one is refused, not silently guessed
    t("s java.lang.String trim s%20abc%20", "error no_method trim/1 static");

    // handles and instance calls
    String list = id("n java.util.ArrayList");
    t("m " + list + " add sfoo", "ok z1");
    t("m " + list + " add sa%20b", "ok z1");
    t("m " + list + " size", "ok i2");
    t("m " + list + " get i0", "ok sfoo");
    t("m " + list + " get i1", "ok sa%20b");
    t("m " + list + " toString", "ok s[foo,%20a%20b]");
    t("L " + list, "error not_array java.util.ArrayList");
    t("m " + out + " println s%20%25", "ok v");

    // text that is not ASCII crosses unchanged in both directions
    String arabic = "\u0645\u0631\u062d\u0628\u0627";
    t("m " + list + " add s" + arabic, "ok z1");
    t("m " + list + " get i2", "ok s" + arabic);
    t("m " + list + " size", "ok i3");

    // a Class crosses as a handle, and a handle can be an argument
    String klass = id("s java.lang.Class forName sjava.lang.String");
    String arr = id("s java.lang.reflect.Array newInstance " + klass + " i3");
    t("L " + arr, "ok i3");
    t("e " + arr + " i1", "ok n");
    t("E " + arr + " i1 sz", "ok v");
    t("e " + arr + " i1", "ok sz");
    t("e " + arr + " i9", "error bad_index 9 of 3");
    t("r " + arr, "ok v");
    t("r " + klass, "ok v");
    t("r " + list, "ok v");
    t("m " + list + " size", "error bad_handle " + list);

    // null and forced types: an ambiguous call is answered, never guessed
    has("s java.lang.String valueOf n", "error ambiguous ");
    t("s java.lang.String valueOf Tjava.lang.Object=n", "ok snull");
    t("s java.lang.String valueOf Tjava.lang.String=n", "error no_method valueOf/1 static");

    // the errors a program can act on
    t("s java.lang.Integer parseInt sabc", "error threw NumberFormatException: For input string: \"abc\"");
    t("s java.lang.NoSuchClass atAll", "error no_class java.lang.NoSuchClass");
    t("G java.lang.Boolean TRUE z0", "error bad_op G needs a class and a field");
    t("P java.lang.Boolean TRUE z0", "error final_field java.lang.Boolean.TRUE");
    t("G java.lang.Boolean NOSUCH", "error no_field java.lang.Boolean.NOSUCH");
    t("", "error bad_op empty request");
    t("Z x", "error bad_op 'Z'");
    t("h x", "error bad_op h takes nothing");

    // signatures: what exists, so a program (or an AI writing one) looks it up instead of guessing
    sigs("x java.lang.Math max", "*max(double,double):double;*max(long,long):long;*max(int,int):int;*max(float,float):float");
    sigCount("x java.lang.Math", 89, "*sqrt(double):double");
    t("x java.lang.Math nosuch", "error no_method java.lang.Math.nosuch");

    // one request, many ops: thirteen ops in one exchange, one of them failing on its own line
    String req =
        "G java.lang.Boolean TRUE\n"
      + "s java.lang.Integer toHexString i255\n"
      + "G java.lang.Integer MAX_VALUE\n"
      + "s java.lang.Math max i3 i7\n"
      + "s java.lang.NoSuchClass x\n"
      + "s java.lang.String valueOf i42\n"
      + "G java.lang.System out\n"
      + "x java.lang.Math max\n"
      + "n java.util.ArrayList\n"
      + "s java.lang.Integer parseInt s42\n"
      + "G java.lang.Long MAX_VALUE\n"
      + "G java.lang.Boolean FALSE\n"
      + "s java.lang.Math min i3 i7";
    String[] bl = Bridge.handle(req).split("\n");
    if (bl.length == 13) { pass++; System.out.println("PASS  batch of 13 -> 13 answer lines from ONE call"); }
    else { fail++; System.out.println("FAIL  batch of 13 gave " + bl.length + " lines"); }
    String[] want = {
      "ok z1", "ok sff", "ok i2147483647", "ok i7",
      "error no_class java.lang.NoSuchClass",
      "ok s42", null, "~ok n=4 ", null, "ok i42", "ok j9223372036854775807", "ok z0", "ok i3"
    };
    for (int i = 0; i < want.length && i < bl.length; i++) {
      boolean okLine = want[i] == null ? bl[i].startsWith("ok h")
          : want[i].startsWith("~") ? bl[i].startsWith(want[i].substring(1))
          : want[i].equals(bl[i]);
      if (okLine) { pass++; System.out.println("PASS  batch line " + i + "  ->  " + bl[i]); }
      else { fail++; System.out.println("FAIL  batch line " + i + "\n        want: " + want[i] + "\n        got:  " + bl[i]); }
    }
    // the failing op did not poison its neighbours: line 3 and 5 answered, line 4 failed
    has("s java.lang.Math max i3 i7", "ok i7");
    t("b", "error bad_op 'b'");

    // a batch larger than the cap is refused whole, not answered in part
    StringBuilder big = new StringBuilder();
    for (int i = 0; i < 65; i++) { if (i > 0) big.append('\n'); big.append("G java.lang.Boolean TRUE"); }
    String over = Bridge.handle(big.toString());
    if (over.equals("error bad_op batch_too_large 65 of 64")) { pass++; System.out.println("PASS  batch of 65  ->  " + over); }
    else { fail++; System.out.println("FAIL  batch of 65  ->  " + over); }

    // events: a proxy for any interface, and a posted call answered into the ring buffer
    has("W java.lang.Runnable 9", "ok h");
    t("W java.lang.String 9", "error bad_arg java.lang.String is not an interface");
    t("W java.lang.NoSuchIface 9", "error no_class java.lang.NoSuchIface");
    t("w h999 set java.lang.Runnable 9", "error bad_handle h999");
    t("U 4 s java.lang.Integer toHexString i255", "ok v");
    t("U 5 s java.lang.Math max i3 i7", "ok v");
    // Drain until both answers are there, not just one: two posts to one thread can arrive
    // between two polls, and a loop that stops at the first event was a flaky test rather than a
    // flaky bridge. The executor is single-threaded, so the order is the submission order.
    StringBuilder got = new StringBuilder();
    for (int i = 0; i < 1000 && got.indexOf("5%20A%20ok%20i7") < 0; i++) {
      String part = Bridge.handle("q");
      if (part.startsWith("ok s")) got.append(part.substring(4));
      Thread.sleep(10);
    }
    String drained = "ok s" + got;
    t("q", "ok s");

    // No host attached yet: a request must be an explicit error, not a wait for a dialog that will
    // never appear.
    t("K 10 android.permission.CAMERA", "error internal no_permission_host");

    // permissions: the ask goes to the Activity, the answer comes back as an event with the id the
    // program chose, and granted / denied / blocked stay three distinguishable answers
    final String[] asked = new String[1];
    final int[] askedCode = new int[1];
    Bridge.attachHost(new Bridge.Host() {
      public void post(Runnable r) { r.run(); }
      public void ask(String permission, int code) { asked[0] = permission; askedCode[0] = code; }
    });
    // C: the wrapper's Context as a handle. A host with no Activity has none, and that is a named
    // error the program can show, not a null that fails later at the call site.
    t("C", "error internal no_context_host");
    Bridge.attachHost(new Bridge.Host() {
      public void post(Runnable r) { r.run(); }
      public void ask(String permission, int code) { }
      public Object context() { return new java.util.ArrayList<Object>(); }
    });
    String c1 = Bridge.handle("C");
    if (c1.startsWith("ok h")) {
      pass++; System.out.println("PASS  C with a host  ->  " + c1);
      t("r " + c1.substring(3), "ok v");
    } else { fail++; System.out.println("FAIL  C with a host  ->  " + c1); }
    Bridge.attachHost(new Bridge.Host() {
      public void post(Runnable r) { r.run(); }
      public void ask(String permission, int code) { asked[0] = permission; askedCode[0] = code; }
      // A host that can answer: the four words the wrapper and the channel share. The old harness
      // left this out and read the fallback word instead, which is how a fifth word survived.
      public String permState(String permission) {
        if (permission.endsWith("ACCESS_FINE_LOCATION")) return "denied_permanently";
        if (permission.endsWith("RECORD_AUDIO")) return "denied";
        return "granted";
      }
    });
    // K: a permission the app already holds has no dialog to show, so the bridge answers it itself
    // and never asks the host. The harness expected an ask here, which is what made main red: the
    // wrapper is right and the expectation was stale.
    String k1 = Bridge.handle("K 11 android.permission.CAMERA");
    if ("ok i0".equals(k1) && asked[0] == null) {
      pass++; System.out.println("PASS  K for a granted permission needs no dialog  ->  " + k1);
    } else { fail++; System.out.println("FAIL  K for a granted permission went to the host: " + k1 + " asked=" + asked[0]); }
    // One the app does not hold is asked on the UI thread, under our own request id.
    String k2 = Bridge.handle("K 12 android.permission.RECORD_AUDIO");
    if (k2.startsWith("ok i") && "android.permission.RECORD_AUDIO".equals(asked[0])
        && askedCode[0] == Integer.parseInt(k2.substring(4))) {
      pass++; System.out.println("PASS  K asked the host  ->  " + k2 + " for " + asked[0]);
    } else { fail++; System.out.println("FAIL  K did not reach the host: " + k2 + " asked=" + asked[0] + " code=" + askedCode[0]); }
    Bridge.onPermissionResult(askedCode[0], 0);
    String k3 = Bridge.handle("K 13 android.permission.ACCESS_FINE_LOCATION");
    Bridge.onPermissionResult(Integer.parseInt(k3.substring(4)), -1);
    String perms = Bridge.handle("q");
    String wantPerms = "ok s11%20P%20s%20granted%0A12%20P%20s%20denied%0A13%20P%20s%20denied_permanently";
    if (perms.equals(wantPerms)) { pass++; System.out.println("PASS  permission answers  ->  " + perms); }
    else { fail++; System.out.println("FAIL  permission answers\n        want: " + wantPerms + "\n        got:  " + perms); }
    // A host that cannot answer permState() throws, naming the permission it could not answer,
    // instead of picking a word for it. A test double that cannot answer has to say so: an invented
    // word looks exactly like a real answer, which is how "blocked" survived.
    Bridge.attachHost(new Bridge.Host() {
      public void post(Runnable r) { r.run(); }
      public void ask(String permission, int code) { }
    });
    String k4 = Bridge.handle("K 14 android.permission.CAMERA");
    try {
      Bridge.onPermissionResult(Integer.parseInt(k4.substring(4)), 1);
      fail++; System.out.println("FAIL  a host with no permState invented a word: " + Bridge.handle("q"));
    } catch (IllegalStateException e) {
      String m = String.valueOf(e.getMessage());
      if (m.contains("android.permission.CAMERA")) {
        pass++; System.out.println("PASS  no permState throws, naming the permission");
      } else { fail++; System.out.println("FAIL  the throw does not name the permission: " + m); }
    }
    Bridge.attachHost(new Bridge.Host() {
      public void post(Runnable r) { r.run(); }
      public void ask(String permission, int code) { asked[0] = permission; askedCode[0] = code; }
      public String permState(String permission) { return "granted"; }
    });
    // A code that is not ours must fall through to the wrapper's own handling, not be swallowed.
    if (!Bridge.onPermissionResult(771, 1)) { pass++; System.out.println("PASS  771 is not the bridge's"); }
    else { fail++; System.out.println("FAIL  771 was swallowed by the bridge"); }
    // the handle cap is an error, not silent growth
    System.out.println("--- cap: filling handles ---");
    String last = "";
    for (int i = 0; i < 200; i++) last = Bridge.handle("n java.lang.Object");
    if (last.startsWith("error too_many_handles")) { pass++; System.out.println("PASS  cap  ->  " + last); }
    else { fail++; System.out.println("FAIL  cap  ->  " + last); }
    System.out.println("note  " + Bridge.handle("h"));

    System.out.println();
    // The fact screen::lock depends on: the handle C hands back is the Activity itself, so a method
    // that exists only on an Activity resolves on it. The stand-in below has setRequestedOrientation
    // and nothing else, which is what makes this a test of resolution rather than of the platform.
    // Everything the earlier cases retained, released: the handle table is capped at 128 and this
    // case runs last.
    for (int i = 1; i < 200; i++) Bridge.handle("r h" + i);
    Bridge.attachHost(new Bridge.Host() {
      private final FakeActivity act = new FakeActivity();
      public void post(Runnable r) { r.run(); }
      public void ask(String permission, int code) { }
      public Object context() { return act; }
    });
    String act = id("C");
    // Before anything is asked for: the platform's own default, which screen::locked() turns into
    // "unspecified". A getter that answered 0 here would read as "landscape" on a phone.
    t("m " + act + " getRequestedOrientation", "ok i-1");
    t("m " + act + " setRequestedOrientation i6", "ok v");
    // The round trip screen::lock followed by screen::locked is: what was asked for is what comes
    // back, so locked() reports the request rather than a stale default.
    t("m " + act + " getRequestedOrientation", "ok i6");
    t("m " + act + " setRequestedOrientation i1", "ok v");
    t("m " + act + " getRequestedOrientation", "ok i1");
    t("m " + act + " setRequestedOrientation s6", "error no_method setRequestedOrientation/1");
    t("m " + act + " getRequestedOrientation i1", "error no_method getRequestedOrientation/1");
    t("m " + act + " getSystemService snone", "error no_method getSystemService/1");
    t("r " + act, "ok v");

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail > 0) System.exit(1);
  }
}
