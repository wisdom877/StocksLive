package com.yang.workbench;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;

/**
 * 纯业务规则（无 Android 依赖，可在 JVM 上单测）：
 * 到点提醒按「同一分钟合并」——与 web 端 wkAlarms / iOS 本地通知同一口径。
 */
public final class Rules {
    private Rules() {}

    public static class Item {
        public final String title;
        public final String due;   // "yyyy-MM-dd HH:mm"
        public final boolean done;
        public Item(String title, String due, boolean done) {
            this.title = title; this.due = due; this.done = done;
        }
    }

    public static final long DAY = 24L * 3600 * 1000;

    /** 返回 分钟键 → 该分钟内的日程标题；跳过已完成、已过期、超出 horizon 的。 */
    public static LinkedHashMap<String, List<String>> groupByMinute(List<Item> items, long now, long horizonMs) {
        LinkedHashMap<String, List<String>> out = new LinkedHashMap<>();
        if (items == null) return out;
        for (Item it : items) {
            if (it == null || it.done) continue;
            if (it.due == null || it.due.length() < 16) continue;
            long at = parse(it.due);
            if (at <= now || at > now + horizonMs) continue;
            String key = it.due.substring(0, 16);
            List<String> l = out.get(key);
            if (l == null) { l = new ArrayList<>(); out.put(key, l); }
            l.add(it.title == null ? "" : it.title);
        }
        return out;
    }

    /** 通知正文：列前 3 项，超出给「等 N 项」。 */
    public static String digest(List<String> titles) {
        if (titles == null || titles.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < Math.min(3, titles.size()); i++) {
            sb.append(i == 0 ? "" : "、").append(titles.get(i));
        }
        if (titles.size() > 3) sb.append(" 等 ").append(titles.size()).append(" 项");
        return sb.toString();
    }

    /** 通知标题：1 条与多条区分开。 */
    public static String title(int count) {
        return count > 1 ? count + " 项日程到点" : "日程到点";
    }

    public static long parse(String s) {
        try {
            return new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.CHINA).parse(s).getTime();
        } catch (Exception e) {
            return 0;
        }
    }
}
