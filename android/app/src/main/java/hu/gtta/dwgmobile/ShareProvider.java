package hu.gtta.dwgmobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/** Az exportált (megosztásra szánt) fájlokat szolgálja ki más alkalmazásoknak, csak olvasásra. */
public class ShareProvider extends ContentProvider {
    public static final String AUTHORITY = "hu.gtta.dwgmobile.share";

    public static Uri uriFor(File f) {
        return Uri.parse("content://" + AUTHORITY + "/" + Uri.encode(f.getName()));
    }

    /** A kameraalkalmazás ide írja a fényképet (írható URI). */
    public static Uri photoUriFor(File f) {
        return Uri.parse("content://" + AUTHORITY + "/photo/" + Uri.encode(f.getName()));
    }

    private boolean isPhoto(Uri uri) {
        java.util.List<String> seg = uri.getPathSegments();
        return seg.size() == 2 && "photo".equals(seg.get(0));
    }

    private File fileFor(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null || name.contains("/") || name.contains("..")) throw new FileNotFoundException();
        File f = new File(new File(getContext().getCacheDir(), isPhoto(uri) ? "photo" : "share"), name);
        if (!f.exists()) throw new FileNotFoundException();
        return f;
    }

    @Override public boolean onCreate() { return true; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (isPhoto(uri) && mode != null && mode.contains("w"))
            return ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.parseMode(mode));
        return ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        String n = uri.getLastPathSegment();
        if (n != null && n.toLowerCase().endsWith(".kml")) return "application/vnd.google-earth.kml+xml";
        if (n != null && n.toLowerCase().endsWith(".kmz")) return "application/vnd.google-earth.kmz";
        if (n != null && n.toLowerCase().endsWith(".dxf")) return "application/dxf";
        if (n != null && n.toLowerCase().endsWith(".jpg")) return "image/jpeg";
        if (n != null && n.toLowerCase().endsWith(".apk")) return "application/vnd.android.package-archive";
        return "application/octet-stream";
    }

    @Override
    public Cursor query(Uri uri, String[] proj, String sel, String[] args, String sort) {
        try {
            File f = fileFor(uri);
            MatrixCursor c = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
            c.addRow(new Object[]{f.getName(), f.length()});
            return c;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override public Uri insert(Uri uri, ContentValues v) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
