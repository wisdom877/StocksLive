package com.yang.workbench;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import org.json.JSONArray;
import org.json.JSONObject;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * WebView 壳：只做系统栏 / 返回键 / 后台通知 / 密钥注入；布局样式交互全部归网页。
 * 静态资源优先读内置 assets（离线秒开），接口走线上；平板自动注入 wkHD 复用 HD 布局。
 */
final class Shell {

    static final String TAG = "YangShell";
    /** 网页 origin：静态走本地拦截，接口走网络，localStorage/cookie 都落在这个域上。 */
    static final String ORIGIN = "https://api.wisdomhqq.top/stocks/";
    private static final String PREFIX = "/stocks/static/";

    /** 打包进 assets 的网页文件（热更同一清单）。 */
    static final String[] WEB_FILES = {
            "app-base.js", "app-boot.js", "app-chart.js", "app-detail.js", "app-note.js",
            "app-standby.js", "app-tag.js", "app-trend.js", "app-work.js",
            "glass.css", "glass.js", "hd.js", "style.css", "style-hd.css",
            "icon-180.png", "icon-512.png", "manifest.webmanifest"
    };

    private final Activity a;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newFixedThreadPool(2);

    private FrameLayout root;
    private WebView web;
    private LinearLayout errBox;
    private TextView errMsg;
    private boolean rendered;
    private long lastBack;
    private String pendingTab;

    Shell(Activity act) {
        this.a = act;
        seedAssets(act);
    }

    /** 装新包就用包内网页：versionName 变了就清掉旧热更目录。
        否则旧热更目录里的 static 会盖住包内修好的文件（表现为"改了网页但 App 里没变"）。 */
    private static void seedAssets(Activity act) {
        try {
            android.content.pm.PackageInfo pi = act.getPackageManager().getPackageInfo(act.getPackageName(), 0);
            String vn = pi.versionName;
            if (vn == null || vn.isEmpty()) return;
            vn = vn + "-" + pi.versionCode;   // 同一版本号不同构建号（b1/b2）也要重新播种
            android.content.SharedPreferences sp = act.getSharedPreferences("yang_wb", 0);
            if (vn.equals(sp.getString("seedVer", ""))) return;
            rmTree(new File(act.getFilesDir(), "web"));
            sp.edit().putString("seedVer", vn).remove("webVer").apply();
            Log.i(TAG, "assets seed -> " + vn);
        } catch (Throwable t) {
            Log.w(TAG, "seed skip", t);
        }
    }

    private static void rmTree(File f) {
        try {
            if (f == null) return;
            if (f.isDirectory()) {
                File[] cs = f.listFiles();
                if (cs != null) for (File c : cs) rmTree(c);
            }
            f.delete();
        } catch (Throwable ignored) {}
    }

    // ---------------------------------------------------------------- 视图

    View root() {
        root = new FrameLayout(a);
        root.setBackgroundColor(bg());
        web = newWebView();
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(buildErr());
        return root;
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private WebView newWebView() {
        WebView w = new WebView(a);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " YangShell/1.0");
        w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        // 系统滚动条一律不出：安卓原生 WebView 的竖条不受 CSS ::-webkit-scrollbar 控制
        w.setVerticalScrollBarEnabled(false);
        w.setHorizontalScrollBarEnabled(false);
        w.setScrollbarFadingEnabled(true);
        w.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        // 滚动条：全部关掉（网页侧 CSS 管不到 WebView 原生滚动条）
        w.setVerticalScrollBarEnabled(false);
        w.setHorizontalScrollBarEnabled(false);
        w.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        w.setScrollbarFadingEnabled(true);
        w.setBackgroundColor(bg());
        w.setLongClickable(false);
        w.setHapticFeedbackEnabled(false);
        w.addJavascriptInterface(new Bridge(), "Native");

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        try { cm.setAcceptThirdPartyCookies(w, true); } catch (Throwable ignored) {}
        syncCookie();

        w.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return route(r.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return local(r.getUrl());
            }
            @Override public void onPageFinished(WebView v, String url) {
                ui.postDelayed(Shell.this::probe, 1200);
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, android.webkit.WebResourceError e) {
                if (r.isForMainFrame()) showErr("网页没打开", "检查网络后重试");
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                Log.w(TAG, "render gone");
                ui.post(() -> { hideErr(); reload(); });
                return true;
            }
        });
        w.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean gesture, android.os.Message msg) {
                if (msg.obj instanceof WebView.WebViewTransport) {
                    WebView.WebViewTransport t = (WebView.WebViewTransport) msg.obj;
                    t.setWebView(v);   // 不开新窗口：同窗口加载
                }
                return true;
            }
        });
        return w;
    }

    private LinearLayout buildErr() {
        errBox = new LinearLayout(a);
        errBox.setOrientation(LinearLayout.VERTICAL);
        errBox.setGravity(Gravity.CENTER);
        errBox.setBackgroundColor(bg());
        errBox.setVisibility(View.GONE);
        TextView t = new TextView(a);
        t.setTextColor(0xFF888888);
        t.setTextSize(15);
        t.setGravity(Gravity.CENTER);
        errBox.addView(t, new LinearLayout.LayoutParams(-1, -2));
        errMsg = t;
        Button b = new Button(a);
        b.setText("重试");
        b.setAllCaps(false);
        b.setOnClickListener(v -> { hideErr(); reload(); });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(120), dp(44));
        lp.topMargin = dp(20);
        errBox.addView(b, lp);
        return errBox;
    }

    private void showErr(String title, String sub) {
        ui.post(() -> {
            if (errMsg != null) errMsg.setText(title + "\n" + sub);
            if (errBox != null) errBox.setVisibility(View.VISIBLE);
        });
    }

    private void hideErr() {
        if (errBox != null) errBox.setVisibility(View.GONE);
    }

    // ---------------------------------------------------------------- 加载

    /** index.html：优先热更目录，否则内置 assets。 */
    void load() {
        reload();
        pool.execute(this::checkUpdate);
    }

    void reload() {
        ui.post(() -> {
            try {
                String html = readIndex();
                if (html == null) { showErr("内置页面缺失", "请重新安装"); return; }
                web.loadDataWithBaseURL(ORIGIN, inject(html), "text/html", "utf-8", null);
                rendered = false;
            } catch (Throwable t) {
                Log.e(TAG, "load", t);
                showErr("页面加载失败", t.getClass().getSimpleName());
            }
        });
    }

    private String readIndex() {
        String v = activeVer();
        if (v != null) {
            String s = readFile(new File(webDir(v), "index.html"));
            if (s != null) return s;
        }
        return readAsset("web/index.html");
    }

    /** 文档开始前注入：wkHD（平板）、壳能力 shim、密钥头补丁、主题同步。 */
    private String inject(String html) {
        String key = Store.key(a);
        String js = (hd() ? "window.wkHD=true;try{document.documentElement.classList.add('wk-hd')}catch(e){}" : "")
                + shellJs(key);
        String css = "<style>:root{--sat:0px;--sat-min:0px}</style>";
        String tag = css + "<script>" + js + "</script>";
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?i)<head[^>]*>").matcher(html);
        if (!m.find()) return tag + html;
        return html.substring(0, m.end()) + tag + html.substring(m.end());
    }

    /** 回给网页的真实状态：auth=yes|no|ask，pending=已排条数，err=精确闹钟被关时的说明。 */
    private String stateJs(int pending) {
        String auth;
        try {
            if (Alarm.notifOn(a)) auth = "yes";
            else if (Store.prefs(a).getBoolean("notif_asked", false)) auth = "no";
            else auth = "ask";
        } catch (Throwable t) { auth = "yes"; }
        String err = "";
        try { if (!Alarm.exactOn(a)) err = "系统未允许精确闹钟，提醒可能晚几分钟"; } catch (Throwable ignored) {}
        return "window.wkNativeState&&window.wkNativeState(1,1,0,{auth:'" + auth + "',pending:"
                + pending + ",err:'" + err + "'})";
    }

    /** 点通知进来要落到那条提醒上：minute 先存着，等页面真出来了再交出去。 */
    private String pendingMinute;

    void setMinute(String m) {
        if (m == null || m.isEmpty()) return;
        pendingMinute = m;
        if (web != null) flushMinute();
    }

    private void flushMinute() {
        if (pendingMinute == null || web == null) return;
        String m = pendingMinute.replace("\\", "\\\\").replace("'", "\\'");
        pendingMinute = null;
        try { web.evaluateJavascript("window.wkNativeMinute&&window.wkNativeMinute('" + m + "')", null); } catch (Throwable ignored) {}
    }

    /** 打开本应用的通知设置（Android 8+ 直接进渠道页，更老的进应用详情）。 */
    private void openNotifSettings() {
        try {
            Intent i;
            if (Build.VERSION.SDK_INT >= 26) {
                i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, a.getPackageName());
            } else {
                i = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + a.getPackageName()));
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            a.startActivity(i);
        } catch (Throwable ignored) {}
    }

    private static String shellJs(String key) {
        String k = key == null ? "" : key.replace("\\", "\\\\").replace("\"", "\\\"");
        return "(function(){try{var K=\"" + k + "\";"
                + "window.wkNativeCap={ring:0,vibe:1,haptic:1,dim:1};"
                + "window.wkHaptic=function(s,i){try{Native.haptic(String(s||''),Number(i)||0);return true}catch(e){return false}};"
                + "window.wkBrightness=function(on){try{Native.brightness(!!on);return true}catch(e){return false}};"
                + "if(!navigator.vibrate){navigator.vibrate=function(ms){try{Native.vibrate(Number(ms)||15);return true}catch(e){return true}};}"
                + "window.Capacitor=window.Capacitor||{};window.Capacitor.Plugins=window.Capacitor.Plugins||{};"
                + "if(!window.Capacitor.Plugins.DndLive){window.Capacitor.Plugins.DndLive={"
                + "start:function(){return Promise.resolve({id:'wk'})},update:function(){return Promise.resolve()},"
                + "end:function(){return Promise.resolve()},isSupported:function(){return Promise.resolve({supported:false})}};}"
                + "if(K){var of=window.fetch;if(of){window.fetch=function(i,o){try{var u=typeof i==='string'?i:(i&&i.url)||'';"
                + "if(u.indexOf('/api/')>=0){o=o||{};var h=new Headers(o.headers||{});if(!h.has('X-App-Key'))h.set('X-App-Key',K);"
                + "o.headers=h;o.credentials=o.credentials||'include';}}catch(e){}return of.call(window,i,o)};}"
                + "var op=XMLHttpRequest.prototype.open,st=XMLHttpRequest.prototype.setRequestHeader,sd=XMLHttpRequest.prototype.send;"
                + "XMLHttpRequest.prototype.open=function(m,u){this.__u=u;return op.apply(this,arguments)};"
                + "XMLHttpRequest.prototype.setRequestHeader=function(n,v){this.__h=this.__h||{};this.__h[String(n).toLowerCase()]=1;return st.apply(this,arguments)};"
                + "XMLHttpRequest.prototype.send=function(b){try{if(String(this.__u||'').indexOf('/api/')>=0&&!(this.__h&&this.__h['x-app-key']))st.call(this,'X-App-Key',K)}catch(e){}return sd.apply(this,arguments)};}"
                + "try{new MutationObserver(function(){var d=document.documentElement.getAttribute('data-theme')==='dark';"
                + "try{Native.themeBar(d?'#000000':'#f5f5f7',d)}catch(e){}}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});}catch(e){}"
                + "window.webkit=window.webkit||{};window.webkit.messageHandlers=window.webkit.messageHandlers||{};"+"window.webkit.messageHandlers.wkNative={postMessage:function(o){try{Native.wkNative(JSON.stringify(o||{}));}catch(e){}}};"+"window.__wkShell=1;"
                + "}catch(e){}})();";
    }

    /** 静态资源拦截：/stocks/static/x → 本地文件；接口一律放行给网络。 */
    private WebResourceResponse local(Uri u) {
        try {
            String p = u.getPath();
            if (p == null || !p.startsWith(PREFIX)) return null;
            String name = p.substring(PREFIX.length());
            if (name.contains("/") || name.contains("..")) return null;
            boolean known = false;
            for (String f : WEB_FILES) if (f.equals(name)) { known = true; break; }
            if (!known) return null;
            byte[] data = readLocal(name);
            if (data == null) return null;
            WebResourceResponse r = new WebResourceResponse(mime(name), enc(name), new ByteArrayInputStream(data));
            r.setStatusCodeAndReasonPhrase(200, "OK");
            return r;
        } catch (Throwable t) {
            Log.w(TAG, "local " + u, t);
            return null;
        }
    }

    private byte[] readLocal(String name) {
        String v = activeVer();
        if (v != null) {
            File f = new File(webDir(v), "static/" + name);
            if (f.isFile()) {
                try (InputStream in = new FileInputStream(f)) { return readAll(in); } catch (Throwable ignored) {}
            }
        }
        try (InputStream in = a.getAssets().open("web/static/" + name)) { return readAll(in); }
        catch (Throwable t) { return null; }
    }

    private boolean route(Uri u) {
        if (u == null) return true;
        String host = u.getHost() == null ? "" : u.getHost().toLowerCase();
        if (host.equals("api.wisdomhqq.top") || host.equals("106.53.132.252")) return false;
        String sc = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
        if (sc.equals("http") || sc.equals("https")) {
            try { a.startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Throwable ignored) {}
        }
        return true;
    }

    /** 渲染探针：1.2s 后还没出现 tabbar 就当失败，给重试卡。 */
    private void probe() {
        if (web == null) return;
        web.evaluateJavascript("(function(){try{return (document.querySelector('.tabbar')?1:0)+':'+(document.body?document.body.innerText.length:0)}catch(e){return '0:0'}})()", v -> {
            if (rendered) return;
            String s = v == null ? "" : v.replace("\"", "");
            String[] p = s.split(":");
            boolean ok = p.length == 2 && "1".equals(p[0]);
            try { ok = ok && Integer.parseInt(p[1].trim()) > 40; } catch (Throwable t) { ok = false; }
            if (ok) {
                rendered = true; hideErr();
                // 页面真出来了才告诉它「这台机器有原生提醒」：网页据此把日程推过来（sync），
                // 壳写入快照、排系统闹钟，再把真实条数回传，面板那行才会显示「已排 N 条」
                try {
                    int n = Alarm.reschedule(a);
                    web.evaluateJavascript(stateJs(n), null);
                    flushMinute();
                } catch (Throwable ignored) {}
                return;
            }
            showErr("页面没渲染出来", "点重试，或返回重登一次");
        });
    }

    // ---------------------------------------------------------------- 行为

    boolean back() {
        if (errBox != null && errBox.getVisibility() == View.VISIBLE) { hideErr(); return true; }
        if (web == null) return true;
        if (web.canGoBack()) { web.goBack(); return true; }
        final long now = System.currentTimeMillis();
        // loadData 起页时 canGoBack 恒 false，网页用 pushState 推进的层级要问 history
        web.evaluateJavascript("(function(){try{return (history.length>1)?'1':'0'}catch(e){return '0'}})()", v -> {
            if (v != null && v.contains("1")) { web.evaluateJavascript("history.back()", null); return; }
            if (now - lastBack < 2000) { a.finish(); return; }
            lastBack = now;
            Toast.makeText(a, "再按一次退出", Toast.LENGTH_SHORT).show();
        });
        return true;
    }

    void openTab(String tab) {
        if (tab == null) return;
        pendingTab = tab;
        ui.postDelayed(this::applyTab, 2500);
    }

    private void applyTab() {
        if (web == null || pendingTab == null) return;
        String t = pendingTab;
        pendingTab = null;
        String sel = "work".equals(t) ? "#tab-work" : ("news".equals(t) ? "#tab-news" : "[data-view=hold]");
        web.evaluateJavascript("(function(){try{var e=document.querySelector('" + sel + "');if(e)e.click();}catch(e){}})()", null);
    }

    void destroy() {
        try { if (web != null) { web.loadUrl("about:blank"); web.destroy(); web = null; } } catch (Throwable ignored) {}
        pool.shutdownNow();
    }

    // ---------------------------------------------------------------- 形态与主题

    /** 平板（Android 标准 600dp 线）自动走 HD；设置里可强制。 */
    private boolean hd() {
        boolean force = a.getSharedPreferences("yang_wb", 0).getBoolean("forceHd", false);
        if (force) return true;
        Configuration c = a.getResources().getConfiguration();
        if (Build.VERSION.SDK_INT >= 17) return c.smallestScreenWidthDp >= 600;
        return c.screenWidthDp >= 600;
    }

    void themeBar(String color, boolean dark) {
        ui.post(() -> {
            try {
                int c = Color.parseColor(color);
                a.getWindow().setStatusBarColor(c);
                a.getWindow().setNavigationBarColor(c);
                if (root != null) root.setBackgroundColor(c);
                int flags = a.getWindow().getDecorView().getSystemUiVisibility();
                if (Build.VERSION.SDK_INT >= 23) {
                    flags = dark ? (flags & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)
                            : (flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
                }
                if (Build.VERSION.SDK_INT >= 26) {
                    flags = dark ? (flags & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR)
                            : (flags | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
                }
                a.getWindow().getDecorView().setSystemUiVisibility(flags);
            } catch (Throwable ignored) {}
        });
    }

    private int bg() {
        try { return Store.dark(a) ? 0xFF000000 : 0xFFF5F5F7; } catch (Throwable t) { return 0xFF000000; }
    }

    // ---------------------------------------------------------------- 热更

    private String activeVer() {
        String v = a.getSharedPreferences("yang_wb", 0).getString("webVer", "");
        if (v.isEmpty()) return null;
        return new File(webDir(v), "index.html").isFile() ? v : null;
    }

    private File webDir(String v) {
        return new File(new File(a.getFilesDir(), "web"), v);
    }

    /** 拉 VERSION 比对，不同就逐文件下到 filesDir/web/<ver>/，全部成功才切换（失败静默）。 */
    private void checkUpdate() {
        try {
            String remote = http(ORIGIN + "VERSION", 6000).trim();
            if (remote.isEmpty() || !remote.matches("[0-9A-Za-z._-]{1,32}")) return;
            String cur = a.getSharedPreferences("yang_wb", 0).getString("webVer", "");
            if (remote.equals(cur)) return;
            String apkVer = a.getPackageManager().getPackageInfo(a.getPackageName(), 0).versionName;
            if (apkVer != null && cmpVer(remote, apkVer) <= 0) return;   // 线上不比包内新就不动
            File dir = webDir(remote);
            File st = new File(dir, "static");
            if (!st.isDirectory() && !st.mkdirs()) return;
            for (String f : WEB_FILES) {
                byte[] b = httpBytes(ORIGIN + "static/" + f, 20000);
                if (b == null || b.length < 16) return;      // 任何一个失败就整轮放弃
                try (OutputStream o = new FileOutputStream(new File(st, f))) { o.write(b); }
            }
            byte[] idx = httpBytes(ORIGIN, 20000);
            if (idx == null || idx.length < 1024) return;
            try (OutputStream o = new FileOutputStream(new File(dir, "index.html"))) { o.write(idx); }
            a.getSharedPreferences("yang_wb", 0).edit().putString("webVer", remote).apply();
            Log.i(TAG, "web updated -> " + remote);
            // 下完立刻换页：以前要用户手动关掉 App 再开才生效，结果改了样式却一直看旧版（反复踩）
            ui.postDelayed(() -> {
                try {
                    if (!rendered) return;
                    Toastx.show(a, "已更新到 " + remote);
                    reload();
                } catch (Throwable ignored) {}
            }, 700);
        } catch (Throwable t) {
            Log.w(TAG, "update skip: " + t);
        }
    }

    /** 简易版本比较：0.0.12 > 0.0.11；无法解析时按字符串比。 */
    private static int cmpVer(String x, String y) {
        try {
            String[] a1 = x.split("[^0-9]"), b1 = y.split("[^0-9]");
            for (int i = 0; i < Math.max(a1.length, b1.length); i++) {
                int ai = i < a1.length && !a1[i].isEmpty() ? Integer.parseInt(a1[i]) : 0;
                int bi = i < b1.length && !b1[i].isEmpty() ? Integer.parseInt(b1[i]) : 0;
                if (ai != bi) return ai < bi ? -1 : 1;
            }
            return 0;
        } catch (Throwable t) {
            return x.compareTo(y);
        }
    }

    private String http(String url, int timeout) throws Exception {
        byte[] b = httpBytes(url, timeout);
        return b == null ? "" : new String(b, StandardCharsets.UTF_8);
    }

    private byte[] httpBytes(String url, int timeout) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(timeout);
            c.setRequestProperty("X-App-Key", Store.key(a));
            c.setRequestProperty("User-Agent", "YangShell/1.0");
            if (c.getResponseCode() / 100 != 2) return null;
            try (InputStream in = c.getInputStream()) { return readAll(in); }
        } catch (Throwable t) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private String lastCookie = "";

    private void syncCookie() {
        try {
            String ck = Store.cookie(a);
            if (ck == null) ck = "";
            lastCookie = ck;
            String v = ck.contains("=") ? ck.substring(ck.indexOf('=') + 1) : ck;
            // 空值也要写：换账号/退出后必须把旧的 sk 清掉，否则网页一直拿旧会话请求，满屏「获取失败」
            CookieManager.getInstance().setCookie("https://api.wisdomhqq.top",
                    v.isEmpty() ? "sk=; path=/stocks; Max-Age=0" : "sk=" + v + "; path=/stocks");
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {}
    }

    /** 回前台时补一次：账号在别处改过（原生账户页换密钥/退出）也能立刻生效。 */
    public void resyncCookie() {
        try {
            String ck = Store.cookie(a);
            if (ck == null) ck = "";
            if (ck.equals(lastCookie)) return;
            syncCookie();
            if (web != null) web.reload();
        } catch (Throwable ignored) {}
    }

    // ---------------------------------------------------------------- 工具

    private String readAsset(String path) {
        try (InputStream in = a.getAssets().open(path)) {
            byte[] b = readAll(in);
            return new String(b, StandardCharsets.UTF_8);
        } catch (Throwable t) { return null; }
    }

    private String readFile(File f) {
        try (InputStream in = new FileInputStream(f)) { return new String(readAll(in), StandardCharsets.UTF_8); }
        catch (Throwable t) { return null; }
    }

    private static String mime(String n) {
        if (n.endsWith(".js")) return "application/javascript";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".webmanifest")) return "application/manifest+json";
        return "application/octet-stream";
    }

    private static String enc(String n) {
        return n.endsWith(".png") ? null : "utf-8";
    }

    private int dp(int v) { return Math.round(v * a.getResources().getDisplayMetrics().density); }

    static byte[] readAll(InputStream in) throws java.io.IOException {
        java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(8192);
        byte[] b = new byte[8192];
        int n;
        while ((n = in.read(b)) > 0) o.write(b, 0, n);
        return o.toByteArray();
    }

    // ---------------------------------------------------------------- 桥（白名单 6 个，全部无返回值）

    final class Bridge {
        @JavascriptInterface public void haptic(String style, float intensity) {
            try {
                int ms;
                if ("light".equals(style)) ms = 8;
                else if ("medium".equals(style)) ms = 16;
                else if ("heavy".equals(style)) ms = 28;
                else if ("final".equals(style)) ms = 40;
                else ms = 10 + Math.round(Math.max(0f, Math.min(1f, intensity)) * 20);
                vibrate(ms);
            } catch (Throwable ignored) {}
        }
        @JavascriptInterface public void vibrate(int ms) {
            try {
                if (ms <= 0) ms = 15;
                if (Build.VERSION.SDK_INT >= 26) {
                    android.os.Vibrator v = (android.os.Vibrator) a.getSystemService(Activity.VIBRATOR_SERVICE);
                    if (v != null && v.hasAmplitudeControl()) {
                        v.vibrate(android.os.VibrationEffect.createOneShot(Math.min(ms, 60), Math.min(255, 60 + ms * 4)));
                        return;
                    }
                }
                android.os.Vibrator v = (android.os.Vibrator) a.getSystemService(Activity.VIBRATOR_SERVICE);
                if (v != null) v.vibrate(Math.min(ms, 60));
            } catch (Throwable ignored) {}
        }
        @JavascriptInterface public void brightness(boolean on) { /* 待机降亮：壳侧预留，暂不动系统亮度 */ }
        @JavascriptInterface public void themeBar(String color, boolean dark) { Shell.this.themeBar(color, dark); }
        @JavascriptInterface public void account() {
            try { a.startActivity(new Intent(a, AccountActivity.class)); } catch (Throwable ignored) {}
        }
        /** 网页「到点提醒」桥：接收 {cmd:"sync", tasks:[{id,title,when,...}]}，
            写入本地快照并按分钟重排系统闹钟，再把真实状态回传给 window.wkNativeState。 */
        @JavascriptInterface public void wkNative(String json) {
            try {
                JSONObject o = new JSONObject(json == null || json.isEmpty() ? "{}" : json);
                String cmd = o.optString("cmd", "");
                if ("openSettings".equals(cmd)) { a.runOnUiThread(Shell.this::openNotifSettings); return; }
                if (!"sync".equals(cmd)) return;
                JSONArray tasks = o.optJSONArray("tasks");
                JSONArray out = new JSONArray();
                if (tasks != null) {
                    for (int i = 0; i < tasks.length(); i++) {
                        JSONObject t = tasks.optJSONObject(i);
                        if (t == null) continue;
                        String when = t.optString("when", "");
                        if (when.length() < 16) continue;
                        JSONObject n = new JSONObject();
                        n.put("title", t.optString("title", ""));
                        n.put("due_at", when);
                        n.put("done", 0);
                        out.put(n);
                    }
                }
                JSONObject snap = new JSONObject();
                snap.put("tasks", out);
                Store.setSnap(a, "work", snap.toString());
                final int pending = Alarm.ensureAndReschedule(a);
                final String js = stateJs(pending);
                a.runOnUiThread(() -> { try { if (web != null) web.evaluateJavascript(js, null); } catch (Throwable ignored) {} });
            } catch (Throwable ignored) {}
        }
        @JavascriptInterface public void openExternal(String url) {
            try { a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Throwable ignored) {}
        }
    }
}
