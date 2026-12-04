package com.yang.workbench;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.CompoundButton;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

/** 设置页（web 端设置面板的原生对应）：外观、服务器、通知、关于、退出登录。 */
public class SettingsActivity extends Activity {

    private LinearLayout body;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        ScrollView sc = new ScrollView(this);
        sc.setBackgroundColor(Ui.bg(this));
        sc.setFillViewport(true);
        body = Ui.column(this);
        int p = Ui.dp(this, Tokens.PAD);
        body.setPadding(p, Ui.dp(this, 10), p, Ui.dp(this, 40));
        sc.addView(body, new ViewGroup.LayoutParams(-1, -2));
        setContentView(sc);
        render();
    }

    private void render() {
        body.removeAllViews();
        LinearLayout bar = Ui.row(this);
        TextView back = Ui.tv(this, "‹ 返回", Tokens.FS_SUB, Ui.text(this), false);
        back.setPadding(0, Ui.dp(this, 8), Ui.dp(this, 12), Ui.dp(this, 8));
        back.setOnClickListener(v -> finish());
        bar.addView(back);
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        body.addView(bar);
        TextView t = Ui.title(this, "设置");
        body.addView(t);

        // 外观
        LinearLayout look = Ui.cardView(this);
        look.addView(Ui.head(this, "外观"));
        LinearLayout darkRow = Ui.row(this);
        LinearLayout.LayoutParams drlp = Ui.lp(-1, -2);
        drlp.topMargin = Ui.dp(this, 10);
        darkRow.setLayoutParams(drlp);
        LinearLayout dl = Ui.column(this);
        dl.addView(Ui.body(this, "深色模式"));
        dl.addView(Ui.mini(this, "与 iOS/网页共用同一套令牌与配色"));
        darkRow.addView(dl, new LinearLayout.LayoutParams(0, -2, 1f));
        Switch sw = new Switch(this);
        sw.setChecked(Store.dark(this));
        sw.setOnCheckedChangeListener((CompoundButton v, boolean checked) -> {
            Store.setDark(this, checked);
            Toastx.show(this, checked ? "深色" : "浅色");
            recreate();
        });
        darkRow.addView(sw);
        look.addView(darkRow);
        body.addView(look);

        // 崩溃记录（兜底日志，便于回传定位闪退）
        LinearLayout crash = Ui.cardView(this);
        crash.addView(Ui.head(this, "崩溃记录"));
        String last = Crash.last(this);
        TextView cl = Ui.sub(this, last.isEmpty() ? "最近没有崩溃记录" : last);
        LinearLayout.LayoutParams clp = Ui.lp(-1, -2);
        clp.topMargin = Ui.dp(this, 8);
        cl.setLayoutParams(clp);
        crash.addView(cl);
        TextView clear = Ui.tv(this, "清空记录", Tokens.FS_SUB, Ui.muted(this), true);
        clear.setPadding(0, Ui.dp(this, 10), 0, 0);
        clear.setOnClickListener(v -> {
            new java.io.File(getFilesDir(), "crash.log").delete();
            render();
            Toastx.show(this, "已清空");
        });
        crash.addView(clear);
        body.addView(crash);

        // 服务器
        LinearLayout srv = Ui.cardView(this);
        srv.addView(Ui.head(this, "服务器"));
        TextView host = Ui.sub(this, Store.base(this));
        LinearLayout.LayoutParams hlp = Ui.lp(-1, -2);
        hlp.topMargin = Ui.dp(this, 8);
        host.setLayoutParams(hlp);
        srv.addView(host);
        TextView edit = Ui.tv(this, "修改地址", Tokens.FS_SUB, Ui.text(this), true);
        edit.setPadding(0, Ui.dp(this, 12), 0, 0);
        edit.setOnClickListener(v -> editBase());
        srv.addView(edit);
        body.addView(srv);

        // 通知
        LinearLayout nt = Ui.cardView(this);
        LinearLayout nh = Ui.row(this);
        nh.addView(Ui.head(this, "通知"), new LinearLayout.LayoutParams(0, -2, 1f));
        boolean granted = Build.VERSION.SDK_INT < 33
                || checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
        nh.addView(Ui.mini(this, granted ? "已允许" : "未允许"));
        nt.addView(nh);
        TextView nsub = Ui.sub(this, "到点提醒按「同分钟合并」只发一条；API 31+ 需允许精确闹钟");
        LinearLayout.LayoutParams nlp = Ui.lp(-1, -2);
        nlp.topMargin = Ui.dp(this, 8);
        nsub.setLayoutParams(nlp);
        nt.addView(nsub);
        TextView go = Ui.tv(this, "去系统设置", Tokens.FS_SUB, Ui.text(this), true);
        go.setPadding(0, Ui.dp(this, 12), 0, 0);
        go.setOnClickListener(v -> {
            Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            i.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            try { startActivity(i); } catch (Exception e) { Toastx.show(this, "打不开系统设置"); }
        });
        nt.addView(go);
        body.addView(nt);

        // 关于
        LinearLayout about = Ui.cardView(this);
        about.addView(Ui.head(this, "关于"));
        String ver = "?";
        long vc = 0;
        try {
            android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            ver = pi.versionName;
            vc = android.os.Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception ignored) { }
        TextView av = Ui.sub(this, "黄杨科技 · 安卓原生版 " + ver + "（vc" + vc + "）");
        LinearLayout.LayoutParams alp = Ui.lp(-1, -2);
        alp.topMargin = Ui.dp(this, 8);
        av.setLayoutParams(alp);
        about.addView(av);
        about.addView(Ui.mini(this, "单 Activity + 原生 View，包内无 html/js/css，无内嵌浏览器内核"));
        body.addView(about);

        // 退出
        TextView out = Ui.tv(this, "退出登录", Tokens.FS_BODY, Tokens.UP, true);
        out.setGravity(Gravity.CENTER);
        out.setBackground(Ui.ripple(this, Ui.roundStroke(this, 0, 14, 0x33E5322D, 1f)));
        LinearLayout.LayoutParams olp = Ui.lp(-1, Ui.dp(this, 48));
        olp.topMargin = Ui.dp(this, 20);
        out.setLayoutParams(olp);
        out.setOnClickListener(v -> {
            Store.setKey(this, "");
            Store.setCookie(this, "");
            Intent i = new Intent(this, LoginActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            startActivity(i);
        });
        body.addView(out);
    }

    private void editBase() {
        EditText e = new EditText(this);
        e.setText(Store.base(this));
        e.setSingleLine(true);
        Sheet.show(this, "服务器地址", null, e, "保存", () -> {
            String s = e.getText().toString().trim();
            if (!s.isEmpty()) {
                Store.setBase(this, s);
                Toastx.show(this, "已保存");
                render();
            }
        });
    }

    @Override
    public boolean dispatchTouchEvent(android.view.MotionEvent ev) {
        try {
            return super.dispatchTouchEvent(ev);
        } catch (Throwable t) {
            Crash.log(this, "touch/" + getClass().getSimpleName(), t);
            Toastx.show(this, "操作出错：" + Crash.shortMsg(t));
            return true;
        }
    }
}
