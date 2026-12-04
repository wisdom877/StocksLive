package com.yang.workbench;

import android.content.Intent;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 市场（对应 web 端「大盘 / 榜单 / 热度 / 全球」）：
 *   /api/v1/dashboard 指数与持仓概览 · /api/v1/rank 涨跌幅榜 · /api/v1/heat 人气榜 · /api/v1/global-markets 港美股。
 */
public class MarketPage extends Page {

    private int tab = 0;                       // 0 指数 1 榜单 2 热度 3 全球
    private static final String[] TABS = {"指数", "榜单", "热度", "全球"};

    private JSONObject dash, rank, heat, global;
    private String err;
    private boolean loading;

    private LinearLayout tabRow;

    MarketPage(android.app.Activity a) { super(a); }

    @Override String title() { return "市场"; }

    @Override
    View headerAction() { return actionBtn("刷新", v -> reload()); }

    private void reload() {
        dash = rank = heat = global = null;
        err = null;
        load();
    }

    @Override
    void render() {
        clearBody();
        tabRow = Ui.row(c);
        tabRow.setBackground(Ui.round(c, Ui.card(c), 12));
        tabRow.setPadding(Ui.dp(c, 4), Ui.dp(c, 4), Ui.dp(c, 4), Ui.dp(c, 4));
        for (int i = 0; i < TABS.length; i++) {
            final int idx = i;
            TextView t = Ui.tv(c, TABS[i], Tokens.FS_SUB, tab == i ? (Ui.dark(c) ? 0xFF000000 : 0xFFFFFFFF) : Ui.muted(c), tab == i);
            t.setGravity(Gravity.CENTER);
            t.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
            t.setBackground(Ui.round(c, tab == i ? Ui.text(c) : 0x00000000, 9));
            t.setOnClickListener(v -> { tab = idx; render(); if (dataOf(idx) == null) fetch(idx); });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -2, 1f);
            lp.rightMargin = i == TABS.length - 1 ? 0 : Ui.dp(c, 4);
            tabRow.addView(t, lp);
        }
        LinearLayout.LayoutParams tlp = Ui.lp(-1, -2);
        tlp.bottomMargin = Ui.dp(c, 12);
        tabRow.setLayoutParams(tlp);
        body.addView(tabRow);

        if (dataOf(tab) == null) {
            if (err != null) {
                LinearLayout card = Ui.cardView(c);
                card.addView(Ui.sub(c, "读取失败：" + err));
                TextView retry = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
                retry.setPadding(0, Ui.dp(c, 10), 0, 0);
                retry.setOnClickListener(v -> reload());
                card.addView(retry);
                LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
                lp.topMargin = Ui.dp(c, 12);
                card.setLayoutParams(lp);
                body.addView(card);
            } else {
                fetch(tab);
                addEmpty("加载中…");
            }
            return;
        }
        switch (tab) {
            case 0: renderDash(); break;
            case 1: renderRank(); break;
            case 2: renderHeat(); break;
            default: renderGlobal(); break;
        }
    }

    private Object dataOf(int i) {
        return i == 0 ? dash : i == 1 ? rank : i == 2 ? heat : global;
    }

    private void fetch(int i) {
        if (loading) return;
        loading = true;
        String path = i == 0 ? "/api/v1/dashboard"
                : i == 1 ? "/api/v1/rank?by=pct&n=30"
                : i == 2 ? "/api/v1/heat"
                : "/api/v1/global-markets";
        Net.get(c, path, new Net.Cb() {
            @Override public void ok(JSONObject b) {
                loading = false;
                if (i == 0) dash = b; else if (i == 1) rank = b; else if (i == 2) heat = b; else global = b;
                if (tab == i) render();
            }

            @Override public void fail(String m) {
                loading = false;
                err = m;
                if (tab == i) render();
            }
        });
    }

    // ---------------- 指数 ----------------

    private void renderDash() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "大盘"), new LinearLayout.LayoutParams(0, -2, 1f));
        head.addView(Ui.mini(c, dash.optString("as_of", "")));
        card.addView(head);

        JSONArray idx = dash.optJSONArray("idx");
        if (idx != null) {
            LinearLayout grid = Ui.row(c);
            LinearLayout.LayoutParams glp = Ui.lp(-1, -2);
            glp.topMargin = Ui.dp(c, 10);
            grid.setLayoutParams(glp);
            for (int i = 0; i < idx.length(); i++) {
                JSONObject o = idx.optJSONObject(i);
                if (o == null) continue;
                LinearLayout cell = Ui.column(c);
                cell.setPadding(0, Ui.dp(c, 6), Ui.dp(c, 6), Ui.dp(c, 6));
                cell.addView(Ui.mini(c, o.optString("n")));
                cell.addView(Ui.num(c, Fmt.price(o.optDouble("v")), 17, Ui.text(c), true));
                cell.addView(Ui.num(c, Fmt.pct(o.optDouble("p")), Tokens.FS_MINI,
                        o.optDouble("p") >= 0 ? Tokens.UP : Tokens.DOWN, false));
                grid.addView(cell, new LinearLayout.LayoutParams(0, -2, 1f));
            }
            card.addView(grid);
        }
        body.addView(card);

        JSONObject hold = dash.optJSONObject("hold");
        if (hold != null) {
            LinearLayout hc = Ui.cardView(c);
            LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
            lp.topMargin = Ui.dp(c, 12);
            hc.setLayoutParams(lp);
            hc.addView(Ui.head(c, "我的持仓"));
            LinearLayout r = Ui.row(c);
            LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
            rlp.topMargin = Ui.dp(c, 10);
            r.setLayoutParams(rlp);
            r.addView(stat("市值", Fmt.money(hold.optDouble("mv"))), new LinearLayout.LayoutParams(0, -2, 1f));
            r.addView(stat("浮动盈亏", hold.isNull("pnl") ? "—" : Fmt.signed(hold.optDouble("pnl"))),
                    new LinearLayout.LayoutParams(0, -2, 1f));
            r.addView(stat("今日", hold.isNull("today") ? "—" : Fmt.pct(hold.optDouble("today"))),
                    new LinearLayout.LayoutParams(0, -2, 1f));
            hc.addView(r);
            hc.addView(Ui.mini(c, hold.optInt("n") + " 只 · 成本 " + Fmt.money(hold.optDouble("cost"))));
            body.addView(hc);
        }

        JSONArray todo = dash.optJSONArray("todo");
        if (todo != null && todo.length() > 0) {
            LinearLayout tc = Ui.cardView(c);
            LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
            lp.topMargin = Ui.dp(c, 12);
            tc.setLayoutParams(lp);
            tc.addView(Ui.head(c, "待处理"));
            for (int i = 0; i < todo.length(); i++) {
                JSONObject o = todo.optJSONObject(i);
                if (o == null) continue;
                LinearLayout row = Ui.row(c);
                LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
                rlp.topMargin = Ui.dp(c, 8);
                row.setLayoutParams(rlp);
                row.addView(Ui.body(c, o.optString("t")), new LinearLayout.LayoutParams(0, -2, 1f));
                row.addView(Ui.mini(c, o.optString("sub")));
                tc.addView(row);
            }
            body.addView(tc);
        }
    }

    private View stat(String label, String value) {
        LinearLayout col = Ui.column(c);
        col.addView(Ui.mini(c, label));
        TextView v = Ui.num(c, value, Tokens.FS_BODY, Ui.text(c), true);
        v.setPadding(0, Ui.dp(c, 2), 0, 0);
        col.addView(v);
        return col;
    }

    // ---------------- 榜单 ----------------

    private void renderRank() {
        JSONArray items = rank.optJSONArray("items");
        String date = rank.isNull("date") ? "" : rank.optString("date");
        if (items == null || items.length() == 0) {
            addEmpty("榜单暂无数据" + (date.isEmpty() ? "（服务端还没跑当日报表）" : "·" + date));
            return;
        }
        LinearLayout card = Ui.cardView(c);
        card.addView(Ui.head(c, "涨幅榜 · " + date));
        for (int i = 0; i < items.length(); i++) {
            JSONObject o = items.optJSONObject(i);
            if (o == null) continue;
            card.addView(quoteRow(o, i + 1));
        }
        body.addView(card);
    }

    private View quoteRow(final JSONObject o, int no) {
        LinearLayout row = Ui.row(c);
        row.setPadding(0, Ui.dp(c, 9), 0, Ui.dp(c, 9));
        row.setBackground(Ui.ripple(c, null));
        if (no > 0) {
            TextView n = Ui.num(c, String.valueOf(no), Tokens.FS_MINI, Ui.muted(c), false);
            LinearLayout.LayoutParams nlp = Ui.lp(Ui.dp(c, 24), -2);
            n.setLayoutParams(nlp);
            row.addView(n);
        }
        LinearLayout left = Ui.column(c);
        left.addView(Ui.body(c, o.optString("name")));
        String t = o.optString("tag", "");
        left.addView(Ui.mini(c, o.optString("code") + (t.isEmpty() ? "" : " · " + cut(t, 18))));
        row.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
        double pct = o.optDouble("pct", 0);
        row.addView(Ui.num(c, Fmt.pct(pct), Tokens.FS_BODY, pct >= 0 ? Tokens.UP : Tokens.DOWN, true));
        row.setOnClickListener(v -> {
            Intent it = new Intent(c, DetailActivity.class);
            it.putExtra("code", o.optString("code"));
            it.putExtra("name", o.optString("name"));
            c.startActivity(it);
        });
        return row;
    }

    private static String cut(String s, int n) { return s.length() <= n ? s : s.substring(0, n) + "…"; }

    // ---------------- 热度 ----------------

    private void renderHeat() {
        JSONArray items = heat.optJSONArray("items");
        if (items == null || items.length() == 0) { addEmpty("热度暂无数据"); return; }
        LinearLayout card = Ui.cardView(c);
        card.addView(Ui.head(c, heat.optString("name", "人气榜")));
        for (int i = 0; i < items.length(); i++) {
            JSONObject o = items.optJSONObject(i);
            if (o == null) continue;
            card.addView(quoteRow(o, o.optInt("rank", i + 1)));
        }
        body.addView(card);
    }

    // ---------------- 全球 ----------------

    private void renderGlobal() {
        String[] keys = {"hk", "us", "cn"};
        String[] names = {"港股", "美股", "A 股期货 / 其他"};
        boolean any = false;
        for (int k = 0; k < keys.length; k++) {
            JSONArray arr = global.optJSONArray(keys[k]);
            if (arr == null || arr.length() == 0) continue;
            any = true;
            LinearLayout card = Ui.cardView(c);
            if (k > 0) {
                LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
                lp.topMargin = Ui.dp(c, 12);
                card.setLayoutParams(lp);
            }
            card.addView(Ui.head(c, names[k]));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                LinearLayout row = Ui.row(c);
                row.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
                LinearLayout left = Ui.column(c);
                left.addView(Ui.body(c, o.optString("name")));
                left.addView(Ui.mini(c, o.optString("time")));
                row.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
                LinearLayout right = Ui.column(c);
                right.setGravity(Gravity.END);
                right.addView(Ui.num(c, Fmt.price(o.optDouble("price")), Tokens.FS_BODY, Ui.text(c), true));
                right.addView(Ui.num(c, Fmt.pct(o.optDouble("pct")), Tokens.FS_MINI,
                        o.optDouble("pct") >= 0 ? Tokens.UP : Tokens.DOWN, false));
                row.addView(right);
                card.addView(row);
            }
            body.addView(card);
        }
        if (!any) addEmpty("全球市场暂无数据");
    }
}
