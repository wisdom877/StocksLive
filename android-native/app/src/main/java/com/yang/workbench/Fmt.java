package com.yang.workbench;

import java.text.DecimalFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** 数字与日期格式：口径照搬 web 端（亿/万、两位小数、涨跌带符号）。 */
public final class Fmt {
    private Fmt() {}

    private static final DecimalFormat D2 = new DecimalFormat("0.00");
    private static final DecimalFormat D0 = new DecimalFormat("0");

    public static String price(double v) {
        if (v == 0) return "--";
        return D2.format(v);
    }

    public static String pct(double v) { return D2.format(v) + "%"; }

    /** 金额：≥1亿 用「亿」，≥1万 用「万」（与 web 端同口径）。 */
    public static String money(double v) {
        double a = Math.abs(v);
        if (a >= 1e8) return D2.format(v / 1e8) + "亿";
        if (a >= 1e4) return D2.format(v / 1e4) + "万";
        return D0.format(v);
    }

    /** 已是「亿」为单位的数（如 Hq.amount/1e8），只保留两位。 */
    public static String yi(double v) { return D2.format(v); }

    public static String volume(double v) {
        double a = Math.abs(v);
        if (a >= 1e8) return D2.format(v / 1e8) + "亿";
        if (a >= 1e4) return D2.format(v / 1e4) + "万手";
        return D0.format(v);
    }

    public static String signed(double v) {
        String s = D2.format(v);
        return v > 0 ? "+" + s : s;
    }

    public static String hhmm(String iso) {
        if (iso == null || iso.length() < 16) return "";
        int i = iso.indexOf('T');
        if (i > 0 && iso.length() >= i + 6) return iso.substring(i + 1, i + 6);
        int sp = iso.indexOf(' ');
        if (sp > 0 && iso.length() >= sp + 6) return iso.substring(sp + 1, sp + 6);
        return "";
    }

    public static String md(String iso) {
        if (iso == null || iso.length() < 10) return "";
        return iso.substring(5, 10).replace("-", "/");
    }

    public static String today() { return new SimpleDateFormat("MM/dd EEEE", Locale.CHINA).format(new Date()); }

    public static String nowHm() { return new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date()); }

    public static String clock() { return new SimpleDateFormat("HH:mm:ss", Locale.CHINA).format(new Date()); }

    public static String dateCn() { return new SimpleDateFormat("M月d日 EEEE", Locale.CHINA).format(new Date()); }
}
