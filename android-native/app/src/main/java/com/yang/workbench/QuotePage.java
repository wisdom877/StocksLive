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
 * 行情（对应 iOS / 网页第一页）：
 *   一级：我的持仓 / 自选 / 市场
 *   市场：行情（指数 + 跨市场 + 排行） / 板块（今/昨热门） / 分析
 * 数据：/board、/dashboard、/rank、/heat、/global-markets、/search、/groups、/stocks
 */
public class QuotePage extends Page {

    private JSONObject board;
    private String bucket = "mine";        // mine | watch | market
    private String marketTab = "quote";    // quote | hot
    private String xmkt = "a";             // a | hk | us | global
    private int rankBy = 0;                // 0 涨幅 1 成交额 2 换手
    private String loadErr;
    private boolean loading;

    private JSONObject dash, rank, heat, global, mkt;
    private boolean marketLoading;
    private final java.util.Set<String> rankFilters = new java.util.HashSet<>();  // pct3 / amt1 / pe20
    private String watchTab = "watch";     // watch 关注 | trend 趋势选ETF
    private JSONObject trend;
    private boolean trendLoading;
    private String marketErr;

    private EditText search;
    private LinearLayout hitsHolder;
    private View searchWrap;   // 只建一次：反复重建会让输入失焦
    private String query = "";
    private JSONArray hits;
    private boolean searching;
    private int sortMode = 0;              // 0 默认 1 涨幅 2 市值 3 名称
    private JSONArray groups;
    private final Handler debounce = new Handler(Looper.getMainLooper());

    QuotePage(android.app.Activity a) { super(a); }

    @Override String title() { return "行情"; }

    @Override
    View headerAction() {
        return actionBtn("刷新", v -> { board = null; dash = rank = heat = global = null; load(); });
    }

    @Override
    void render() {
        clearBody();
        if (searchWrap == null) searchWrap = searchCard();
        body.addView(searchWrap);
        body.addView(segRow());

        if (bucket.equals("market")) {
            renderMarket();
            return;
        }
        if (board == null) {
            if (loadErr != null) {
                LinearLayout card = Ui.cardView(c);
                card.addView(Ui.sub(c, "读取失败：" + loadErr));
                TextView retry = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
                retry.setPadding(0, Ui.dp(c, 10), 0, 0);
                retry.setOnClickListener(v -> { loadErr = null; load(); });
                card.addView(retry);
                body.addView(card);
            } else {
                addEmpty("加载中…");
                load();
            }
            return;
        }
        if (bucket.equals("mine")) body.addView(summaryCard());
        if (bucket.equals("watch")) {
            body.addView(watchSegRow());
            if (watchTab.equals("trend")) { renderTrend(); return; }
            body.addView(watchBar());
        }
        body.addView(listCard());
    }

    private LinearLayout segRow() {
        LinearLayout seg = Ui.row(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.bottomMargin = Ui.dp(c, 10);
        seg.setLayoutParams(lp);
        seg.addView(pill("我的持仓", "mine", bucket.equals("mine")));
        seg.addView(pill("自选", "watch", bucket.equals("watch")));
        seg.addView(pill("市场", "market", bucket.equals("market")));
        return seg;
    }

    // ---------------- 搜索 ----------------

    private View searchCard() {
        LinearLayout wrap = Ui.column(c);
        LinearLayout card = Ui.cardView(c);
        card.setPadding(Ui.dp(c, 12), Ui.dp(c, 4), Ui.dp(c, 12), Ui.dp(c, 4));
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
        search.setPadding(Ui.dp(c, 8), Ui.dp(c, 8), 0, Ui.dp(c, 8));
        search.setText(query);
        search.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
        search.setOnEditorActionListener((v, a, e) -> { doSearch(query); return true; });
        Sheet.watch(search, text -> {
            query = text;
            debounce.removeCallbacksAndMessages(null);
            if (text.isEmpty()) { hits = null; searching = false; fillHits(); return; }
            debounce.postDelayed(() -> doSearch(text), 320);
        });
        row.addView(search);
        TextView clr = Ui.tv(c, "清", Tokens.FS_SUB, Ui.muted(c), false);
        clr.setPadding(Ui.dp(c, 8), Ui.dp(c, 8), 0, Ui.dp(c, 8));
        clr.setOnClickListener(v -> { query = ""; search.setText(""); hits = null; searching = false; fillHits(); });
        row.addView(clr);
        card.addView(row);
        wrap.addView(card);
        hitsHolder = Ui.column(c);
        wrap.addView(hitsHolder);
        fillHits();
        return wrap;
    }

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
            @Override public void ok(JSONObject o) { searching = false; hits = o.optJSONArray("items"); fillHits(); }
            @Override public void fail(String m) { searching = false; hits = new JSONArray(); fillHits(); }
        });
    }

    private View hitCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 8);
        card.setLayoutParams(lp);
        if (searching) { card.addView(Ui.sub(c, "搜索中…")); return card; }
        if (hits == null || hits.length() == 0) {
            card.addView(Ui.sub(c, "没有匹配「" + query + "」的标的"));
            return card;
        }
        for (int i = 0; i < hits.length(); i++) {
            final JSONObject s = hits.optJSONObject(i);
            if (s == null) continue;
            if (i > 0) card.addView(Ui.hDivider(c));
            LinearLayout r = Ui.row(c);
            r.setPadding(0, Ui.dp(c, 10), 0, Ui.dp(c, 10));
            LinearLayout left = Ui.column(c);
            left.addView(Ui.tv(c, s.optString("name"), Tokens.FS_BODY, Ui.text(c), true));
            left.addView(Ui.mini(c, s.optString("code")));
            r.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
            r.addView(Ui.pctChip(c, s.optDouble("pct", 0)));
            r.setOnClickListener(v -> open(s));
            card.addView(r);
        }
        return card;
    }

    // ---------------- 汇总 / 列表 ----------------

    private View summaryCard() {
        LinearLayout card = Ui.cardView(c);
        JSONObject sum = board.optJSONObject("sum");
        JSONObject mkt = board.optJSONObject("market");
        LinearLayout top = Ui.row(c);
        String st = mkt == null ? "" : mkt.optString("text", "");
        if (!st.isEmpty()) {
            TextView chip = Ui.mini(c, st);
            chip.setBackground(Ui.round(c, Ui.dark(c) ? 0x1AFFFFFF : 0x0F000000, 8));
            chip.setPadding(Ui.dp(c, 8), Ui.dp(c, 3), Ui.dp(c, 8), Ui.dp(c, 3));
            top.addView(chip);
        }
        card.addView(top);
        if (sum != null) {
            LinearLayout mv = Ui.row(c);
            LinearLayout.LayoutParams mvlp = Ui.lp(-1, -2);
            mvlp.topMargin = st.isEmpty() ? 0 : Ui.dp(c, 12);
            mv.setLayoutParams(mvlp);
            mv.addView(kv("总市值", Fmt.money(sum.optDouble("mv", 0)), Ui.text(c)));
            mv.addView(kv("今日", Fmt.signed(sum.optDouble("today", 0)), pair(sum.optDouble("today", 0))));
            mv.addView(kv("盈亏", Fmt.signed(sum.optDouble("pnl", 0)), pair(sum.optDouble("pnl", 0))));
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

    /** 自选顶部：分组 + 排序。 */
    private View watchBar() {
        LinearLayout bar = Ui.row(c);
        LinearLayout.LayoutParams blp = Ui.lp(-1, -2);
        blp.bottomMargin = Ui.dp(c, 8);
        bar.setLayoutParams(blp);
        TextView grp = Ui.tv(c, groupsLabel(), Tokens.FS_SUB, Ui.muted(c), false);
        grp.setBackground(Ui.roundStroke(c, 0, 999, Ui.line(c), 0.5f));
        grp.setPadding(Ui.dp(c, 12), Ui.dp(c, 6), Ui.dp(c, 12), Ui.dp(c, 6));
        grp.setOnClickListener(v -> openGroups());
        bar.addView(grp);
        bar.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        String[] names = {"默认", "涨幅", "市值", "名称"};
        for (int i = 0; i < names.length; i++) {
            final int mode = i;
            TextView t = Ui.tv(c, names[i], Tokens.FS_MINI, sortMode == mode ? Ui.text(c) : Ui.muted(c), sortMode == mode);
            t.setPadding(Ui.dp(c, 8), Ui.dp(c, 6), Ui.dp(c, 8), Ui.dp(c, 6));
            t.setOnClickListener(v -> { sortMode = mode; renderSafe(); });
            bar.addView(t);
        }
        return bar;
    }

    private String groupsLabel() {
        JSONObject mine = board == null ? null : board.optJSONObject("filters");
        String g = mine == null ? "" : mine.optString("group_name", "");
        return g.isEmpty() ? "分组" : g;
    }

    private View listCard() {
        LinearLayout wrap = Ui.column(c);
        JSONArray arr = board.optJSONArray("stocks");
        List<JSONObject> rows = new ArrayList<>();
        String want = bucket.equals("mine") ? "hold" : "watch";
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject s = arr.optJSONObject(i);
                if (s == null) continue;
                if (want.equals(s.optString("bucket", ""))) rows.add(s);
            }
        }
        sort(rows);
        if (rows.isEmpty()) {
            LinearLayout card = Ui.cardView(c);
            card.addView(Ui.sub(c, bucket.equals("mine") ? "还没有持仓，长按自选可改为持仓" : "自选还是空的，用上面的搜索添加"));
            wrap.addView(card);
            return wrap;
        }
        LinearLayout card = Ui.cardView(c);
        card.setPadding(0, Ui.dp(c, 2), 0, Ui.dp(c, 2));
        String lastGroup = null;
        for (int i = 0; i < rows.size(); i++) {
            JSONObject s = rows.get(i);
            String g = s.optString("group_name", "");
            if (!g.equals(lastGroup == null ? "" : lastGroup)) {
                TextView h = Ui.mini(c, g.isEmpty() ? "未分组" : g);
                h.setPadding(Ui.dp(c, 14), Ui.dp(c, 10), Ui.dp(c, 14), Ui.dp(c, 2));
                card.addView(h);
                lastGroup = g;
            }
            card.addView(row(s));
            if (i < rows.size() - 1) card.addView(divider());
        }
        wrap.addView(card);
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

    private TextView pill(String label, String key, boolean on) {
        TextView t = Ui.tv(c, label, Tokens.FS_SUB, on ? (Ui.dark(c) ? Color.BLACK : Color.WHITE) : Ui.text(c), on);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, 0, 0, 0);
        t.setMinHeight(Ui.dp(c, 34));
        t.setBackground(on ? Ui.round(c, Ui.dark(c) ? 0xFFF5F5F7 : 0xFF1D1D1F, 999)
                : Ui.roundStroke(c, 0, 999, Ui.line(c), 0.5f));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, Ui.dp(c, 34), 1f);
        lp.rightMargin = Ui.dp(c, 6);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> { bucket = key; if (key.equals("market") && dash == null) loadMarket(); renderSafe(); });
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
        r.setOnLongClickListener(v -> { openStockEditor(s); return true; });
        return r;
    }

    private void open(JSONObject s) {
        Intent it = new Intent(c, DetailActivity.class);
        it.putExtra("code", s.optString("code"));
        it.putExtra("name", s.optString("name"));
        c.startActivity(it);
    }

    // ---------------- 市场 ----------------

    private void renderMarket() {
        LinearLayout seg = Ui.row(c);
        LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
        slp.bottomMargin = Ui.dp(c, 10);
        seg.setLayoutParams(slp);
        seg.addView(subChip("行情", marketTab.equals("quote"), () -> { marketTab = "quote"; renderSafe(); }));
        seg.addView(subChip("板块", marketTab.equals("hot"), () -> { marketTab = "hot"; renderSafe(); }));
        seg.addView(subChip("分析", marketTab.equals("analysis"), () -> { marketTab = "analysis"; renderSafe(); }));
        body.addView(seg);

        if (marketErr != null && dash == null) {
            LinearLayout card = Ui.cardView(c);
            card.addView(Ui.sub(c, "读取失败：" + marketErr));
            TextView retry = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
            retry.setPadding(0, Ui.dp(c, 10), 0, 0);
            retry.setOnClickListener(v -> { marketErr = null; loadMarket(); renderSafe(); });
            card.addView(retry);
            body.addView(card);
            return;
        }
        if (dash == null) { addEmpty("加载中…"); loadMarket(); return; }

        if (marketTab.equals("hot")) { renderHeat(); return; }
        if (marketTab.equals("analysis")) { renderAnalysis(); return; }
        renderQuoteMarket();
    }

    private TextView subChip(String label, boolean on, Runnable r) {
        TextView t = Ui.tv(c, label, Tokens.FS_MINI, on ? Ui.text(c) : Ui.muted(c), on);
        t.setGravity(Gravity.CENTER);
        t.setPadding(Ui.dp(c, 14), Ui.dp(c, 7), Ui.dp(c, 14), Ui.dp(c, 7));
        t.setBackground(on ? Ui.round(c, Ui.dark(c) ? 0x1FFFFFFF : 0x14000000, 999)
                : Ui.round(c, 0x00000000, 999));
        LinearLayout.LayoutParams lp = Ui.lp(-2, -2);
        lp.rightMargin = Ui.dp(c, 8);
        t.setLayoutParams(lp);
        t.setOnClickListener(v -> r.run());
        return t;
    }

    private void renderQuoteMarket() {
        JSONArray idx = dash.optJSONArray("idx");
        if (idx != null) {
            LinearLayout card = Ui.cardView(c);
            LinearLayout grid = Ui.row(c);
            for (int i = 0; i < idx.length(); i++) {
                JSONObject o = idx.optJSONObject(i);
                if (o == null) continue;
                LinearLayout cell = Ui.column(c);
                cell.addView(Ui.mini(c, o.optString("n")));
                cell.addView(Ui.num(c, Fmt.price(o.optDouble("v")), 16, Ui.text(c), true));
                cell.addView(Ui.num(c, Fmt.pct(o.optDouble("p")), Tokens.FS_MINI,
                        o.optDouble("p") >= 0 ? Tokens.UP : Tokens.DOWN, false));
                grid.addView(cell, new LinearLayout.LayoutParams(0, -2, 1f));
            }
            card.addView(grid);
            body.addView(card);
        }

        body.addView(turnoverBar());

        // 跨市场
        body.addView(sectionRow("跨市场", null));
        LinearLayout xrow = Ui.row(c);
        String[][] xm = {{"a", "A股"}, {"hk", "港股"}, {"us", "美股"}, {"global", "全球"}};
        for (String[] x : xm) {
            final String key = x[0];
            xrow.addView(subChip(x[1], xmkt.equals(key), () -> {
                xmkt = key;
                rank = null;
                if (xmkt.equals("global")) rankFilters.clear();
                renderSafe();
                loadRank();
            }));
        }
        body.addView(xrow);
        body.addView(globalCard());

        // 排行
        body.addView(sectionRow("排行", rank == null ? null : rank.optString("date", "")));
        LinearLayout rrow = Ui.row(c);
        String[] by = {"涨幅", "成交额", "换手"};
        for (int i = 0; i < by.length; i++) {
            final int k = i;
            rrow.addView(subChip(by[i], rankBy == k, () -> {
                rankBy = k; rank = null; renderSafe(); loadRank();
            }));
        }
        body.addView(rrow);
        if (xmkt.equals("global")) {
            LinearLayout card = Ui.cardView(c);
            card.addView(Ui.sub(c, "全球只有指数快照，没有个股榜单"));
            body.addView(card);
        } else {
            body.addView(filterRow());
            body.addView(rankCard());
        }
        body.addView(commodityCard());
    }

    /** 成交额 + 涨跌家数一行（web 的 turnover 概览）。 */
    private View turnoverBar() {
        JSONObject t = mkt == null ? null : mkt.optJSONObject("turnover");
        JSONObject b = mkt == null ? null : mkt.optJSONObject("breadth");
        if (t == null && b == null) return new View(c);
        StringBuilder sb = new StringBuilder();
        if (t != null) {
            sb.append("两市成交 ").append(t.optString("text", "—"));
            String dt = t.optString("diff_text", "");
            if (!dt.isEmpty()) sb.append("（").append(dt).append("）");
            String tag = t.optString("tag", "");
            if (!tag.isEmpty()) sb.append(" · ").append(tag);
        }
        if (b != null) {
            if (sb.length() > 0) sb.append("　｜　");
            sb.append("涨 ").append(b.optInt("up")).append(" / 跌 ").append(b.optInt("down"));
        }
        TextView tv = Ui.mini(c, sb.toString());
        tv.setPadding(0, Ui.dp(c, 2), 0, Ui.dp(c, 2));
        return tv;
    }

    /** 排行过滤：涨幅≥3% / 成交额≥1亿 / PE≤20，参数交后端过滤，口径与 web 一致。 */
    private View filterRow() {
        LinearLayout row = Ui.row(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 6);
        lp.bottomMargin = Ui.dp(c, 2);
        row.setLayoutParams(lp);
        String[][] fs = {{"pct3", "涨幅≥3%"}, {"amt1", "成交额≥1亿"}, {"pe20", "PE≤20"}};
        for (String[] f : fs) {
            final String key = f[0];
            boolean on = rankFilters.contains(key);
            TextView t = Ui.tv(c, f[1], Tokens.FS_MINI, on ? Ui.text(c) : Ui.muted(c), on);
            t.setPadding(Ui.dp(c, 10), Ui.dp(c, 5), Ui.dp(c, 10), Ui.dp(c, 5));
            t.setBackground(on ? Ui.round(c, Ui.dark(c) ? 0x1FFFFFFF : 0x14000000, 999)
                    : Ui.roundStroke(c, 0, 999, Ui.line(c), 0.5f));
            LinearLayout.LayoutParams tlp = Ui.lp(-2, -2);
            tlp.rightMargin = Ui.dp(c, 8);
            t.setLayoutParams(tlp);
            t.setOnClickListener(v -> {
                if (rankFilters.contains(key)) rankFilters.remove(key); else rankFilters.add(key);
                rank = null;
                renderSafe();
                loadRank();
            });
            row.addView(t);
        }
        return row;
    }

    /** 期货商品：按 /market 的 commodity_groups 分组，两列网格。 */
    private View commodityCard() {
        JSONArray gs = mkt == null ? null : mkt.optJSONArray("commodity_groups");
        if (gs == null || gs.length() == 0) return new View(c);
        LinearLayout wrap = Ui.column(c);
        wrap.addView(sectionRow("期货商品", mkt.optString("commodity_at", "")));
        for (int g = 0; g < gs.length(); g++) {
            JSONObject grp = gs.optJSONObject(g);
            if (grp == null) continue;
            JSONArray items = grp.optJSONArray("items");
            if (items == null || items.length() == 0) continue;
            LinearLayout card = Ui.cardView(c);
            card.addView(Ui.mini(c, grp.optString("name")));
            LinearLayout row = null;
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.optJSONObject(i);
                if (o == null) continue;
                if (i % 2 == 0) { row = Ui.row(c); card.addView(row); }
                LinearLayout cell = Ui.column(c);
                cell.addView(Ui.mini(c, o.optString("name")));
                double pct = o.optDouble("pct", 0);
                LinearLayout line = Ui.row(c);
                line.addView(Ui.num(c, Fmt.price(o.optDouble("price")), Tokens.FS_SUB, Ui.text(c), false));
                TextView pc = Ui.num(c, " " + Fmt.pct(pct), Tokens.FS_MINI,
                        pct >= 0 ? Tokens.UP : Tokens.DOWN, false);
                pc.setPadding(Ui.dp(c, 6), 0, 0, 0);
                line.addView(pc);
                cell.addView(line);
                LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0, -2, 1f);
                if (i % 2 == 0) clp.rightMargin = Ui.dp(c, 8);
                cell.setLayoutParams(clp);
                row.addView(cell);
            }
            wrap.addView(card);
        }
        return wrap;
    }

    /** 自选里的二级：关注 / 趋势选ETF（对应 web 的 watch-seg）。 */
    private View watchSegRow() {
        LinearLayout row = Ui.row(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.bottomMargin = Ui.dp(c, 8);
        row.setLayoutParams(lp);
        row.addView(subChip("关注", watchTab.equals("watch"), () -> { watchTab = "watch"; renderSafe(); }));
        row.addView(subChip("趋势选ETF", watchTab.equals("trend"), () -> {
            watchTab = "trend"; renderSafe();
            if (trend == null) loadTrend();
        }));
        return row;
    }

    private void loadTrend() {
        if (trendLoading) return;
        trendLoading = true;
        Net.get(c, "/api/v1/trend", new Net.Cb() {
            @Override public void ok(JSONObject b) { trendLoading = false; trend = b; renderSafe(); }
            @Override public void fail(String m) {
                trendLoading = false;
                trend = new JSONObject();
                setState("趋势选 ETF 读取失败：" + m);
                renderSafe();
            }
        });
    }

    private void renderTrend() {
        if (trend == null) { addEmpty("正在选 ETF…"); loadTrend(); return; }
        JSONArray items = trend.optJSONArray("items");
        if (items == null || items.length() == 0) {
            LinearLayout card = Ui.cardView(c);
            card.addView(Ui.sub(c, trend.optBoolean("available", false)
                    ? "今天没有同时满足「连涨≥2 · 站上 MA20 · 多头排列」的 ETF"
                    : "趋势数据还没生成（等收盘后跑当日）"));
            body.addView(card);
            return;
        }
        TextView note = Ui.mini(c, "连涨≥2 · 站上 MA20 · MA20 向上 · 多头排列 · ETF（剔除货币/债券，成交额≥2000万）");
        note.setPadding(0, 0, 0, Ui.dp(c, 6));
        body.addView(note);
        LinearLayout card = Ui.cardView(c);
        for (int i = 0; i < Math.min(items.length(), 40); i++) {
            final JSONObject o = items.optJSONObject(i);
            if (o == null) continue;
            if (i > 0) card.addView(Ui.hDivider(c));
            LinearLayout row = Ui.row(c);
            row.setPadding(0, Ui.dp(c, 10), 0, Ui.dp(c, 10));
            LinearLayout left = Ui.column(c);
            left.addView(Ui.body(c, o.optString("name")));
            left.addView(Ui.mini(c, o.optString("code") + " · 连涨 " + o.optInt("streak") + " 天 · 累计 "
                    + Fmt.pct(o.optDouble("streak_total", 0))));
            row.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
            LinearLayout right = Ui.column(c);
            right.setGravity(Gravity.END);
            double pct = o.optDouble("pct", 0);
            right.addView(Ui.num(c, Fmt.price(o.optDouble("price")), Tokens.FS_SUB, Ui.text(c), true));
            right.addView(Ui.num(c, Fmt.pct(pct), Tokens.FS_MINI, pct >= 0 ? Tokens.UP : Tokens.DOWN, false));
            row.addView(right);
            row.setOnClickListener(v -> open(o));
            card.addView(row);
        }
        body.addView(card);
        setState(items.length() + " 只 · " + trend.optString("date", ""));
    }

    private View sectionRow(String title, String sub) {
        LinearLayout row = Ui.row(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.topMargin = Ui.dp(c, 16);
        lp.bottomMargin = Ui.dp(c, 8);
        row.setLayoutParams(lp);
        row.addView(Ui.tv(c, title, Tokens.FS_SUB, Ui.muted(c), true), new LinearLayout.LayoutParams(0, -2, 1f));
        if (sub != null && !sub.isEmpty()) row.addView(Ui.mini(c, sub));
        return row;
    }

    private View globalCard() {
        LinearLayout card = Ui.cardView(c);
        JSONArray arr = global == null ? null : global.optJSONArray(xmkt);
        if (arr == null || arr.length() == 0) {
            card.addView(Ui.mini(c, "暂无数据"));
            return card;
        }
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) continue;
            LinearLayout row = Ui.row(c);
            row.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
            row.addView(Ui.body(c, o.optString("name")), new LinearLayout.LayoutParams(0, -2, 1f));
            row.addView(Ui.num(c, Fmt.price(o.optDouble("price")), Tokens.FS_BODY, Ui.text(c), true));
            TextView pc = Ui.num(c, " " + Fmt.pct(o.optDouble("pct")), Tokens.FS_MINI,
                    o.optDouble("pct") >= 0 ? Tokens.UP : Tokens.DOWN, false);
            pc.setPadding(Ui.dp(c, 10), 0, 0, 0);
            row.addView(pc);
            card.addView(row);
        }
        return card;
    }

    private View rankCard() {
        LinearLayout card = Ui.cardView(c);
        JSONArray items = rank == null ? null : rank.optJSONArray("items");
        if (items == null || items.length() == 0) {
            card.addView(Ui.mini(c, rankFilters.isEmpty()
                    ? "排行数据还没有生成（非交易日或服务端还没跑）" : "这一组条件下没有标的"));
            return card;
        }
        for (int i = 0; i < Math.min(items.length(), 40); i++) {
            final JSONObject o = items.optJSONObject(i);
            if (o == null) continue;
            LinearLayout row = Ui.row(c);
            row.setPadding(0, Ui.dp(c, 9), 0, Ui.dp(c, 9));
            TextView no = Ui.num(c, String.valueOf(i + 1), Tokens.FS_MINI, Ui.muted(c), false);
            no.setLayoutParams(Ui.lp(Ui.dp(c, 24), -2));
            row.addView(no);
            LinearLayout left = Ui.column(c);
            left.addView(Ui.body(c, o.optString("name")));
            left.addView(Ui.mini(c, o.optString("code")));
            row.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
            double pct = o.optDouble("pct", 0);
            LinearLayout right = Ui.column(c);
            right.setGravity(Gravity.END);
            right.addView(Ui.num(c, Fmt.pct(pct), Tokens.FS_BODY, pct >= 0 ? Tokens.UP : Tokens.DOWN, true));
            String extra = rankBy == 1 ? (o.has("amount") ? Fmt.yi(o.optDouble("amount")) + " 亿" : "")
                    : rankBy == 2 ? (o.has("turnover") ? Fmt.pct(o.optDouble("turnover")) : "")
                    : Fmt.price(o.optDouble("price"));
            if (!extra.isEmpty()) right.addView(Ui.mini(c, extra));
            row.addView(right);
            row.setOnClickListener(v -> open(o));
            card.addView(row);
        }
        return card;
    }

    private void renderHeat() {
        JSONArray items = heat == null ? null : heat.optJSONArray("items");
        if (items == null || items.length() == 0) { addEmpty("板块热度暂无数据"); return; }
        LinearLayout card = Ui.cardView(c);
        for (int i = 0; i < Math.min(items.length(), 40); i++) {
            final JSONObject o = items.optJSONObject(i);
            if (o == null) continue;
            LinearLayout row = Ui.row(c);
            row.setPadding(0, Ui.dp(c, 9), 0, Ui.dp(c, 9));
            TextView no = Ui.num(c, String.valueOf(o.optInt("rank", i + 1)), Tokens.FS_MINI, Ui.muted(c), false);
            no.setLayoutParams(Ui.lp(Ui.dp(c, 24), -2));
            row.addView(no);
            LinearLayout left = Ui.column(c);
            left.addView(Ui.body(c, o.optString("name")));
            String tag = o.optString("tag", "");
            left.addView(Ui.mini(c, o.optString("code") + (tag.isEmpty() ? "" : " · " + (tag.length() > 20 ? tag.substring(0, 20) + "…" : tag))));
            row.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
            double pct = o.optDouble("pct", 0);
            row.addView(Ui.num(c, Fmt.pct(pct), Tokens.FS_BODY, pct >= 0 ? Tokens.UP : Tokens.DOWN, true));
            row.setOnClickListener(v -> open(o));
            card.addView(row);
        }
        body.addView(card);
    }

    private void renderAnalysis() {
        JSONObject hold = dash.optJSONObject("hold");
        LinearLayout card = Ui.cardView(c);
        if (hold == null) { card.addView(Ui.mini(c, "暂无组合数据")); body.addView(card); return; }
        LinearLayout r = Ui.row(c);
        r.addView(kv("市值", Fmt.money(hold.optDouble("mv")), Ui.text(c)));
        r.addView(kv("浮动盈亏", hold.isNull("pnl") ? "—" : Fmt.signed(hold.optDouble("pnl")),
                pair(hold.optDouble("pnl"))));
        r.addView(kv("今日", hold.isNull("today") ? "—" : Fmt.pct(hold.optDouble("today")),
                pair(hold.optDouble("today"))));
        card.addView(r);
        card.addView(Ui.mini(c, hold.optInt("n") + " 只 · 成本 " + Fmt.money(hold.optDouble("cost"))));
        body.addView(card);

        JSONArray todo = dash.optJSONArray("todo");
        if (todo != null && todo.length() > 0) {
            body.addView(sectionRow("待处理", null));
            LinearLayout tc = Ui.cardView(c);
            for (int i = 0; i < todo.length(); i++) {
                JSONObject o = todo.optJSONObject(i);
                if (o == null) continue;
                LinearLayout row = Ui.row(c);
                row.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
                row.addView(Ui.body(c, o.optString("t")), new LinearLayout.LayoutParams(0, -2, 1f));
                row.addView(Ui.mini(c, o.optString("sub")));
                tc.addView(row);
            }
            body.addView(tc);
        }
    }

    private void loadMarket() {
        if (marketLoading || dash != null) return;
        marketLoading = true;
        Net.get(c, "/api/v1/dashboard", new Net.Cb() {
            @Override public void ok(JSONObject b) { dash = b; marketLoading = false; if (bucket.equals("market")) renderSafe(); }
            @Override public void fail(String m) { marketLoading = false; marketErr = m; if (bucket.equals("market")) renderSafe(); }
        });
        Net.get(c, "/api/v1/global-markets", new Net.Cb() {
            @Override public void ok(JSONObject b) { global = b; if (bucket.equals("market")) renderSafe(); }
            @Override public void fail(String m) { }
        });
        loadRank();
        Net.get(c, "/api/v1/market", new Net.Cb() {
            @Override public void ok(JSONObject b) { mkt = b; if (bucket.equals("market")) renderSafe(); }
            @Override public void fail(String m) { }
        });
        Net.get(c, "/api/v1/heat", new Net.Cb() {
            @Override public void ok(JSONObject b) { heat = b; if (bucket.equals("market")) renderSafe(); }
            @Override public void fail(String m) { }
        });
    }

    /** 排行单独拉：切换 涨幅/成交额/换手、过滤、跨市场都要重取（原实现被 loadMarket 的 dash!=null 挡住，切换后永远空）。 */
    private void loadRank() {
        if (xmkt.equals("global")) { rank = null; return; }
        Net.get(c, rankPath(), new Net.Cb() {
            @Override public void ok(JSONObject b) { rank = b; if (bucket.equals("market")) renderSafe(); }
            @Override public void fail(String m) {
                rank = new JSONObject();
                if (bucket.equals("market")) { marketErr = m; renderSafe(); }
            }
        });
    }

    private String rankPath() {
        String by = rankBy == 0 ? "pct" : rankBy == 1 ? "amount" : "turnover";
        String mk = xmkt.equals("hk") || xmkt.equals("us") ? xmkt : "a";
        StringBuilder sb = new StringBuilder("/api/v1/rank?market=").append(mk)
                .append("&by=").append(by).append("&limit=25&n=25");
        if (rankFilters.contains("pct3")) sb.append("&min_pct=3");
        if (rankFilters.contains("amt1")) sb.append("&min_amount=100000000");
        if (rankFilters.contains("pe20")) sb.append("&max_pe=20");
        return sb.toString();
    }

    // ---------------- 编辑 / 分组 ----------------

    private void openStockEditor(final JSONObject s) {
        if (groups == null) {
            Net.get(c, "/api/v1/groups", new Net.Cb() {
                @Override public void ok(JSONObject b) { groups = b.optJSONArray("items"); openStockEditor(s); }
                @Override public void fail(String m) { groups = new JSONArray(); openStockEditor(s); }
            });
            return;
        }
        LinearLayout form = Ui.column(c);
        form.addView(Ui.mini(c, s.optString("code") + " · " + s.optString("name")));
        EditText shares = Sheet.field(c, form, "持股数", "0 表示只观察", trimNum(s.optDouble("shares", 0)), false);
        shares.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText cost = Sheet.field(c, form, "成本价", "可留空", s.isNull("cost") ? "" : trimNum(s.optDouble("cost")), false);
        cost.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText note = Sheet.field(c, form, "备注", "一句话", s.optString("note", ""), true);

        form.addView(Ui.mini(c, "分组"));
        LinearLayout strip = Ui.row(c);
        final Integer[] pick = {s.isNull("group_id") ? null : s.optInt("group_id")};
        List<String> labels = new ArrayList<>();
        final List<Integer> ids = new ArrayList<>();
        labels.add("未分组"); ids.add(null);
        if (groups != null) {
            for (int i = 0; i < groups.length(); i++) {
                JSONObject g = groups.optJSONObject(i);
                if (g == null) continue;
                labels.add(g.optString("name")); ids.add(g.optInt("id"));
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
        ops.setPadding(0, Ui.dp(c, 14), 0, 0);
        TextView del = Ui.tv(c, "移出自选", Tokens.FS_SUB, Tokens.DOWN, false);
        del.setOnClickListener(v -> Sheet.show(c, "移出「" + s.optString("name") + "」？", "会连带删除该股备注与标签。",
                Ui.column(c), "移出", () -> Net.del(c, "/api/v1/stocks/" + s.optString("code"), new Net.Cb() {
                    @Override public void ok(JSONObject b) { Toastx.show(c, "已移出"); board = null; load(); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                })));
        ops.addView(del, new LinearLayout.LayoutParams(0, -2, 1f));
        form.addView(ops);

        Sheet.show(c, "编辑", "改完即时生效", form, "保存", () -> {
            try {
                JSONObject body = new JSONObject();
                String sh = shares.getText().toString().trim();
                String ct = cost.getText().toString().trim();
                body.put("shares", sh.isEmpty() ? 0 : Double.parseDouble(sh));
                body.put("cost", ct.isEmpty() ? JSONObject.NULL : Double.parseDouble(ct));
                body.put("note", note.getText().toString().trim());
                body.put("group_id", pick[0] == null ? JSONObject.NULL : pick[0]);
                Net.patch(c, "/api/v1/stocks/" + s.optString("code"), body, new Net.Cb() {
                    @Override public void ok(JSONObject b) { Toastx.show(c, "已保存"); board = null; load(); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                });
            } catch (Exception e) { Toastx.show(c, "数字格式不对"); }
        });
    }

    private void openGroups() {
        if (groups == null) {
            Net.get(c, "/api/v1/groups", new Net.Cb() {
                @Override public void ok(JSONObject b) { groups = b.optJSONArray("items"); openGroups(); }
                @Override public void fail(String m) { Toastx.show(c, m); }
            });
            return;
        }
        LinearLayout form = Ui.column(c);
        for (int i = 0; i < groups.length(); i++) {
            final JSONObject g = groups.optJSONObject(i);
            if (g == null) continue;
            LinearLayout row = Ui.row(c);
            row.setPadding(0, Ui.dp(c, 9), 0, Ui.dp(c, 9));
            row.addView(Ui.body(c, g.optString("name")), new LinearLayout.LayoutParams(0, -2, 1f));
            row.addView(Ui.mini(c, g.optInt("count") + " 只"));
            row.setOnClickListener(v -> Sheet.input(c, "重命名分组", "新组名", g.optString("name"), false, "保存", name -> {
                if (name.isEmpty()) return;
                try {
                    JSONObject body = new JSONObject();
                    body.put("name", name);
                    Net.patch(c, "/api/v1/groups/" + g.optInt("id"), body, new Net.Cb() {
                        @Override public void ok(JSONObject b) { groups = null; board = null; load(); Toastx.show(c, "已改名"); }
                        @Override public void fail(String m) { Toastx.show(c, m); }
                    });
                } catch (Exception ignore) { }
            }));
            row.setOnLongClickListener(v -> {
                Sheet.show(c, "删除分组「" + g.optString("name") + "」？", "组内股票回到未分组，不会删股。", Ui.column(c), "删除",
                        () -> Net.del(c, "/api/v1/groups/" + g.optInt("id"), new Net.Cb() {
                            @Override public void ok(JSONObject b) { groups = null; board = null; load(); }
                            @Override public void fail(String m) { Toastx.show(c, m); }
                        }));
                return true;
            });
            form.addView(row);
        }
        form.addView(Ui.mini(c, "长按分组可删除"));
        LinearLayout add = Ui.row(c);
        add.setPadding(0, Ui.dp(c, 12), 0, 0);
        TextView addBtn = Ui.tv(c, "＋ 新建分组", Tokens.FS_SUB, Ui.text(c), true);
        addBtn.setOnClickListener(v -> Sheet.input(c, "新建分组", "组名，如「液冷」", "", false, "新建", name -> {
            if (name.isEmpty()) return;
            try {
                JSONObject body = new JSONObject();
                body.put("name", name);
                Net.post(c, "/api/v1/groups", body, new Net.Cb() {
                    @Override public void ok(JSONObject b) { groups = null; board = null; load(); Toastx.show(c, "已新建"); }
                    @Override public void fail(String m) { Toastx.show(c, m); }
                });
            } catch (Exception ignore) { }
        }));
        add.addView(addBtn);
        form.addView(add);
        Sheet.show(c, "分组", "点改名，长按删除", form, null, null);
    }

    private static String trimNum(double v) {
        if (v == Math.rint(v)) return String.valueOf((long) v);
        return String.valueOf(v);
    }

    @Override
    void load() {
        if (loading) return;
        loading = true;
        loadErr = null;
        renderSafe();
        Net.get(c, "/api/v1/board", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                loading = false;
                board = o;
                Store.setSnap(c, "board", o.toString());
                renderSafe();
            }
            @Override public void fail(String m) {
                loading = false;
                String snap = Store.snap(c, "board");
                if (!snap.isEmpty()) {
                    try { board = new JSONObject(snap); renderSafe(); setState("离线快照 · " + m); return; } catch (Exception ignored) { }
                }
                loadErr = m;
                renderSafe();
            }
        });
    }
}
