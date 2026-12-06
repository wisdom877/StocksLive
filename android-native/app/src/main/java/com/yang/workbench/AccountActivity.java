package com.yang.workbench;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.CompoundButton;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

/** 账户：密钥 / 站点 / 版本 / 强制 HD / 清缓存 / 退出。网页「更多 → 账户」进来。 */
public class AccountActivity extends Activity {

    private int bg, card, text, muted, line;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        boolean dark = Store.dark(this);
        bg = dark ? 0xFF000000 : 0xFFF5F5F7;
        card = dark ? 0xFF1C1C1E : 0xFFFFFFFF;
        text = dark ? 0xFFFFFFFF : 0xFF111111;
        muted = dark ? 0xFF8E8E93 : 0xFF6E6E73;
        line = dark ? 0x1FFFFFFF : 0x14000000;

        ScrollView sc = new ScrollView(this);
        sc.setBackgroundColor(bg);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int p = dp(20);
        root.setPadding(p, dp(56), p, dp(40));

        TextView t = new TextView(this);
        t.setText("账户");
        t.setTextSize(30);
        t.setTextColor(text);
        t.setTypeface(null, android.graphics.Typeface.BOLD);
        root.addView(t, lp(-1, -2, 0, 0, 0, dp(18)));

        String key = Store.key(this);
        String mask = key.isEmpty() ? "未设置" : (key.length() <= 8 ? "••••" : key.substring(0, 4) + "••••" + key.substring(key.length() - 4));
        section(root, "登录");
        row(root, "访问密钥", mask, "更换", v -> {
            Store.setKey(this, "");
            Store.setCookie(this, "");
            startActivity(new Intent(this, LoginActivity.class));
            finishAffinity();
        });
        row(root, "站点", Store.base(this), "", null);

        section(root, "客户端");
        row(root, "App 版本", versionName(), "", null);
        row(root, "网页版本", webVerText(), "", null);
        row(root, "强制 HD 布局", hd() ? "已开" : "关闭（平板自动开）", "切换", v -> {
            boolean on = !hd();
            getSharedPreferences("yang_wb", 0).edit().putBoolean("forceHd", on).apply();
            toast("已" + (on ? "开启" : "关闭") + "，返回首页生效");
            recreate();
        });
        row(root, "清理网页缓存", "热更目录 + 缓存", "清理", v -> {
            try {
                getSharedPreferences("yang_wb", 0).edit().remove("webVer").apply();
                deleteRec(new java.io.File(getFilesDir(), "web"));
                toast("已清理，下次启动用内置版本");
            } catch (Throwable e) { toast("清理失败"); }
        });

        section(root, "会话");
        row(root, "退出登录", "清空密钥与 cookie", "退出", v -> {
            Store.setKey(this, "");
            Store.setCookie(this, "");
            Intent it = new Intent(this, LoginActivity.class);
            it.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            startActivity(it);
            finishAffinity();
        });

        sc.addView(root, new ViewGroup.LayoutParams(-1, -2));
        setContentView(sc);
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(bg);
        if (Build.VERSION.SDK_INT >= 23 && !dark) {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        }
    }

    private void deleteRec(java.io.File f) {
        try {
            if (f == null || !f.exists()) return;
            java.io.File[] kids = f.listFiles();
            if (kids != null) for (java.io.File k : kids) deleteRec(k);
            f.delete();
        } catch (Throwable ignored) {}
    }

    private String versionName() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
        catch (Throwable t) { return "—"; }
    }

    private String webVerText() {
        String v = getSharedPreferences("yang_wb", 0).getString("webVer", "");
        return v.isEmpty() ? "内置（随安装包）" : "热更 " + v;
    }

    private boolean hd() {
        if (getSharedPreferences("yang_wb", 0).getBoolean("forceHd", false)) return true;
        return getResources().getConfiguration().smallestScreenWidthDp >= 600;
    }

    private void section(LinearLayout root, String s) {
        TextView v = new TextView(this);
        v.setText(s);
        v.setTextSize(12);
        v.setTextColor(muted);
        root.addView(v, lp(-1, -2, 0, dp(18), 0, dp(8)));
    }

    private void row(LinearLayout root, String k, String sub, String action, View.OnClickListener cb) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.HORIZONTAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setBackground(round(card));
        int hp = dp(16), vp = dp(13);
        box.setPadding(hp, vp, hp, vp);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        TextView kv = new TextView(this);
        kv.setText(k);
        kv.setTextSize(15);
        kv.setTextColor(text);
        col.addView(kv);
        if (sub != null && !sub.isEmpty()) {
            TextView sv = new TextView(this);
            sv.setText(sub);
            sv.setTextSize(12);
            sv.setTextColor(muted);
            sv.setSingleLine(true);
            col.addView(sv);
        }
        box.addView(col, new LinearLayout.LayoutParams(0, -2, 1f));

        if (action != null && !action.isEmpty()) {
            TextView a = new TextView(this);
            a.setText(action);
            a.setTextSize(14);
            a.setTextColor(0xFF0A84FF);
            a.setPadding(dp(10), dp(6), 0, dp(6));
            box.addView(a);
        }
        if (cb != null) { box.setOnClickListener(cb); box.setClickable(true); }

        root.addView(box, lp(-1, -2, 0, 0, 0, dp(8)));
    }

    private LinearLayout.LayoutParams lp(int w, int h, int l, int t, int r, int b) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.setMargins(l, t, r, b);
        return p;
    }

    private GradientDrawable round(int color) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(14));
        return d;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private void toast(String s) { android.widget.Toast.makeText(this, s, android.widget.Toast.LENGTH_SHORT).show(); }
}
