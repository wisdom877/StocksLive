package com.yang.workbench;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 单 Activity + 三页原生容器（行情 / 工作 / 新闻），与 iOS 底栏一致；记录走顶栏 ✎、更多走 ⋯。 */
public class MainActivity extends Activity {

    private FrameLayout content;
    private LinearLayout nav;
    private Page[] pages;
    private TextView[] navItems;
    private int index = 0;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        try {
            Crash.install(this);
            Window w = getWindow();
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Ui.bg(this));
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(true);
        }
        if (Build.VERSION.SDK_INT >= 23) {
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
            setContentView(buildUi());
        } catch (Throwable t) {
            // 界面初始化就崩的话绝不能再让进程死掉（否则崩溃兜底会把 App 重启成死循环）
            Crash.log(this, "MainActivity.onCreate", t);
            setContentView(bootFail(t));
            return;
        }
        try { Alarm.ensureChannel(this); } catch (Throwable t) { Crash.log(this, "Alarm.ensureChannel", t); }
        try { Alarm.reschedule(this); } catch (Throwable t) { Crash.log(this, "Alarm.reschedule", t); }
        try { askNotifications(); } catch (Throwable t) { Crash.log(this, "askNotifications", t); }
        try { guideExactAlarm(); } catch (Throwable t) { Crash.log(this, "guideExactAlarm", t); }
    }

    /** 启动失败降级页：只依赖最基础 View，不再调 Ui，避免二次崩。 */
    private View bootFail(Throwable t) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(0xFF000000);
        int p = (int) (getResources().getDisplayMetrics().density * 20);
        box.setPadding(p, p * 3, p, p);
        TextView h = new TextView(this);
        h.setText("界面启动失败");
        h.setTextColor(0xFFF5F5F7);
        h.setTextSize(20);
        box.addView(h);
        TextView m = new TextView(this);
        m.setText(Crash.shortMsg(t) + "\n\n这条信息请复制发给维护人。");
        m.setTextColor(0xFF98989D);
        m.setTextSize(13);
        m.setPadding(0, p, 0, 0);
        box.addView(m);
        TextView b = new TextView(this);
        b.setText("重试");
        b.setTextColor(0xFF1D1D1F);
        b.setTextSize(15);
        b.setPadding(p, p, p, p);
        b.setOnClickListener(v -> recreate());
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(-2, -2);
        blp.topMargin = p * 2;
        box.addView(b, blp);
        return box;
    }

    private View buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Ui.bg(this));

        content = new FrameLayout(this);
        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(-1, -1);
        root.addView(content, clp);

        View banner = crashBanner();
        if (banner != null) {
            FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(-1, -2);
            blp.gravity = Gravity.TOP;
            blp.topMargin = Ui.dp(this, 44);
            blp.leftMargin = Ui.dp(this, 12);
            blp.rightMargin = Ui.dp(this, 12);
            root.addView(banner, blp);
        }

        nav = Ui.row(this);
        nav.setGravity(Gravity.CENTER);
        int ph = Ui.dp(this, 6);
        nav.setPadding(ph, ph, ph, ph);
        nav.setBackground(Ui.glass(this, 26));

        pages = new Page[]{ safePage(0), safePage(1), safePage(2) };
        navItems = new TextView[pages.length];
        String[] names = {"行情", "工作", "新闻"};
        for (int i = 0; i < names.length; i++) {
            final int idx = i;
            TextView t = Ui.tv(this, names[i], Tokens.FS_SUB, Ui.muted(this), false);
            t.setGravity(Gravity.CENTER);
            t.setPadding(Ui.dp(this, 14), 0, Ui.dp(this, 14), 0);
            t.setMinHeight(Ui.dp(this, 44));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -1, 1f);
            lp.rightMargin = i == names.length - 1 ? 0 : Ui.dp(this, 4);
            t.setLayoutParams(lp);
            t.setOnClickListener(v -> select(idx));
            nav.addView(t);
            navItems[i] = t;
        }

        FrameLayout.LayoutParams nlp = new FrameLayout.LayoutParams(-1, Ui.dp(this, Tokens.NAV_H + 12));
        nlp.gravity = Gravity.BOTTOM;
        nlp.leftMargin = Ui.dp(this, 16);
        nlp.rightMargin = Ui.dp(this, 16);
        nlp.bottomMargin = Ui.dp(this, 14);
        root.addView(nav, nlp);

        select(0);
        int want = getIntent() == null ? 0 : getIntent().getIntExtra("tab", 0);
        if (want > 0 && want < pages.length) select(want);
        return root;
    }

    /** 单页构造失败只降级这一页，不拖垮整个 App（原来三页在 onCreate 里 new，任一页抛异常就整屏起不来）。 */
    private Page safePage(int i) {
        try {
            if (i == 0) return new QuotePage(this);
            if (i == 1) return new WorkPage(this);
            return new NewsPage(this);
        } catch (Throwable t) {
            Crash.log(this, "Page#" + i, t);
            return new BrokenPage(this, t);
        }
    }

    /** 上次崩溃横幅：直接显示错误行并可一键复制，便于回传定位。 */
    private View crashBanner() {
        String last = Crash.last(this);
        if (last.isEmpty()) return null;
        TextView t = Ui.tv(this, "上次闪退：" + last + "  点此复制", Tokens.FS_MINI, 0xFFFFE1E0, false);
        t.setBackground(Ui.round(this, 0xE6C7362F, 12));
        int p = Ui.dp(this, 10);
        t.setPadding(p, Ui.dp(this, 8), p, Ui.dp(this, 8));
        t.setOnClickListener(v -> {
            try {
                android.content.ClipboardManager cm = (android.content.ClipboardManager)
                        getSystemService(CLIPBOARD_SERVICE);
                cm.setPrimaryClip(android.content.ClipData.newPlainText("crash", last));
                Toastx.show(this, "已复制，发我即可定位");
            } catch (Throwable ignored) { }
            t.setVisibility(View.GONE);
        });
        return t;
    }

    private void select(int i) {
        index = i;
        content.removeAllViews();
        View v;
        try {
            v = pages[i].view();
        } catch (Throwable t) {
            Crash.log(this, "select/" + i, t);
            v = bootFail(t);
        }
        content.addView(v, new FrameLayout.LayoutParams(-1, -1));
        // 底部给胶囊留出空间
        v.setPadding(v.getPaddingLeft(), v.getPaddingTop(), v.getPaddingRight(), Ui.dp(this, Tokens.NAV_H + 24));
        for (int j = 0; j < navItems.length; j++) {
            boolean on = j == i;
            navItems[j].setTextColor(on ? (Ui.dark(this) ? Color.BLACK : Color.WHITE) : Ui.muted(this));
            navItems[j].setTypeface(android.graphics.Typeface.create("sans-serif", on
                    ? android.graphics.Typeface.BOLD : android.graphics.Typeface.NORMAL));
            navItems[j].setBackground(on ? Ui.round(this, Ui.dark(this) ? 0xFFF5F5F7 : 0xFF1D1D1F, 20) : null);
        }
        try { pages[i].load(); } catch (Throwable t) { Crash.log(this, "load/" + i, t); }
    }

    /** API 33+ 需运行时授权，否则到点通知静默丢弃。 */
    private void askNotifications() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                == android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 701);
    }

    /** API 31+ 未授精确闹钟时只能退化为不精确闹钟，给一次去设置的引导（不自动跳转）。 */
    private void guideExactAlarm() {
        if (Build.VERSION.SDK_INT < 31) return;
        android.app.AlarmManager am = (android.app.AlarmManager) getSystemService(ALARM_SERVICE);
        if (am == null || am.canScheduleExactAlarms()) return;
        new android.app.AlertDialog.Builder(this)
                .setTitle("允许精确到点提醒")
                .setMessage("系统当前只允许不精确闹钟，提醒可能晚几分钟。可在设置里允许「闹钟和提醒」。")
                .setPositiveButton("去设置", (d, w) -> {
                    try {
                        startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                android.net.Uri.parse("package:" + getPackageName())));
                    } catch (Exception ignored) { }
                })
                .setNegativeButton("以后", null)
                .show();
    }

    @Override
    protected void onResume() {
        super.onResume();
        try {
            if (pages != null && pages[index] != null) pages[index].load();
        } catch (Throwable t) {
            Crash.log(this, "onResume", t);
        }
    }

    @Override
    public void onBackPressed() {
        if (index != 0) { select(0); return; }
        super.onBackPressed();
    }

    public void openStandby() {
        startActivity(new Intent(this, StandbyActivity.class));
    }

    @Override
    protected void onNewIntent(android.content.Intent it) {
        super.onNewIntent(it);
        int want = it == null ? 0 : it.getIntExtra("tab", 0);
        if (want > 0 && want < pages.length && pages != null) select(want);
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
