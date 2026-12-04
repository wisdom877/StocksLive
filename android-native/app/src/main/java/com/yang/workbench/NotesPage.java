package com.yang.workbench;

import android.text.Editable;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** 记录：笔记流 + 本地搜索 + 深浅色切换（/api/v1/notes）。 */
public class NotesPage extends Page {

    private JSONObject notes;
    private boolean loading;
    private String err;
    private String q = "";

    NotesPage(android.app.Activity a) { super(a); }

    @Override String title() { return "记录"; }

    @Override
    View headerAction() {
        return actionBtn(Ui.dark(c) ? "浅色" : "深色", v -> {
            Store.setDark(c, !Ui.dark(c));
            a.recreate();
        });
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

        // 搜索
        EditText search = new EditText(c);
        search.setHint("搜索记录");
        search.setHintTextColor(0xFF5A5A5E);
        search.setTextColor(Ui.text(c));
        search.setTextSize(Tokens.FS_BODY);
        search.setSingleLine(true);
        search.setBackground(Ui.round(c, Ui.dark(c) ? 0xFF1C1C1E : 0xFFFFFFFF, 12));
        int p = Ui.dp(c, 14);
        search.setPadding(p, Ui.dp(c, 10), p, Ui.dp(c, 10));
        search.setText(q);
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a1, int c1, int c2) { }
            @Override public void onTextChanged(CharSequence s, int a1, int c1, int c2) { }
            @Override public void afterTextChanged(Editable s) { q = s.toString().trim(); render(); }
        });
        LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
        slp.bottomMargin = Ui.dp(c, 12);
        search.setLayoutParams(slp);
        body.addView(search);

        JSONArray items = notes.optJSONArray("items");
        List<JSONObject> list = new ArrayList<>();
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.optJSONObject(i);
                if (o == null) continue;
                if (o.optInt("deleted", 0) == 1) continue;
                String content = o.optString("content", "");
                if (!q.isEmpty() && !content.contains(q)) continue;
                list.add(o);
            }
        }
        setState(list.size() + " 条记录" + (q.isEmpty() ? "" : " · 含「" + q + "」"));

        if (list.isEmpty()) { addEmpty("没有匹配的记录"); return; }

        for (int i = 0; i < Math.min(list.size(), 80); i++) {
            JSONObject o = list.get(i);
            LinearLayout card = Ui.cardView(c);
            LinearLayout meta = Ui.row(c);
            JSONArray tags = o.optJSONArray("tags");
            if (tags != null && tags.length() > 0) {
                TextView t0 = Ui.mini(c, tags.optString(0));
                t0.setTextColor(0xFFB0B0B6);
                t0.setBackground(Ui.round(c, 0x14FFFFFF, 6));
                t0.setPadding(Ui.dp(c, 6), Ui.dp(c, 2), Ui.dp(c, 6), Ui.dp(c, 2));
                meta.addView(t0);
            }
            meta.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
            meta.addView(Ui.mini(c, Fmt.md(o.optString("created_at")) + " " + Fmt.hhmm(o.optString("created_at"))));
            card.addView(meta);
            TextView content = Ui.tv(c, o.optString("content", ""), Tokens.FS_BODY, Ui.text(c), false);
            content.setLineSpacing(Ui.dp(c, 3), 1f);
            LinearLayout.LayoutParams clp = Ui.lp(-1, -2);
            clp.topMargin = Ui.dp(c, 8);
            content.setLayoutParams(clp);
            card.addView(content);
            String code = o.optString("stock_code", "");
            if (!TextUtils.isEmpty(code)) {
                TextView codeTv = Ui.mini(c, code);
                LinearLayout.LayoutParams klp = Ui.lp(-2, -2);
                klp.topMargin = Ui.dp(c, 6);
                codeTv.setLayoutParams(klp);
                card.addView(codeTv);
            }
            body.addView(card);
        }
    }

    @Override
    void load() {
        if (loading) return;
        loading = true;
        err = null;
        render();
        Net.get(c, "/api/v1/notes", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                loading = false;
                notes = o;
                Store.setSnap(c, "notes", o.toString());
                render();
            }
            @Override public void fail(String m) {
                loading = false;
                String snap = Store.snap(c, "notes");
                if (!snap.isEmpty()) {
                    try { notes = new JSONObject(snap); render(); setState("离线快照 · " + m); return; } catch (Exception ignored) { }
                }
                err = m;
                render();
            }
        });
    }
}
