package com.yang.workbench;

import android.content.Intent;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 我的（web 端「设置 / 数据总览 / 复盘 / 提醒 / 分组 / 标签」的入口集合）：
 *   /work/overview 工作总览 · /digest 复盘日报 · /price-alerts 提醒价 ·
 *   /tags 标签 · /groups 分组与 /stocks 股票管理 · /ai/note 随手记转记录。
 */
public class MorePage extends Page {

    private JSONObject overview, alerts, ai;
    private JSONArray digest, tagsHot, tagsMine, groups, stocks;
    private String err;

    MorePage(android.app.Activity a) { super(a); }

    @Override String title() { return "我的"; }

    @Override
    View headerAction() {
        return actionBtn("设置", v -> c.startActivity(new Intent(c, SettingsActivity.class)));
    }

    @Override
    void render() {
        clearBody();
        if (err != null) {
            LinearLayout card = Ui.cardView(c);
            card.addView(Ui.sub(c, "读取失败：" + err));
            TextView retry = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
            retry.setPadding(0, Ui.dp(c, 10), 0, 0);
            retry.setOnClickListener(v -> { err = null; overview = alerts = null; digest = tagsHot = groups = stocks = null; fetchAll(); render(); });
            card.addView(retry);
            body.addView(card);
            return;
        }
        if (overview == null && digest == null && stocks == null) {
            fetchAll();
            addEmpty("加载中…");
            return;
        }

        body.addView(overviewCard());
        body.addView(alertCard());
        body.addView(digestCard());
        body.addView(groupCard());
        body.addView(stockCard());
        body.addView(tagCard());
        body.addView(aiCard());

        LinearLayout about = Ui.cardView(c);
        LinearLayout.LayoutParams alp = Ui.lp(-1, -2);
        alp.topMargin = Ui.dp(c, 12);
        about.setLayoutParams(alp);
        about.addView(Ui.head(c, "关于"));
        about.addView(Ui.mini(c, "黄杨科技 · 安卓原生 0.0.7 · 与 iOS / HD / 网页三端同源数据"));
        body.addView(about);
    }

    private void fetchAll() {
        Net.get(c, "/api/v1/work/overview?start=" + ShiftRule.addDays(ShiftRule.todayBj(), -6)
                + "&end=" + ShiftRule.todayBj(), new Net.Cb() {
            @Override public void ok(JSONObject b) { overview = b; render(); }
            @Override public void fail(String m) { if (err == null) err = m; render(); }
        });
        Net.get(c, "/api/v1/digest", new Net.Cb() {
            @Override public void ok(JSONObject b) { digest = b.optJSONArray("items"); render(); }
            @Override public void fail(String m) { if (err == null) err = m; render(); }
        });
        Net.get(c, "/api/v1/price-alerts", new Net.Cb() {
            @Override public void ok(JSONObject b) { alerts = b; render(); }
            @Override public void fail(String m) { if (err == null) err = m; render(); }
        });
        Net.get(c, "/api/v1/tags", new Net.Cb() {
            @Override public void ok(JSONObject b) { tagsHot = b.optJSONArray("hot"); tagsMine = b.optJSONArray("mine"); render(); }
            @Override public void fail(String m) { if (err == null) err = m; render(); }
        });
        Net.get(c, "/api/v1/groups", new Net.Cb() {
            @Override public void ok(JSONObject b) { groups = b.optJSONArray("items"); render(); }
            @Override public void fail(String m) { }
        });
        Net.get(c, "/api/v1/stocks", new Net.Cb() {
            @Override public void ok(JSONObject b) { stocks = b.optJSONArray("items"); render(); }
            @Override public void fail(String m) { }
        });
    }

    // ---------------- 工作总览 ----------------

    private View overviewCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "工作总览"), new LinearLayout.LayoutParams(0, -2, 1f));
        head.addView(Ui.mini(c, "近 7 天"));
        card.addView(head);
        JSONObject days = overview == null ? null : overview.optJSONObject("days");
        if (days == null || days.length() == 0) {
            card.addView(Ui.mini(c, "暂无记录"));
            return card;
        }
        int focusMin = 0, runs = 0, tasks = 0, done = 0, shiftMin = 0, marks = 0;
        java.util.Iterator<String> it = days.keys();
        while (it.hasNext()) {
            JSONObject d = days.optJSONObject(it.next());
            if (d == null) continue;
            focusMin += d.optInt("focus_min");
            runs += d.optInt("focus_runs");
            tasks += d.optInt("task_all");
            done += d.optInt("task_done");
            shiftMin += d.optInt("shift_min");
            marks += d.optInt("mark_n");
        }
        LinearLayout r1 = Ui.row(c);
        LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
        rlp.topMargin = Ui.dp(c, 10);
        r1.setLayoutParams(rlp);
        r1.addView(stat("专注", focusMin / 60 + "h" + (focusMin % 60) + "m"), new LinearLayout.LayoutParams(0, -2, 1f));
        r1.addView(stat("场次", String.valueOf(runs)), new LinearLayout.LayoutParams(0, -2, 1f));
        r1.addView(stat("任务", done + "/" + tasks), new LinearLayout.LayoutParams(0, -2, 1f));
        card.addView(r1);
        LinearLayout r2 = Ui.row(c);
        LinearLayout.LayoutParams r2lp = Ui.lp(-1, -2);
        r2lp.topMargin = Ui.dp(c, 8);
        r2.setLayoutParams(r2lp);
        r2.addView(stat("值班", shiftMin / 60 + "h"), new LinearLayout.LayoutParams(0, -2, 1f));
        r2.addView(stat("批注", String.valueOf(marks)), new LinearLayout.LayoutParams(0, -2, 1f));
        r2.addView(stat("记录", String.valueOf(digest == null ? 0 : digest.length())), new LinearLayout.LayoutParams(0, -2, 1f));
        card.addView(r2);
        return card;
    }

    private View stat(String label, String value) {
        LinearLayout col = Ui.column(c);
        col.addView(Ui.mini(c, label));
        TextView v = Ui.num(c, value, Tokens.FS_BODY, Ui.text(c), true);
        v.setPadding(0, Ui.dp(c, 2), 0, 0);
        col.addView(v);
        return col;
    }

    // ---------------- 提醒价 ----------------

    private View alertCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 12);
        card.setLayoutParams(lp);
        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "提醒价"), new LinearLayout.LayoutParams(0, -2, 1f));
        TextView add = Ui.tv(c, "＋ 新建", Tokens.FS_SUB, Ui.text(c), true);
        add.setPadding(Ui.dp(c, 8), Ui.dp(c, 4), 0, Ui.dp(c, 4));
        add.setOnClickListener(v -> openAlertEditor());
        head.addView(add);
        card.addView(head);

        JSONArray active = alerts == null ? null : alerts.optJSONArray("active");
        if (active == null || active.length() == 0) {
            card.addView(Ui.mini(c, "没有生效中的提醒"));
        } else {
            for (int i = 0; i < active.length(); i++) {
                final JSONObject o = active.optJSONObject(i);
                if (o == null) continue;
                LinearLayout row = Ui.row(c);
                row.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
                LinearLayout left = Ui.column(c);
                left.addView(Ui.body(c, o.optString("name", o.optString("code"))));
                left.addView(Ui.mini(c, kindText(o.optString("kind")) + " " + Fmt.price(o.optDouble("value"))
                        + (o.optInt("armed", 1) == 1 ? "" : " · 待重新武装")));
                row.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
                TextView del = Ui.tv(c, "删除", Tokens.FS_MINI, Ui.muted(c), false);
                del.setPadding(Ui.dp(c, 10), Ui.dp(c, 6), 0, Ui.dp(c, 6));
                del.setOnClickListener(v -> Net.del(c, "/api/v1/price-alerts/" + o.optInt("id"), new Net.Cb() {
                    @Override public void ok(JSONObject b) { Toastx.show(c, "已删除"); alerts = null; render(); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                }));
                row.addView(del);
                card.addView(row);
            }
        }

        JSONArray events = alerts == null ? null : alerts.optJSONArray("events");
        if (events != null && events.length() > 0) {
            LinearLayout eh = Ui.row(c);
            LinearLayout.LayoutParams elp = Ui.lp(-1, -2);
            elp.topMargin = Ui.dp(c, 10);
            eh.setLayoutParams(elp);
            eh.addView(Ui.mini(c, "已触发 " + events.length() + " 条"), new LinearLayout.LayoutParams(0, -2, 1f));
            TextView read = Ui.tv(c, "全部已读", Tokens.FS_MINI, Ui.text(c), true);
            read.setOnClickListener(v -> Net.post(c, "/api/v1/price-alerts/read", new JSONObject(), new Net.Cb() {
                @Override public void ok(JSONObject b) { Toastx.show(c, "已标记已读"); alerts = null; render(); }
                @Override public void fail(String m) { Toastx.show(c, m); }
            }));
            eh.addView(read);
            card.addView(eh);
            for (int i = 0; i < Math.min(5, events.length()); i++) {
                JSONObject e = events.optJSONObject(i);
                if (e == null) continue;
                card.addView(Ui.mini(c, e.optString("name", e.optString("code")) + " · "
                        + kindText(e.optString("kind")) + " " + Fmt.price(e.optDouble("value"))
                        + " → 触价 " + Fmt.price(e.optDouble("price")) + " · " + Fmt.md(e.optString("fired_at"))));
            }
        }
        return card;
    }

    private String kindText(String k) {
        if ("up".equals(k)) return "涨到";
        if ("down".equals(k)) return "跌到";
        return "振幅";
    }

    private void openAlertEditor() {
        LinearLayout form = Ui.column(c);
        final String[] code = {""}, kind = {"up"};
        EditText codeIn = Sheet.field(c, form, "代码", "600000", "", false);
        EditText valIn = Sheet.field(c, form, "阈值", "价格，或振幅百分比", "", false);
        form.addView(Ui.mini(c, "方向"));
        LinearLayout strip = Ui.row(c);
        String[] names = {"涨到", "跌到", "振幅"};
        String[] keys = {"up", "down", "pct"};
        TextView[] chips = new TextView[3];
        for (int i = 0; i < 3; i++) {
            final int idx = i;
            chips[i] = Ui.pill(c, names[i], i == 0);
            LinearLayout.LayoutParams lp = Ui.lp(-2, -2);
            lp.rightMargin = Ui.dp(c, 8);
            lp.topMargin = Ui.dp(c, 8);
            chips[i].setLayoutParams(lp);
            chips[i].setOnClickListener(v -> {
                kind[0] = keys[idx];
                for (int j = 0; j < 3; j++) chips[j].setBackground(Ui.round(c, j == idx ? Ui.text(c) : Ui.line(c), 999));
            });
            strip.addView(chips[i]);
        }
        form.addView(strip);
        Sheet.show(c, "新建提醒", "触发一次后自动复位", form, "保存", () -> {
            String cd = codeIn.getText().toString().trim();
            String v = valIn.getText().toString().trim();
            if (cd.length() != 6 || v.isEmpty()) { Toastx.show(c, "代码 6 位、阈值必填"); return; }
            try {
                JSONObject body = new JSONObject();
                body.put("code", cd);
                body.put("kind", kind[0]);
                body.put("value", Double.parseDouble(v));
                Net.post(c, "/api/v1/price-alerts", body, new Net.Cb() {
                    @Override public void ok(JSONObject b) { Toastx.show(c, "已保存"); alerts = null; render(); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                });
            } catch (Exception e) { Toastx.show(c, "阈值要是数字"); }
        });
    }

    // ---------------- 复盘 ----------------

    private View digestCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 12);
        card.setLayoutParams(lp);
        card.addView(Ui.head(c, "复盘日报"));
        if (digest == null || digest.length() == 0) {
            card.addView(Ui.mini(c, "还没有复盘记录"));
            return card;
        }
        for (int i = 0; i < Math.min(4, digest.length()); i++) {
            final JSONObject o = digest.optJSONObject(i);
            if (o == null) continue;
            LinearLayout row = Ui.column(c);
            row.setPadding(0, Ui.dp(c, 9), 0, Ui.dp(c, 9));
            row.setBackground(Ui.ripple(c, null));
            row.addView(Ui.mini(c, o.optString("day") + " · " + ("am".equals(o.optString("slot")) ? "早盘" : "收盘")));
            TextView t = Ui.body(c, o.optString("content"));
            t.setMaxLines(2);
            t.setEllipsize(android.text.TextUtils.TruncateAt.END);
            t.setPadding(0, Ui.dp(c, 3), 0, 0);
            row.addView(t);
            row.setOnClickListener(v -> {
                LinearLayout box = Ui.column(c);
                TextView full = Ui.body(c, o.optString("content"));
                full.setTextIsSelectable(true);
                box.addView(full);
                Sheet.show(c, o.optString("day") + " 复盘", box);
            });
            card.addView(row);
        }
        return card;
    }

    // ---------------- 分组 ----------------

    private View groupCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 12);
        card.setLayoutParams(lp);
        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "自选分组"), new LinearLayout.LayoutParams(0, -2, 1f));
        TextView add = Ui.tv(c, "＋ 新建", Tokens.FS_SUB, Ui.text(c), true);
        add.setPadding(Ui.dp(c, 8), Ui.dp(c, 4), 0, Ui.dp(c, 4));
        add.setOnClickListener(v -> Sheet.input(c, "新建分组", "组名，如「液冷」", "", false, "新建", name -> {
            if (name.isEmpty()) return;
            try {
                JSONObject body = new JSONObject();
                body.put("name", name);
                Net.post(c, "/api/v1/groups", body, new Net.Cb() {
                    @Override public void ok(JSONObject b) { Toastx.show(c, "已新建「" + name + "」"); groups = null; render(); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                });
            } catch (Exception ignore) { }
        }));
        head.addView(add);
        card.addView(head);

        if (groups == null || groups.length() == 0) {
            card.addView(Ui.mini(c, "还没有分组"));
            return card;
        }
        for (int i = 0; i < groups.length(); i++) {
            final JSONObject g = groups.optJSONObject(i);
            if (g == null) continue;
            LinearLayout row = Ui.row(c);
            row.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
            View dot = new View(c);
            dot.setBackground(Ui.round(c, parseColor(g.optString("color", "#0a84ff")), 999));
            LinearLayout.LayoutParams dlp = Ui.lp(Ui.dp(c, 8), Ui.dp(c, 8));
            dlp.rightMargin = Ui.dp(c, 8);
            dot.setLayoutParams(dlp);
            row.addView(dot);
            row.addView(Ui.body(c, g.optString("name")), new LinearLayout.LayoutParams(0, -2, 1f));
            row.addView(Ui.mini(c, g.optInt("count") + " 只"));
            row.setOnLongClickListener(v -> { confirmDelGroup(g); return true; });
            row.setOnClickListener(v -> Sheet.input(c, "重命名分组", "新组名", g.optString("name"), false, "保存", name -> {
                if (name.isEmpty()) return;
                try {
                    JSONObject body = new JSONObject();
                    body.put("name", name);
                    Net.patch(c, "/api/v1/groups/" + g.optInt("id"), body, new Net.Cb() {
                        @Override public void ok(JSONObject b) { Toastx.show(c, "已改名"); groups = null; render(); }
                        @Override public void fail(String m) { Toastx.show(c, m); }
                    });
                } catch (Exception ignore) { }
            }));
            card.addView(row);
        }
        card.addView(Ui.mini(c, "长按分组可删除"));
        return card;
    }

    private void confirmDelGroup(final JSONObject g) {
        Sheet.show(c, "删除分组「" + g.optString("name") + "」？", "组内股票会回到未分组，不会删除。",
                Ui.column(c), "删除", () -> {
                    Net.del(c, "/api/v1/groups/" + g.optInt("id"), new Net.Cb() {
                        @Override public void ok(JSONObject b) { Toastx.show(c, "已删除分组"); groups = null; render(); }
                        @Override public void fail(String m) { Toastx.show(c, m); }
                    });
                });
    }

    private static int parseColor(String s) {
        try { return android.graphics.Color.parseColor(s); } catch (Exception e) { return 0xFF0A84FF; }
    }

    // ---------------- 股票管理 ----------------

    private View stockCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 12);
        card.setLayoutParams(lp);
        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "股票管理"), new LinearLayout.LayoutParams(0, -2, 1f));
        TextView add = Ui.tv(c, "＋ 加自选", Tokens.FS_SUB, Ui.text(c), true);
        add.setPadding(Ui.dp(c, 8), Ui.dp(c, 4), 0, Ui.dp(c, 4));
        add.setOnClickListener(v -> openStockAdd());
        head.addView(add);
        card.addView(head);

        if (stocks == null || stocks.length() == 0) {
            card.addView(Ui.mini(c, "自选还是空的"));
            return card;
        }
        for (int i = 0; i < Math.min(30, stocks.length()); i++) {
            final JSONObject s = stocks.optJSONObject(i);
            if (s == null) continue;
            LinearLayout row = Ui.row(c);
            row.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
            row.setBackground(Ui.ripple(c, null));
            LinearLayout left = Ui.column(c);
            left.addView(Ui.body(c, s.optString("name")));
            String g = s.optString("group_name", "");
            left.addView(Ui.mini(c, s.optString("code") + " · " + ("hold".equals(s.optString("bucket")) ? "持仓" : "自选")
                    + (g.isEmpty() ? "" : " · " + g)));
            row.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
            row.addView(Ui.num(c, s.optDouble("shares", 0) > 0 ? s.optString("shares") + " 股" : "", Tokens.FS_MINI, Ui.muted(c), false));
            row.setOnClickListener(v -> openStockEdit(s));
            card.addView(row);
        }
        return card;
    }

    private void openStockAdd() {
        LinearLayout form = Ui.column(c);
        EditText codeIn = Sheet.field(c, form, "代码", "6 位数字", "", false);
        EditText nameIn = Sheet.field(c, form, "名称", "可留空，由行情补", "", false);
        Sheet.show(c, "加自选", "先按名称直加，不校验行情也能进", form, "加入", () -> {
            String cd = codeIn.getText().toString().trim();
            if (cd.length() != 6) { Toastx.show(c, "代码要 6 位"); return; }
            try {
                JSONObject body = new JSONObject();
                body.put("code", cd);
                String nm = nameIn.getText().toString().trim();
                if (!nm.isEmpty()) { body.put("name", nm); body.put("fast", true); }
                Net.post(c, "/api/v1/stocks", body, new Net.Cb() {
                    @Override public void ok(JSONObject b) { Toastx.show(c, "已加入"); stocks = null; render(); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                });
            } catch (Exception ignore) { }
        });
    }

    private void openStockEdit(final JSONObject s) {
        LinearLayout form = Ui.column(c);
        form.addView(Ui.mini(c, s.optString("code") + " · " + s.optString("name")));
        EditText sharesIn = Sheet.field(c, form, "持股数", "0 表示只观察", trimNum(s.optDouble("shares", 0)), false);
        sharesIn.setInputType(android.text.InputType.TYPE_CLASS_NUMBER | android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText costIn = Sheet.field(c, form, "成本价", "可留空", s.isNull("cost") ? "" : trimNum(s.optDouble("cost")), false);
        costIn.setInputType(android.text.InputType.TYPE_CLASS_NUMBER | android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText noteIn = Sheet.field(c, form, "备注", "一句话", s.optString("note", ""), true);

        form.addView(Ui.mini(c, "分组"));
        LinearLayout strip = Ui.row(c);
        final Integer[] pick = {s.isNull("group_id") ? null : s.optInt("group_id")};
        List<String> labels = new ArrayList<>();
        final List<Integer> ids = new ArrayList<>();
        labels.add("未分组");
        ids.add(null);
        if (groups != null) {
            for (int i = 0; i < groups.length(); i++) {
                JSONObject g = groups.optJSONObject(i);
                if (g == null) continue;
                labels.add(g.optString("name"));
                ids.add(g.optInt("id"));
            }
        }
        TextView[] chips = new TextView[labels.size()];
        for (int i = 0; i < labels.size(); i++) {
            final int idx = i;
            boolean on = (pick[0] == null && ids.get(i) == null) || (pick[0] != null && pick[0].equals(ids.get(i)));
            chips[i] = Ui.pill(c, labels.get(i), on);
            LinearLayout.LayoutParams lp = Ui.lp(-2, -2);
            lp.rightMargin = Ui.dp(c, 8);
            lp.topMargin = Ui.dp(c, 8);
            chips[i].setLayoutParams(lp);
            chips[i].setOnClickListener(v -> {
                pick[0] = ids.get(idx);
                for (int j = 0; j < chips.length; j++)
                    chips[j].setBackground(Ui.round(c, j == idx ? Ui.text(c) : Ui.line(c), 999));
            });
            strip.addView(chips[i]);
        }
        form.addView(strip);

        LinearLayout ops = Ui.row(c);
        LinearLayout.LayoutParams olp = Ui.lp(-1, -2);
        olp.topMargin = Ui.dp(c, 14);
        ops.setLayoutParams(olp);
        TextView del = Ui.tv(c, "移出自选", Tokens.FS_SUB, Tokens.DOWN, false);
        del.setOnClickListener(v -> Sheet.show(c, "移出「" + s.optString("name") + "」？", "会连带删除该股的备注与标签。",
                Ui.column(c), "移出", () -> {
                    Net.del(c, "/api/v1/stocks/" + s.optString("code"), new Net.Cb() {
                        @Override public void ok(JSONObject b) { Toastx.show(c, "已移出"); stocks = null; render(); }
                        @Override public void fail(String m) { Toastx.show(c, m); }
                    });
                }));
        ops.addView(del, new LinearLayout.LayoutParams(0, -2, 1f));
        form.addView(ops);

        Sheet.show(c, "编辑持仓", "改完即时生效", form, "保存", () -> {
            try {
                JSONObject body = new JSONObject();
                String sh = sharesIn.getText().toString().trim();
                String ct = costIn.getText().toString().trim();
                body.put("shares", sh.isEmpty() ? 0 : Double.parseDouble(sh));
                body.put("cost", ct.isEmpty() ? JSONObject.NULL : Double.parseDouble(ct));
                body.put("note", noteIn.getText().toString().trim());
                body.put("group_id", pick[0] == null ? JSONObject.NULL : pick[0]);
                Net.patch(c, "/api/v1/stocks/" + s.optString("code"), body, new Net.Cb() {
                    @Override public void ok(JSONObject b) { Toastx.show(c, "已保存"); stocks = null; render(); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                });
            } catch (Exception e) { Toastx.show(c, "数字格式不对"); }
        });
    }

    private static String trimNum(double v) {
        if (v == Math.rint(v)) return String.valueOf((long) v);
        return String.valueOf(v);
    }

    // ---------------- 标签 ----------------

    private View tagCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 12);
        card.setLayoutParams(lp);
        card.addView(Ui.head(c, "标签"));
        if (tagsHot != null && tagsHot.length() > 0) {
            card.addView(Ui.mini(c, "今日热门"));
            LinearLayout wrap = Ui.row(c);
            wrap.setOrientation(LinearLayout.HORIZONTAL);
            for (int i = 0; i < Math.min(8, tagsHot.length()); i++) {
                JSONObject t = tagsHot.optJSONObject(i);
                if (t == null) continue;
                double p = t.optDouble("pct", 0);
                TextView chip = Ui.tv(c, t.optString("name") + " " + Fmt.pct(p), Tokens.FS_MINI,
                        p >= 0 ? Tokens.UP : Tokens.DOWN, false);
                chip.setPadding(Ui.dp(c, 9), Ui.dp(c, 5), Ui.dp(c, 9), Ui.dp(c, 5));
                chip.setBackground(Ui.round(c, Ui.dark(c) ? 0x14FFFFFF : 0x0D000000, 999));
                LinearLayout.LayoutParams clp = Ui.lp(-2, -2);
                clp.rightMargin = Ui.dp(c, 6);
                clp.topMargin = Ui.dp(c, 6);
                chip.setLayoutParams(clp);
                wrap.addView(chip);
            }
            card.addView(wrap);
        }
        if (tagsMine != null && tagsMine.length() > 0) {
            card.addView(Ui.mini(c, "我的标签"));
            LinearLayout wrap = Ui.row(c);
            for (int i = 0; i < Math.min(20, tagsMine.length()); i++) {
                String name = tagsMine.optString(i, "");
                if (name.isEmpty()) continue;
                TextView chip = Ui.tv(c, name, Tokens.FS_MINI, Ui.text(c), false);
                chip.setPadding(Ui.dp(c, 9), Ui.dp(c, 5), Ui.dp(c, 9), Ui.dp(c, 5));
                chip.setBackground(Ui.roundStroke(c, 0x00000000, 999, Ui.line(c), 0.5f));
                LinearLayout.LayoutParams clp = Ui.lp(-2, -2);
                clp.rightMargin = Ui.dp(c, 6);
                clp.topMargin = Ui.dp(c, 6);
                chip.setLayoutParams(clp);
                wrap.addView(chip);
            }
            card.addView(wrap);
        }
        if ((tagsHot == null || tagsHot.length() == 0) && (tagsMine == null || tagsMine.length() == 0))
            card.addView(Ui.mini(c, "还没有标签"));
        return card;
    }

    // ---------------- AI 随手记 ----------------

    private View aiCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 12);
        card.setLayoutParams(lp);
        card.addView(Ui.head(c, "随手记 · AI 归类"));
        card.addView(Ui.mini(c, "写一句，服务端用 DeepSeek 归到记录并打标签"));
        TextView btn = Ui.tv(c, "＋ 写一句", Tokens.FS_SUB, Ui.text(c), true);
        btn.setPadding(0, Ui.dp(c, 10), 0, Ui.dp(c, 4));
        btn.setOnClickListener(v -> openAiNote());
        card.addView(btn);
        if (ai != null) {
            TextView t = Ui.body(c, ai.optString("content"));
            t.setPadding(0, Ui.dp(c, 6), 0, 0);
            card.addView(t);
            card.addView(Ui.mini(c, "阶段 " + ai.optString("stage") + " · 标签 " + ai.optJSONArray("tags")));
        }
        return card;
    }

    private void openAiNote() {
        LinearLayout form = Ui.column(c);
        EditText textIn = Sheet.field(c, form, "写点什么", "比如：今天把液态玻璃的滑动条改回无色", "", true);
        Sheet.show(c, "随手记", "会存成一条记录（含 AI 标签）", form, "提交", () -> {
            String text = textIn.getText().toString().trim();
            if (text.isEmpty()) { Toastx.show(c, "先写点什么"); return; }
            try {
                JSONObject body = new JSONObject();
                body.put("text", text);
                Net.post(c, "/api/v1/ai/note", body, new Net.Cb() {
                    @Override public void ok(JSONObject b) { ai = b; Toastx.show(c, "已存成记录"); render(); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                });
            } catch (Exception ignore) { }
        });
    }
}
