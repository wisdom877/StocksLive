package com.yang.workbench;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.Map;

/**
 * 班表轮转（与 web 端 wkRosterOn / shiftInfo 同口径，纯函数，可 JVM 单测）：
 *   第 i 天的班次 = pattern[(date - startDate) mod pattern.length]，pattern 里 0 表示「休」；
 *   手动调班（overrides: day → typeId）优先于轮转。
 */
public final class ShiftRule {
    private ShiftRule() {}

    /** 下一条班次。 */
    public static final class Next {
        public final String day;
        public final int typeId;
        public final int inDays;
        Next(String day, int typeId, int inDays) {
            this.day = day;
            this.typeId = typeId;
            this.inDays = inDays;
        }
    }

    public static long dayMs() { return 24L * 3600 * 1000; }

    public static String todayBj() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(new Date());
    }

    public static long parseDay(String s) {
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA);
            f.setLenient(false);
            return f.parse(s.substring(0, 10)).getTime();
        } catch (Exception e) {
            return 0L;
        }
    }

    public static String addDays(String day, int n) {
        long t = parseDay(day);
        if (t == 0) return day;
        return new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(new Date(t + n * dayMs()));
    }

    public static int daysBetween(String a, String b) {
        long ta = parseDay(a), tb = parseDay(b);
        if (ta == 0 || tb == 0) return 0;
        return (int) Math.round((tb - ta) / (double) dayMs());
    }

    public static String weekCn(String day) {
        long t = parseDay(day);
        if (t == 0) return "";
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(t);
        String[] w = {"周日", "周一", "周二", "周三", "周四", "周五", "周六"};
        return w[c.get(Calendar.DAY_OF_WEEK) - 1];
    }

    /** 某天的班次 typeId：overrides 优先；不在轮转区间内返回 0。 */
    public static int typeIdOn(int[] pattern, String start, String end,
                               Map<String, Integer> overrides, String day) {
        if (overrides != null && overrides.containsKey(day)) {
            Integer v = overrides.get(day);
            return v == null ? 0 : v;
        }
        if (pattern == null || pattern.length == 0 || start == null || start.length() < 10) return 0;
        if (day.compareTo(start.substring(0, 10)) < 0) return 0;
        if (end != null && end.length() >= 10 && day.compareTo(end.substring(0, 10)) > 0) return 0;
        int idx = daysBetween(start.substring(0, 10), day) % pattern.length;
        if (idx < 0) idx += pattern.length;
        return pattern[idx];
    }

    /** 从 from 往后找第一个有班的日子（跳过 from 本身）。 */
    public static Next next(int[] pattern, String start, String end,
                            Map<String, Integer> overrides, String from, int days) {
        for (int i = 1; i <= days; i++) {
            String d = addDays(from, i);
            int id = typeIdOn(pattern, start, end, overrides, d);
            if (id > 0) return new Next(d, id, i);
        }
        return null;
    }

    /** 轮转说明：`白夜休休 · 自 11/25 起 4 天一轮`。 */
    public static String ruleText(String name, int[] pattern, String start) {
        if (pattern == null || pattern.length == 0) return "未设置轮转表";
        String f = start != null && start.length() >= 10 ? start.substring(5, 10).replace("-", "/") : "";
        String n = name == null ? "" : name;
        return (n.isEmpty() ? "" : n + " · ") + (f.isEmpty() ? "" : "自 " + f + " 起 ") + pattern.length + " 天一轮";
    }

    /** 连续上班天数（含今天）。 */
    public static int streak(int[] pattern, String start, String end,
                             Map<String, Integer> overrides, String today) {
        int n = 0;
        for (int i = 0; i < 30; i++) {
            if (typeIdOn(pattern, start, end, overrides, addDays(today, -i)) > 0) n++;
            else break;
        }
        return n;
    }
}
