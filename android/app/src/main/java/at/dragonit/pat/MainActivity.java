package at.dragonit.pat;

import android.app.Activity;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.*;
import android.widget.*;
import android.view.ViewGroup;
import android.content.Intent;
import android.net.Uri;
import java.io.*;
import java.net.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public class MainActivity extends Activity {
    private static Process backend;
    private static int port;
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private WebView web;
    private TextView status;
    private LinearLayout layout;
    private String origin;
    private boolean closed;
    private ValueCallback<Uri[]> chooser;
    private GeolocationPermissions.Callback locationCallback;
    private String locationOrigin;
    private static final int LOCATION_REQUEST = 11;

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setFitsSystemWindows(true);
        status = new TextView(this);
        status.setPadding(24,24,24,24);
        status.setText("Starting PAT…");
        layout.addView(status);
        web = new WebView(this);
        layout.addView(web, new LinearLayout.LayoutParams(-1,0,1));
        setContentView(layout);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setGeolocationEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                return !("http".equals(u.getScheme()) && "127.0.0.1".equals(u.getHost()) && u.getPort()==port);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String requestedOrigin, GeolocationPermissions.Callback callback) {
                if (closed || origin == null || !origin.equals(requestedOrigin)) {
                    callback.invoke(requestedOrigin, false, false);
                    return;
                }
                if (hasLocationPermission()) {
                    callback.invoke(requestedOrigin, true, false);
                    return;
                }
                if (locationCallback != null) locationCallback.invoke(locationOrigin, false, false);
                locationCallback = callback;
                locationOrigin = requestedOrigin;
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATION_REQUEST);
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                try { startActivityForResult(params.createIntent(), 10); return true; }
                catch (Exception e) { chooser = null; callback.onReceiveValue(null); return true; }
            }
        });
        worker.execute(this::startBackend);
    }

    private void startBackend() {
        try {
            synchronized (MainActivity.class) {
                if (backend == null || !backend.isAlive()) {
                    try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) { port = socket.getLocalPort(); }
                    File home = getFilesDir();
                    File binary = new File(getApplicationInfo().nativeLibraryDir, "libpat.so");
                    ProcessBuilder pb = new ProcessBuilder(binary.getAbsolutePath(), "http");
                    pb.directory(home);
                    pb.environment().put("HOME", home.getAbsolutePath());
                    pb.environment().put("XDG_CONFIG_HOME", new File(home,"config").getAbsolutePath());
                    pb.environment().put("XDG_DATA_HOME", new File(home,"data").getAbsolutePath());
                    pb.environment().put("XDG_STATE_HOME", new File(home,"state").getAbsolutePath());
                    pb.environment().put("XDG_CACHE_HOME", getCacheDir().getAbsolutePath());
                    pb.environment().put("TMPDIR", getCacheDir().getAbsolutePath());
                    pb.environment().put("PAT_HTTPADDR", "127.0.0.1:"+port);
                    pb.redirectErrorStream(true);
                    pb.redirectOutput(new File(home,"android-backend.log"));
                    backend = pb.start();
                }
            }
            origin = "http://127.0.0.1:"+port;
            for (int i=0;i<120;i++) {
                if (!backend.isAlive()) throw new IOException("PAT exited: "+backend.exitValue());
                try {
                    HttpURLConnection c = (HttpURLConnection)new URL(origin).openConnection();
                    c.setConnectTimeout(500); c.setReadTimeout(500);
                    try { if(c.getResponseCode() < 500) { runOnUiThread(() -> { if (!closed) { status.setVisibility(android.view.View.GONE); web.loadUrl(origin); } }); return; } }
                    finally { c.disconnect(); }
                } catch(IOException ignored) {}
                Thread.sleep(250);
            }
            throw new IOException("PAT startup timed out");
        } catch(Exception e) {
            runOnUiThread(() -> { if(!closed) status.setText("PAT startup failed: "+e.getMessage()+"\nSee android-backend.log in app storage."); });
        }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == LOCATION_REQUEST && locationCallback != null) {
            GeolocationPermissions.Callback callback = locationCallback;
            String requestedOrigin = locationOrigin;
            locationCallback = null;
            locationOrigin = null;
            callback.invoke(requestedOrigin, !closed && hasLocationPermission(), false);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request,result,data);
        if(request==10 && chooser!=null) { chooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data)); chooser=null; }
    }
    @Override public void onBackPressed() {
        if(web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
    @Override protected void onDestroy() {
        closed=true;
        if (locationCallback != null) { locationCallback.invoke(locationOrigin, false, false); locationCallback = null; locationOrigin = null; }
        if(chooser!=null) { chooser.onReceiveValue(null); chooser=null; }
        web.destroy();
        if(isFinishing()) worker.execute(() -> { synchronized(MainActivity.class) { if(backend!=null) { backend.destroy(); backend=null; } } });
        super.onDestroy();
    }
}
