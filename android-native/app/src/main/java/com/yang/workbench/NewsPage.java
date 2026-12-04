package com.yang.workbench;

import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 新闻（对应 web 端新闻页）：报告卡（点开全文）+ 今日资讯统计 + 话题筛选 + 资讯流（点开阅读）。
 * 数据 /api/v1/feed。
 */
public class NewsPage extends Page {

    private JSONObject feed;
    private boolean loading;
    private String err;
    private String cat = "";

    NewsPage(android.app.Activity a) { super(a); }

    @Override String title() { return "新闻"; }

    @Override
    View headerAction() { return actionBtn("刷新", v -> { feed = null; load(); }); }

    @Override
    void render() {
        clearBody();
        if (feed == null) {
            if (loading) { addEmpty("加载中…"); return; }
            if (err != null) {
                LinearLayout card = Ui.cardView(c);
                card.addView(Ui.sub(c, "读取失败：" + err));
                TextView retry = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
                retry.setOnClickListener(v -> load());
                card.addView(retry);
                body.addView(card);
                return;
            }
            load();
            return;
        }
        body.addView(eventsCard());
        body.addView(marketCard());
        body.addView(reportCard());
        body.addView(catBar());
        body.addView(liveCard());
    }

    /** 今日事件（/feed 的 events）：对应 web 第一页的事件卡，卡底可跳到工作页新建日程。 */
    private View eventsCard() {
        JSONArray ev = feed.optJSONArray("events");
        LinearLayout card = Ui.cardView(c);
        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "今日事件"), new LinearLayout.LayoutParams(0, -2, 1f));
        if (ev != null && ev.length() > 0) head.addView(Ui.mini(c, ev.length() + " 条"));
        card.addView(head);
        if (ev == null || ev.length() == 0) {
            card.addView(Ui.sub(c, "今天没有抓到事件日历"));
        } else {
            for (int i = 0; i < Math.min(ev.length(), 8); i++) {
                final JSONObject e = ev.optJSONObject(i);
                if (e == null) continue;
                if (i > 0) card.addView(Ui.hDivider(c));
                LinearLayout row = Ui.row(c);
                row.setPadding(0, Ui.dp(c, 9), 0, Ui.dp(c, 9));
                String time = e.optString("time", "");
                TextView tm = Ui.num(c, time.isEmpty() ? "全天" : time, Tokens.FS_MINI, Ui.muted(c), false);
                tm.setLayoutParams(Ui.lp(Ui.dp(c, 42), -2));
                row.addView(tm);
                LinearLayout mid = Ui.column(c);
                mid.addView(Ui.body(c, e.optString("title", "")));
                String sub = e.optString("kind", "") + (e.optString("note", "").isEmpty() ? ""
                        : " · " + e.optString("note", ""));
                mid.addView(Ui.mini(c, sub));
                row.addView(mid, new LinearLayout.LayoutParams(0, -2, 1f));
                row.setOnClickListener(v -> {
                    LinearLayout box = Ui.column(c);
                    box.addView(Ui.mini(c, e.optString("day", "") + " " + e.optString("weekday", "")
                            + " · " + e.optString("kind", "")
                            + (e.optString("source", "").isEmpty() ? "" : " · 来源 " + e.optString("source", ""))));
                    TextView body = Ui.sub(c, e.optString("note", "").isEmpty() ? "没有附加说明" : e.optString("note", ""));
                    body.setPadding(0, Ui.dp(c, 8), 0, 0);
                    box.addView(body);
                    Sheet.show(c, e.optString("title", "事件"), box);
                });
                card.addView(row);
            }
        }
        TextView add = Ui.tv(c, "＋ 添加日程", Tokens.FS_SUB, Ui.text(c), true);
        add.setPadding(0, Ui.dp(c, 10), 0, Ui.dp(c, 2));
        add.setOnClickListener(v -> {
            try {
                android.content.Intent it = new android.content.Intent(c, MainActivity.class);
                it.putExtra("tab", 1);
                it.addFlags(android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP);
                c.startActivity(it);
            } catch (Throwable t) { Toastx.show(c, "打不开工作页"); }
        });
        card.addView(add);
        return card;
    }

    private View marketCard() {
        LinearLayout card = Ui.cardView(c);
        JSONObject mkt = feed.optJSONObject("market");
        JSONObject stats = feed.optJSONObject("live_stats");
        LinearLayout top = Ui.row(c);
        top.addView(Ui.tv(c, "今日资讯", Tokens.FS_SUB, Ui.muted(c), false), new LinearLayout.LayoutParams(0, -2, 1f));
        String state = mkt == null ? "" : mkt.optString("text", "");
        TextView chip = Ui.mini(c, state);
        chip.setBackground(Ui.round(c, Ui.dark(c) ? 0x1AFFFFFF : 0x0F000000, 8));
        chip.setPadding(Ui.dp(c, 8), Ui.dp(c, 3), Ui.dp(c, 8), Ui.dp(c, 3));
        top.addView(chip);
        card.addView(top);
        if (stats != null) {
            LinearLayout row = Ui.row(c);
            LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
            rlp.topMargin = Ui.dp(c, 10);
            row.setLayoutParams(rlp);
            row.addView(kv("入库", String.valueOf(stats.optInt("total", 0))));
            JSONObject levels = stats.optJSONObject("levels");
            row.addView(kv("B 级", String.valueOf(levels == null ? 0 : levels.optInt("B", 0))));
            row.addView(kv("C 级", String.valueOf(levels == null ? 0 : levels.optInt("C", 0))));
            row.addView(kv("今日", feed.optString("today", "").substring(Math.max(0, feed.optString("today", "").length() - 5))));
            card.addView(row);
        }
        return card;
    }

    private View kv(String k, String v) {
        LinearLayout col = Ui.column(c);
        col.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
        col.addView(Ui.num(c, v, Tokens.FS_HEAD, Ui.text(c), true));
        col.addView(Ui.mini(c, k));
        return col;
    }

    private View reportCard() {
        LinearLayout card = Ui.cardView(c);
        JSONObject report = feed.optJSONObject("report");
        if (report == null) {
            card.addView(Ui.sub(c, "今天还没有报告"));
            return card;
        }
        LinearLayout top = Ui.row(c);
        String kind = report.optString("kind", "");
        TextView tag = Ui.mini(c, kind.isEmpty() ? "晨报" : kind);
        tag.setTextColor(Ui.muted(c));
        tag.setBackground(Ui.round(c, Ui.dark(c) ? 0x14FFFFFF : 0x0F000000, 8));
        tag.setPadding(Ui.dp(c, 8), Ui.dp(c, 3), Ui.dp(c, 8), Ui.dp(c, 3));
        top.addView(tag);
        top.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        top.addView(Ui.mini(c, report.optString("day", "")));
        card.addView(top);

        TextView title = Ui.head(c, report.optString("title", "今日晨报"));
        LinearLayout.LayoutParams tlp = Ui.lp(-1, -2);
        tlp.topMargin = Ui.dp(c, 10);
        title.setLayoutParams(tlp);
        card.addView(title);

        String content = report.optString("content", "");
        TextView preview = Ui.sub(c, plain(content, 4));
        preview.setLineSpacing(Ui.dp(c, 2), 1f);
        LinearLayout.LayoutParams plp = Ui.lp(-1, -2);
        plp.topMargin = Ui.dp(c, 8);
        preview.setLayoutParams(plp);
        card.addView(preview);

        TextView open = Ui.tv(c, "阅读全文 · " + report.optString("size", "") + " 字", Tokens.FS_SUB, Ui.text(c), true);
        open.setPadding(0, Ui.dp(c, 12), 0, 0);
        open.setOnClickListener(v -> openReader(report.optString("title"), report.optString("content"),
                report.optString("day")));
        card.addView(open);
        return card;
    }

    private View catBar() {
        LinearLayout wrap = Ui.column(c);
        Map<String, Integer> cats = new LinkedHashMap<>();
        JSONObject stats = feed.optJSONObject("live_stats");
        JSONObject cj = stats == null ? null : stats.optJSONObject("cats");
        if (cj != null) {
            java.util.Iterator<String> it = cj.keys();
            while (it.hasNext()) {
                String k = it.next();
                cats.put(k, cj.optInt(k));
            }
        }
        HorizontalScrollView hs = new HorizontalScrollView(c);
        hs.setHorizontalScrollBarEnabled(false);
        LinearLayout strip = Ui.row(c);
        LinearLayout.LayoutParams slp = Ui.lp(-2, -2);
        slp.bottomMargin = Ui.dp(c, 10);
        strip.setLayoutParams(slp);
        TextView all = Ui.pill(c, "全部" + (feed.optInt("live_total", 0) > 0 ? " " + feed.optInt("live_total") : ""), cat.isEmpty());
        all.setOnClickListener(v -> { cat = ""; renderSafe(); });
        strip.addView(all);
        for (Map.Entry<String, Integer> e : cats.entrySet()) {
            final String name = e.getKey();
            TextView t = Ui.pill(c, name + " " + e.getValue(), cat.equals(name));
            t.setOnClickListener(v -> { cat = name; renderSafe(); });
            strip.addView(t);
        }
        hs.addView(strip);
        wrap.addView(hs);
        return wrap;
    }

    private View liveCard() {
        LinearLayout wrap = Ui.column(c);
        JSONArray live = feed.optJSONArray("live");
        int shown = 0;
        LinearLayout card = null;
        if (live != null) {
            for (int i = 0; i < live.length(); i++) {
                final JSONObject n = live.optJSONObject(i);
                if (n == null) continue;
                if (!cat.isEmpty() && !cat.equals(n.optString("category", ""))) continue;
                if (card == null) {
                    card = Ui.cardView(c);
                    card.setPadding(Ui.dp(c, 14), Ui.dp(c, 4), Ui.dp(c, 14), Ui.dp(c, 4));
                    wrap.addView(card);
                }
                if (shown > 0) card.addView(Ui.hDivider(c));
                card.addView(liveRow(n));
                shown++;
            }
        }
        if (shown == 0) {
            LinearLayout empty = Ui.cardView(c);
            empty.addView(Ui.sub(c, cat.isEmpty() ? "暂无资讯" : "「" + cat + "」今天还没有资讯"));
            wrap.addView(empty);
        } else {
            setState(shown + " 条" + (cat.isEmpty() ? "" : " · " + cat)
                    + (feed.optString("live_at", "").isEmpty() ? "" : " · " + feed.optString("live_at")));
        }
        return wrap;
    }

    private View liveRow(final JSONObject n) {
        LinearLayout r = Ui.column(c);
        r.setPadding(0, Ui.dp(c, 11), 0, Ui.dp(c, 11));
        LinearLayout meta = Ui.row(c);
        String level = n.optString("level", "C");
        if (!"C".equals(level)) {
            TextView lv = Ui.mini(c, level);
            lv.setTextColor(ColorFor(level));
            lv.setBackground(Ui.round(c, Ui.dark(c) ? 0x14FFFFFF : 0x0F000000, 6));
            lv.setPadding(Ui.dp(c, 5), Ui.dp(c, 1), Ui.dp(c, 5), Ui.dp(c, 1));
            meta.addView(lv);
            meta.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        } else {
            meta.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        }
        String catName = n.optString("category", "");
        if (!TextUtils.isEmpty(catName)) meta.addView(Ui.mini(c, catName + " · "));
        meta.addView(Ui.mini(c, n.optString("published_at", "")));
        r.addView(meta);

        TextView title = Ui.tv(c, n.optString("title", ""), Tokens.FS_BODY, Ui.text(c), false);
        title.setLineSpacing(Ui.dp(c, 2), 1f);
        LinearLayout.LayoutParams tlp = Ui.lp(-1, -2);
        tlp.topMargin = Ui.dp(c, 6);
        title.setLayoutParams(tlp);
        r.addView(title);

        String body = n.optString("body", "");
        if (!TextUtils.isEmpty(body)) {
            TextView b = Ui.mini(c, plain(body, 2));
            b.setMaxLines(2);
            b.setEllipsize(TextUtils.TruncateAt.END);
            LinearLayout.LayoutParams blp = Ui.lp(-1, -2);
            blp.topMargin = Ui.dp(c, 5);
            b.setLayoutParams(blp);
            r.addView(b);
        }
        r.setOnClickListener(v -> openReader(n.optString("title"), n.optString("body"),
                n.optString("published_at", "") + " · " + catName + " · " + n.optString("source", "")));
        return r;
    }

    private int ColorFor(String level) {
        if ("A".equals(level)) return Tokens.UP;
        if ("B".equals(level)) return Tokens.NOTE;
        return Ui.muted(c);
    }

    /** 阅读器：长文用 TextView 排版（纯原生文本，无内嵌浏览器内核），去掉 markdown 记号。 */
    private void openReader(String title, String content, String sub) {
        LinearLayout wrap = Ui.column(c);
        TextView t = Ui.head(c, title == null ? "" : title);
        t.setLineSpacing(Ui.dp(c, 3), 1f);
        wrap.addView(t);
        if (!TextUtils.isEmpty(sub)) {
            TextView s = Ui.mini(c, sub);
            LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
            slp.topMargin = Ui.dp(c, 6);
            s.setLayoutParams(slp);
            wrap.addView(s);
        }
        TextView body = Ui.tv(c, plain(content, 0), Tokens.FS_BODY, Ui.text(c), false);
        body.setLineSpacing(Ui.dp(c, 5), 1f);
        LinearLayout.LayoutParams blp = Ui.lp(-1, -2);
        blp.topMargin = Ui.dp(c, 14);
        body.setLayoutParams(blp);
        wrap.addView(body);
        Sheet.show(c, "阅读", wrap);
    }

    /** 去掉 **粗体** / # 标题 / 列表符，保留换行；limit>0 时截断到若干非空行。 */
    private String plain(String md, int limit) {
        if (md == null) return "";
        String s = md.replace("**", "").replace("###", "").replace("##", "").replace("#", "");
        s = s.replace("> ", "").replaceAll("(?m)^-\\s+", "· ");
        if (limit <= 0) return s;
        String[] lines = s.split("\n");
        StringBuilder sb = new StringBuilder();
        int n = 0;
        for (String line : lines) {
            if (line.trim().isEmpty()) continue;
            sb.append(line.trim()).append("\n");
            if (++n >= limit) break;
        }
        return sb.toString().trim();
    }

    @Override
    void load() {
        if (loading) return;
        loading = true;
        err = null;
        renderSafe();
        Net.get(c, "/api/v1/feed", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                loading = false;
                feed = o;
                Store.setSnap(c, "feed", o.toString());
                renderSafe();
            }
            @Override public void fail(String m) {
                loading = false;
                String snap = Store.snap(c, "feed");
                if (!snap.isEmpty()) {
                    try { feed = new JSONObject(snap); renderSafe(); setState("离线快照 · " + m); return; } catch (Exception ignored) { }
                }
                err = m;
                renderSafe();
            }
        });
    }
}
