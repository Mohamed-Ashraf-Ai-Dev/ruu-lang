package dev.ruu.app0;

import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.ArrayDeque;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Proxy;

// The dynamic bridge: a Ruu program names a Java class, method or field at run time and this
// class performs the call with java.lang.reflect. It is one more service on the channel the
// wrapper already has ("reflect"), so no typed service changes and the fast paths stay as they
// are: gps, notify, alarm, sfx and the rest are still hand-written methods that never touch
// reflection. This is the escape hatch beside them, not a replacement.
//
// WHAT IT IS FOR
//   The typed modules in compiler/stdruu cover about fifteen device features because each one is
//   a hand-written method here. Anything else was impossible rather than awkward. With this
//   service a program can reach any PUBLIC Android API that exists at run time, without a new
//   Java method and without rebuilding classes.dex. The Ruu side is compiler/stdruu/androidapi.ruu.
//
// PROTOCOL (tokens separated by single spaces, no token contains a space)
//   request   "<op> <operand>..."                      the app writes chan_req.txt
//   answer    "<id> ok <value>" | "<id> error <code> <detail>"
//
//   s <class> <method> [arg...]     static method call
//   n <class> [arg...]              constructor
//   m <handle> <method> [arg...]    instance method call
//   G <class> <field>               static field read
//   g <handle> <field>              instance field read
//   P <class> <field> <arg>         static field write
//   p <handle> <field> <arg>        instance field write
//   e <handle> <index>              array element read
//   E <handle> <index> <arg>        array element write
//   L <handle>                      array length
//   r <handle>                      release one handle
//   h                               how many handles are live, and the cap
//   C                               the wrapper's Context as a handle, for getSystemService
//   x <class> [method]              the public signatures, so a program (or an AI writing one)
//                                   can look up what exists instead of inventing it
//   W <iface> <id>                  a proxy for any listener interface, as a handle
//   w <handle> <attach> <iface> <id>  the same, attached by one of the target's methods
//   U <id> <op>                     run one op on the UI thread, answered as an event
//   q                               every event since the last drain, as one escaped value
//
// BATCHING: A REQUEST THAT HOLDS MORE THAN ONE LINE IS A BATCH
//   One request carrying N ops (one per line) is answered with N lines, one per op, in the same
//   order, each its own "ok <value>" or "error <code> <detail>". A failing op fails on its own
//   line and does not poison the ones around it. This exists because the cost of a call is the
//   round trip (about 150-250 ms), not the reflection (microseconds): twenty field reads in one
//   batch cost one round trip, twenty calls cost twenty. The cap is 64 ops in one request; more
//   is refused whole rather than answered in part.
//
//   arg    <tag><body>, optionally prefixed with T<type>= to force one parameter's type:
//          z0 z1 | i-42 | j9000000000000 | f1.5 | d1.5 | s<escaped> | n | h7
//   value  the same tags, plus "v" for a call that returns nothing
//   escape %25 for %, %20 for a space, %0A newline, %0D carriage return, %09 tab; every other
//          character goes through as it is. Only ASCII is escaped, so a string may hold Arabic.
//          A NUL byte is refused (unsupported_type nul_in_string): the file the answer travels in
//          cannot carry it.
//
// THE VALUE MODEL (decided before the code, because this is the real work, not the reflection)
//   Primitives cross as themselves: boolean, int, long, float, double. A string crosses as UTF-8
//   text with the five escapes above. null is bare "n". An array is an object, so it crosses as a
//   handle. Any other object crosses as a handle: an integer id that stands for the live Java
//   object in the table below, and stays valid until the program releases it or the process ends.
//   Handles are NOT garbage collected and nothing expires them: an app that keeps making objects
//   hits the cap and gets too_many_handles, which is the leak showing up as an error instead of
//   as silent memory growth. A handle also keeps its object alive, so holding an Activity or a
//   Context handle keeps the Activity alive.
//   An enum return crosses as its name in a string; a CharSequence crosses as a string.
//
// OVERLOADS
//   Arguments are matched to parameters by score: an exact type wins, a widening conversion is
//   worse, null fits any reference type. The lowest total wins. A tie is answered as "ambiguous"
//   with the candidates listed, and the program settles it with a T<type>= prefix on the argument
//   it cares about. Guessing a winner silently is how a bridge calls the wrong overload.
//
// CALLBACKS: A RING BUFFER, NOT A CALL INTO RUU
//   A listener is a java.lang.reflect.Proxy over any interface, tagged with an event id; when it
//   fires, the handler writes one line into a fixed ring buffer and returns the type's default.
//   A call posted with U runs on the UI thread and writes its answer line into the same buffer.
//   Ruu drains the buffer with q on its own loop, so a Java thread never calls into the program:
//   that is what makes a callback safe, and it is why a listener argument crosses as a value (a
//   string, a number, a bool, an enum name, or an object's class name) rather than as a handle.
//   A burst that fills the buffer is not lost silently: the drain reports how many were dropped.
//
// WHAT THIS DOES NOT DO
//   Lifecycle and permissions. Anything that needs a system dialog, an ActivityResult or a
//   permission grant still needs a method here: reflection cannot answer a dialog.
//   Non-SDK interfaces. Android 9+ refuses reflection on hidden members of public classes and on
//   hidden classes. This class never calls setAccessible: it looks only at public members, so the
//   blocklist turns into a plain no_method or not_public answer rather than a crash. That also
//   means no_method can mean "it exists in the platform but is not public API".
//
// THREADING AND COST
//   handleChan() runs on the UI thread, so every call here runs on the UI thread. That is the
//   right thread for anything that touches a View, and it means a slow call blocks the frame: a
//   call that does network I/O throws NetworkOnMainThreadException, which is the platform saying
//   so. A call costs a lookup, the boxing and the channel's own file poll (about 150-250 ms round
//   trip through chan_req.txt and chan_resp.txt), so this belongs in a startup path or behind a
//   tap, never in a frame loop. The typed modules are the frame-loop path.
final class Bridge {
  // The handle table. Small on purpose: a program that needs more than this many live Java
  // objects at once is not using the bridge as an escape hatch any more, and a cap makes the
  // leak visible instead of letting it grow until the process dies.
  private static final int HANDLE_CAP = 128;
  private static final int SIG_LIMIT = 40;
  private static final int BATCH_CAP = 64;

  private static final Map<Integer, Object> handles = new HashMap<Integer, Object>();
  private static int nextHandle = 1;

  // Lookups, cached by the same key the text protocol already carries: the class, the member name
  // and the argument tags. Two requests that differ only in an argument's value share an entry, so
  // the second call to a method is a table lookup and one invoke instead of a scan of every
  // overload. The keys include the forced type, so arg_as() cannot be served from the wrong entry.
  private static final Map<String, Class<?>> classCache = new HashMap<String, Class<?>>();
  private static final Map<String, Method> methodCache = new HashMap<String, Method>();
  private static final int CACHE_CAP = 512;

  private Bridge() { }

  // The one entry point MainActivity calls. It never throws: whatever goes wrong becomes an
  // "error <code> <detail>" answer, because an exception escaping here would kill the UI thread.
  static String handle(String rest) {
    String req = rest == null ? "" : rest.trim();
    if (req.length() == 0) return "error bad_op empty request";
    if (req.indexOf('\n') >= 0) return batch(req);
    return one(req);
  }

  // One op, answered one line. Shared by the single-op path and every line of a batch, so a batch
  // cannot behave differently from a lone call.
  private static String one(String line) {
    try {
      return dispatch(line);
    } catch (Bad b) {
      return "error " + b.code + " " + clean(b.detail);
    } catch (Throwable t) {
      return "error internal " + clean(simpleName(t) + ": " + t.getMessage());
    }
  }

  // The direct path: called from the .so on Ruu's own thread through JNI
  // (compiler/backend/android_bridge.c), which is what makes a call a call instead of a 150 ms file
  // poll. Same text in, same text out as handle(), so the two transports cannot disagree about a
  // value or an error. Runs on the Ruu thread, not the UI thread: see android_bridge.c.
  // Set for the length of a direct call, so dispatch can tell the two transports apart. A thread
  // local rather than a field: the same JVM serves the Ruu thread and the UI thread, and a field
  // would say whichever call ran last.
  private static final ThreadLocal<Boolean> directCall = new ThreadLocal<Boolean>();

  static String direct(String request) {
    directCall.set(Boolean.TRUE);
    try {
      return handle(request);
    } finally {
      directCall.remove();
    }
  }

  // A network op that arrived through the request file would run on the UI thread. Refused by name
  // here, because the alternative is NetworkOnMainThreadException in the middle of a frame.
  private static void needDirect(boolean onRuuThread, String op) throws Bad {
    if (!onRuuThread) {
      throw new Bad("no_direct", op + " needs the direct bridge: this request came through the file channel, which answers on the UI thread");
    }
  }

  // A value that may be absent. "-" is the empty string, which is how the network ops say "no
  // headers" and "no body" without inventing an empty token a split would drop.
  private static String dash(String tok) {
    return tok == null || tok.equals("-") ? "" : unesc(tok);
  }

  private static int intOf(String tok, String what) throws Bad {
    try {
      return Integer.parseInt(tok);
    } catch (Throwable t) {
      throw new Bad("bad_arg", what + " '" + tok + "'");
    }
  }

  // The foreground service, asked for from Ruu's thread: starting a service is a Context call and
  // any thread may make it. The bridge holds the host reference, so Net.java needs none of its own.
  private static String foreground(boolean on, String title, String body) throws Bad {
    if (host == null) throw new Bad("no_host", "no Activity is attached to the wrapper");
    String state = host.foreground(on, title, body);
    if (state == null || state.length() == 0) throw new Bad("no_host", "the wrapper has no foreground service to start");
    return state;
  }

  // N ops in, N answers out, in order, each attributable to its own op.
  private static String batch(String req) {
    String[] lines = req.split("\n");
    int n = 0;
    for (int i = 0; i < lines.length; i++) if (lines[i].trim().length() > 0) n++;
    if (n == 0) return "error bad_op empty_batch";
    if (n > BATCH_CAP) return "error bad_op batch_too_large " + n + " of " + BATCH_CAP;
    StringBuilder out = new StringBuilder();
    for (int i = 0; i < lines.length; i++) {
      String line = lines[i].trim();
      if (line.length() == 0) continue;
      if (out.length() > 0) out.append('\n');
      out.append(one(line));
    }
    return out.toString();
  }

  private static String dispatch(String rest) throws Bad {
    if (rest.length() == 0) throw new Bad("bad_op", "empty request");    String[] t = rest.split(" +");
    String op = t[0];
    // Whether this op arrived through the direct bridge (Ruu's own thread) or the request file (the
    // UI thread). The network ops below need the first: a blocking socket read on the UI thread is
    // an ANR, and the answer to "which thread am I on" has to come from the caller, not a guess.
    boolean onRuuThread = Boolean.TRUE.equals(directCall.get());
    if (op.equals("h")) {
      if (t.length != 1) throw new Bad("bad_op", "h takes nothing");
      return "ok n=" + handles.size() + " cap=" + HANDLE_CAP;
    }
    // C: the wrapper's own Context as a handle. A program needs one to reach a system service by
    // name (getSystemService) when there is no typed method for that service. No Activity attached
    // is an error here rather than a null that fails at the call site with no clue why.
    //
    // The object behind it is the Activity itself, not a Context wrapper, so a method that only
    // exists on an Activity resolves on it: screen::lock calls Activity.setRequestedOrientation
    // through this handle and needs no extra op. tests/bridge/BridgeHarness.java asserts exactly
    // that, because "the Context happens to be an Activity" is a fact worth a test, not a comment.
    if (op.equals("C")) {
      if (t.length != 1) throw new Bad("bad_op", "C takes nothing");
      Object ctx = (host == null) ? null : host.context();
      if (ctx == null) throw new Bad("internal", "no_context_host");
      return "ok h" + retain(ctx);
    }
    // ---- network (Net.java): one HTTPS request/response, one WebSocket client -------------------
    //
    // Every one of these runs on Ruu's thread through the direct bridge and nowhere else: a
    // WebSocket receive blocks until a message, a close or the timeout, and the file channel answers
    // on the UI thread, where that would freeze the app. A program whose APK carries a wrapper dex
    // older than these ops gets unknown_service or bad_op from the same bridge, which is a named
    // error and not a hang.
    //
    // The text escapes are Bridge.esc/unesc, so a URL, a header block and a body cross exactly as a
    // string argument does: spaces, newlines and Arabic survive, and a NUL is refused.
    if (op.equals("N")) {
      needDirect(onRuuThread, "N");
      if (t.length != 5 && t.length != 6) throw new Bad("bad_op", "N needs a method, a url, a header block, a body and an optional read timeout in ms");
      String headers = dash(t[3]);
      String body = dash(t[4]);
      int readMs = t.length == 6 ? intOf(t[5], "read timeout") : 0;
      Net.Reply reply;
      try {
        reply = Net.fetch(t[1], unesc(t[2]), headers, body, readMs);
      } catch (Net.Fail f) {
        throw new Bad(f.code, f.detail);
      }
      return "ok s" + esc(reply.frame());
    }
    if (op.equals("S")) {
      needDirect(onRuuThread, "S");
      if (t.length != 3) throw new Bad("bad_op", "S needs a url and a header block ('-' for none)");
      try {
        return "ok i" + Net.open(unesc(t[1]), dash(t[2]));
      } catch (Net.Fail f) {
        throw new Bad(f.code, f.detail);
      }
    }
    if (op.equals("T")) {
      needDirect(onRuuThread, "T");
      if (t.length != 3) throw new Bad("bad_op", "T needs a connection id and the text to send");
      try {
        Net.sendText(t[1], unesc(t[2]));
      } catch (Net.Fail f) {
        throw new Bad(f.code, f.detail);
      }
      return "ok v";
    }
    if (op.equals("B")) {
      needDirect(onRuuThread, "B");
      if (t.length != 3) throw new Bad("bad_op", "B needs a connection id and base64 bytes");
      try {
        Net.sendBinary(t[1], t[2]);
      } catch (Net.Fail f) {
        throw new Bad(f.code, f.detail);
      }
      return "ok v";
    }
    if (op.equals("R")) {
      needDirect(onRuuThread, "R");
      if (t.length != 3) throw new Bad("bad_op", "R needs a connection id and a timeout in ms (0 waits)");
      int ms = intOf(t[2], "timeout");
      String got;
      try {
        got = Net.recv(t[1], ms);
      } catch (Net.Fail f) {
        throw new Bad(f.code, f.detail);
      }
      return "ok s" + esc(got);
    }
    if (op.equals("X")) {
      needDirect(onRuuThread, "X");
      if (t.length != 2) throw new Bad("bad_op", "X needs a connection id");
      try {
        Net.close(t[1]);
      } catch (Net.Fail f) {
        throw new Bad(f.code, f.detail);
      }
      return "ok v";
    }
    // F: the foreground service, so a connection that outlives the screen is not a connection the
    // system may kill. "F on <title> <body>" starts it and takes the partial wake lock that keeps
    // the CPU awake for a socket read with the screen off; "F off" releases both.
    if (op.equals("F")) {
      if (t.length == 2 && t[1].equals("off")) return "ok s" + esc(foreground(false, "", ""));
      if (t.length == 4 && t[1].equals("on")) return "ok s" + esc(foreground(true, unesc(t[2]), unesc(t[3])));
      throw new Bad("bad_op", "F needs 'on <title> <body>' or 'off'");
    }
    if (op.equals("r")) {
      if (t.length != 2) throw new Bad("bad_op", "r needs a handle and nothing else");
      Integer id = handleId(t[1]);
      if (id == null) throw new Bad("bad_arg", "handle '" + t[1] + "'");
      if (handles.remove(id) == null) throw new Bad("bad_handle", t[1]);
      return "ok v";
    }
    if (op.equals("x")) {
      if (t.length != 2 && t.length != 3) throw new Bad("bad_op", "x takes a class and an optional method");
      return signatures(t[1], t.length > 2 ? t[2] : null);
    }
    if (op.equals("L")) {
      if (t.length != 2) throw new Bad("bad_op", "L takes a handle and nothing else");
      Object a = array(t[1]);
      return "ok i" + Array.getLength(a);
    }
    if (op.equals("e")) {
      if (t.length != 3) throw new Bad("bad_op", "e needs a handle and an index");
      Object a = array(t[1]);
      Object el = element(a, t[2]);
      return "ok " + enc(el);
    }
    if (op.equals("E")) {
      if (t.length != 4) throw new Bad("bad_op", "E needs a handle, an index and a value");
      Object a = array(t[1]);
      int i = index(a, t[2]);
      Class<?> comp = a.getClass().getComponentType();
      Val v = parseVal(t[3]);
      if (score(v, comp) < 0) throw new Bad("bad_arg", "value is not a " + typeName(comp));
      Array.set(a, i, box(v, comp));
      return "ok v";
    }
    if (op.equals("s")) {
      if (t.length < 3) throw new Bad("bad_op", "s needs a class and a method");
      Class<?> c = loadClass(t[1]);
      Val[] args = parseArgs(t, 3);
      Method m = pickMethod(c.getMethods(), t[2], args, true, keyOf("S", t[1], t[2], args));
      Object r = invoke(m, null, args);
      return "ok " + (m.getReturnType() == void.class ? "v" : enc(r));
    }
    if (op.equals("n")) {
      if (t.length < 2) throw new Bad("bad_op", "n needs a class");
      Class<?> c = loadClass(t[1]);
      Val[] args = parseArgs(t, 2);
      Constructor<?> k = pickCtor(c.getConstructors(), args);
      Object r = construct(k, args);
      return "ok " + enc(r);
    }
    if (op.equals("m")) {
      if (t.length < 3) throw new Bad("bad_op", "m needs a handle and a method");
      Object target = target(t[1]);
      Val[] args = parseArgs(t, 3);
      Method m = pickMethod(target.getClass().getMethods(), t[2], args, false,
          keyOf("M", target.getClass().getName(), t[2], args));
      Object r = invoke(m, target, args);
      return "ok " + (m.getReturnType() == void.class ? "v" : enc(r));
    }
    if (op.equals("G")) {
      if (t.length != 3) throw new Bad("bad_op", "G needs a class and a field");
      return "ok " + enc(readField(fieldOf(loadClass(t[1]), t[2], t[1] + "." + t[2]), null, true, t[1] + "." + t[2]));
    }
    if (op.equals("g")) {
      if (t.length != 3) throw new Bad("bad_op", "g needs a handle and a field");
      Object target = target(t[1]);
      return "ok " + enc(readField(fieldOf(target.getClass(), t[2], t[2]), target, false, t[2]));
    }
    if (op.equals("P") || op.equals("p")) {
      if (t.length != 4) throw new Bad("bad_op", op + " needs a class or handle, a field and a value");
      Val v = parseVal(t[3]);
      if (op.equals("P")) writeField(fieldOf(loadClass(t[1]), t[2], t[1] + "." + t[2]), null, true, v, t[1] + "." + t[2]);
      else { Object target = target(t[1]); writeField(fieldOf(target.getClass(), t[2], t[2]), target, false, v, t[2]); }
      return "ok v";
    }
    // W: a proxy for any listener interface, as a handle the program can pass to any call.
    if (op.equals("W")) {
      if (t.length != 3) throw new Bad("bad_op", "W needs an interface and an event id");
      Long eid = parseLong(t[2]);
      if (eid == null) throw new Bad("bad_arg", "event id '" + t[2] + "'");
      return "ok h" + retain(makeProxy(t[1], eid.longValue()));
    }
    // w: the same proxy, attached to an object by one of its methods (setOnClickListener, addListener).
    if (op.equals("w")) {
      if (t.length != 5) throw new Bad("bad_op", "w needs a handle, an attach method, an interface and an event id");
      Object target = target(t[1]);
      Class<?> iface = loadClass(t[3]);
      Long eid = parseLong(t[4]);
      if (eid == null) throw new Bad("bad_arg", "event id '" + t[4] + "'");
      Object proxy = makeProxy(t[3], eid.longValue());
      Method attach = null;
      Method[] cands = target.getClass().getMethods();
      for (int i = 0; i < cands.length; i++) {
        if (!cands[i].getName().equals(t[2])) continue;
        Class<?>[] ps = cands[i].getParameterTypes();
        if (ps.length == 1 && ps[0].isAssignableFrom(iface)) { attach = cands[i]; break; }
      }
      if (attach == null) throw new Bad("no_method", t[2] + "(" + t[3] + ") on " + typeName(target.getClass()));
      try {
        attach.invoke(target, new Object[] { proxy });
      } catch (InvocationTargetException e) {
        throw threw(e);
      } catch (IllegalAccessException e) {
        throw new Bad("not_public", t[2]);
      }
      return "ok h" + retain(proxy);
    }
    // U: run one op on the UI thread and answer it as an event. Ruu gets its id back immediately
    // and never blocks on the UI thread.
    if (op.equals("U")) {
      if (t.length < 3) throw new Bad("bad_op", "U needs an event id and one op");
      final Long eid = parseLong(t[1]);
      if (eid == null) throw new Bad("bad_arg", "event id '" + t[1] + "'");
      final String inner = joinFrom(t, 2);
      poster().execute(new Runnable() {
        public void run() { post(eid.longValue() + " A " + one(inner)); }
      });
      return "ok v";
    }
    // K: ask for one permission on the UI thread. The answer arrives as an event with this id,
    // through the same buffer as a listener callback, so Ruu never blocks on a dialog.
    if (op.equals("K")) {
      if (t.length != 3) throw new Bad("bad_op", "K needs an event id and one permission");
      final Long eid = parseLong(t[1]);
      if (eid == null) throw new Bad("bad_arg", "event id '" + t[1] + "'");
      final String permission = t[2];
      if (host == null) throw new Bad("internal", "no_permission_host");
      // Nothing to ask: a permission the manifest does not declare has no dialog and no grant, and
      // one the app already holds has nothing to request. Answering here is what keeps a request
      // from resolving to a word the query would never report.
      final String now = host.permState(permission);
      if ("not_declared".equals(now) || "granted".equals(now)) {
        post(eid.longValue() + " P s " + now);
        return "ok i0";
      }
      final int code;
      synchronized (permLock) {
        code = nextPermCode++;
        if (nextPermCode > 9999) nextPermCode = 9100;
        pendingPerms.put(Integer.valueOf(code), Long.valueOf(eid.longValue()));
        pendingPermNames.put(Integer.valueOf(code), permission);
      }
      final Host h = host;
      h.post(new Runnable() {
        public void run() { h.ask(permission, code); }
      });
      return "ok i" + code;
    }
    // q: everything that has happened since the last drain, as one escaped value.
    if (op.equals("q")) {
      if (t.length != 1) throw new Bad("bad_op", "q takes nothing");
      StringBuilder out = new StringBuilder();
      synchronized (eventLock) {
        while (!events.isEmpty()) {
          if (out.length() > 0) out.append('\n');
          out.append(events.removeFirst());
        }
        if (eventsDropped > 0) {
          if (out.length() > 0) out.append('\n');
          out.append("0 D ").append(eventsDropped);
          eventsDropped = 0;
        }
      }
      return "ok s" + esc(out.toString());
    }
    throw new Bad("bad_op", "'" + op + "'");
  }

  // ---- events: listener callbacks and posted UI answers ------------------------------------
  //
  // One ring buffer carries both producers, because they are one mechanism. A listener fires on
  // whatever thread Android calls it on; a posted call answers on the UI thread. Both write the
  // same two shapes and Ruu reads both the same way, on its own loop:
  //
  //   <id> L <method> <arg>...     a listener fired
  //   <id> A <answer line>         a posted call finished
  //   <id> D <count>               events were dropped (the buffer was full)
  //
  // Nothing here calls into Ruu. That is the whole point: a Java thread must never re-enter the
  // program, so a callback cannot deadlock the Ruu thread or run on top of it. Ruu drains the
  // buffer when it chooses.
  //
  // A listener argument crosses as a value: a string, a number, a bool, null, an enum name, or for
  // an object just its class name. It does not take a handle slot, because a burst of callbacks
  // must not be able to exhaust the handle table.
  private static final Object eventLock = new Object();
  private static final ArrayDeque<String> events = new ArrayDeque<String>();
  private static final int EVENT_CAP = 4096;
  private static long eventsDropped = 0;

  // Where a posted call runs. MainActivity attaches runOnUiThread at startup, which is the real
  // UI thread; a build that does not attach gets one background thread, and a View call posted
  // there throws into the answer event where the program can see it.
  private static volatile Executor uiPoster = null;

  // What the wrapper tells this class about the one thread that matters and the one dialog it can
  // answer. MainActivity implements both; a host that implements neither still gets the fallback
  // poster, and a permission request answers internal no_permission_host instead of pretending.
  interface Host {
    void post(Runnable r);
    void ask(String permission, int code);
    // Start or stop the foreground service that keeps the process up while a connection is open,
    // and the partial wake lock that keeps the CPU awake for a socket read with the screen off.
    // Answers "running" or "stopped". A host with no Activity (the JVM harness) cannot do it and
    // returns null, which the bridge reports as no_host rather than pretending the process is safe.
    default String foreground(boolean on, String title, String body) { return null; }
    // The Activity, as a Context a program can call getSystemService on. A host with no Activity
    // (the JVM harness) leaves it null and "C" answers internal no_context_host.
    default Object context() { return null; }
    // The permission's state in the four words the channel uses: granted, denied,
    // denied_permanently or not_declared. The bridge cannot work this out on its own - it needs the
    // manifest's requested list and the record of what has been asked - so the wrapper answers it
    // and the bridge never invents a word. Null on a host that cannot, and then the three-value
    // reading below is all there is.
    default String permState(String permission) { return null; }
  }

  private static volatile Host host = null;

  static void attachHost(Host h) {
    if (h == null) return;
    host = h;
    uiPoster = new Executor() {
      public void execute(Runnable r) { h.post(r); }
    };
  }

  // Permission requests in flight: the request code Android gives back, to the event id the program
  // chose. The typed flow uses 771 and 773 and never comes through here.
  private static final Map<Integer, Long> pendingPerms = new HashMap<Integer, Long>();
  private static final Map<Integer, String> pendingPermNames = new HashMap<Integer, String>();
  private static final Object permLock = new Object();
  private static int nextPermCode = 9100;

  // Called from MainActivity.onRequestPermissionsResult. True when the code was one of ours, so the
  // wrapper's own handling of 771 stays exactly as it was.
  //
  // state is the Activity's reading of the answer, because only it can see the platform's rules:
  //   1  granted
  //   0  denied this time (Android will still show the dialog again)
  //  -1  denied and the dialog will not come back ("don't ask again", or a policy denial)
  //
  // The word a program receives is the wrapper's four-word state whenever the host can answer it,
  // so this path and the channel's perm_state say the same thing about the same permission. The
  // three-value reading is the fallback for a host with no state to give (the JVM harness), not a
  // second vocabulary: a wrapper that can answer not_declared and denied_permanently never says
  // "blocked".
  static boolean onPermissionResult(int code, int state) {
    Long eid;
    String name;
    synchronized (permLock) {
      eid = pendingPerms.remove(Integer.valueOf(code));
      name = pendingPermNames.remove(Integer.valueOf(code));
    }
    if (eid == null) return false;
    Host h = host;
    String word = (h == null || name == null) ? null : h.permState(name);
    if (word == null) {
      // A host that cannot give a state used to get a word picked for it here - "blocked" - which is
      // a fifth word no program should ever see and a guess about a permission nobody asked the
      // platform about. A test double that cannot answer says so, with the name in the message,
      // instead of choosing a word: an invented answer looks exactly like a real one.
      throw new IllegalStateException("permission state unavailable for "
          + (name == null ? "(a permission the bridge was never asked for)" : name)
          + ": the host did not answer permState()");
    }
    post(eid.longValue() + " P s " + word);
    return true;
  }

  private static Executor poster() {
    Executor p = uiPoster;
    if (p != null) return p;
    synchronized (eventLock) {
      if (uiPoster == null) {
        // Daemon, so a posted call can never keep the process alive after the program is done.
        uiPoster = Executors.newSingleThreadExecutor(new java.util.concurrent.ThreadFactory() {
          public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "ruu-ui-fallback");
            t.setDaemon(true);
            return t;
          }
        });
      }
      return uiPoster;
    }
  }

  private static void post(String line) {
    synchronized (eventLock) {
      if (events.size() >= EVENT_CAP) { eventsDropped++; return; }
      events.addLast(line);
    }
  }

  // A callback whose type is a class posts its own line here. CallStateWatch is a wrapper-side
  // PhoneStateListener subclass, which no proxy can be, and it writes to this same buffer: same cap,
  // same dropped count, same drain with q. A class-typed callback is one more producer on the one
  // mechanism, not a second queue and not a second way for Java to reach the program.
  static void postEvent(String line) { post(line); }

  // A proxy for any listener interface: one handler, whatever the interface. A method that returns
  // something answers the type's default, because a listener is being faked, not implemented.
  private static Object makeProxy(String ifaceName, final long eid) throws Bad {
    Class<?> iface = loadClass(ifaceName);
    if (!iface.isInterface()) throw new Bad("bad_arg", ifaceName + " is not an interface");
    try {
      return Proxy.newProxyInstance(iface.getClassLoader(), new Class<?>[] { iface },
          new InvocationHandler() {
            public Object invoke(Object self, Method m, Object[] args) {
              String name = m.getName();
              if (name.equals("toString") && (args == null || args.length == 0)) return "ruu-listener-" + eid;
              if (name.equals("hashCode") && (args == null || args.length == 0)) return Integer.valueOf((int) eid);
              if (name.equals("equals") && args != null && args.length == 1) return Boolean.valueOf(self == args[0]);
              StringBuilder sb = new StringBuilder();
              sb.append(eid).append(" L ").append(name);
              if (args != null) for (int i = 0; i < args.length; i++) sb.append(' ').append(eventArg(args[i]));
              post(sb.toString());
              return defaultValue(m.getReturnType());
            }
          });
    } catch (Throwable e) {
      throw new Bad("internal", "proxy " + ifaceName + ": " + simpleName(e) + ": " + e.getMessage());
    }
  }

  private static String eventArg(Object o) {
    if (o == null) return "n";
    if (o instanceof String) return "s" + esc((String) o);
    if (o instanceof CharSequence) return "s" + esc(o.toString());
    if (o instanceof Boolean) return ((Boolean) o).booleanValue() ? "z1" : "z0";
    if (o instanceof Float || o instanceof Double) return "d" + ((Number) o).doubleValue();
    if (o instanceof Number) return "i" + ((Number) o).longValue();
    if (o instanceof Enum) return "s" + esc(((Enum<?>) o).name());
    if (o.getClass().isArray()) {
      return "s" + esc("[" + o.getClass().getComponentType().getName() + " len=" + Array.getLength(o) + "]");
    }
    return "s" + esc(o.getClass().getName());
  }

  private static Object defaultValue(Class<?> t) {
    if (t == void.class) return null;
    if (t == boolean.class) return Boolean.FALSE;
    if (t == char.class) return Character.valueOf('\u0000');
    if (t == byte.class) return Byte.valueOf((byte) 0);
    if (t == short.class) return Short.valueOf((short) 0);
    if (t == int.class) return Integer.valueOf(0);
    if (t == long.class) return Long.valueOf(0L);
    if (t == float.class) return Float.valueOf(0f);
    if (t == double.class) return Double.valueOf(0d);
    return null;
  }

  // ---- handles ---------------------------------------------------------------------------

  // A handle is written h7 everywhere, so the ops that take one and the values that carry one
  // accept the same token.
  private static Integer handleId(String token) {
    String bare = token;
    if (bare.length() > 0 && bare.charAt(0) == 'h') bare = bare.substring(1);
    return parseInt(bare);
  }

  // An index is a value like any other, so it may arrive as 1 or as i1; both mean the same.
  private static Integer intArg(String token) {
    String bare = token;
    if (bare.length() > 0 && bare.charAt(0) == 'i') bare = bare.substring(1);
    return parseInt(bare);
  }

  private static Object target(String token) throws Bad {
    Integer id = handleId(token);
    if (id == null) throw new Bad("bad_arg", "handle '" + token + "'");
    Object o = handles.get(id);
    if (o == null) throw new Bad("bad_handle", token);
    return o;
  }

  private static int retain(Object o) throws Bad {
    if (handles.size() >= HANDLE_CAP) {
      throw new Bad("too_many_handles", "n=" + handles.size() + " cap=" + HANDLE_CAP + "; release what the program is done with (r <handle>)");
    }
    int id = nextHandle++;
    handles.put(Integer.valueOf(id), o);
    return id;
  }

  private static Object array(String token) throws Bad {
    Object o = target(token);
    if (!o.getClass().isArray()) throw new Bad("not_array", typeName(o.getClass()));
    return o;
  }

  private static int index(Object a, String token) throws Bad {
    Integer i = intArg(token);
    if (i == null) throw new Bad("bad_arg", "index '" + token + "'");
    int n = Array.getLength(a);
    if (i.intValue() < 0 || i.intValue() >= n) throw new Bad("bad_index", i + " of " + n);
    return i.intValue();
  }

  private static Object element(Object a, String token) throws Bad {
    return Array.get(a, index(a, token));
  }

  // ---- fields ----------------------------------------------------------------------------

  // A public field by name. getField() throws a checked exception of its own, and a field that
  // does not exist is an answer to the caller, not a fault in the wrapper.
  private static Field fieldOf(Class<?> c, String name, String what) throws Bad {
    try {
      return c.getField(name);
    } catch (NoSuchFieldException e) {
      throw new Bad("no_field", what);
    } catch (Throwable t) {
      throw new Bad("no_field", what + " (" + simpleName(t) + ")");
    }
  }

  private static Object readField(Field f, Object target, boolean wantStatic, String what) throws Bad {
    if (Modifier.isStatic(f.getModifiers()) != wantStatic) {
      throw new Bad(wantStatic ? "not_static" : "not_instance", what);
    }
    try {
      return f.get(target);
    } catch (IllegalAccessException e) {
      throw new Bad("not_public", what);
    } catch (Throwable t) {
      throw new Bad("threw", clean(simpleName(t) + ": " + t.getMessage()));
    }
  }

  private static void writeField(Field f, Object target, boolean wantStatic, Val v, String what) throws Bad {
    if (Modifier.isStatic(f.getModifiers()) != wantStatic) {
      throw new Bad(wantStatic ? "not_static" : "not_instance", what);
    }
    if (Modifier.isFinal(f.getModifiers())) throw new Bad("final_field", what);
    Class<?> ft = f.getType();
    if (score(v, ft) < 0) throw new Bad("bad_arg", "value is not a " + typeName(ft));
    try {
      f.set(target, box(v, ft));
    } catch (IllegalAccessException e) {
      throw new Bad("not_public", what);
    } catch (Throwable t) {
      throw new Bad("threw", clean(simpleName(t) + ": " + t.getMessage()));
    }
  }

  // ---- method and constructor selection ---------------------------------------------------

  private static Method pickMethod(Method[] ms, String name, Val[] args, boolean wantStatic, String cacheKey) throws Bad {
    if (cacheKey != null) {
      Method hit = methodCache.get(cacheKey);
      if (hit != null) return hit;
    }
    Method best = null;
    int bestScore = Integer.MAX_VALUE;
    List<String> tied = new ArrayList<String>();
    for (int k = 0; k < ms.length; k++) {
      Method m = ms[k];
      if (!m.getName().equals(name)) continue;
      if (Modifier.isStatic(m.getModifiers()) != wantStatic) continue;
      Class<?>[] ps = m.getParameterTypes();
      if (ps.length != args.length) continue;
      int total = 0;
      boolean ok = true;
      for (int i = 0; i < ps.length && ok; i++) {
        int s = score(args[i], ps[i]);
        if (s < 0) ok = false; else total += s;
      }
      if (!ok) continue;
      if (total < bestScore) {
        bestScore = total;
        best = m;
        tied.clear();
        tied.add(sig(m));
      } else if (total == bestScore && !tied.contains(sig(m))) {
        tied.add(sig(m));
      }
    }
    if (best == null) throw new Bad("no_method", name + "/" + args.length + (wantStatic ? " static" : ""));
    if (tied.size() > 1) throw new Bad("ambiguous", join(tied, " | "));
    if (cacheKey != null && methodCache.size() < CACHE_CAP) methodCache.put(cacheKey, best);
    return best;
  }

  // The cache key for a call: what decides which overload is picked, and nothing else.
  private static String keyOf(String op, String cls, String member, Val[] args) {
    StringBuilder sb = new StringBuilder(op).append(':').append(cls).append('.').append(member).append('/');
    for (int i = 0; i < args.length; i++) {
      sb.append(args[i].kind);
      if (args[i].forced != null) sb.append('T').append(args[i].forced);
    }
    return sb.toString();
  }

  private static Constructor<?> pickCtor(Constructor<?>[] ks, Val[] args) throws Bad {
    Constructor<?> best = null;
    int bestScore = Integer.MAX_VALUE;
    List<String> tied = new ArrayList<String>();
    for (int k = 0; k < ks.length; k++) {
      Constructor<?> c = ks[k];
      Class<?>[] ps = c.getParameterTypes();
      if (ps.length != args.length) continue;
      int total = 0;
      boolean ok = true;
      for (int i = 0; i < ps.length && ok; i++) {
        int s = score(args[i], ps[i]);
        if (s < 0) ok = false; else total += s;
      }
      if (!ok) continue;
      String s = ctorSig(c);
      if (total < bestScore) {
        bestScore = total;
        best = c;
        tied.clear();
        tied.add(s);
      } else if (total == bestScore && !tied.contains(s)) {
        tied.add(s);
      }
    }
    if (best == null) throw new Bad("no_method", "constructor/" + args.length);
    if (tied.size() > 1) throw new Bad("ambiguous", join(tied, " | "));
    return best;
  }

  private static Object construct(Constructor<?> k, Val[] args) throws Bad {
    Object[] boxed = boxAll(args, k.getParameterTypes());
    try {
      return k.newInstance(boxed);
    } catch (InvocationTargetException ite) {
      throw threw(ite);
    } catch (IllegalAccessException e) {
      throw new Bad("not_public", ctorSig(k));
    } catch (InstantiationException e) {
      throw new Bad("not_public", ctorSig(k) + " (abstract or an interface)");
    }
  }

  private static Object invoke(Method m, Object target, Val[] args) throws Bad {
    Object[] boxed = boxAll(args, m.getParameterTypes());
    try {
      return m.invoke(target, boxed);
    } catch (InvocationTargetException ite) {
      throw threw(ite);
    } catch (IllegalAccessException e) {
      // A public method can still be unreachable when its declaring class is not public, which is
      // common for objects a factory returns. The same signature on a public supertype is
      // reachable, so look for it there before giving up.
      Method alt = publicDeclaration(target, m);
      if (alt == null) throw new Bad("not_public", sig(m));
      try {
        return alt.invoke(target, boxed);
      } catch (InvocationTargetException ite) {
        throw threw(ite);
      } catch (IllegalAccessException e2) {
        throw new Bad("not_public", sig(m));
      }
    }
  }

  private static Method publicDeclaration(Object target, Method m) {
    Class<?> k = target == null ? m.getDeclaringClass() : target.getClass();
    Class<?>[] ps = m.getParameterTypes();
    while (k != null) {
      if (Modifier.isPublic(k.getModifiers())) {
        try { return k.getMethod(m.getName(), ps); } catch (Throwable ignored) { }
      }
      Class<?>[] ifs = k.getInterfaces();
      for (int i = 0; i < ifs.length; i++) {
        if (!Modifier.isPublic(ifs[i].getModifiers())) continue;
        try { return ifs[i].getMethod(m.getName(), ps); } catch (Throwable ignored) { }
      }
      k = k.getSuperclass();
    }
    return null;
  }

  private static Bad threw(InvocationTargetException ite) {
    Throwable c = ite.getCause() == null ? ite : ite.getCause();
    return new Bad("threw", simpleName(c) + ": " + c.getMessage());
  }

  // ---- the value model -------------------------------------------------------------------

  private static int score(Val v, Class<?> p) {
    if (v.forced != null && !typeName(p).equals(v.forced)) return -1;
    switch (v.kind) {
      case 'n':
        return p.isPrimitive() ? -1 : 3;
      case 'z':
        return (p == boolean.class || p == Boolean.class) ? 0 : -1;
      case 'i':
        if (p == int.class || p == Integer.class) return 0;
        if (p == long.class || p == Long.class) return 2;
        if (p == float.class || p == Float.class || p == double.class || p == Double.class) return 2;
        if (p == short.class || p == Short.class) return inRange(v.num, Short.MIN_VALUE, Short.MAX_VALUE) ? 3 : -1;
        if (p == byte.class || p == Byte.class) return inRange(v.num, Byte.MIN_VALUE, Byte.MAX_VALUE) ? 3 : -1;
        if (p == Object.class || p == Number.class) return 1;
        return -1;
      case 'j':
        if (p == long.class || p == Long.class) return 0;
        if (p == float.class || p == Float.class || p == double.class || p == Double.class) return 2;
        if (p == Object.class || p == Number.class) return 1;
        return -1;
      case 'f':
      case 'd':
        if (p == double.class || p == Double.class) return v.kind == 'd' ? 0 : 1;
        if (p == float.class || p == Float.class) return v.kind == 'f' ? 0 : 1;
        if (p == Object.class || p == Number.class) return 1;
        return -1;
      case 's':
        if (p == String.class) return 0;
        if (p == CharSequence.class || p == Object.class || p == Comparable.class) return 1;
        return -1;
      case 'h':
        if (v.object == null) return -1;
        if (p == Object.class) return 1;
        return p.isInstance(v.object) ? 0 : -1;
      default:
        return -1;
    }
  }

  private static Object box(Val v, Class<?> p) {
    switch (v.kind) {
      case 'n':
        return null;
      case 'z':
        return Boolean.valueOf(v.flag);
      case 'i':
        if (p == long.class || p == Long.class) return Long.valueOf(v.num);
        if (p == float.class || p == Float.class) return Float.valueOf((float) v.num);
        if (p == double.class || p == Double.class) return Double.valueOf((double) v.num);
        if (p == short.class || p == Short.class) return Short.valueOf((short) v.num);
        if (p == byte.class || p == Byte.class) return Byte.valueOf((byte) v.num);
        return Integer.valueOf((int) v.num);
      case 'j':
        if (p == float.class || p == Float.class) return Float.valueOf((float) v.num);
        if (p == double.class || p == Double.class) return Double.valueOf((double) v.num);
        return Long.valueOf(v.num);
      case 'f':
      case 'd':
        if (p == float.class || p == Float.class) return Float.valueOf((float) v.dec);
        return Double.valueOf(v.dec);
      case 's':
        return v.text;
      case 'h':
        return v.object;
      default:
        return null;
    }
  }

  private static Object[] boxAll(Val[] args, Class<?>[] ps) {
    Object[] out = new Object[args.length];
    for (int i = 0; i < args.length; i++) out[i] = box(args[i], ps[i]);
    return out;
  }

  private static String enc(Object o) throws Bad {
    if (o == null) return "n";
    if (o instanceof String) return "s" + esc((String) o);
    if (o instanceof Boolean) return ((Boolean) o).booleanValue() ? "z1" : "z0";
    if (o instanceof Long) return "j" + ((Long) o).longValue();
    if (o instanceof Integer || o instanceof Short || o instanceof Byte) return "i" + ((Number) o).longValue();
    if (o instanceof Float) return "f" + ((Float) o).floatValue();
    if (o instanceof Double) return "d" + ((Double) o).doubleValue();
    if (o instanceof Character) return "s" + esc(String.valueOf(o));
    if (o instanceof CharSequence) return "s" + esc(o.toString());
    if (o instanceof Enum) return "s" + esc(((Enum<?>) o).name());
    return "h" + retain(o);
  }

  // ---- parsing ---------------------------------------------------------------------------

  // The rest of a request line, rebuilt: an op that carries another op inside it (U) must not
  // have its inner text normalised away.
  private static String joinFrom(String[] t, int from) {
    StringBuilder sb = new StringBuilder();
    for (int i = from; i < t.length; i++) { if (sb.length() > 0) sb.append(' '); sb.append(t[i]); }
    return sb.toString();
  }

  private static Val[] parseArgs(String[] t, int from) throws Bad {
    Val[] out = new Val[t.length - from];
    for (int i = from; i < t.length; i++) out[i - from] = parseVal(t[i]);
    return out;
  }

  private static Val parseVal(String token) throws Bad {
    Val v = new Val();
    String body = token;
    if (body.length() > 0 && body.charAt(0) == 'T') {
      int eq = body.indexOf('=');
      if (eq < 2) throw new Bad("bad_arg", "a forced type is written T<type>=<value>");
      v.forced = body.substring(1, eq);
      body = body.substring(eq + 1);
    }
    if (body.length() == 0) throw new Bad("bad_arg", "empty value");
    v.kind = body.charAt(0);
    String b = body.substring(1);
    switch (v.kind) {
      case 'z':
        if (!b.equals("0") && !b.equals("1")) throw new Bad("bad_arg", "a boolean is z0 or z1");
        v.flag = b.equals("1");
        break;
      case 'i':
      case 'j':
        Long n = parseLong(b);
        if (n == null) throw new Bad("bad_arg", "number '" + b + "'");
        v.num = n.longValue();
        break;
      case 'f':
      case 'd':
        Double d = parseDouble(b);
        if (d == null) throw new Bad("bad_arg", "number '" + b + "'");
        v.dec = d.doubleValue();
        break;
      case 's':
        v.text = unesc(b);
        if (v.text.indexOf('\u0000') >= 0) throw new Bad("unsupported_type", "nul_in_string");
        break;
      case 'n':
        if (b.length() != 0) throw new Bad("bad_arg", "null is bare n");
        break;
      case 'h':
        Integer id = parseInt(b);
        if (id == null) throw new Bad("bad_arg", "handle '" + b + "'");
        v.object = handles.get(id);
        if (v.object == null) throw new Bad("bad_handle", "h" + b);
        break;
      default:
        throw new Bad("bad_arg", "unknown tag '" + v.kind + "'");
    }
    return v;
  }

  private static Class<?> loadClass(String name) throws Bad {
    Class<?> hit = classCache.get(name);
    if (hit != null) return hit;
    try {
      Class<?> c = Class.forName(name, false, Bridge.class.getClassLoader());
      if (classCache.size() < CACHE_CAP) classCache.put(name, c);
      return c;
    } catch (ClassNotFoundException e) {
      throw new Bad("no_class", name);
    } catch (Throwable t) {
      throw new Bad("no_class", name + " (" + simpleName(t) + ")");
    }
  }

  private static String signatures(String className, String method) throws Bad {
    Class<?> c = loadClass(className);
    Method[] ms = c.getMethods();
    StringBuilder sb = new StringBuilder();
    int total = 0;
    for (int i = 0; i < ms.length; i++) {
      if (method != null && !ms[i].getName().equals(method)) continue;
      total++;
      if (total > SIG_LIMIT) continue;
      if (sb.length() > 0) sb.append(';');
      sb.append(sig(ms[i]));
    }
    if (total == 0) throw new Bad("no_method", className + (method == null ? "" : "." + method));
    if (total > SIG_LIMIT) sb.append(";... " + (total - SIG_LIMIT) + " more");
    return "ok n=" + total + " " + sb.toString();
  }

  // ---- small helpers ---------------------------------------------------------------------

  private static final class Val {
    char kind;
    String text = "";
    long num;
    double dec;
    boolean flag;
    String forced;
    Object object;
  }

  private static final class Bad extends Exception {
    final String code;
    final String detail;
    Bad(String code, String detail) {
      super(code + ": " + detail);
      this.code = code;
      this.detail = detail == null ? "" : detail;
    }
  }

  private static String sig(Method m) {
    StringBuilder sb = new StringBuilder();
    if (Modifier.isStatic(m.getModifiers())) sb.append('*');
    sb.append(m.getName()).append('(');
    Class<?>[] ps = m.getParameterTypes();
    for (int i = 0; i < ps.length; i++) {
      if (i > 0) sb.append(',');
      sb.append(typeName(ps[i]));
    }
    return sb.append("):").append(typeName(m.getReturnType())).toString();
  }

  private static String ctorSig(Constructor<?> c) {
    StringBuilder sb = new StringBuilder("new(");
    Class<?>[] ps = c.getParameterTypes();
    for (int i = 0; i < ps.length; i++) {
      if (i > 0) sb.append(',');
      sb.append(typeName(ps[i]));
    }
    return sb.append(')').toString();
  }

  private static String typeName(Class<?> c) {
    if (c.isArray()) return typeName(c.getComponentType()) + "[]";
    return c.getName();
  }

  private static String simpleName(Throwable t) {
    String n = t.getClass().getName();
    int dot = n.lastIndexOf('.');
    return dot < 0 ? n : n.substring(dot + 1);
  }

  private static boolean inRange(long v, long lo, long hi) {
    return v >= lo && v <= hi;
  }

  private static Long parseLong(String s) {
    try {
      return Long.valueOf(s);
    } catch (Throwable t) {
      return null;
    }
  }

  private static Integer parseInt(String s) {
    try {
      return Integer.valueOf(s);
    } catch (Throwable t) {
      return null;
    }
  }

  private static Double parseDouble(String s) {
    try {
      return Double.valueOf(s);
    } catch (Throwable t) {
      return null;
    }
  }

  private static String join(List<String> parts, String sep) {
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < parts.size(); i++) {
      if (i > 0) sb.append(sep);
      sb.append(parts.get(i));
    }
    return sb.toString();
  }

  // An error detail is one line: the answer file is read line by line by the app.
  private static String clean(String s) {
    if (s == null) return "";
    StringBuilder sb = new StringBuilder(s.length());
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      sb.append(c == '\n' || c == '\r' ? ' ' : c);
    }
    return sb.toString();
  }

  // Package-visible so a wrapper-side callback class builds its event line with this one escape
  // table rather than a copy of it that could drift.
  static String esc(String s) {
    StringBuilder sb = new StringBuilder(s.length() + 8);
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c == '%') sb.append("%25");
      else if (c == ' ') sb.append("%20");
      else if (c == '\n') sb.append("%0A");
      else if (c == '\r') sb.append("%0D");
      else if (c == '\t') sb.append("%09");
      else sb.append(c);
    }
    return sb.toString();
  }

  // Package-visible so Net.java decodes a request argument with this one table instead of a copy
  // that could drift from the encoder.
  static String unesc(String s) {
    if (s.indexOf('%') < 0) return s;
    StringBuilder sb = new StringBuilder(s.length());
    int i = 0;
    while (i < s.length()) {
      char c = s.charAt(i);
      if (c == '%' && i + 2 < s.length()) {
        int hi = hex(s.charAt(i + 1)), lo = hex(s.charAt(i + 2));
        if (hi >= 0 && lo >= 0) {
          sb.append((char) (hi * 16 + lo));
          i += 3;
          continue;
        }
      }
      sb.append(c);
      i++;
    }
    return sb.toString();
  }

  private static int hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
  }
}
