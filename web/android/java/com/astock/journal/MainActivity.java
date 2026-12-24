package com.astock.journal;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JsResult;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/**
 * A股日刊 —— 内嵌 H5 的原生壳。
 * 启动时带 ?k=<appkey> 换取 365 天 cookie，用户无需输入密码。
 *
 * 站点地址和 appkey 由构建脚本注入 SiteConfig.java，不要直接改构建产物。
 */
public class MainActivity extends Activity {

    private WebView web;
    // C-37: JS bridge 限源——记录主框架当前 URL，bridge 只在本站页面上可用。
    // （addJavascriptInterface 对 WebView 里所有页面/frame 都注入，不限源的话
    // 任何被加载进来的外站页面都能调 account/copy/openExternal。）
    private volatile String currentUrl = "";

    private boolean onSitePage() {
        String u = currentUrl;
        return u != null && (u.startsWith(SiteConfig.BASE)
                || u.equals(SiteConfig.SITE_ORIGIN)
                || u.startsWith(SiteConfig.SITE_ORIGIN + "/"));
    }

    // C-43: 站外 scheme 白名单——http/https 与音乐 App scheme 放行给系统，
    // 其余（intent/file/javascript/tel/sms/market 等）一律拦截不拉起。
    private static boolean externalSchemeAllowed(String scheme) {
        if (scheme == null) return false;
        switch (scheme.toLowerCase(java.util.Locale.ROOT)) {
            case "http": case "https":
            case "music": case "musics": case "itms": case "itmss":
            case "qqmusic": case "orpheus":
                return true;
            default:
                return false;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        web = new WebView(this);
        web.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setBackgroundColor(0xFFF5F5F7);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setSupportZoom(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " AStockJournal/2.5 YangAndroid/1.0");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url == null) return true;
                if (url.startsWith(SiteConfig.BASE) || url.startsWith(SiteConfig.SITE_ORIGIN + "/")) {
                    return false;
                }
                // C-43: 站外只放行白名单 scheme，其余拦截（不拉起任意 App）
                Uri uri = Uri.parse(url);
                if (!externalSchemeAllowed(uri.getScheme())) return true;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url,
                                      android.graphics.Bitmap favicon) {
                currentUrl = url == null ? "" : url;
                super.onPageStarted(view, url, favicon);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                currentUrl = url == null ? "" : url;
                // 把 ?k= 换来的 cookie 落盘，重启后可直接复用
                CookieManager.getInstance().flush();
                super.onPageFinished(view, url);
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton("好", (d, w) -> result.confirm())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton("确定", (d, w) -> result.confirm())
                        .setNegativeButton("取消", (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }
        });

        // 前端契约 window.Native：account/openExternal/copy（与 iOS 壳同名）
        web.addJavascriptInterface(new Object() {
            @android.webkit.JavascriptInterface
            public void account() {
                if (!onSitePage()) return;   // C-37: 非本站页面不许触发换 cookie
                // 重新用 appkey 换 cookie（cookie 过期/被清时前端点「账户」走这里）
                runOnUiThread(() -> web.loadUrl(SiteConfig.BASE + "?k=" + SiteConfig.APP_KEY));
            }

            @android.webkit.JavascriptInterface
            public void openExternal(String url) {
                if (!onSitePage()) return;   // C-37: bridge 限源
                if (url == null) return;
                String u = url.trim();
                // C-43: 只放行 http/https 与音乐 App scheme（按解析出的 scheme 判，
                // 不用前缀匹配，避免大小写/空白绕过），与前端白名单一致
                if (!externalSchemeAllowed(Uri.parse(u).getScheme())) return;
                runOnUiThread(() -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)));
                    } catch (Exception ignored) {
                    }
                });
            }

            @android.webkit.JavascriptInterface
            public void copy(String text) {
                if (!onSitePage()) return;   // C-37: bridge 限源
                android.content.ClipboardManager cm =
                        (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null && text != null) {
                    cm.setPrimaryClip(android.content.ClipData.newPlainText("A股日刊", text));
                }
            }
        }, "Native");

        // 下载（APK/文件）交系统浏览器处理，WebView 本身不下载
        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            // C-43: 下载同样只放行 http/https
            Uri uri = url == null ? null : Uri.parse(url);
            if (uri == null || !externalSchemeAllowed(uri.getScheme())) return;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
            }
        });

        setContentView(web);
        // 已有登录 cookie 就不带 ?k=（密钥不进 URL/历史）；没有/过期才换一次
        String cookie = CookieManager.getInstance().getCookie(SiteConfig.BASE);
        if (cookie != null && cookie.contains("sk=")) {
            web.loadUrl(SiteConfig.BASE);
        } else {
            web.loadUrl(SiteConfig.BASE + "?k=" + SiteConfig.APP_KEY);
        }

        // 通知功能已停用（2026-10-31）：不再申请通知权限，也不再启动 AlertService。
        // 恢复时取消下面两行注释，并同时恢复 BootReceiver / AndroidManifest.xml。
        // askNotifyPermission();
        // startAlertService();
    }

    private void askNotifyPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1001);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 1001 && grantResults.length > 0
                && grantResults[0] != PackageManager.PERMISSION_GRANTED) {
            Toast.makeText(this, "未开启通知权限，重点提醒不会显示", Toast.LENGTH_LONG).show();
        }
    }

    private void startAlertService() {
        getSharedPreferences("alerts", MODE_PRIVATE).edit().putBoolean("enabled", true).apply();
        Intent i = new Intent(this, AlertService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                startForegroundService(i);
            } else {
                startService(i);
            }
        } catch (Exception ignored) {
            // Android 12+ 后台限制/厂商拦截时，下一次打开 App 会重试
        }
    }

    @Override
    public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        // 先让前端关顶层浮层（sheet/搜索/待机等），没关掉才走历史/退出
        web.evaluateJavascript(
                "(window.wkBack && window.wkBack()) ? '1' : '0'",
                value -> {
                    if ("\"1\"".equals(value)) return;
                    if (web.canGoBack()) {
                        web.goBack();
                    } else {
                        MainActivity.super.onBackPressed();
                    }
                });
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
        }
        super.onDestroy();
    }
}
