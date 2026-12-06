package com.yang.workbench;

import android.content.Context;
import android.content.SharedPreferences;

/** 本地存储：访问密钥、站点地址、深浅色、cookie、首屏快照。 */
public final class Store {
    private static final String F = "yang_wb";
    /** 给壳内其它类读写同一份偏好用（登录/通知授权标记等）。 */
    public static SharedPreferences prefs(Context c) { return p(c); }

    private static SharedPreferences p(Context c) {
        return c.getApplicationContext().getSharedPreferences(F, Context.MODE_PRIVATE);
    }

    public static final String DEFAULT_BASE = "https://api.wisdomhqq.top/stocks";

    public static String key(Context c) { return p(c).getString("key", ""); }
    public static void setKey(Context c, String v) { p(c).edit().putString("key", v.trim()).apply(); }

    public static String base(Context c) {
        String b = p(c).getString("base", DEFAULT_BASE);
        return b.endsWith("/") ? b.substring(0, b.length() - 1) : b;
    }
    public static void setBase(Context c, String v) { p(c).edit().putString("base", v.trim()).apply(); }

    public static boolean dark(Context c) { return p(c).getBoolean("dark", true); }
    public static void setDark(Context c, boolean v) { p(c).edit().putBoolean("dark", v).apply(); }

    public static String cookie(Context c) { return p(c).getString("cookie", ""); }
    public static void setCookie(Context c, String v) { p(c).edit().putString("cookie", v == null ? "" : v).apply(); }

    public static String snap(Context c, String k) { return p(c).getString("snap_" + k, ""); }
    public static void setSnap(Context c, String k, String v) { p(c).edit().putString("snap_" + k, v == null ? "" : v).apply(); }

    public static boolean logged(Context c) { return key(c).length() >= 8 || cookie(c).length() > 0; }
}
