package com.yang.workbench;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 原生绘制的小型设计系统：卡片、胶囊、玻璃、文字层级。 */
public final class Ui {
    private Ui() {}

    public static float density = 3f;

    public static int dp(Context c, float v) { return Math.round(v * c.getResources().getDisplayMetrics().density); }
    public static int sp(Context c, float v) { return Math.round(v * c.getResources().getDisplayMetrics().scaledDensity); }

    // ---- 主题色 ----
    public static boolean dark(Context c) { return Store.dark(c); }
    public static int bg(Context c)     { return dark(c) ? Tokens.BG : Tokens.L_BG; }
    public static int card(Context c)   { return dark(c) ? Tokens.CARD : Tokens.L_CARD; }
    public static int text(Context c)   { return dark(c) ? Tokens.TEXT : Tokens.L_TEXT; }
    public static int muted(Context c)  { return dark(c) ? Tokens.MUTED : Tokens.L_MUTED; }
    public static int line(Context c)   { return dark(c) ? Tokens.LINE : Tokens.L_LINE; }
    public static int glassTop(Context c) { return dark(c) ? Tokens.GLASS_TOP : 0x22FFFFFF; }
    public static int glassBottom(Context c) { return dark(c) ? Tokens.GLASS_BTN : 0x0DFFFFFF; }
    public static int glassLine(Context c) { return dark(c) ? Tokens.GLASS_LINE : 0x8CFFFFFF; }

    // ---- 形状 ----
    public static GradientDrawable round(Context c, int color, float radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.RECTANGLE);
        d.setColor(color);
        d.setCornerRadius(dp(c, radiusDp));
        return d;
    }

    public static GradientDrawable roundStroke(Context c, int color, float radiusDp, int strokeColor, float strokeDp) {
        GradientDrawable d = round(c, color, radiusDp);
        d.setStroke(Math.max(1, dp(c, strokeDp)), strokeColor);
        return d;
    }

    /** 液态玻璃：上下两档渐变 + 0.5dp 亮边，API31+ 由 ViewOutlineProvider 之外的真实模糊卡片承载。 */
    public static GradientDrawable glass(Context c, float radiusDp) {
        GradientDrawable d = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{glassTop(c), glassBottom(c)});
        d.setCornerRadius(dp(c, radiusDp));
        d.setStroke(Math.max(1, dp(c, 0.5f)), glassLine(c));
        return d;
    }

    /** 点按水波纹。shape 为 null 时给一层透明底，避免 Ripple 无内容导致绘制异常。 */
    public static android.graphics.drawable.Drawable ripple(Context c, GradientDrawable shape) {
        GradientDrawable content = shape;
        if (content == null) {
            content = new GradientDrawable();
            content.setColor(0x00000000);
        }
        return new RippleDrawable(ColorStateList.valueOf(dark(c) ? 0x22FFFFFF : 0x14000000), content, null);
    }

    // ---- 文字 ----
    public static TextView tv(Context c, String s, float sizeSp, int color, boolean bold) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(sizeSp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setIncludeFontPadding(false);
        return t;
    }

    public static TextView title(Context c, String s) {
        TextView t = tv(c, s, Tokens.FS_TITLE, text(c), true);
        t.setLetterSpacing(-0.01f);
        return t;
    }

    public static TextView head(Context c, String s) { return tv(c, s, Tokens.FS_HEAD, text(c), true); }
    public static TextView body(Context c, String s) { return tv(c, s, Tokens.FS_BODY, text(c), false); }
    public static TextView sub(Context c, String s)  { return tv(c, s, Tokens.FS_SUB, muted(c), false); }
    public static TextView mini(Context c, String s) { return tv(c, s, Tokens.FS_MINI, muted(c), false); }

    public static TextView num(Context c, String s, float sizeSp, int color, boolean bold) {
        TextView t = tv(c, s, sizeSp, color, bold);
        t.setTypeface(Typeface.create("sans-serif-medium", bold ? Typeface.BOLD : Typeface.NORMAL));
        t.setFontFeatureSettings("tnum");
        return t;
    }

    // ---- 容器 ----
    public static LinearLayout column(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    public static LinearLayout row(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    public static LinearLayout cardView(Context c) {
        LinearLayout l = column(c);
        l.setBackground(round(c, card(c), Tokens.RADIUS));
        int p = dp(c, Tokens.CARD_PAD);
        l.setPadding(p, p, p, p);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(c, Tokens.GAP);
        l.setLayoutParams(lp);
        return l;
    }

    public static View hDivider(Context c) {
        View v = new View(c);
        v.setBackgroundColor(line(c));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(c, 0.5f)));
        lp.topMargin = dp(c, 10);
        lp.bottomMargin = dp(c, 10);
        v.setLayoutParams(lp);
        return v;
    }

    public static View vGap(Context c, float dp) {
        View v = new View(c);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(c, dp)));
        return v;
    }

    public static void marginBottom(Context c, View v, float dp) {
        ViewGroup.LayoutParams p = v.getLayoutParams();
        if (p instanceof LinearLayout.LayoutParams) {
            ((LinearLayout.LayoutParams) p).bottomMargin = dp(c, dp);
        }
    }

    /** 胶囊按钮：选中为实心白（深色）/ 实心黑（浅色），未选中为描边。 */
    public static TextView pill(Context c, String s, boolean on) {
        TextView t = tv(c, s, Tokens.FS_SUB, on ? (dark(c) ? Color.BLACK : Color.WHITE) : text(c), on);
        int h = dp(c, 34);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(c, 14), 0, dp(c, 14), 0);
        t.setMinHeight(h);
        t.setBackground(ripple(c, on
                ? round(c, dark(c) ? 0xFFF5F5F7 : 0xFF1D1D1F, Tokens.RADIUS_PILL)
                : roundStroke(c, 0x00000000, Tokens.RADIUS_PILL, line(c), 0.5f)));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, h);
        lp.rightMargin = dp(c, 8);
        t.setLayoutParams(lp);
        return t;
    }

    /** 涨跌幅小胶囊：红涨绿跌，中性为灰。 */
    public static TextView pctChip(Context c, double pct) {
        int color = pct > 0 ? Tokens.UP : pct < 0 ? Tokens.DOWN : muted(c);
        String s = (pct > 0 ? "+" : "") + Fmt.pct(pct);
        TextView t = num(c, s, Tokens.FS_SUB, Color.WHITE, true);
        int bgColor = pct > 0 ? 0xFFE5322D : pct < 0 ? 0xFF12A150 : 0x33888888;
        t.setBackground(round(c, bgColor, 8));
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(c, 8), dp(c, 3), dp(c, 8), dp(c, 3));
        t.setMinWidth(dp(c, 68));
        return t;
    }

    public static LinearLayout.LayoutParams lp(int w, int h) {
        return new LinearLayout.LayoutParams(w, h);
    }

    public static LinearLayout.LayoutParams lpWeight(float weight) {
        return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, weight);
    }

    public static void setSelectable(View v, boolean selectable) {
        v.setFocusable(selectable);
        v.setClickable(selectable);
    }

    public static int statusBarHeight(Context c) {
        int id = c.getResources().getIdentifier("status_bar_height", "dimen", "android");
        return id > 0 ? c.getResources().getDimensionPixelSize(id) : dp(c, 24);
    }
}
