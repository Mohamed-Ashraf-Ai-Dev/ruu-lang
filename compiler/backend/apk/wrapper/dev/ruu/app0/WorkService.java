package dev.ruu.app0;

import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

// A foreground service: work that must keep running while the user is in another app, with a
// notification that says so. Android kills a background process whenever it likes; a foreground
// service is the only supported way to say "this is still happening", and the notification is the
// price of it, not a decoration.
//
// The channel service "fsvc" starts and stops it. Nothing here does the work itself: the app's own
// thread keeps running, this only holds the process up.
public final class WorkService extends Service {
  public static final String ACTION_START = "dev.ruu.app0.FSVC_START";
  public static final String ACTION_STOP = "dev.ruu.app0.FSVC_STOP";
  public static final String EXTRA_TITLE = "title";
  public static final String EXTRA_BODY = "body";
  // Set by the network path (Bridge op F): while the connection is open the CPU has to stay awake,
  // or a socket read waits for the next thing that wakes the device. The lock is always timed and
  // re-armed while the service runs, so a process that dies cannot leave the CPU up.
  public static final String EXTRA_HOLD = "hold";
  // Read by the channel's "state" command. Static because the activity and the service live in the
  // same process; the file is the fallback for a process that was recreated.
  public static volatile boolean running = false;
  // Why the hold is not fully in effect, or null when it is. "the service started" and "the wake
  // lock is held" are two different facts, and a program told only that the service is not running
  // cannot tell a refused lock from a service that never came up. This is what the answer carries.
  public static volatile String lastError = null;
  private static final int NID = 0x46535643;
  private static final long LOCK_MS = 30 * 60 * 1000L;
  private static final long LOCK_ARM_MS = 25 * 60 * 1000L;
  private PowerManager.WakeLock lock;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final Runnable rearm = new Runnable() {
    public void run() {
      if (!running) return;
      armLock();
      handler.postDelayed(this, LOCK_ARM_MS);
    }
  };

  private void armLock() {
    try {
      if (lock == null) {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm == null) return;
        lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ruu:net");
        lock.setReferenceCounted(false);
      }
      if (lock.isHeld()) lock.release();
      lock.acquire(LOCK_MS);
    } catch (Throwable t) {
      // A lock that cannot be taken is not a service that did not start: record it, and let the
      // answer say so instead of reporting a hold that would let the CPU sleep.
      lastError = "the wake lock was refused: " + t.getClass().getName()
        + (t.getMessage() == null ? "" : ": " + t.getMessage());
      Alarms.log(this, "hold lock-failed " + t.getClass().getName());
    }
  }

  @Override public int onStartCommand(Intent in, int flags, int startId) {
    lastError = null;
    String act = in == null || in.getAction() == null ? "" : in.getAction();
    if (ACTION_STOP.equals(act)) {
      stopSelf();
      return START_NOT_STICKY;
    }
    String title = in == null ? null : in.getStringExtra(EXTRA_TITLE);
    String body = in == null ? null : in.getStringExtra(EXTRA_BODY);
    if (title == null || title.length() == 0) title = "Working";
    if (body == null) body = "";
    try {
      android.app.Notification n = Notifier.build(this, NID, title, body, Notifier.CH_FG, null);
      if (n == null) throw new IllegalStateException("no notification");
      if (Build.VERSION.SDK_INT >= 29) startForeground(NID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
      else startForeground(NID, n);
      running = true;
      Alarms.log(this, "fsvc start title=" + title);
      boolean hold = in != null && in.getBooleanExtra(EXTRA_HOLD, false);
      if (hold) {
        armLock();
        handler.removeCallbacks(rearm);
        handler.postDelayed(rearm, LOCK_ARM_MS);
      }
    } catch (Throwable t) {
      running = false;
      lastError = "the service did not start: " + t.getClass().getName()
        + (t.getMessage() == null ? "" : ": " + t.getMessage());
      Alarms.log(this, "fsvc start-failed " + t.getClass().getName());
      stopSelf();
    }
    return START_STICKY;
  }

  @Override public void onDestroy() {
    running = false;
    lastError = null;
    handler.removeCallbacks(rearm);
    try { if (lock != null && lock.isHeld()) lock.release(); } catch (Throwable ignored) { }
    lock = null;
    Alarms.log(this, "fsvc stop");
    super.onDestroy();
  }

  @Override public IBinder onBind(Intent i) { return null; }
}
