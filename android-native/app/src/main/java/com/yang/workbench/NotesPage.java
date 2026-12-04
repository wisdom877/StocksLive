package com.yang.workbench;

import android.graphics.Color;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;

/**
 * 记录（对应 web app-note.js 主干）：搜索（服务端 q）+ 标签筛选 + 新建 / 编辑 / 置顶 / 删除。
 * 数据 /api/v1/notes，写 POST /api/v1/notes、PATCH|DELETE /api/v1/notes/{id}。
 */
public class NotesPage extends Page {

    private JSONObject notes;
    private boolean loading;
    private String err;
    private String q = "";
    private String tag = "";
    private int limit = 40;
    private View searchWrap;   // 只建一次：反复重建会让输入失焦

    NotesPage(android.app.Activity a) { super(a); }

    @Override String title() { return "记录"; }

    @Override
    View headerAction() {
        LinearLayout row = Ui.row(c);
        TextView add = actionBtn("＋ 写", v -> openEditor(null));
        TextView theme = actionBtn(Ui.dark(c) ? "浅色" : "深色", v -> {
            Store.setDark(c, !Ui.dark(c));
            a.recreate();
        });
        LinearLayout.LayoutParams addLp = new LinearLayout.LayoutParams(-2, -2);
        addLp.rightMargin = Ui.dp(c, 8);
        add.setLayoutParams(addLp);
        row.addView(add);
        row.addView(theme);
        return row;
    }

    @Override
    void render() {
        clearBody();
        if (notes == null) {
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

        if (searchWrap == null) searchWrap = searchCard();
        body.addView(searchWrap);
        if (composerWrap == null) composerWrap = composerCard();
        body.addView(composerWrap);
        body.addView(tagBar());

        JSONArray items = notes.optJSONArray("items");
        List<JSONObject> list = new ArrayList<>();
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.optJSONObject(i);
                if (o == null || o.optInt("deleted", 0) == 1) continue;
                if (!tag.isEmpty()) {
                    JSONArray tg = o.optJSONArray("tags");
                    boolean hit = false;
                    if (tg != null) for (int k = 0; k < tg.length(); k++) if (tag.equals(tg.optString(k))) hit = true;
                    if (!hit) continue;
                }
                if (!q.isEmpty()) {
                    String text = o.optString("content", "") + o.optString("stock_code", "");
                    if (!text.contains(q)) continue;
                }
                list.add(o);
            }
        }
        // 置顶优先，其余按时间倒序（服务端已按 updated 排）
        List<JSONObject> pinned = new ArrayList<>(), rest = new ArrayList<>();
        for (JSONObject o : list) {
            if (o.optInt("pinned", 0) == 1) pinned.add(o); else rest.add(o);
        }
        List<JSONObject> shown = new ArrayList<>(pinned);
        shown.addAll(rest);

        String st = shown.size() + " 条" + (tag.isEmpty() ? "" : " · #" + tag) + (q.isEmpty() ? "" : " · 含「" + q + "」");
        setState(st);

        if (shown.isEmpty()) { addEmpty("没有匹配的记录"); return; }
        int n = Math.min(shown.size(), limit);
        for (int i = 0; i < n; i++) body.addView(noteCard(shown.get(i)));
        if (shown.size() > n) {
            TextView more = Ui.tv(c, "显示更多（还有 " + (shown.size() - n) + " 条）", Tokens.FS_SUB, Ui.text(c), true);
            more.setGravity(Gravity.CENTER);
            more.setPadding(0, Ui.dp(c, 14), 0, Ui.dp(c, 14));
            more.setOnClickListener(v -> { limit += 40; renderSafe(); });
            body.addView(more);
        }
    }

    private View searchCard() {
        LinearLayout card = Ui.cardView(c);
        card.setPadding(Ui.dp(c, 12), Ui.dp(c, 6), Ui.dp(c, 12), Ui.dp(c, 6));
        LinearLayout row = Ui.row(c);
        row.addView(Ui.tv(c, "⌕", 16, Ui.muted(c), false));
        EditText e = new EditText(c);
        e.setHint("搜索记录内容 / 代码");
        e.setHintTextColor(Ui.muted(c));
        e.setTextColor(Ui.text(c));
        e.setTextSize(Tokens.FS_BODY);
        e.setSingleLine(true);
        e.setBackground(null);
        e.setPadding(Ui.dp(c, 8), Ui.dp(c, 6), 0, Ui.dp(c, 6));
        e.setText(q);
        e.setOnEditorActionListener((v, a, ev) -> { q = e.getText().toString().trim(); limit = 40; load(); return true; });
        row.addView(e, new LinearLayout.LayoutParams(0, -2, 1f));
        TextView go = Ui.tv(c, "搜索", Tokens.FS_SUB, Ui.text(c), true);
        go.setPadding(Ui.dp(c, 8), Ui.dp(c, 6), 0, Ui.dp(c, 6));
        go.setOnClickListener(v -> { q = e.getText().toString().trim(); limit = 40; load(); });
        row.addView(go);
        card.addView(row);
        return card;
    }

    private View tagBar() {
        LinearLayout wrap = Ui.column(c);
        HorizontalScrollView hs = new HorizontalScrollView(c);
        hs.setHorizontalScrollBarEnabled(false);
        LinearLayout strip = Ui.row(c);
        LinearLayout.LayoutParams slp = Ui.lp(-2, -2);
        slp.bottomMargin = Ui.dp(c, 10);
        strip.setLayoutParams(slp);
        TextView all = Ui.pill(c, "全部", tag.isEmpty());
        all.setOnClickListener(v -> { tag = ""; renderSafe(); });
        strip.addView(all);
        JSONArray tags = notes.optJSONArray("tags");
        if (tags != null) {
            for (int i = 0; i < tags.length(); i++) {
                final String name = tags.optString(i);
                if (TextUtils.isEmpty(name)) continue;
                TextView t = Ui.pill(c, name, tag.equals(name));
                t.setOnClickListener(v -> { tag = name; renderSafe(); });
                strip.addView(t);
            }
        }
        hs.addView(strip);
        wrap.addView(hs);
        return wrap;
    }

    private View noteCard(final JSONObject o) {
        LinearLayout card = Ui.cardView(c);
        LinearLayout meta = Ui.row(c);
        JSONArray tags = o.optJSONArray("tags");
        if (o.optInt("pinned", 0) == 1) {
            TextView pin = Ui.mini(c, "置顶");
            pin.setTextColor(Color.BLACK);
            pin.setBackground(Ui.round(c, 0xFFF5F5F7, 6));
            pin.setPadding(Ui.dp(c, 6), Ui.dp(c, 2), Ui.dp(c, 6), Ui.dp(c, 2));
            LinearLayout.LayoutParams plp = Ui.lp(-2, -2);
            plp.rightMargin = Ui.dp(c, 6);
            meta.addView(pin, plp);
        }
        if (tags != null && tags.length() > 0) {
            TextView t0 = Ui.mini(c, tags.optString(0));
            t0.setTextColor(Ui.muted(c));
            t0.setBackground(Ui.round(c, Ui.dark(c) ? 0x14FFFFFF : 0x0F000000, 6));
            t0.setPadding(Ui.dp(c, 6), Ui.dp(c, 2), Ui.dp(c, 6), Ui.dp(c, 2));
            meta.addView(t0);
        }
        meta.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
        meta.addView(Ui.mini(c, Fmt.md(o.optString("created_at")) + " " + Fmt.hhmm(o.optString("created_at"))));
        card.addView(meta);

        TextView content = Ui.tv(c, o.optString("content", ""), Tokens.FS_BODY, Ui.text(c), false);
        content.setLineSpacing(Ui.dp(c, 3), 1f);
        content.setMaxLines(6);
        content.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams clp = Ui.lp(-1, -2);
        clp.topMargin = Ui.dp(c, 8);
        content.setLayoutParams(clp);
        card.addView(content);

        String code = o.optString("stock_code", "");
        if (!TextUtils.isEmpty(code) && !"None".equals(code)) {
            TextView ct = Ui.mini(c, "关联 " + code);
            LinearLayout.LayoutParams klp = Ui.lp(-2, -2);
            klp.topMargin = Ui.dp(c, 6);
            ct.setLayoutParams(klp);
            card.addView(ct);
        }

        card.setOnClickListener(v -> openEditor(o));
        card.setOnLongClickListener(v -> { confirmDelete(o); return true; });
        return card;
    }

    private void openEditor(final JSONObject note) {
        final boolean edit = note != null;
        LinearLayout form = Ui.column(c);
        final EditText content = Sheet.field(c, form, "内容", "记点什么", edit ? note.optString("content") : "", true);
        final EditText tags = Sheet.field(c, form, "标签", "用逗号分隔，可空", edit ? joinTags(note.optJSONArray("tags")) : "", false);
        final EditText code = Sheet.field(c, form, "关联代码", "如 600519，可空",
                edit ? note.optString("stock_code") : "", false);

        final boolean[] pinned = {edit && note.optInt("pinned", 0) == 1};
        TextView pin = Ui.tv(c, (pinned[0] ? "✓ " : "") + "置顶这条", Tokens.FS_SUB,
                pinned[0] ? Ui.text(c) : Ui.muted(c), pinned[0]);
        pin.setPadding(0, Ui.dp(c, 4), 0, Ui.dp(c, 6));
        pin.setOnClickListener(v -> {
            pinned[0] = !pinned[0];
            pin.setText((pinned[0] ? "✓ " : "") + "置顶这条");
            pin.setTextColor(pinned[0] ? Ui.text(c) : Ui.muted(c));
        });
        form.addView(pin);

        if (edit) {
            TextView del = Ui.tv(c, "删除这条记录", Tokens.FS_SUB, Tokens.UP, false);
            del.setPadding(0, Ui.dp(c, 14), 0, Ui.dp(c, 2));
            del.setOnClickListener(v -> confirmDelete(note));
            form.addView(del);
        }

        Sheet.show(c, edit ? "编辑记录" : "写一条记录", null, form, "保存", () -> {
            String txt = content.getText().toString().trim();
            if (txt.isEmpty()) { Toastx.show(c, "内容不能为空"); return; }
            JSONObject b = new JSONObject();
            try {
                b.put("content", txt);
                JSONArray arr = new JSONArray();
                for (String s : tags.getText().toString().split("[,，\\s]+")) {
                    if (!s.trim().isEmpty()) arr.put(s.trim());
                }
                b.put("tags", arr);
                String cd = code.getText().toString().trim();
                b.put("stock_code", cd.isEmpty() ? JSONObject.NULL : cd);
                b.put("pinned", pinned[0] ? 1 : 0);
            } catch (Exception ignored) { }
            Net.Cb cb = new Net.Cb() {
                @Override public void ok(JSONObject o) {
                    Toastx.show(c, edit ? "已保存" : "已记录");
                    notes = null;
                    load();
                }
                @Override public void fail(String m) { Toastx.show(c, "保存失败：" + m); }
            };
            if (edit) Net.patch(c, "/api/v1/notes/" + note.optInt("id"), b, cb);
            else Net.post(c, "/api/v1/notes", b, cb);
        });
    }

    private View composerWrap;
    private EditText composerText;

    /** 底部直记输入条：对应 web 记录页的 composer（写一句就能入库，不必开弹层）。 */
    private View composerCard() {
        LinearLayout card = Ui.cardView(c);
        composerText = new EditText(c);
        composerText.setHint("想到什么就写下来…");
        composerText.setHintTextColor(Ui.muted(c));
        composerText.setTextColor(Ui.text(c));
        composerText.setTextSize(Tokens.FS_BODY);
        composerText.setBackground(null);
        composerText.setMinLines(2);
        composerText.setGravity(Gravity.TOP | Gravity.START);
        composerText.setPadding(0, 0, 0, Ui.dp(c, 6));
        card.addView(composerText, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout row = Ui.row(c);
        row.addView(Ui.mini(c, "写完点「记录」直接入库"), new LinearLayout.LayoutParams(0, -2, 1f));
        TextView send = Ui.pill(c, "记录", true);
        send.setOnClickListener(v -> submitComposer());
        row.addView(send);
        card.addView(row);
        return card;
    }

    private void submitComposer() {
        if (composerText == null) return;
        final String txt = composerText.getText().toString().trim();
        if (txt.isEmpty()) { Toastx.show(c, "先写点什么"); return; }
        JSONObject b = new JSONObject();
        try {
            b.put("content", txt);
            b.put("tags", new JSONArray());
            b.put("pinned", 0);
        } catch (Exception ignored) { }
        Net.post(c, "/api/v1/notes", b, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                Toastx.show(c, "已记录");
                if (composerText != null) composerText.setText("");
                notes = null;
                load();
            }
            @Override public void fail(String m) { Toastx.show(c, "记录失败：" + m); }
        });
    }

    private String joinTags(JSONArray tags) {
        if (tags == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < tags.length(); i++) sb.append(i == 0 ? "" : ",").append(tags.optString(i));
        return sb.toString();
    }

    private void confirmDelete(final JSONObject note) {
        new android.app.AlertDialog.Builder(c)
                .setTitle("删除这条记录？")
                .setPositiveButton("删除", (d, w) -> Net.del(c, "/api/v1/notes/" + note.optInt("id"), new Net.Cb() {
                    @Override public void ok(JSONObject o) { Toastx.show(c, "已删除"); notes = null; load(); }
                    @Override public void fail(String m) { Toastx.show(c, "删除失败：" + m); }
                }))
                .setNegativeButton("取消", null)
                .show();
    }

    @Override
    void load() {
        if (loading) return;
        loading = true;
        err = null;
        renderSafe();
        String path = "/api/v1/notes";
        if (!q.isEmpty()) path += "?q=" + URLEncoder.encode(q);
        Net.get(c, path, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                loading = false;
                notes = o;
                Store.setSnap(c, "notes", o.toString());
                renderSafe();
            }
            @Override public void fail(String m) {
                loading = false;
                String snap = Store.snap(c, "notes");
                if (!snap.isEmpty()) {
                    try { notes = new JSONObject(snap); renderSafe(); setState("离线快照 · " + m); return; } catch (Exception ignored) { }
                }
                err = m;
                renderSafe();
            }
        });
    }
}
