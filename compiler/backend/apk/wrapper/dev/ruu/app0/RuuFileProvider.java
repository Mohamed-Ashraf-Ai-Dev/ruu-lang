package dev.ruu.app0;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

// The provider that gives a camera app somewhere to write.
//
// channel::camera_capture hands the photo to whatever camera app the device has, through
// ACTION_IMAGE_CAPTURE and EXTRA_OUTPUT. That output has to be a URI the camera app may write, and
// on API 30+ a MediaStore item that is still pending is refused to every app but the one that
// inserted it: the camera app dies with "Only owner is able to interact with pending item
// content://media/..." and no photo ever comes back. This provider is the documented answer - a
// content:// URI from the app's own provider, over a file in the app's own cache.
//
// The authority is the application id plus ".ruufileprovider", never a constant: two apps built with
// this toolchain would otherwise declare the same authority, and the second one fails to install
// with "Provider already installed". A user building two of their own apps must be able to install
// both, so the suffix is resolved from the running package at every call site.
public class RuuFileProvider extends ContentProvider {
  public static final String SUFFIX = ".ruufileprovider";
  // One directory, under the app's own cache, so nothing this provider hands out outlives a capture.
  private static final String DIR = "ruu-capture";

  public static String authority(Context c) {
    return c.getPackageName() + SUFFIX;
  }

  public static File dir(Context c) {
    File d = new File(c.getCacheDir(), DIR);
    if (!d.exists()) d.mkdirs();
    return d;
  }

  public static Uri uriFor(Context c, File f) {
    return new Uri.Builder().scheme("content").authority(authority(c)).appendPath(f.getName()).build();
  }

  // The file behind a URI this provider handed out, or null when the URI is not one of ours. The
  // caller deletes it after the copy: the cache file is the camera's scratch output, not a copy the
  // app keeps, and leaving it behind would grow the cache with every capture.
  public static File fileForUri(Context c, Uri uri) {
    if (uri == null) return null;
    if (!authority(c).equals(uri.getAuthority())) return null;
    String name = uri.getLastPathSegment();
    if (name == null || name.length() == 0 || name.indexOf('/') >= 0 || name.indexOf("..") >= 0) return null;
    return new File(dir(c), name);
  }

  @Override public boolean onCreate() { return true; }

  @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    File f = fileForUri(getContext(), uri);
    if (f == null) throw new FileNotFoundException("not a capture uri: " + uri);
    // "rw" from the camera app writes; "r" from our own read-back must not truncate what it reads.
    int flags = ParcelFileDescriptor.MODE_READ_ONLY;
    if (mode != null && mode.indexOf('w') >= 0) {
      flags = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE;
    }
    return ParcelFileDescriptor.open(f, flags);
  }

  // Camera apps ask for the name and the size before they write; a provider that answers null here
  // is one some of them refuse to use.
  @Override public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
    File f = fileForUri(getContext(), uri);
    if (f == null) return null;
    String[] cols = projection != null ? projection : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
    MatrixCursor c = new MatrixCursor(cols, 1);
    Object[] row = new Object[cols.length];
    for (int i = 0; i < cols.length; i++) {
      if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
      else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = Long.valueOf(f.length());
      else row[i] = null;
    }
    c.addRow(row);
    return c;
  }

  @Override public String getType(Uri uri) { return "image/jpeg"; }

  @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException("read only"); }

  @Override public int delete(Uri uri, String selection, String[] selectionArgs) {
    File f = fileForUri(getContext(), uri);
    if (f == null) return 0;
    return f.delete() ? 1 : 0;
  }

  @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
    throw new UnsupportedOperationException("read only");
  }
}
