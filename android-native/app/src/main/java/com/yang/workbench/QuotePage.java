package com.yang.workbench;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** 行情：自选 / 持仓 / 全部，数据来自 /api/v1/board。 */
public class QuotePage extends Page {

    private JSONObject board;
    private String bucket = "watch";
    private String loadErr;
    private boolean loading;

    QuotePage(android.app.Activity a) { super(a); }

    @Override String title() { return "行情"; }

    @Override
    View headerAction() {
        return actionBtn("刷新", v -> { board = null; load(); });
    }

    @Override
    void render() {
        clearBody();
        JSONObject b = board;
        if (b == null) {
            if (loading) { addEmpty("加载中…"); return; }
            if (loadErr != null) {
                LinearLayout card = Ui.cardView(c);
                card.addView(Ui.sub(c, "读取失败：" + loadErr));
                TextView retry = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
                retry.setPadding(0, Ui.dp(c, 10), 0, 0);
                retry.setOnClickListener(v -> load());
                card.addView(retry);
                body.addView(card);
                return;
            }
            load();
            return;
        }
        // 市场状态 + 分段
        LinearLayout seg = Ui.row(c);
        seg.setPadding(0, 0, 0, Ui.dp(c, 12));
        seg.addView(pill("自选", "watch"));
        seg.addView(pill("持仓", "hold"));
        seg.addView(pill("全部", "all"));
        LinearLayout.LayoutParams segLp = Ui.lp(-1, -2);
        seg.setLayoutParams(segLp);
        body.addView(seg);

        JSONObject sum = b.optJSONObject("sum");
        JSONObject mkt = b.optJSONObject("market");
        LinearLayout card = Ui.cardView(c);
        LinearLayout top = Ui.row(c);
        TextView name = Ui.tv(c, "组合", Tokens.FS_SUB, Ui.muted(c), false);
        top.addView(name, new LinearLayout.LayoutParams(0, -2, 1f));
        String state = mkt == null ? "" : mkt.optString("text", "");
        TextView st = Ui.mini(c, state);
        st.setBackground(Ui.round(c, 0x1AFFFFFF, 8));
        st.setPadding(Ui.dp(c, 8), Ui.dp(c, 3), Ui.dp(c, 8), Ui.dp(c, 3));
        top.addView(st);
        card.addView(top);

        if (sum != null) {
            LinearLayout mv = Ui.row(c);
            LinearLayout.LayoutParams mvlp = Ui.lp(-1, -2);
            mvlp.topMargin = Ui.dp(c, 10);
            mv.setLayoutParams(mvlp);
            mv.addView(kv("总市值", Fmt.money(sum.optDouble("mv", 0)), Ui.text(c)));
            mv.addView(kv("今日", Fmt.signed(sum.optDouble("today", 0)), pair(sum.optDouble("today", 0))));
            mv.addView(kv("盈亏", Fmt.signed(sum.optDouble("pnl", 0)) + "  " + Fmt.signed(sum.optDouble("pct", 0)) + "%",
                    pair(sum.optDouble("pnl", 0))));
            card.addView(mv);
        }
        body.addView(card);

        JSONArray arr = b.optJSONArray("stocks");
        List<JSONObject> rows = new ArrayList<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject s = arr.optJSONObject(i);
                if (s == null) continue;
                String bk = s.optString("bucket", "");
                if (bucket.equals("all") || bk.equals(bucket)) rows.add(s);
            }
        }
        if (rows.isEmpty()) { addEmpty(bucket.equals("hold") ? "还没有持仓" : "还没有自选"); return; }

        LinearLayout list = Ui.cardView(c);
        list.setPadding(0, Ui.dp(c, 4), 0, Ui.dp(c, 4));
        for (int i = 0; i < rows.size(); i++) {
            list.addView(row(rows.get(i)));
            if (i < rows.size() - 1) {
                View d = new View(c);
                d.setBackgroundColor(Ui.line(c));
                LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(-1, Math.max(1, Ui.dp(c, 0.5f)));
                dlp.leftMargin = Ui.dp(c, 16);
                dlp.rightMargin = Ui.dp(c, 16);
                d.setLayoutParams(dlp);
                list.addView(d);
            }
        }
        body.addView(list);
        setState(rows.size() + " 只 · " + (mkt == null ? "" : mkt.optString("server_time", "")));
    }

    private TextView pill(String label, String key) {
        TextView t = Ui.tv(c, label, Tokens.FS_SUB, bucket.equals(key) ? Color.BLACK : Ui.text(c), bucket.equals(key));
        t.setGravity(Gravity.CENTER);
        t.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 16), 0);
        t.setMinHeight(Ui.dp(c, 34));
        t.setBackground(bucket.equals(key) ? Ui.round(c, 0xFFF5F5F7, 999)
                : Ui.roundStroke(c, 0, 999, Ui.line(c), 0.5f));
        LinearLayout.LayoutParams lp = Ui.lp(-2, Ui.dp(c, 34));
        lp.rightMargin = Ui.dp(c, 8);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> { bucket = key; render(); });
        return t;
    }

    private View kv(String k, String v, int color) {
        LinearLayout col = Ui.column(c);
        col.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
        col.addView(Ui.mini(c, k));
        TextView val = Ui.num(c, v, Tokens.FS_HEAD, color, true);
        LinearLayout.LayoutParams vlp = Ui.lp(-2, -2);
        vlp.topMargin = Ui.dp(c, 4);
        val.setLayoutParams(vlp);
        col.addView(val);
        return col;
    }

    private int pair(double v) { return v > 0 ? Tokens.UP : v < 0 ? Tokens.DOWN : Ui.muted(c); }

    private View row(final JSONObject s) {
        LinearLayout r = Ui.row(c);
        int p = Ui.dp(c, 14);
        r.setPadding(p, Ui.dp(c, 11), p, Ui.dp(c, 11));
        r.setBackgroundColor(0x00000000);

        LinearLayout left = Ui.column(c);
        LinearLayout top = Ui.row(c);
        TextView nm = Ui.tv(c, s.optString("name"), Tokens.FS_BODY, Ui.text(c), true);
        top.addView(nm);
        TextView code = Ui.tv(c, " " + s.optString("code"), Tokens.FS_MINI, Ui.muted(c), false);
        code.setPadding(Ui.dp(c, 4), 0, 0, 0);
        top.addView(code);
        left.addView(top);

        String note = s.optString("note", "");
        JSONArray tags = s.optJSONArray("custom_tags");
        StringBuilder tagSb = new StringBuilder();
        if (tags != null) for (int i = 0; i < Math.min(3, tags.length()); i++) tagSb.append(i == 0 ? "" : " · ").append(tags.optString(i));
        String sub = !note.isEmpty() ? note : tagSb.toString();
        if (!sub.isEmpty()) {
            TextView nt = Ui.tv(c, sub, Tokens.FS_MINI, Ui.muted(c), false);
            nt.setMaxLines(1);
            nt.setEllipsize(android.text.TextUtils.TruncateAt.END);
            LinearLayout.LayoutParams nlp = Ui.lp(-1, -2);
            nlp.topMargin = Ui.dp(c, 4);
            nt.setLayoutParams(nlp);
            left.addView(nt);
        }
        r.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));

        LinearLayout right = Ui.column(c);
        right.setGravity(Gravity.END);
        double price = s.optDouble("price", 0), pct = s.optDouble("pct", 0);
        TextView pv = Ui.num(c, Fmt.price(price), 17, pair(pct), true);
        pv.setGravity(Gravity.END);
        right.addView(pv);
        TextView chip = Ui.pctChip(c, pct);
        chip.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams clp = Ui.lp(-2, -2);
        clp.topMargin = Ui.dp(c, 5);
        chip.setLayoutParams(clp);
        right.addView(chip);
        r.addView(right);

        r.setOnClickListener(v -> {
            Intent it = new Intent(c, DetailActivity.class);
            it.putExtra("code", s.optString("code"));
            it.putExtra("name", s.optString("name"));
            c.startActivity(it);
        });
        return r;
    }

    void load() {
        if (loading) return;
        loading = true;
        loadErr = null;
        render();
        Net.get(c, "/api/v1/board", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                loading = false;
                board = o;
                Store.setSnap(c, "board", o.toString());
                render();
            }
            @Override public void fail(String m) {
                loading = false;
                String snap = Store.snap(c, "board");
                if (!snap.isEmpty()) {
                    try { board = new JSONObject(snap); render(); setState("离线快照 · " + m); return; } catch (Exception ignored) { }
                }
                loadErr = m;
                render();
            }
        });
    }
}
