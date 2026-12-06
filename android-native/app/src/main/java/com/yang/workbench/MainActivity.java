package com.yang.workbench;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/**
 * 安卓壳：单 WebView 承载与网页端同一套前端（复用 web/static 全部页面与样式），
 * 原生层只负责 iOS 壳已有的那几件事——沉浸式真彩状态栏、返回键、分级震动、
 * 装包下载、外链交给系统、深浅色跟随系统。视觉一律交给前端，壳里不注入任何样式。
 */
public class MainActivity extends Activity {

    /** 与 iOS 壳同一个站点入口 */
    private static final String HOME = "https://api.wisdomhqq.top/stocks/";
    /** 站内域名（其余一律交系统浏览器，避免在壳里跑第三方页面） */
    private static final String[] INNER_HOSTS = {"api.wisdomhqq.top", "106.53.132.252"};

    private WebView web;
    private long backAt;

    @Override
    protected void onCreate(Bundle st) {
        super.onCreate(st);
        web = new WebView(this);
        web.setBackgroundColor(isNight() ? Color.BLACK : Color.WHITE);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setOnLongClickListener(v -> true);
        web.setHapticFeedbackEnabled(true);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadsImagesAutomatically(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);                       // 不吃系统字体缩放，外观与网页端一致
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setUserAgentString(s.getUserAgentString() + " AstockAndroid/" + Version.NAME);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);

        web.setWebViewClient(new Shell());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener(new Dl());
        web.addJavascriptInterface(new Bridge(), "AstockAndroid");

        setContentView(web);
        applyBars();
        if (st != null) web.restoreState(st);
        else web.loadUrl(HOME);
    }

    /* ---------------- 系统栏：透明 + 图标随深浅色，键盘弹起背景不动 ---------------- */

    private boolean isNight() {
        int m = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return m == Configuration.UI_MODE_NIGHT_YES;
    }

    private void applyBars() {
        Window w = getWindow();
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(isNight() ? Color.BLACK : Color.WHITE);
        w.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
                | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        View d = w.getDecorView();
        int f = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        if (!isNight()) {
            f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) f |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        d.setSystemUiVisibility(f);
        if (web != null) web.setBackgroundColor(isNight() ? Color.BLACK : Color.WHITE);
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        applyBars();
    }

    /* ---------------- 返回键：先退网页历史，再退到后台（不清页面，等同 iOS 切后台） ---------------- */

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - backAt < 2000) {
            super.onBackPressed();
        } else {
            backAt = now;
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.setWebChromeClient(null);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /* ---------------- 导航 ---------------- */

    private static boolean inner(String host) {
        if (host == null) return false;
        for (String h : INNER_HOSTS) if (host.equalsIgnoreCase(h)) return true;
        return false;
    }

    private void external(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception e) {
            toast("没有可打开这个链接的应用");
        }
    }

    private final class Shell extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
            return decide(req.getUrl().toString());
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView v, String url) {
            return decide(url);
        }

        private boolean decide(String url) {
            if (url == null) return false;
            Uri u = Uri.parse(url);
            String sc = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
            if (sc.equals("http") || sc.equals("https")) {
                if (inner(u.getHost())) return false;   // 站内：留在壳里
                external(url);                          // 站外：交系统浏览器
                return true;
            }
            if (sc.equals("mailto") || sc.equals("tel") || sc.equals("sms")) {
                external(url);
                return true;
            }
            return false;                               // blob: / data: / about: 等交 WebView
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            // 安卓壳没有后台闹钟：前端点「提醒」时明确告知，而不是静默进队列
            v.evaluateJavascript(
                    "window.wkNativeAlarm=function(){try{AstockAndroid.toast('安卓版暂不支持后台提醒');}catch(e){}};",
                    null);
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onReceivedError(WebView v, int code, String desc, String url) {
            if (url != null && url.equals(HOME)) {
                v.loadDataWithBaseURL(null, offlinePage(), "text/html", "utf-8", null);
            }
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError e) {
            if (req.isForMainFrame() && HOME.equals(req.getUrl().toString())) {
                v.loadDataWithBaseURL(null, offlinePage(), "text/html", "utf-8", null);
            }
        }
    }

    private String offlinePage() {
        String bg = isNight() ? "#000000" : "#ffffff";
        String fg = isNight() ? "#f5f5f7" : "#111111";
        return "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
                + "<body style=\"margin:0;height:100vh;display:flex;align-items:center;justify-content:center;"
                + "background:" + bg + ";color:" + fg + ";font:15px -apple-system,system-ui,sans-serif\">"
                + "<div style=\"text-align:center\"><div style=\"font-size:17px;letter-spacing:.5px\">网络未连接</div>"
                + "<div style=\"margin-top:8px;color:#8e8e93;font-size:13px\">联网后重新打开即可</div>"
                + "<div style=\"margin-top:22px\"><a href=\"" + HOME + "\" style=\"color:" + fg
                + ";text-decoration:none;border:1px solid " + fg
                + ";border-radius:999px;padding:8px 22px;display:inline-block\">重试</a></div></div></body>";
    }

    private final class Chrome extends WebChromeClient {
        // target=_blank 一律同窗打开，避免壳里冒出第二个窗口
        @Override
        public boolean onCreateWindow(WebView v, boolean ui, boolean bg, android.os.Message r) {
            return false;
        }
    }

    /* ---------------- 下载：装包走系统下载器，完成后可直接安装 ---------------- */

    private static long lastDownloadId = -1L;

    private final class Dl implements DownloadListener {
        @Override
        public void onDownloadStart(String url, String ua, String cd, String mime, long len) {
            try {
                String name = android.webkit.URLUtil.guessFileName(url, cd, mime);
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                r.setMimeType(mime);
                r.addRequestHeader("User-Agent", ua);
                r.setTitle(name);
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) return;
                lastDownloadId = dm.enqueue(r);
                toast("开始下载 " + name);
            } catch (Exception e) {
                external(url);
            }
        }
    }

    /** 下载完成：apk 直接拉安装器 */
    public static class ApkReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent i) {
            if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(i.getAction())) return;
            long id = i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
            if (id < 0) return;
            DownloadManager dm = (DownloadManager) c.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) return;
            Uri uri = dm.getUriForDownloadedFile(id);
            if (uri == null) return;
            Intent open = new Intent(Intent.ACTION_VIEW);
            open.setDataAndType(uri, "application/vnd.android.package-archive");
            open.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                c.startActivity(open);
            } catch (Exception ignored) {
            }
        }
    }

    /* ---------------- JS 桥：window.AstockAndroid ---------------- */

    private void toast(String m) {
        runOnUiThread(() -> Toast.makeText(this, m, Toast.LENGTH_SHORT).show());
    }

    public class Bridge {
        @JavascriptInterface
        public String platform() {
            return Version.PLATFORM;
        }

        @JavascriptInterface
        public String version() {
            return Version.NAME;
        }

        @JavascriptInterface
        public void vibrate(String kind) {
            Vibrator vb = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vb == null || !vb.hasVibrator()) return;
            int ms = 12;
            if ("medium".equals(kind)) ms = 22;
            else if ("heavy".equals(kind)) ms = 36;
            else if ("success".equals(kind)) ms = 18;
            else if ("error".equals(kind)) ms = 45;
            if (Build.VERSION.SDK_INT >= 26) {
                vb.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                vb.vibrate(ms);
            }
        }

        @JavascriptInterface
        public void open(String url) {
            runOnUiThread(() -> external(url));
        }

        @JavascriptInterface
        public void download(String url, String name) {
            runOnUiThread(() -> {
                try {
                    String f = (name == null || name.isEmpty())
                            ? android.webkit.URLUtil.guessFileName(url, null, null) : name;
                    DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                    r.setTitle(f);
                    r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, f);
                    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                    if (dm != null) lastDownloadId = dm.enqueue(r);
                    toast("开始下载");
                } catch (Exception e) {
                    external(url);
                }
            });
        }

        @JavascriptInterface
        public void toast(String m) {
            MainActivity.this.toast(m);
        }

        @JavascriptInterface
        public void reload() {
            runOnUiThread(() -> {
                if (web != null) web.reload();
            });
        }
    }
}