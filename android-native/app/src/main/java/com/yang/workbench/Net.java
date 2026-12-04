package com.yang.workbench;

import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 纯 HttpURLConnection 数据层：无第三方网络库。鉴权两种都带：X-App-Key 头 + sk cookie。 */
public final class Net {
    private Net() {}

    private static final String TAG = "YangNet";
    private static final ExecutorService POOL = Executors.newFixedThreadPool(3);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    public interface Cb {
        void ok(JSONObject body);
        void fail(String msg);
    }

    public static void get(Context ctx, String path, Cb cb) { call(ctx, "GET", path, null, cb); }
    public static void post(Context ctx, String path, JSONObject body, Cb cb) { call(ctx, "POST", path, body, cb); }
    public static void patch(Context ctx, String path, JSONObject body, Cb cb) { call(ctx, "PATCH", path, body, cb); }
    public static void del(Context ctx, String path, Cb cb) { call(ctx, "DELETE", path, null, cb); }
    public static void putJson(Context ctx, String path, JSONObject body, Cb cb) { call(ctx, "PUT", path, body, cb); }

    private static void call(final Context ctx0, final String method, final String path,
                             final JSONObject body, final Cb cb) {
        final Context ctx = ctx0.getApplicationContext();
        POOL.execute(() -> {
            HttpURLConnection con = null;
            try {
                String url = path.startsWith("http") ? path : Store.base(ctx) + path;
                con = (HttpURLConnection) new URL(url).openConnection();
                con.setRequestMethod(method);
                con.setConnectTimeout(8000);
                con.setReadTimeout(20000);
                con.setRequestProperty("Accept", "application/json");
                con.setRequestProperty("User-Agent", "YangWorkbench-Android/0.0.7");
                String k = Store.key(ctx);
                if (!k.isEmpty()) con.setRequestProperty("X-App-Key", k);
                String ck = Store.cookie(ctx);
                if (!ck.isEmpty()) con.setRequestProperty("Cookie", ck);
                if (body != null) {
                    con.setDoOutput(true);
                    con.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    byte[] out = body.toString().getBytes(StandardCharsets.UTF_8);
                    con.setFixedLengthStreamingMode(out.length);
                    try (OutputStream os = con.getOutputStream()) { os.write(out); }
                }
                int code = con.getResponseCode();
                String setCookie = con.getHeaderField("Set-Cookie");
                if (setCookie != null && setCookie.contains("sk=")) {
                    String first = setCookie.split(";")[0].trim();
                    Store.setCookie(ctx, first);
                }
                InputStream is = code >= 400 ? con.getErrorStream() : con.getInputStream();
                String text = read(is);
                if (code == 401 && !path.contains("/api/v1/login")) {
                    // 登录态失效：清 cookie 回登录页，避免各页只报 401 文本
                    Store.setCookie(ctx, "");
                    MAIN.post(() -> {
                        Intent lo = new Intent(ctx, LoginActivity.class);
                        lo.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                        try { ctx.startActivity(lo); } catch (Exception ignored) { }
                        cb.fail("登录已失效");
                    });
                    return;
                }
                if (code >= 400) {
                    String msg = "HTTP " + code;
                    try {
                        JSONObject e = new JSONObject(text);
                        msg = e.optString("error", e.optString("detail", msg));
                    } catch (Exception ignored) { }
                    final String m = msg;
                    MAIN.post(() -> safeFail(ctx, method + " " + path, cb, m));
                    return;
                }
                final JSONObject o;
                String trimmed = text.trim();
                if (trimmed.startsWith("[")) {          // 顶层数组：/groups /stocks 这类
                    o = new JSONObject().put("items", new JSONArray(trimmed));
                } else {
                    o = new JSONObject(trimmed);
                }
                MAIN.post(() -> {
                    try { cb.ok(o); }
                    catch (Throwable t) { Crash.log(ctx, method + " " + path + " → 回调", t); try { cb.fail(Crash.shortMsg(t)); } catch (Throwable ignored) { } }
                });
            } catch (Exception e) {
                Log.w(TAG, method + " " + path + " → " + e);
                final String m = e.getMessage() == null ? "网络异常" : e.getMessage();
                MAIN.post(() -> safeFail(ctx, method + " " + path, cb, m));
            } finally {
                if (con != null) con.disconnect();
            }
        });
    }

    private static void safeFail(Context ctx, String where, Cb cb, String m) {
        try { cb.fail(m); }
        catch (Throwable t) { Crash.log(ctx, where + " → 失败回调", t); }
    }

    private static String read(InputStream is) throws Exception {
        if (is == null) return "{}";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            char[] buf = new char[4096];
            int n;
            while ((n = br.read(buf)) > 0) sb.append(buf, 0, n);
        }
        return sb.length() == 0 ? "{}" : sb.toString();
    }
}
