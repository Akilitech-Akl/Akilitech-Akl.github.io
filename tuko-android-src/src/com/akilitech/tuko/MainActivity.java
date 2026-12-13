package com.akilitech.tuko;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.ArrayList;
import java.util.List;

/* Coquille Android de Tuko : affiche l'application web, donne accès au micro,
   à la caméra, aux photos, et affiche les notifications du téléphone. */
public class MainActivity extends Activity {
    static final String HOME = "https://akilitech-akl.github.io/tuko/";
    static final String CHANNEL = "messages";
    static final int REQ_PERM = 1, REQ_FILE = 2, REQ_NOTIF = 3;

    WebView web;
    PermissionRequest pendingPerm;
    ValueCallback<Uri[]> pendingFile;
    String pendingChat;
    int notifId = 100;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#0f1315"));
        w.setNavigationBarColor(Color.parseColor("#161b1e"));

        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Nouveaux messages Tuko");
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0f1315"));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " TukoApp/1.0");

        web.addJavascriptInterface(new Bridge(), "TukoAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("akilitech-akl.github.io".equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith("/tuko")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) {
                    v.loadDataWithBaseURL(null,
                        "<html><body style='background:#0f1315;color:#e6ecee;font-family:sans-serif;padding:40px 24px;text-align:center'>"
                        + "<h2>Tuko</h2><p>Pas de connexion pour le premier lancement.</p>"
                        + "<p style='color:#8a979d'>Connectez-vous une fois à internet : ensuite Tuko s'ouvrira même hors ligne.</p>"
                        + "<button onclick=\"location.href='" + HOME + "'\" style='margin-top:20px;padding:12px 22px;border:0;border-radius:12px;background:#2fa58b;color:#fff;font-size:16px'>Réessayer</button>"
                        + "</body></html>", "text/html", "utf-8", null);
                }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    List<String> need = new ArrayList<>();
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && !has(Manifest.permission.RECORD_AUDIO)) need.add(Manifest.permission.RECORD_AUDIO);
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && !has(Manifest.permission.CAMERA)) need.add(Manifest.permission.CAMERA);
                    }
                    if (need.isEmpty()) { request.grant(request.getResources()); return; }
                    pendingPerm = request;
                    requestPermissions(need.toArray(new String[0]), REQ_PERM);
                });
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (pendingFile != null) pendingFile.onReceiveValue(null);
                pendingFile = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("image/*");
                try { startActivityForResult(Intent.createChooser(i, "Choisir une photo"), REQ_FILE); }
                catch (Exception e) { pendingFile = null; return false; }
                return true;
            }
        });

        pendingChat = chatFrom(getIntent());
        String url = HOME;
        Uri data = getIntent().getData();
        if (data != null && data.toString().startsWith(HOME)) url = data.toString();
        if (state != null) web.restoreState(state); else web.loadUrl(url);
    }

    boolean has(String perm) { return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED; }

    String chatFrom(Intent i) { return i == null ? null : i.getStringExtra("chat"); }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String chat = chatFrom(intent);
        if (chat != null) openChat(chat);
        Uri data = intent.getData();
        if (data != null && data.toString().startsWith(HOME) && data.getFragment() != null) web.loadUrl(data.toString());
    }

    void openChat(String chat) {
        String safe = chat.replaceAll("[^a-zA-Z0-9]", "");
        web.evaluateJavascript("window.tukoOpenChat && window.tukoOpenChat('" + safe + "')", null);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code == REQ_PERM && pendingPerm != null) {
            List<String> ok = new ArrayList<>();
            for (String res : pendingPerm.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && has(Manifest.permission.RECORD_AUDIO)) ok.add(res);
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && has(Manifest.permission.CAMERA)) ok.add(res);
            }
            if (ok.isEmpty()) pendingPerm.deny(); else pendingPerm.grant(ok.toArray(new String[0]));
            pendingPerm = null;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == REQ_FILE && pendingFile != null) {
            Uri[] out = null;
            if (result == RESULT_OK && data != null && data.getData() != null) out = new Uri[]{data.getData()};
            pendingFile.onReceiveValue(out);
            pendingFile = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
    }

    @Override protected void onPause() { super.onPause(); web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

    /* Fonctions appelées depuis l'application web */
    class Bridge {
        @JavascriptInterface
        public void notify(String title, String body, String chat) {
            if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) return;
            Intent i = new Intent(MainActivity.this, MainActivity.class);
            i.putExtra("chat", chat);
            i.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(MainActivity.this, chat.hashCode(), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(MainActivity.this, CHANNEL) : new Notification.Builder(MainActivity.this);
            b.setSmallIcon(R.mipmap.ic_launcher).setContentTitle(title).setContentText(body)
                .setAutoCancel(true).setContentIntent(pi).setColor(Color.parseColor("#2fa58b"))
                .setDefaults(Notification.DEFAULT_ALL);
            getSystemService(NotificationManager.class).notify(chat.hashCode(), b.build());
        }

        @JavascriptInterface
        public boolean canNotify() {
            return Build.VERSION.SDK_INT < 33 || has(Manifest.permission.POST_NOTIFICATIONS);
        }

        @JavascriptInterface
        public void askNotify() {
            if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS))
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF));
        }

        @JavascriptInterface
        public void share(String text) {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, text);
            Intent c = Intent.createChooser(i, "Partager");
            c.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(c);
        }

        @JavascriptInterface
        public void ready() {
            runOnUiThread(() -> { if (pendingChat != null) { openChat(pendingChat); pendingChat = null; } });
        }
    }
}
