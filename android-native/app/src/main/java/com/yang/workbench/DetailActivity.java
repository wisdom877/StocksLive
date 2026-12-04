package com.yang.workbench;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** 个股详情：报价 + 原生 K 线 + 关键指标，数据 /api/v1/kline/{code} 与 /api/v1/board。 */
public class DetailActivity extends Activity {

    private String code, name, period = "day";
    private JSONObject stock;
    private KlineView kline;
    private TextView price, change, state;
    private LinearLayout chips, statsCard;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        code = getIntent().getStringExtra("code");
        name = getIntent().getStringExtra("name");
        setContentView(build());
        loadStock();
        loadKline();
    }

    private View build() {
        ScrollView sc = new ScrollView(this);
        sc.setBackgroundColor(Ui.bg(this));
        sc.setFillViewport(true);
        LinearLayout root = Ui.column(this);
        int p = Ui.dp(this, Tokens.PAD);
        root.setPadding(p, Ui.dp(this, 8), p, p);
        sc.addView(root, new ViewGroup.LayoutParams(-1, -2));

        // 返回栏
        LinearLayout bar = Ui.row(this);
        TextView back = Ui.tv(this, "‹ 返回", Tokens.FS_SUB, Ui.text(this), false);
        back.setPadding(0, Ui.dp(this, 8), Ui.dp(this, 12), Ui.dp(this, 8));
        back.setOnClickListener(v -> finish());
        bar.addView(back);
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        root.addView(bar);

        // 名称
        LinearLayout nameRow = Ui.row(this);
        TextView nm = Ui.title(this, name == null ? "" : name);
        nameRow.addView(nm);
        TextView cd = Ui.tv(this, "  " + code, Tokens.FS_SUB, Ui.muted(this), false);
        cd.setPadding(Ui.dp(this, 6), Ui.dp(this, 4), 0, 0);
        nameRow.addView(cd);
        LinearLayout.LayoutParams nlp = Ui.lp(-1, -2);
        nlp.topMargin = Ui.dp(this, 2);
        nameRow.setLayoutParams(nlp);
        root.addView(nameRow);

        // 价格
        LinearLayout priceRow = Ui.row(this);
        LinearLayout.LayoutParams plp = Ui.lp(-1, -2);
        plp.topMargin = Ui.dp(this, 8);
        plp.bottomMargin = Ui.dp(this, 12);
        priceRow.setLayoutParams(plp);
        price = Ui.num(this, "--", 34, Ui.text(this), true);
        priceRow.addView(price);
        LinearLayout right = Ui.column(this);
        right.setGravity(Gravity.END);
        right.setPadding(Ui.dp(this, 12), 0, 0, 0);
        change = Ui.num(this, "", Tokens.FS_SUB, Ui.muted(this), true);
        right.addView(change);
        priceRow.addView(right, new LinearLayout.LayoutParams(0, -2, 1f));
        root.addView(priceRow);

        // K 线卡
        LinearLayout kc = Ui.cardView(this);
        chips = Ui.row(this);
        String[][] ps = {{"日", "day"}, {"周", "week"}, {"月", "month"}};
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
            t.setOnClickListener(v -> { period = key; refreshChips(); loadKline(); });
            chips.addView(t);
        }
        kc.addView(chips);
        kline = new KlineView(this);
        LinearLayout.LayoutParams klp = Ui.lp(-1, Ui.dp(this, 280));
        klp.topMargin = Ui.dp(this, 6);
        kline.setLayoutParams(klp);
        kc.addView(kline);
        state = Ui.mini(this, "加载 K 线…");
        LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
        slp.topMargin = Ui.dp(this, 4);
        state.setLayoutParams(slp);
        kc.addView(state);
        root.addView(kc);

        // 指标卡
        statsCard = Ui.cardView(this);
        statsCard.addView(Ui.head(this, "指标"));
        root.addView(statsCard);

        return sc;
    }

    private void refreshChips() {
        for (int i = 0; i < chips.getChildCount(); i++) {
            TextView t = (TextView) chips.getChildAt(i);
            boolean on = period.equals(String.valueOf(t.getTag()));
            t.setTextColor(on ? Color.BLACK : Ui.text(this));
            t.setBackground(on ? Ui.round(this, 0xFFF5F5F7, 999)
                    : Ui.roundStroke(this, 0, 999, Ui.line(this), 0.5f));
            t.setTypeface(android.graphics.Typeface.create("sans-serif",
                    on ? android.graphics.Typeface.BOLD : android.graphics.Typeface.NORMAL));
        }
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
        if (stock == null) return;
        if (name == null || name.isEmpty()) name = stock.optString("name");
        double px = stock.optDouble("price", 0), pct = stock.optDouble("pct", 0), chg = stock.optDouble("change", 0);
        price.setText(Fmt.price(px));
        int color = pct > 0 ? Tokens.UP : pct < 0 ? Tokens.DOWN : Ui.muted(this);
        price.setTextColor(color);
        change.setTextColor(color);
        change.setText(Fmt.signed(chg) + "   " + Fmt.signed(pct) + "%");

        while (statsCard.getChildCount() > 1) statsCard.removeViewAt(1);
        statsCard.addView(statRow("今开 / 昨收", Fmt.price(px - chg) + " / " + Fmt.price(px - chg)));
        statsCard.addView(statRow("换手率", Fmt.pct(stock.optDouble("turnover_rate", 0))));
        statsCard.addView(statRow("量比", Fmt.price(stock.optDouble("vol_ratio", 0))));
        statsCard.addView(statRow("成交额", Fmt.money(stock.optDouble("amount", 0))));
        statsCard.addView(statRow("总市值", stock.optDouble("total_cap", 0) + " 亿"));
        statsCard.addView(statRow("PE / PB", Fmt.price(stock.optDouble("pe", 0)) + " / " + Fmt.price(stock.optDouble("pb", 0))));
        String note = stock.optString("note", "");
        if (!note.isEmpty()) {
            TextView n = Ui.sub(this, note);
            n.setPadding(0, Ui.dp(this, 10), 0, 0);
            statsCard.addView(n);
        }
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
        state.setText("加载 K 线…");
        int limit = period.equals("day") ? 160 : period.equals("week") ? 120 : 60;
        Net.get(this, "/api/v1/kline/" + code + "?period=" + period + "&limit=" + limit, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                JSONArray items = o.optJSONArray("items");
                kline.setItems(items);
                kline.setWindow(60);
                state.setText(items == null ? "没有数据" : items.length() + " 根 " + (period.equals("day") ? "日" : period.equals("week") ? "周" : "月") + " K · 拖动平移，长按看价");
            }
            @Override public void fail(String m) { state.setText("K 线读取失败：" + m); }
        });
    }
}
