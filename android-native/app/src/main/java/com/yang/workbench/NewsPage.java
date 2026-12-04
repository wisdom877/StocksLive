package com.yang.workbench;

import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** 新闻：晨报 + 实时资讯流（/api/v1/feed）。 */
public class NewsPage extends Page {

    private JSONObject feed;
    private boolean loading;
    private String err;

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

        JSONObject report = feed.optJSONObject("report");
        if (report != null) {
            LinearLayout card = Ui.cardView(c);
            LinearLayout top = Ui.row(c);
            String kind = report.optString("kind", "");
            TextView tag = Ui.mini(c, kind.isEmpty() ? "晨报" : kind);
            tag.setBackground(Ui.round(c, 0x1AFFFFFF, 8));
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
            if (!content.isEmpty()) {
                TextView bodyTv = Ui.tv(c, content.length() > 260 ? content.substring(0, 260) + "…" : content,
                        Tokens.FS_SUB, Ui.muted(c), false);
                bodyTv.setLineSpacing(Ui.dp(c, 4), 1f);
                LinearLayout.LayoutParams blp = Ui.lp(-1, -2);
                blp.topMargin = Ui.dp(c, 8);
                bodyTv.setLayoutParams(blp);
                card.addView(bodyTv);
            }
            body.addView(card);
        }

        JSONObject market = feed.optJSONObject("market");
        if (market != null) {
            LinearLayout mc = Ui.cardView(c);
            LinearLayout r = Ui.row(c);
            r.addView(Ui.sub(c, "市场"), new LinearLayout.LayoutParams(0, -2, 1f));
            r.addView(Ui.mini(c, market.optString("text", "")));
            mc.addView(r);
            body.addView(mc);
        }

        JSONArray live = feed.optJSONArray("live");
        LinearLayout list = Ui.cardView(c);
        LinearLayout lt = Ui.row(c);
        lt.addView(Ui.head(c, "资讯"), new LinearLayout.LayoutParams(0, -2, 1f));
        lt.addView(Ui.mini(c, (live == null ? 0 : live.length()) + " 条"));
        list.addView(lt);
        if (live != null && live.length() > 0) {
            for (int i = 0; i < live.length(); i++) {
                JSONObject it = live.optJSONObject(i);
                if (it == null) continue;
                if (i > 0) list.addView(Ui.hDivider(c));
                LinearLayout r = Ui.column(c);
                LinearLayout meta = Ui.row(c);
                String cat = it.optString("category", "");
                if (!cat.isEmpty()) {
                    TextView ct = Ui.mini(c, cat);
                    ct.setTextColor(0xFFB0B0B6);
                    ct.setBackground(Ui.round(c, 0x14FFFFFF, 6));
                    ct.setPadding(Ui.dp(c, 6), Ui.dp(c, 2), Ui.dp(c, 6), Ui.dp(c, 2));
                    meta.addView(ct);
                }
                meta.addView(Ui.mini(c, "  " + it.optString("source", "")));
                meta.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
                meta.addView(Ui.mini(c, Fmt.md(it.optString("published_at")) + " " + Fmt.hhmm(it.optString("published_at"))));
                r.addView(meta);
                TextView t = Ui.body(c, it.optString("title", ""));
                LinearLayout.LayoutParams tlp = Ui.lp(-1, -2);
                tlp.topMargin = Ui.dp(c, 6);
                t.setLayoutParams(tlp);
                r.addView(t);
                String b = it.optString("body", "");
                if (!TextUtils.isEmpty(b)) {
                    TextView bt = Ui.tv(c, b.length() > 120 ? b.substring(0, 120) + "…" : b, Tokens.FS_SUB, Ui.muted(c), false);
                    bt.setLineSpacing(Ui.dp(c, 3), 1f);
                    LinearLayout.LayoutParams blp = Ui.lp(-1, -2);
                    blp.topMargin = Ui.dp(c, 4);
                    bt.setLayoutParams(blp);
                    r.addView(bt);
                }
                LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
                rlp.topMargin = Ui.dp(c, 10);
                rlp.bottomMargin = Ui.dp(c, 10);
                r.setLayoutParams(rlp);
                list.addView(r);
            }
        } else {
            TextView t = Ui.sub(c, "今天还没有资讯");
            t.setGravity(Gravity.CENTER);
            t.setPadding(0, Ui.dp(c, 16), 0, Ui.dp(c, 16));
            list.addView(t);
        }
        body.addView(list);
        setState("");
    }

    @Override
    void load() {
        if (loading) return;
        loading = true;
        err = null;
        render();
        Net.get(c, "/api/v1/feed", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                loading = false;
                feed = o;
                Store.setSnap(c, "feed", o.toString());
                render();
            }
            @Override public void fail(String m) {
                loading = false;
                String snap = Store.snap(c, "feed");
                if (!snap.isEmpty()) {
                    try { feed = new JSONObject(snap); render(); setState("离线快照 · " + m); return; } catch (Exception ignored) { }
                }
                err = m;
                render();
            }
        });
    }
}
