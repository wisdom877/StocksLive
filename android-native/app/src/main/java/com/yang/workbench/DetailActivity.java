package com.yang.workbench;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 个股详情（对应 web app-detail.js 的三页签）：行情（报价 + K 线 + 指标 + 备注）、
 * 资料（公司简介 / 标签）、讨论（该股的记录，可写一条）。
 */
public class DetailActivity extends Activity {

    private String code, name, period = "day", tab = "quote";
    private JSONObject stock, profile;
    private JSONArray talks;
    private KlineView kline;
    private TextView price, change, state, subTitle;
    private LinearLayout tabsRow, content, statsCard, quoteBox, infoBox, talkBox;
    private boolean klineLoading;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Crash.install(this);
        code = getIntent().getStringExtra("code");
        if (code == null || code.trim().isEmpty()) { finish(); return; }
        name = getIntent().getStringExtra("name");
        setContentView(build());
        loadStock();
        loadTab();
    }

    private View build() {
        ScrollView sc = new ScrollView(this);
        sc.setBackgroundColor(Ui.bg(this));
        sc.setFillViewport(true);
        LinearLayout root = Ui.column(this);
        int p = Ui.dp(this, Tokens.PAD);
        root.setPadding(p, Ui.dp(this, 8), p, Ui.dp(this, 24));
        sc.addView(root, new ViewGroup.LayoutParams(-1, -2));

        LinearLayout bar = Ui.row(this);
        TextView back = Ui.tv(this, "‹ 返回", Tokens.FS_SUB, Ui.text(this), false);
        back.setPadding(0, Ui.dp(this, 8), Ui.dp(this, 12), Ui.dp(this, 8));
        back.setOnClickListener(v -> finish());
        bar.addView(back);
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        TextView alert = Ui.tv(this, "提醒", Tokens.FS_SUB, Ui.text(this), false);
        alert.setPadding(Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 10), Ui.dp(this, 8));
        alert.setOnClickListener(v -> addAlert());
        bar.addView(alert);
        TextView note = Ui.tv(this, "加备注", Tokens.FS_SUB, Ui.text(this), false);
        note.setPadding(Ui.dp(this, 8), Ui.dp(this, 8), 0, Ui.dp(this, 8));
        note.setOnClickListener(v -> editNote());
        bar.addView(note);
        root.addView(bar);

        LinearLayout nameRow = Ui.row(this);
        nameRow.addView(Ui.title(this, name == null ? "" : name));
        TextView cd = Ui.tv(this, "  " + code, Tokens.FS_SUB, Ui.muted(this), false);
        cd.setPadding(Ui.dp(this, 6), Ui.dp(this, 4), 0, 0);
        nameRow.addView(cd);
        root.addView(nameRow);

        LinearLayout priceRow = Ui.row(this);
        LinearLayout.LayoutParams plp = Ui.lp(-1, -2);
        plp.topMargin = Ui.dp(this, 6);
        priceRow.setLayoutParams(plp);
        price = Ui.num(this, "--", 32, Ui.text(this), true);
        priceRow.addView(price);
        LinearLayout right = Ui.column(this);
        right.setGravity(Gravity.END);
        right.setPadding(Ui.dp(this, 12), 0, 0, 0);
        change = Ui.num(this, "", Tokens.FS_SUB, Ui.muted(this), true);
        right.addView(change);
        subTitle = Ui.mini(this, "");
        right.addView(subTitle);
        priceRow.addView(right, new LinearLayout.LayoutParams(0, -2, 1f));
        root.addView(priceRow);

        tabsRow = Ui.row(this);
        LinearLayout.LayoutParams tlp = Ui.lp(-1, -2);
        tlp.topMargin = Ui.dp(this, 14);
        tlp.bottomMargin = Ui.dp(this, 10);
        tabsRow.setLayoutParams(tlp);
        for (String[] pair : new String[][]{{"行情", "quote"}, {"资料", "info"}, {"讨论", "talk"}}) {
            final String key = pair[1];
            TextView t = Ui.pill(this, pair[0], tab.equals(key));
            t.setTag(key);
            t.setOnClickListener(v -> { tab = key; syncTabs(); loadTab(); });
            tabsRow.addView(t);
        }
        root.addView(tabsRow);

        content = Ui.column(this);
        root.addView(content, new LinearLayout.LayoutParams(-1, -2));
        return sc;
    }

    /** 提醒价：涨破 / 跌破 / 涨幅，落到 /api/v1/price-alerts。 */
    private void addAlert() {
        LinearLayout box = Ui.column(this);
        final String[] kind = {"up"};
        final String[][] opts = {{"涨破", "up"}, {"跌破", "down"}, {"涨幅", "pct"}};
        LinearLayout row = Ui.row(this);
        for (String[] o : opts) {
            final TextView t = Ui.pill(this, o[0], o[1].equals(kind[0]));
            t.setOnClickListener(v -> {
                kind[0] = o[1];
                for (int i = 0; i < row.getChildCount(); i++) {
                    View cv = row.getChildAt(i);
                    if (!(cv instanceof TextView)) continue;
                    TextView x = (TextView) cv;
                    boolean on = x == t;
                    x.setTextColor(on ? (Ui.dark(this) ? Color.BLACK : Color.WHITE) : Ui.text(this));
                    x.setBackground(on ? Ui.round(this, Ui.dark(this) ? 0xFFF5F5F7 : 0xFF1D1D1F, Tokens.RADIUS_PILL)
                            : Ui.roundStroke(this, 0, Tokens.RADIUS_PILL, Ui.line(this), 0.5f));
                }
            });
            row.addView(t);
        }
        box.addView(row);
        final EditText val = Sheet.field(this, box, "触发值", "涨破填价格；涨幅填百分比", "", false);
        Sheet.show(this, "设提醒", code, box, "保存", () -> {
            String v = val.getText().toString().trim();
            if (v.isEmpty()) return;
            try {
                JSONObject body = new JSONObject();
                body.put("code", code);
                body.put("name", name == null ? code : name);
                body.put("kind", kind[0]);
                body.put("value", Double.parseDouble(v));
                Net.post(this, "/api/v1/price-alerts", body, new Net.Cb() {
                    @Override public void ok(JSONObject o) { Toastx.show(DetailActivity.this, "提醒已设"); }
                    @Override public void fail(String m) { Toastx.show(DetailActivity.this, m); }
                });
            } catch (Exception e) { Toastx.show(this, "数值格式不对"); }
        });
    }

    private void syncTabs() {
        for (int i = 0; i < tabsRow.getChildCount(); i++) {
            View cv = tabsRow.getChildAt(i);
            if (!(cv instanceof TextView)) continue;
            TextView t = (TextView) cv;
            boolean on = tab.equals(String.valueOf(t.getTag()));
            t.setTextColor(on ? (Ui.dark(this) ? Color.BLACK : Color.WHITE) : Ui.text(this));
            t.setBackground(on ? Ui.round(this, Ui.dark(this) ? 0xFFF5F5F7 : 0xFF1D1D1F, Tokens.RADIUS_PILL)
                    : Ui.roundStroke(this, 0, Tokens.RADIUS_PILL, Ui.line(this), 0.5f));
            t.setTypeface(android.graphics.Typeface.create("sans-serif",
                    on ? android.graphics.Typeface.BOLD : android.graphics.Typeface.NORMAL));
        }
    }

    private void loadTab() {
        content.removeAllViews();
        if ("quote".equals(tab)) { content.addView(quoteTab()); loadKline(); }
        else if ("info".equals(tab)) content.addView(infoTab());
        else content.addView(talkTab());
    }

    // ---------------- 行情 ----------------

    private View quoteTab() {
        LinearLayout kc = Ui.cardView(this);
        LinearLayout chips = Ui.row(this);
        String[][] ps = {{"日", "day"}, {"周", "week"}, {"月", "month"}, {"60分", "m60"}};
        for (String[] pair : ps) {
            final String key = pair[1];
            TextView t = Ui.tv(this, pair[0], Tokens.FS_SUB, period.equals(key) ? Color.BLACK : Ui.text(this), period.equals(key));
            t.setGravity(Gravity.CENTER);
            t.setPadding(Ui.dp(this, 14), 0, Ui.dp(this, 14), 0);
            t.setMinHeight(Ui.dp(this, 30));
            t.setTag(key);
            t.setBackground(period.equals(key) ? Ui.round(this, 0xFFF5F5F7, 999)
                    : Ui.roundStroke(this, 0, 999, Ui.line(this), 0.5f));
            LinearLayout.LayoutParams tlp = Ui.lp(-2, Ui.dp(this, 30));
            tlp.rightMargin = Ui.dp(this, 8);
            t.setLayoutParams(tlp);
            t.setOnClickListener(v -> { period = key; refreshChips(chips); loadKline(); });
            chips.addView(t);
        }
        kc.addView(chips);

        kline = new KlineView(this);
        LinearLayout.LayoutParams klp = Ui.lp(-1, Ui.dp(this, 320));
        klp.topMargin = Ui.dp(this, 6);
        kline.setLayoutParams(klp);
        kc.addView(kline);
        state = Ui.mini(this, "加载 K 线…");
        LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
        slp.topMargin = Ui.dp(this, 4);
        state.setLayoutParams(slp);
        kc.addView(state);
        content.addView(kc);

        statsCard = Ui.cardView(this);
        statsCard.addView(Ui.head(this, "指标"));
        content.addView(statsCard);
        renderStock();

        LinearLayout noteCard = Ui.cardView(this);
        noteCard.addView(Ui.head(this, "备注"));
        TextView nv = Ui.sub(this, stock == null || TextUtils.isEmpty(stock.optString("note")) ? "点右上角「加备注」写一条" : stock.optString("note"));
        LinearLayout.LayoutParams nlp = Ui.lp(-1, -2);
        nlp.topMargin = Ui.dp(this, 8);
        nv.setLayoutParams(nlp);
        noteCard.addView(nv);
        content.addView(noteCard);
        return kc;
    }

    private void refreshChips(LinearLayout chips) {
        for (int i = 0; i < chips.getChildCount(); i++) {
            View cv = chips.getChildAt(i);
            if (!(cv instanceof TextView)) continue;
            TextView t = (TextView) cv;
            boolean on = period.equals(String.valueOf(t.getTag()));
            t.setTextColor(on ? Color.BLACK : Ui.text(this));
            t.setBackground(on ? Ui.round(this, 0xFFF5F5F7, 999)
                    : Ui.roundStroke(this, 0, 999, Ui.line(this), 0.5f));
            t.setTypeface(Typeface.create("sans-serif", on ? Typeface.BOLD : Typeface.NORMAL));
        }
    }

    // ---------------- 资料 ----------------

    private View infoTab() {
        LinearLayout card = Ui.cardView(this);
        if (profile == null) {
            card.addView(Ui.sub(this, "加载公司资料…"));
            loadProfile();
            return card;
        }
        String org = profile.optString("org_name", "");
        if (!TextUtils.isEmpty(org)) card.addView(Ui.body(this, org));
        String intro = profile.optString("intro", "");
        TextView iv = Ui.sub(this, TextUtils.isEmpty(intro) ? "没有简介" : intro);
        iv.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams ilp = Ui.lp(-1, -2);
        ilp.topMargin = Ui.dp(this, 10);
        iv.setLayoutParams(ilp);
        card.addView(iv);

        if (stock != null) {
            StringBuilder tags = new StringBuilder();
            JSONArray a1 = stock.optJSONArray("tags"), a2 = stock.optJSONArray("custom_tags");
            if (a1 != null) for (int i = 0; i < a1.length(); i++) tags.append(i == 0 ? "" : " · ").append(a1.optString(i));
            if (a2 != null) for (int i = 0; i < a2.length(); i++) tags.append(tags.length() == 0 ? "" : " · ").append(a2.optString(i));
            if (tags.length() > 0) {
                TextView tv = Ui.mini(this, "标签 · " + tags);
                LinearLayout.LayoutParams tlp = Ui.lp(-1, -2);
                tlp.topMargin = Ui.dp(this, 12);
                tv.setLayoutParams(tlp);
                card.addView(tv);
            }
        }
        return card;
    }

    private void loadProfile() {
        Net.get(this, "/api/v1/profile/" + code, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                profile = o.optJSONObject("data") == null ? o : o.optJSONObject("data");
                if ("info".equals(tab)) loadTab();
            }
            @Override public void fail(String m) {
                if ("info".equals(tab)) { content.removeAllViews(); content.addView(Ui.cardView(DetailActivity.this)); }
            }
        });
    }

    // ---------------- 讨论 ----------------

    private View talkTab() {
        LinearLayout wrap = Ui.column(this);
        LinearLayout head = Ui.row(this);
        head.addView(Ui.head(this, "讨论"), new LinearLayout.LayoutParams(0, -2, 1f));
        TextView add = Ui.tv(this, "＋ 写一条", Tokens.FS_SUB, Ui.text(this), true);
        add.setPadding(Ui.dp(this, 8), Ui.dp(this, 4), 0, Ui.dp(this, 4));
        add.setOnClickListener(v -> writeTalk());
        head.addView(add);
        Ui.marginBottom(this, head, 10);
        wrap.addView(head);

        LinearLayout card = Ui.cardView(this);
        if (talks == null) {
            card.addView(Ui.sub(this, "加载…"));
            loadTalks();
        } else if (talks.length() == 0) {
            card.addView(Ui.sub(this, "还没有关于 " + (name == null ? code : name) + " 的记录"));
        } else {
            for (int i = 0; i < talks.length(); i++) {
                JSONObject n = talks.optJSONObject(i);
                if (n == null) continue;
                if (i > 0) card.addView(Ui.hDivider(this));
                TextView c = Ui.body(this, n.optString("content"));
                c.setLineSpacing(Ui.dp(this, 2), 1f);
                card.addView(c);
                String t = n.optString("created_at", "");
                TextView meta = Ui.mini(this, t.length() >= 16 ? t.substring(0, 16) : t);
                LinearLayout.LayoutParams mlp = Ui.lp(-1, -2);
                mlp.topMargin = Ui.dp(this, 6);
                meta.setLayoutParams(mlp);
                card.addView(meta);
            }
        }
        wrap.addView(card);
        return wrap;
    }

    private void loadTalks() {
        Net.get(this, "/api/v1/notes?code=" + code, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                talks = o.optJSONArray("items");
                if ("talk".equals(tab)) loadTab();
            }
            @Override public void fail(String m) {
                talks = new JSONArray();
                if ("talk".equals(tab)) loadTab();
            }
        });
    }

    private void writeTalk() {
        Sheet.input(this, "写一条 · " + (name == null ? code : name), "想法、消息面、复盘都行", "", true, "保存", txt -> {
            if (txt.isEmpty()) { Toastx.show(this, "内容不能为空"); return; }
            JSONObject b = new JSONObject();
            try {
                b.put("content", txt);
                b.put("stock_code", code);
                b.put("kind", "idea");
            } catch (Exception ignored) { }
            Net.post(this, "/api/v1/notes", b, new Net.Cb() {
                @Override public void ok(JSONObject o) { Toastx.show(DetailActivity.this, "已记录"); talks = null; loadTab(); }
                @Override public void fail(String m) { Toastx.show(DetailActivity.this, "写入失败：" + m); }
            });
        });
    }

    // ---------------- 数据 ----------------

    private void editNote() {
        Sheet.input(this, "给 " + (name == null ? code : name) + " 加备注", "一句话记住为什么关注它",
                stock == null ? "" : stock.optString("note"), false, "保存", txt -> {
                    JSONObject b = new JSONObject();
                    try { b.put("note", txt); } catch (Exception ignored) { }
                    Net.patch(this, "/api/v1/stocks/" + code, b, new Net.Cb() {
                        @Override public void ok(JSONObject o) {
                            Toastx.show(DetailActivity.this, "备注已保存");
                            stock = null;
                            loadStock();
                        }
                        @Override public void fail(String m) { Toastx.show(DetailActivity.this, "保存失败：" + m); }
                    });
                });
    }

    private void loadStock() {
        Net.get(this, "/api/v1/board", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                JSONArray arr = o.optJSONArray("stocks");
                if (arr == null) return;
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject s = arr.optJSONObject(i);
                    if (s != null && code != null && code.equals(s.optString("code"))) {
                        stock = s;
                        renderStock();
                        return;
                    }
                }
            }
            @Override public void fail(String m) { }
        });
    }

    private void renderStock() {
        if (stock == null || statsCard == null) return;
        if (name == null || name.isEmpty()) name = stock.optString("name");
        double px = stock.optDouble("price", 0), pct = stock.optDouble("pct", 0), chg = stock.optDouble("change", 0);
        price.setText(Fmt.price(px));
        int color = pct > 0 ? Tokens.UP : pct < 0 ? Tokens.DOWN : Ui.muted(this);
        price.setTextColor(color);
        change.setTextColor(color);
        change.setText(Fmt.signed(chg) + "   " + Fmt.signed(pct) + "%");
        subTitle.setText("换手 " + Fmt.pct(stock.optDouble("turnover_rate", 0)) + " · 量比 "
                + Fmt.price(stock.optDouble("vol_ratio", 0)));

        while (statsCard.getChildCount() > 1) statsCard.removeViewAt(1);
        statsCard.addView(statRow("成交额", Fmt.money(stock.optDouble("amount", 0))));
        statsCard.addView(statRow("总市值", Fmt.price(stock.optDouble("total_cap", 0)) + " 亿"));
        statsCard.addView(statRow("流通市值", Fmt.price(stock.optDouble("float_cap", 0)) + " 亿"));
        statsCard.addView(statRow("PE / PB", Fmt.price(stock.optDouble("pe", 0)) + " / " + Fmt.price(stock.optDouble("pb", 0))));
        statsCard.addView(statRow("持仓 / 自选", stock.optString("bucket", "").equals("hold") ? "持仓" : "自选"));
    }

    private View statRow(String k, String v) {
        LinearLayout r = Ui.row(this);
        LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
        rlp.topMargin = Ui.dp(this, 9);
        r.setLayoutParams(rlp);
        r.addView(Ui.sub(this, k), new LinearLayout.LayoutParams(0, -2, 1f));
        r.addView(Ui.num(this, v, Tokens.FS_SUB, Ui.text(this), true));
        return r;
    }

    private void loadKline() {
        if (klineLoading) return;
        klineLoading = true;
        if (state != null) state.setText("加载 K 线…");
        int limit = period.equals("day") ? 240 : period.equals("week") ? 160 : period.equals("month") ? 80 : 120;
        Net.get(this, "/api/v1/kline/" + code + "?period=" + period + "&limit=" + limit, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                klineLoading = false;
                JSONArray items = o.optJSONArray("items");
                if (kline == null) return;
                kline.setItems(items);
                kline.setWindow(60);
                state.setText(items == null ? "没有数据"
                        : items.length() + " 根 · 拖动平移 / 双指缩放 / 长按看价与 MACD");
            }
            @Override public void fail(String m) {
                klineLoading = false;
                if (state != null) state.setText("K 线读取失败：" + m);
            }
        });
    }

    @Override
    public boolean dispatchTouchEvent(android.view.MotionEvent ev) {
        try {
            return super.dispatchTouchEvent(ev);
        } catch (Throwable t) {
            Crash.log(this, "touch/" + getClass().getSimpleName(), t);
            Toastx.show(this, "操作出错：" + Crash.shortMsg(t));
            return true;
        }
    }
}
