package dev.ruu.app0;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.PowerManager;
import android.os.Vibrator;
import android.os.BatteryManager;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.provider.MediaStore;
import android.media.MediaRecorder;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.File;
import java.io.FileWriter;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.media.MediaPlayer;
import java.util.HashMap;
import java.util.Map;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.location.Location;
import android.location.LocationManager;

// Ruu generic wrapper activity: touch -> req.txt, permission bridge via
// perm_state.txt poll, Ruu renders to the SurfaceView.
// Platform bridges (same file-poll pattern, all under getFilesDir()):
//   http_req.txt  "<id> <url>"  or  "<id> POST <url> <content-type>\n<body>"
//                 -> http_resp.txt  "<id> <code|error> <proto> <cipher>\n<full body>"
//   The GET form is the original protocol; POST is distinguished by the literal second token.
//   The content type token must not contain spaces ("text/plain;charset=utf-8", not "text/plain; charset=utf-8").
//   snd_req.txt   "<id> <hz> <ms>"  -> snd_resp.txt   "<id> ok|error <detail>"
//   accel.txt     (written by the wrapper) "<count> <x> <y> <z> <sensor name>" (x y z in 1/1000 m/s2) or "unavailable"
//   kbd_req.txt   "<id> show|hide|clear" -> kbd_text.txt "<seq> <done 0|1>\n<text>" (hidden EditText + system IME)
//   chan service "camcap": "capture|<dest path>" -> "ok launched", then the outcome arrives through
//     poll() as "cam <path> <bytes>" | "cam canceled" | "cam failed <reason>". Errors on the call
//     itself: no_camera_app, needs_api29, insert_failed.
//   chan service "save": "image|file|<path>|<name>|<mime>" -> "ok <content uri>"
//     errors: no_file, needs_api29 (the media store path needs API 29+), insert_failed
//   chan service "share_file": "image|file|<path>|<name>|<mime>" -> "ok shared <content uri>"
//   chan service "rec": "start|<path>|<max_ms>" | "stop" -> "ok recording <path>" | "ok stopped <bytes>"
//     errors: perm_denied (RECORD_AUDIO), busy, not_recording
//   chan service "toast": short on-screen message -> "ok shown" | "error empty_text"
//   chan service "battery": -> "ok level=<pct> charging=<0|1> plugged=<ac|usb|wireless|none>"
//   chan service "net": -> "ok connected=<0|1> kind=<wifi|cell|ethernet|none> metered=<0|1>"
//   chan service "open": "url|<https://...>" | "app|<package>" -> "ok opened" | "error no_handler"
//   chan service "fsvc": foreground service, so work keeps running while the user is elsewhere.
//     start|<title>|<body> | stop | state -> "ok started" | "ok stopped" | "ok running|stopped"
//   chan service "wake": partial wake lock, so the CPU keeps running with the screen off.
//     acquire <timeout_ms> | release | state -> "ok held <ms>" | "ok released" | "ok held|free"
//   chan service "vibrate": "<ms>" or "100,200,100", leading "!" to repeat -> "ok vibrated <ms>"
//   chan services "alarm" | "alarm_cancel" | "alarm_list": scheduled alarms through AlarmManager.
//     alarm        "<id>|<at_ms>|<title>|<body>" -> "ok <exact|inexact> <at_ms>"
//     alarm_cancel "<id>"                        -> "ok canceled|none"
//     alarm_list   ""                            -> "ok n=<n> <id>,<at_ms>,<future|past>;..."
//     alarm_selftest <normal|denied|deaf>        -> "ok <mode> posted=0|1 fullscreen=0|1 started=0|1 sound=0|1"
//       runs the fire path with paths switched off, so the fallbacks are tested, not assumed.
//     The alarm is written to files/alarms.txt before it is armed, so AlarmReceiver can ring it and
//     BootReceiver can re-arm it after a restart; AlarmStore, Alarms and Notifier own that work.
//   chan service "sfx": sound-file playback via MediaPlayer. "<id> sfx <cmd> ..." with
//     load <path> -> "ok h=<n> dur=<ms>";  once <vol_milli> <path> -> "ok dur=<ms>" (transient, released on completion);
//     play|pause|stop|free|state|pos <h>;  seek <h> <ms>;  vol <h> <milli>;  loop <h> <0|1>
//     errors: "error no_file|decode|bad_handle <detail>". stop = pause + rewind to 0.
//   chan service "reflect": the dynamic bridge, in Bridge.java. A Ruu program names a class and a
//     method or field at run time and reflection performs the call, so an app can reach a public
//     Android API that has no typed service here. Public members only, never setAccessible: the
//     Android 9+ non-SDK blocklist turns into a plain no_method rather than a crash. A request that
//     holds more than one line is a batch and is answered with one line per op, in order, so N
//     calls cost one round trip. No callbacks. Bridge.java owns the protocol and the value model.
//   chan service "call": call state and the calling number. "watch <event id>" -> "ok watching
//     <state> numbers=<0|1>" | "error perm_denied|no_telephony_service|bad_payload";  "read" ->
//     "ok <state> <number|-> <seq> <age_ms>" | "error no_call";  "stop" -> "ok stopped <n>".
//     This one callback's type is a class (PhoneStateListener), so no proxy can stand in for it:
//     CallStateWatch subclasses it and posts into the same event buffer the reflect service drains.
public class MainActivity extends Activity implements SurfaceHolder.Callback {
  // One program per process, so this is static: a recreated Activity is a new instance whose
  // instance field was null, which is how run 48456575956 ended up with threads 2300 and 2336 both
  // running the program, the first still swapping after its window was destroyed and the fault
  // landing inside eglSwapBuffers. renderLock makes the start decision atomic against a second
  // surfaceCreated arriving while the first is still starting the thread.
  private static Thread renderThread;
  private static final Object renderLock = new Object();
  private static boolean programStarted;
  // Crash reporting. The render thread and the JNI surface call can fail before
  // anything is drawn, and a phone cannot read the app's private files, so the
  // status also goes on screen and the next launch shows what the last one saw.
  private TextView statusView;
  private TextView traceView;
  private String libLoadError;
  private String libLoadedFrom;
  // Every log line carries the package name, so a screenshot of one app can never be mistaken
  // for another. The stage and the heartbeat exist because a launch can die with no crash log
  // at all (a native fault or the system killing the process): the last beat says how far it got.
  private String pkgName = "?";
  private volatile String stage = "start";
  private volatile boolean beatStop = false;
  private Thread beatThread;
  private long launchAt = 0;
  // The three stamps that split the app's pre-main block: when the library load started, when it
  // returned, and when the program was entered. Written to launch_split.txt beside launch_at.txt, so
  // the app can put a number on the time between the activity starting and its own first statement -
  // which on this rig is the largest single block of the first frame and was, until now, one figure
  // with no split inside it.
  private long libStartAt = 0;
  private long libEndAt = 0;
  private long runStartAt = 0;
  private long installedAt = 0;
  private long firstInstall = 0;
  private String markDropped = "";
  private String prevSteps = "";
  private String prevLog = "";
  private String prevBeat = "";
  private String prevCrash = "";
  private FrameLayout root;
  private SurfaceView sv;
  // The launch colour the theme paints the window with, and the view that holds it over the surface
  // until the program draws. The window is this colour from the first frame it draws, so the system
  // splash fades into the same colour instead of into black; the cover is what keeps the launch
  // colour on screen where the SurfaceView punches through the window.
  //
  // The cover is a view, not a paint on the surface, and that is the whole point. Painting the
  // surface meant SurfaceHolder.lockCanvas, which connects that Surface's buffer queue to the CPU
  // API (Surface::lock calls connect(NATIVE_WINDOW_API_CPU) and nothing disconnects it afterwards),
  // and eglCreateWindowSurface then refuses the same queue: native_window_api_connect returns
  // BAD_VALUE, "already connected to another API?", and EGL reports EGL_BAD_ALLOC. Every poll after
  // that failed the same way, so the renderer never came up at all. A view over the surface keeps
  // the launch colour without ever touching the buffer queue.
  private int splashColor;
  private View splashCover;
  // The beat, on the screen while no frame has been presented. See beatWrite().
  private TextView beatView;
  private volatile boolean beatShowing;
  // The beat's current intent, read by the posted runnable itself rather than captured in it. A
  // VISIBLE posted just before a hide could land after the GONE and leave the beat on screen for
  // the life of the process, which is what run 48462188829 shows: the frame arrived, the cover was
  // released, and "no frame yet / 12 s" stayed in the corner afterwards.
  private volatile boolean beatWant;
  private volatile long beatPostedAt;
  private boolean started = false;
  private boolean reportBad = false;
  private boolean forceStrip = false;
  private boolean surfaceOnly = false;
  private int versionCode = 0;
  private String versionName = "?";
  private String prevMark = "";
  // The running marker. RunMarker owns the rule (identity, never the clock) and the ordering
  // (a clean stop wins over every later write); this class only writes it at start and clears
  // it on the stop path.
  private RunMarker mark;
  // The status strip is a diagnostic. Normal runs show nothing; set DEBUG_STRIP to true to
  // see every stage again.
  private static final boolean DEBUG_STRIP = false;
  private float lastX, lastY, accX, accY;
  private boolean moved;
  private int taps = 0, drags = 0;
  private VelocityTracker vt = null;
  private long longAt = 0;
  private boolean longFired = false;
  private final Runnable longCheck = () -> {
    if (!longFired && !moved && vt != null && lastEventTime() - longAt >= 500) {
      longFired = true;
      evt("touch", "long " + (int) lastX + " " + (int) lastY);
    }
  };
  private File dir;
  private final Handler handler = new Handler();
  private String lastHttpReq = "", lastSndReq = "", lastKbdReq = "", lastChanReq = "";
  private long evtSeq = 0;
  private EditText kb;
  private int kbSeq = 0;
  private SensorManager sm;
  // The wake lock the channel's "wake" service holds. One lock per activity, not a pool: the app
  // asks to stay awake and later asks to stop, and a second acquire only extends the timeout.
  private PowerManager.WakeLock wakeLock;
  // The recorder the channel's "rec" service is running, or null. One at a time: a second start
  // while one is recording answers error busy instead of silently replacing the file.
  private MediaRecorder recorder;
  private String recPath = "";
  // A photo the camera app is writing for us: the media store uri it writes into, and where the
  // copy lands in the app's own directory.
  private Uri captureUri;
  private String capturePath = "";
  // The app-side file a pending ACTION_CREATE_DOCUMENT is copying from, and whether the all-files
  // Settings screen is open so the answer can be reported when the user comes back.
  private String docPath = "";
  // What the phone can do about biometrics, without prompting. "succeeded" here means a prompt can
  // be shown at all; anything else is why it cannot.
  private String biometricStateWord() {
    try {
      if (android.os.Build.VERSION.SDK_INT >= 29) {
        android.hardware.biometrics.BiometricManager bm =
            (android.hardware.biometrics.BiometricManager) getSystemService(BIOMETRIC_SERVICE);
        if (bm == null) return Biometrics.UNAVAILABLE;
        return Biometrics.fromCanAuthenticate(
            bm.canAuthenticate(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK));
      }
      // API 28 has the prompt but not BiometricManager: the keyguard's own answer is the closest
      // thing to "a biometric could be used here".
      android.app.KeyguardManager km = (android.app.KeyguardManager) getSystemService(KEYGUARD_SERVICE);
      return (km != null && km.isDeviceSecure()) ? Biometrics.SUCCEEDED : Biometrics.UNAVAILABLE;
    } catch (Throwable t) { return Biometrics.UNAVAILABLE; }
  }

  private volatile boolean torchOn = false;
  private volatile boolean immersiveOn = false;
  private boolean pendingFilesPerm = false;
  private boolean pendingAlarmPerm = false;
  // A permission request whose dialog is up: the channel id to answer and the name to answer about.
  // One at a time, because Android shows one dialog at a time and a second request would overwrite
  // the first one's id and leave that program waiting for an answer that was already given.
  private String pendingPermId = null;
  private String pendingPermName = null;
  // How many back presses the program has taken, and which deep link this is: both are files, not
  // events, because chan_evt.txt has one cursor and two readers would eat each other's lines.
  private int backCount = 0;
  private int linkSeq = 0;
  private Sensor accel;
  private long accelCount = 0, accelLastWrite = 0;
  private final SensorEventListener accelListener = new SensorEventListener() {
    @Override public void onSensorChanged(SensorEvent e) {
      accelCount++;
      long now = System.currentTimeMillis();
      if (now - accelLastWrite < 100) return;
      accelLastWrite = now;
      atomicWrite("accel.txt", accelCount + " " + (int) (e.values[0] * 1000) + " " + (int) (e.values[1] * 1000) + " " + (int) (e.values[2] * 1000) + " " + (accel != null ? accel.getName().replace(' ', '_') : ""));
    }
    @Override public void onAccuracyChanged(Sensor s, int a) { }
  };

  private void atomicWrite(String name, String s) {
    // new File(null, name) is a path relative to the process's working directory, which on Android is
    // "/" and not writable, so a write before the files directory exists fails. Swallowing that cost
    // a night: a cold-start link never reached the program and back.txt never appeared at launch,
    // and both looked like the program not running. A helper that quietly does nothing when misused
    // hides every later bug of this shape, so this one says so.
    if (dir == null) {
      // A dropped write is how the event log failed to start empty on every launch for weeks: this
      // returned, the caller carried on, and the only trace was a line in a log nobody reads. There is no
      // case where a write can be skipped and the program still be right, so it fails here instead.
      throw new IllegalStateException("atomicWrite " + name + ": no files directory yet (dir is null)");
    }
    try {
      File tmp = new File(dir, name + ".tmp");
      FileWriter w = new FileWriter(tmp);
      w.write(s);
      w.close();
      if (!tmp.renameTo(new File(dir, name))) appendLog("atomicWrite " + name + ": rename failed");
    } catch (Throwable t) {
      appendLog("atomicWrite " + name + ": " + t.getClass().getSimpleName() + ": " + t.getMessage());
    }
  }

  private void handleHttp() {
    String req = readFile("http_req.txt");
    if (req.endsWith("\n")) req = req.substring(0, req.length() - 1);
    if (req.length() == 0 || req.equals(lastHttpReq)) return;
    lastHttpReq = req;
    final int nl = req.indexOf('\n');
    final String line1 = nl < 0 ? req : req.substring(0, nl);
    final String body = nl < 0 ? "" : req.substring(nl + 1);
    final int sp = line1.indexOf(' ');
    if (sp < 0) return;
    final String id = line1.substring(0, sp);
    final String rest = line1.substring(sp + 1);
    final boolean post = rest.startsWith("POST ");
    final String url;
    final String ctype;
    if (post) {
      final String[] p = rest.split(" ");
      if (p.length < 2) return;
      url = p[1];
      ctype = p.length > 2 ? p[2] : "application/octet-stream";
    } else {
      url = rest;
      ctype = "";
    }
    new Thread(() -> {
      String out;
      try {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(15000);
        c.setRequestProperty("User-Agent", "ruu");
        if (post) {
          c.setRequestMethod("POST");
          c.setDoOutput(true);
          c.setRequestProperty("Content-Type", ctype);
          byte[] bb = body.getBytes("UTF-8");
          c.setFixedLengthStreamingMode(bb.length);
          OutputStream os = c.getOutputStream();
          os.write(bb);
          os.close();
        }
        int code = c.getResponseCode();
        String proto = url.startsWith("https") ? "https" : "http";
        String cipher = "-";
        if (c instanceof javax.net.ssl.HttpsURLConnection) cipher = ((javax.net.ssl.HttpsURLConnection) c).getCipherSuite();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream acc = new ByteArrayOutputStream();
        if (in != null) {
          byte[] buf = new byte[16384];
          int n;
          while ((n = in.read(buf)) > 0) acc.write(buf, 0, n);
          in.close();
        }
        out = id + " " + code + " " + proto + " " + cipher + "\n" + new String(acc.toByteArray(), "UTF-8");
      } catch (Throwable t) {
        out = id + " error - -\n" + t.getClass().getName() + ": " + t.getMessage();
      }
      atomicWrite("http_resp.txt", out);
    }, "ruu-http").start();
  }

  private void kbWrite(String text, boolean done) {
    atomicWrite("kbd_text.txt", (++kbSeq) + " " + (done ? 1 : 0) + "\n" + text);
  }

  // ---- sfx: sound-file playback. One MediaPlayer per handle; every call runs on its own
  // thread so a synchronous prepare() (decode) never stalls the 150 ms poll loop.
  private final Map<Integer, MediaPlayer> sfxPlayers = new HashMap<>();
  private int sfxNext = 1;
  // Handles that were playing when the app lost the foreground, so onResume restarts exactly those
  // and never a sound the program had paused itself. One-shot effects ("once") are not in that set:
  // they are dropped instead, because an effect that resumes minutes later is a bug you can hear.
  private final java.util.Set<Integer> sfxPausedByLifecycle = new java.util.HashSet<>();
  private final java.util.List<MediaPlayer> sfxOnce = new java.util.ArrayList<>();

  private void handleSfx(final String id, final String rest) {
    new Thread(() -> {
      String out;
      try { out = sfxRun(id, rest); }
      catch (Throwable t) { out = id + " error sfx " + t.getClass().getSimpleName() + " " + String.valueOf(t.getMessage()).replace('\n', ' '); }
      atomicWrite("chan_resp.txt", out);
    }, "ruu-sfx").start();
  }

  private String sfxRun(String id, String rest) throws Exception {
    String[] p = rest.split(" ", 2);
    String cmd = p[0];
    String args = p.length > 1 ? p[1] : "";
    if (cmd.equals("load")) {
      File f = new File(args);
      if (!f.isFile()) return id + " error no_file " + args;
      MediaPlayer mp = new MediaPlayer();
      try {
        mp.setDataSource(f.getAbsolutePath());
        mp.prepare();
      } catch (Throwable t) {
        try { mp.release(); } catch (Throwable ignored) { }
        return id + " error decode " + t.getClass().getSimpleName();
      }
      int h;
      synchronized (sfxPlayers) { h = sfxNext++; sfxPlayers.put(h, mp); }
      return id + " ok h=" + h + " dur=" + mp.getDuration();
    }
    if (cmd.equals("once")) {
      String[] q = args.split(" ", 2);
      if (q.length < 2) return id + " error bad_arg once needs <vol_milli> <path>";
      final float vol = Integer.parseInt(q[0]) / 1000.0f;
      File f = new File(q[1]);
      if (!f.isFile()) return id + " error no_file " + q[1];
      final MediaPlayer mp = new MediaPlayer();
      try {
        mp.setDataSource(f.getAbsolutePath());
        mp.prepare();
      } catch (Throwable t) {
        try { mp.release(); } catch (Throwable ignored) { }
        return id + " error decode " + t.getClass().getSimpleName();
      }
      int dur = mp.getDuration();
      mp.setVolume(vol, vol);
      synchronized (sfxOnce) { sfxOnce.add(mp); }
      mp.setOnCompletionListener((m) -> {
        synchronized (sfxOnce) { sfxOnce.remove(m); }
        try { m.release(); } catch (Throwable ignored) { }
      });
      mp.start();
      return id + " ok dur=" + dur;
    }
    String[] q = args.split(" ", 2);
    if (q.length < 1 || q[0].length() == 0) return id + " error bad_arg missing handle";
    int h = Integer.parseInt(q[0]);
    String a = q.length > 1 ? q[1] : "";
    MediaPlayer mp;
    synchronized (sfxPlayers) { mp = sfxPlayers.get(h); }
    if (mp == null) return id + " error bad_handle " + h;
    if (cmd.equals("play")) { if (!mp.isPlaying()) mp.start(); return id + " ok done"; }
    if (cmd.equals("retrigger")) {
      // Restart from the top in ONE call. "stop" then "play" is two wrapper round-trips, and each
      // one waits for the 150 ms poll loop, so a rapid-fire effect hears the gap as a stutter; the
      // player is already decoded here, so a seek plus a start is the whole job.
      mp.seekTo(0);
      mp.start();
      return id + " ok done";
    }
    if (cmd.equals("pause")) { if (mp.isPlaying()) mp.pause(); return id + " ok done"; }
    if (cmd.equals("stop")) { if (mp.isPlaying()) mp.pause(); mp.seekTo(0); return id + " ok done"; }
    if (cmd.equals("seek")) { mp.seekTo(Integer.parseInt(a)); return id + " ok done"; }
    if (cmd.equals("vol")) { float v = Integer.parseInt(a) / 1000.0f; mp.setVolume(v, v); return id + " ok done"; }
    if (cmd.equals("loop")) { mp.setLooping(a.equals("1")); return id + " ok done"; }
    if (cmd.equals("pos")) { return id + " ok " + mp.getCurrentPosition(); }
    if (cmd.equals("dur")) { return id + " ok " + mp.getDuration(); }
    if (cmd.equals("state")) { return id + " ok " + (mp.isPlaying() ? "playing" : "paused"); }
    if (cmd.equals("free")) {
      try { mp.stop(); } catch (Throwable ignored) { }
      try { mp.release(); } catch (Throwable ignored) { }
      synchronized (sfxPlayers) { sfxPlayers.remove(h); }
      return id + " ok done";
    }
    return id + " error bad_arg unknown sfx command " + cmd;
  }

  private void handleKbd() {
    String req = readFile("kbd_req.txt").trim();
    if (req.length() == 0 || req.equals(lastKbdReq) || kb == null) return;
    lastKbdReq = req;
    final String[] p = req.split(" ");
    if (p.length < 2) return;
    runOnUiThread(() -> {
      try {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (p[1].equals("show")) { kb.requestFocus(); imm.showSoftInput(kb, InputMethodManager.SHOW_FORCED); }
        else if (p[1].equals("hide")) imm.hideSoftInputFromWindow(kb.getWindowToken(), 0);
        else if (p[1].equals("clear")) { kb.setText(""); kbWrite("", false); }
      } catch (Throwable ignored) { }
    });
  }

  private void handleSnd() {
    String req = readFile("snd_req.txt").trim();
    if (req.length() == 0 || req.equals(lastSndReq)) return;
    lastSndReq = req;
    final String[] p = req.split(" ");
    if (p.length < 3) return;
    new Thread(() -> {
      String out;
      AudioTrack t = null;
      try {
        int hz = Integer.parseInt(p[1]);
        int ms = Math.min(3000, Integer.parseInt(p[2]));
        int sr = 22050;
        int n = sr * ms / 1000;
        short[] buf = new short[n];
        for (int i = 0; i < n; i++) {
          double env = Math.min(1.0, Math.min(i, n - i) / 441.0);
          buf[i] = (short) (Math.sin(2 * Math.PI * hz * i / sr) * 12000 * env);
        }
        t = new AudioTrack.Builder()
          .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
          .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(sr).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
          .setBufferSizeInBytes(n * 2).setTransferMode(AudioTrack.MODE_STATIC).build();
        int w = t.write(buf, 0, n);
        t.play();
        Thread.sleep(ms + 150);
        int head = t.getPlaybackHeadPosition();
        int state = t.getPlayState();
        out = p[0] + " " + (head >= n * 9 / 10 ? "ok" : "error") + " wrote=" + w + " head=" + head + "/" + n + " playstate=" + state;
      } catch (Throwable e) {
        out = p[0] + " error " + e.getClass().getName() + ": " + e.getMessage();
      }
      try { if (t != null) t.release(); } catch (Throwable ignored) { }
      atomicWrite("snd_resp.txt", out);
    }, "ruu-snd").start();
  }

  // ---- the sfx trigger queue ----
  //
  // A call() goes through chan_req.txt, which holds ONE request at a time and is looked at once per
  // poll tick: two triggers inside a tick would collapse into one, and every trigger would wait up
  // to a tick to be seen. A game firing ten shots a second needs neither. So a trigger writes its
  // own file, sfx_q_<seq>.txt, and this thread drains them every few milliseconds. Files are run in
  // name order and deleted after they run; nothing is ever truncated while the app writes it, which
  // is why it is one file per trigger instead of one file with lines in it.
  //
  // Only commands on voices that are already loaded go through here (retrigger, play, pause, stop,
  // volume, looping): a decode on this thread would hold up every trigger behind it.
  private void startSfxQueue() {
    new Thread(() -> {
      for (;;) {
        try { drainSfxQueue(); } catch (Throwable ignored) { }
        try { Thread.sleep(4); } catch (Throwable ignored) { }
      }
    }, "ruu-sfxq").start();
  }

  // Allocation sampler, off unless files/alloc-sample.txt exists.
  //
  // WHY A COUNTER AND NOT A PROFILER. A heap SIZE cannot answer "what allocates": at 137 ms a frame a
  // 600-frame window is 85 seconds, ART collects inside it, and the collection removes more than the
  // growth adds - three comparisons of heap sizes refused for that reason. A heap profiler would count
  // allocations instead, but heapprofd cannot attach to this app: a release APK is deliberately not
  // debuggable and carries no <profileable>. Debug.getGlobalAllocSize() is the total bytes the Java
  // heap has allocated since process start, so it only ever rises and no collection can hide anything.
  //
  // WHAT TWO RUNS OF IT SETTLE. The same loop at two frame periods: bytes a SECOND flat across them is
  // a Java timer on a wall-clock cadence, bytes a FRAME flat is the frame's own path. Both outcomes are
  // answers, and the first one means the "kB a frame" this probe has read all day is a rate divided by
  // a frame count rather than a frame cost.
  //
  // IT MEASURES ITSELF TOO. Every sample builds a string, and that allocation lands in the same
  // counter. Each line carries the bytes and objects its own message cost, read before the log call,
  // so the sampler's share can be subtracted instead of assumed small. Log.i itself writes to a native
  // ring buffer and is not in that figure. Both clocks are printed so a sample can be placed against
  // the probe's own bt stamps: t is elapsedRealtime, the clock the probes print.
  // It is on for the two rate probe packages (com.moashraf.masrofy.ratefast and .rateslow, the no-paint
  // loop at two frame periods) and for any build that carries files/alloc-sample.txt, and for nothing
  // else: the shipped package name ends in neither suffix, so a delivered APK never starts this thread
  // and never pays for it. The package name is the reliable of the two - a file written into another
  // uid's directory as root may not be visible to the app under SELinux.
  private void startAllocSampler() {
    String pn = getPackageName();
    boolean byName = pn != null && (pn.endsWith(".ratefast") || pn.endsWith(".rateslow"));
    // The flag file is looked for defensively: a probe that crashed here because the files directory
    // was not there yet would be a probe that changed what it measures.
    boolean byFile = false;
    try { byFile = new File(getFilesDir(), "alloc-sample.txt").exists(); } catch (Throwable ignored) { }
    if (!byName && !byFile) return;
    Thread t = new Thread(() -> {
      for (;;) {
        long el = android.os.SystemClock.elapsedRealtime();
        long up = android.os.SystemClock.uptimeMillis();
        long a0 = android.os.Debug.getGlobalAllocSize();
        long c0 = android.os.Debug.getGlobalAllocCount();
        // TWO COUNTERS, because the first one is empty unless allocation counting has been switched on
        // and switching it on puts a counter on every allocation in the app. ART's own GC statistics are
        // always kept: art.gc.bytes-allocated and art.gc.objects-allocated rise for the life of the
        // process and a collection cannot take them back. Both are printed, the reader is told which one
        // the figure came from, and a run where neither moves is refused rather than read as no growth.
        String gb = "";
        String go = "";
        try { gb = android.os.Debug.getRuntimeStat("art.gc.bytes-allocated"); } catch (Throwable ignored) { }
        try { go = android.os.Debug.getRuntimeStat("art.gc.objects-allocated"); } catch (Throwable ignored) { }
        if (gb == null) gb = "";
        if (go == null) go = "";
        String s = "alloc t " + el + " up " + up + " bytes " + a0 + " count " + c0
            + " gcbytes " + gb + " gcobjs " + go;
        long a1 = android.os.Debug.getGlobalAllocSize();
        long c1 = android.os.Debug.getGlobalAllocCount();
        android.util.Log.i("ruu", s + " self " + (a1 - a0) + " selfc " + (c1 - c0));
        try { Thread.sleep(100); } catch (Throwable ignored) { return; }
      }
    }, "ruu-alloc");
    t.setDaemon(true);
    t.start();
  }

  // ---- the collection cadence, for the floor probe ----
  //
  // The retained-floor measurement needs a collection it can count on. It could not get one: run
  // 48941481988 sent MODERATE and then COMPLETE at both floor points and the app logged no collection at
  // either, so the "early floor" was read mid-cycle at 20,712 kB and the "late floor" after a natural
  // collection at 1,160 kB, and the 4 KB a frame leak read the same as the clean tree. A heap size read at
  // a moment the collector chooses measures the collector, which this file already says two screens down
  // about heap sizes.
  //
  // So for the two floor probe packages only, this thread collects on a declared cadence and says when it
  // finished. The harness samples right after a "gc done" line, so both floor readings are post-collection
  // by construction rather than by luck. Gated by package name exactly like the allocation sampler above:
  // the shipped package ends in neither suffix, so a delivered APK never starts this thread.
  private void startGcPulse() {
    String pn = getPackageName();
    boolean byName = pn != null && (pn.endsWith(".floor") || pn.endsWith(".floorleak"));
    if (!byName) return;
    Thread t = new Thread(() -> {
      for (;;) {
        long t0 = android.os.SystemClock.elapsedRealtime();
        System.gc();
        long t1 = android.os.SystemClock.elapsedRealtime();
        android.util.Log.i("ruu", "gc t " + t0 + " done " + t1 + " took " + (t1 - t0));
        try { Thread.sleep(1500); } catch (Throwable ignored) { return; }
      }
    }, "ruu-gcpulse");
    t.setDaemon(true);
    t.start();
  }

  private void drainSfxQueue() {
    java.io.File dir = getFilesDir();
    java.io.File[] fs = dir.listFiles((d, n) -> n.startsWith("sfx_q_") && n.endsWith(".txt"));
    if (fs == null || fs.length == 0) return;
    java.util.Arrays.sort(fs, (a, b) -> a.getName().compareTo(b.getName()));
    for (java.io.File f : fs) {
      String line = readFile(f.getName()).trim();
      // Delete first: a file that fails to run must not be retried forever.
      //noinspection ResultOfMethodCallIgnored
      f.delete();
      if (line.length() == 0) continue;
      try { sfxRun("q", line); } catch (Throwable ignored) { }
    }
  }

  private long lastEventTime() { return android.os.SystemClock.uptimeMillis(); }
  // The program reads this log from a byte offset, so the file must only ever grow inside one
  // session: a file that shrinks or is rewritten under a running program invalidates the offset it
  // holds. It is therefore emptied at activity start and never trimmed while the activity lives.
  // Trimming is not needed for speed any more either: a poll reads only the bytes that arrived, so
  // a long log costs nothing per poll.
  private void evt(String svc, String payload) {
    try {
      String old = readFile("chan_evt.txt");
      evtSeq++;
      atomicWrite("chan_evt.txt", old + evtSeq + " " + svc + " " + payload + "\n");
    } catch (Throwable ignored) { }
  }

  // Every service name handleChan answers. The version reply carries this list: a run that expects
  // work_list and does not find it here is talking to a build that predates it.
  static final String SERVICES =
      "version ping gps notify share share_file pick clipget clipset permcheck permstate permreq save save_document "
    + "back_take finish ptouch alarm alarm_cancel alarm_list alarm_selftest wake vibrate sfx fsvc "
    + "toast battery net open camcap camera sensor_watch sensor sensor_stop screen_keep_on rec "
    + "torch immersive media jobsvc biometric call_screen "
    + "work_enqueue work_periodic work_cancel work_list reflect "
    + "camera_open camera_seq camera_grab camera_still camera_close "
    + "loc video tts contacts sms biokey shortcut widget app_icon app_icon_rgba apps_list app_apk call";

  // The sha256 of the APK this process is running from, computed once from the installed file. It is
  // the one identity a device run cannot get wrong: the script reads the same number off the
  // installed base.apk, so "which bytes were tested" is answered in the artifact instead of being
  // reconstructed afterwards from a commit id and a log line.
  private static volatile String apkSha;
  private String apkSha256() {
    String s = apkSha;
    if (s != null) return s;
    try {
      String path = getApplicationInfo().sourceDir;
      java.io.FileInputStream in = new java.io.FileInputStream(path);
      java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
      byte[] buf = new byte[8192];
      int n;
      try {
        while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
      } finally { in.close(); }
      byte[] d = md.digest();
      StringBuilder sb = new StringBuilder(64);
      for (int i = 0; i < d.length; i++) {
        int v = d[i] & 0xff;
        if (v < 16) sb.append('0');
        sb.append(Integer.toHexString(v));
      }
      s = sb.toString();
      apkSha = s;
      return s;
    } catch (Throwable t) { return "unknown"; }
  }

  // A handler threw. Say which one and why, and answer the request that was in flight so a program
  // waiting on it gets an error instead of a timeout with no reason.
  private void handlerCrash(String what, Throwable t) {
    try { appendLog("handler " + what + " crashed: " + reason(t)); } catch (Throwable ignored) { }
    try {
      String req = readFile("chan_req.txt").trim();
      String[] p = req.split(" ", 3);
      if (p.length >= 1 && p[0].length() > 0) {
        atomicWrite("chan_resp.txt", p[0] + " error handler_crash " + what + " " + reason(t));
      }
    } catch (Throwable ignored) { }
  }

  // ---- the platform capabilities added on 6 December: an inbound share, continuous location,
  // video playback, text to speech, contacts, SMS, biometric-gated keys and dynamic app shortcuts.
  // Each one is a service here, a typed function in compiler/stdruu/channel.ruu, and an entry in
  // compiler/backend/apk/build_android.js CHANNEL_NEEDS wherever it needs a permission, a component
  // or a query. Push notifications (FCM) and home-screen widgets are absent on purpose:
  // docs/ANDROID_PLATFORM.md names the reason and the evidence for each.

  // 1. An inbound share or PROCESS_TEXT selection. The intent is written to files/share_in.txt
  // before the program's first frame and again on every onNewIntent, so the program reads a file
  // and never has to know which of the two delivery paths it got.
  private int shareSeq = 0;

  private void takeInbound(Intent it) {
    if (it == null) return;
    final String act = it.getAction();
    if (!Inbound.isInbound(act)) return;
    try {
      String mime = it.getType();
      String uri = null;
      Uri d = it.getData();
      if (d != null) uri = d.toString();
      else if (it.getClipData() != null && it.getClipData().getItemCount() > 0) {
        Uri u = it.getClipData().getItemAt(0).getUri();
        if (u != null) uri = u.toString();
      }
      CharSequence subj = it.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
      CharSequence text = it.getCharSequenceExtra(Intent.EXTRA_TEXT);
      String body = text == null ? "" : text.toString();
      if (body.length() == 0 && it.getClipData() != null && it.getClipData().getItemCount() > 0) {
        CharSequence t2 = it.getClipData().getItemAt(0).getText();
        if (t2 != null) body = t2.toString();
      }
      shareSeq += 1;
      atomicWrite("share_in.txt", Inbound.file(shareSeq, act, mime, uri, subj == null ? "" : subj.toString(), body));
      evt("share_in", "" + shareSeq);
      step("inbound " + act + " seq=" + shareSeq + " chars=" + body.length());
    } catch (Throwable t) { appendLog("inbound: " + describe(t)); }
  }

  // 2. Continuous location. A watch registers the platform's own listeners and rewrites
  // files/loc.txt on every delivered fix; nothing polls the platform in a loop.
  private android.location.LocationListener locListener;
  private long locCount = 0;

  private void locWrite(android.location.Location loc) {
    if (loc == null) return;
    locCount += 1;
    atomicWrite("loc.txt", LocFix.line(locCount, loc.getLatitude(), loc.getLongitude(), loc.getAccuracy(),
        System.currentTimeMillis() - loc.getTime(), loc.getProvider()));
  }

  private void locStopUpdates() {
    if (locListener == null) return;
    try {
      android.location.LocationManager lm = (android.location.LocationManager) getSystemService(LOCATION_SERVICE);
      if (lm != null) lm.removeUpdates(locListener);
    } catch (Throwable ignored) { }
  }

  private void svcLoc(final String id, String rest) {
    String cmd = rest.trim();
    if (cmd.startsWith("watch")) {
      String[] f = cmd.split(" ");
      long minMs = 1000L, minDist = 0L;
      if (f.length > 1) { try { minMs = Long.parseLong(f[1].trim()); } catch (Throwable t) { minMs = -1L; } }
      if (f.length > 2) { try { minDist = Long.parseLong(f[2].trim()); } catch (Throwable t) { minDist = -1L; } }
      // A negative number is a typo, not a request. 0 would ask the platform for every fix it has,
      // which drains a battery in minutes; the floor is one second.
      if (minMs < 0 || minDist < 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      if (minMs < 1000L) minMs = 1000L;
      final long mms = minMs, mdist = minDist;
      runOnUiThread(() -> {
        try {
          boolean fine = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
          boolean coarse = checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
          if (!fine && !coarse) { atomicWrite("chan_resp.txt", id + " error perm_denied"); return; }
          android.location.LocationManager lm = (android.location.LocationManager) getSystemService(LOCATION_SERVICE);
          if (lm == null) { atomicWrite("chan_resp.txt", id + " error no_location_service"); return; }
          if (locListener == null) {
            locListener = new android.location.LocationListener() {
              @Override public void onLocationChanged(android.location.Location loc) { locWrite(loc); }
              @Override public void onStatusChanged(String p, int st, Bundle ex) { }
              @Override public void onProviderEnabled(String p) { }
              @Override public void onProviderDisabled(String p) { }
            };
          }
          String got = "";
          try { lm.requestLocationUpdates(android.location.LocationManager.GPS_PROVIDER, mms, (float) mdist, locListener); got = "gps"; } catch (Throwable t) { }
          try {
            lm.requestLocationUpdates(android.location.LocationManager.NETWORK_PROVIDER, mms, (float) mdist, locListener);
            got = got.length() == 0 ? "network" : got + ",network";
          } catch (Throwable t) { }
          if (got.length() == 0) { atomicWrite("chan_resp.txt", id + " error no_provider"); return; }
          atomicWrite("chan_resp.txt", id + " ok watching " + got);
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (cmd.equals("stop")) {
      locStopUpdates();
      atomicWrite("chan_resp.txt", id + " ok stopped " + locCount);
      return;
    }
    if (cmd.equals("read")) {
      String t = readFile("loc.txt");
      if (!LocFix.isFix(t)) { atomicWrite("chan_resp.txt", id + " error no_fix"); return; }
      atomicWrite("chan_resp.txt", id + " ok " + t.trim());
      return;
    }
    atomicWrite("chan_resp.txt", id + " error bad_payload");
  }

  // 3. Video playback. A VideoView is added above the Ruu surface and removed when it stops: the
  // surface belongs to the program's own renderer, so a video cannot borrow it without stopping the
  // app's drawing. While a video plays, it covers the program's canvas - that is the price of a
  // separate player, and docs/ANDROID_PLATFORM.md says so.
  private android.widget.VideoView videoView;

  private void removeVideo() {
    final android.widget.VideoView v = videoView;
    videoView = null;
    if (v == null) return;
    try { v.stopPlayback(); } catch (Throwable ignored) { }
    try { if (root != null) root.removeView(v); } catch (Throwable ignored) { }
  }

  // A path a program wrote: "files/x" is the app's own directory, an absolute path is used as
  // given, and anything else is relative to the app's files directory.
  private File appFile(String raw) {
    String n = raw == null ? "" : raw.trim();
    if (n.startsWith("files/")) n = n.substring(6);
    if (n.length() == 0) return new File(dir, "");
    if (n.startsWith("/")) return new File(n);
    return new File(dir, n);
  }

  private void svcVideo(final String id, String rest) {
    final String[] f = rest.split("\\|", 3);
    final String op = f[0].trim();
    if (op.equals("play")) {
      final String src = f.length > 1 ? f[1] : "";
      final String why = VideoSource.problem(src);
      final boolean loop = f.length > 2 && "1".equals(f[2].trim());
      if (why != null) { atomicWrite("chan_resp.txt", id + " error " + why); return; }
      runOnUiThread(() -> {
        try {
          removeVideo();
          final android.widget.VideoView v = new android.widget.VideoView(MainActivity.this);
          v.setLayoutParams(new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
          v.setBackgroundColor(Color.BLACK);
          final boolean[] answered = new boolean[] { false };
          v.setOnPreparedListener(mp -> {
            try {
              mp.setLooping(loop);
              if (!answered[0]) {
                answered[0] = true;
                atomicWrite("chan_resp.txt", id + " ok playing " + mp.getVideoWidth() + " " + mp.getVideoHeight());
              }
              v.start();
            } catch (Throwable t) {
              if (!answered[0]) { answered[0] = true; atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
            }
          });
          v.setOnErrorListener((mp, what, extra) -> {
            if (!answered[0]) {
              answered[0] = true;
              atomicWrite("chan_resp.txt", id + " error decode " + what + " " + extra);
              removeVideo();
            }
            evt("video", "failed " + what + " " + extra);
            return true;
          });
          v.setOnCompletionListener(mp -> evt("video", "ended"));
          if (root == null) throw new IllegalStateException("no_root");
          root.addView(v);
          videoView = v;
          String kind = VideoSource.kind(src);
          if (VideoSource.CONTENT.equals(kind) || VideoSource.URL.equals(kind)) v.setVideoURI(Uri.parse(src.trim()));
          else v.setVideoPath(appFile(VideoSource.path(src)).getAbsolutePath());
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (op.equals("stop")) {
      runOnUiThread(() -> {
        removeVideo();
        atomicWrite("chan_resp.txt", id + " ok stopped");
      });
      return;
    }
    if (op.equals("pause") || op.equals("resume")) {
      final boolean resume = op.equals("resume");
      runOnUiThread(() -> {
        final android.widget.VideoView v = videoView;
        try {
          if (v == null) { atomicWrite("chan_resp.txt", id + " error not_playing"); return; }
          if (resume) v.start(); else v.pause();
          atomicWrite("chan_resp.txt", id + " ok " + (resume ? "playing" : "paused"));
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (op.equals("state")) {
      runOnUiThread(() -> {
        final android.widget.VideoView v = videoView;
        try {
          if (v == null) { atomicWrite("chan_resp.txt", id + " ok stopped 0 0"); return; }
          String st = v.isPlaying() ? "playing" : "paused";
          atomicWrite("chan_resp.txt", id + " ok " + st + " " + v.getCurrentPosition() + " " + v.getDuration());
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    atomicWrite("chan_resp.txt", id + " error bad_payload");
  }

  // 4. Text to speech. The engine is created on the first call and never on a frame: it may take a
  // second to initialise, and a frame loop that waited for it would freeze the app.
  private android.speech.tts.TextToSpeech tts;
  private volatile boolean ttsReady = false;
  private volatile boolean ttsFailed = false;
  private int ttsUtterance = 0;
  private final Object ttsLock = new Object();

  private void ensureTts() {
    synchronized (ttsLock) {
      if (tts != null) return;
      try {
        tts = new android.speech.tts.TextToSpeech(this, status -> {
          synchronized (ttsLock) {
            ttsReady = status == android.speech.tts.TextToSpeech.SUCCESS;
            ttsFailed = !ttsReady;
            ttsLock.notifyAll();
          }
        });
      } catch (Throwable t) {
        ttsFailed = true;
        appendLog("tts: " + describe(t));
      }
    }
  }

  // Blocks the calling thread - never the UI thread - until the engine says ready, fails, or the
  // wait runs out. The answer is one of Speech's three words, so "still initialising" is never
  // reported as "spoken".
  private String ttsWait(int ms) {
    long t0 = System.currentTimeMillis();
    synchronized (ttsLock) {
      while (!ttsReady && !ttsFailed && System.currentTimeMillis() - t0 < ms) {
        try { ttsLock.wait(100L); } catch (InterruptedException e) { break; }
      }
    }
    return Speech.stateWord(ttsReady, ttsFailed);
  }

  private void svcTts(final String id, String rest) {
    String cmd = rest.trim();
    if (cmd.equals("state")) {
      ensureTts();
      atomicWrite("chan_resp.txt", id + " ok " + ttsWait(2000));
      return;
    }
    if (cmd.equals("stop")) {
      try { if (tts != null) tts.stop(); } catch (Throwable ignored) { }
      atomicWrite("chan_resp.txt", id + " ok stopped");
      return;
    }
    if (cmd.equals("speak") || cmd.startsWith("speak ")) {
      final String text = cmd.length() > 5 ? rest.trim().substring(5) : "";
      final String why = Speech.problem(text);
      if (why != null) { atomicWrite("chan_resp.txt", id + " error " + why); return; }
      new Thread(() -> {
        ensureTts();
        String st = ttsWait(4000);
        if (!Speech.READY.equals(st)) { atomicWrite("chan_resp.txt", id + " error " + st); return; }
        try {
          ttsUtterance += 1;
          int r = tts.speak(text, android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "ruu-" + ttsUtterance);
          atomicWrite("chan_resp.txt", id + (r == android.speech.tts.TextToSpeech.SUCCESS
              ? " ok spoken " + ttsUtterance : " error speak_failed"));
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      }, "ruu-tts").start();
      return;
    }
    atomicWrite("chan_resp.txt", id + " error bad_payload");
  }

  // 5. Contacts. A query runs off the UI thread - a contacts provider over 5,000 rows is not a
  // frame's work - and the rows land in files/contacts.txt, because a list does not belong in a
  // one-line reply.
  private void svcContacts(final String id, String rest) {
    String body = rest.trim();
    if (!body.startsWith("find")) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
    String args = body.length() > 4 ? body.substring(4).trim() : "";
    String q = args, lim = "100";
    int bar = args.indexOf('|');
    if (bar >= 0) { q = args.substring(0, bar).trim(); lim = args.substring(bar + 1).trim(); }
    final String query = q;
    int limit = 100;
    try { limit = Integer.parseInt(lim); } catch (Throwable t) { limit = 100; }
    if (limit < 1) limit = 1;
    if (limit > ContactList.MAX_ROWS) limit = ContactList.MAX_ROWS;
    final int n = limit;
    new Thread(() -> {
      try {
        if (checkSelfPermission(android.Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
          atomicWrite("chan_resp.txt", id + " error perm_denied");
          return;
        }
        String[] proj = new String[] {
          android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
          android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER,
        };
        String sel = null;
        String[] selArgs = null;
        if (query.length() > 0) {
          sel = android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " LIKE ? OR "
              + android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER + " LIKE ?";
          selArgs = new String[] { "%" + query + "%", "%" + query + "%" };
        }
        android.database.Cursor c = getContentResolver().query(
            android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI, proj, sel, selArgs,
            android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC LIMIT " + n);
        java.util.List<String[]> rows = new java.util.ArrayList<String[]>();
        try {
          while (c != null && c.moveToNext()) rows.add(new String[] { c.getString(0), c.getString(1) });
        } finally { if (c != null) c.close(); }
        atomicWrite("contacts.txt", ContactList.file(rows));
        atomicWrite("chan_resp.txt", id + " ok found " + rows.size());
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
    }, "ruu-contacts").start();
  }

  // 6. SMS: sending one (SEND_SMS) and reading the inbox (READ_SMS). "sent" means the platform
  // accepted the message and handed it to the radio; delivery to the other phone is a carrier
  // question this wrapper does not answer, and the doc says so.
  private void svcSms(final String id, String rest) {
    String body = rest.trim();
    if (body.equals("send") || body.startsWith("send ")) {
      String args = body.length() > 4 ? body.substring(4).trim() : "";
      int bar = args.indexOf('|');
      final String number = bar >= 0 ? args.substring(0, bar).trim() : args.trim();
      final String text = bar >= 0 ? args.substring(bar + 1) : "";
      String why = SmsText.numberProblem(number);
      if (why != null) { atomicWrite("chan_resp.txt", id + " error " + why); return; }
      if (text.length() == 0) { atomicWrite("chan_resp.txt", id + " error empty_text"); return; }
      if (SmsText.parts(text) > SmsText.MAX_PARTS) { atomicWrite("chan_resp.txt", id + " error too_long " + SmsText.MAX_PARTS); return; }
      new Thread(() -> {
        try {
          if (checkSelfPermission(android.Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            atomicWrite("chan_resp.txt", id + " error perm_denied");
            return;
          }
          android.telephony.SmsManager sm = android.telephony.SmsManager.getDefault();
          if (sm == null) { atomicWrite("chan_resp.txt", id + " error no_sms_service"); return; }
          java.util.ArrayList<String> parts = sm.divideMessage(text);
          if (parts.size() > SmsText.MAX_PARTS) { atomicWrite("chan_resp.txt", id + " error too_long " + SmsText.MAX_PARTS); return; }
          if (parts.size() == 1) sm.sendTextMessage(number, null, text, null, null);
          else sm.sendMultipartTextMessage(number, null, parts, null, null);
          Alarms.log(this, "sms sent to " + number + " parts=" + parts.size());
          atomicWrite("chan_resp.txt", id + " ok sent " + parts.size());
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      }, "ruu-sms").start();
      return;
    }
    if (body.equals("inbox") || body.startsWith("inbox ")) {
      String args = body.length() > 5 ? body.substring(5).trim() : "";
      int limit = 100;
      try { limit = Integer.parseInt(args); } catch (Throwable t) { limit = 100; }
      if (limit < 1) limit = 1;
      if (limit > SmsText.MAX_ROWS) limit = SmsText.MAX_ROWS;
      final int n = limit;
      new Thread(() -> {
        try {
          if (checkSelfPermission(android.Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
            atomicWrite("chan_resp.txt", id + " error perm_denied");
            return;
          }
          android.database.Cursor c = getContentResolver().query(Uri.parse("content://sms/inbox"),
              new String[] { "address", "date", "body" }, null, null, "date DESC LIMIT " + n);
          java.util.List<String[]> rows = new java.util.ArrayList<String[]>();
          try {
            while (c != null && c.moveToNext()) rows.add(new String[] { c.getString(0), c.getString(1), c.getString(2) });
          } finally { if (c != null) c.close(); }
          atomicWrite("sms_inbox.txt", SmsText.file(rows));
          atomicWrite("chan_resp.txt", id + " ok found " + rows.size());
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      }, "ruu-sms").start();
      return;
    }
    atomicWrite("chan_resp.txt", id + " error bad_payload");
  }

  // 8. Biometric-gated keys. A key in the Android keystore created with
  // setUserAuthenticationRequired(true) cannot be used without a fresh biometric, and the prompt
  // that authorises it is BiometricPrompt with a CryptoObject - the cipher itself, not a word the
  // wrapper made up. Seal reads a file and writes iv||ciphertext; open reverses it. Both answer
  // "asked" and the outcome arrives as a "biokey <id> <word>" event, like every other prompt.
  private void svcBiokey(final String id, String rest) {
    final String[] f = rest.split("\\|", 5);
    final String op = f[0].trim();
    if (op.equals("create") || op.equals("state")) {
      final String alias = f.length > 1 ? f[1].trim() : "";
      String why = BioKeyFile.aliasProblem(alias);
      if (why != null) { atomicWrite("chan_resp.txt", id + " error " + why); return; }
      new Thread(() -> {
        try {
          java.security.KeyStore ks = java.security.KeyStore.getInstance("AndroidKeyStore");
          ks.load(null);
          if (op.equals("state")) {
            atomicWrite("chan_resp.txt", id + " ok " + (ks.containsAlias(alias) ? "key" : "nokey"));
            return;
          }
          if (ks.containsAlias(alias)) { atomicWrite("chan_resp.txt", id + " ok exists " + alias); return; }
          javax.crypto.KeyGenerator kg = javax.crypto.KeyGenerator.getInstance(
              android.security.keystore.KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
          kg.init(new android.security.keystore.KeyGenParameterSpec.Builder(alias,
              android.security.keystore.KeyProperties.PURPOSE_ENCRYPT | android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
              .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
              .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
              .setKeySize(256)
              .setUserAuthenticationRequired(true)
              .setInvalidatedByBiometricEnrollment(true)
              .build());
          kg.generateKey();
          Alarms.log(this, "biokey created " + alias);
          atomicWrite("chan_resp.txt", id + " ok created " + alias);
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      }, "ruu-biokey").start();
      return;
    }
    if (op.equals("seal") || op.equals("open")) {
      final String eid = f.length > 1 ? f[1].trim() : "0";
      final String alias = f.length > 2 ? f[2].trim() : "";
      final String src = f.length > 3 ? f[3] : "";
      final String dst = f.length > 4 ? f[4] : "";
      String why = BioKeyFile.aliasProblem(alias);
      if (why != null) { atomicWrite("chan_resp.txt", id + " error " + why); return; }
      if (src.trim().length() == 0 || dst.trim().length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      if (android.os.Build.VERSION.SDK_INT < 28) {
        atomicWrite("chan_resp.txt", id + " ok " + Biometrics.UNAVAILABLE);
        evt("biokey", eid + " " + Biometrics.UNAVAILABLE);
        return;
      }
      new Thread(() -> {
        byte[] data;
        try {
          data = readAll(appFile(src));
          if (data == null) { atomicWrite("chan_resp.txt", id + " error no_file " + src); return; }
          if (data.length > BioKeyFile.MAX_BYTES) { atomicWrite("chan_resp.txt", id + " error too_big " + BioKeyFile.MAX_BYTES); return; }
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); return; }
        final byte[] payload = data;
        runOnUiThread(() -> {
          try {
            java.security.KeyStore ks = java.security.KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (!ks.containsAlias(alias)) { atomicWrite("chan_resp.txt", id + " error no_key " + alias); evt("biokey", eid + " " + Biometrics.UNAVAILABLE); return; }
            java.security.Key k = ks.getKey(alias, null);
            if (!(k instanceof javax.crypto.SecretKey)) { atomicWrite("chan_resp.txt", id + " error not_secret_key"); return; }
            javax.crypto.Cipher c = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            final boolean sealing = op.equals("seal");
            if (sealing) {
              c.init(javax.crypto.Cipher.ENCRYPT_MODE, k);
            } else {
              if (!BioKeyFile.valid(payload)) { atomicWrite("chan_resp.txt", id + " error bad_blob"); return; }
              byte[] iv = BioKeyFile.iv(payload);
              c.init(javax.crypto.Cipher.DECRYPT_MODE, k, new javax.crypto.spec.GCMParameterSpec(128, iv));
            }
            final byte[] plain = sealing ? payload : BioKeyFile.ciphertext(payload);
            final javax.crypto.Cipher cipher = c;
            android.hardware.biometrics.BiometricPrompt prompt = new android.hardware.biometrics.BiometricPrompt.Builder(MainActivity.this)
                .setTitle(sealing ? "Unlock to seal" : "Unlock to open")
                .setNegativeButton("Cancel", getMainExecutor(), (d, w) -> evt("biokey", eid + " " + Biometrics.CANCELLED))
                .build();
            prompt.authenticate(new android.os.CancellationSignal(), getMainExecutor(),
                new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                  @Override public void onAuthenticationSucceeded(android.hardware.biometrics.BiometricPrompt.AuthenticationResult r) {
                    try {
                      javax.crypto.Cipher used = r.getCryptoObject() == null ? cipher : r.getCryptoObject().getCipher();
                      if (used == null) used = cipher;
                      byte[] out = used.doFinal(plain);
                      byte[] blob = sealing ? BioKeyFile.pack(used.getIV(), out) : out;
                      java.io.FileOutputStream os = new java.io.FileOutputStream(appFile(dst));
                      try { os.write(blob); } finally { os.close(); }
                      Alarms.log(MainActivity.this, "biokey " + op + " " + alias + " bytes=" + blob.length);
                      evt("biokey", eid + " " + (sealing ? "sealed " + blob.length : "opened " + blob.length));
                    } catch (Throwable t) { evt("biokey", eid + " " + Biometrics.ERROR); appendLog("biokey: " + describe(t)); }
                  }
                  @Override public void onAuthenticationFailed() { evt("biokey", eid + " " + Biometrics.FAILED); }
                  @Override public void onAuthenticationError(int code, CharSequence msg) {
                    evt("biokey", eid + " " + Biometrics.fromError(code));
                  }
                });
            atomicWrite("chan_resp.txt", id + " ok asked " + eid);
          } catch (Throwable t) {
            atomicWrite("chan_resp.txt", id + " error " + reason(t));
            evt("biokey", eid + " " + Biometrics.ERROR);
          }
        });
      }, "ruu-biokey").start();
      return;
    }
    atomicWrite("chan_resp.txt", id + " error bad_payload");
  }

  private byte[] readAll(File f) throws java.io.IOException {
    if (!f.isFile()) return null;
    long n = f.length();
    if (n > BioKeyFile.MAX_BYTES) return new byte[(int) BioKeyFile.MAX_BYTES + 1];
    byte[] out = new byte[(int) n];
    java.io.FileInputStream in = new java.io.FileInputStream(f);
    try {
      int off = 0;
      while (off < out.length) {
        int got = in.read(out, off, out.length - off);
        if (got < 0) break;
        off += got;
      }
      if (off < out.length) {
        byte[] smaller = new byte[off];
        System.arraycopy(out, 0, smaller, 0, off);
        return smaller;
      }
      return out;
    } finally { in.close(); }
  }

  // 9. Call state, and who is calling. PhoneStateListener is a class, so this callback cannot be a
  // proxy: the wrapper subclasses it (CallStateWatch) and each change posts one line into the
  // bridge's own event buffer, which the program drains with androidapi::next_event.
  //
  //   "watch <event id>" -> "ok watching <state> numbers=<0|1>" | "error perm_denied" |
  //                        "error no_telephony_service" | "error bad_payload"
  //   "read"             -> "ok <state> <number|-> <seq> <age_ms>" | "error no_call"
  //   "stop"             -> "ok stopped <callbacks delivered>"
  //
  // READ_PHONE_STATE is what makes the callback fire at all; READ_CALL_LOG is what puts the number
  // in it, and without that permission the platform passes an empty string. That is why the watch
  // reply carries numbers=0|1: the program learns at watch time whether it will be told who is
  // calling, instead of during a call it cannot inspect.
  //
  // The watch is NOT stopped in onPause, unlike the location watch. An incoming call puts the
  // dialer in front of this app, so a watch that stopped with the foreground would never see the
  // one event it exists for. A call-state registration is a callback, not a polling loop, so the
  // cost of keeping it is one binder callback per state change.
  // 10. Call screening. The system binds RuuCallScreen by class name - a Service, not a listener -
  // and calls onScreenCall on a binder thread, which has to answer before it returns. So the program
  // sets a policy here, before any call, and the service applies it: the decision is the program's
  // policy, not a round trip that the platform's timing does not allow.
  //
  //   "allow [numbers...]" | "block [numbers...]" -> "ok screening default=<w> blocked=<n>"
  //                                              | "error bad_policy" | "error bad_number"
  //
  // A refused policy leaves the previous one in force: a mistyped line must not quietly widen what
  // the app lets through. The service itself is declared by the build when a program uses this call
  // (CHANNEL_NEEDS), with BIND_SCREENING_SERVICE and the android.telecom.CallScreeningService action,
  // which is how the platform finds it at all.
  private void svcCall(final String id, String rest) {
    final String op = CallWatch.op(rest);
    if (op.equals("watch")) {
      final long eid = CallWatch.watchId(rest);
      if (eid < 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      runOnUiThread(() -> {
        try {
          if (checkSelfPermission(android.Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            atomicWrite("chan_resp.txt", id + " error perm_denied"); return;
          }
          boolean numbers = checkSelfPermission(android.Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED;
          String body = CallStateWatch.start(this, eid, numbers);
          if (body == null) { atomicWrite("chan_resp.txt", id + " error no_telephony_service"); return; }
          atomicWrite("chan_resp.txt", id + " " + body);
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (op.equals("read")) {
      String body = CallStateWatch.read();
      if (body == null) { atomicWrite("chan_resp.txt", id + " error no_call"); return; }
      atomicWrite("chan_resp.txt", id + " " + body);
      return;
    }
    if (op.equals("stop")) {
      atomicWrite("chan_resp.txt", id + " " + CallWatch.stoppedReply(CallStateWatch.stop(this)));
      return;
    }
    atomicWrite("chan_resp.txt", id + " error bad_payload");
  }

  // 10. Dynamic app shortcuts. A shortcut is an id, a label and an intent, so this capability needs
  // no resource file - which is exactly why it exists in this build and a home-screen widget, which
  // needs a layout resource, does not.
  private int shortcutSeq = 0;

  private void takeShortcut(Intent it) {
    if (it == null) return;
    try {
      String sid = it.getStringExtra("ruu_shortcut");
      if (sid == null || sid.length() == 0) return;
      String act = it.getStringExtra("ruu_shortcut_action");
      if (act == null) act = "";
      shortcutSeq += 1;
      atomicWrite("shortcut.txt", shortcutSeq + " " + sid + " " + (act.length() == 0 ? "-" : act) + "\n");
      evt("shortcut", shortcutSeq + " " + sid);
      step("shortcut " + sid + " seq=" + shortcutSeq);
    } catch (Throwable t) { appendLog("shortcut: " + describe(t)); }
  }

  // A home-screen widget. The launcher draws it from a layout this build compiled (widget.js), in the
  // launcher's own process, so a program cannot run code there: it writes the text it wants shown and
  // this method stores it and asks the provider to push it. With no widget placed, "ok 0" is the
  // answer and nothing is an error: text written before the widget exists is text waiting for one.
  private void svcWidget(String id, String rest) {
    String body = rest.trim();
    if (body.equals("state")) {
      atomicWrite("chan_resp.txt", id + " ok " + boundWidgets());
      return;
    }
    if (body.equals("set") || body.startsWith("set ")) {
      String text = body.length() > 3 ? body.substring(3).trim() : "";
      writeFile(RuuWidgetProvider.TEXT_FILE, text);
      atomicWrite("chan_resp.txt", id + " ok " + RuuWidgetProvider.updateAll(this));
      return;
    }
    atomicWrite("chan_resp.txt", id + " error bad_op widget");
  }

  // How many copies of the widget the launcher has bound. Zero is the normal answer on a phone where
  // nobody placed one, and a launcher that is not there throws rather than answering.
  private int boundWidgets() {
    try {
      android.appwidget.AppWidgetManager m = android.appwidget.AppWidgetManager.getInstance(this);
      int[] ids = m.getAppWidgetIds(new android.content.ComponentName(this, RuuWidgetProvider.class));
      return ids == null ? 0 : ids.length;
    } catch (Throwable t) { return 0; }
  }

  private void svcShortcut(final String id, String rest) {
    String body = rest.trim();
    if (android.os.Build.VERSION.SDK_INT < 25) { atomicWrite("chan_resp.txt", id + " error unsupported_api 25"); return; }
    final android.content.pm.ShortcutManager sm =
        (android.content.pm.ShortcutManager) getSystemService(SHORTCUT_SERVICE);
    if (sm == null) { atomicWrite("chan_resp.txt", id + " error no_shortcut_service"); return; }
    if (body.equals("set") || body.startsWith("set ")) {
      String[] f = body.length() > 3 ? body.substring(3).trim().split("\\|", 3) : new String[0];
      final String sid = f.length > 0 ? f[0].trim() : "";
      final String label = f.length > 1 ? f[1].trim() : "";
      final String action = f.length > 2 ? f[2].trim() : "open";
      String why = ShortcutSpec.idProblem(sid);
      if (why == null) why = ShortcutSpec.labelProblem(label);
      if (why == null) why = ShortcutSpec.actionProblem(action);
      if (why != null) { atomicWrite("chan_resp.txt", id + " error " + why); return; }
      runOnUiThread(() -> {
        try {
          int have = sm.getDynamicShortcuts().size();
          boolean already = false;
          for (android.content.pm.ShortcutInfo one : sm.getDynamicShortcuts()) if (sid.equals(one.getId())) already = true;
          if (!already && have >= ShortcutSpec.MAX_SHORTCUTS) {
            atomicWrite("chan_resp.txt", id + " error too_many " + ShortcutSpec.MAX_SHORTCUTS);
            return;
          }
          Intent i = new Intent(MainActivity.this, MainActivity.class);
          i.setAction("dev.ruu.app0.SHORTCUT." + sid);
          i.putExtra("ruu_shortcut", sid);
          i.putExtra("ruu_shortcut_action", action);
          android.content.pm.ShortcutInfo si = new android.content.pm.ShortcutInfo.Builder(MainActivity.this, sid)
              .setShortLabel(label)
              .setLongLabel(label)
              .setIntent(i)
              .build();
          sm.pushDynamicShortcut(si);
          atomicWrite("chan_resp.txt", id + " ok set " + sm.getDynamicShortcuts().size());
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (body.equals("list")) {
      runOnUiThread(() -> {
        try {
          java.util.List<String> ids = new java.util.ArrayList<String>();
          for (android.content.pm.ShortcutInfo one : sm.getDynamicShortcuts()) ids.add(one.getId());
          atomicWrite("chan_resp.txt", id + " ok " + ShortcutSpec.listText(ids));
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (body.equals("clear")) {
      runOnUiThread(() -> {
        try { sm.removeAllDynamicShortcuts(); atomicWrite("chan_resp.txt", id + " ok cleared"); }
        catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (body.equals("remove") || body.startsWith("remove ")) {
      final String sid = body.length() > 6 ? body.substring(6).trim() : "";
      String why = ShortcutSpec.idProblem(sid);
      if (why != null) { atomicWrite("chan_resp.txt", id + " error " + why); return; }
      runOnUiThread(() -> {
        try {
          sm.removeDynamicShortcuts(java.util.Collections.singletonList(sid));
          atomicWrite("chan_resp.txt", id + " ok removed " + sm.getDynamicShortcuts().size());
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    atomicWrite("chan_resp.txt", id + " error bad_payload");
  }

  private void handleChan() {
    String req = readFile("chan_req.txt").trim();
    if (req.length() == 0 || req.equals(lastChanReq)) return;
    lastChanReq = req;
    final String[] p = req.split(" ", 3);
    if (p.length < 2) return;
    String svcRaw = p[1];
    String restRaw = p.length > 2 ? p[2] : "";
    // camera_open / camera_seq / camera_grab / camera_still / camera_close are aliases: one call per
    // item is the shape a program written against the docs takes, and the device script drives that
    // shape. They route into the one `camera` service with the first token it already parses, so
    // there is a single implementation and no second way for the two to drift apart.
    if (svcRaw.length() > 7 && svcRaw.startsWith("camera_")) {
      String op = svcRaw.substring(7);
      if (op.equals("open") || op.equals("seq") || op.equals("grab") || op.equals("still") || op.equals("close")) {
        restRaw = (op + " " + restRaw.trim()).trim();
        svcRaw = "camera";
      }
    }
    final String id = p[0], svc = svcRaw, rest = restRaw;
    if (svc.equals("ping")) { atomicWrite("chan_resp.txt", id + " ok " + rest); return; }
    if (svc.equals("gps")) {
      new Thread(() -> {
        String out;
        try {
          LocationManager lm = (LocationManager) getSystemService(LOCATION_SERVICE);
          Location loc = null;
          try { loc = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER); } catch (Throwable t) { }
          if (loc == null) try { loc = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER); } catch (Throwable t) { }
          if (loc == null) out = id + " error unavailable";
          else out = id + " ok " + (long) (loc.getLatitude() * 1000000) + " " + (long) (loc.getLongitude() * 1000000) + " " + (long) loc.getAccuracy() + " " + (System.currentTimeMillis() - loc.getTime());
        } catch (Throwable t) { out = id + " error " + t.getClass().getName(); }
        atomicWrite("chan_resp.txt", out);
      }, "ruu-gps").start();
      return;
    }
    if (svc.equals("notify")) {
      runOnUiThread(() -> {
        String out;
        try {
          String title = rest, body = "";
          int sp = rest.indexOf('|');
          if (sp >= 0) { title = rest.substring(0, sp); body = rest.substring(sp + 1); }
          // Same path the alarm receiver uses, so a notification from a closed app and one from
          // the running app cannot differ. "notify_denied" is reported rather than hidden: on
          // API 33+ a missing POST_NOTIFICATIONS makes the post a silent no-op.
          boolean ok = Notifier.post(this, (int) (System.currentTimeMillis() % 100000), title, body, Notifier.CH_APP, null);
          out = id + (ok ? " ok posted" : " error notify_denied");
        } catch (Throwable t) { out = id + " error " + t.getClass().getName(); }
        atomicWrite("chan_resp.txt", out);
      });
      return;
    }
    if (svc.equals("share")) {
      runOnUiThread(() -> {
        String out;
        try {
          Intent i = new Intent(Intent.ACTION_SEND);
          i.setType("text/plain");
          i.putExtra(Intent.EXTRA_TEXT, rest);
          startActivity(Intent.createChooser(i, null));
          evt("share", "launched");
          out = id + " ok launched";
        } catch (Throwable t) { out = id + " error " + t.getClass().getName(); }
        atomicWrite("chan_resp.txt", out);
      });
      return;
    }
    if (svc.equals("pick")) {
      runOnUiThread(() -> {
        try {
          Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
          i.addCategory(Intent.CATEGORY_OPENABLE);
          i.setType(rest.length() > 0 ? rest : "*/*");
          startActivityForResult(i, 772);
          atomicWrite("chan_resp.txt", id + " ok launched");
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      });
      return;
    }
    if (svc.equals("clipset")) {
      runOnUiThread(() -> {
        String out;
        try {
          ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
          cm.setPrimaryClip(ClipData.newPlainText("ruu", rest));
          out = id + " ok set";
        } catch (Throwable t) { out = id + " error " + t.getClass().getName(); }
        atomicWrite("chan_resp.txt", out);
      });
      return;
    }
    if (svc.equals("clipget")) {
      runOnUiThread(() -> {
        String out;
        try {
          ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
          CharSequence t = cm.hasPrimaryClip() && cm.getPrimaryClip().getItemCount() > 0 ? cm.getPrimaryClip().getItemAt(0).coerceToText(MainActivity.this) : null;
          out = t == null ? id + " error empty" : id + " ok " + t.toString().replace("\n", " ");
        } catch (Throwable t) { out = id + " error " + t.getClass().getName(); }
        atomicWrite("chan_resp.txt", out);
      });
      return;
    }
    if (svc.equals("permcheck")) {
      atomicWrite("chan_resp.txt", id + " ok " + permGranted(rest));
      return;
    }
    if (svc.equals("wake")) {
      // "acquire <timeout_ms>" | "release" | "state". A partial wake lock keeps the CPU running
      // with the screen off, which is what a timer or a long render needs; without it the device
      // sleeps and the work stops until something else wakes it. Always timed: an untimed lock is
      // how an app drains a battery flat in a pocket.
      String[] f = rest.trim().split(" ", 2);
      String cmd = f.length > 0 ? f[0] : "";
      try {
        if (cmd.equals("state")) {
          atomicWrite("chan_resp.txt", id + " ok " + (wakeLock != null && wakeLock.isHeld() ? "held" : "free"));
        } else if (cmd.equals("release")) {
          if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
          atomicWrite("chan_resp.txt", id + " ok released");
        } else if (cmd.equals("acquire")) {
          long ms = 600000L;
          if (f.length > 1) { try { ms = Long.parseLong(f[1].trim()); } catch (Throwable t) { ms = 600000L; } }
          if (ms <= 0) ms = 600000L;
          PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
          if (pm == null) { atomicWrite("chan_resp.txt", id + " error no_power"); return; }
          if (wakeLock == null) wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ruu:work");
          wakeLock.setReferenceCounted(false);
          wakeLock.acquire(ms);
          atomicWrite("chan_resp.txt", id + " ok held " + ms);
        } else {
          atomicWrite("chan_resp.txt", id + " error bad_payload");
        }
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("vibrate")) {
      // "<ms>" or a comma pattern "100,200,100", optional leading "!" for a repeating pattern.
      // A device with no vibrator answers error no_vibrator instead of pretending it buzzed.
      runOnUiThread(() -> {
        String out;
        try {
          Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
          if (v == null || !v.hasVibrator()) { atomicWrite("chan_resp.txt", id + " error no_vibrator"); return; }
          String spec = rest.trim();
          if (spec.equals("stop")) { v.cancel(); atomicWrite("chan_resp.txt", id + " ok stopped"); return; }
          boolean repeat = spec.startsWith("!");
          if (repeat) spec = spec.substring(1);
          long total = 0;
          if (spec.indexOf(',') < 0) {
            long ms = Long.parseLong(spec);
            if (ms <= 0) ms = 200;
            v.vibrate(ms);
            total = ms;
          } else {
            String[] parts = spec.split(",");
            long[] pat = new long[parts.length];
            for (int i = 0; i < parts.length; i++) { pat[i] = Long.parseLong(parts[i].trim()); total += pat[i]; }
            v.vibrate(pat, repeat ? 0 : -1);
          }
          out = id + " ok vibrated " + total;
        } catch (Throwable t) { out = id + " error " + t.getClass().getName(); }
        atomicWrite("chan_resp.txt", out);
      });
      return;
    }
    if (svc.equals("alarm")) {
      // "<id>|<at_ms>|<title>|<body>": the reply names the kind the platform actually gave us,
      // exact or inexact, so the app can tell the user instead of assuming.
      String[] f = rest.split("\\|", 4);
      if (f.length < 2 || f[0].length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      long at;
      try { at = Long.parseLong(f[1].trim()); } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error bad_time"); return; }
      String title = f.length > 2 && f[2].length() > 0 ? f[2] : "Alarm";
      String body = f.length > 3 ? f[3] : "";
      try {
        String kind = Alarms.schedule(this, f[0], at, title, body);
        atomicWrite("chan_resp.txt", id + " ok " + kind + " " + at);
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("camcap")) {
      // "capture|<dest path>": asks whatever camera app the device has to take one photo, writing
      // into a media store entry we created, then copies it to the app's own path. The camera app
      // holds the CAMERA permission, so this app needs none - and a device with no camera app
      // answers error no_camera_app instead of failing later.
      // The result is asynchronous: the reply is "ok launched" and the outcome arrives through
      // poll() as "cam <path> <bytes>" or "cam failed <reason>" / "cam canceled".
      String dest = rest.trim();
      if (dest.length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      runOnUiThread(() -> {
        try {
          if (android.os.Build.VERSION.SDK_INT < 29) throw new IllegalStateException("needs_api29");
          String nm = "ruu-" + System.currentTimeMillis() + ".jpg";
          ContentValues v = new ContentValues();
          v.put(MediaStore.MediaColumns.DISPLAY_NAME, nm);
          v.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
          v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Ruu");
          v.put(MediaStore.MediaColumns.IS_PENDING, 1);
          Uri item = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
          if (item == null) throw new IllegalStateException("insert_failed");
          Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
          i.putExtra(MediaStore.EXTRA_OUTPUT, item);
          i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
          if (i.resolveActivity(getPackageManager()) == null) {
            getContentResolver().delete(item, null, null);
            atomicWrite("chan_resp.txt", id + " error no_camera_app");
            return;
          }
          captureUri = item;
          capturePath = dest;
          startActivityForResult(i, 773);
          atomicWrite("chan_resp.txt", id + " ok launched");
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (svc.equals("screen_keep_on")) {
      // "on" | "off": the window flag, not a wake lock. A wake lock with the screen off keeps the
      // CPU up for nobody; this keeps the screen lit only while the program is on screen, and it
      // disappears with the activity.
      final boolean on = rest.trim().equals("on");
      runOnUiThread(() -> {
        try {
          if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
          else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (Throwable ignored) { }
      });
      atomicWrite("chan_resp.txt", id + " ok " + (on ? "on" : "off"));
      return;
    }
    if (svc.equals("biometric")) {
      // "state" | "request|<id>|<title>|<subtitle>". The prompt is a callback, not a call: the
      // request returns as soon as the prompt is up, and the answer arrives as a "bio <id> <word>"
      // event. Blocking the program on a fingerprint would stop its frame loop for as long as the
      // user takes to decide, and the words are the closed set Biometrics decides.
      String[] f = rest.split("\\|", 4);
      String cmd = f[0].trim();
      if (cmd.equals("state")) {
        atomicWrite("chan_resp.txt", id + " ok " + biometricStateWord());
        return;
      }
      if (cmd.equals("request")) {
        final String eid = f.length > 1 ? f[1].trim() : "0";
        final String title = f.length > 2 && f[2].length() > 0 ? f[2] : "Unlock";
        final String subtitle = f.length > 3 ? f[3] : "";
        final String state = biometricStateWord();
        if (!state.equals(Biometrics.SUCCEEDED)) {
          // Nothing to show. Answered as the state it is, and the event is sent too so a program
          // waiting for one is not left waiting on a prompt that never appeared.
          atomicWrite("chan_resp.txt", id + " ok " + state);
          evt("bio", eid + " " + state);
          return;
        }
        runOnUiThread(() -> {
          try {
            if (android.os.Build.VERSION.SDK_INT < 28) {
              atomicWrite("chan_resp.txt", id + " ok " + Biometrics.UNAVAILABLE);
              evt("bio", eid + " " + Biometrics.UNAVAILABLE);
              return;
            }
            android.hardware.biometrics.BiometricPrompt.Builder b =
                new android.hardware.biometrics.BiometricPrompt.Builder(this);
            b.setTitle(title);
            if (subtitle.length() > 0) b.setSubtitle(subtitle);
            b.setNegativeButton("Cancel", getMainExecutor(), (d, w) -> evt("bio", eid + " " + Biometrics.CANCELLED));
            android.hardware.biometrics.BiometricPrompt prompt = b.build();
            prompt.authenticate(new android.os.CancellationSignal(), getMainExecutor(),
                new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                  @Override public void onAuthenticationSucceeded(android.hardware.biometrics.BiometricPrompt.AuthenticationResult r) {
                    evt("bio", eid + " " + Biometrics.SUCCEEDED);
                  }
                  @Override public void onAuthenticationFailed() {
                    // A real touch that did not match. The prompt is still up, so this is not an end.
                    evt("bio", eid + " " + Biometrics.FAILED);
                  }
                  @Override public void onAuthenticationError(int code, CharSequence msg) {
                    evt("bio", eid + " " + Biometrics.fromError(code));
                  }
                });
            atomicWrite("chan_resp.txt", id + " ok asked");
          } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
        });
        return;
      }
      atomicWrite("chan_resp.txt", id + " error bad_arg biometric " + cmd);
      return;
    }
    if (svc.equals("torch")) {
      // "on" | "off" | "state". The camera's flash as a torch, without opening a camera session:
      // setTorchMode is the platform's own switch for exactly this, and a phone with no flash
      // answers no_flash instead of pretending to have turned something on.
      String cmd = rest.trim();
      try {
        android.hardware.camera2.CameraManager cm = (android.hardware.camera2.CameraManager) getSystemService(CAMERA_SERVICE);
        if (cm == null) { atomicWrite("chan_resp.txt", id + " error no_camera_service"); return; }
        String flash = null;
        String[] ids = cm.getCameraIdList();
        for (int i = 0; i < ids.length && flash == null; i++) {
          Boolean has = cm.getCameraCharacteristics(ids[i]).get(android.hardware.camera2.CameraCharacteristics.FLASH_INFO_AVAILABLE);
          if (has != null && has.booleanValue()) flash = ids[i];
        }
        if (flash == null) { atomicWrite("chan_resp.txt", id + " error no_flash"); return; }
        if (cmd.equals("state")) {
          atomicWrite("chan_resp.txt", id + " ok " + (torchOn ? "on" : "off"));
          return;
        }
        final boolean on = cmd.equals("on");
        final String camId = flash;
        if (on && checkSelfPermission("android.permission.CAMERA") != PackageManager.PERMISSION_GRANTED) {
          atomicWrite("chan_resp.txt", id + " error perm_denied");
          return;
        }
        runOnUiThread(() -> {
          String out;
          try {
            cm.setTorchMode(camId, on);
            torchOn = on;
            out = id + " ok " + (on ? "on" : "off");
          } catch (Throwable t) { out = id + " error " + reason(t); }
          atomicWrite("chan_resp.txt", out);
        });
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      return;
    }
    if (svc.equals("immersive")) {
      // "on" | "off" | "state": hide the status and navigation bars, and put them back. The bars
      // belong to the window, so they come back on their own when the activity goes away; this is
      // not a system-wide setting and it does not need a permission.
      String cmd = rest.trim();
      if (cmd.equals("state")) { atomicWrite("chan_resp.txt", id + " ok " + (immersiveOn ? "on" : "off")); return; }
      final boolean on = cmd.equals("on");
      runOnUiThread(() -> {
        try {
          android.view.Window w = getWindow();
          if (android.os.Build.VERSION.SDK_INT >= 30) {
            android.view.WindowInsetsController c = w.getInsetsController();
            if (c != null) {
              if (on) {
                c.hide(android.view.WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
              } else {
                c.show(android.view.WindowInsets.Type.systemBars());
              }
            }
          } else {
            int flags = on
                ? (android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
                   | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
                : android.view.View.SYSTEM_UI_FLAG_VISIBLE;
            w.getDecorView().setSystemUiVisibility(flags);
          }
          immersiveOn = on;
          atomicWrite("chan_resp.txt", id + " ok " + (on ? "on" : "off"));
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (svc.equals("media")) {
      // "play" | "pause" | "playpause" | "next" | "prev" | "stop": the media buttons, dispatched to
      // whichever player the user has, so a game or a reader can control music without being one.
      String cmd = rest.trim();
      int key;
      if (cmd.equals("play")) key = android.view.KeyEvent.KEYCODE_MEDIA_PLAY;
      else if (cmd.equals("pause")) key = android.view.KeyEvent.KEYCODE_MEDIA_PAUSE;
      else if (cmd.equals("playpause")) key = android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
      else if (cmd.equals("next")) key = android.view.KeyEvent.KEYCODE_MEDIA_NEXT;
      else if (cmd.equals("prev")) key = android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS;
      else if (cmd.equals("stop")) key = android.view.KeyEvent.KEYCODE_MEDIA_STOP;
      else { atomicWrite("chan_resp.txt", id + " error bad_arg media " + cmd); return; }
      try {
        android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
        if (am == null) { atomicWrite("chan_resp.txt", id + " error no_audio_service"); return; }
        am.dispatchMediaKeyEvent(new android.view.KeyEvent(android.view.KeyEvent.ACTION_DOWN, key));
        am.dispatchMediaKeyEvent(new android.view.KeyEvent(android.view.KeyEvent.ACTION_UP, key));
        atomicWrite("chan_resp.txt", id + " ok dispatched " + cmd);
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      return;
    }
    if (svc.equals("jobsvc")) {
      // What the installed package says about the job service, read from PackageManager rather than
      // from a dumpsys that a starved emulator answers short. The question this answers is the one
      // that decides whether work_enqueue can ever succeed: does the service carry
      // android.permission.BIND_JOB_SERVICE, and is it exported the way the platform needs.
      try {
        android.content.pm.ServiceInfo si = getPackageManager().getServiceInfo(
            new android.content.ComponentName(this, RuuJobService.class), 0);
        String perm = si.permission == null ? "none" : si.permission;
        atomicWrite("chan_resp.txt", id + " ok permission=" + perm + " exported=" + (si.exported ? "1" : "0")
            + " process=" + (si.processName == null ? "" : si.processName));
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error no_service " + reason(t)); }
      return;
    }
    if (svc.equals("sensor_watch")) {
      // "<kind>|<hz>": starts one sensor and keeps the newest sample in memory and in
      // files/sensor_<kind>.txt. Answers with the sensor's own name, so a program that asked for
      // "accel" can see it got the LSM6DSO and not a step counter.
      String[] f = rest.split("\\|", 2);
      String kind = f[0].trim();
      int hz = f.length > 1 ? (int) parseLongOr(f[1].trim(), 0) : 0;
      try {
        atomicWrite("chan_resp.txt", id + " ok " + Sensors.watch(this, dir, kind, hz));
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      return;
    }
    if (svc.equals("sensor")) {
      // "read <kind>" -> "ok <x> <y> <z>"
      String a2 = rest.trim();
      String kind = a2.startsWith("read ") ? a2.substring(5).trim() : a2;
      try {
        atomicWrite("chan_resp.txt", id + " ok " + Sensors.read(kind));
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      return;
    }
    if (svc.equals("sensor_stop")) {
      atomicWrite("chan_resp.txt", id + " ok " + Sensors.stop(this, rest.trim()));
      return;
    }
    if (svc.equals("call_screen")) {
      // "<default> [numbers...]": the policy the CallScreeningService applies to each call, answered
      // "ok screening default=<w> blocked=<n>" or "error bad_policy|bad_number". The service decides
      // on a binder thread from this policy and posts one event per screened call afterwards.
      atomicWrite("chan_resp.txt", id + " " + CallScreen.setPolicy(rest));
      return;
    }
    if (svc.equals("call")) { svcCall(id, rest); return; }
    if (svc.equals("camera")) {
      // "open [w h] | seq | grab [dest] | still [dest] | close". A live camera, not the one-shot
      // camcap below: the camera repeats into an ImageReader and the program pulls the newest frame
      // when it wants it. Every one of these blocks on the camera thread, so it runs off the poll
      // thread and off the UI thread, and the reply is written when the work is done.
      final String camArg = rest.trim();
      final String camId = id;
      final boolean[] camAnswered = new boolean[1];
      // The camera HAL can hang without ever calling back, and a call that never answers looks
      // exactly like a broken wrapper. The whole operation is bounded, and the answer names the
      // stage it reached, so a timeout says "open_camera" or "session_configuring" instead of
      // leaving the next person to guess which of six steps stopped.
      handler.postDelayed(() -> {
        if (!camAnswered[0]) {
          String st = CameraBridge.stage;
          appendLog("camera watchdog: no answer after 25 s, stage=" + st);
          atomicWrite("chan_resp.txt", camId + " error camera_timeout at " + st);
        }
      }, 25000);
      new Thread(() -> {
        String out;
        try {
          String[] f = camArg.length() == 0 ? new String[]{"seq"} : camArg.split("[|\\s]+");
          String op = f[0];
          String dest = f.length > 1 ? camDest(f[1]) : "";
          if (op.equals("open")) {
            if (checkSelfPermission(android.Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
              out = id + " error camera_denied";
            } else {
              int w = f.length > 1 ? (int) parseLongOr(f[1].trim(), 640) : 640;
              int h = f.length > 2 ? (int) parseLongOr(f[2].trim(), 480) : 480;
              out = id + " ok " + CameraBridge.open(this, dir, w, h);
            }
          } else if (op.equals("seq")) {
            out = id + " ok " + CameraBridge.seq();
          } else if (op.equals("grab")) {
            out = id + " ok " + CameraBridge.grab(dir, dest);
          } else if (op.equals("still")) {
            out = id + " ok " + CameraBridge.still(dir, dest);
          } else if (op.equals("close")) {
            String r = CameraBridge.close();
            // A close that could not stop the capture thread leaves both frame readers open rather
            // than freeing them under a callback. That is a leak nothing else would report, so it
            // goes to the log (crashlog.txt and logcat) as well as into the answer.
            if (!"closed".equals(r)) appendLog("camera close: " + r);
            out = id + " ok " + r;
          } else {
            out = id + " error bad_op";
          }
        } catch (Throwable t) { out = id + " error " + reason(t); }
        camAnswered[0] = true;
        atomicWrite("chan_resp.txt", out);
      }, "ruu-camera").start();
      return;
    }
    if (svc.equals("save_document")) {
      // "create|<app path>|<name>|<mime>": ACTION_CREATE_DOCUMENT, so the user chooses where the
      // file goes, then the bytes are copied from the app's own file into the uri they chose with
      // openOutputStream. The app's file is not moved or deleted: the user asked for a copy
      // somewhere they can find it, not for the app to lose its own.
      String[] f = rest.split("\\|", 3);
      final String src = f.length > 0 ? f[0].trim() : "";
      final String name = f.length > 1 ? f[1].trim() : "";
      final String mime = f.length > 2 ? f[2].trim() : "";
      if (src.length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      runOnUiThread(() -> {
        try {
          Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
          i.addCategory(Intent.CATEGORY_OPENABLE);
          i.setType(mime.length() > 0 ? mime : "application/octet-stream");
          if (name.length() > 0) i.putExtra(Intent.EXTRA_TITLE, name);
          docPath = src;
          startActivityForResult(i, 774);
          atomicWrite("chan_resp.txt", id + " ok launched");
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (svc.equals("save")) {
      // "image|<path>|<name>|<mime>" or "file|<path>|<name>|<mime>": copies a file the app already
      // has into the device's media store, so it appears in the gallery or Downloads and survives
      // the app. From API 29 nothing is written to a shared path directly; the media store owns it.
      String[] f = rest.split("\\|", 4);
      String path = f.length > 1 ? f[1] : "";
      String name = f.length > 2 ? f[2] : "";
      String mime = f.length > 3 ? f[3] : "";
      if (path.length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      try {
        Uri u = saveToMediaStore(path, name, mime);
        atomicWrite("chan_resp.txt", id + " ok " + u.toString());
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      return;
    }
    if (svc.equals("share_file")) {
      // "image|<path>|<name>|<mime>": saves it first, then shares the media store uri. The uri is
      // what other apps may read, so the app's private file never leaves its own directory.
      String[] f = rest.split("\\|", 4);
      String path = f.length > 1 ? f[1] : "";
      String name = f.length > 2 ? f[2] : "";
      String mime = f.length > 3 ? f[3] : "";
      if (path.length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      final String m = mime.length() > 0 ? mime : "application/octet-stream";
      runOnUiThread(() -> {
        try {
          final Uri u = saveToMediaStore(path, name, mime);
          Intent i = new Intent(Intent.ACTION_SEND);
          i.setType(m);
          i.putExtra(Intent.EXTRA_STREAM, u);
          i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
          startActivity(Intent.createChooser(i, null));
          evt("share", "file " + u);
          atomicWrite("chan_resp.txt", id + " ok shared " + u);
        } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
      });
      return;
    }
    if (svc.equals("rec")) {
      // "start|<path>|<max_ms>" | "stop". Records AAC into an .m4a in the app's own directory.
      // RECORD_AUDIO is a runtime permission: without it this answers error perm_denied, and the
      // app asks for it with perm_request("mic").
      String[] f = rest.split("\\|", 3);
      String cmd = f[0].trim();
      runOnUiThread(() -> {
        String out;
        try {
          if (cmd.equals("stop")) {
            if (recorder == null) { atomicWrite("chan_resp.txt", id + " error not_recording"); return; }
            String done = recPath;
            try { recorder.stop(); } catch (Throwable t) { }
            try { recorder.release(); } catch (Throwable t) { }
            recorder = null;
            long n = -1;
            try { n = new File(done).length(); } catch (Throwable t) { }
            out = id + " ok stopped " + n;
          } else if (cmd.equals("start")) {
            if (checkSelfPermission("android.permission.RECORD_AUDIO") != PackageManager.PERMISSION_GRANTED) {
              atomicWrite("chan_resp.txt", id + " error perm_denied");
              return;
            }
            if (recorder != null) { atomicWrite("chan_resp.txt", id + " error busy"); return; }
            // The program names the file the way the language does - "rec.m4a" or "files/rec.m4a" -
            // and both mean this app's files directory. Handing the relative name straight to
            // MediaRecorder resolved it against the process working directory, "/", and the device
            // answered FileNotFoundException "files/rec.m4a: open failed: ENOENT". Recs.resolve
            // makes it absolute; the directory is created and then checked, so a bad name answers
            // bad_path instead of throwing out of the recorder.
            String path = Recs.resolve(getFilesDir().getAbsolutePath(), f.length > 1 ? f[1] : "");
            if (path.length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
            String pathDir = Recs.parentOf(path);
            if (pathDir.length() > 0) { try { new File(pathDir).mkdirs(); } catch (Throwable t) { } }
            File pathParent = new File(path).getParentFile();
            if (pathParent == null || !pathParent.isDirectory()) {
              atomicWrite("chan_resp.txt", id + " error bad_path " + path);
              return;
            }
            long max = 60000;
            if (f.length > 2) { try { max = Long.parseLong(f[2].trim()); } catch (Throwable t) { } }
            MediaRecorder r;
            if (android.os.Build.VERSION.SDK_INT >= 31) r = new MediaRecorder(MainActivity.this);
            else r = new MediaRecorder();
            r.setAudioSource(MediaRecorder.AudioSource.MIC);
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            r.setAudioSamplingRate(44100);
            r.setAudioEncodingBitRate(96000);
            r.setOutputFile(path);
            r.prepare();
            r.start();
            recorder = r;
            recPath = path;
            final long cap = max;
            handler.postDelayed(() -> {
              if (recorder != null) {
                try { recorder.stop(); } catch (Throwable t) { }
                try { recorder.release(); } catch (Throwable t) { }
                recorder = null;
                Alarms.log(MainActivity.this, "rec auto-stop at " + cap + " ms");
              }
            }, max);
            out = id + " ok recording " + path;
          } else {
            out = id + " error bad_payload";
          }
        } catch (Throwable t) { out = id + " error " + reason(t); }
        atomicWrite("chan_resp.txt", out);
      });
      return;
    }
    if (svc.equals("toast")) {
      // A short message on screen, no permission and no notification. Empty text is refused rather
      // than showing an empty bubble.
      runOnUiThread(() -> {
        String out;
        try {
          if (rest.trim().length() == 0) { atomicWrite("chan_resp.txt", id + " error empty_text"); return; }
          android.widget.Toast.makeText(this, rest, android.widget.Toast.LENGTH_SHORT).show();
          out = id + " ok shown";
        } catch (Throwable t) { out = id + " error " + t.getClass().getName(); }
        atomicWrite("chan_resp.txt", out);
      });
      return;
    }
    if (svc.equals("battery")) {
      // The sticky battery broadcast carries everything, so nothing has to be registered and
      // nothing keeps running afterwards.
      try {
        Intent b = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (b == null) { atomicWrite("chan_resp.txt", id + " error no_battery"); return; }
        int level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        int status = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        int plugged = b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
        int pct = (level >= 0 && scale > 0) ? (level * 100) / scale : -1;
        boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL;
        String kind = plugged == BatteryManager.BATTERY_PLUGGED_AC ? "ac"
          : plugged == BatteryManager.BATTERY_PLUGGED_USB ? "usb"
          : plugged == BatteryManager.BATTERY_PLUGGED_WIRELESS ? "wireless" : "none";
        atomicWrite("chan_resp.txt", id + " ok level=" + pct + " charging=" + (charging ? "1" : "0") + " plugged=" + kind);
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("net")) {
      // Whether there is a network right now, what kind, and whether it is metered (a metered
      // connection is where an app should not download megabytes).
      try {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm == null) { atomicWrite("chan_resp.txt", id + " error no_net_service"); return; }
        NetworkInfo ni = cm.getActiveNetworkInfo();
        boolean connected = ni != null && ni.isConnected();
        String kind = "none";
        if (ni != null) {
          int t = ni.getType();
          kind = t == ConnectivityManager.TYPE_WIFI ? "wifi"
            : t == ConnectivityManager.TYPE_MOBILE ? "cell"
            : t == ConnectivityManager.TYPE_ETHERNET ? "ethernet" : ni.getTypeName();
        }
        boolean metered = false;
        try { metered = cm.isActiveNetworkMetered(); } catch (Throwable ignored) { }
        atomicWrite("chan_resp.txt", id + " ok connected=" + (connected ? "1" : "0") + " kind=" + kind + " metered=" + (metered ? "1" : "0"));
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("open")) {
      // "url|<https://...>" or "app|<package>". A url with no handler answers error no_handler
      // instead of looking like it opened.
      String[] f = rest.split("\\|", 2);
      String kind = f[0].trim();
      String what = f.length > 1 ? f[1].trim() : "";
      if (what.length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      try {
        Intent i = null;
        if (kind.equals("app")) i = getPackageManager().getLaunchIntentForPackage(what);
        else if (kind.equals("url")) i = new Intent(Intent.ACTION_VIEW, Uri.parse(what));
        else { atomicWrite("chan_resp.txt", id + " error bad_kind"); return; }
        if (i == null) { atomicWrite("chan_resp.txt", id + " error no_handler"); return; }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
        atomicWrite("chan_resp.txt", id + " ok opened");
      } catch (ActivityNotFoundException e) {
        atomicWrite("chan_resp.txt", id + " error no_handler");
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("app_icon")) {
      // "<pkg>|<dest>": writes the app's launcher icon as a PNG and answers "ok <path> <w> <h> <bytes>".
      // On a worker thread: PackageManager and the rasterise are disk and CPU work, and the program
      // is polling for the reply rather than waiting on the UI thread.
      svcAppIcon(id, rest);
      return;
    }
    if (svc.equals("app_icon_rgba")) {
      // "<pkg>|<dest>": the same icon as app_icon, written as raw RGBA8 pixels instead of a PNG, and
      // answering "ok <path> <w> <h> <bytes>". The Android surface can plot a pixel and cannot decode
      // a PNG, so this is the shape a program can actually draw with.
      svcAppIconRgba(id, rest);
      return;
    }
    if (svc.equals("apps_list")) {
      // "": every installed package, one line each in files/apps.txt, and a reply carrying the counts.
      svcAppsList(id, rest);
      return;
    }
    if (svc.equals("app_apk")) {
      // "<pkg>|<dest>": copies the installed package's own APK into the app's files directory and
      // answers "ok <path> <bytes>".
      svcAppApk(id, rest);
      return;
    }
    if (svc.equals("fsvc")) {
      // Foreground service control: "start|<title>|<body>" | "stop" | "state".
      // Without it the process is a background process and Android may kill it mid-work; with it
      // the system keeps it up and shows the notification that says so.
      String[] f = rest.split("\\|", 3);
      String cmd = f[0].trim();
      try {
        if (cmd.equals("state")) {
          atomicWrite("chan_resp.txt", id + " ok " + (WorkService.running ? "running" : "stopped"));
          return;
        }
        Intent si = new Intent(this, WorkService.class);
        if (cmd.equals("stop")) {
          si.setAction(WorkService.ACTION_STOP);
          startService(si);
          atomicWrite("chan_resp.txt", id + " ok stopped");
        } else if (cmd.equals("start")) {
          si.setAction(WorkService.ACTION_START);
          si.putExtra(WorkService.EXTRA_TITLE, f.length > 1 && f[1].length() > 0 ? f[1] : "Working");
          si.putExtra(WorkService.EXTRA_BODY, f.length > 2 ? f[2] : "");
          if (android.os.Build.VERSION.SDK_INT >= 26) startForegroundService(si); else startService(si);
          atomicWrite("chan_resp.txt", id + " ok started");
        } else {
          atomicWrite("chan_resp.txt", id + " error bad_payload");
        }
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("alarm_selftest")) {
      // Runs the fire path in-process with one or both paths switched off, so the fallbacks can be
      // proven instead of described. Modes: "normal" (both on), "denied" (no notification, as if
      // POST_NOTIFICATIONS were refused), "deaf" (no notification and no activity start, so only
      // the ringtone is left). It rings the stored alarm with that id and removes it, exactly like
      // a real fire: a self-test that leaves state behind would make the next check lie.
      String mode = rest.trim();
      if (mode.length() == 0) mode = "normal";
      boolean allowNotify = !mode.equals("denied") && !mode.equals("deaf");
      boolean allowStart = !mode.equals("deaf");
      try {
        String st = Alarms.fire(this, "selftest", allowNotify, allowStart);
        atomicWrite("chan_resp.txt", id + " ok " + mode + " " + st);
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("alarm_cancel")) {
      try {
        boolean had = Alarms.cancel(this, rest.trim());
        atomicWrite("chan_resp.txt", id + " ok " + (had ? "canceled" : "none"));
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("alarm_list")) {
      // "ok n=<n> <id>,<at_ms>,<future|past>;<id>,..." - what is stored right now, which is the
      // only way to see from outside that a restart re-armed anything.
      try {
        java.util.List<AlarmStore.A> list = AlarmStore.load(this);
        long now = System.currentTimeMillis();
        StringBuilder sb = new StringBuilder();
        sb.append("ok n=").append(list.size());
        for (int i = 0; i < list.size(); i++) {
          AlarmStore.A a = list.get(i);
          sb.append(i == 0 ? " " : ";").append(a.id).append(",").append(a.at).append(",").append(a.at > now ? "future" : "past");
        }
        atomicWrite("chan_resp.txt", id + " " + sb.toString());
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + t.getClass().getName()); }
      return;
    }
    if (svc.equals("sfx")) { handleSfx(id, rest); return; }
    if (svc.equals("permstate")) {
      // The state of one permission, without asking anything. Same decision as permreq, so the two
      // can never disagree: granted, denied, denied_permanently or not_declared.
      atomicWrite("chan_resp.txt", id + " ok " + permStateOf(rest.trim()));
      return;
    }
    if (svc.equals("permreq")) {
      // The one service that can put a dialog in front of the user. It answers with the same four
      // words permstate answers with, through the same decision, so a request cannot resolve to a
      // state the query would never report.
      String name = rest.trim();
      String full = permName(name);
      String now = permStateOf(name);
      if (now.equals(Perms.NOT_DECLARED) || now.equals(Perms.GRANTED)) {
        // Nothing to ask. A missing declaration is answered as such rather than shown as a dialog
        // that never appears and a denial the user never gave.
        atomicWrite("chan_resp.txt", id + " ok " + now);
        return;
      }
      if (full.equals("android.permission.MANAGE_EXTERNAL_STORAGE")) {
        // Special access, not a runtime permission: requestPermissions ignores it, so the old path
        // showed no dialog and never answered. The only screen that can grant it is Settings, and
        // the answer is read when the user comes back (onResume), which is where the event is sent.
        runOnUiThread(() -> {
          try {
            startActivity(new Intent("android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION",
                Uri.parse("package:" + getPackageName())));
          } catch (Throwable t) {
            try { startActivity(new Intent("android.settings.MANAGE_ALL_FILES_ACCESS_PERMISSION")); } catch (Throwable t2) { }
          }
        });
        pendingFilesPerm = true;
        atomicWrite("chan_resp.txt", id + " ok " + now);
        return;
      }
      if (full.equals("android.permission.SCHEDULE_EXACT_ALARM")) {
        // Same shape: special access, granted only from Settings, answered by the event when the
        // user comes back rather than by a dialog.
        runOnUiThread(() -> {
          try {
            Intent i = new Intent("android.settings.REQUEST_SCHEDULE_EXACT_ALARM", Uri.parse("package:" + getPackageName()));
            startActivity(i);
          } catch (Throwable t) {
            try { startActivity(new Intent("android.settings.REQUEST_SCHEDULE_EXACT_ALARM")); } catch (Throwable t2) { }
          }
        });
        pendingAlarmPerm = true;
        atomicWrite("chan_resp.txt", id + " ok " + now);
        return;
      }
      // A runtime permission, which is where a dialog is asked for. The reply is written when the
      // user answers, because that answer is what the request means; until then the program waits,
      // exactly as it waits for a camera to open.
      if (pendingPermId != null) { atomicWrite("chan_resp.txt", id + " error busy"); return; }
      permMarkAsked(full);
      pendingPermId = id;
      pendingPermName = name;
      runOnUiThread(() -> requestPermissions(new String[]{ full }, 771));
      return;
    }
    // The dynamic bridge. Bridge.handle never throws and never returns an empty answer: it is
    // either "ok <value>" or "error <code> <detail>", and a batch answer is one line per op.
    // The capabilities added on 6 December. Each has its own method above; none of them touches the
    // services that were here before, so a program that only uses those sees exactly the same replies.
    if (svc.equals("loc")) { svcLoc(id, rest); return; }
    if (svc.equals("video")) { svcVideo(id, rest); return; }
    if (svc.equals("tts")) { svcTts(id, rest); return; }
    if (svc.equals("contacts")) { svcContacts(id, rest); return; }
    if (svc.equals("sms")) { svcSms(id, rest); return; }
    if (svc.equals("biokey")) { svcBiokey(id, rest); return; }
    if (svc.equals("shortcut")) { svcShortcut(id, rest); return; }
    if (svc.equals("widget")) { svcWidget(id, rest); return; }
    if (svc.equals("version")) {
      // Which wrapper is on this device, and which services it has. A device run that talks to a
      // different build answers every question plausibly and proves nothing: this is the first
      // thing the device script asks, so a wrong build fails once, at the top, by name.
      atomicWrite("chan_resp.txt", id + " ok api=" + android.os.Build.VERSION.SDK_INT
          + " apk=" + apkSha256() + " " + SERVICES);
      return;
    }
    if (svc.equals("work_enqueue")) {
      String[] f = rest.split("\\|", 2);
      if (f.length < 1 || f[0].trim().length() == 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      long delay = f.length > 1 ? parseLongOr(f[1].trim(), 0) : 0;
      atomicWrite("chan_resp.txt", id + " " + Work.enqueue(this, f[0].trim(), delay));
      return;
    }
    if (svc.equals("work_periodic")) {
      String[] f = rest.split("\\|", 2);
      if (f.length < 2) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      atomicWrite("chan_resp.txt", id + " " + Work.periodic(this, f[0].trim(), parseLongOr(f[1].trim(), 0)));
      return;
    }
    if (svc.equals("work_cancel")) {
      atomicWrite("chan_resp.txt", id + " " + Work.cancel(this, rest.trim()));
      return;
    }
    if (svc.equals("work_list")) {
      atomicWrite("chan_resp.txt", id + " ok " + Work.list(this));
      return;
    }
    if (svc.equals("finish")) {
      // How the router closes the app when its own stack is empty.
      runOnUiThread(this::finish);
      atomicWrite("chan_resp.txt", id + " ok");
      return;
    }
    if (svc.equals("back_take")) {
      // "on" | "off": whether a back press is delivered to the program as an event instead of
      // closing the app. The file is the whole state, so a router and the Activity cannot disagree.
      boolean on = rest.trim().equals("on");
      writeFile("back_handled.txt", on ? "1" : "");
      atomicWrite("chan_resp.txt", id + (on ? " ok on" : " ok off"));
      return;
    }
    if (svc.equals("reflect")) { atomicWrite("chan_resp.txt", id + " " + Bridge.handle(rest)); return; }
    atomicWrite("chan_resp.txt", id + " error unknown_service");
  }

  @Override protected void onActivityResult(int code, int rc, Intent data) {
    if (code == 773) {
      // The camera app has finished. Copy what it wrote into the app's own directory, then drop the
      // pending media entry so the gallery does not keep a second copy of a photo the app owns.
      final Uri u = captureUri;
      final String dest = capturePath;
      captureUri = null;
      capturePath = "";
      if (rc != RESULT_OK || u == null) {
        if (u != null) try { getContentResolver().delete(u, null, null); } catch (Throwable ignored) { }
        evt("cam", "canceled");
        return;
      }
      new Thread(() -> {
        try {
          InputStream in = getContentResolver().openInputStream(u);
          OutputStream os = new java.io.FileOutputStream(new File(dest));
          byte[] buf = new byte[65536];
          int n;
          long total = 0;
          while ((n = in.read(buf)) > 0) { os.write(buf, 0, n); total += n; }
          in.close();
          os.close();
          try { getContentResolver().delete(u, null, null); } catch (Throwable ignored) { }
          Alarms.log(MainActivity.this, "camcap " + dest + " bytes=" + total);
          evt("cam", dest + " " + total);
        } catch (Throwable t) { evt("cam", "failed " + reason(t)); }
      }, "ruu-cam").start();
      return;
    }
    if (code == 774) {
      final String src = docPath;
      docPath = "";
      if (rc != RESULT_OK || data == null || data.getData() == null) { evt("saved", "canceled"); return; }
      // The bytes are copied off the UI thread, so a gigabyte to a cloud provider does not freeze
      // the screen, and the answer arrives as an event like every other picker answer.
      final Uri dest = data.getData();
      new Thread(() -> {
        long total = 0;
        try {
          java.io.InputStream in = new java.io.FileInputStream(src);
          try {
            OutputStream os = getContentResolver().openOutputStream(dest, "wt");
            if (os == null) throw new java.io.IOException("no stream for " + dest);
            try {
              byte[] buf = new byte[65536];
              int n;
              while ((n = in.read(buf)) > 0) { os.write(buf, 0, n); total += n; }
              os.flush();
            } finally { os.close(); }
          } finally { in.close(); }
          evt("saved", dest.toString());
          Alarms.log(MainActivity.this, "saved " + dest + " bytes=" + total);
        } catch (Throwable t) { evt("saved", "failed " + reason(t)); }
      }, "ruu-save").start();
      return;
    }
    if (code == 772) {
      if (rc != RESULT_OK || data == null || data.getData() == null) { evt("pick", "canceled"); return; }
      // The uri is a grant to read bytes, not a path, and Ruu reads files by path. Copy it into the
      // app's own storage off the UI thread and answer with the real path and the size, so an
      // ordinary Ruu file read works on it long after this Activity's grant would have lapsed.
      final Uri u = data.getData();
      new Thread(() -> {
        try { evt("pick", Picked.copy(MainActivity.this, u)); }
        catch (Throwable t) { evt("pick", "failed " + reason(t)); }
      }, "ruu-pick").start();
    }
  }

  @Override public void onBackPressed() {
    // The program takes back when it wants it: files/back_handled.txt with anything in it means the
    // press arrives as an event and the app stays open. Otherwise back closes the app exactly as it
    // always has, so a program that never asks for back sees no change at all.
    String h = null;
    try { h = readFile("back_handled.txt"); } catch (Throwable t) { }
    if (h != null && h.trim().length() > 0) {
      // The program reads the count from files/back.txt on its own loop. No event line: chan_evt.txt
      // has one cursor and touch::poll() drains it, so a second reader would race it.
      backCount += 1;
      atomicWrite("back.txt", "" + backCount);
      return;
    }
    super.onBackPressed();
  }

  @Override protected void onNewIntent(Intent it) {
    super.onNewIntent(it);
    setIntent(it);
    try {
      Uri u = it == null ? null : it.getData();
      // One line, "<seq> <uri>", seq starting at 1 for the cold start and going up: the program sees
      // a new link by the seq changing, and no event line races touch::poll() for the cursor.
      if (u != null) { linkSeq += 1; atomicWrite("link.txt", linkSeq + " " + u); }
    } catch (Throwable t) { }
    takeInbound(it);
    takeShortcut(it);
  }

  // What the wrapper itself wrote, per kind. A device run reported one pointer event and a count of
  // zero, which can only be an up or a cancel with no down before it; this file says whether the
  // wrapper ever sent a down, so "the app never got the gesture" and "the program never read it" stop
  // looking the same. Counted after the event line is appended, so the tally can never claim an
  // event the event file does not have.
  private int ptDown = 0, ptMove = 0, ptUp = 0, ptCancel = 0;

  // One line per pointer: "<down|up|move|cancel> <id> <x> <y>". Coordinates are the same surface
  // pixels the touch lines carry, so a program can mix the two without a second coordinate system.
  private void ptouch(String what, MotionEvent ev, int index) {
    try {
      evt("ptouch", what + " " + ev.getPointerId(index) + " " + (int) ev.getX(index) + " " + (int) ev.getY(index));
      if (what.equals("down")) ptDown++;
      else if (what.equals("move")) ptMove++;
      else if (what.equals("up")) ptUp++;
      else ptCancel++;
      atomicWrite("ptouch.txt", "down " + ptDown + " move " + ptMove + " up " + ptUp + " cancel " + ptCancel
          + " last " + what + " " + ev.getPointerId(index));
    } catch (Throwable t) { }
  }

  // The error a caller sees: the exception's simple name, plus the message when it has one, so a
  // failure names itself instead of saying "Exception".
  private long parseLongOr(String s, long dflt) {
    try { return Long.parseLong(s.trim()); } catch (Throwable t) { return dflt; }
  }

  // A camera destination is a name inside the app's own directory. "files/x" is what a program
  // sees from the Ruu side; anything with a separator or a ".." is refused rather than resolved,
  // so a typo cannot write outside the app.
  private String camDest(String raw) {
    String n = raw.trim();
    if (n.startsWith("files/")) n = n.substring(6);
    if (n.length() == 0 || n.indexOf('/') >= 0 || n.indexOf('\\') >= 0 || n.indexOf("..") >= 0) return "";
    return n;
  }

  // app_icon: "<pkg>|<dest>" -> "ok <path> <w> <h> <bytes>", or "error bad_payload" / "no_package" /
  // "no_icon" / "no_file".
  //
  // The icon is rasterised once per package into the wrapper's own cache (files/icons/<pkg>.png) and
  // copied to dest when the program asked for another path, so a list of sixty apps costs one
  // rasterise each instead of one per scroll. A package whose app was updated since its PNG was
  // written is rasterised again, and the cache is pruned after every write (AppIcon.evict). An empty
  // dest is the cache path itself, which is what a list should ask for: no copy, one file per app.
  private void svcAppIcon(final String id, String rest) {
    final String[] f = rest.split("\\|", 2);
    final String pkg = f[0].trim();
    final String destRaw = f.length > 1 ? f[1].trim() : "";
    if (!AppIcon.packageOk(pkg)) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
    final String destRel = destRaw.length() == 0 ? AppIcon.cachePath(pkg) : AppIcon.destPath(destRaw);
    if (destRel == null) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
    new Thread(() -> {
      String out;
      try { out = id + " " + iconReply(pkg, destRel); }
      catch (Throwable t) { out = id + " error " + reason(t); }
      atomicWrite("chan_resp.txt", out);
    }, "ruu-icon").start();
  }

  private void svcAppIconRgba(final String id, String rest) {
    final String[] f = rest.split("\\|", 2);
    final String pkg = f[0].trim();
    final String destRaw = f.length > 1 ? f[1].trim() : "";
    if (!AppIcon.packageOk(pkg)) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
    final String destRel = destRaw.length() == 0 ? AppIcon.cachePath(pkg) + ".rgba" : AppIcon.destPath(destRaw);
    if (destRel == null) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
    new Thread(() -> {
      String out;
      try { out = id + " " + iconRgbaReply(pkg, destRel); }
      catch (Throwable t) { out = id + " error " + reason(t); }
      atomicWrite("chan_resp.txt", out);
    }, "ruu-icon-rgba").start();
  }

  // No cache for the pixels: a PNG on disk is worth keeping and a raw buffer is not, and the drawable
  // has to be read anyway to know the size. One render, one file, the numbers back to the caller.
  private String iconRgbaReply(String pkg, String destRel) {
    File out = appFile(destRel);
    int[] wh = new int[2];
    String why = AppIcons.writeRgba(getPackageManager(), pkg, out, wh);
    if (why != null) { evt("icon", pkg + " " + why); return "error " + why; }
    return AppIcon.reply(destRel, wh[0], wh[1], out.length());
  }

  private String iconReply(String pkg, String destRel) {
    PackageManager pm = getPackageManager();
    long updated;
    try {
      updated = pm.getPackageInfo(pkg, 0).lastUpdateTime;
    } catch (Throwable t) {
      return "error no_package";
    }
    File cache = appFile(AppIcon.cachePath(pkg));
    if (!(cache.isFile() && AppIcon.cacheFresh(cache.length(), cache.lastModified(), updated))) {
      String why = AppIcons.write(pm, pkg, cache);
      if (why != null) { evt("icon", pkg + " " + why); return "error " + why; }
      pruneIcons(cache.getName());
    }
    File out = appFile(destRel);
    if (!out.getAbsolutePath().equals(cache.getAbsolutePath())) {
      if (!copyFile(cache, out)) { evt("icon", pkg + " copy_failed"); return "error no_file"; }
    }
    long bytes = out.length();
    int[] wh = AppIcon.pngSize(headOf(out));
    if (wh == null) { evt("icon", pkg + " bad_png"); return "error no_icon"; }
    return AppIcon.reply(destRel, wh[0], wh[1], bytes);
  }

  // The icon cache is bounded in files and bytes (AppIcon.MAX_FILES / MAX_BYTES), oldest first. The
  // file just written is never in the answer: the caller is about to be told its path.
  private void pruneIcons(String keep) {
    File[] all = appFile(AppIcon.CACHE_DIR).listFiles();
    if (all == null || all.length == 0) return;
    String[] names = new String[all.length];
    long[] sizes = new long[all.length];
    long[] mtimes = new long[all.length];
    for (int i = 0; i < all.length; i++) {
      names[i] = all[i].getName();
      sizes[i] = all[i].length();
      mtimes[i] = all[i].lastModified();
    }
    String[] drop = AppIcon.evict(names, sizes, mtimes, keep);
    for (int i = 0; i < drop.length; i++) new File(appFile(AppIcon.CACHE_DIR), drop[i]).delete();
  }

  private boolean copyFile(File src, File dst) {
    java.io.FileInputStream in = null;
    java.io.FileOutputStream out = null;
    try {
      File parent = dst.getParentFile();
      if (parent != null && !parent.isDirectory()) parent.mkdirs();
      in = new java.io.FileInputStream(src);
      out = new java.io.FileOutputStream(dst);
      byte[] buf = new byte[16384];
      int got;
      while ((got = in.read(buf)) > 0) out.write(buf, 0, got);
      out.flush();
      return true;
    } catch (Throwable t) {
      return false;
    } finally {
      if (in != null) { try { in.close(); } catch (Throwable ignored) { } }
      if (out != null) { try { out.close(); } catch (Throwable ignored) { } }
    }
  }

  // The first bytes of a PNG: the signature and the IHDR, which carries the pixel size. Read from the
  // file rather than remembered, so a cache hit answers with the size of the PNG really on disk.
  private byte[] headOf(File f) {
    if (!f.isFile()) return null;
    java.io.FileInputStream in = null;
    try {
      in = new java.io.FileInputStream(f);
      byte[] head = new byte[32];
      int off = 0;
      int got;
      while (off < head.length && (got = in.read(head, off, head.length - off)) > 0) off += got;
      return off < 24 ? null : head;
    } catch (Throwable t) {
      return null;
    } finally {
      if (in != null) { try { in.close(); } catch (Throwable ignored) { } }
    }
  }

  // apps_list: "" -> "ok n=<rows> total=<total>", with one line per installed package in
  // files/apps.txt (AppList.java says why a file and not the reply line).
  //
  // One PackageManager call for the whole list. The per-app path through the bridge cost three
  // exchanges per package, and a phone with 719 packages paid 2157 of them before a list could be
  // drawn. The size is the APK file's own length rather than a second query, and the label comes from
  // the application info already in hand. The work runs on its own thread, so a slow package database
  // delays this reply instead of the app's frame.
  private void svcAppsList(final String id, String rest) {
    // The payload is the index to start at: "" or "0" is the first page. A page is one scan of the
    // package list, so a program that needs everything past the row cap pays one more scan rather than
    // being told to give up.
    final int from;
    String arg = rest.trim();
    if (arg.length() == 0) {
      from = 0;
    } else {
      int parsed;
      try { parsed = Integer.parseInt(arg); } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      if (parsed < 0) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
      from = parsed;
    }
    new Thread(() -> {
      try {
        PackageManager pm = getPackageManager();
        java.util.List<android.content.pm.PackageInfo> all = pm.getInstalledPackages(0);
        java.util.Collections.sort(all, new java.util.Comparator<android.content.pm.PackageInfo>() {
          public int compare(android.content.pm.PackageInfo a, android.content.pm.PackageInfo b) {
            String x = a == null || a.packageName == null ? "" : a.packageName;
            String y = b == null || b.packageName == null ? "" : b.packageName;
            return x.compareTo(y);
          }
        });
        int total = all.size();
        java.util.List<String[]> rows = new java.util.ArrayList<String[]>(total);
        for (int i = from; i < total; i++) {
          android.content.pm.PackageInfo pi = all.get(i);
          if (pi == null || pi.packageName == null || pi.applicationInfo == null) continue;
          android.content.pm.ApplicationInfo ai = pi.applicationInfo;
          String label;
          try {
            CharSequence cs = ai.loadLabel(pm);
            label = cs == null ? pi.packageName : cs.toString();
          } catch (Throwable t) { label = pi.packageName; }
          String src = ai.sourceDir == null ? "" : ai.sourceDir;
          long bytes = 0;
          try { if (src.length() > 0) bytes = new File(src).length(); } catch (Throwable t) { bytes = 0; }
          long versionCode = 0;
          try {
            versionCode = android.os.Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : (long) pi.versionCode;
          } catch (Throwable t) { versionCode = 0; }
          rows.add(new String[] {
            pi.packageName,
            label,
            src,
            Long.toString(bytes),
            pi.versionName == null ? "" : pi.versionName,
            Long.toString(versionCode),
            Integer.toString(ai.targetSdkVersion),
            Long.toString(pi.firstInstallTime),
            (ai.flags & android.content.pm.ApplicationInfo.FLAG_SYSTEM) != 0 ? "1" : "0"
          });
        }
        String text = AppList.file(rows, total);
        int wrote = AppList.count(text);
        atomicWrite("apps.txt", text);
        atomicWrite("chan_resp.txt", id + " " + AppList.reply(wrote, total, from, from + wrote));
        evt("apps", from + " " + wrote + " " + total);
      } catch (Throwable t) { atomicWrite("chan_resp.txt", id + " error " + reason(t)); }
    }, "ruu-apps").start();
  }

  // app_apk: "<pkg>|<dest>" -> "ok <path> <bytes>", or "error bad_payload" / "no_package" /
  // "no_file" / "too_big <bytes>".
  //
  // The one link the extractor chain was missing: the package manager knows the APK path, and a
  // program needs a copy it can share or save. An empty dest is apks/<pkg>.apk. The copy is made to a
  // temporary name and renamed, so a program that polls the destination never sees half an APK, and it
  // runs on its own thread because a 60 MB copy is not a frame's work. Split APKs are not copied: the
  // base APK is what an extractor shows and shares.
  private void svcAppApk(final String id, String rest) {
    final String[] f = rest.split("\\|", 2);
    final String pkg = f[0].trim();
    final String destRaw = f.length > 1 ? f[1].trim() : "";
    if (!AppIcon.packageOk(pkg)) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
    final String destRel = destRaw.length() == 0 ? AppApk.defaultDest(pkg) : AppIcon.destPath(destRaw);
    if (destRel == null) { atomicWrite("chan_resp.txt", id + " error bad_payload"); return; }
    new Thread(() -> {
      String out;
      try { out = id + " " + apkReply(pkg, destRel); }
      catch (Throwable t) { out = id + " error " + reason(t); }
      atomicWrite("chan_resp.txt", out);
    }, "ruu-apk").start();
  }

  private String apkReply(String pkg, String destRel) {
    File src;
    try {
      android.content.pm.ApplicationInfo ai = getPackageManager().getApplicationInfo(pkg, 0);
      if (ai == null || ai.sourceDir == null || ai.sourceDir.length() == 0) return "error no_package";
      src = new File(ai.sourceDir);
    } catch (Throwable t) { return "error no_package"; }
    if (!src.isFile()) return "error no_file";
    long size = src.length();
    if (size > AppApk.MAX_BYTES) { evt("apk", pkg + " too_big"); return "error too_big " + AppApk.MAX_BYTES; }
    File out = appFile(destRel);
    if (!copyFile(src, out)) { evt("apk", pkg + " copy_failed"); return "error no_file"; }
    long wrote = out.length();
    evt("apk", pkg + " " + wrote);
    return AppApk.reply(destRel, wrote);
  }

  private String reason(Throwable t) {
    String m = t.getMessage();
    String n = t.getClass().getSimpleName();
    return m == null || m.length() == 0 ? n : n + " " + m;
  }

  private String guessMime(String name) {
    String l = name.toLowerCase();
    if (l.endsWith(".png")) return "image/png";
    if (l.endsWith(".jpg") || l.endsWith(".jpeg")) return "image/jpeg";
    if (l.endsWith(".webp")) return "image/webp";
    if (l.endsWith(".m4a") || l.endsWith(".aac")) return "audio/mp4";
    if (l.endsWith(".txt")) return "text/plain";
    if (l.endsWith(".json")) return "application/json";
    return "application/octet-stream";
  }

  // Copies a file into the device's media store and returns its content uri. From API 29 the media
  // store owns shared storage, so this needs no permission at all; below 29 there is no way to do
  // it without WRITE_EXTERNAL_STORAGE, so it refuses with a name instead of pretending.
  private Uri saveToMediaStore(String path, String name, String mime) throws Exception {
    if (android.os.Build.VERSION.SDK_INT < 29) throw new IllegalStateException("needs_api29");
    File src = new File(path);
    if (!src.isFile()) throw new IllegalStateException("no_file " + path);
    String nm = name.length() > 0 ? name : src.getName();
    String mt = mime.length() > 0 ? mime : guessMime(nm);
    boolean image = mt.startsWith("image/");
    Uri coll = image ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI : MediaStore.Downloads.EXTERNAL_CONTENT_URI;
    String rel = (image ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_DOWNLOADS) + "/Ruu";
    ContentValues v = new ContentValues();
    v.put(MediaStore.MediaColumns.DISPLAY_NAME, nm);
    v.put(MediaStore.MediaColumns.MIME_TYPE, mt);
    v.put(MediaStore.MediaColumns.RELATIVE_PATH, rel);
    v.put(MediaStore.MediaColumns.IS_PENDING, 1);
    Uri item = getContentResolver().insert(coll, v);
    if (item == null) throw new IllegalStateException("insert_failed");
    InputStream in = null;
    OutputStream os = null;
    try {
      in = new java.io.FileInputStream(src);
      os = getContentResolver().openOutputStream(item);
      if (os == null) throw new IllegalStateException("no_stream");
      byte[] buf = new byte[65536];
      int n;
      while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
    } finally {
      try { if (in != null) in.close(); } catch (Throwable ignored) { }
      try { if (os != null) os.close(); } catch (Throwable ignored) { }
    }
    ContentValues done = new ContentValues();
    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
    getContentResolver().update(item, done, null, null);
    Alarms.log(this, "save " + nm + " -> " + item);
    return item;
  }

  private void writeFile(String name, String s) {
    try {
      FileWriter w = new FileWriter(new File(dir, name));
      w.write(s);
      w.close();
    } catch (Throwable ignored) { }
  }

  private String readFile(String name) {
    try {
      java.io.FileReader r = new java.io.FileReader(new File(dir, name));
      StringBuilder sb = new StringBuilder();
      char[] buf = new char[256];
      int n;
      while ((n = r.read(buf)) > 0) sb.append(buf, 0, n);
      r.close();
      return sb.toString();
    } catch (Throwable ignored) { return ""; }
  }

  private String permName(String name) {
    if (name.equals("camera")) return "android.permission.CAMERA";
    if (name.equals("files") || name.equals("all_files")) return "android.permission.MANAGE_EXTERNAL_STORAGE";
    if (name.equals("location")) return "android.permission.ACCESS_FINE_LOCATION";
    if (name.equals("location_coarse")) return "android.permission.ACCESS_COARSE_LOCATION";
    if (name.equals("notify")) return "android.permission.POST_NOTIFICATIONS";
    if (name.equals("mic")) return "android.permission.RECORD_AUDIO";
    if (name.equals("alarm")) return "android.permission.SCHEDULE_EXACT_ALARM";
    if (name.equals("photos")) return "android.permission.READ_MEDIA_IMAGES";
    if (name.equals("audio")) return "android.permission.READ_MEDIA_AUDIO";
    if (name.equals("video")) return "android.permission.READ_MEDIA_VIDEO";
    if (name.equals("contacts")) return "android.permission.READ_CONTACTS";
    if (name.equals("bluetooth")) return "android.permission.BLUETOOTH_CONNECT";
    // A full android.permission.* name is the platform's own, and passes through unchanged: a
    // program is never limited to the short names above.
    return name;
  }

  private String permShort(String full) {
    if (full.equals("android.permission.CAMERA")) return "camera";
    if (full.equals("android.permission.MANAGE_EXTERNAL_STORAGE")) return "files";
    if (full.equals("android.permission.ACCESS_FINE_LOCATION")) return "location";
    if (full.equals("android.permission.ACCESS_COARSE_LOCATION")) return "location_coarse";
    if (full.equals("android.permission.POST_NOTIFICATIONS")) return "notify";
    if (full.equals("android.permission.RECORD_AUDIO")) return "mic";
    if (full.equals("android.permission.SCHEDULE_EXACT_ALARM")) return "alarm";
    if (full.equals("android.permission.READ_MEDIA_IMAGES")) return "photos";
    if (full.equals("android.permission.READ_MEDIA_AUDIO")) return "audio";
    if (full.equals("android.permission.READ_MEDIA_VIDEO")) return "video";
    if (full.equals("android.permission.READ_CONTACTS")) return "contacts";
    if (full.equals("android.permission.BLUETOOTH_CONNECT")) return "bluetooth";
    return full;
  }

  private int permGranted(String name) {
    try {
      if (name.equals("all_files") || name.equals("files")) return Environment.isExternalStorageManager() ? 1 : 0;
      // "alarm" is not a runtime permission: from API 31 an exact alarm needs the SCHEDULE_EXACT_ALARM
      // special access, which the user grants in Settings. Asked here so the app can tell whether an
      // alarm will be exact instead of finding out when it rings late.
      if (name.equals("alarm")) return Alarms.exactAllowed(this) ? 1 : 0;
      return checkSelfPermission(permName(name)) == PackageManager.PERMISSION_GRANTED ? 1 : 0;
    } catch (Throwable t) { return 0; }
  }

  // Whether the app's manifest asks for a permission at all. PackageManager is the authority here:
  // a permission that is not in requestedPermissions can never be granted, and a request for it
  // shows no dialog, so answering "denied" would blame the user for a build that never asked.
  // Read once, at the first permission question, and never again: this is what the installed
  // package actually carries, and a build asset listing what the build meant to declare is a second
  // copy of that fact which can drift. Nothing we wrote is trusted over what the package says.
  private String[] declaredPerms = null;

  private boolean permDeclared(String full) {
    if (declaredPerms == null) {
      try {
        declaredPerms = getPackageManager().getPackageInfo(getPackageName(), PackageManager.GET_PERMISSIONS).requestedPermissions;
      } catch (Throwable t) { declaredPerms = new String[0]; }
      if (declaredPerms == null) declaredPerms = new String[0];
    }
    for (int i = 0; i < declaredPerms.length; i++) if (full.equals(declaredPerms[i])) return true;
    return false;
  }

  // The permissions this process has already put in front of the user. shouldShowRequestPermission
  // Rationale answers false both for "never asked" and for "don't ask again" and does not say
  // which, so the difference is remembered here, in a file so it survives a restart.
  private final java.util.Set<String> permAsked = new java.util.HashSet<String>();
  private boolean permAskedLoaded = false;

  private boolean permAsked(String full) {
    if (!permAskedLoaded) {
      permAskedLoaded = true;
      try {
        String t = readFile("perm_asked.txt");
        String[] lines = t.split("\n");
        for (int i = 0; i < lines.length; i++) {
          String one = lines[i].trim();
          if (one.length() > 0) permAsked.add(one);
        }
      } catch (Throwable ignored) { }
    }
    return permAsked.contains(full);
  }

  private void permMarkAsked(String full) {
    if (permAsked(full)) return;
    permAsked.add(full);
    StringBuilder sb = new StringBuilder();
    for (String p : permAsked) sb.append(p).append("\n");
    writeFile("perm_asked.txt", sb.toString());
  }

  // The four-word state of one permission, without asking anything. permstate and permreq both
  // answer through here, which is what makes them unable to disagree.
  private String permStateOf(String name) {
    try {
      String full = permName(name);
      boolean special = full.equals("android.permission.MANAGE_EXTERNAL_STORAGE")
          || full.equals("android.permission.SCHEDULE_EXACT_ALARM");
      boolean declared = permDeclared(full);
      boolean granted;
      if (full.equals("android.permission.MANAGE_EXTERNAL_STORAGE")) granted = Environment.isExternalStorageManager();
      else if (full.equals("android.permission.SCHEDULE_EXACT_ALARM")) granted = Alarms.exactAllowed(this);
      else granted = checkSelfPermission(full) == PackageManager.PERMISSION_GRANTED;
      boolean rationale = false;
      try { rationale = shouldShowRequestPermissionRationale(full); } catch (Throwable ignored) { }
      return Perms.state(declared, granted, special, rationale, permAsked(full));
    } catch (Throwable t) { return Perms.NOT_DECLARED; }
  }

  private void refreshPermState() {
    writeFile("perm_state.txt", "camera=" + permGranted("camera") + " files=" + permGranted("files") + " all_files=" + permGranted("all_files") + " notify=" + permGranted("notify") + " alarm=" + permGranted("alarm"));
  }

  @Override public void onRequestPermissionsResult(int code, String[] perms, int[] grants) {
    refreshPermState();
    // A request the dynamic bridge made answers by event id; anything else falls through to the
    // typed handling below, unchanged.
    // A bridge request answers by event id, with the platform's own reading of the answer: the
    // dialog comes back, or it does not. shouldShowRequestPermissionRationale is false after a
    // "don't ask again", and true while Android will still show the dialog.
    int state = 0;
    if (grants != null && grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) state = 1;
    else if (perms != null && perms.length > 0 && !shouldShowRequestPermissionRationale(perms[0])) state = -1;
    if (Bridge.onPermissionResult(code, state)) return;
    if (code == 771) {
      for (int i = 0; i < perms.length; i++) {
        // The word, not a digit: a program that cannot tell "denied" from "denied_permanently"
        // asks again forever, and the dialog never comes back.
        evt("perm", permShort(perms[i]) + " " + permStateOf(perms[i]));
      }
      if (pendingPermId != null) {
        atomicWrite("chan_resp.txt", pendingPermId + " ok " + permStateOf(pendingPermName));
        pendingPermId = null;
        pendingPermName = null;
      }
    }
  }

  @Override protected void onResume() {
    super.onResume();
    step("onResume");
    // Sound that was playing when the app went to the background continues from where it stopped.
    // The players are collected under the lock and started outside it, so a platform call never runs
    // while the sfx worker thread is waiting for the same lock.
    java.util.List<MediaPlayer> resumeSfx = new java.util.ArrayList<>();
    synchronized (sfxPlayers) {
      for (Integer h : sfxPausedByLifecycle) {
        MediaPlayer mp = sfxPlayers.get(h);
        if (mp != null) resumeSfx.add(mp);
      }
      sfxPausedByLifecycle.clear();
    }
    for (MediaPlayer mp : resumeSfx) { try { mp.start(); } catch (Throwable ignored) { } }
    refreshPermState();
    if (pendingFilesPerm) {
      // Back from the all-files Settings screen: the same event the runtime permissions send, so a
      // program does not have to care which kind of grant it asked for.
      pendingFilesPerm = false;
      evt("perm", "files " + permStateOf("files"));
    }
    if (pendingAlarmPerm) {
      pendingAlarmPerm = false;
      evt("perm", "alarm " + permStateOf("alarm"));
    }
    try {
      sm = (SensorManager) getSystemService(SENSOR_SERVICE);
      accel = sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
      if (accel == null) atomicWrite("accel.txt", "unavailable");
      else if (!sm.registerListener(accelListener, accel, SensorManager.SENSOR_DELAY_GAME)) atomicWrite("accel.txt", "unavailable register-failed");
    } catch (Throwable t) { atomicWrite("accel.txt", "unavailable " + t.getClass().getName()); }
  }

  @Override protected void onPause() {
    super.onPause();
    step("onPause");
    // Sound does not outlive the foreground. A loaded sound or music track pauses and resumes where
    // it stopped; a one-shot effect is released, because the moment it was played for is gone.
    java.util.List<Map.Entry<Integer, MediaPlayer>> allSfx = new java.util.ArrayList<>();
    synchronized (sfxPlayers) { allSfx.addAll(sfxPlayers.entrySet()); }
    for (Map.Entry<Integer, MediaPlayer> e : allSfx) {
      MediaPlayer mp = e.getValue();
      try {
        if (mp.isPlaying()) { mp.pause(); sfxPausedByLifecycle.add(e.getKey()); }
      } catch (Throwable ignored) { }
    }
    synchronized (sfxOnce) {
      for (MediaPlayer mp : sfxOnce) {
        try { if (mp.isPlaying()) mp.pause(); } catch (Throwable ignored) { }
        try { mp.release(); } catch (Throwable ignored) { }
      }
      sfxOnce.clear();
    }
    try { if (sm != null) sm.unregisterListener(accelListener); } catch (Throwable ignored) { }
    // A location watch stops with the foreground: a GPS listener behind another app is a battery
    // drain the user never asked for, and a program that wants fixes while it is away has work_periodic.
    locStopUpdates();
  }

  @Override public void onCreate(Bundle b) {
    super.onCreate(b);
    // A scheduled job asks this to tell "the program is already running" from "nothing is running".
    Work.appLive = true;
    // A screen first, built from the simplest widgets only, and every later step inside a catch:
    // a launch must never be a black flash back to the launcher with no reason left on it.
    traceView = new TextView(this);
    traceView.setTextSize(11);
    traceView.setTextColor(Color.WHITE);
    traceView.setBackgroundColor(Color.BLACK);
    traceView.setPadding(20, 20, 20, 20);
    traceView.setTextDirection(TextView.TEXT_DIRECTION_LTR);
    traceView.setText("Ruu wrapper 6 starting\n");
    try { setContentView(traceView); } catch (Throwable t) { }
    // The dynamic bridge posts a UI call here, so a program can reach a View without the Ruu
    // thread ever waiting on the UI thread. Bridge keeps no android import of its own: this is
    // the one place the wrapper tells it what the UI thread is.
    Bridge.attachHost(new Bridge.Host() {
      public void post(Runnable r) { runOnUiThread(r); }
      public void ask(String permission, int code) { requestPermissions(new String[]{ permission }, code); }
      public Object context() { return MainActivity.this; }
      public String permState(String permission) { return permStateOf(permission); }
    });
    try {
      init(b);
    } catch (Throwable t) {
      // Through appendLog too, not only note(): note() reaches the screen and nothing else, so
      // an init failure before the first step() left logcat and files/ silent and looked
      // exactly like an activity that never ran.
      appendLog("INIT FAILED: " + describe(t));
      note("INIT FAILED: " + describe(t));
      for (StackTraceElement el : t.getStackTrace()) { appendLog("  at " + el); note("  at " + el); }
      // And then fail the launch. A program started on a half-initialised wrapper - a log that never
      // started empty, a link that never arrived - runs and draws and looks alive while it is wrong, which
      // is exactly the shape that cost weeks. A dead launch with the trace above it is the cheaper failure.
      throw t instanceof RuntimeException ? (RuntimeException) t : new RuntimeException(t);
    }
  }

  private void note(String s) {
    try { traceView.setText(traceView.getText() + s + "\n"); } catch (Throwable ignored) { }
  }

  private void init(Bundle b) {
    launchAt = android.os.SystemClock.elapsedRealtime();
    pkgName = getPackageName();
    dir = getFilesDir();
    // An activity start is a new session: the event log starts empty, so nothing a previous session
    // wrote can be replayed into this one, and the program's byte cursor starts at the top of a short
    // file instead of the end of a long one. This ran in onCreate, where dir was still null, so every
    // launch logged "atomicWrite chan_evt.txt: no files directory yet (dir is null) - the write was
    // dropped" and the log never started empty. Run 48488295256 read eight lines from two previous
    // launches at its first poll, delivered the newest four as input events nobody sent ("masrofy tap
    // ms 283" at frame 1), and then ignored the real tap.
    atomicWrite("chan_evt.txt", "");
    // Both of these have to be in files/ before anything reads them and before the program's first
    // frame: the launch link so a cold start can read it with an ordinary file read, and back.txt so
    // the run starts at zero presses. They used to be written in onCreate, where dir was still null,
    // so the write went to a relative path and was dropped: a cold-start link never reached the
    // program, and back.txt only appeared later, once onBackPressed had run.
    atomicWrite("back.txt", "0");
    // When this activity started, on the clock the program reads back as CLOCK_BOOTTIME. The program
    // subtracts it from its first frame, so its start-up number covers the library load and every
    // millisecond before the first swap, and it does not trust /proc for a process the system may
    // have pre-forked minutes before it handed this app to it.
    atomicWrite("launch_at.txt", Long.toString(launchAt));
    try {
      Uri launch = getIntent() == null ? null : getIntent().getData();
      if (launch != null) { linkSeq = 1; atomicWrite("link.txt", "1 " + launch); }
    } catch (Throwable t) { appendLog("launch link: " + t.getClass().getSimpleName() + ": " + t.getMessage()); }
    // A share that started the app, and a shortcut that started the app: both are files, read here
    // so the program's first loop already sees them, for the same reason link.txt is written here.
    takeInbound(getIntent());
    takeShortcut(getIntent());
    // The uncaught handler goes in before anything else: whatever throws below has to reach the
    // next launch's screen, and an early death otherwise leaves no trace at all.
    final Thread.UncaughtExceptionHandler prevHandler = Thread.getDefaultUncaughtExceptionHandler();
    Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
      appendLog("CRASH in " + t.getName() + ": " + e.getClass().getName() + ": " + e.getMessage());
      for (StackTraceElement el : e.getStackTrace()) appendLog("  at " + el);
      if (prevHandler != null) prevHandler.uncaughtException(t, e);
    });
    // Everything the last run left is read now, before this run writes a single line, and then
    // cleared: the strip must describe the last run, never a mix of two. installedAt is the
    // time this APK was installed, so evidence from an older build can never be shown as if it
    // were this build's.
    prevSteps = readFile("steps.txt");
    prevLog = readFile("crashlog.txt");
    prevBeat = readFile("beat.txt");
    prevCrash = readFile("crash.txt");
    prevMark = readFile("running.txt");
    mark = new RunMarker(dir);
    try {
      android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
      installedAt = pi.lastUpdateTime;
      firstInstall = pi.firstInstallTime;
      versionCode = android.os.Build.VERSION.SDK_INT >= 28 ? (int) pi.getLongVersionCode() : pi.versionCode;
      versionName = String.valueOf(pi.versionName);
      // A marker written by a different build can never describe a run of this one. Identity
      // decides, never time: an emulator snapshot restores its clock hours behind real time, so a
      // stale marker's stamp can sit *after* this install's lastUpdateTime and a time test alone
      // reports the old build's run as this build's.
      mark.readPrevious(versionCode, versionName, firstInstall);
      prevMark = mark.previous();
      markDropped = mark.dropped();
    } catch (Throwable ignored) { }
    try { new File(dir, "steps.txt").delete(); } catch (Throwable ignored) { }
    try { new File(dir, "beat.txt").delete(); } catch (Throwable ignored) { }
    try { new File(dir, "crashlog.txt").delete(); } catch (Throwable ignored) { }
    try { new File(dir, "crash.txt").delete(); } catch (Throwable ignored) { }
    step("onCreate start");
    logConfig();
    // What the launcher actually delivered, in the app's own log: without this, "the extra did
    // not arrive" and "the extra arrived and was ignored" look identical from outside.
    try {
      android.content.Intent it0 = getIntent();
      String act = it0 == null ? "(none)" : String.valueOf(it0.getAction());
      String ex = it0 == null ? "(none)" : String.valueOf(it0.getExtras());
      String dat = it0 == null ? "(none)" : String.valueOf(it0.getData());
      step("intent action=" + act + " data=" + dat + " extras=" + ex);
    } catch (Throwable t) { step("intent unreadable: " + describe(t)); }
    note("run marker set, previous files read");
    // Set before anything native is loaded and cleared only by a clean stop, so a death at any
    // point, even one that leaves no crash file, is visible on the next launch. A write that
    // arrives after the clear is dropped, so a late write cannot put a marker back under a run
    // that has already ended cleanly.
    if (mark == null) mark = new RunMarker(dir);
    mark.write(versionCode, versionName, firstInstall, System.currentTimeMillis());
    try { android.system.Os.setenv("GFX_DIR", dir.getAbsolutePath(), true); } catch (Throwable ignored) { }
    final FrameLayout root = new FrameLayout(this);
    this.root = root;
    // The window's own background, and the reason the splash is not followed by a black screen: the
    // theme paints the launch screen with the splash colour (style/RuuSplash, windowBackground), and
    // Android removes the system splash the moment this window draws. So this window's first frame
    // has to be that same colour. It used to be black here, which is what the user saw while
    // Program.run() was still starting up.
    splashColor = resolveSplashColor();
    final int splashBg = splashColor != 0 ? splashColor : Color.BLACK;
    root.setBackgroundColor(splashBg);
    try {
      // Read the colour back off the drawable that was set. View.getSolidColor() cannot answer this:
      // its body is "return 0;", so the line below used to report #0 for a window that was already
      // the splash colour, and a test comparing the surface against that 0 failed on a value that
      // was never a measurement.
      android.graphics.drawable.Drawable bgDrawable = root.getBackground();
      int applied = bgDrawable instanceof android.graphics.drawable.ColorDrawable
          ? ((android.graphics.drawable.ColorDrawable) bgDrawable).getColor() : 0;
      android.util.Log.i("ruu", "splash: window background #" + Integer.toHexString(applied)
          + (splashColor != 0 ? " (the splash colour, not black)" : " (no splash declared: black)")
          + (applied == splashBg ? "" : " MISMATCH: set #" + Integer.toHexString(splashBg)
              + " and the view holds #" + Integer.toHexString(applied)));
    } catch (Throwable ignored) { }
    // Added before the surface view and the status view, so it sits above the SurfaceView (which is
    // inserted at index 0 later) and below the status text that reports progress over it.
    if (splashColor != 0) {
      splashCover = new View(this);
      splashCover.setBackgroundColor(splashColor);
      splashCover.setClickable(false);
      root.addView(splashCover, 0, new FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
      try {
        android.util.Log.i("ruu", "splash: launch cover up #" + Integer.toHexString(splashColor)
            + " over the surface before the program started");
      } catch (Throwable ignored) { }
    }
    final SurfaceView sv = new SurfaceView(this);
    this.sv = sv;
    sv.getHolder().addCallback(this);
    kb = new EditText(this);
    kb.setSingleLine(true);
    kb.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN);
    kb.setAlpha(0.01f);
    kb.addTextChangedListener(new TextWatcher() {
      public void beforeTextChanged(CharSequence a, int b, int c, int d) { }
      public void onTextChanged(CharSequence a, int b, int c, int d) { }
      public void afterTextChanged(Editable e) { kbWrite(e.toString(), false); }
    });
    kb.setOnEditorActionListener((v, a, ev) -> { kbWrite(kb.getText().toString(), true); return true; });
    root.addView(kb, new FrameLayout.LayoutParams(2, 2));
    statusView = new TextView(this);
    statusView.setTextSize(11);
    statusView.setTextColor(Color.WHITE);
    statusView.setBackgroundColor(0x99000000);
    statusView.setPadding(12, 12, 12, 12);
    statusView.setVisibility(View.GONE);
    statusView.setOnClickListener((v) -> statusView.setVisibility(View.GONE));
    root.addView(statusView, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT,
        android.view.Gravity.BOTTOM));
    // What the launch cover says while it is up and nothing has been drawn yet: the stage the app
    // reached and how long ago. Added after the status view, so it sits above the cover, at the top
    // where the status line at the bottom cannot collide with it.
    beatView = new TextView(this);
    beatView.setTextSize(11);
    beatView.setTextColor(Color.WHITE);
    beatView.setBackgroundColor(0x99000000);
    beatView.setPadding(12, 12, 12, 12);
    beatView.setVisibility(View.GONE);
    root.addView(beatView, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT,
        android.view.Gravity.TOP));
    setContentView(root);
    // Test hook, inert unless the launch intent carries the extra: suppress every inset dispatch for
    // N ms, which is what a ROM that reports nothing (or reports very late) looks like from inside
    // the wrapper. The point is to exercise the backstop that lets the app launch anyway, and then
    // to see the padding set once when the reports start.
    insBlackoutMs = intExtra("ruu_inset_blackout_ms");
    if (insBlackoutMs > 0) {
      insBlackoutUntil = android.os.SystemClock.elapsedRealtime() + insBlackoutMs;
      step("test hook: every inset dispatch is suppressed for " + insBlackoutMs + " ms");
      // The framework does not dispatch again by itself once the listener has answered, so the end of
      // the suppression has to ask for the insets the way any view would: requestApplyInsets.
      handler.postDelayed(() -> {
        step("test hook: the suppression ended; asking the window for its insets");
        if (root != null) root.requestApplyInsets();
      }, insBlackoutMs + 50);
    }
    setupInsets(root, sv);
    step("content view set");
    note("content view set");
    beat();
    if (libLoadError != null) showFatal("library load failed: " + libLoadError);
    else if (libLoadedFrom != null) step("loaded " + libLoadedFrom);
    // Every launch starts on the report screen with the program behind a tap. A fresh install
    // has no evidence files, so a gate that only appeared after a bad run never appeared at all.
    // The report itself is built on a background thread (it runs logcat and reads files) so the
    // screen is up and interactive before any of that work starts.
    // A stage can be started by an intent extra instead of a tap. The gate's buttons sit at the
    // bottom of a full-screen report whose height follows the last run's log, so a tap by y
    // coordinate is a guess about that height: a runner that tapped the report's text instead of
    // "3. Run the program" photographed an unchanged menu three times and reported nothing.
    // `am start ... --es ruu_mode program` cannot miss, whatever the layout is.
    final String auto = autoMode();
    if (auto == null) {
      note("showing the report screen");
      showReportGate("reading the previous run...");
    } else {
      note("autorun " + auto);
      step("autorun " + auto);
      forceStrip = gateRequested(); // the status strip is the gate build's diagnostic; a normal build shows only failures
      if (auto.equals("library")) startLibraryOnly();
      else if (auto.equals("surface")) startSurfaceOnly();
      else startProgram();
    }
    sv.setOnTouchListener((v, ev) -> {
      try {
        android.util.Log.i("ruu", "touch: surface got action=" + ev.getActionMasked()
            + " pointers=" + ev.getPointerCount());
      } catch (Throwable t) { }
      // The per-pointer lines come from Touches.plan, which is where the raw action is masked. The
      // switch below used to read the raw action too, and that is what a device run showed: the
      // second finger's down arrives as 0x0105 (pointer index in the high byte), so no case matched,
      // two pointers never arrived and one never lifted. plan() is a plain class so a JVM can check
      // the mapping without a phone.
      for (String line : Touches.plan(ev.getAction(), ev.getActionIndex(), ev.getPointerCount())) {
        int sp = line.indexOf(' ');
        ptouch(line.substring(0, sp), ev, Integer.parseInt(line.substring(sp + 1)));
      }
      switch (ev.getActionMasked()) {
        case MotionEvent.ACTION_DOWN:
          lastX = ev.getX(); lastY = ev.getY(); accX = 0; accY = 0; moved = false;
          if (vt == null) vt = VelocityTracker.obtain(); else vt.clear();
          vt.addMovement(ev);
          evt("touch", "down " + (int) ev.getX() + " " + (int) ev.getY());
          // ptouch: the same press, per pointer id, so a program can follow several fingers. The
          // touch lines above are untouched, byte for byte, for programs that already read them.
          longAt = ev.getEventTime();
          longFired = false;
          handler.postDelayed(longCheck, 500);
          break;
        case MotionEvent.ACTION_MOVE:
          accX += ev.getX() - lastX; accY += ev.getY() - lastY;
          lastX = ev.getX(); lastY = ev.getY();
          if (vt != null) vt.addMovement(ev);
          if (accX * accX + accY * accY >= 24 * 24) {
            drags++; moved = true;
            writeFile("req.txt", "drag " + drags + " " + (int) accX + " " + (int) accY + " " + v.getWidth() + " " + v.getHeight());
            accX = 0; accY = 0;
          }
          evt("touch", "move " + (int) ev.getX() + " " + (int) ev.getY());
          break;
        case MotionEvent.ACTION_UP:
          int vx = 0, vy = 0;
          if (vt != null) {
            vt.addMovement(ev);
            vt.computeCurrentVelocity(1000);
            vx = (int) vt.getXVelocity(); vy = (int) vt.getYVelocity();
            vt.recycle(); vt = null;
          }
          if (!moved) {
            taps++;
            writeFile("req.txt", "tap " + taps + " " + (int) ev.getX() + " " + (int) ev.getY() + " " + v.getWidth() + " " + v.getHeight());
          }
          evt("touch", "up " + (int) ev.getX() + " " + (int) ev.getY() + " " + vx + " " + vy);
          break;
        case MotionEvent.ACTION_CANCEL:
          if (vt != null) { vt.recycle(); vt = null; }
          evt("touch", "cancel 0 0");
          break;
      }
      return true;
    });
    startSfxQueue();
    startAllocSampler();
    startGcPulse();
    handler.postDelayed(new Runnable() {
      public void run() {
        // Each handler is caught on its own. A service that throws used to take the whole loop with
        // it: the app stayed on screen, answered nothing, and every later call timed out with no
        // trace of why. A crash now names itself in crashlog.txt and the loop keeps its beat.
        try { refreshPermState(); } catch (Throwable t) { handlerCrash("perm_state", t); }
        try { handleHttp(); } catch (Throwable t) { handlerCrash("http", t); }
        try { handleSnd(); } catch (Throwable t) { handlerCrash("snd", t); }
        try { handleKbd(); } catch (Throwable t) { handlerCrash("kbd", t); }
        try { handleChan(); } catch (Throwable t) { handlerCrash("chan", t); }
        handler.postDelayed(this, 150);
      }
    }, 400);
    step("onCreate end");
  }

  // Loading the native library is deliberately not part of onCreate. A launch that follows a
  // bad run shows its report first and loads nothing until Run is tapped, so neither a library
  // fault nor a program fault can take the report off the screen before it has been read.
  private void loadLibrary() {
    // Load the native library. System.loadLibrary is the supported path and works
    // because the manifest sets extractNativeLibs=true, so the installer unpacks
    // lib/<abi>/libprogram.so into the app's lib directory. If that fails, extract
    // the library from our own APK and load it by absolute path, and report both
    // failures with their causes so the screen names the real reason.
    try { new File(dir, "trap.txt").delete(); } catch (Throwable ignored) { }
    libStartAt = android.os.SystemClock.elapsedRealtime();
    // A test hook, off by default. The drive sets ruu_pad_before_load_ms to prove this window's START
    // boundary is where its label says it is: work inserted here must land in lib_ms and nowhere else.
    // Without it, four stamps that add up to the total prove only that no stamp is missing - a boundary
    // drawn in the wrong place moves time out of one segment into its neighbour and the sum is identical.
    final int padBefore = intExtra("ruu_pad_before_load_ms");
    if (padBefore > 0) { try { Thread.sleep(padBefore); } catch (Throwable ignored) { } }
    try {
      System.loadLibrary("program");
      libLoadedFrom = "installer lib dir";
    } catch (Throwable t) {
      StringBuilder sb = new StringBuilder("loadLibrary: " + describe(t));
      try {
        String abi = android.os.Build.SUPPORTED_ABIS.length > 0 ? android.os.Build.SUPPORTED_ABIS[0] : "arm64-v8a";
        java.util.zip.ZipFile zf = new java.util.zip.ZipFile(getApplicationInfo().sourceDir);
        java.util.zip.ZipEntry ze = zf.getEntry("lib/" + abi + "/libprogram.so");
        if (ze == null) ze = zf.getEntry("lib/arm64-v8a/libprogram.so");
        if (ze == null) throw new java.io.IOException("APK has no lib/" + abi + "/libprogram.so entry");
        File out = new File(dir, "libprogram.so");
        InputStream in = zf.getInputStream(ze);
        java.io.FileOutputStream fo = new java.io.FileOutputStream(out);
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) fo.write(buf, 0, n);
        fo.close(); in.close(); zf.close();
        System.load(out.getAbsolutePath());
        libLoadedFrom = out.getAbsolutePath() + " (" + out.length() + " bytes)";
      } catch (Throwable t2) {
        sb.append(" | extract+load: ").append(describe(t2));
        libLoadError = sb.toString();
      }
    }
    libEndAt = android.os.SystemClock.elapsedRealtime();
    // The same proof for this window's END boundary: work inserted after the load returns must land in
    // the segment after it (thread_ms), never in lib_ms.
    final int padAfter = intExtra("ruu_pad_after_load_ms");
    if (padAfter > 0) { try { Thread.sleep(padAfter); } catch (Throwable ignored) { } }
  }

  private void startLibraryOnly() {
    step("load-library: before");
    loadLibrary();
    if (libLoadError != null) { showFatal("library load failed: " + libLoadError); return; }
    step("load-library: after");
    showStatus("library loaded ok from " + libLoadedFrom + " (tap 2 to create the surface)");
  }

  private void startSurfaceOnly() {
    if (!started) {
      step("surface-only: before load");
      loadLibrary();
      if (libLoadError != null) { showFatal("library load failed: " + libLoadError); return; }
      started = true;
    }
    surfaceOnly = true;
    addSurfaceViewDeferred("surface-only: surface added, not starting the program");
  }

  private void startProgram() {
    if (started) return;
    started = true;
    step("start: loading library");
    loadLibrary();
    if (libLoadError != null) { showFatal("library load failed: " + libLoadError); return; }
    if (libLoadedFrom != null) step("loaded " + libLoadedFrom);
    final int holdMs = intExtra("ruu_hold_first_swap_ms");
    if (holdMs > 0) {
      try { Program.holdFirstSwap(holdMs); step("test hook: holding the first swap for " + holdMs + " ms"); }
      catch (Throwable t) { showFatal("holdFirstSwap failed: " + t); }
    }
    addSurfaceViewDeferred("start: surface added");
  }

  // Where a finger actually landed, against where the views are. Every touch is Android's own for the
  // gate's buttons, and the surface view reports coordinates in its own space, so a tap that has to
  // land above a button means the window, its insets or its origin differ from what was laid out.
  // The first few touches write raw screen coordinates, the root view's screen origin, and the
  // system-bar insets into steps.txt (shown in the report), so the offset is a measured number.
  private int inputLogged = 0;
  @Override public boolean dispatchTouchEvent(MotionEvent ev) {
    try {
      // Every event, on logcat under the tag "ruu", before any view sees it. A device run reported
      // that a two-finger gesture left no trace at all, and three cases looked identical: the events
      // never reached the window, they reached the window and not the surface, or they reached the
      // surface and the event file did not get them. This line separates the first from the others,
      // the listener's own line separates the second, and the event file the third.
      StringBuilder plan = new StringBuilder();
      for (String line : Touches.plan(ev.getAction(), ev.getActionIndex(), ev.getPointerCount())) {
        if (plan.length() > 0) plan.append(',');
        plan.append(line);
      }
      android.util.Log.i("ruu", "touch: window raw=" + ev.getAction() + " masked=" + ev.getActionMasked()
          + " pointers=" + ev.getPointerCount() + " index=" + ev.getActionIndex()
          + " plan=[" + plan + "]");
    } catch (Throwable ignored) { }
    try {
      if (ev.getActionMasked() == MotionEvent.ACTION_DOWN && inputLogged < 12 && root != null) {
        inputLogged++;
        int[] on = new int[2];
        root.getLocationOnScreen(on);
        int[] sw = new int[2];
        if (sv != null) sv.getLocationOnScreen(sw);
        String ins = "n/a";
        if (android.os.Build.VERSION.SDK_INT >= 23 && root.getRootWindowInsets() != null) {
          android.view.WindowInsets wi = root.getRootWindowInsets();
          ins = "top=" + wi.getSystemWindowInsetTop() + " bottom=" + wi.getSystemWindowInsetBottom();
        }
        step("input down raw=" + (int) ev.getRawX() + "," + (int) ev.getRawY() + " local=" + (int) ev.getX() + "," + (int) ev.getY()
          + " rootOnScreen=" + on[0] + "," + on[1] + " root=" + root.getWidth() + "x" + root.getHeight()
          + (sv != null ? " surfaceOnScreen=" + sw[0] + "," + sw[1] + " surface=" + sv.getWidth() + "x" + sv.getHeight() : "")
          + " insets " + ins);
      }
    } catch (Throwable ignored) { }
    return super.dispatchTouchEvent(ev);
  }

  // targetSdk 35 makes Android 15+ draw the window edge to edge: the decor no longer insets the
  // content, so the root view (and the surface in it) started under the status bar and the
  // navigation bar while the program thought (0,0) was the top-left of what the user sees. The
  // wrapper now applies the system-bar insets to the root as padding, so the surface IS the content
  // area and a coordinate drawn at is the coordinate received. On an older API the decor already
  // insets the content, the listener sees zero, and nothing is applied twice. A build made with
  // --full-bleed asks for the whole window instead: no padding, and the insets are published so the
  // program can keep its controls clear of the bars itself.
  private boolean fullBleed() {
    try { getAssets().open("ruu_fullbleed").close(); return true; } catch (Throwable t) { return false; }
  }

  // The window is edge to edge on Android 15+, so the wrapper has to put the surface inside the
  // system bars itself. Two things went wrong when it did that from every inset dispatch:
  //
  // 1. On a real window it is a loop. Applying the bottom inset makes the next dispatch report 0,
  //    applying 0 makes it report 66 again, and each of those re-pads the root, which resizes the
  //    SurfaceView and destroys and rebuilds its surface. Run 48462176229 logged 20 dispatches with
  //    the bottom inset alternating 66/0 and a surface torn down and rebuilt every one to two
  //    seconds. A surface rebuilt on a timer drops frames, burns battery, and on a build that cannot
  //    bring EGL up again after a hand-off it stops presenting altogether.
  // 2. It applied the FIRST value it was handed, which is not the settled one: the top inset arrives
  //    66 and then 136, and the bottom alternates. Run 48472367914 padded 0 at the bottom on the
  //    first instance and 66 on the recreated one, so the recreation moved the surface and cost a
  //    destroy and a create - which reset the presented-frame count after the program had drawn, put
  //    the beat back on the screen and made the launch cover look unreleased.
  //
  // So the padding is decided ONCE per instance, from the largest inset each side reports while the
  // window settles (350 ms after the first dispatch, 900 ms at the latest), and it is applied BEFORE
  // the SurfaceView is added, so the surface is created once at its final size. Every later dispatch
  // is counted and ignored. Rotation really does move the bars, so a configuration change re-latches.
  private void setupInsets(final FrameLayout root, final SurfaceView sv) {
    final boolean bleed = fullBleed();
    if (bleed) { insetApplied = true; }
    root.setOnApplyWindowInsetsListener((v, wi) -> {
      if (insBlackoutUntil > android.os.SystemClock.elapsedRealtime()) {
        if (insBlackoutSeen < 3) {
          insBlackoutSeen++;
          step("test hook: inset dispatch suppressed (as a window that reports nothing); " + insBlackoutSeen + " so far");
        }
        return wi;
      }
      int l, t, r, b;
      if (android.os.Build.VERSION.SDK_INT >= 30) {
        android.graphics.Insets in = wi.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout());
        l = in.left; t = in.top; r = in.right; b = in.bottom;
      } else {
        l = wi.getSystemWindowInsetLeft(); t = wi.getSystemWindowInsetTop();
        r = wi.getSystemWindowInsetRight(); b = wi.getSystemWindowInsetBottom();
      }
      insDispatch++;
      if (bleed) {
        insL = l; insT = t; insR = r; insB = b;
        if (insDispatch <= 40) step("insets dispatch #" + insDispatch + " l=" + l + " t=" + t + " r=" + r + " b=" + b + " (full bleed: not applied)");
        return wi;
      }
      if (!insetApplied) {
        if (l > insL) insL = l;
        if (t > insT) insT = t;
        if (r > insR) insR = r;
        if (b > insB) insB = b;
        long now = android.os.SystemClock.elapsedRealtime();
        if (insFirstAt == 0) insFirstAt = now;
        // The bottom bar is the inset that arrives late: run 48472367914 latched on the second
        // dispatch, when the window still reported b=0, so the first instance padded nothing at the
        // bottom and the recreated instance padded 66 - a difference that moved the surface.
        //
        // The first dispatch that carries a real inset starts a 250 ms timer and the latch happens
        // when it fires, whether or not anything else arrives. Waiting for a LATER dispatch that is
        // itself 250 ms old was the first version of this and it never became true on a healthy
        // emulator: the window sends two dispatches inside 50 ms and then nothing, so every launch
        // paid the full 1500 ms backstop and every Ruu app would have paid it. The backstop is for a
        // window that never reports at all, and it should stay rare.
        boolean realValue = insB > 0 || insT > 0;
        if (realValue && !insLatchScheduled) {
          insLatchScheduled = true;
          step("insets: the first report with a real inset arrived " + (now - insFirstAt) + " ms after the first dispatch; the padding is fixed "
            + INSET_SETTLE_MS + " ms from now unless a larger one arrives first");
          handler.postDelayed(() -> latchInsets("the first report carried a real inset"), INSET_SETTLE_MS);
        }
        if (insDispatch <= 40) step("insets dispatch #" + insDispatch + " l=" + l + " t=" + t + " r=" + r + " b=" + b
          + " (collecting: the largest of each side is applied once, before the surface exists)");
        return wi;
      }
      // The bars can arrive after the padding was fixed. Run 48500377498 fixed t=136 b=0 at 2628 ms and
      // the navigation bar's 66 arrived as dispatch #4 1.3 s later, which was ignored, so the content sat
      // 66 px under the bar for the rest of the run. A later dispatch may therefore GROW the padding, at
      // most twice: a smaller value is the re-pad loop the one-application rule exists to prevent
      // (applying the bottom inset makes the next dispatch report 0). Insets that change for the life of
      // the instance - the soft keyboard above all - are still not handled; that is its own change.
      if (insCorrections < 2 && (l > insAppliedL || t > insAppliedT || r > insAppliedR || b > insAppliedB)) {
        insCorrections++;
        insL = Math.max(insAppliedL, l); insT = Math.max(insAppliedT, t);
        insR = Math.max(insAppliedR, r); insB = Math.max(insAppliedB, b);
        if (root != null) root.setPadding(insL, insT, insR, insB);
        insAppliedL = insL; insAppliedT = insT; insAppliedR = insR; insAppliedB = insB;
        insAppliedCount++;
        step("insets applied #" + insAppliedCount + " l=" + insL + " t=" + insT + " r=" + insR + " b=" + insB
          + " (correction " + insCorrections + ": dispatch #" + insDispatch + " reported l=" + l + " t=" + t + " r=" + r + " b=" + b + ", larger than the padding had)");
        return wi;
      }
      if (l != insL || t != insT || r != insR || b != insB) {
        if (insDispatch <= 40) step("insets dispatch #" + insDispatch + " l=" + l + " t=" + t + " r=" + r + " b=" + b
          + " ignored: the padding was applied once per instance (l=" + insL + " t=" + insT + " r=" + insR + " b=" + insB + ")");
      } else if (insDispatch <= 40) {
        step("insets dispatch #" + insDispatch + " l=" + l + " t=" + t + " r=" + r + " b=" + b + " ignored: same as the padding already applied");
      }
      if (insDispatch % 25 == 0) step("insets: " + insDispatch + " dispatches, 1 applied");
      return wi;
    });
    sv.addOnLayoutChangeListener((v, a, b2, c, d, e, f, g, h) -> publishScreen(root, sv, bleed));
    root.requestApplyInsets();
    // A window that never dispatches an inset still has to show the surface.
    handler.postDelayed(() -> latchInsets(insDispatch == 0 ? "no inset dispatch arrived" : "the backstop timer"), INSET_FALLBACK_MS);
  }

  // Applies the padding once and lets the deferred surface be added. Called from the settle timer,
  // the fallback timer, or a configuration change; only the first call does anything.
  private void latchInsets(String why) {
    if (insetApplied) { addSurfaceIfPending(); return; }
    // An instance that is on its way out must not fix the padding: the cold start on Android builds a
    // second instance almost at once (run 48483523863: onCreate at 06:01:17.304 and 06:01:18.767), and
    // the first one's window never reported a bottom inset while the second's reported 66. Two instances
    // of one app disagreeing about the padding is how the surface ends up moving under the program, so
    // the one that is going away leaves it to the one that stays.
    if (isFinishing() || isDestroyed()) {
      step("insets: this instance is going away (finishing=" + isFinishing() + " destroyed=" + isDestroyed()
        + "); the padding is left to the instance that stays");
      return;
    }
    // The dispatches and the window can disagree, and the window is the thing. Run 48497322971: three
    // dispatches reported b=0, the padding was fixed at b=0, and dispatch #4 arrived 75 ms later with
    // b=66 and was ignored - the content sat 66 px under the navigation bar for the rest of the run.
    // On a window drawn edge to edge nothing else insets the content, so the larger of each side is
    // taken from the root's own insets before the padding is fixed. On a window the platform has already
    // fitted (the root shorter than the screen) those root insets describe that fitting and are not
    // padding, so they are not read: run 48495229798 was an API 30 window with root 1080x2063 on a
    // 1080x2340 screen reporting b=132, and padding it would have inset the content twice.
    if (insDispatch > 0 && edgeToEdge()) {
      int[] own = rootInsetsOrNull();
      if (own != null) {
        int nl = Math.max(insL, own[0]), nt = Math.max(insT, own[1]);
        int nr = Math.max(insR, own[2]), nb = Math.max(insB, own[3]);
        if (nl != insL || nt != insT || nr != insR || nb != insB) {
          step("insets: the window itself reports l=" + own[0] + " t=" + own[1] + " r=" + own[2] + " b=" + own[3]
            + " where the dispatches reported l=" + insL + " t=" + insT + " r=" + insR + " b=" + insB
            + "; the larger of each side is fixed, because the window is drawn edge to edge and nothing else insets it");
          insL = nl; insT = nt; insR = nr; insB = nb;
        }
      }
    }
    // A top inset alone is not enough to fix the padding: run 48479473055 latched 851 ms after
    // onCreate with b=0 because only the top had been reported, and the recreated instance of the
    // same app then reported 66 - a difference that moves the surface under the program. So a latch
    // with no bottom inset yet waits twice more, 250 ms each, before it accepts zero, which is still
    // well inside the backstop.
    if (insB == 0 && insDispatch > 0 && insLatchTries < 2) {
      insLatchTries++;
      step("insets: no bottom inset reported yet (" + (android.os.SystemClock.elapsedRealtime() - launchAt)
        + " ms after onCreate); waiting another " + INSET_SETTLE_MS + " ms for it before fixing the padding");
      handler.postDelayed(() -> latchInsets(why), INSET_SETTLE_MS);
      return;
    }
    if (insDispatch == 0) {
      // A window that never dispatches an inset at all. The surface still has to appear, so it is
      // added with no padding - the full window, which is what the app did before there was any
      // padding - and the latch stays open, so the first dispatch that ever arrives still sets the
      // padding once. Bounded and said out loud, because a ROM that reports nothing is exactly the
      // kind of thing this wrapper has to survive rather than wait for.
      step("insets: no inset dispatch arrived within " + INSET_FALLBACK_MS + " ms; the surface is created with no padding and the first dispatch that arrives will set it");
      addSurfaceIfPending();
      return;
    }
    insetApplied = true;
    if (root != null && (insL != insAppliedL || insT != insAppliedT || insR != insAppliedR || insB != insAppliedB)) {
      root.setPadding(insL, insT, insR, insB);
      insAppliedL = insL; insAppliedT = insT; insAppliedR = insR; insAppliedB = insB;
      insAppliedCount++;
      step("insets applied #" + insAppliedCount + " l=" + insL + " t=" + insT + " r=" + insR + " b=" + insB + " after " + insDispatch
        + " dispatches, " + (android.os.SystemClock.elapsedRealtime() - launchAt) + " ms after onCreate (" + why
        + "); every later dispatch is counted and ignored");
    } else {
      step("insets: the window reports the same padding as already applied (l=" + insL + " t=" + insT + " r=" + insR + " b=" + insB
        + ", " + why + "); the surface is not moved for it");
    }
    addSurfaceIfPending();
  }

  // The surface is added only once the padding is final, so it is created once at its final size
  // instead of being created full-window and rebuilt when the padding arrives.
  // Adds the surface now if the insets are settled, and otherwise holds it until they are: the
  // surface's size is the window minus the bars, so adding it before that is known means creating it
  // once at the wrong size and rebuilding it when the padding arrives.
  private void addSurfaceViewDeferred(String when) {
    if (insetApplied) {
      root.addView(sv, 0, new FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
      step(when);
      return;
    }
    surfacePending = true;
    step("start: the surface is held until the window's insets settle, so it is created once at its final size");
  }

  // True when the window is drawn edge to edge: the root is as tall as the display, so nothing has fitted
  // the content to the system bars. On an API 30 window the decor insets the root (1080x2063 on a
  // 1080x2340 screen, run 48495229798) and this is false.
  private boolean edgeToEdge() {
    try {
      if (root == null || root.getHeight() <= 0) return false;
      android.util.DisplayMetrics dm = new android.util.DisplayMetrics();
      getWindowManager().getDefaultDisplay().getRealMetrics(dm);
      return root.getHeight() >= dm.heightPixels;
    } catch (Throwable t) {
      return false;
    }
  }

  // The window's own system-bar insets, left, top, right, bottom, or null when it will not say yet.
  private int[] rootInsetsOrNull() {
    try {
      if (root == null) return null;
      android.view.WindowInsets wi = root.getRootWindowInsets();
      if (wi == null) return null;
      return new int[] { wi.getSystemWindowInsetLeft(), wi.getSystemWindowInsetTop(),
                         wi.getSystemWindowInsetRight(), wi.getSystemWindowInsetBottom() };
    } catch (Throwable t) {
      return null;
    }
  }

  private void addSurfaceIfPending() {
    if (!surfacePending) return;
    surfacePending = false;
    if (root == null || sv == null) return;
    root.addView(sv, 0, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    step("start: surface added after the insets were latched");
  }

  // A configuration change can move the bars (rotation puts the cutout on a side), so the latch is
  // dropped and the padding is decided once again for the new configuration.
  private void relatchInsets() {
    if (insetApplied && insDispatch > 0) {
      insAppliedL = insL; insAppliedT = insT; insAppliedR = insR; insAppliedB = insB;
      insetApplied = false;
      insL = 0; insT = 0; insR = 0; insB = 0;
      insFirstAt = 0;
      insLatchScheduled = false;
      insLatchTries = 0;
      step("insets: a configuration change arrived; deciding the padding again (" + insDispatch + " dispatches so far, 1 applied)");
      if (root != null && !fullBleed()) root.requestApplyInsets();
      handler.postDelayed(() -> latchInsets("a configuration change settled"), INSET_FALLBACK_MS);
    }
  }

  @Override public void onConfigurationChanged(android.content.res.Configuration c) {
    super.onConfigurationChanged(c);
    try { relatchInsets(); } catch (Throwable ignored) { }
  }

  // How long the window is given to settle before the padding is fixed, and the longest the surface
  // may be held back waiting for an inset dispatch that never comes.
  private static final int INSET_SETTLE_MS = 250;
  private static final int INSET_FALLBACK_MS = 1500;

  private int insL, insT, insR, insB;
  private boolean surfacePending = false;
  private boolean insLatchScheduled = false;
  private int insLatchTries = 0;
  private int insAppliedL, insAppliedT, insAppliedR, insAppliedB;
  private int insAppliedCount = 0;
  private int insCorrections = 0;
  private long insFirstAt = 0;
  private int insBlackoutMs = 0;
  private long insBlackoutUntil = 0;
  private int insBlackoutSeen = 0;
  // How many times this process's activity was handed a surface, and how many times one was taken
  // away. A steady-state launch must be created 1 destroyed 0: a surface rebuilt on a timer is a
  // defect whether or not the picture keeps moving.
  private int surfaceCreates = 0;
  private int surfaceDestroys = 0;
  private int insDispatch = 0;
  private boolean insetApplied = false;

  // files/screen.txt: "<x> <y> <w> <h> <insetL> <insetT> <insetR> <insetB> <fullbleed 0|1>", the
  // surface's rectangle in window coordinates (informational) and the insets the program still has to
  // keep clear of (zero unless full bleed), read by compiler/stdruu/screen.ruu. Program coordinates
  // start at the surface's own (0,0), draw and touch alike: that origin is never to be subtracted.
  private void publishScreen(FrameLayout root, SurfaceView sv, boolean bleed) {
    try {
      int[] on = new int[2];
      sv.getLocationInWindow(on);
      atomicWrite("screen.txt", on[0] + " " + on[1] + " " + sv.getWidth() + " " + sv.getHeight() + " "
        + (bleed ? insL : 0) + " " + (bleed ? insT : 0) + " " + (bleed ? insR : 0) + " " + (bleed ? insB : 0) + " " + (bleed ? 1 : 0) + "\n");
    } catch (Throwable ignored) { }
  }

  private boolean gateRequested() {
    try { getAssets().open("ruu_gate").close(); return true; } catch (Throwable t) { return false; }
  }

  // ruu_mode=program|surface|library starts that stage at launch, or --ez autorun true for
  // program. With no extra at all the program starts directly, unless the build carries the report-gate marker.
  private String autoMode() {
    try {
      android.content.Intent it = getIntent();
      if (it == null) return null;
      String m = it.getStringExtra("ruu_mode");
      if (m == null && it.getBooleanExtra("autorun", false)) m = "program";
      if (m == null) {
        // A second path that does not depend on the intent arriving at all: a driver with adb
        // can write files/autorun.txt with `run-as` before launching, and the app reads it.
        String f = readFile("autorun.txt");
        if (f != null && f.trim().length() > 0) m = f.trim();
      }
      if (m == null) {
        // No stage was asked for. A normal build opens straight into the program. The report gate
        // is the test harness: it appears only in a build made with --report-gate (an assets/ruu_gate
        // marker), or when the library failed to load, because the report is then the only place
        // the reason can be read.
        if (libLoadError != null || gateRequested()) return null;
        return "program";
      }
      m = m.trim().toLowerCase(java.util.Locale.ROOT);
      if (m.equals("run")) m = "program";
      if (m.equals("lib")) m = "library";
      if (m.equals("program") || m.equals("surface") || m.equals("library")) return m;
      note("ignoring unknown ruu_mode: " + m);
      return null;
    } catch (Throwable t) { return null; }
  }

  // The report, full screen and scrollable, with the program start behind a tap. This is the
  // one path that always works: the report is on screen before any native code is loaded, and
  // it stays there until it is read, however many times the program would kill the process.
  private void showReportGate(final String placeholder) {
    LinearLayout box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setBackgroundColor(0xFF101418);
    final TextView tv = new TextView(this);
    tv.setText(placeholder);
    tv.setTextSize(11);
    tv.setTextColor(Color.WHITE);
    tv.setPadding(16, 16, 16, 16);
    tv.setTextDirection(TextView.TEXT_DIRECTION_LTR);
    tv.setTextIsSelectable(true);
    ScrollView sc = new ScrollView(this);
    sc.addView(tv);
    // The buttons go ABOVE the log, not below it. With the log carrying weight 1 the buttons
    // were laid out after it and, on a phone-sized screen, ended up outside the window: a
    // uiautomator dump showed "3. Run the program" at bounds [0,0][0,0], so every tap at its
    // centre landed on (0,0) and nothing started. Fixed positions from the top do not depend on
    // how long the last run's log is.
    Button lib = new Button(this);
    lib.setText("1. Load the library only");
    lib.setOnClickListener((v) -> { forceStrip = true; step("tap: load library only"); root.removeView(box); startLibraryOnly(); });
    box.addView(lib, new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
    Button surf = new Button(this);
    surf.setText("2. Create the surface only");
    surf.setOnClickListener((v) -> { forceStrip = true; step("tap: surface only"); root.removeView(box); startSurfaceOnly(); });
    box.addView(surf, new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
    Button run = new Button(this);
    run.setText("3. Run the program");
    run.setOnClickListener((v) -> { forceStrip = true; step("tap: run program"); root.removeView(box); startProgram(); });
    box.addView(run, new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
    // The log gets whatever height is left, and only it scrolls.
    box.addView(sc, new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
    root.addView(box, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    step("report gate shown, waiting for a tap");
    note("report screen is up");
    new Thread(() -> {
      String text;
      try { text = buildReport(); } catch (Throwable t) { text = "report failed: " + describe(t); }
      final String out = text;
      runOnUiThread(() -> { try { tv.setText(out); } catch (Throwable ignored) { } });
    }, "ruu-report").start();
  }


  // Clears the running marker for a clean stop, and records that it happened in the step trail,
  // so the next launch's report can say which path cleared it. Idempotent and ordered: RunMarker
  // latches the stop, so a write that arrives after this one cannot put the marker back.
  private void clearMark(String why) {
    if (mark == null) mark = new RunMarker(dir);
    boolean gone = mark.clear();
    step("marker cleared by " + why + (gone ? "" : " (the file is still on disk)"));
  }

  private String buildReport() {
    StringBuilder sb = new StringBuilder("last run " + pkgName + " (tap to hide):\n");
    reportBad = false;
    sb.append("build ").append(versionCode).append(' ').append(versionName).append("  device ").append(android.os.Build.MANUFACTURER).append(' ').append(android.os.Build.MODEL)
      .append("  api ").append(android.os.Build.VERSION.SDK_INT)
      .append("  abi ").append(android.os.Build.SUPPORTED_ABIS.length > 0 ? android.os.Build.SUPPORTED_ABIS[0] : "?").append('\n');
    if (markDropped.length() > 0) {
      // Name the rule that discarded the marker, not just that one was there: "ignored" alone
      // reads as if the previous run's ending were known, and it is not.
      sb.append("last run marker: ignored, written by ").append(markDropped).append("\n");
    }
    if (prevMark.trim().length() > 0) {
      // The marker alone is not a crash: a process can be killed while it was running with no
      // fault of its own. Say what is known, and only turn the report red when there is real
      // crash evidence (a crash file or a native tombstone) to go with it.
      if (prevCrash.trim().length() > 0) {
        sb.append("LAST RUN DID NOT FINISH (marker still set: ").append(prevMark.trim()).append(")\n");
        reportBad = true;
      } else {
        sb.append("previous run did not shut down cleanly (marker: ").append(prevMark.trim()).append("; no crash recorded)\n");
      }
    } else if (markDropped.length() == 0) {
      sb.append("last run marker: clear (previous run ended cleanly)\n");
    }
    if (prevCrash.trim().length() > 0) {
      sb.append("CRASH FILE: ").append(prevCrash.trim()).append('\n');
      reportBad = true;
    }
    if (prevSteps.trim().length() > 0) {
      String[] st = prevSteps.trim().split("\n");
      sb.append("steps:");
      for (int i = Math.max(0, st.length - 6); i < st.length; i++) sb.append(' ').append(st[i].trim());
      sb.append('\n');
    }
    if (prevBeat.trim().length() > 0) sb.append("last beat ").append(prevBeat.trim()).append('\n');
    String tomb = readTombstone();
    if (tomb.trim().length() > 0) {
      sb.append("tombstone: ").append(tomb.trim()).append('\n');
      reportBad = true;
    } else {
      sb.append("tombstone: none newer than this install (the crash buffer may also be unreadable without log permission)\n");
    }
    // The previous run's log lines, minus anything written before this APK was installed.
    String[] all = prevLog.split("\n");
    java.util.ArrayList<String> keep = new java.util.ArrayList<String>();
    for (String l : all) {
      String t = l.trim();
      if (t.length() == 0) continue;
      int sp = t.indexOf(' ');
      long ms = -1;
      try { ms = Long.parseLong(sp > 0 ? t.substring(0, sp) : t); } catch (Throwable ignored) { }
      if (ms > 0 && installedAt > 0 && ms < installedAt) continue; // an older build's line
      keep.add(t);
      if (t.indexOf("CRASH") >= 0 || t.indexOf("failed") >= 0 || t.indexOf("error") >= 0 || t.indexOf("stopped") >= 0 || t.indexOf("trap") >= 0) reportBad = true;
    }
    for (int i = Math.max(0, keep.size() - 10); i < keep.size(); i++) sb.append(keep.get(i)).append('\n');
    return sb.toString();
  }

  @Override protected void onStart() {
    super.onStart();
    step("onStart");
    // A resume after a stop has to get its heartbeat back: onStop stopped it to make the final
    // beat the last write, and a run that comes back to the foreground with no beats would leave
    // the next launch reading a beat from before the stop.
    beatStop = false;
    if (beatThread == null || !beatThread.isAlive()) beat();
  }
  @Override protected void onStop() {
    super.onStop();
    // The heartbeat stops first, then one final beat is written by hand, then the marker is
    // cleared: that order is the whole point. A stop is a clean end, so the last thing the next
    // launch can read is "stage=onStop" and no marker - never a marker left by the heartbeat or
    // by a write that was still in flight when the delete ran.
    beatStop = true;
    step("onStop");
    beatNow();
    clearMark("onStop");
  }
  @Override public void onAttachedToWindow() { super.onAttachedToWindow(); step("attached to window"); }
  @Override public void onWindowFocusChanged(boolean has) { super.onWindowFocusChanged(has); step("window focus " + has); }

  @Override protected void onDestroy() {
    // A scheduled job asks this to tell "the program is already running" from "nothing is running".
    Work.appLive = false;
    // The camera holds the device while a program has it open: a live camera behind a destroyed
    // activity is a camera the next app cannot get, and on some devices a battery drain.
    try { CameraBridge.close(); } catch (Throwable ignored) { }
    // A sensor listener outliving the activity keeps the sensor powered for nobody.
    try { Sensors.stopAll(this); } catch (Throwable ignored) { }
    // A call-state listener registered by a destroyed activity is a callback into a dead Activity,
    // and it holds this Context alive. Unlike the location watch it survived onPause on purpose (a
    // ringing phone is behind the dialer), so the destroy is the only place it is dropped.
    try { CallStateWatch.stop(this); } catch (Throwable ignored) { }
    // A wake lock that outlives the activity keeps the CPU up with nothing to do.
    try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Throwable ignored) { }
    // A video player on top of a destroyed activity is a surface nobody owns; a TTS engine left open
    // holds the audio focus of the app that comes next.
    try { removeVideo(); } catch (Throwable ignored) { }
    try { if (tts != null) { tts.stop(); tts.shutdown(); tts = null; } } catch (Throwable ignored) { }
    super.onDestroy();
    beatStop = true;
    step("onDestroy");
    // Idempotent: onStop has usually cleared it already, and a destroy without a stop (or the
    // other way round) must end the same way - no marker, whatever order the callbacks arrive in.
    clearMark("onDestroy");
    synchronized (sfxPlayers) {
      for (MediaPlayer mp : sfxPlayers.values()) { try { mp.release(); } catch (Throwable ignored) { } }
      sfxPlayers.clear();
    }
    synchronized (sfxOnce) {
      for (MediaPlayer mp : sfxOnce) { try { mp.release(); } catch (Throwable ignored) { } }
      sfxOnce.clear();
    }
    synchronized (sfxPlayers) { sfxPausedByLifecycle.clear(); }
  }

  private static String describe(Throwable t) {
    StringBuilder sb = new StringBuilder(t.getClass().getName() + ": " + t.getMessage());
    Throwable c = t.getCause();
    while (c != null) { sb.append(" <- ").append(c.getClass().getName()).append(": ").append(c.getMessage()); c = c.getCause(); }
    return sb.toString();
  }

  // The platform records a native crash in the crash log buffer; reading it back on the next
  // launch gives the fault address and the full backtrace, which a handler inside the process
  // cannot (bionic at API 24 exports no backtrace()). Filtered to our own package.
  private String readTombstone() {
    StringBuilder out = new StringBuilder();
    boolean recent = false;
    try {
      java.text.SimpleDateFormat fmt = new java.text.SimpleDateFormat("MM-dd HH:mm:ss.SSS");
      long from = installedAt > 0 ? installedAt : System.currentTimeMillis() - 300000L;
      String since = fmt.format(new java.util.Date(from));
      Process p = Runtime.getRuntime().exec(new String[]{"logcat", "-d", "-b", "crash", "-t", "200"});
      java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(p.getInputStream()));
      String line;
      while ((line = r.readLine()) != null) {
        String t = line.trim();
        // Every crash-buffer line starts "MM-DD HH:MM:SS.mmm"; the same-year strings compare
        // correctly, so a tombstone older than this install is dropped before it reaches the screen.
        if (t.length() >= 18 && t.charAt(2) == '-' && t.charAt(5) == ' ') {
          recent = t.substring(0, 18).compareTo(since) >= 0;
        }
        if (!recent) continue;
        if (t.indexOf("Fatal signal") >= 0 || t.indexOf("backtrace:") >= 0 || t.indexOf("#0") >= 0
            || t.indexOf(pkgName) >= 0 || t.indexOf("libprogram.so") >= 0 || t.indexOf("Abort message") >= 0) {
          out.append(t).append('\n');
          if (out.length() > 1800) break;
        }
      }
      r.close();
      p.waitFor();
    } catch (Throwable ignored) { }
    return out.toString();
  }

  private void step(String s) {
    stage = s;
    appendLog(s);
  }

  // SURFACE CALLBACK TRACE. One line per callback, on the app's own log, carrying the callback's
  // sequence number, what it carried, the identity of the Surface it handed over, and the gap since
  // the callback before it. Run 48684653661 refused a change because the wrapper handed over two
  // windows in two surface calls and the app regenerated once, and nothing in the evidence said
  // whether that was the platform reconfiguring twice or this class answering twice. One line per
  // callback answers it without reproducing a one-in-four, which is what a person who hits this next
  // would otherwise have to do.
  //
  // It changes nothing the app does: no state, no order, no surface call. It is wrapped because a
  // diagnostic that can throw on a destroyed holder would be a defect dressed as evidence.
  private int surfSeq = 0;
  private long surfPrevAt = 0;
  private void surfTrace(String kind, SurfaceHolder h, int fmt, int w, int ht) {
    try {
      long now = android.os.SystemClock.elapsedRealtime();
      String gap = (surfPrevAt == 0) ? "first" : (now - surfPrevAt) + " ms after the previous callback";
      surfPrevAt = now;
      int id = (h == null || h.getSurface() == null) ? 0 : System.identityHashCode(h.getSurface());
      String valid = (h == null || h.getSurface() == null) ? "no surface" : ("valid " + h.getSurface().isValid());
      step("surf-trace #" + (++surfSeq) + " " + kind + " " + w + "x" + ht + " fmt " + fmt
           + " surface " + id + " " + valid + " at " + now + " ms, " + gap);
    } catch (Throwable ignored) { }
  }

  // A heartbeat every 400 ms: the stage, whether the render thread is alive, and both heaps.
  // A launch that dies with no crash log still leaves the last beat behind, and a native heap
  // that climbs frame after frame is a leak the frame count alone would not show.
  private void beat() {
    Thread t = new Thread(() -> {
      while (!beatStop) {
        try { beatWrite(); } catch (Throwable ignored) { }
        try { Thread.sleep(400); } catch (Throwable e) { return; }
      }
    }, "ruu-beat");
    t.setDaemon(true);
    beatThread = t;
    t.start();
  }

  // One beat, written by the caller. onStop uses it so the final beat is written by the stop path
  // itself, before the marker is cleared, instead of leaving a thread's next tick to race it.
  private void beatNow() {
    try { beatWrite(); } catch (Throwable ignored) { }
  }

  private void beatWrite() {
    long nheap = android.os.Debug.getNativeHeapAllocatedSize() / (1024 * 1024);
    Runtime rt = Runtime.getRuntime();
    long jheap = (rt.totalMemory() - rt.freeMemory()) / (1024 * 1024);
    boolean alive = renderThread != null && renderThread.isAlive();
    atomicWrite("beat.txt", (android.os.SystemClock.elapsedRealtime() - launchAt) + "ms stage=" + stage + " render=" + (alive ? 1 : 0) + " nheap=" + nheap + "MB jheap=" + jheap + "MB");
    // The same beat, on the screen, because the phone that hangs is the one whose log nobody will
    // ever read. It is posted from this thread and not from the UI thread, and that is the point:
    // a counter that keeps moving while the app looks dead says the UI thread is alive and the
    // render thread is the one stuck; a counter that stops says the opposite. The stage name is the
    // last step the wrapper or the program reached, so a screenshot of it names the place.
    try {
      // Only once the library is loaded: calling into it first would run Program's static
      // initialiser against an unbound native method, and a class whose initialiser threw stays
      // unusable for the life of the process - the beat would take the app down with it.
      long nf = 0;
      if (libLoadedFrom != null) { nf = Program.framesPresented(); }
      if (nf > 0) { hideBeat(); return; }
      long now = android.os.SystemClock.elapsedRealtime();
      if (now - beatPostedAt < 1000) return;
      beatPostedAt = now;
      final String t = "no frame yet / " + ((now - launchAt) / 1000) + " s / render thread "
          + (alive ? "alive" : "not started") + " / at: " + stage;
      final TextView bv = beatView;
      if (bv == null) return;
      beatShowing = true;
      beatWant = true;
      runOnUiThread(() -> {
        if (beatView == null) return;
        beatView.setText(t);
        beatView.setVisibility(beatWant ? View.VISIBLE : View.GONE);
      });
    } catch (Throwable ignored) { }
  }

  // Off the screen the moment a frame exists, so it never becomes part of the app's look.
  private void hideBeat() {
    // Set first: a show posted before this call re-reads it when it runs, so the order the two
    // runnables reach the UI thread no longer decides what stays on the screen.
    beatWant = false;
    if (!beatShowing) return;
    beatShowing = false;
    final TextView bv = beatView;
    if (bv == null) return;
    runOnUiThread(() -> { if (beatView != null) beatView.setVisibility(beatWant ? View.VISIBLE : View.GONE); });
  }

  private void appendLog(String s) {
    // The file survives a death with no logcat, and logcat is what a driver can watch without
    // run-as. Both, always: a stage that only reached the file looked like a stage that never ran.
    try {
      FileWriter w = new FileWriter(new File(dir, "crashlog.txt"), true);
      w.write(System.currentTimeMillis() + " " + pkgName + " " + s + "\n");
      w.close();
    } catch (Throwable ignored) { }
    try { android.util.Log.i("ruu", s); } catch (Throwable ignored) { }
  }

  // Severity decides whether a status reaches the screen; the wording only decides it for
  // informational lines. The gate below used to be a keyword allow-list - a line was shown only if
  // it happened to contain "failed", "error", "stopped", "last run" or "crash" - and a failure the
  // user could not see is how that was found. watchFirstFrame trips its 20 s bound and reports
  // "no frame after 20 s: the launch colour is still on the screen", which contains none of those
  // words, so it went to logcat and never to the screen: the phone sat on a near-black launch
  // colour, no text, no response to touch, and nothing on screen said why. Anything fatal now
  // displays whatever its wording and stays up; the keyword list is left to informational lines.
  private static final int SEV_INFO = 0;
  private static final int SEV_FATAL = 1;

  private void showStatus(final String s) { showStatus(s, SEV_INFO); }

  private void showFatal(final String s) { showStatus(s, SEV_FATAL); }

  private void showStatus(final String s, final int severity) {
    appendLog(s);
    if (statusView == null) return;
    final boolean fatal = severity == SEV_FATAL;
    if (!fatal && !DEBUG_STRIP && !forceStrip
        && s.indexOf("failed") < 0 && s.indexOf("error") < 0 && s.indexOf("stopped") < 0
        && s.indexOf("last run") < 0 && s.indexOf("crash") < 0) return;
    runOnUiThread(() -> {
      statusView.setText(s);
      statusView.setVisibility(View.VISIBLE);
      if (!fatal) statusView.postDelayed(() -> statusView.setVisibility(View.GONE), 6000);
    });
  }

  // The splash colour as the theme resolved it: windowBackground is what the splash style sets, and
  // it is the one attribute every API this build supports has. 0 means the app declared no splash,
  // and then black is the honest answer because there is nothing to continue.
  private int resolveSplashColor() {
    try {
      android.util.TypedValue v = new android.util.TypedValue();
      if (getTheme().resolveAttribute(android.R.attr.windowBackground, v, true)
          && v.type >= android.util.TypedValue.TYPE_FIRST_COLOR_INT
          && v.type <= android.util.TypedValue.TYPE_LAST_COLOR_INT) return v.data;
    } catch (Throwable ignored) { }
    return 0;
  }

  // The surface's own first paint. The window background covers the root view, but the SurfaceView
  // punches through it: until the program's first GL frame arrives the surface is whatever the
  // compositor had, which is black. Painting the splash colour into it, before the program is handed
  // the surface, is what removes that gap - and it is logged here so a device run can show the order
  // of events instead of a screenshot taken at the right moment by luck.
  // The other end of the launch screen: the splash colour stops being the truth the moment the
  // program presents a frame over it, and this is how the wrapper finds that out instead of assuming
  // it. Two things it must never do: call a frame drawn that was not (the counter comes from the
  // swap itself), and leave a program that draws nothing sitting on a splash colour with no word
  // said - so the wait is bounded, and the bound is logged when it trips.
  private static final int FIRST_FRAME_BOUND_MS = 20000;
  private int frameWaitMs;

  // What the system thinks the configuration is on this instance, and what changed since the last
  // one in this process. A relaunch caused by a configuration change used to be named by nothing:
  // the record said "the system relaunched it" and stopped there. This says which field moved, or
  // that nothing moved and the relaunch came from somewhere else.
  private static String prevConfigLine;

  private void logConfig() {
    try {
      android.content.res.Configuration c = getResources().getConfiguration();
      String now = "orientation=" + c.orientation
          + " screenLayout=0x" + Integer.toHexString(c.screenLayout)
          + " uiMode=0x" + Integer.toHexString(c.uiMode)
          + " densityDpi=" + c.densityDpi
          + " fontScale=" + c.fontScale
          + " layoutDir=" + c.getLayoutDirection()
          + " locale=" + (c.getLocales().isEmpty() ? "?" : c.getLocales().get(0).toString())
          + " sw=" + c.smallestScreenWidthDp
          + " screen=" + c.screenWidthDp + "x" + c.screenHeightDp
          + " keyboardHidden=" + c.hardKeyboardHidden;
      String prev = prevConfigLine;
      prevConfigLine = now;
      String tail;
      if (prev == null) tail = " (first instance in this process)";
      else if (prev.equals(now)) tail = " (UNCHANGED from the previous instance: this relaunch was not a configuration change)";
      else tail = " CHANGED from " + prev;
      android.util.Log.i("ruu", "config: " + now + tail);
    } catch (Throwable ignored) { }
  }

  private void watchFirstFrame() {
    frameWaitMs = 0;
    handler.postDelayed(new Runnable() {
      @Override public void run() {
        long n;
        try { n = Program.framesPresented(); }
        catch (Throwable t) {
          // An older native library with no such method: say so once and stop asking, rather than
          // logging a failure every 100 ms for the life of the app.
          try { android.util.Log.i("ruu", "splash: this build cannot count frames (" + t.getClass().getSimpleName() + ")"); } catch (Throwable ignored) { }
          return;
        }
        if (n > 0) {
          releaseSplashCover(n);
          return;
        }
        frameWaitMs += 100;
        if (frameWaitMs >= FIRST_FRAME_BOUND_MS) {
          try { android.util.Log.i("ruu", "splash: no frame after " + FIRST_FRAME_BOUND_MS + " ms; the launch colour is still on the screen and the program has not drawn"); } catch (Throwable ignored) { }
          showFatal("no frame after " + (FIRST_FRAME_BOUND_MS / 1000) + " s: the launch colour is still on the screen");
          return;
        }
        handler.postDelayed(this, 100);
      }
    }, 100);
  }

  // The launch cover comes down on the frame the program actually presented, which is the counter
  // ruu_gfx_swap increments only after a successful swap. A cover that comes down on a swap that
  // displayed nothing puts a black surface where the launch colour was and calls it drawn.
  private void releaseSplashCover(long frame) {
    if (splashCover == null) return;
    final View v = splashCover;
    splashCover = null;
    try { root.removeView(v); } catch (Throwable ignored) { }
    hideBeat();
    try {
      android.util.Log.i("ruu", "splash: first frame presented, launch cover released (frame " + frame + ")");
    } catch (Throwable ignored) { }
  }

  @Override public void surfaceCreated(SurfaceHolder h) {
    surfTrace("created", h, 0, h == null ? 0 : h.getSurfaceFrame().width(), h == null ? 0 : h.getSurfaceFrame().height());
    if (libLoadError != null) { showFatal("library load failed: " + libLoadError); return; }
    if (surfaceOnly) {
      showStatus("surface created ok (" + h.getSurfaceFrame().width() + "x" + h.getSurfaceFrame().height() + "); program not started (tap 3 to run it)");
      step("surface-only: surface created, program not started");
      return;
    }
    synchronized (renderLock) {
      if (renderThread != null && renderThread.isAlive()) {
        // A recreated activity must not start a second program: two threads drawing one native
        // surface is the crash this whole change exists to remove.
        surfaceCreates++;
        step("surface created again; the program thread is already running (one program per process)");
        step("surface churn: created " + surfaceCreates + " destroyed " + surfaceDestroys + " at surfaceCreated (already running)");
        showStatus("surface created again; the program thread is already running");
        // This instance put up its own launch cover, and only a frame presented on THIS surface can
        // take it down. Run 48459712976 shows what happened without this call: the cover went up
        // again on both recreations (02:54:23 and 02:54:31) and was never released, so the program
        // kept drawing frames 7 to 10 behind a launch colour that stayed on the screen forever. The
        // wait is the same one the first surface uses, and the frame count it reads is per surface.
        watchFirstFrame();
        return;
      }
      showStatus("surface created; starting render thread");
      surfaceCreates++;
      step("surface churn: created " + surfaceCreates + " destroyed " + surfaceDestroys + " at surfaceCreated (starting the program)");
      programStarted = true;
      // A big stack: the kit draws a widget tree by recursion, and a bionic worker thread gets
      // far less stack than a host's main thread.
      renderThread = new Thread(null, () -> {
        try {
          step("render thread: calling run");
          runStartAt = android.os.SystemClock.elapsedRealtime();
          // Written here, before the program is entered, so the app finds them at its first statement.
          // All of them are on the clock launch_at.txt uses (CLOCK_BOOTTIME), which is what makes them
          // subtractable from each other and from the app's own first stamp.
          atomicWrite("launch_lib_start.txt", Long.toString(libStartAt));
          atomicWrite("launch_lib_end.txt", Long.toString(libEndAt));
          atomicWrite("launch_run_start.txt", Long.toString(runStartAt));
          int code = Program.run();
          String trap = readFile("trap.txt");
          if (trap.length() > 0) showFatal("program stopped: " + trap.trim());
          else showFatal("program stopped: code " + code);
        } catch (Throwable t) {
          writeFile("resp.txt", "error: " + t.getClass().getName() + ": " + t.getMessage());
          showFatal("run failed: " + t.getClass().getName() + ": " + t.getMessage());
        }
      }, "ruu-render", 16L * 1024 * 1024);
      renderThread.start();
      watchFirstFrame();
    }
    blockUiIfAsked();
  }
  @Override public void surfaceChanged(SurfaceHolder h, int fmt, int w, int ht) {
    surfTrace("changed", h, fmt, w, ht);
    if (libLoadError != null) { showFatal("library load failed: " + libLoadError); return; }
    showStatus("surface " + w + "x" + ht + "; calling native from " + libLoadedFrom);
    step("surface " + w + "x" + ht);
    // Nothing here may touch the Surface with a Canvas: lockCanvas connects the buffer queue to the
    // CPU API and eglCreateWindowSurface then fails with EGL_BAD_ALLOC for the life of that Surface.
    try {
      Program.nativeSurface(h.getSurface());
      showStatus("native returned; drawing");
    } catch (Throwable t) {
      showFatal("nativeSurface failed: " + t.getClass().getName() + ": " + t.getMessage());
    }
  }
  @Override public void surfaceDestroyed(SurfaceHolder h) {
    surfTrace("destroyed", h, 0, 0, 0);
    if (libLoadError != null) return;
    // The render thread applies the null surface at its next gfx call, and Android frees this
    // window as soon as this method returns. Returning before that hand-off has been applied lets
    // a frame in flight swap into a freed window, which is a SIGSEGV inside eglSwapBuffers. So:
    // hand off, then wait for the render thread to say it applied it, bounded, and if the bound is
    // missed say so on the fatal path rather than returning as if nothing happened.
    try { Program.nativeSurface(null); } catch (Throwable t) { showFatal("surfaceDestroyed failed: " + t); return; }
    boolean acked = true;
    if (renderThread != null && renderThread.isAlive()) {
      acked = false;
      final long deadline = android.os.SystemClock.elapsedRealtime() + SURFACE_ACK_MS;
      while (android.os.SystemClock.elapsedRealtime() < deadline) {
        try {
          if (Program.surfaceAck() != 0) { acked = true; break; }
        } catch (Throwable t) {
          // No ack entry in this build (a library built without the gfx layer): nothing to wait for.
          acked = true;
          break;
        }
        try { Thread.sleep(5); } catch (Throwable ignored) { }
      }
    }
    if (acked) {
      surfaceDestroys++;
      step("surface destroyed; the render thread applied the hand-off");
      step("surface churn: created " + surfaceCreates + " destroyed " + surfaceDestroys + " at surfaceDestroyed");
    }
    else showFatal("surface destroyed while a frame was still in flight: the render thread did not release it within " + SURFACE_ACK_MS + " ms");
  }

  // How long surfaceDestroyed waits for the render thread to apply the null surface. A frame in
  // flight is one swap, so this is generous by two orders of magnitude; a swap that never returns
  // is the case it cannot fix, and that one is reported rather than hidden.
  private static final int SURFACE_ACK_MS = 1500;

  // Test hooks. Both are inert unless the launch intent carries the extra, and neither changes
  // what the app does: one holds the first swap so the launch cover's beat has a real no-frame
  // window to report on, the other freezes the UI thread after the beat has posted once, so a
  // screenshot can show the beat's seconds standing still. A diagnostic nobody has seen draw is
  // not a diagnostic.
  private boolean uiBlockAsked = false;

  private int intExtra(String k) {
    try {
      android.content.Intent it = getIntent();
      return it == null ? 0 : it.getIntExtra(k, 0);
    } catch (Throwable t) { return 0; }
  }

  private void blockUiIfAsked() {
    final int ms = intExtra("ruu_block_ui_ms");
    if (ms <= 0 || uiBlockAsked) return;
    uiBlockAsked = true;
    View anchor = (sv != null) ? sv : root;
    if (anchor == null) return;
    anchor.postDelayed(() -> {
      step("test hook: blocking the UI thread for " + ms + " ms");
      try { Thread.sleep(ms); } catch (Throwable ignored) { }
      step("test hook: UI thread unblocked");
    }, 2500);
  }

}
