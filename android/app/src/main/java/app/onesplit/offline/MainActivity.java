package app.onesplit.offline;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/app/index.html";
    private static final int PICK = 11, SAVE = 12;
    private static final int MAX_IMPORT_BYTES = 32 * 1024 * 1024;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final AtomicBoolean picking = new AtomicBoolean(), saving = new AtomicBoolean();
    private LedgerStore store;
    private WebView web;
    private FrameLayout safeArea;
    private Uri pendingExport;
    private boolean restoredExport;
    private volatile String pendingImport;
    private boolean ready;
    private final java.util.ArrayList<String> deferred = new java.util.ArrayList<>();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        android.content.pm.PackageInfo provider = WebView.getCurrentWebViewPackage();
        if (provider == null || needsWebViewUpdate(provider.versionName)) {
            android.widget.TextView notice = new android.widget.TextView(this);
            notice.setGravity(android.view.Gravity.CENTER);
            notice.setPadding(36, 36, 36, 36);
            notice.setTextSize(18);
            notice.setText("请先更新 Android 系统 WebView\n\n一块分账需要 105 或更高版本。请在系统应用商店更新 Android System WebView 或系统提供的浏览器组件，再重新打开一块分账。");
            setContentView(notice);
            return;
        }
        store = new LedgerStore(this);
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // Small display preferences use localStorage; ledger data always uses SQLite.
        settings.setDomStorageEnabled(true);
        WebView.setWebContentsDebuggingEnabled(
                (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        if (Build.VERSION.SDK_INT >= 33 && settings.isAlgorithmicDarkeningAllowed())
            settings.setAlgorithmicDarkeningAllowed(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new LocalAssets());
        web.addJavascriptInterface(store, "OneSplitStorage");
        web.addJavascriptInterface(new SystemBridge(), "OneSplitNative");
        if (state != null) {
            String saved = state.getString("pendingExport");
            pendingExport = saved == null ? null : Uri.parse(saved);
            restoredExport = pendingExport != null;
            saving.set(restoredExport);
        }
        safeArea = new FrameLayout(this);
        safeArea.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            safeArea.setOnApplyWindowInsetsListener((container, insets) -> {
                android.graphics.Insets box = insets.getInsets(WindowInsets.Type.systemBars() |
                        WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                // Inset the native child bounds. Some WebViews draw their HTML viewport
                // across their own padding, placing HTML controls under the system bars.
                container.setPadding(box.left, box.top, box.right, box.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(safeArea);
        safeArea.requestApplyInsets();
        configureScreen();
        web.loadUrl(START);
    }

    private static boolean needsWebViewUpdate(String version) {
        if (version == null) return false;
        java.util.regex.Matcher major = java.util.regex.Pattern.compile("^([0-9]{1,4})\\.").matcher(version);
        return major.find() && Integer.parseInt(major.group(1)) < 105;
    }

    private void configureScreen() {
        Configuration config = getResources().getConfiguration();
        boolean dark = (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int background = Color.parseColor(dark ? "#182720" : "#F7F7EF");
        safeArea.setBackgroundColor(background);
        web.setBackgroundColor(background);
        web.getSettings().setTextZoom(Math.round(config.fontScale * 100));
        getWindow().setStatusBarColor(background);
        getWindow().setNavigationBarColor(background);
        if (Build.VERSION.SDK_INT >= 30 && getWindow().getInsetsController() != null) {
            int light = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : light, light);
        } else {
            web.setSystemUiVisibility(dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (web != null) configureScreen();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (pendingExport != null) state.putString("pendingExport", pendingExport.toString());
    }

    @Override public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("window.dispatchEvent(new Event('onesplit-back',{cancelable:true}))", allowed -> {
            if (!"false".equals(allowed) && !isFinishing()) super.onBackPressed();
        });
    }

    private final class LocalAssets extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            return !START.equals(req.getUrl().toString());
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri uri = req.getUrl();
            String path = uri.getPath();
            if (!"https".equals(uri.getScheme()) || !HOST.equals(uri.getAuthority()) || path == null ||
                    !path.startsWith("/app/") || !path.matches("/app/[A-Za-z0-9_./-]+") || path.contains(".."))
                return missing();
            String lower = path.toLowerCase(Locale.ROOT);
            String mime;
            if (lower.endsWith(".html")) mime = "text/html";
            else if (lower.endsWith(".js") || lower.endsWith(".mjs")) mime = "application/javascript";
            else if (lower.endsWith(".css")) mime = "text/css";
            else if (lower.endsWith(".json")) mime = "application/json";
            else if (lower.endsWith(".svg")) mime = "image/svg+xml";
            else if (lower.endsWith(".png")) mime = "image/png";
            else if (lower.endsWith(".woff2")) mime = "font/woff2";
            else mime = "application/octet-stream";
            try {
                Map<String,String> headers = new HashMap<>();
                headers.put("X-Content-Type-Options", "nosniff");
                headers.put("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'");
                return new WebResourceResponse(mime, mime.startsWith("image/") ? null : "utf-8", 200, "OK",
                        headers, getAssets().open(path.substring(5)));
            } catch (IOException err) { return missing(); }
        }
        private WebResourceResponse missing() {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
        }
        @Override public void onPageFinished(WebView view, String url) {
            if (!START.equals(url)) return;
            ready = true;
            for (String script : deferred) web.evaluateJavascript(script, null);
            deferred.clear();
        }
    }

    private void dispatch(String name, String json) {
        String script = "window.dispatchEvent(new CustomEvent(" + JSONObject.quote(name) + ",{detail:" + json + "}))";
        deliverScript(script);
    }

    private void deliverScript(String script) {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (ready) web.evaluateJavascript(script, null); else deferred.add(script);
        });
    }

    private void fileResult(boolean ok, boolean cancelled, String message) {
        // A recreated WebView has no promise waiting for the original save callback.
        if (restoredExport) {
            restoredExport = false;
            saving.set(false);
            if (!cancelled) nativeMessage(message);
            return;
        }
        saving.set(false);
        dispatch("onesplit-file", "{\"ok\":" + ok + ",\"cancelled\":" + cancelled + ",\"message\":" + JSONObject.quote(message) + "}");
    }

    private void nativeMessage(String text) {
        runOnUiThread(() -> Toast.makeText(this, text, Toast.LENGTH_SHORT).show());
    }

    private final class SystemBridge {
        @JavascriptInterface public String readImportPart(int offset) {
            String value = pendingImport;
            if (value == null || offset < 0 || offset >= value.length()) return "";
            int end = Math.min(value.length(), offset + 65536);
            if (end < value.length() && Character.isHighSurrogate(value.charAt(end - 1))) --end;
            return value.substring(offset, end);
        }
        @JavascriptInterface public void finishImport() {
            pendingImport = null;
            picking.set(false);
        }
        @JavascriptInterface public boolean copyText(String text) {
            if (text == null || text.length() > LedgerStore.MAX_BYTES) return false;
            try {
                getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("一块分账", text));
                return true;
            } catch (RuntimeException e) { return false; }
        }
        @JavascriptInterface public boolean shareText(String text) {
            if (text == null || text.isEmpty() || text.length() > 250000) return false;
            Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
            runOnUiThread(() -> presentShare(send));
            return true;
        }
        @JavascriptInterface public boolean shareFile(String name, String mime, String base64) {
            File file = prepareFile(name, mime, base64);
            if (file == null) return false;
            Uri uri = ShareProvider.uriFor(file);
            Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri(name, uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            runOnUiThread(() -> presentShare(send));
            return true;
        }
        @JavascriptInterface public boolean saveFile(String name, String mime, String base64) {
            if (!saving.compareAndSet(false, true)) return false;
            File file = prepareFile(name, mime, base64);
            if (file == null) { saving.set(false); return false; }
            runOnUiThread(() -> {
                pendingExport = ShareProvider.uriFor(file);
                try {
                    Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(mime);
                    save.addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE, file.getName());
                    startActivityForResult(save, SAVE);
                } catch (RuntimeException e) {
                    pendingExport = null;
                    fileResult(false, false, "无法打开系统保存窗口");
                }
            });
            return true;
        }
        @JavascriptInterface public boolean pickBackup() {
            if (!picking.compareAndSet(false, true)) return false;
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
                    startActivityForResult(intent, PICK);
                } catch (RuntimeException e) {
                    picking.set(false); dispatch("onesplit-import-error", JSONObject.quote("无法打开系统文件选择器"));
                }
            });
            return true;
        }
    }

    private File prepareFile(String name, String mime, String encoded) {
        if (name == null || !ShareProvider.mime(name).equals(mime) || encoded == null || encoded.length() > 48 * 1024 * 1024)
            return null;
        try {
            File file = ShareProvider.prepare(this, name);
            try (FileOutputStream dest = new FileOutputStream(file)) {
                dest.write(Base64.decode(encoded, Base64.DEFAULT));
            }
            return file;
        } catch (IllegalArgumentException | IOException e) { return null; }
    }

    private void presentShare(Intent send) {
        try { startActivity(Intent.createChooser(send, "分享至")); }
        catch (RuntimeException e) { nativeMessage("未找到能打开此内容的应用"); }
    }

    private String readBackup(Uri selected) throws IOException {
        try (InputStream src = getContentResolver().openInputStream(selected)) {
            if (src == null) throw new IOException("Unreadable document");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[65536];
            int n;
            while ((n = src.read(chunk)) != -1) {
                if (buf.size() + n > MAX_IMPORT_BYTES) throw new IOException("Too large");
                buf.write(chunk, 0, n);
            }
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(buf.toByteArray())).toString();
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK && request != SAVE) return;
        Uri selected = data == null ? null : data.getData();
        boolean cancelled = result != RESULT_OK || selected == null;
        if (request == PICK) {
            // The picker can outlive the page that asked for it. Never restore a
            // busy flag for an interrupted read, or later imports stay blocked.
            if (!picking.get()) {
                if (!cancelled) nativeMessage("页面已重新加载，请重新选择备份文件");
                return;
            }
            if (cancelled) { picking.set(false); dispatch("onesplit-import-cancel", "null"); return; }
            io.execute(() -> {
                try {
                    pendingImport = readBackup(selected);
                    // Keep each WebView bridge message small even for a multi-megabyte backup.
                    deliverScript("(function(){var parts=[],part,offset=0;try{"
                            + "while((part=OneSplitNative.readImportPart(offset))){parts.push(part);offset+=part.length;}"
                            + "window.dispatchEvent(new CustomEvent('onesplit-import',{detail:parts.join('')}));"
                            + "}finally{OneSplitNative.finishImport();}})()");
                } catch (CharacterCodingException e) {
                    picking.set(false);
                    dispatch("onesplit-import-error", JSONObject.quote("备份编码有误，请选择完整的 UTF-8 文件"));
                } catch (IOException | RuntimeException e) {
                    picking.set(false);
                    dispatch("onesplit-import-error", JSONObject.quote("无法读取备份，文件须在 32 MiB 以内"));
                }
            });
        } else {
            Uri outgoing = pendingExport;
            pendingExport = null;
            if (cancelled) { fileResult(false, true, ""); return; }
            io.execute(() -> {
                try (InputStream src = new FileInputStream(ShareProvider.resolve(this, outgoing));
                     OutputStream dst = getContentResolver().openOutputStream(selected, "wt")) {
                    if (dst == null) throw new IOException("Unwritable document");
                    byte[] chunk = new byte[65536];
                    int n;
                    while ((n = src.read(chunk)) != -1) dst.write(chunk, 0, n);
                } catch (Exception e) { fileResult(false, false, "文件保存失败"); return; }
                fileResult(true, false, "文件已保存");
            });
        }
    }

    @Override public void onDestroy() {
        io.shutdown();
        if (web != null) {
            web.removeJavascriptInterface("OneSplitNative");
            web.removeJavascriptInterface("OneSplitStorage");
            web.destroy();
        }
        if (store != null) store.close();
        super.onDestroy();
    }
}
