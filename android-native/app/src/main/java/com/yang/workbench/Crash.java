package com.yang.workbench;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Process;

import java.io.File;
import java.io.FileWriter;
import java.io.PrintWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 兜底：任何未捕获异常写进 files/crash.log（最近 3 次），并 0.4 秒后自动回到首页，
 * 不再直接黑屏退出。日志给下一次迭代定位用，不掩盖问题：设置页可查看最近一条。
 */
public final class Crash {
    private Crash() {}

    private static volatile boolean installed;

    public static void install(final Context ctx) {
        if (installed) return;
        installed = true;
        final Context app = ctx.getApplicationContext();
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                write(app, t, e);
                restart(app);
            } catch (Throwable ignored) { }
            try { Thread.sleep(400); } catch (InterruptedException ignored) { }
            if (prev != null) prev.uncaughtException(t, e);
            Process.killProcess(Process.myPid());
        });
    }

    private static void write(Context app, Thread t, Throwable e) {
        try {
            File f = new File(app.getFilesDir(), "crash.log");
            if (f.length() > 64 * 1024) f.delete();
            FileWriter w = new FileWriter(f, true);
            PrintWriter p = new PrintWriter(w);
            p.println("==== " + new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(new Date())
                    + " · " + t.getName());
            e.printStackTrace(p);
            p.flush();
            p.close();
        } catch (Throwable ignored) { }
    }

    /** 60 秒内只自动重启一次；连续崩就停下（否则启动即崩 = 无限重启，用户看到的就是反复闪退）。 */
    private static void restart(Context app) {
        try {
            android.content.SharedPreferences sp = app.getSharedPreferences("yang_crash", Context.MODE_PRIVATE);
            long now = System.currentTimeMillis();
            long last = sp.getLong("last_restart", 0L);
            int times = sp.getInt("loop_count", 0);
            if (now - last < 60_000L) {
                sp.edit().putInt("loop_count", times + 1).apply();
                return;
            }
            sp.edit().putLong("last_restart", now).putInt("loop_count", 0).apply();
        } catch (Throwable ignored) { }
        Intent it = new Intent(app, MainActivity.class);
        it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        PendingIntent pi = PendingIntent.getActivity(app, 911, it,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        AlarmManager am = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.set(AlarmManager.RTC, System.currentTimeMillis() + 500, pi);
    }

    /** 供各处主动记录（渲染/点击/回调），不杀进程。 */
    public static void log(Context c, String where, Throwable e) {
        try {
            Context app = c.getApplicationContext();
            File f = new File(app.getFilesDir(), "crash.log");
            if (f.length() > 64 * 1024) f.delete();
            FileWriter w = new FileWriter(f, true);
            PrintWriter p = new PrintWriter(w);
            p.println("==== " + new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(new Date())
                    + " · " + where);
            e.printStackTrace(p);
            p.flush();
            p.close();
        } catch (Throwable ignored) { }
    }

    /** 一行错误：类名: 消息，够用户回传定位。 */
    public static String shortMsg(Throwable t) {
        if (t == null) return "未知错误";
        String m = t.getMessage();
        return t.getClass().getSimpleName() + (m == null || m.isEmpty() ? "" : ": " + m);
    }

    /** 最近一条崩溃摘要，给设置页显示。 */
    public static String last(Context c) {
        try {
            File f = new File(c.getApplicationContext().getFilesDir(), "crash.log");
            if (!f.exists()) return "";
            java.io.BufferedReader r = new java.io.BufferedReader(new java.io.FileReader(f));
            String line, lastHead = "", lastMsg = "";
            while ((line = r.readLine()) != null) {
                if (line.startsWith("====")) { lastHead = line; lastMsg = ""; }
                else if (lastMsg.isEmpty() && !line.trim().isEmpty()) lastMsg = line.trim();
            }
            r.close();
            return lastHead.isEmpty() ? "" : lastHead.replace("====", "").trim() + " · " + lastMsg;
        } catch (Throwable e) {
            return "";
        }
    }
}
