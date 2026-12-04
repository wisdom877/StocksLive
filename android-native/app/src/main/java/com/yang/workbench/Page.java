package com.yang.workbench;

import android.app.Activity;
import android.content.Context;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** 页面基类：标题栏 + 可滚动内容区 + 统一的加载/错误态。 */
public abstract class Page {

    final Activity a;
    final Context c;
    protected LinearLayout body;
    private ScrollView scroll;
    private TextView titleView;
    private TextView state;
    /** 最近一次渲染/建视图的异常，供「页面自检」读取（正常为 null）。 */
    Throwable lastError;

    Page(Activity a) { this.a = a; this.c = a; }

    abstract String title();
    abstract void render();

    /** 渲染兜底：任何页面绘制抛异常都不杀进程，落成页内错误卡 + 写 crash.log。 */
    final void renderSafe() {
        try {
            render();
        } catch (Throwable t) {
            lastError = t;
            Crash.log(c, "render/" + getClass().getSimpleName(), t);
            try { showCrash(t); } catch (Throwable ignored) { }
        }
    }

    private void showCrash(Throwable t) {
        if (body == null) return;
        body.removeAllViews();
        LinearLayout card = Ui.cardView(c);
        card.addView(Ui.head(c, "这一屏出错，已记录"));
        card.addView(Ui.sub(c, Crash.shortMsg(t)));
        TextView again = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
        again.setPadding(0, Ui.dp(c, 10), 0, 0);
        again.setOnClickListener(v -> load());
        card.addView(again);
        body.addView(card);
        if (state != null) state.setText("可重试，或到 设置 → 崩溃记录 查看详情");
    }

    View view() {
        if (scroll != null) return scroll;
        try {
            return buildView();
        } catch (Throwable t) {
            lastError = t;
            Crash.log(c, "view/" + getClass().getSimpleName(), t);
            return brokenView(t);
        }
    }

    /** 连骨架都建不起来时的最小可显示视图（不经过任何页面自定义代码）。 */
    private View brokenView(Throwable t) {
        ScrollView sv = new ScrollView(c);
        sv.setBackgroundColor(Ui.bg(c));
        LinearLayout box = new LinearLayout(c);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(c, Tokens.PAD);
        box.setPadding(p, p, p, p);
        box.addView(Ui.head(c, "这一屏起不来"));
        box.addView(Ui.sub(c, Crash.shortMsg(t)));
        TextView again = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
        again.setPadding(0, Ui.dp(c, 10), 0, 0);
        again.setOnClickListener(v -> { scroll = null; a.recreate(); });
        box.addView(again);
        sv.addView(box, new ViewGroup.LayoutParams(-1, -2));
        return sv;
    }

    private View buildView() {
        scroll = new ScrollView(c);
        scroll.setBackgroundColor(Ui.bg(c));
        scroll.setFillViewport(true);
        body = Ui.column(c);
        int p = Ui.dp(c, Tokens.PAD);
        body.setPadding(p, Ui.dp(c, 10), p, p);
        scroll.addView(body, new ViewGroup.LayoutParams(-1, -2));
        buildHeader();
        state = Ui.sub(c, "");
        LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
        slp.topMargin = Ui.dp(c, 6);
        state.setLayoutParams(slp);
        body.addView(state);
        renderSafe();
        return scroll;
    }

    private void buildHeader() {
        LinearLayout head = Ui.row(c);
        head.setPadding(0, Ui.dp(c, 6), 0, Ui.dp(c, 12));
        titleView = Ui.title(c, title());
        head.addView(titleView, new LinearLayout.LayoutParams(0, -2, 1f));
        addTopIcons(head);
        View action = headerAction();
        if (action != null) head.addView(action);
        body.addView(head);
    }

    /** 右上角动作，默认无。 */
    View headerAction() { return null; }

    /** 全页统一的两个顶栏入口：记录、更多（对应 iOS 顶栏 ✎ 与 ⋯）。 */
    private void addTopIcons(LinearLayout head) {
        TextView notes = Ui.tv(c, "✎", 17, Ui.text(c), false);
        notes.setPadding(Ui.dp(c, 10), Ui.dp(c, 6), Ui.dp(c, 10), Ui.dp(c, 6));
        notes.setOnClickListener(v -> a.startActivity(new android.content.Intent(a, NotesActivity.class)));
        head.addView(notes);
        TextView more = Ui.tv(c, "⋯", 18, Ui.text(c), false);
        more.setPadding(Ui.dp(c, 8), Ui.dp(c, 4), Ui.dp(c, 4), Ui.dp(c, 6));
        more.setOnClickListener(v -> More.show(c));
        head.addView(more);
    }

    void setState(String s) { if (state != null) state.setText(s == null ? "" : s); }

    void load() {
        if (scroll == null) return;
        try { Alarm.reschedule(a); } catch (Throwable ignored) { }
        renderSafe();
    }

    /** 内容区清空重建时保留标题与状态行。 */
    void clearBody() {
        int keep = body.indexOfChild(state) + 1;
        while (body.getChildCount() > keep) body.removeViewAt(keep);
    }

    TextView actionBtn(String text, View.OnClickListener l) {
        TextView t = Ui.tv(c, text, Tokens.FS_SUB, Ui.text(c), false);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setGravity(Gravity.CENTER);
        t.setPadding(Ui.dp(c, 10), Ui.dp(c, 6), Ui.dp(c, 10), Ui.dp(c, 6));
        t.setBackground(Ui.roundStroke(c, 0x00000000, 999, Ui.line(c), 0.5f));
        t.setLayoutParams(new LinearLayout.LayoutParams(-2, -2));
        t.setOnClickListener(l);
        return t;
    }

    LinearLayout.LayoutParams cardLp() {
        return new LinearLayout.LayoutParams(-1, -2);
    }

    void addEmpty(String msg) {
        LinearLayout card = Ui.cardView(c);
        TextView t = Ui.sub(c, msg);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, Ui.dp(c, 18), 0, Ui.dp(c, 18));
        card.addView(t);
        body.addView(card);
    }
}
