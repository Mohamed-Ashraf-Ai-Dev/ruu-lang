// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

import android.content.Context;
import android.graphics.ImageFormat;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Size;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

// A live camera for the program, on Camera2, with no preview surface of its own.
//
// The wrapper renders with gfx, not with an android.view.SurfaceView, so there is nothing on screen
// for the camera to draw into. Instead the camera repeats into an ImageReader: every frame is
// converted to RGBA and kept in memory as the newest frame, and the program pulls it when it wants
// it (grab) or asks for a JPEG (still). That is the shape a program can use - a loop that reads the
// newest frame, does something with the pixels and renders them itself - and it costs nothing when
// nobody is grabbing, because the newest frame is just overwritten.
//
// The conversion is YUV_420_888 to RGBA with the plane strides the device reports: pixel stride is
// not always 1 and row stride is not always the width, so indexing as if it were is the classic way
// to get a sheared image on one phone and a correct one on another.
//
// Sizes: the requested size is clamped to what the device advertises for YUV_420_888, nearest first
// and never above MAX_W x MAX_H, because a 4K frame converted to RGBA is 33 MB per frame and this
// keeps one. What the camera actually opened with is in the reply, so the caller never assumes.
final class CameraBridge {
  static final int MAX_W = 1280;
  static final int MAX_H = 960;
  private static final int FRAME_BUFFERS = 3;
  private static final long OPEN_TIMEOUT_MS = 6000;
  // How long close() waits for the capture thread to finish the callback it is in. It is a wait, not
  // a deadline: a callback is a frame conversion (a few milliseconds at the largest size) or a JPEG
  // write, so anything near this means the HAL stopped answering, which the branch below handles.
  private static final long JOIN_TIMEOUT_MS = 2000;

  private static HandlerThread thread;
  private static Handler handler;
  private static CameraDevice device;
  private static CameraCaptureSession session;
  private static ImageReader yuvReader;
  private static ImageReader jpegReader;
  private static String cameraId;
  private static int width, height, rotation;
  private static int jpegW, jpegH;

  // The newest frame, replaced in place by the reader thread and read by grab().
  private static volatile byte[] rgba;
  private static volatile int frameW, frameH;
  private static volatile long frames;
  private static volatile long lastFrameAt;

  private static volatile CountDownLatch stillLatch;
  private static volatile File stillFile;
  private static volatile long stillBytes;

  // Set for the whole of close() and cleared once open() can take callbacks again. Both frame
  // listeners read it before they touch an image, because an Image's buffers belong to its reader:
  // once the reader is closed, an Image the listener is still holding points at freed native memory
  // and reading it is a SIGSEGV inside ART, not a Java exception.
  private static volatile boolean closed = true;

  // Where the camera work has got to. A camera HAL can hang without ever calling back, and a call
  // that never answers is worse than one that fails: the watchdog in MainActivity reads this and
  // answers with the stage it reached, so a timeout names the step instead of the whole feature.
  static volatile String stage = "idle";

  private CameraBridge() { }

  static synchronized boolean isOpen() { return device != null; }

  // "w h rot": the size the camera really opened with and the sensor rotation in degrees, so a
  // program can turn the frame the right way up itself.
  static synchronized String open(Context ctx, File dir, int wantW, int wantH) throws Exception {
    close();
    stage = "service";
    CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
    stage = "id_list";
    String[] ids = cm.getCameraIdList();
    if (ids.length == 0) throw new IllegalStateException("no_camera");
    String pick = null;
    for (String c : ids) {
      Integer facing = cm.getCameraCharacteristics(c).get(CameraCharacteristics.LENS_FACING);
      if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) { pick = c; break; }
    }
    if (pick == null) pick = ids[0];
    stage = "characteristics";
    CameraCharacteristics ch = cm.getCameraCharacteristics(pick);
    Integer rot = ch.get(CameraCharacteristics.SENSOR_ORIENTATION);
    rotation = rot == null ? 0 : rot.intValue();

    if (wantW <= 0) wantW = 640;
    if (wantH <= 0) wantH = 480;
    if (wantW > MAX_W) wantW = MAX_W;
    if (wantH > MAX_H) wantH = MAX_H;

    android.hardware.camera2.params.StreamConfigurationMap map =
        ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
    stage = "sizes";
    Size yuv = nearest(map.getOutputSizes(ImageFormat.YUV_420_888), wantW, wantH);
    Size jpg = nearest(map.getOutputSizes(ImageFormat.JPEG), wantW, wantH);
    if (yuv == null) throw new IllegalStateException("no_yuv_size");
    width = yuv.getWidth();
    height = yuv.getHeight();
    if (jpg == null) { jpegW = width; jpegH = height; } else { jpegW = jpg.getWidth(); jpegH = jpg.getHeight(); }

    stage = "readers";
    thread = new HandlerThread("ruu-cam");
    thread.start();
    handler = new Handler(thread.getLooper());

    yuvReader = ImageReader.newInstance(width, height, ImageFormat.YUV_420_888, FRAME_BUFFERS);
    yuvReader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
      @Override public void onImageAvailable(ImageReader r) {
        // A callback that lands after close() has begun must not touch an image: the reader it would
        // acquire from is about to be freed. The r check covers a callback from a reader an earlier
        // close() had to leave open, which is no longer this camera's reader.
        if (closed || r != yuvReader) return;
        Image img = null;
        try {
          img = r.acquireLatestImage();
          if (img == null) return;
          byte[] px = toRgba(img);
          frameW = img.getWidth();
          frameH = img.getHeight();
          rgba = px;
          frames++;
          lastFrameAt = System.currentTimeMillis();
        } catch (Throwable ignored) {
        } finally {
          if (img != null) { try { img.close(); } catch (Throwable ignored) { } }
        }
      }
    }, handler);

    jpegReader = ImageReader.newInstance(jpegW, jpegH, ImageFormat.JPEG, 2);
    jpegReader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
      @Override public void onImageAvailable(ImageReader r) {
        if (closed || r != jpegReader) return;
        Image img = null;
        try {
          img = r.acquireNextImage();
          if (img == null) return;
          ByteBuffer b = img.getPlanes()[0].getBuffer();
          byte[] jpgBytes = new byte[b.remaining()];
          b.get(jpgBytes);
          File f = stillFile;
          if (f != null) {
            File tmp = new File(f.getParentFile(), f.getName() + ".part");
            FileOutputStream o = new FileOutputStream(tmp);
            try { o.write(jpgBytes); } finally { o.close(); }
            if (f.exists()) f.delete();
            tmp.renameTo(f);
            stillBytes = jpgBytes.length;
          }
        } catch (Throwable ignored) {
        } finally {
          if (img != null) { try { img.close(); } catch (Throwable ignored) { } }
          CountDownLatch l = stillLatch;
          if (l != null) l.countDown();
        }
      }
    }, handler);

    final CountDownLatch opened = new CountDownLatch(1);
    final String[] openError = new String[1];
    cameraId = pick;
    // open() began by calling close(), which raised the flag to silence the previous session's
    // callbacks. It goes back down here, after the new readers exist and their listeners are set, so
    // a callback still arriving from a reader an earlier close() had to leave open is dropped by the
    // r != yuvReader check instead of writing a stale frame into this session.
    closed = false;
    stage = "open_camera";
    cm.openCamera(pick, new CameraDevice.StateCallback() {
      @Override public void onOpened(CameraDevice d) { stage = "opened"; device = d; opened.countDown(); }
      @Override public void onDisconnected(CameraDevice d) { openError[0] = "camera_disconnected"; try { d.close(); } catch (Throwable ignored) { } opened.countDown(); }
      @Override public void onError(CameraDevice d, int code) { openError[0] = "camera_error_" + code; try { d.close(); } catch (Throwable ignored) { } opened.countDown(); }
    }, handler);
    if (!opened.await(OPEN_TIMEOUT_MS, TimeUnit.MILLISECONDS)) { close(); throw new IllegalStateException("camera_open_timeout"); }
    if (device == null) { close(); throw new IllegalStateException(openError[0] == null ? "camera_unavailable" : openError[0]); }

    final CountDownLatch ready = new CountDownLatch(1);
    final String[] sessionError = new String[1];
    List<android.view.Surface> targets = new ArrayList<android.view.Surface>();
    targets.add(yuvReader.getSurface());
    targets.add(jpegReader.getSurface());
    stage = "session_configuring";
    device.createCaptureSession(targets, new CameraCaptureSession.StateCallback() {
      @Override public void onConfigured(CameraCaptureSession s) { stage = "session_configured"; session = s; ready.countDown(); }
      @Override public void onConfigureFailed(CameraCaptureSession s) { sessionError[0] = "session_failed"; ready.countDown(); }
    }, handler);
    if (!ready.await(OPEN_TIMEOUT_MS, TimeUnit.MILLISECONDS)) { close(); throw new IllegalStateException("session_timeout"); }
    if (session == null) { close(); throw new IllegalStateException(sessionError[0] == null ? "session_failed" : sessionError[0]); }

    CaptureRequest.Builder b = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
    b.addTarget(yuvReader.getSurface());
    stage = "repeating";
    session.setRepeatingRequest(b.build(), null, handler);
    return width + " " + height + " " + rotation;
  }

  // "<seq> <frames> <age_ms>": seq changes only when a new frame landed, so a program can poll it
  // cheaply and only grab when the number moved. age_ms is -1 when no frame has arrived at all.
  static String seq() {
    long age = lastFrameAt == 0 ? -1 : System.currentTimeMillis() - lastFrameAt;
    return frames + " " + frames + " " + age;
  }

  // "<w> <h> <rot> <seq> <bytes> <name>": the newest frame as RGBA8888 in the app's own directory.
  // Copying on every call is deliberate - the array the camera fills is replaced, not mutated, so a
  // reader is never looking at a frame that is being overwritten underneath it.
  static synchronized String grab(File dir, String name) throws Exception {
    stage = "grab";
    byte[] px = rgba;
    if (px == null) throw new IllegalStateException("no_frame_yet");
    int w = frameW, h = frameH;
    long s = frames;
    String nm = name == null || name.length() == 0 ? "cam_rgba.bin" : name;
    File out = new File(dir, nm);
    File tmp = new File(dir, nm + ".part");
    FileOutputStream o = new FileOutputStream(tmp);
    try { o.write(px); } finally { o.close(); }
    if (out.exists()) out.delete();
    if (!tmp.renameTo(out)) throw new IllegalStateException("rename_failed");
    return w + " " + h + " " + rotation + " " + s + " " + px.length + " " + nm;
  }

  // "<bytes> <name>": one JPEG from the still template, at the largest JPEG size the device has for
  // the requested area. Waits for the callback, so the reply means the bytes are on disk.
  static synchronized String still(File dir, String name) throws Exception {
    stage = "still";
    if (device == null || session == null) throw new IllegalStateException("not_open");
    String nm = name == null || name.length() == 0 ? "cam_still.jpg" : name;
    File f = new File(dir, nm);
    stillFile = f;
    stillBytes = 0;
    CountDownLatch l = new CountDownLatch(1);
    stillLatch = l;
    CaptureRequest.Builder b = device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
    b.addTarget(jpegReader.getSurface());
    try { b.set(CaptureRequest.JPEG_ORIENTATION, Integer.valueOf(rotation)); } catch (Throwable ignored) { }
    session.capture(b.build(), null, handler);
    if (!l.await(6000, TimeUnit.MILLISECONDS)) { stillLatch = null; throw new IllegalStateException("still_timeout"); }
    stillLatch = null;
    if (stillBytes <= 0) throw new IllegalStateException("still_empty");
    return stillBytes + " " + nm;
  }

  // Closing is an order, not a list. A frame callback runs on the capture thread holding an Image
  // whose buffers belong to the reader, and the reader's close() frees them. Freeing them while that
  // callback is inside toRgba() is a read of freed native memory - a SIGSEGV inside libjavacore, not
  // an exception - which is exactly the shape of the crash this order exists to prevent. So: stop
  // callbacks arriving (the flag, then the session and device that produce them), stop the thread
  // and wait for it to be gone, and only then release the readers that own the buffers.
  static synchronized String close() {
    stage = "close";
    // 1. Nothing new starts. Both listeners read the flag before touching an image, and closing the
    //    session and device stops the camera delivering frames into the readers at all.
    closed = true;
    try { if (session != null) session.stopRepeating(); } catch (Throwable ignored) { }
    try { if (session != null) session.close(); } catch (Throwable ignored) { }
    session = null;
    try { if (device != null) device.close(); } catch (Throwable ignored) { }
    device = null;
    // 2. The thread goes, and close() does not return until it has. quitSafely only asks: it lets a
    //    callback that is already running finish and drops the ones behind it, but it returns at
    //    once. Without the join, "already running" is still true on the next line, which is the bug.
    HandlerThread t = thread;
    boolean stopped = true;
    if (t != null) {
      try { t.quitSafely(); } catch (Throwable ignored) { }
      if (t != Thread.currentThread()) {
        try { t.join(JOIN_TIMEOUT_MS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        stopped = !t.isAlive();
      }
    } else if (yuvReader != null || jpegReader != null) {
      // No thread but readers still held: an earlier close() could not stop its thread, so these
      // buffers are still somebody's. Freeing them here would be the same crash one close later.
      stopped = false;
    }
    // 3. The buffers go, but only once no listener can be holding one. If the thread would not stop
    //    - a HAL call that never returned - the readers stay open on purpose: a leaked reader is the
    //    lesser failure, and closing one under a callback that is still inside it is the crash.
    if (stopped) {
      try { if (yuvReader != null) yuvReader.close(); } catch (Throwable ignored) { }
      yuvReader = null;
      try { if (jpegReader != null) jpegReader.close(); } catch (Throwable ignored) { }
      jpegReader = null;
    } else {
      // The thread outlived its join, so the readers were left open. Say so in the answer instead of
      // answering "closed" over a leak: a caller, and the device loop's own log, can count the word.
      stage = "close_thread_alive";
    }
    rgba = null;
    frameW = 0;
    frameH = 0;
    lastFrameAt = 0;
    thread = null;
    handler = null;
    cameraId = null;
    return stopped ? "closed" : "closed thread_alive";
  }

  // The nearest advertised size to the request, preferring one that is not larger than it.
  private static Size nearest(Size[] sizes, int wantW, int wantH) {
    if (sizes == null || sizes.length == 0) return null;
    Size best = null;
    long bestCost = Long.MAX_VALUE;
    for (Size s : sizes) {
      if (s.getWidth() > MAX_W || s.getHeight() > MAX_H) continue;
      long dw = s.getWidth() - wantW, dh = s.getHeight() - wantH;
      long cost = dw * dw + dh * dh;
      // A size over the request loses against any size under it at the same distance, so a 640x480
      // request does not silently become 1280x960 on a device that advertises only bigger sizes.
      if (dw > 0 || dh > 0) cost += 1L << 40;
      if (cost < bestCost) { bestCost = cost; best = s; }
    }
    if (best == null) {
      // Everything advertised is larger than the cap: take the smallest, which is the cheapest frame.
      long area = Long.MAX_VALUE;
      for (Size s : sizes) {
        long a = (long) s.getWidth() * s.getHeight();
        if (a < area) { area = a; best = s; }
      }
    }
    return best;
  }

  private static byte[] toRgba(Image img) {
    Image.Plane[] pl = img.getPlanes();
    ByteBuffer yb = pl[0].getBuffer();
    ByteBuffer ub = pl[1].getBuffer();
    ByteBuffer vb = pl[2].getBuffer();
    int w = img.getWidth(), h = img.getHeight();
    int yRow = pl[0].getRowStride(), yPix = pl[0].getPixelStride();
    int uRow = pl[1].getRowStride(), uPix = pl[1].getPixelStride();
    int vRow = pl[2].getRowStride(), vPix = pl[2].getPixelStride();
    byte[] out = new byte[w * h * 4];
    int o = 0;
    for (int j = 0; j < h; j++) {
      int yo = j * yRow, uo = (j >> 1) * uRow, vo = (j >> 1) * vRow;
      for (int i = 0; i < w; i++) {
        int y = (yb.get(yo + i * yPix) & 0xff) - 16;
        if (y < 0) y = 0;
        int u = (ub.get(uo + (i >> 1) * uPix) & 0xff) - 128;
        int v = (vb.get(vo + (i >> 1) * vPix) & 0xff) - 128;
        int r = (298 * y + 409 * v + 128) >> 8;
        int g = (298 * y - 100 * u - 208 * v + 128) >> 8;
        int b = (298 * y + 516 * u + 128) >> 8;
        if (r < 0) r = 0; else if (r > 255) r = 255;
        if (g < 0) g = 0; else if (g > 255) g = 255;
        if (b < 0) b = 0; else if (b > 255) b = 255;
        out[o] = (byte) r; out[o + 1] = (byte) g; out[o + 2] = (byte) b; out[o + 3] = (byte) 255;
        o += 4;
      }
    }
    return out;
  }
}
