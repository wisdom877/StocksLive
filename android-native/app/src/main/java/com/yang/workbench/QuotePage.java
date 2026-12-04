package com.yang.workbench;

import android.content.Intent;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 行情（对应 web 端首屏）：自选 / 持仓 / 全部 + 组合汇总 + 搜索 + 排序 + 分组。
 * 数据 /api/v1/board，搜索 /api/v1/search。
 */
public class QuotePage extends Page {

    private JSONObject board;
    private String bucket = "watch";
    private String loadErr;
    private boolean loading;

    private EditText search;
    private LinearLayout hitsHolder;
    private String query = "";
    private JSONArray hits;
    private boolean searching;
    private int sortMode = 0;   // 0 默认 1 涨幅 2 市值 3 名称
    private final Handler debounce = new Handler(Looper.getMainLooper());

    QuotePage(android.app.Activity a) { super(a); }

    @Override String title() { return "行情"; }

    @Override
    View headerAction() {
        return actionBtn("刷新", v -> { board = null; load(); });
    }

    @Override
    void render() {
        clearBody();
        if (board == null) {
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

        body.addView(searchCard());

        LinearLayout seg = Ui.row(c);
        seg.setPadding(0, 0, 0, Ui.dp(c, 8));
        seg.addView(pill("自选", "watch"));
        seg.addView(pill("持仓", "hold"));
        seg.addView(pill("全部", "all"));
        body.addView(seg);

        body.addView(summaryCard());
        body.addView(listCard());
    }

    // ---------------- 搜索 ----------------

    private View searchCard() {
        LinearLayout wrap = Ui.column(c);
        LinearLayout card = Ui.cardView(c);
        card.setPadding(Ui.dp(c, 12), Ui.dp(c, 8), Ui.dp(c, 12), Ui.dp(c, 8));
        LinearLayout row = Ui.row(c);
        row.addView(Ui.tv(c, "⌕", 16, Ui.muted(c), false));
        search = new EditText(c);
        search.setHint("搜索代码 / 名称 / 拼音");
        search.setHintTextColor(Ui.muted(c));
        search.setTextColor(Ui.text(c));
        search.setTextSize(Tokens.FS_BODY);
        search.setSingleLine(true);
        search.setInputType(InputType.TYPE_CLASS_TEXT);
        search.setBackground(null);
        search.setPadding(Ui.dp(c, 8), Ui.dp(c, 6), 0, Ui.dp(c, 6));
        search.setText(query);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(0, -2, 1f);
        search.setLayoutParams(slp);
        search.setOnEditorActionListener((v, a, e) -> { doSearch(query); return true; });
        Sheet.watch(search, text -> {
            query = text;
            debounce.removeCallbacksAndMessages(null);
            if (text.isEmpty()) { hits = null; searching = false; fillHits(); return; }
            debounce.postDelayed(() -> doSearch(text), 320);
        });
        row.addView(search);
        TextView clr = Ui.tv(c, "清", Tokens.FS_SUB, Ui.muted(c), false);
        clr.setPadding(Ui.dp(c, 8), Ui.dp(c, 6), 0, Ui.dp(c, 6));
        clr.setOnClickListener(v -> { query = ""; search.setText(""); hits = null; searching = false; fillHits(); });
        row.addView(clr);
        card.addView(row);
        wrap.addView(card);
        hitsHolder = Ui.column(c);
        wrap.addView(hitsHolder);
        fillHits();
        return wrap;
    }

    /** 只重绘结果区，不动输入框（否则每敲一个字就丢焦点）。 */
    private void fillHits() {
        if (hitsHolder == null) return;
        hitsHolder.removeAllViews();
        if (query.isEmpty() || hits == null) return;
        hitsHolder.addView(hitCard());
    }

    private void doSearch(String q) {
        if (q == null || q.isEmpty()) return;
        searching = true;
        fillHits();
        Net.get(c, "/api/v1/search?q=" + URLEncoder.encode(q), new Net.Cb() {
            @Override public void ok(JSONObject o) {
                searching = false;
                hits = o.optJSONArray("items");
                fillHits();
            }
            @Override public void fail(String m) {
                searching = false;
                hits = new JSONArray();
                fillHits();
            }
        });
    }

    private View hitCard() {
        LinearLayout card = Ui.cardView(c);
        if (searching) { card.addView(Ui.sub(c, "搜索中…")); return card; }
        if (hits == null || hits.length() == 0) {
            card.addView(Ui.sub(c, "没有匹配「" + query + "」的标的"));
            return card;
        }
        card.addView(Ui.mini(c, "命中 " + hits.length() + " 条"));
        for (int i = 0; i < hits.length(); i++) {
            final JSONObject s = hits.optJSONObject(i);
            if (s == null) continue;
            if (i > 0) card.addView(Ui.hDivider(c));
            LinearLayout r = Ui.row(c);
            r.setPadding(0, Ui.dp(c, 10), 0, Ui.dp(c, 10));
            LinearLayout left = Ui.column(c);
            left.addView(Ui.tv(c, s.optString("name"), Tokens.FS_BODY, Ui.text(c), true));
            left.addView(Ui.mini(c, s.optString("code") + " · " + s.optString("market", "").toUpperCase()));
            r.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
            double pct = s.optDouble("pct", 0);
            r.addView(Ui.pctChip(c, pct));
            r.setOnClickListener(v -> open(s));
            card.addView(r);
        }
        return card;
    }

    // ---------------- 汇总与列表 ----------------

    private View summaryCard() {
        LinearLayout card = Ui.cardView(c);
        JSONObject sum = board.optJSONObject("sum");
        JSONObject mkt = board.optJSONObject("market");
        LinearLayout top = Ui.row(c);
        top.addView(Ui.tv(c, "组合", Tokens.FS_SUB, Ui.muted(c), false), new LinearLayout.LayoutParams(0, -2, 1f));
        String st = mkt == null ? "" : mkt.optString("text", "");
        TextView chip = Ui.mini(c, st);
        chip.setBackground(Ui.round(c, Ui.dark(c) ? 0x1AFFFFFF : 0x0F000000, 8));
        chip.setPadding(Ui.dp(c, 8), Ui.dp(c, 3), Ui.dp(c, 8), Ui.dp(c, 3));
        top.addView(chip);
        card.addView(top);

        if (sum != null) {
            LinearLayout mv = Ui.row(c);
            LinearLayout.LayoutParams mvlp = Ui.lp(-1, -2);
            mvlp.topMargin = Ui.dp(c, 12);
            mv.setLayoutParams(mvlp);
            mv.addView(kv("总市值", Fmt.money(sum.optDouble("mv", 0)), Ui.text(c)));
            mv.addView(kv("今日", Fmt.signed(sum.optDouble("today", 0)), pair(sum.optDouble("today", 0))));
            mv.addView(kv("盈亏", Fmt.signed(sum.optDouble("pnl", 0)) + " / " + Fmt.signed(sum.optDouble("pct", 0)) + "%",
                    pair(sum.optDouble("pnl", 0))));
            card.addView(mv);
        }
        return card;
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

    private View listCard() {
        LinearLayout wrap = Ui.column(c);
        LinearLayout sortRow = Ui.row(c);
        sortRow.setPadding(0, 0, 0, Ui.dp(c, 8));
        String[] names = {"默认", "涨幅", "市值", "名称"};
        for (int i = 0; i < names.length; i++) {
            final int mode = i;
            TextView t = Ui.pill(c, names[i], sortMode == mode);
            t.setMinHeight(Ui.dp(c, 28));
            t.setTextSize(Tokens.FS_MINI);
            t.setOnClickListener(v -> { sortMode = mode; render(); });
            sortRow.addView(t);
        }
        wrap.addView(sortRow);

        JSONArray arr = board.optJSONArray("stocks");
        List<JSONObject> rows = new ArrayList<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject s = arr.optJSONObject(i);
                if (s == null) continue;
                String bk = s.optString("bucket", "");
                if (bucket.equals("all") || bk.equals(bucket)) rows.add(s);
            }
        }
        sort(rows);
        if (rows.isEmpty()) {
            LinearLayout card = Ui.cardView(c);
            card.addView(Ui.sub(c, bucket.equals("hold") ? "还没有持仓" : "还没有自选"));
            wrap.addView(card);
            return wrap;
        }

        if (bucket.equals("all")) {
            String lastBucket = "";
            LinearLayout card = null;
            for (int i = 0; i < rows.size(); i++) {
                JSONObject s = rows.get(i);
                String bk = s.optString("bucket", "");
                if (!bk.equals(lastBucket)) {
                    if (card != null) wrap.addView(card);
                    TextView h = Ui.mini(c, bk.equals("hold") ? "持仓" : "自选");
                    h.setPadding(0, Ui.dp(c, 4), 0, Ui.dp(c, 6));
                    wrap.addView(h);
                    card = Ui.cardView(c);
                    card.setPadding(0, Ui.dp(c, 2), 0, Ui.dp(c, 2));
                    lastBucket = bk;
                }
                card.addView(row(s));
                if (i < rows.size() - 1) {
                    JSONObject nx = rows.get(i + 1);
                    if (nx.optString("bucket", "").equals(bk)) card.addView(divider());
                }
            }
            if (card != null) wrap.addView(card);
        } else {
            LinearLayout card = Ui.cardView(c);
            card.setPadding(0, Ui.dp(c, 2), 0, Ui.dp(c, 2));
            for (int i = 0; i < rows.size(); i++) {
                card.addView(row(rows.get(i)));
                if (i < rows.size() - 1) card.addView(divider());
            }
            wrap.addView(card);
        }
        setState(rows.size() + " 只");
        return wrap;
    }

    private void sort(List<JSONObject> rows) {
        if (sortMode == 1) {
            Collections.sort(rows, (a, b) -> Double.compare(b.optDouble("pct", 0), a.optDouble("pct", 0)));
        } else if (sortMode == 2) {
            Collections.sort(rows, (a, b) -> Double.compare(b.optDouble("total_cap", 0), a.optDouble("total_cap", 0)));
        } else if (sortMode == 3) {
            Collections.sort(rows, (a, b) -> a.optString("name").compareTo(b.optString("name")));
        }
    }

    private View divider() {
        View d = new View(c);
        d.setBackgroundColor(Ui.line(c));
        LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(-1, Math.max(1, Ui.dp(c, 0.5f)));
        dlp.leftMargin = Ui.dp(c, 16);
        dlp.rightMargin = Ui.dp(c, 16);
        d.setLayoutParams(dlp);
        return d;
    }

    private TextView pill(String label, String key) {
        boolean on = bucket.equals(key);
        TextView t = Ui.tv(c, label, Tokens.FS_SUB, on ? (Ui.dark(c) ? Color.BLACK : Color.WHITE) : Ui.text(c), on);
        t.setGravity(Gravity.CENTER);
        t.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 16), 0);
        t.setMinHeight(Ui.dp(c, 34));
        t.setBackground(on ? Ui.round(c, Ui.dark(c) ? 0xFFF5F5F7 : 0xFF1D1D1F, 999)
                : Ui.roundStroke(c, 0, 999, Ui.line(c), 0.5f));
        LinearLayout.LayoutParams lp = Ui.lp(-2, Ui.dp(c, 34));
        lp.rightMargin = Ui.dp(c, 8);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> { bucket = key; render(); });
        return t;
    }

    private int pair(double v) { return v > 0 ? Tokens.UP : v < 0 ? Tokens.DOWN : Ui.muted(c); }

    private View row(final JSONObject s) {
        LinearLayout r = Ui.row(c);
        int p = Ui.dp(c, 14);
        r.setPadding(p, Ui.dp(c, 11), p, Ui.dp(c, 11));

        LinearLayout left = Ui.column(c);
        LinearLayout top = Ui.row(c);
        top.addView(Ui.tv(c, s.optString("name"), Tokens.FS_BODY, Ui.text(c), true));
        TextView code = Ui.tv(c, " " + s.optString("code"), Tokens.FS_MINI, Ui.muted(c), false);
        code.setPadding(Ui.dp(c, 4), 0, 0, 0);
        top.addView(code);
        left.addView(top);

        String note = s.optString("note", "");
        JSONArray tags = s.optJSONArray("custom_tags");
        StringBuilder tagSb = new StringBuilder();
        if (tags != null) for (int i = 0; i < Math.min(3, tags.length()); i++) tagSb.append(i == 0 ? "" : " · ").append(tags.optString(i));
        String sub = !note.isEmpty() ? note : tagSb.toString();
        if (!TextUtils.isEmpty(sub)) {
            TextView nt = Ui.tv(c, sub, Tokens.FS_MINI, Ui.muted(c), false);
            nt.setMaxLines(1);
            nt.setEllipsize(TextUtils.TruncateAt.END);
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

        r.setOnClickListener(v -> open(s));
        return r;
    }

    private void open(JSONObject s) {
        Intent it = new Intent(c, DetailActivity.class);
        it.putExtra("code", s.optString("code"));
        it.putExtra("name", s.optString("name"));
        c.startActivity(it);
    }

    @Override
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
