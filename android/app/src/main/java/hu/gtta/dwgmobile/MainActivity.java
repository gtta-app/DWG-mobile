package hu.gtta.dwgmobile;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String BASE = "https://" + HOST + "/";
    private static final int REQ_OPEN = 1;
    private static final int REQ_SAVE = 2;
    private static final int REQ_INSTALL_PERM = 3;
    private static final int REQ_PHOTO = 5;
    private java.io.File pendingPhoto = null;
    private static final String LEGACY_PACKAGE = "hu.cadnezo.app";
    private java.io.File pendingInstall = null;

    private WebView web;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean pageReady = false;
    private Uri pendingOpen = null;

    private final Map<String, Uri> fileTokens = new HashMap<>();
    private int tokenCounter = 0;
    private Uri currentUri = null;
    private boolean currentWritable = false;

    private ByteArrayOutputStream saveBuffer = null;
    private byte[] pendingSaveBytes = null;
    private String pendingSaveName = null;
    private String pendingSaveMime = null;
    private String pendingSaveFormat = null;
    private boolean pendingSaveExport = false;
    private static final int REQ_LOCATION = 77;
    private String geoOrigin = null;
    private android.webkit.GeolocationPermissions.Callback geoCallback = null;

    // ---- natív GPS (közvetlenül a GPS-chipről, műholdadatokkal) ----
    private static final int REQ_GPS = 78;
    private android.location.LocationManager lm = null;
    private android.location.LocationListener gpsListener = null;
    private android.location.GnssStatus.Callback gnssCb = null;
    private boolean gpsWanted = false;
    private int satUsed = 0, satVisible = 0, satDual = 0;
    private double cn0Used = 0;
    private String satByCons = "";

    private boolean hasFineLocation() {
        return checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    private void startNativeGps() {
        gpsWanted = true;
        if (lm == null) lm = (android.location.LocationManager) getSystemService(LOCATION_SERVICE);
        if (lm == null) { js("window.__native.onGpsError&&window.__native.onGpsError('na')"); return; }
        if (gpsListener != null) return; // már fut
        if (!lm.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER))
            js("window.__native.onGpsError&&window.__native.onGpsError('off')");
        gpsListener = new android.location.LocationListener() {
            @Override public void onLocationChanged(android.location.Location l) { sendFix(l); }
            @Override public void onProviderEnabled(String p) { }
            @Override public void onProviderDisabled(String p) { js("window.__native.onGpsError&&window.__native.onGpsError('off')"); }
            @Override public void onStatusChanged(String p, int st, Bundle b) { }
        };
        gnssCb = new android.location.GnssStatus.Callback() {
            @Override public void onSatelliteStatusChanged(android.location.GnssStatus st) {
                int used = 0, dual = 0; double cn = 0;
                int[] byC = new int[8];
                int n = st.getSatelliteCount();
                for (int i = 0; i < n; i++) {
                    if (!st.usedInFix(i)) continue;
                    used++; cn += st.getCn0DbHz(i);
                    int c = st.getConstellationType(i);
                    if (c >= 0 && c < byC.length) byC[c]++;
                    if (android.os.Build.VERSION.SDK_INT >= 26 && st.hasCarrierFrequencyHz(i)
                            && st.getCarrierFrequencyHz(i) < 1.3e9) dual++;
                }
                satUsed = used; satVisible = n; satDual = dual;
                cn0Used = used > 0 ? cn / used : 0;
                // 1=GPS 3=GLONASS 5=BeiDou 6=Galileo
                satByCons = "{\"gps\":" + byC[1] + ",\"glo\":" + byC[3] + ",\"bds\":" + byC[5] + ",\"gal\":" + byC[6] + "}";
            }
        };
        try {
            lm.requestLocationUpdates(android.location.LocationManager.GPS_PROVIDER, 1000, 0, gpsListener, Looper.getMainLooper());
            lm.registerGnssStatusCallback(gnssCb, ui);
        } catch (SecurityException e) {
            stopNativeGps(); gpsWanted = false;
            js("window.__native.onGpsError&&window.__native.onGpsError('perm')");
        } catch (Exception e) {
            stopNativeGps(); gpsWanted = false;
            js("window.__native.onGpsError&&window.__native.onGpsError('na')");
        }
    }

    private void stopNativeGps() {
        if (lm != null) {
            if (gpsListener != null) try { lm.removeUpdates(gpsListener); } catch (Exception ignored) { }
            if (gnssCb != null) try { lm.unregisterGnssStatusCallback(gnssCb); } catch (Exception ignored) { }
        }
        gpsListener = null; gnssCb = null;
        satUsed = 0; satVisible = 0; satDual = 0; cn0Used = 0; satByCons = "";
    }

    private void sendFix(android.location.Location l) {
        StringBuilder b = new StringBuilder("{");
        b.append("\"lat\":").append(l.getLatitude());
        b.append(",\"lon\":").append(l.getLongitude());
        b.append(",\"acc\":").append(l.hasAccuracy() ? l.getAccuracy() : 0);
        if (l.hasAltitude()) b.append(",\"alt\":").append(l.getAltitude());
        if (android.os.Build.VERSION.SDK_INT >= 26 && l.hasVerticalAccuracy()) b.append(",\"vacc\":").append(l.getVerticalAccuracyMeters());
        if (l.hasSpeed()) b.append(",\"speed\":").append(l.getSpeed());
        if (l.hasBearing()) b.append(",\"bearing\":").append(l.getBearing());
        b.append(",\"t\":").append(l.getTime());
        b.append(",\"used\":").append(satUsed).append(",\"visible\":").append(satVisible);
        b.append(",\"dual\":").append(satDual);
        b.append(",\"cn0\":").append(Math.round(cn0Used * 10) / 10.0);
        if (!satByCons.isEmpty()) b.append(",\"cons\":").append(satByCons);
        b.append("}");
        js("window.__native.onGps&&window.__native.onGps(" + b + ")");
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (gpsListener != null) stopNativeGps(); // akkumulátorkímélés: háttérben nem mérünk
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (gpsWanted && gpsListener == null && hasFineLocation()) startNativeGps();
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == REQ_GPS) {
            if (hasFineLocation()) startNativeGps();
            else { gpsWanted = false; js("window.__native.onGpsError&&window.__native.onGpsError('perm')"); }
            return;
        }
        if (requestCode == REQ_LOCATION && geoCallback != null) {
            geoCallback.invoke(geoOrigin, hasLocationPermission(), false);
            geoCallback = null;
            geoOrigin = null;
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(0x15, 0x18, 0x1c));
        // Android 15+: az alkalmazás a rendszersávok alá is rajzol (edge-to-edge),
        // ezért a tartalmat a státuszsáv, navigációs sáv, kivágás és billentyűzet területével beljebb húzzuk.
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(Color.rgb(0x20, 0x24, 0x2b));
        root.addView(web, new android.widget.FrameLayout.LayoutParams(
                android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT));
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, b;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout()
                        | android.view.WindowInsets.Type.ime());
                l = i.left; t = i.top; r = i.right; b = i.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft(); t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight(); b = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            return android.os.Build.VERSION.SDK_INT >= 30 ? android.view.WindowInsets.CONSUMED : insets.consumeSystemWindowInsets();
        });
        setContentView(root);

        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setMediaPlaybackRequiresUserGesture(true);
        ws.setTextZoom(100);
        ws.setGeolocationEnabled(true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serve(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, android.webkit.GeolocationPermissions.Callback callback) {
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                } else {
                    geoOrigin = origin;
                    geoCallback = callback;
                    requestPermissions(new String[]{
                            android.Manifest.permission.ACCESS_FINE_LOCATION,
                            android.Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                android.util.Log.d("DwgMobile", m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.loadUrl(BASE + "www/index.html");
        cleanupCache();
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) uri = intent.getData();
        else if (Intent.ACTION_SEND.equals(intent.getAction())) uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri == null) return;
        if (pageReady) deliverOpened(uri, false);
        else pendingOpen = uri;
    }

    // ------------------------------------------------------------ helyi kiszolgálás
    private WebResourceResponse serve(Uri url) {
        if (!HOST.equals(url.getHost())) return null;
        String path = url.getPath();
        if (path == null) return null;
        try {
            if (path.startsWith("/__file/")) {
                String token = Uri.decode(path.substring("/__file/".length()));
                Uri uri = fileTokens.remove(token);
                if (uri == null) return error(404);
                InputStream in = getContentResolver().openInputStream(uri);
                if (in == null) return error(404);
                WebResourceResponse r = new WebResourceResponse("application/octet-stream", null, in);
                r.setResponseHeaders(noCache());
                return r;
            }
            String asset = path.startsWith("/") ? path.substring(1) : path;
            if (asset.isEmpty()) asset = "www/index.html";
            AssetManager am = getAssets();
            InputStream in = am.open(asset, AssetManager.ACCESS_STREAMING);
            WebResourceResponse r = new WebResourceResponse(mime(asset), mime(asset).startsWith("text/") || asset.endsWith(".js") ? "utf-8" : null, in);
            Map<String, String> h = noCache();
            h.put("Access-Control-Allow-Origin", "*");
            r.setResponseHeaders(h);
            return r;
        } catch (IOException e) {
            return error(404);
        }
    }

    private static Map<String, String> noCache() {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-cache");
        return h;
    }

    private static WebResourceResponse error(int code) {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(code, code == 404 ? "Not Found" : "Error");
        return r;
    }

    private static String mime(String p) {
        String l = p.toLowerCase();
        if (l.endsWith(".html")) return "text/html";
        if (l.endsWith(".js") || l.endsWith(".mjs")) return "text/javascript";
        if (l.endsWith(".css")) return "text/css";
        if (l.endsWith(".wasm")) return "application/wasm";
        if (l.endsWith(".svg")) return "image/svg+xml";
        if (l.endsWith(".png")) return "image/png";
        if (l.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    // ------------------------------------------------------------ fájlok
    private String displayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) { }
        if (name == null) name = uri.getLastPathSegment();
        if (name == null) name = "rajz";
        int slash = name.lastIndexOf('/');
        if (slash >= 0) name = name.substring(slash + 1);
        return name;
    }

    private void deliverOpened(Uri uri, boolean fromPicker) {
        boolean writable = false;
        boolean persisted = false;
        try {
            getContentResolver().takePersistableUriPermission(uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            writable = true;
            persisted = true;
        } catch (Exception e) {
            try {
                getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                persisted = true;
            } catch (Exception ignored) { }
        }
        if (fromPicker && !writable) writable = canWrite(uri);
        currentUri = uri;
        currentWritable = writable;
        String token = "f" + (++tokenCounter);
        fileTokens.put(token, uri);
        String name = displayName(uri);
        addRecent(uri, name, persisted);
        js("window.__native.onFileOpened(" + q(token) + "," + q(name) + "," + writable + ")");
    }

    private boolean canWrite(Uri uri) {
        for (android.content.UriPermission p : getContentResolver().getPersistedUriPermissions())
            if (p.getUri().equals(uri) && p.isWritePermission()) return true;
        return false;
    }

    // ---------------- hálózati lekérések (GNSSnet, időjárás) ----------------
    private static final int HTTP_MAX = 4 * 1024 * 1024;

    private static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) {
            bo.write(buf, 0, n);
            if (bo.size() > HTTP_MAX) throw new IOException("Túl nagy válasz");
        }
        return bo.toString("UTF-8");
    }

    private static String httpsText(String url) throws IOException {
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("User-Agent", "DWGMobile (+https://github.com/gtta-app/dwg-mobile)");
        c.setRequestProperty("Accept-Language", "hu");
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            try (InputStream in = c.getInputStream()) { return readAll(in); }
        } finally {
            c.disconnect();
        }
    }

    /** Az NTRIP caster forrástáblázata (szabványos, hitelesítés nélkül lekérhető lista). */
    private static String ntripSourcetable(String host, int port) throws IOException {
        try (java.net.Socket sock = new java.net.Socket()) {
            sock.connect(new java.net.InetSocketAddress(host, port), 15000);
            sock.setSoTimeout(20000);
            String req = "GET / HTTP/1.0\r\nHost: " + host + "\r\nNtrip-Version: Ntrip/2.0\r\nUser-Agent: NTRIP DWGMobile/1.0\r\nConnection: close\r\n\r\n";
            OutputStream o = sock.getOutputStream();
            o.write(req.getBytes("US-ASCII"));
            o.flush();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            InputStream in = sock.getInputStream();
            byte[] buf = new byte[16384];
            int n;
            try {
                while ((n = in.read(buf)) > 0) {
                    bo.write(buf, 0, n);
                    if (bo.size() > HTTP_MAX) break;
                    // a tábla végén a caster nem mindig zárja a kapcsolatot
                    String tail = new String(buf, 0, n, "ISO-8859-1");
                    if (tail.contains("ENDSOURCETABLE")) break;
                }
            } catch (java.net.SocketTimeoutException e) {
                if (bo.size() == 0) throw e;
            }
            String all = bo.toString("UTF-8");
            if (!all.contains("STR;")) {
                String first = all.split("\r?\n", 2)[0];
                throw new IOException("A caster nem küldött forrástáblázatot (" + first + ")");
            }
            return all;
        }
    }

    // ---------------- legutóbbi rajzok ----------------
    private static final int RECENT_MAX = 20;
    private static final long COPY_MAX_BYTES = 60L * 1024 * 1024;

    private org.json.JSONArray recentList() {
        try {
            return new org.json.JSONArray(getSharedPreferences("recent", MODE_PRIVATE).getString("list", "[]"));
        } catch (Exception e) {
            return new org.json.JSONArray();
        }
    }

    private synchronized void storeRecent(org.json.JSONArray a) {
        getSharedPreferences("recent", MODE_PRIVATE).edit().putString("list", a.toString()).apply();
        // a listából kikerült fájlmásolatok törlése
        java.io.File dir = new java.io.File(getFilesDir(), "recent");
        java.io.File[] files = dir.listFiles();
        if (files != null) {
            java.util.HashSet<String> keep = new java.util.HashSet<>();
            for (int i = 0; i < a.length(); i++) { String c = a.optJSONObject(i).optString("copy", ""); if (!c.isEmpty()) keep.add(c); }
            for (java.io.File f : files) if (!keep.contains(f.getPath())) //noinspection ResultOfMethodCallIgnored
                f.delete();
        }
        js("window.__native.onRecentChanged && window.__native.onRecentChanged()");
    }

    private synchronized void putRecent(org.json.JSONObject entry) {
        org.json.JSONArray old = recentList();
        org.json.JSONArray a = new org.json.JSONArray();
        a.put(entry);
        for (int i = 0; i < old.length() && a.length() < RECENT_MAX; i++) {
            org.json.JSONObject o = old.optJSONObject(i);
            if (o == null || o.optString("uri").equals(entry.optString("uri"))) continue;
            a.put(o);
        }
        storeRecent(a);
    }

    /** Megjegyzi a megnyitott fájlt; ha nincs tartós hozzáférés (pl. e-mail melléklet), belső másolatot készít róla. */
    private void addRecent(Uri uri, String name, boolean persisted) {
        if ("file".equals(uri.getScheme())) return; // saját másolat újranyitása: a lista már tartalmazza
        new Thread(() -> {
            try {
                org.json.JSONObject o = new org.json.JSONObject();
                o.put("uri", uri.toString());
                o.put("name", name);
                o.put("time", System.currentTimeMillis());
                if (!persisted) {
                    java.io.File dir = new java.io.File(getFilesDir(), "recent");
                    if (!dir.exists() && !dir.mkdirs()) return;
                    java.io.File f = new java.io.File(dir, Integer.toHexString(uri.toString().hashCode()) + "_" + name.replaceAll("[\\\\/:*?\"<>|]", "_"));
                    long n = 0;
                    try (InputStream in = getContentResolver().openInputStream(uri); java.io.FileOutputStream out = new java.io.FileOutputStream(f)) {
                        if (in == null) return;
                        byte[] buf = new byte[65536];
                        int r;
                        while ((r = in.read(buf)) > 0) {
                            n += r;
                            if (n > COPY_MAX_BYTES) break;
                            out.write(buf, 0, r);
                        }
                    }
                    if (n > COPY_MAX_BYTES) { //noinspection ResultOfMethodCallIgnored
                        f.delete();
                        return; // túl nagy: nem tudjuk később újranyitni
                    }
                    o.put("copy", f.getPath());
                }
                putRecent(o);
            } catch (Exception ignored) { }
        }).start();
    }

    private void openRecent(String uriStr) {
        org.json.JSONArray a = recentList();
        for (int i = 0; i < a.length(); i++) {
            org.json.JSONObject o = a.optJSONObject(i);
            if (o == null || !o.optString("uri").equals(uriStr)) continue;
            String copy = o.optString("copy", "");
            Uri uri;
            boolean writable;
            if (!copy.isEmpty()) {
                java.io.File f = new java.io.File(copy);
                if (!f.exists()) break;
                uri = Uri.fromFile(f);
                writable = false;
            } else {
                uri = Uri.parse(uriStr);
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    if (in == null) throw new IOException();
                } catch (Exception e) {
                    break;
                }
                writable = canWrite(uri);
            }
            currentUri = copy.isEmpty() ? uri : null;
            currentWritable = writable;
            String token = "f" + (++tokenCounter);
            fileTokens.put(token, uri);
            try { o.put("time", System.currentTimeMillis()); } catch (Exception ignored) { }
            putRecent(o);
            js("window.__native.onFileOpened(" + q(token) + "," + q(o.optString("name")) + "," + writable + ")");
            return;
        }
        js("window.__native.onRecentMissing && window.__native.onRecentMissing(" + q(uriStr) + ")");
    }

    private void removeRecentEntry(String uriStr) {
        org.json.JSONArray old = recentList();
        org.json.JSONArray a = new org.json.JSONArray();
        for (int i = 0; i < old.length(); i++) {
            org.json.JSONObject o = old.optJSONObject(i);
            if (o != null && !o.optString("uri").equals(uriStr)) a.put(o);
        }
        if (!uriStr.isEmpty()) {
            try { getContentResolver().releasePersistableUriPermission(Uri.parse(uriStr),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); } catch (Exception ignored) { }
        }
        storeRecent(a);
    }

    private void js(String code) {
        ui.post(() -> web.evaluateJavascript(code, null));
    }

    private static String q(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '<': b.append("\\u003c"); break;
                default:
                    if (c < 0x20 || c == 0x2028 || c == 0x2029) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        return b.append('"').toString();
    }

    private void writeTo(Uri uri, byte[] data) throws IOException {
        ContentResolver cr = getContentResolver();
        OutputStream os;
        try {
            os = cr.openOutputStream(uri, "wt");
        } catch (Exception e) {
            os = cr.openOutputStream(uri, "w");
        }
        if (os == null) throw new IOException("Nem írható célhely");
        try (OutputStream o = os) {
            o.write(data);
            o.flush();
        }
    }

    /** Induláskor: a frissítés telepítője (a frissítés után már nem kell) és a régi megosztott fájlok törlése. */
    private void cleanupCache() {
        new Thread(() -> {
            java.io.File dir = new java.io.File(getCacheDir(), "share");
            java.io.File[] files = dir.listFiles();
            if (files == null) return;
            long now = System.currentTimeMillis();
            for (java.io.File f : files) {
                boolean apk = f.getName().toLowerCase().endsWith(".apk");
                if (apk || now - f.lastModified() > 24L * 3600 * 1000) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }).start();
    }

    // ---------------- frissítés telepítése az alkalmazáson belül ----------------
    private boolean canInstall() {
        return android.os.Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls();
    }

    private void updateDone(boolean ok, String msg) {
        js("window.__native.onUpdateDone && window.__native.onUpdateDone(" + ok + "," + q(msg == null ? "" : msg) + ")");
    }

    private void launchInstall(java.io.File f) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(ShareProvider.uriFor(f), "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(i);
            updateDone(true, "");
        } catch (Exception e) {
            updateDone(false, "A telepítő nem indítható: " + e.getMessage());
        }
    }

    private void downloadUpdate(String url) {
        new Thread(() -> {
            java.io.File dir = new java.io.File(getCacheDir(), "share");
            java.io.File f = new java.io.File(dir, "dwg-mobile-update.apk");
            try {
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("Nem hozható létre: " + dir);
                java.net.HttpURLConnection c = null;
                String u = url;
                // átirányítások követése (github.com → raw.githubusercontent.com)
                for (int hop = 0; hop < 6; hop++) {
                    c = (java.net.HttpURLConnection) new java.net.URL(u).openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                        u = new java.net.URL(new java.net.URL(u), c.getHeaderField("Location")).toString();
                        if (!u.startsWith("https://")) throw new IOException("Nem biztonságos átirányítás");
                        c.disconnect();
                        continue;
                    }
                    if (code != 200) throw new IOException("HTTP " + code);
                    break;
                }
                long total = c.getContentLengthLong();
                long done = 0;
                int lastPct = -1;
                try (InputStream in = c.getInputStream(); java.io.FileOutputStream out = new java.io.FileOutputStream(f)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        int pct = total > 0 ? (int) (done * 100 / total) : -1;
                        if (pct != lastPct) {
                            lastPct = pct;
                            final String m = pct >= 0 ? pct + "%" : (done / 1024) + " kB";
                            ui.post(() -> js("window.__native.onUpdateProgress && window.__native.onUpdateProgress(" + q(m) + ")"));
                        }
                    }
                } finally {
                    c.disconnect();
                }
                // ellenőrzés: ugyanaz az alkalmazás, újabb verzió
                android.content.pm.PackageManager pm = getPackageManager();
                android.content.pm.PackageInfo np = pm.getPackageArchiveInfo(f.getPath(), 0);
                if (np == null) throw new IOException("A letöltött fájl nem érvényes telepítőcsomag.");
                if (!getPackageName().equals(np.packageName)) throw new IOException("A letöltött csomag nem ehhez az alkalmazáshoz tartozik.");
                android.content.pm.PackageInfo cur = pm.getPackageInfo(getPackageName(), 0);
                long nc = android.os.Build.VERSION.SDK_INT >= 28 ? np.getLongVersionCode() : np.versionCode;
                long cc = android.os.Build.VERSION.SDK_INT >= 28 ? cur.getLongVersionCode() : cur.versionCode;
                if (nc <= cc) throw new IOException("A letöltött verzió nem újabb a telepítettnél.");
                ui.post(() -> {
                    if (canInstall()) {
                        launchInstall(f);
                    } else {
                        pendingInstall = f;
                        js("window.__native.onUpdateProgress && window.__native.onUpdateProgress('engedély')");
                        try {
                            startActivityForResult(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + getPackageName())), REQ_INSTALL_PERM);
                        } catch (Exception e) {
                            pendingInstall = null;
                            updateDone(false, "Engedélyezd a Beállítások → Alkalmazások → DWG Mobile → Ismeretlen alkalmazások telepítése opciót.");
                        }
                    }
                });
            } catch (Exception e) {
                final String m = String.valueOf(e.getMessage());
                ui.post(() -> updateDone(false, m));
            }
        }).start();
    }

    private void saved(boolean ok, String name, String msg) {
        js("window.__native.onSaved(" + ok + "," + q(name == null ? "" : name) + "," + q(msg == null ? "" : msg) + ")");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PHOTO) {
            java.io.File f = pendingPhoto;
            pendingPhoto = null;
            if (resultCode == RESULT_OK && f != null && f.length() > 0) {
                String token = "p" + (++tokenCounter);
                fileTokens.put(token, Uri.fromFile(f));
                js("window.__native.onPhoto&&window.__native.onPhoto(" + q(token) + "," + q(f.getName()) + ")");
            } else {
                if (f != null) f.delete();
                js("window.__native.onPhoto&&window.__native.onPhoto(null,'')");
            }
            return;
        }
        if (requestCode == REQ_INSTALL_PERM) {
            java.io.File f = pendingInstall;
            pendingInstall = null;
            if (f != null) {
                if (canInstall()) launchInstall(f);
                else updateDone(false, "Az alkalmazás nem kapott engedélyt a frissítés telepítéséhez.");
            }
            return;
        }
        if (requestCode == REQ_OPEN) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) deliverOpened(data.getData(), true);
        } else if (requestCode == REQ_SAVE) {
            byte[] bytes = pendingSaveBytes;
            pendingSaveBytes = null;
            if (resultCode != RESULT_OK || data == null || data.getData() == null || bytes == null) {
                saved(false, null, "cancel");
                return;
            }
            Uri uri = data.getData();
            new Thread(() -> {
                try {
                    writeTo(uri, bytes);
                    try {
                        getContentResolver().takePersistableUriPermission(uri,
                                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    } catch (Exception ignored) { }
                    if (!pendingSaveExport) {
                        currentUri = uri;
                        currentWritable = true;
                        addRecent(uri, displayName(uri), true);
                    }
                    saved(true, displayName(uri), null);
                } catch (Exception e) {
                    saved(false, null, e.getMessage());
                }
            }).start();
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.__native && window.__native.onBack) ? window.__native.onBack() : false", value -> {
            if (!"true".equals(value)) MainActivity.super.onBackPressed();
        });
    }

    // ------------------------------------------------------------ JS híd
    private class Bridge {
        @JavascriptInterface
        public void ready() {
            ui.post(() -> {
                pageReady = true;
                if (pendingOpen != null) {
                    Uri u = pendingOpen;
                    pendingOpen = null;
                    deliverOpened(u, false);
                }
            });
        }

        @JavascriptInterface
        public void openFile() {
            ui.post(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                try {
                    startActivityForResult(i, REQ_OPEN);
                } catch (Exception e) {
                    js("window.__native.onSaved(false,'','Nem található fájlkezelő')");
                }
            });
        }

        @JavascriptInterface
        public void saveBegin() {
            saveBuffer = new ByteArrayOutputStream(1 << 20);
        }

        @JavascriptInterface
        public void saveChunk(String b64) {
            if (saveBuffer == null) saveBuffer = new ByteArrayOutputStream(1 << 20);
            byte[] b = Base64.decode(b64, Base64.DEFAULT);
            saveBuffer.write(b, 0, b.length);
        }

        @JavascriptInterface
        public void saveCommit(String mode, String name, String mime) {
            final byte[] bytes = saveBuffer == null ? new byte[0] : saveBuffer.toByteArray();
            saveBuffer = null;
            if ("overwrite".equals(mode) && currentUri != null && currentWritable) {
                final Uri uri = currentUri;
                new Thread(() -> {
                    try {
                        writeTo(uri, bytes);
                        saved(true, displayName(uri), null);
                    } catch (Exception e) {
                        // ha nem írható, kérjünk új helyet
                        ui.post(() -> launchCreate(bytes, name, mime));
                    }
                }).start();
                return;
            }
            pendingSaveExport = "export".equals(mode);
            ui.post(() -> launchCreate(bytes, name, mime));
        }

        @JavascriptInterface
        public void setDirty(boolean dirty) { }

        /** Az előzőleg saveChunk-kal átadott tartalmat ideiglenes fájlba írja és megnyitja/megosztja. */
        @JavascriptInterface
        public void shareCommit(String action, String name, String mime) {
            final byte[] bytes = saveBuffer == null ? new byte[0] : saveBuffer.toByteArray();
            saveBuffer = null;
            ui.post(() -> {
                try {
                    java.io.File dir = new java.io.File(getCacheDir(), "share");
                    if (!dir.exists() && !dir.mkdirs()) throw new IOException("Nem hozható létre: " + dir);
                    String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                    java.io.File f = new java.io.File(dir, safe);
                    try (java.io.FileOutputStream fo = new java.io.FileOutputStream(f)) { fo.write(bytes); }
                    Uri uri = ShareProvider.uriFor(f);
                    Intent i;
                    if ("send".equals(action)) {
                        i = new Intent(Intent.ACTION_SEND);
                        i.setType(mime);
                        i.putExtra(Intent.EXTRA_STREAM, uri);
                        i.putExtra(Intent.EXTRA_SUBJECT, safe);
                    } else {
                        i = new Intent(Intent.ACTION_VIEW);
                        i.setDataAndType(uri, mime);
                    }
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    i.setClipData(android.content.ClipData.newRawUri(safe, uri));
                    startActivity(Intent.createChooser(i, "send".equals(action) ? "Megosztás" : "Megnyitás ezzel"));
                    js("window.__native.onShared && window.__native.onShared(true,'')");
                } catch (android.content.ActivityNotFoundException e) {
                    js("window.__native.onShared && window.__native.onShared(false," + q("Nincs olyan alkalmazás, ami megnyitja (telepítsd a Google Earth-öt).") + ")");
                } catch (Exception e) {
                    js("window.__native.onShared && window.__native.onShared(false," + q(String.valueOf(e.getMessage())) + ")");
                }
            });
        }

        @JavascriptInterface
        public void openUrl(String url) {
            ui.post(() -> {
                try {
                    Uri u = Uri.parse(url);
                    if (!"https".equals(u.getScheme())) return;
                    Intent i = new Intent(Intent.ACTION_VIEW, u);
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception e) {
                    js("window.__native.onSaved(false,'','Nem nyitható meg: " + "' + " + q(url) + ")");
                }
            });
        }

        /** Lekérés a WebView CORS-korlátozása nélkül, csak engedélyezett gépekről. Válasz: window.__native.onHttp(id, ok, text). */
        @JavascriptInterface
        public void httpGet(String id, String url) {
            new Thread(() -> {
                String res;
                boolean ok = false;
                try {
                    Uri u = Uri.parse(url);
                    String host = u.getHost() == null ? "" : u.getHost();
                    if ("ntrip".equals(u.getScheme()) && (host.equals("ntrip1.gnssnet.hu") || host.equals("ntrip2.gnssnet.hu"))) {
                        res = ntripSourcetable(host, u.getPort() > 0 ? u.getPort() : 2101);
                    } else if ("https".equals(u.getScheme()) && (host.equals("www.gnssnet.hu") || host.equals("api.open-meteo.com") || host.equals("nominatim.openstreetmap.org") || host.equals("monitor.gnssnet.hu")
                            || host.equals("www.corrigo.hu") || host.equals("portal.corrigo.hu"))) {
                        res = httpsText(url);
                    } else {
                        throw new IOException("Nem engedélyezett cím");
                    }
                    ok = true;
                } catch (Exception e) {
                    res = String.valueOf(e.getMessage());
                }
                final String body = res;
                final boolean fok = ok;
                ui.post(() -> js("window.__native.onHttp && window.__native.onHttp(" + q(id) + "," + fok + "," + q(body) + ")"));
            }).start();
        }

        @JavascriptInterface
        public String getRecent() { return recentList().toString(); }

        @JavascriptInterface
        public void openRecent(String uri) { ui.post(() -> MainActivity.this.openRecent(uri)); }

        @JavascriptInterface
        public void removeRecent(String uri) { ui.post(() -> removeRecentEntry(uri)); }

        @JavascriptInterface
        public void clearRecent() {
            ui.post(() -> {
                org.json.JSONArray a = recentList();
                for (int i = 0; i < a.length(); i++) {
                    try { getContentResolver().releasePersistableUriPermission(Uri.parse(a.optJSONObject(i).optString("uri")),
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); } catch (Exception ignored) { }
                }
                storeRecent(new org.json.JSONArray());
            });
        }

        @JavascriptInterface
        public void installUpdate(String url) {
            if (url == null || !url.startsWith("https://")) { ui.post(() -> updateDone(false, "Érvénytelen letöltési cím")); return; }
            downloadUpdate(url);
        }

        @JavascriptInterface
        public boolean legacyInstalled() {
            try {
                getPackageManager().getPackageInfo(LEGACY_PACKAGE, 0);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void uninstallLegacy() {
            ui.post(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + LEGACY_PACKAGE)));
                } catch (Exception ignored) { }
            });
        }

        @JavascriptInterface
        public String getVersion() {
            try {
                android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                long code = android.os.Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
                return "{\"name\":" + q(pi.versionName) + ",\"code\":" + code + "}";
            } catch (Exception e) {
                return "{}";
            }
        }

        /** Kamera indítása; a kész kép a window.__native.onPhoto(token, név) hívással érkezik. */
        @JavascriptInterface
        public void takePhoto() {
            ui.post(() -> {
                try {
                    java.io.File dir = new java.io.File(getCacheDir(), "photo");
                    if (!dir.exists() && !dir.mkdirs()) throw new IOException("Nem hozható létre: " + dir);
                    // régi, ott maradt képek törlése
                    java.io.File[] old = dir.listFiles();
                    if (old != null) for (java.io.File o : old) if (System.currentTimeMillis() - o.lastModified() > 3600_000L) o.delete();
                    java.io.File f = new java.io.File(dir, "IMG_" + System.currentTimeMillis() + ".jpg");
                    if (!f.createNewFile() && !f.exists()) throw new IOException("Nem hozható létre: " + f);
                    Uri out = ShareProvider.photoUriFor(f);
                    Intent i = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE);
                    i.putExtra(android.provider.MediaStore.EXTRA_OUTPUT, out);
                    i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    i.setClipData(android.content.ClipData.newRawUri("photo", out));
                    pendingPhoto = f;
                    startActivityForResult(i, REQ_PHOTO);
                } catch (android.content.ActivityNotFoundException e) {
                    pendingPhoto = null;
                    js("window.__native.onPhoto&&window.__native.onPhoto(null," + q("Nem található kameraalkalmazás.") + ")");
                } catch (Exception e) {
                    pendingPhoto = null;
                    js("window.__native.onPhoto&&window.__native.onPhoto(null," + q(String.valueOf(e.getMessage())) + ")");
                }
            });
        }

        /** Az előzőleg saveChunk-kal átadott JPEG mentése a Galériába (Képek/DWG Mobile). */
        @JavascriptInterface
        public void savePhotoCommit(String name) {
            final byte[] bytes = saveBuffer == null ? new byte[0] : saveBuffer.toByteArray();
            saveBuffer = null;
            if (android.os.Build.VERSION.SDK_INT < 29) {
                // Android 9 és régebbi: a rendszer mentési ablaka
                pendingSaveExport = true;
                ui.post(() -> launchCreate(bytes, name, "image/jpeg"));
                return;
            }
            new Thread(() -> {
                try {
                    android.content.ContentValues v = new android.content.ContentValues();
                    v.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, name);
                    v.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                    v.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, android.os.Environment.DIRECTORY_PICTURES + "/DWG Mobile");
                    v.put(android.provider.MediaStore.Images.Media.IS_PENDING, 1);
                    ContentResolver cr = getContentResolver();
                    Uri uri = cr.insert(android.provider.MediaStore.Images.Media.getContentUri(android.provider.MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
                    if (uri == null) throw new IOException("A Galériába nem menthető");
                    try (OutputStream o = cr.openOutputStream(uri)) {
                        if (o == null) throw new IOException("A Galériába nem menthető");
                        o.write(bytes);
                    }
                    v.clear();
                    v.put(android.provider.MediaStore.Images.Media.IS_PENDING, 0);
                    cr.update(uri, v, null, null);
                    js("window.__native.onPhotoSaved&&window.__native.onPhotoSaved(true," + q("Képek / DWG Mobile / " + name) + ")");
                } catch (Exception e) {
                    js("window.__native.onPhotoSaved&&window.__native.onPhotoSaved(false," + q(String.valueOf(e.getMessage())) + ")");
                }
            }).start();
        }

        @JavascriptInterface
        public void gpsStart() {
            ui.post(() -> {
                gpsWanted = true;
                if (hasFineLocation()) startNativeGps();
                else requestPermissions(new String[]{
                        android.Manifest.permission.ACCESS_FINE_LOCATION,
                        android.Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_GPS);
            });
        }

        @JavascriptInterface
        public void gpsStop() {
            ui.post(() -> { gpsWanted = false; stopNativeGps(); });
        }

        @JavascriptInterface
        public void exitApp() {
            ui.post(MainActivity.this::finish);
        }
    }

    private void launchCreate(byte[] bytes, String name, String mime) {
        pendingSaveBytes = bytes;
        pendingSaveName = name;
        pendingSaveMime = mime;
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(pendingSaveExport && mime != null ? mime : "application/octet-stream");
        i.putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(i, REQ_SAVE);
        } catch (Exception e) {
            pendingSaveBytes = null;
            saved(false, null, "Nem található fájlkezelő a mentéshez");
        }
    }

    @Override
    protected void onDestroy() {
        stopNativeGps();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
