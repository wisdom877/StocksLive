package com.yang.workbench;

import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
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

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 工作页（对应 web app-work.js 的主干）：
 * 月历选日 → 当天日程（类型筛选 / 勾选 / 新建 / 编辑 / 删除）→ 班次（轮转 + 下一班 + 手动调班）
 * → 专注（模式、步骤勾选、计时、记录）。
 */
public class WorkPage extends Page {

    private JSONObject work;                 // /api/v1/work
    private JSONArray dayTasks;              // /api/v1/work/day?day=
    private final Set<String> doneSteps = new HashSet<>();   // "modeId:stepIdx"
    private String selectedDay = ShiftRule.todayBj();
    private int calY, calM;
    private int typeFilter = 0;
    private int focusModeId = 0;
    private String wkSeg = "sch";   // sch 安排 | focus 专注 | shift 班表（对应 web 的 wk-seg）
    private String best7 = "";   // 近 7 天汇总：专注 / 任务 / 值班

    private boolean loading, dayLoading;
    private String err;
    private TextView timerView;
    private long focusStartMs = 0L;
    private int focusRunId = 0;
    private int focusRunMode = 0;
    private final Handler tick = new Handler(Looper.getMainLooper());

    WorkPage(android.app.Activity a) {
        super(a);
        String[] ymd = selectedDay.split("-");
        calY = Integer.parseInt(ymd[0]);
        calM = Integer.parseInt(ymd[1]);
    }

    @Override String title() { return "工作"; }

    @Override
    View headerAction() {
        LinearLayout row = Ui.row(c);
        TextView set = actionBtn("设置", v -> c.startActivity(new android.content.Intent(c, SettingsActivity.class)));
        TextView st = actionBtn("待机", v -> {
            if (c instanceof MainActivity) ((MainActivity) c).openStandby();
        });
        LinearLayout.LayoutParams setLp = new LinearLayout.LayoutParams(-2, -2);
        setLp.rightMargin = Ui.dp(c, 8);
        set.setLayoutParams(setLp);
        row.addView(set);
        row.addView(st);
        return row;
    }

    // ---------------- 渲染 ----------------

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
        body.addView(wkSegRow());
        if (wkSeg.equals("focus")) {
            body.addView(weekStrip());
            body.addView(focusCard());
            setState(dayLoading ? "读取 " + selectedDay + " …" : "");
            return;
        }
        body.addView(weekStrip());
        body.addView(calCard());
        if (wkSeg.equals("shift")) {
            body.addView(shiftCard());
        } else {
            body.addView(dayHead());
            body.addView(typeBar());
            body.addView(taskCard());
        }
        setState(dayLoading ? "读取 " + selectedDay + " …" : "");
        setState(dayLoading ? "读取 " + selectedDay + " …" : "");
    }

    /** 近 7 天一行汇总（原「复盘/总览」的正文形态，不单独开页）。 */
    private View weekStrip() {
        if (best7.isEmpty()) return new View(c);
        TextView t = Ui.mini(c, best7);
        t.setPadding(Ui.dp(c, 2), 0, 0, Ui.dp(c, 10));
        return t;
    }

    private void loadWeek() {
        String start = ShiftRule.addDays(ShiftRule.todayBj(), -6);
        Net.get(c, "/api/v1/work/overview?start=" + start + "&end=" + ShiftRule.todayBj(), new Net.Cb() {
            @Override public void ok(JSONObject o) {
                JSONObject days = o.optJSONObject("days");
                if (days == null) return;
                int focusMin = 0, done = 0, all = 0, shiftMin = 0;
                java.util.Iterator<String> it = days.keys();
                while (it.hasNext()) {
                    JSONObject d = days.optJSONObject(it.next());
                    if (d == null) continue;
                    focusMin += d.optInt("focus_min", 0);
                    done += d.optInt("task_done", 0);
                    all += d.optInt("task_all", 0);
                    shiftMin += d.optInt("shift_min", 0);
                }
                best7 = "近7天 · 专注 " + (focusMin / 60) + "h" + (focusMin % 60) + "m · 任务 "
                        + done + "/" + all + " · 值班 " + (shiftMin / 60) + "h";
                renderSafe();
            }
            @Override public void fail(String m) { }
        });
    }

    /** 安排 / 专注 / 班表：与 web 的 wk-seg 同序，避免把三块堆成一页、满是分区标题。 */
    private View wkSegRow() {
        LinearLayout row = Ui.row(c);
        LinearLayout.LayoutParams lp = Ui.lp(-1, -2);
        lp.bottomMargin = Ui.dp(c, 10);
        row.setLayoutParams(lp);
        String[][] segs = {{"sch", "安排"}, {"focus", "专注"}, {"shift", "班表"}};
        for (String[] sg : segs) {
            final String key = sg[0];
            boolean on = wkSeg.equals(key);
            TextView t = Ui.tv(c, sg[1], Tokens.FS_SUB, on ? (Ui.dark(c) ? Color.BLACK : Color.WHITE) : Ui.text(c), on);
            t.setGravity(Gravity.CENTER);
            t.setMinHeight(Ui.dp(c, 34));
            t.setBackground(on ? Ui.round(c, Ui.dark(c) ? 0xFFF5F5F7 : 0xFF1D1D1F, 999)
                    : Ui.roundStroke(c, 0, 999, Ui.line(c), 0.5f));
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(0, Ui.dp(c, 34), 1f);
            tlp.rightMargin = Ui.dp(c, 6);
            t.setLayoutParams(tlp);
            t.setOnClickListener(v -> { wkSeg = key; renderSafe(); });
            row.addView(t);
        }
        return row;
    }

    private View dayHead() {
        LinearLayout head = Ui.row(c);
        boolean isToday = selectedDay.equals(ShiftRule.todayBj());
        String label = isToday ? "今天 · " + Fmt.dateCn()
                : selectedDay + " · " + ShiftRule.weekCn(selectedDay);
        TextView d = Ui.tv(c, label, Tokens.FS_SUB, Ui.muted(c), false);
        head.addView(d, new LinearLayout.LayoutParams(0, -2, 1f));

        int open = 0, done = 0;
        JSONArray tasks = dayTasks == null ? work.optJSONArray("tasks") : dayTasks;
        if (tasks != null) {
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                if (t.optInt("done", 0) == 1) done++; else open++;
            }
        }
        head.addView(Ui.mini(c, "待办 " + open + " · 完成 " + done));
        if (!isToday) {
            TextView back = Ui.tv(c, "回今天", Tokens.FS_MINI, Ui.text(c), true);
            back.setPadding(Ui.dp(c, 10), Ui.dp(c, 4), 0, Ui.dp(c, 4));
            back.setOnClickListener(v -> { selectedDay = ShiftRule.todayBj(); resetCal(); dayTasks = null; load(); });
            head.addView(back);
        }
        Ui.marginBottom(c, head, 10);
        return head;
    }

    private void resetCal() {
        String[] ymd = selectedDay.split("-");
        calY = Integer.parseInt(ymd[0]);
        calM = Integer.parseInt(ymd[1]);
    }

    private View calCard() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout bar = Ui.row(c);
        TextView prev = Ui.tv(c, "‹", 20, Ui.text(c), false);
        prev.setPadding(Ui.dp(c, 8), 0, Ui.dp(c, 12), 0);
        prev.setOnClickListener(v -> { calM--; if (calM < 1) { calM = 12; calY--; } renderSafe(); });
        TextView next = Ui.tv(c, "›", 20, Ui.text(c), false);
        next.setPadding(Ui.dp(c, 12), 0, Ui.dp(c, 8), 0);
        next.setOnClickListener(v -> { calM++; if (calM > 12) { calM = 1; calY++; } renderSafe(); });
        bar.addView(prev);
        bar.addView(Ui.body(c, calY + " 年 " + calM + " 月"), new LinearLayout.LayoutParams(0, -2, 1f));
        bar.addView(next);
        card.addView(bar);

        MonthCal cal = new MonthCal(c);
        cal.setMonth(calY, calM);
        cal.setSelected(selectedDay);
        cal.setMarks(marks());
        cal.setPickListener(day -> {
            selectedDay = day;
            dayTasks = null;
            resetCal();
            load();
        });
        LinearLayout.LayoutParams clp = Ui.lp(-1, -2);
        clp.topMargin = Ui.dp(c, 4);
        cal.setLayoutParams(clp);
        card.addView(cal);
        return card;
    }

    /** 月历上的点：有日程 → 蓝色；当天有班 → 琥珀。 */
    private Map<String, Integer> marks() {
        Map<String, Integer> m = new HashMap<>();
        int[] pat = pattern();
        if (pat.length > 0) {
            for (int d = 1; d <= 31; d++) {
                String k = MonthCal.key(calY, calM, d);
                if (ShiftRule.typeIdOn(pat, rosterStart(), rosterEnd(), overrides(), k) > 0) m.put(k, Tokens.NOTE);
            }
        }
        JSONArray tasks = work == null ? null : work.optJSONArray("tasks");
        if (tasks != null) {
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                String due = t.optString("due_at", "");
                if (due.length() >= 10) m.put(due.substring(0, 10), 0xFF4C8DFF);
            }
        }
        return m;
    }

    // ---- 班表数据适配：JSON → 轮转原始量（规则本身在 ShiftRule，可单测）----
    private JSONObject shiftObj() { return work == null ? null : work.optJSONObject("shift"); }

    private int[] pattern() {
        JSONObject shift = shiftObj();
        JSONArray rosters = shift == null ? null : shift.optJSONArray("rosters");
        JSONObject r = rosters == null || rosters.length() == 0 ? null : rosters.optJSONObject(0);
        JSONArray pat = r == null ? null : r.optJSONArray("pattern");
        if (pat == null) return new int[0];
        int[] out = new int[pat.length()];
        for (int i = 0; i < pat.length(); i++) out[i] = pat.optInt(i, 0);
        return out;
    }

    private String rosterStart() {
        JSONObject shift = shiftObj();
        JSONArray rosters = shift == null ? null : shift.optJSONArray("rosters");
        JSONObject r = rosters == null || rosters.length() == 0 ? null : rosters.optJSONObject(0);
        if (r == null) return "";
        String s = r.optString("start_date", "");
        return s.isEmpty() || "null".equals(s) ? r.optString("effective_from", "") : s;
    }

    private String rosterEnd() {
        JSONObject shift = shiftObj();
        JSONArray rosters = shift == null ? null : shift.optJSONArray("rosters");
        JSONObject r = rosters == null || rosters.length() == 0 ? null : rosters.optJSONObject(0);
        if (r == null) return "";
        String s = r.optString("end_date", "");
        return "null".equals(s) ? "" : s;
    }

    private Map<String, Integer> overrides() {
        Map<String, Integer> m = new HashMap<>();
        JSONObject shift = shiftObj();
        JSONObject ov = shift == null ? null : shift.optJSONObject("overrides");
        if (ov != null) {
            java.util.Iterator<String> it = ov.keys();
            while (it.hasNext()) {
                String k = it.next();
                m.put(k, ov.optInt(k, 0));
            }
        }
        return m;
    }

    private JSONArray shiftTypes() {
        JSONObject shift = shiftObj();
        return shift == null ? null : shift.optJSONArray("types");
    }

    private String rosterName() {
        JSONObject shift = shiftObj();
        JSONArray rosters = shift == null ? null : shift.optJSONArray("rosters");
        JSONObject r = rosters == null || rosters.length() == 0 ? null : rosters.optJSONObject(0);
        return r == null ? "" : r.optString("name", "");
    }

    private JSONObject typeOf(int id) {
        if (id <= 0) return null;
        JSONArray types = shiftTypes();
        if (types == null) return null;
        for (int i = 0; i < types.length(); i++) {
            JSONObject t = types.optJSONObject(i);
            if (t != null && t.optInt("id") == id) return t;
        }
        return null;
    }

    private View typeBar() {
        LinearLayout card = Ui.cardView(c);
        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "日程"), new LinearLayout.LayoutParams(0, -2, 1f));
        TextView add = Ui.tv(c, "＋ 新建", Tokens.FS_SUB, Ui.text(c), true);
        add.setPadding(Ui.dp(c, 8), Ui.dp(c, 4), 0, Ui.dp(c, 4));
        add.setOnClickListener(v -> openTaskEditor(null));
        head.addView(add);
        card.addView(head);

        HorizontalScrollView hs = new HorizontalScrollView(c);
        hs.setHorizontalScrollBarEnabled(false);
        LinearLayout strip = Ui.row(c);
        LinearLayout.LayoutParams slp = Ui.lp(-2, -2);
        slp.topMargin = Ui.dp(c, 10);
        strip.setLayoutParams(slp);
        strip.addView(typeChip("全部", 0));
        JSONArray types = work.optJSONArray("types");
        if (types != null) {
            for (int i = 0; i < types.length(); i++) {
                JSONObject t = types.optJSONObject(i);
                if (t == null) continue;
                strip.addView(typeChip(t.optString("name"), t.optInt("id")));
            }
        }
        hs.addView(strip);
        card.addView(hs);
        return card;
    }

    private TextView typeChip(String name, int id) {
        boolean on = typeFilter == id;
        TextView t = Ui.pill(c, name, on);
        t.setOnClickListener(v -> { typeFilter = id; renderSafe(); });
        return t;
    }

    private View taskCard() {
        LinearLayout card = Ui.cardView(c);
        if (dayTasks == null) {
            card.addView(Ui.sub(c, dayLoading ? "加载中…" : "还没有这一天数据"));
            return card;
        }
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < dayTasks.length(); i++) {
            JSONObject t = dayTasks.optJSONObject(i);
            if (t == null) continue;
            if (typeFilter == 0 || t.optInt("type_id", 0) == typeFilter) rows.add(t);
        }
        if (rows.isEmpty()) {
            TextView e = Ui.sub(c, typeFilter == 0 ? "这一天还没有日程" : "该类型下没有日程");
            e.setPadding(0, Ui.dp(c, 12), 0, Ui.dp(c, 8));
            card.addView(e);
            return card;
        }
        for (int i = 0; i < rows.size(); i++) {
            card.addView(taskRow(rows.get(i)));
            if (i < rows.size() - 1) card.addView(Ui.hDivider(c));
        }
        return card;
    }

    private View taskRow(final JSONObject t) {
        LinearLayout r = Ui.row(c);
        r.setPadding(0, Ui.dp(c, 9), 0, Ui.dp(c, 9));
        boolean done = t.optInt("done", 0) == 1;
        String due = t.optString("due_at", "");
        boolean overdue = !done && !due.isEmpty() && due.compareTo(nowMinute()) < 0;

        TextView dot = Ui.tv(c, done ? "✓" : "", 12, 0xFFFFFFFF, true);
        dot.setGravity(Gravity.CENTER);
        dot.setBackground(Ui.roundStroke(c, done ? Tokens.OK : 0, 999,
                done ? Tokens.OK : (Ui.dark(c) ? 0xFF3A3A3E : 0xFFC7C7CC), 1.2f));
        LinearLayout.LayoutParams dlp = Ui.lp(Ui.dp(c, 22), Ui.dp(c, 22));
        dlp.rightMargin = Ui.dp(c, 12);
        dot.setLayoutParams(dlp);
        dot.setOnClickListener(v -> toggleDone(t));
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

        if (!TextUtils.isEmpty(due)) {
            TextView dt = Ui.num(c, due.length() >= 16 ? due.substring(11, 16) : due, Tokens.FS_SUB,
                    overdue ? Tokens.UP : Ui.muted(c), false);
            r.addView(dt);
        }
        r.setOnClickListener(v -> openTaskEditor(t));
        r.setOnLongClickListener(v -> { confirmDelete(t); return true; });
        return r;
    }

    private String nowMinute() {
        return new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.CHINA).format(new Date());
    }

    // ---------------- 班次 ----------------

    private View shiftCard() {
        LinearLayout card = Ui.cardView(c);
        JSONArray types = shiftTypes();

        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "班表"), new LinearLayout.LayoutParams(0, -2, 1f));
        TextView edit = Ui.tv(c, "调班", Tokens.FS_SUB, Ui.text(c), true);
        edit.setPadding(Ui.dp(c, 8), Ui.dp(c, 4), 0, Ui.dp(c, 4));
        edit.setOnClickListener(v -> openShiftSheet());
        head.addView(edit);
        card.addView(head);

        int todayId = ShiftRule.typeIdOn(pattern(), rosterStart(), rosterEnd(), overrides(), ShiftRule.todayBj());
        JSONObject todayType = typeOf(todayId);
        LinearLayout line = Ui.row(c);
        LinearLayout.LayoutParams llp = Ui.lp(-1, -2);
        llp.topMargin = Ui.dp(c, 10);
        line.setLayoutParams(llp);
        if (todayType != null) {
            TextView badge = Ui.tv(c, todayType.optString("short", "班"), 13, Color.BLACK, true);
            badge.setGravity(Gravity.CENTER);
            badge.setBackground(Ui.round(c, 0xFFF5F5F7, 8));
            LinearLayout.LayoutParams blp = Ui.lp(Ui.dp(c, 28), Ui.dp(c, 28));
            blp.rightMargin = Ui.dp(c, 10);
            badge.setLayoutParams(blp);
            line.addView(badge);
            line.addView(Ui.body(c, todayType.optString("name", "")), new LinearLayout.LayoutParams(0, -2, 1f));
            line.addView(Ui.num(c, todayType.optString("start", "") + "–" + todayType.optString("end", ""),
                    Tokens.FS_SUB, Ui.muted(c), false));
        } else {
            line.addView(Ui.body(c, "今天休"), new LinearLayout.LayoutParams(0, -2, 1f));
            line.addView(Ui.mini(c, "无班次"));
        }
        card.addView(line);

        if (todayType != null) {
            TextView status = Ui.mini(c, shiftStatus(todayType));
            LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
            slp.topMargin = Ui.dp(c, 6);
            status.setLayoutParams(slp);
            card.addView(status);
        }

        ShiftRule.Next next = ShiftRule.next(pattern(), rosterStart(), rosterEnd(), overrides(), ShiftRule.todayBj(), 45);
        if (next != null) {
            JSONObject nt = typeOf(next.typeId);
            TextView nx = Ui.sub(c, "下一班 · " + next.day.substring(5) + " " + (nt == null ? "" : nt.optString("name"))
                    + " " + (nt == null ? "" : nt.optString("start") + "–" + nt.optString("end"))
                    + "（" + next.inDays + " 天后）");
            LinearLayout.LayoutParams nlp = Ui.lp(-1, -2);
            nlp.topMargin = Ui.dp(c, 8);
            nx.setLayoutParams(nlp);
            card.addView(nx);
        }
        TextView rule = Ui.mini(c, ShiftRule.ruleText(rosterName(), pattern(), rosterStart()));
        LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
        rlp.topMargin = Ui.dp(c, 8);
        rule.setLayoutParams(rlp);
        card.addView(rule);
        return card;
    }

    /** 今日班次状态：未上班 / 进行中（剩余 x 小时 y 分）/ 已下班。 */
    private String shiftStatus(JSONObject type) {
        try {
            int now = Integer.parseInt(Fmt.nowHm().substring(0, 2)) * 60 + Integer.parseInt(Fmt.nowHm().substring(3));
            int s = Integer.parseInt(type.optString("start", "00:00").substring(0, 2)) * 60
                    + Integer.parseInt(type.optString("start", "00:00").substring(3, 5));
            int e = Integer.parseInt(type.optString("end", "00:00").substring(0, 2)) * 60
                    + Integer.parseInt(type.optString("end", "00:00").substring(3, 5));
            boolean cross = type.optInt("cross_day", 0) == 1;
            int dur = cross ? (e + 1440 - s) : (e - s);
            int passed = now - s;
            if (cross && now < s) passed += 1440;
            if (passed < 0) return "未上班 · 还有 " + durText(-passed) + " 开始";
            if (passed >= dur) return "已下班";
            return "进行中 · 已上 " + durText(passed) + "，还剩 " + durText(dur - passed);
        } catch (Exception e) {
            return "";
        }
    }

    private String durText(int min) {
        if (min <= 0) return "0 分";
        int h = min / 60, m = min % 60;
        return h > 0 ? h + " 小时" + (m > 0 ? " " + m + " 分" : "") : m + " 分";
    }

    private void openShiftSheet() {
        JSONArray types = shiftTypes();
        LinearLayout form = Ui.column(c);
        form.addView(Ui.mini(c, "把 " + selectedDay + " 改成：轮转表不动，只覆盖这一天"));
        int cur = ShiftRule.typeIdOn(pattern(), rosterStart(), rosterEnd(), overrides(), selectedDay);
        final int[] pick = {cur};
        LinearLayout strip = Ui.row(c);
        LinearLayout.LayoutParams slp = Ui.lp(-2, -2);
        slp.topMargin = Ui.dp(c, 10);
        strip.setLayoutParams(slp);
        List<TextView> chips = new ArrayList<>();
        TextView off = Ui.pill(c, "休", cur == 0);
        chips.add(off);
        off.setOnClickListener(v -> pick[0] = 0);
        strip.addView(off);
        if (types != null) {
            for (int i = 0; i < types.length(); i++) {
                JSONObject t = types.optJSONObject(i);
                if (t == null) continue;
                final int id = t.optInt("id");
                TextView chip = Ui.pill(c, t.optString("name"), cur == id);
                chip.setOnClickListener(v -> pick[0] = id);
                chips.add(chip);
                strip.addView(chip);
            }
        }
        form.addView(strip);
        Sheet.show(c, "手动调班", "只改这一天，轮转表不动", form, "保存", () -> {
            JSONObject b = new JSONObject();
            try { b.put("shift_id", pick[0]); } catch (Exception ignored) { }
            Net.putJson(c, "/api/v1/work/shift/overrides/" + selectedDay, b, new Net.Cb() {
                @Override public void ok(JSONObject o) { Toastx.show(c, "已调班"); work = null; load(); }
                @Override public void fail(String m) { Toastx.show(c, "调班失败：" + m); }
            });
        });
    }

    // ---------------- 专注 ----------------

    private View focusCard() {
        LinearLayout card = Ui.cardView(c);
        JSONObject focus = work.optJSONObject("focus");
        JSONArray modes = focus == null ? null : focus.optJSONArray("modes");
        LinearLayout head = Ui.row(c);
        head.addView(Ui.head(c, "专注"), new LinearLayout.LayoutParams(0, -2, 1f));
        head.addView(Ui.mini(c, modes == null ? "无模式" : modes.length() + " 个模式"));
        card.addView(head);
        if (modes == null || modes.length() == 0) {
            card.addView(Ui.sub(c, "还没有专注模式"));
            return card;
        }
        if (focusModeId == 0) focusModeId = modes.optJSONObject(0).optInt("id");

        HorizontalScrollView hs = new HorizontalScrollView(c);
        hs.setHorizontalScrollBarEnabled(false);
        LinearLayout strip = Ui.row(c);
        LinearLayout.LayoutParams slp = Ui.lp(-2, -2);
        slp.topMargin = Ui.dp(c, 10);
        strip.setLayoutParams(slp);
        for (int i = 0; i < modes.length(); i++) {
            final JSONObject m = modes.optJSONObject(i);
            if (m == null) continue;
            TextView chip = Ui.pill(c, m.optString("name"), focusModeId == m.optInt("id"));
            chip.setOnClickListener(v -> { focusModeId = m.optInt("id"); renderSafe(); });
            strip.addView(chip);
        }
        hs.addView(strip);
        card.addView(hs);

        JSONObject mode = null;
        for (int i = 0; i < modes.length(); i++) {
            JSONObject m = modes.optJSONObject(i);
            if (m != null && m.optInt("id") == focusModeId) mode = m;
        }
        if (mode == null) return card;
        final JSONObject fm = mode;
        final int mid = mode.optInt("id");

        String note = mode.optString("note", "");
        if (!TextUtils.isEmpty(note)) {
            TextView n = Ui.mini(c, note);
            LinearLayout.LayoutParams nlp = Ui.lp(-1, -2);
            nlp.topMargin = Ui.dp(c, 8);
            n.setLayoutParams(nlp);
            card.addView(n);
        }

        // 计时行
        LinearLayout runRow = Ui.row(c);
        LinearLayout.LayoutParams rlp = Ui.lp(-1, -2);
        rlp.topMargin = Ui.dp(c, 12);
        runRow.setLayoutParams(rlp);
        timerView = Ui.num(c, timerText(mode), Tokens.FS_HEAD, Ui.text(c), true);
        runRow.addView(timerView, new LinearLayout.LayoutParams(0, -2, 1f));
        boolean running = focusStartMs > 0 && focusRunMode == focusModeId;
        TextView act = Ui.tv(c, running ? "结束" : "开始", Tokens.FS_SUB,
                running ? Tokens.UP : (Ui.dark(c) ? Color.BLACK : Color.WHITE), true);
        act.setGravity(Gravity.CENTER);
        act.setBackground(Ui.ripple(c, Ui.round(c, running ? 0x1AE5322D : (Ui.dark(c) ? 0xFFF5F5F7 : 0xFF1D1D1F), 999)));
        LinearLayout.LayoutParams alp = Ui.lp(Ui.dp(c, 76), Ui.dp(c, 34));
        act.setLayoutParams(alp);
        act.setOnClickListener(v -> { if (focusStartMs > 0) stopFocus(); else startFocus(fm); });
        runRow.addView(act);
        card.addView(runRow);

        // 步骤
        JSONArray steps = mode.optJSONArray("steps");
        if (steps != null) {
            for (int i = 0; i < steps.length(); i++) {
                JSONObject s = steps.optJSONObject(i);
                if (s == null) continue;
                final int idx = i;
                boolean done = doneSteps.contains(focusModeId + ":" + idx);
                LinearLayout r = Ui.row(c);
                r.setPadding(0, Ui.dp(c, 8), 0, Ui.dp(c, 8));
                TextView box = Ui.tv(c, done ? "✓" : "", 11, 0xFFFFFFFF, true);
                box.setGravity(Gravity.CENTER);
                box.setBackground(Ui.roundStroke(c, done ? Tokens.OK : 0, 6,
                        done ? Tokens.OK : (Ui.dark(c) ? 0xFF3A3A3E : 0xFFC7C7CC), 1.2f));
                LinearLayout.LayoutParams blp = Ui.lp(Ui.dp(c, 18), Ui.dp(c, 18));
                blp.rightMargin = Ui.dp(c, 10);
                box.setLayoutParams(blp);
                box.setOnClickListener(v -> toggleStep(mid, idx, !doneSteps.contains(focusModeId + ":" + idx)));
                r.addView(box);
                TextView t = Ui.tv(c, s.optString("title"), Tokens.FS_SUB,
                        done ? Ui.muted(c) : Ui.text(c), false);
                r.addView(t, new LinearLayout.LayoutParams(0, -2, 1f));
                r.addView(Ui.num(c, s.optInt("minutes", 0) + "′", Tokens.FS_MINI, Ui.muted(c), false));
                card.addView(r);
            }
        }
        int total = mode.optInt("total", 0);
        int doneN = 0;
        if (steps != null) for (int i = 0; i < steps.length(); i++)
            if (doneSteps.contains(focusModeId + ":" + i)) doneN++;
        TextView sum = Ui.mini(c, doneN + "/" + (steps == null ? 0 : steps.length()) + " 步 · 共 " + total + " 分钟"
                + (mode.optString("start", "").isEmpty() ? "" : " · " + mode.optString("start") + "–" + mode.optString("end")));
        LinearLayout.LayoutParams sumlp = Ui.lp(-1, -2);
        sumlp.topMargin = Ui.dp(c, 10);
        sum.setLayoutParams(sumlp);
        card.addView(sum);
        startTicker();
        return card;
    }

    private String timerText(JSONObject mode) {
        if (focusStartMs > 0) {
            long sec = (System.currentTimeMillis() - focusStartMs) / 1000;
            int total = mode.optInt("total", 0) * 60;
            String el = String.format(Locale.CHINA, "%02d:%02d", sec / 60, sec % 60);
            if (total <= 0) return "已用 " + el;
            long left = total - sec;
            if (left >= 0) return String.format(Locale.CHINA, "%02d:%02d 剩余", left / 60, left % 60);
            return "已超 " + String.format(Locale.CHINA, "%02d:%02d", -left / 60, -left % 60);
        }
        int total = mode.optInt("total", 0);
        return total > 0 ? "共 " + total + " 分钟" : "未开始";
    }

    private void startTicker() {
        tick.removeCallbacksAndMessages(null);
        if (focusStartMs <= 0 || timerView == null) return;
        tick.postDelayed(new Runnable() {
            @Override public void run() {
                if (timerView != null && work != null) {
                    JSONObject focus = work.optJSONObject("focus");
                    JSONArray modes = focus == null ? null : focus.optJSONArray("modes");
                    if (modes != null) {
                        for (int i = 0; i < modes.length(); i++) {
                            JSONObject m = modes.optJSONObject(i);
                            if (m != null && m.optInt("id") == focusRunMode) timerView.setText(timerText(m));
                        }
                    }
                    tick.postDelayed(this, 1000);
                }
            }
        }, 1000);
    }

    private void startFocus(JSONObject mode) {
        JSONObject b = new JSONObject();
        try { b.put("mode_id", mode.optInt("id")); b.put("plan", "auto"); } catch (Exception ignored) { }
        Net.post(c, "/api/v1/work/focus/runs", b, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                JSONObject run = o.optJSONObject("run");
                focusRunId = run == null ? 0 : run.optInt("id", 0);
                focusStartMs = System.currentTimeMillis();
                focusRunMode = mode.optInt("id");
                Toastx.show(c, "开始专注");
                renderSafe();
            }
            @Override public void fail(String m) {
                focusStartMs = System.currentTimeMillis();
                focusRunMode = mode.optInt("id");
                Toastx.show(c, "服务端没记上，先本地计时：" + m);
                renderSafe();
            }
        });
    }

    private void stopFocus() {
        int rid = focusRunId;
        focusStartMs = 0;
        focusRunMode = 0;
        focusRunId = 0;
        tick.removeCallbacksAndMessages(null);
        if (rid > 0) {
            JSONObject b = new JSONObject();
            try { b.put("status", "done"); b.put("ended_at", nowMinuteAll()); } catch (Exception ignored) { }
            Net.patch(c, "/api/v1/work/focus/runs/" + rid, b, new Net.Cb() {
                @Override public void ok(JSONObject o) { Toastx.show(c, "专注已记录"); }
                @Override public void fail(String m) { Toastx.show(c, "记录失败：" + m); }
            });
        } else {
            Toastx.show(c, "已结束");
        }
        renderSafe();
    }

    private String nowMinuteAll() {
        return new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(new Date());
    }

    private void toggleStep(int modeId, int idx, boolean done) {
        JSONObject b = new JSONObject();
        try {
            b.put("day", selectedDay);
            b.put("mode_id", modeId);
            b.put("step_idx", idx);
            b.put("done", done);
            b.put("by", "android");
        } catch (Exception ignored) { }
        Net.post(c, "/api/v1/work/focus/done", b, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                String k = modeId + ":" + idx;
                if (done) doneSteps.add(k); else doneSteps.remove(k);
                renderSafe();
            }
            @Override public void fail(String m) { Toastx.show(c, "写回失败：" + m); }
        });
    }

    // ---------------- 日程写操作 ----------------

    private void openTaskEditor(final JSONObject task) {
        LinearLayout form = Ui.column(c);
        final boolean edit = task != null;
        final EditText title = Sheet.field(c, form, "标题", "要做什么", edit ? task.optString("title") : "", false);
        final EditText note = Sheet.field(c, form, "备注", "可选", edit ? task.optString("note") : "", true);
        String due = edit ? task.optString("due_at", "") : "";
        final EditText day = Sheet.field(c, form, "日期", "YYYY-MM-DD",
                due.length() >= 10 ? due.substring(0, 10) : selectedDay, false);
        final EditText hm = Sheet.field(c, form, "时间", "HH:MM（可空）",
                due.length() >= 16 ? due.substring(11, 16) : "", false);

        form.addView(Ui.mini(c, "类型"));
        final int[] typeId = {edit ? task.optInt("type_id", 0) : 0};
        JSONArray types = work.optJSONArray("types");
        final List<TextView> chips = new ArrayList<>();
        LinearLayout strip = Ui.row(c);
        LinearLayout.LayoutParams slp = Ui.lp(-2, -2);
        slp.topMargin = Ui.dp(c, 8);
        strip.setLayoutParams(slp);
        if (types != null) {
            for (int i = 0; i < types.length(); i++) {
                final JSONObject t = types.optJSONObject(i);
                if (t == null) continue;
                if (typeId[0] == 0 && i == 0) typeId[0] = t.optInt("id");
                final TextView chip = Ui.pill(c, t.optString("name"), typeId[0] == t.optInt("id"));
                chip.setOnClickListener(v -> {
                    typeId[0] = t.optInt("id");
                    for (TextView tv : chips) tv.setBackground(Ui.roundStroke(c, 0, Tokens.RADIUS_PILL, Ui.line(c), 0.5f));
                    chip.setBackground(Ui.round(c, Ui.dark(c) ? 0xFFF5F5F7 : 0xFF1D1D1F, Tokens.RADIUS_PILL));
                });
                chips.add(chip);
                strip.addView(chip);
            }
        }
        form.addView(strip);

        if (edit) {
            TextView del = Ui.tv(c, "删除这条日程", Tokens.FS_SUB, Tokens.UP, false);
            del.setPadding(0, Ui.dp(c, 16), 0, Ui.dp(c, 4));
            del.setOnClickListener(v -> confirmDelete(task));
            form.addView(del);
        }

        Sheet.show(c, edit ? "编辑日程" : "新建日程", null, form, "保存", () -> {
            String ttl = title.getText().toString().trim();
            if (ttl.isEmpty()) { Toastx.show(c, "标题不能为空"); return; }
            String d = day.getText().toString().trim();
            String t = hm.getText().toString().trim();
            String dueAt = t.isEmpty() ? d : (d + " " + t);
            JSONObject b = new JSONObject();
            try {
                b.put("title", ttl);
                b.put("note", note.getText().toString().trim());
                b.put("type_id", typeId[0]);
                b.put("due_at", dueAt);
            } catch (Exception ignored) { }
            Net.Cb cb = new Net.Cb() {
                @Override public void ok(JSONObject o) {
                    Toastx.show(c, edit ? "已保存" : "已新建");
                    work = null;
                    load();
                }
                @Override public void fail(String m) { Toastx.show(c, "保存失败：" + m); }
            };
            if (edit) Net.patch(c, "/api/v1/work/tasks/" + task.optInt("id"), b, cb);
            else Net.post(c, "/api/v1/work/tasks", b, cb);
        });
    }

    private void toggleDone(JSONObject t) {
        int done = t.optInt("done", 0) == 1 ? 0 : 1;
        JSONObject b = new JSONObject();
        try { b.put("done", done); } catch (Exception ignored) { }
        Net.patch(c, "/api/v1/work/tasks/" + t.optInt("id"), b, new Net.Cb() {
            @Override public void ok(JSONObject o) { work = null; load(); }
            @Override public void fail(String m) { Toastx.show(c, "写回失败：" + m); }
        });
    }

    private void confirmDelete(final JSONObject t) {
        new android.app.AlertDialog.Builder(c)
                .setTitle("删除这条日程？")
                .setMessage(t.optString("title"))
                .setPositiveButton("删除", (d, w) -> Net.del(c, "/api/v1/work/tasks/" + t.optInt("id"), new Net.Cb() {
                    @Override public void ok(JSONObject o) { Toastx.show(c, "已删除"); work = null; load(); }
                    @Override public void fail(String m) { Toastx.show(c, "删除失败：" + m); }
                }))
                .setNegativeButton("取消", null)
                .show();
    }

    // ---------------- 数据 ----------------

    @Override
    void load() {
        if (loading) return;
        loading = true;
        err = null;
        renderSafe();
        Net.get(c, "/api/v1/work", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                loading = false;
                work = o;
                Store.setSnap(c, "work", o.toString());
                loadWeek();
                loadDay();
                Alarm.reschedule(c);
            }
            @Override public void fail(String m) {
                loading = false;
                String snap = Store.snap(c, "work");
                if (!snap.isEmpty()) {
                    try { work = new JSONObject(snap); loadWeek(); loadDay(); return; } catch (Exception ignored) { }
                }
                err = m;
                renderSafe();
            }
        });
    }

    private void loadDay() {
        dayLoading = true;
        renderSafe();
        Net.get(c, "/api/v1/work/day?day=" + selectedDay, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                dayLoading = false;
                dayTasks = o.optJSONArray("tasks");
                loadDone();
            }
            @Override public void fail(String m) {
                dayLoading = false;
                dayTasks = new JSONArray();
                renderSafe();
            }
        });
    }

    private void loadDone() {
        Net.get(c, "/api/v1/work/focus/done?day=" + selectedDay, new Net.Cb() {
            @Override public void ok(JSONObject o) {
                doneSteps.clear();
                JSONArray items = o.optJSONArray("items");
                if (items != null) {
                    for (int i = 0; i < items.length(); i++) {
                        JSONObject it = items.optJSONObject(i);
                        if (it != null) doneSteps.add(it.optInt("mode_id") + ":" + it.optInt("step_idx"));
                    }
                }
                renderSafe();
            }
            @Override public void fail(String m) { renderSafe(); }
        });
    }
}
