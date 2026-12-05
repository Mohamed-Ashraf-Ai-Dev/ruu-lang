package dev.ruu.app0;

import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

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
  // Read by the channel's "state" command. Static because the activity and the service live in the
  // same process; the file is the fallback for a process that was recreated.
  public static volatile boolean running = false;
  private static final int NID = 0x46535643;

  @Override public int onStartCommand(Intent in, int flags, int startId) {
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
    } catch (Throwable t) {
      running = false;
      Alarms.log(this, "fsvc start-failed " + t.getClass().getName());
      stopSelf();
    }
    return START_STICKY;
  }

  @Override public void onDestroy() {
    running = false;
    Alarms.log(this, "fsvc stop");
    super.onDestroy();
  }

  @Override public IBinder onBind(Intent i) { return null; }
}
