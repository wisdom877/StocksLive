package com.yang.workbench;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.Window;

/**
 * 单 Activity WebView 壳：三页 IA / 记录 / 详情 / 待机全部由网页承担，壳只负责系统层。
 * 手机走手机布局，平板（>=600dp）注入 wkHD 自动复用 HD 布局。
 */
public class MainActivity extends Activity {

    private Shell shell;

    /** Android 13+ 通知必须运行时授权，否则到点提醒的通知会被系统直接丢弃。只问一次，之后由系统记住。 */
    private void askNotify() {
        try {
            if (Build.VERSION.SDK_INT < 33) return;
            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") == 0) return;
            if (Store.prefs(this).getBoolean("notif_asked", false)) return;
            Store.prefs(this).edit().putBoolean("notif_asked", true).apply();
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 3001);
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        try { Crash.install(this); } catch (Throwable ignored) {}
        Window w = getWindow();
        int bar = Store.dark(this) ? Color.BLACK : 0xFFF5F5F7;
        w.setStatusBarColor(bar);
        w.setNavigationBarColor(bar);
        if (Build.VERSION.SDK_INT >= 30) w.setDecorFitsSystemWindows(true);
        try {
            askNotify();
            shell = new Shell(this);
            setContentView(shell.root());
            shell.load();
            handleIntent(getIntent());
        } catch (Throwable t) {
            android.util.Log.e("YangShell", "boot", t);
            setContentView(new BrokenPage(this, t).view());
        }
    }

    private void handleIntent(Intent it) {
        if (it == null) return;
        String tab = it.getStringExtra("tab");
        if (tab != null) shell.openTab(tab);
        // 从到点通知点进来：带的是分钟键，页面出来后再让网页弹那一分钟的卡
        String min = it.getStringExtra("wk_minute");
        if (min != null && shell != null) shell.setMinute(min);
    }

    @Override protected void onResume() {
        super.onResume();
        // 从原生账户页回来：cookie 可能被换掉/清掉，同步到 WebView 并重载一次
        try { if (shell != null) shell.resyncCookie(); } catch (Throwable ignored) {}
    }

    @Override protected void onNewIntent(Intent it) {
        super.onNewIntent(it);
        setIntent(it);
        handleIntent(it);
    }

    @Override public boolean onKeyDown(int keyCode, KeyEvent e) {
        if (keyCode == KeyEvent.KEYCODE_BACK && shell != null) return shell.back();
        return super.onKeyDown(keyCode, e);
    }

    /** 旧原生页签会调它；壳里待机由网页承担，空实现保持兼容。 */
    public void openStandby() {}

    @Override protected void onDestroy() {
        if (shell != null) shell.destroy();
        super.onDestroy();
    }
}
