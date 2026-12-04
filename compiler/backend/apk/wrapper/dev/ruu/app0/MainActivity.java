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
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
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
// perm_req.txt/perm_state.txt poll, Ruu renders to the SurfaceView.
// Platform bridges (same file-poll pattern, all under getFilesDir()):
//   http_req.txt  "<id> <url>"  or  "<id> POST <url> <content-type>\n<body>"
//                 -> http_resp.txt  "<id> <code|error> <proto> <cipher>\n<full body>"
//   The GET form is the original protocol; POST is distinguished by the literal second token.
//   The content type token must not contain spaces ("text/plain;charset=utf-8", not "text/plain; charset=utf-8").
//   snd_req.txt   "<id> <hz> <ms>"  -> snd_resp.txt   "<id> ok|error <detail>"
//   accel.txt     (written by the wrapper) "<count> <x> <y> <z> <sensor name>" (x y z in 1/1000 m/s2) or "unavailable"
//   kbd_req.txt   "<id> show|hide|clear" -> kbd_text.txt "<seq> <done 0|1>\n<text>" (hidden EditText + system IME)
//   chan service "sfx": sound-file playback via MediaPlayer. "<id> sfx <cmd> ..." with
//     load <path> -> "ok h=<n> dur=<ms>";  once <vol_milli> <path> -> "ok dur=<ms>" (transient, released on completion);
//     play|pause|stop|free|state|pos <h>;  seek <h> <ms>;  vol <h> <milli>;  loop <h> <0|1>
//     errors: "error no_file|decode|bad_handle <detail>". stop = pause + rewind to 0.
public class MainActivity extends Activity implements SurfaceHolder.Callback {
  private Thread renderThread;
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
  private long installedAt = 0;
  private long firstInstall = 0;
  private String markDropped = "";
  private String prevSteps = "";
  private String prevLog = "";
  private String prevBeat = "";
  private String prevCrash = "";
  private FrameLayout root;
  private SurfaceView sv;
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
  private String lastPermReq = "";
  private String lastHttpReq = "", lastSndReq = "", lastKbdReq = "", lastChanReq = "";
  private long evtSeq = 0;
  private EditText kb;
  private int kbSeq = 0;
  private SensorManager sm;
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
    try {
      File tmp = new File(dir, name + ".tmp");
      FileWriter w = new FileWriter(tmp);
      w.write(s);
      w.close();
      tmp.renameTo(new File(dir, name));
    } catch (Throwable ignored) { }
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
      mp.setOnCompletionListener((m) -> { try { m.release(); } catch (Throwable ignored) { } });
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
          .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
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

  private long lastEventTime() { return android.os.SystemClock.uptimeMillis(); }
  private void evt(String svc, String payload) {
    try {
      String old = readFile("chan_evt.txt");
      evtSeq++;
      atomicWrite("chan_evt.txt", old + evtSeq + " " + svc + " " + payload + "\n");
    } catch (Throwable ignored) { }
  }

  private void handleChan() {
    String req = readFile("chan_req.txt").trim();
    if (req.length() == 0 || req.equals(lastChanReq)) return;
    lastChanReq = req;
    final String[] p = req.split(" ", 3);
    if (p.length < 2) return;
    final String id = p[0], svc = p[1], rest = p.length > 2 ? p[2] : "";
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
          NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
          String ch = "ruu";
          if (android.os.Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(ch, "App", NotificationManager.IMPORTANCE_DEFAULT));
          String title = rest, body = "";
          int sp = rest.indexOf('|');
          if (sp >= 0) { title = rest.substring(0, sp); body = rest.substring(sp + 1); }
          Notification n;
          if (android.os.Build.VERSION.SDK_INT >= 26) n = new Notification.Builder(this, ch).setContentTitle(title).setContentText(body).setSmallIcon(android.R.drawable.ic_dialog_info).build();
          else n = new Notification.Builder(this).setContentTitle(title).setContentText(body).setSmallIcon(android.R.drawable.ic_dialog_info).build();
          nm.notify((int) (System.currentTimeMillis() % 100000), n);
          out = id + " ok posted";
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
    if (svc.equals("sfx")) { handleSfx(id, rest); return; }
    if (svc.equals("permreq")) {
      if (rest.equals("all_files")) { atomicWrite("chan_resp.txt", id + " error use_settings"); return; }
      runOnUiThread(() -> requestPermissions(new String[]{ permName(rest) }, 771));
      atomicWrite("chan_resp.txt", id + " ok requested");
      return;
    }
    atomicWrite("chan_resp.txt", id + " error unknown_service");
  }

  @Override protected void onActivityResult(int code, int rc, Intent data) {
    if (code == 772) {
      if (rc == RESULT_OK && data != null && data.getData() != null) evt("pick", data.getData().toString());
      else evt("pick", "canceled");
    }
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
    if (name.equals("files")) return "android.permission.MANAGE_EXTERNAL_STORAGE";
    if (name.equals("location")) return "android.permission.ACCESS_FINE_LOCATION";
    if (name.equals("notify")) return "android.permission.POST_NOTIFICATIONS";
    return name;
  }

  private String permShort(String full) {
    if (full.equals("android.permission.CAMERA")) return "camera";
    if (full.equals("android.permission.MANAGE_EXTERNAL_STORAGE")) return "files";
    if (full.equals("android.permission.ACCESS_FINE_LOCATION")) return "location";
    if (full.equals("android.permission.POST_NOTIFICATIONS")) return "notify";
    return full;
  }

  private int permGranted(String name) {
    try {
      if (name.equals("all_files")) return Environment.isExternalStorageManager() ? 1 : 0;
      return checkSelfPermission(permName(name)) == PackageManager.PERMISSION_GRANTED ? 1 : 0;
    } catch (Throwable t) { return 0; }
  }

  private void refreshPermState() {
    writeFile("perm_state.txt", "camera=" + permGranted("camera") + " files=" + permGranted("files") + " all_files=" + permGranted("all_files"));
  }

  private void handlePermReq() {
    String req = readFile("perm_req.txt");
    if (req.length() == 0 || req.equals(lastPermReq)) return;
    lastPermReq = req;
    String[] parts = req.trim().split(" ");
    if (parts.length < 2) return;
    final String kind = parts[0];
    if (kind.equals("request")) {
      final String p = parts[1].equals("camera") ? "android.permission.CAMERA" : parts[1];
      runOnUiThread(() -> requestPermissions(new String[]{ p }, 771));
    } else if (kind.equals("settings")) {
      runOnUiThread(() -> {
        try {
          Intent i = new Intent("android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION", Uri.parse("package:" + getPackageName()));
          startActivity(i);
        } catch (Throwable t) {
          try { startActivity(new Intent("android.settings.MANAGE_ALL_FILES_ACCESS_PERMISSION")); } catch (Throwable t2) { }
        }
      });
    }
  }

  @Override public void onRequestPermissionsResult(int code, String[] perms, int[] grants) {
    refreshPermState();
    if (code == 771) {
      for (int i = 0; i < perms.length; i++) {
        evt("perm", permShort(perms[i]) + " " + (i < grants.length && grants[i] == PackageManager.PERMISSION_GRANTED ? "1" : "0"));
      }
    }
  }

  @Override protected void onResume() {
    super.onResume();
    step("onResume");
    refreshPermState();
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
    try { if (sm != null) sm.unregisterListener(accelListener); } catch (Throwable ignored) { }
  }

  @Override public void onCreate(Bundle b) {
    super.onCreate(b);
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
    try {
      init(b);
    } catch (Throwable t) {
      // Through appendLog too, not only note(): note() reaches the screen and nothing else, so
      // an init failure before the first step() left logcat and files/ silent and looked
      // exactly like an activity that never ran.
      appendLog("INIT FAILED: " + describe(t));
      note("INIT FAILED: " + describe(t));
      for (StackTraceElement el : t.getStackTrace()) { appendLog("  at " + el); note("  at " + el); }
    }
  }

  private void note(String s) {
    try { traceView.setText(traceView.getText() + s + "\n"); } catch (Throwable ignored) { }
  }

  private void init(Bundle b) {
    launchAt = android.os.SystemClock.elapsedRealtime();
    pkgName = getPackageName();
    dir = getFilesDir();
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
    root.setBackgroundColor(Color.BLACK);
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
    setContentView(root);
    setupInsets(root, sv);
    step("content view set");
    note("content view set");
    beat();
    if (libLoadError != null) showStatus("library load failed: " + libLoadError);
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
      switch (ev.getAction()) {
        case MotionEvent.ACTION_DOWN:
          lastX = ev.getX(); lastY = ev.getY(); accX = 0; accY = 0; moved = false;
          if (vt == null) vt = VelocityTracker.obtain(); else vt.clear();
          vt.addMovement(ev);
          evt("touch", "down " + (int) ev.getX() + " " + (int) ev.getY());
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
    handler.postDelayed(new Runnable() {
      public void run() {
        handlePermReq();
        refreshPermState();
        handleHttp();
        handleSnd();
        handleKbd();
        handleChan();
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
  }

  private void startLibraryOnly() {
    step("load-library: before");
    loadLibrary();
    if (libLoadError != null) { showStatus("library load failed: " + libLoadError); return; }
    step("load-library: after");
    showStatus("library loaded ok from " + libLoadedFrom + " (tap 2 to create the surface)");
  }

  private void startSurfaceOnly() {
    if (!started) {
      step("surface-only: before load");
      loadLibrary();
      if (libLoadError != null) { showStatus("library load failed: " + libLoadError); return; }
      started = true;
    }
    surfaceOnly = true;
    root.addView(sv, 0, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    step("surface-only: surface added, not starting the program");
  }

  private void startProgram() {
    if (started) return;
    started = true;
    step("start: loading library");
    loadLibrary();
    if (libLoadError != null) { showStatus("library load failed: " + libLoadError); return; }
    if (libLoadedFrom != null) step("loaded " + libLoadedFrom);
    root.addView(sv, 0, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    step("start: surface added");
  }

  // Where a finger actually landed, against where the views are. Every touch is Android's own for the
  // gate's buttons, and the surface view reports coordinates in its own space, so a tap that has to
  // land above a button means the window, its insets or its origin differ from what was laid out.
  // The first few touches write raw screen coordinates, the root view's screen origin, and the
  // system-bar insets into steps.txt (shown in the report), so the offset is a measured number.
  private int inputLogged = 0;
  @Override public boolean dispatchTouchEvent(MotionEvent ev) {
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

  private void setupInsets(final FrameLayout root, final SurfaceView sv) {
    final boolean bleed = fullBleed();
    root.setOnApplyWindowInsetsListener((v, wi) -> {
      int l, t, r, b;
      if (android.os.Build.VERSION.SDK_INT >= 30) {
        android.graphics.Insets in = wi.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout());
        l = in.left; t = in.top; r = in.right; b = in.bottom;
      } else {
        l = wi.getSystemWindowInsetLeft(); t = wi.getSystemWindowInsetTop();
        r = wi.getSystemWindowInsetRight(); b = wi.getSystemWindowInsetBottom();
      }
      insL = l; insT = t; insR = r; insB = b;
      if (!bleed) v.setPadding(l, t, r, b); else v.setPadding(0, 0, 0, 0);
      step("insets l=" + l + " t=" + t + " r=" + r + " b=" + b + (bleed ? " (full bleed: not applied)" : " applied as padding"));
      return wi;
    });
    sv.addOnLayoutChangeListener((v, a, b2, c, d, e, f, g, h) -> publishScreen(root, sv, bleed));
    root.requestApplyInsets();
  }

  private int insL, insT, insR, insB;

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

  private void showStatus(final String s) {
    appendLog(s);
    if (statusView == null) return;
    if (!DEBUG_STRIP && !forceStrip && s.indexOf("failed") < 0 && s.indexOf("error") < 0 && s.indexOf("stopped") < 0 && s.indexOf("last run") < 0 && s.indexOf("crash") < 0) return;
    runOnUiThread(() -> {
      statusView.setText(s);
      statusView.setVisibility(View.VISIBLE);
      if (s.indexOf("failed") < 0 && s.indexOf("error") < 0 && s.indexOf("last run") < 0 && s.indexOf("crash") < 0) {
        statusView.postDelayed(() -> statusView.setVisibility(View.GONE), 6000);
      }
    });
  }

  @Override public void surfaceCreated(SurfaceHolder h) {
    if (libLoadError != null) { showStatus("library load failed: " + libLoadError); return; }
    if (surfaceOnly) {
      showStatus("surface created ok (" + h.getSurfaceFrame().width() + "x" + h.getSurfaceFrame().height() + "); program not started (tap 3 to run it)");
      step("surface-only: surface created, program not started");
      return;
    }
    showStatus("surface created; starting render thread");
    if (renderThread == null || !renderThread.isAlive()) {
      // A big stack: the kit draws a widget tree by recursion, and a bionic worker thread gets
      // far less stack than a host's main thread.
      renderThread = new Thread(null, () -> {
        try {
          step("render thread: calling run");
          int code = Program.run();
          String trap = readFile("trap.txt");
          if (trap.length() > 0) showStatus("program stopped: " + trap.trim());
          else showStatus("program stopped: code " + code);
        } catch (Throwable t) {
          writeFile("resp.txt", "error: " + t.getClass().getName() + ": " + t.getMessage());
          showStatus("run failed: " + t.getClass().getName() + ": " + t.getMessage());
        }
      }, "ruu-render", 16L * 1024 * 1024);
      renderThread.start();
    }
  }
  @Override public void surfaceChanged(SurfaceHolder h, int fmt, int w, int ht) {
    if (libLoadError != null) { showStatus("library load failed: " + libLoadError); return; }
    showStatus("surface " + w + "x" + ht + "; calling native from " + libLoadedFrom);
    step("surface " + w + "x" + ht);
    try {
      Program.nativeSurface(h.getSurface());
      showStatus("native returned; drawing");
    } catch (Throwable t) {
      showStatus("nativeSurface failed: " + t.getClass().getName() + ": " + t.getMessage());
    }
  }
  @Override public void surfaceDestroyed(SurfaceHolder h) {
    if (libLoadError != null) return;
    try { Program.nativeSurface(null); } catch (Throwable t) { showStatus("surfaceDestroyed failed: " + t); }
  }
}
