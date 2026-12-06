package com.yang.workbench;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 到点提醒（原生）：同一分钟的多条日程合并成 1 条通知 + 1 个 Alarm，
 * 与 web/iOS 的「N 项日程到点」口径一致。
 */
public final class Alarm {

    public static final String CH = "task";
    private Alarm() {}

    public static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CH, "日程到点", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("日程到点提醒；同一分钟的多条会合并成一条");
        nm.createNotificationChannel(ch);
    }

    /** 从本地快照重排未来 24 小时内的未完成日程；同分钟合并（规则在 Rules 里，可单测）。 */
    /** 通知是否真的能弹（渠道是否被关、权限是否被拒都算不能用）。 */
    public static boolean notifOn(Context c) {
        try {
            if (Build.VERSION.SDK_INT >= 33
                    && c.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0) return false;
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return false;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = nm.getNotificationChannel(CH);
                if (ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
            }
            return true;
        } catch (Throwable t) { return false; }
    }

    /** 能不能排「准点」闹钟（Android 12+ 可在系统里被单独关掉，关了只能降级成不精确）。 */
    public static boolean exactOn(Context c) {
        try {
            AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
            return am == null || Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        } catch (Throwable t) { return true; }
    }

    /** 建渠道 + 重排，返回实际排进系统的条数（给网页面板显示）。 */
    public static int ensureAndReschedule(Context c) {
        ensureChannel(c);
        return reschedule(c);
    }

    public static int reschedule(Context c) {
        String snap = Store.snap(c, "work");
        if (snap.isEmpty()) return 0;
        java.util.List<Rules.Item> items = new java.util.ArrayList<>();
        try {
            JSONObject w = new JSONObject(snap);
            JSONArray tasks = w.optJSONArray("tasks");
            if (tasks == null) return 0;
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                items.add(new Rules.Item(t.optString("title", ""), t.optString("due_at", ""),
                        t.optInt("done", 0) == 1));
            }
        } catch (Exception e) {
            return 0;
        }
        java.util.LinkedHashMap<String, java.util.List<String>> groups =
                Rules.groupByMinute(items, System.currentTimeMillis(), Rules.DAY);
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return 0;
        int n = 0;
        for (java.util.Map.Entry<String, java.util.List<String>> e : groups.entrySet()) {
            long at = Rules.parse(e.getKey());
            if (at <= 0) continue;
            Intent it = new Intent(c, AlarmReceiver.class);
            it.putExtra("minute", e.getKey());
            it.putExtra("count", e.getValue().size());
            it.putExtra("title", Rules.digest(e.getValue()));
            PendingIntent pi = PendingIntent.getBroadcast(c, e.getKey().hashCode(), it,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            try {
                if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                } else {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                }
            } catch (SecurityException se) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            }
            n++;
        }
        return n;
    }

    /** 重启后系统清空所有 Alarm，靠这个把未来 24 小时的提醒重新排进去。 */
    public static class BootReceiver extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent it) {
            try { ensureAndReschedule(c); } catch (Throwable t) { Crash.log(c, "BootReceiver", t); }
        }
    }

    /** 同分钟合并的通知：标题给出条数，正文列前 3 项。 */
    public static class AlarmReceiver extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent it) {
            try { fire(c, it); } catch (Throwable t) { Crash.log(c, "AlarmReceiver", t); }
        }

        private void fire(Context c, Intent it) {
            ensureChannel(c);
            int count = it.getIntExtra("count", 1);
            String title0 = it.getStringExtra("title");
            String title = title0 == null ? "" : title0;
            String text = Rules.title(count);
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            Intent open = new Intent(c, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            String minute = it.getStringExtra("minute");
            if (minute != null) open.putExtra("wk_minute", minute);
            PendingIntent pi = PendingIntent.getActivity(c, 0, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            // API 24/25 没有带 channel 的构造器，直接调会 NoSuchMethodError
            android.app.Notification.Builder nb = Build.VERSION.SDK_INT >= 26
                    ? new android.app.Notification.Builder(c, CH)
                    : new android.app.Notification.Builder(c);
            android.app.Notification n = nb
                    .setSmallIcon(android.R.drawable.ic_popup_reminder)
                    .setContentTitle(text)
                    .setContentText(title)
                    .setStyle(new android.app.Notification.BigTextStyle().bigText(title))
                    .setAutoCancel(true)
                    .setVisibility(android.app.Notification.VISIBILITY_PUBLIC)
                    .setCategory(android.app.Notification.CATEGORY_REMINDER)
                    .setWhen(System.currentTimeMillis())
                    .setContentIntent(pi)
                    .build();
            try { nm.notify(minute == null ? 1 : minute.hashCode(), n); } catch (Exception ignored) { }
            android.os.Vibrator v = (android.os.Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null) v.vibrate(320);
        }
    }
}
