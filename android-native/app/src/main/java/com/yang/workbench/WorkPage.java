package com.yang.workbench;

import android.graphics.Color;
import android.graphics.Typeface;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** 工作：今日日程（勾选/新建/删除）、班表、专注、待机入口。全部写回服务端。 */
public class WorkPage extends Page {

    private JSONObject work;
    private boolean loading;
    private String err;
    private EditText input;

    WorkPage(android.app.Activity a) { super(a); }

    @Override String title() { return "工作"; }

    @Override
    View headerAction() {
        return actionBtn("待机", v -> {
            if (c instanceof MainActivity) ((MainActivity) c).openStandby();
        });
    }

    @Override
    void render() {
        clearBody();
        if (work == null) {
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

        String today = work.optString("today", "");
        JSONArray tasks = work.optJSONArray("tasks");
        int open = 0, done = 0;
        if (tasks != null) {
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                if (t.optInt("done", 0) == 1) done++; else open++;
            }
        }

        // 日期头
        LinearLayout head = Ui.row(c);
        TextView d = Ui.tv(c, Fmt.dateCn(), Tokens.FS_SUB, Ui.muted(c), false);
        head.addView(d, new LinearLayout.LayoutParams(0, -2, 1f));
        head.addView(Ui.mini(c, "待办 " + open + " · 已完成 " + done));
        LinearLayout.LayoutParams hlp = Ui.lp(-1, -2);
        hlp.bottomMargin = Ui.dp(c, 10);
        head.setLayoutParams(hlp);
        body.addView(head);

        // 日程卡
        LinearLayout card = Ui.cardView(c);
        LinearLayout ct = Ui.row(c);
        ct.addView(Ui.head(c, "日程"), new LinearLayout.LayoutParams(0, -2, 1f));
        ct.addView(Ui.mini(c, today));
        card.addView(ct);

        if (tasks == null || tasks.length() == 0) {
            TextView empty = Ui.sub(c, "今天还没有安排");
            empty.setPadding(0, Ui.dp(c, 14), 0, Ui.dp(c, 6));
            card.addView(empty);
        } else {
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                card.addView(taskRow(t));
            }
        }

        // 新建行
        LinearLayout add = Ui.row(c);
        LinearLayout.LayoutParams alp = Ui.lp(-1, -2);
        alp.topMargin = Ui.dp(c, 10);
        add.setLayoutParams(alp);
        input = new EditText(c);
        input.setHint("回车新建一条日程，写回工作台");
        input.setHintTextColor(0xFF5A5A5E);
        input.setTextColor(Ui.text(c));
        input.setTextSize(Tokens.FS_BODY);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT);
        input.setBackground(Ui.round(c, Ui.dark(c) ? 0xFF26262A : 0xFFEDEDF0, 10));
        int ip = Ui.dp(c, 12);
        input.setPadding(ip, Ui.dp(c, 10), ip, Ui.dp(c, 10));
        input.setOnEditorActionListener((v, actionId, ev) -> { submitTask(); return true; });
        add.addView(input, new LinearLayout.LayoutParams(0, -2, 1f));
        TextView btn = Ui.tv(c, "添加", Tokens.FS_SUB, Color.BLACK, true);
        btn.setGravity(Gravity.CENTER);
        btn.setBackground(Ui.ripple(c, Ui.round(c, 0xFFF5F5F7, 10)));
        LinearLayout.LayoutParams blp = Ui.lp(Ui.dp(c, 64), Ui.dp(c, 42));
        blp.leftMargin = Ui.dp(c, 8);
        btn.setLayoutParams(blp);
        btn.setOnClickListener(v -> submitTask());
        add.addView(btn);
        card.addView(add);
        body.addView(card);

        // 班表
        JSONObject shift = work.optJSONObject("shift");
        JSONObject todayShift = shift == null ? null : shift.optJSONObject("today");
        LinearLayout sc = Ui.cardView(c);
        sc.addView(Ui.head(c, "班表"));
        if (todayShift != null) {
            LinearLayout r = Ui.row(c);
            LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
            rlp.topMargin = Ui.dp(c, 8);
            r.setLayoutParams(rlp);
            r.addView(Ui.body(c, todayShift.optString("name", "")));
            r.addView(new View(c), new LinearLayout.LayoutParams(0, 1, 1f));
            r.addView(Ui.sub(c, todayShift.optString("start", "") + "–" + todayShift.optString("end", "")));
            sc.addView(r);
        } else {
            TextView t = Ui.sub(c, "今天未排班");
            t.setPadding(0, Ui.dp(c, 8), 0, 0);
            sc.addView(t);
        }
        body.addView(sc);

        // 专注
        JSONObject focus = work.optJSONObject("focus");
        JSONArray modes = focus == null ? null : focus.optJSONArray("modes");
        if (modes != null && modes.length() > 0) {
            LinearLayout fc = Ui.cardView(c);
            LinearLayout ft = Ui.row(c);
            ft.addView(Ui.head(c, "专注"), new LinearLayout.LayoutParams(0, -2, 1f));
            ft.addView(Ui.mini(c, modes.length() + " 个模式"));
            fc.addView(ft);
            for (int i = 0; i < Math.min(3, modes.length()); i++) {
                JSONObject m = modes.optJSONObject(i);
                if (m == null) continue;
                LinearLayout r = Ui.row(c);
                LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
                rlp.topMargin = Ui.dp(c, 8);
                r.setLayoutParams(rlp);
                r.addView(Ui.body(c, m.optString("name")), new LinearLayout.LayoutParams(0, -2, 1f));
                JSONArray steps = m.optJSONArray("steps");
                r.addView(Ui.mini(c, (steps == null ? 0 : steps.length()) + " 步"));
                fc.addView(r);
            }
            body.addView(fc);
        }
        setState("");
    }

    private View taskRow(final JSONObject t) {
        LinearLayout r = Ui.row(c);
        r.setPadding(0, Ui.dp(c, 9), 0, Ui.dp(c, 9));
        boolean done = t.optInt("done", 0) == 1;
        String due = t.optString("due_at", "");
        boolean overdue = !done && !due.isEmpty() && due.compareTo(new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm",
                java.util.Locale.CHINA).format(new java.util.Date())) < 0;

        TextView dot = Ui.tv(c, done ? "✓" : "", 12, done ? Tokens.OK : 0x00000000, true);
        dot.setGravity(Gravity.CENTER);
        dot.setBackground(Ui.roundStroke(c, done ? 0x1A7EE0A1 : 0, 999,
                done ? Tokens.OK : 0xFF3A3A3E, 1f));
        LinearLayout.LayoutParams dlp = Ui.lp(Ui.dp(c, 22), Ui.dp(c, 22));
        dlp.rightMargin = Ui.dp(c, 12);
        dot.setLayoutParams(dlp);
        r.addView(dot);

        LinearLayout mid = Ui.column(c);
        TextView title = Ui.tv(c, t.optString("title"), Tokens.FS_BODY,
                done ? Ui.muted(c) : (overdue ? Tokens.UP : Ui.text(c)), done);
        mid.addView(title);
        String note = t.optString("note", "");
        if (!TextUtils.isEmpty(note)) {
            TextView n = Ui.mini(c, note);
            n.setMaxLines(1);
            n.setEllipsize(TextUtils.TruncateAt.END);
            mid.addView(n);
        }
        r.addView(mid, new LinearLayout.LayoutParams(0, -2, 1f));

        if (!due.isEmpty()) {
            TextView dt = Ui.mini(c, Fmt.md(due) + " " + Fmt.hhmm(due));
            dt.setTextColor(overdue ? Tokens.UP : Ui.muted(c));
            r.addView(dt);
        }

        r.setOnClickListener(v -> toggleDone(t));
        r.setOnLongClickListener(v -> { confirmDelete(t); return true; });
        return r;
    }

    private void toggleDone(JSONObject t) {
        int done = t.optInt("done", 0) == 1 ? 0 : 1;
        JSONObject bodyJ = new JSONObject();
        try { bodyJ.put("done", done); } catch (Exception ignored) { }
        setState(done == 1 ? "已勾选，写回中…" : "取消勾选…");
        Net.patch(c, "/api/v1/work/tasks/" + t.optInt("id"), bodyJ, new Net.Cb() {
            @Override public void ok(JSONObject o) { work = null; load(); }
            @Override public void fail(String m) { setState("写回失败：" + m); }
        });
    }

    private void confirmDelete(JSONObject t) {
        new android.app.AlertDialog.Builder(c)
                .setTitle("删除这条日程？")
                .setMessage(t.optString("title"))
                .setPositiveButton("删除", (d, w) -> Net.del(c, "/api/v1/work/tasks/" + t.optInt("id"), new Net.Cb() {
                    @Override public void ok(JSONObject o) { work = null; load(); }
                    @Override public void fail(String m) { setState("删除失败：" + m); }
                }))
                .setNegativeButton("取消", null)
                .show();
    }

    private void submitTask() {
        String s = input.getText().toString().trim();
        if (s.isEmpty()) return;
        JSONObject b = new JSONObject();
        JSONArray types = work.optJSONArray("types");
        int typeId = 0;
        if (types != null && types.length() > 0) {
            JSONObject t0 = types.optJSONObject(0);
            if (t0 != null) typeId = t0.optInt("id", 0);
        }
        try {
            b.put("title", s);
            b.put("type_id", typeId);
            b.put("note", "");
            b.put("due_at", "");
        } catch (Exception ignored) { }
        input.setText("");
        setState("写回中…");
        Net.post(c, "/api/v1/work/tasks", b, new Net.Cb() {
            @Override public void ok(JSONObject o) { work = null; load(); }
            @Override public void fail(String m) { setState("新建失败：" + m); }
        });
    }

    @Override
    void load() {
        if (loading) return;
        loading = true;
        err = null;
        render();
        Net.get(c, "/api/v1/work", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                loading = false;
                work = o;
                Store.setSnap(c, "work", o.toString());
                render();
                Alarm.reschedule(c);
            }
            @Override public void fail(String m) {
                loading = false;
                err = m;
                render();
            }
        });
    }
}
