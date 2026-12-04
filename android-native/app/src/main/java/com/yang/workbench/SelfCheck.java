package com.yang.workbench;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * 页面自检：在真机上一键把三页 + 记录页各构建一遍，收集异常与耗时。
 * 这是没有 logcat 时定位「点哪页闪退」的主要手段——结果可直接复制回传。
 */
final class SelfCheck {
    private SelfCheck() {}

    static void show(Activity a) {
        StringBuilder sb = new StringBuilder();
        sb.append("机型 ").append(android.os.Build.MANUFACTURER).append(" ").append(android.os.Build.MODEL)
                .append(" · Android ").append(android.os.Build.VERSION.RELEASE).append("\n\n");
        String[] names = {"行情", "工作", "新闻"};
        Page[] ps;
        try {
            ps = new Page[]{new QuotePage(a), new WorkPage(a), new NewsPage(a)};
        } catch (Throwable t) {
            ps = new Page[]{new BrokenPage(a, t), new BrokenPage(a, t), new BrokenPage(a, t)};
            sb.append("三页构造函数即失败：").append(Crash.shortMsg(t)).append("\n");
        }
        for (int i = 0; i < ps.length; i++) {
            long t0 = System.currentTimeMillis();
            String res;
            try {
                ps[i].view();
                res = ps[i].lastError == null ? "正常" : "渲染异常 · " + Crash.shortMsg(ps[i].lastError);
            } catch (Throwable t) {
                res = "构建异常 · " + Crash.shortMsg(t);
            }
            sb.append(names[i]).append("：").append(res)
                    .append("（").append(System.currentTimeMillis() - t0).append("ms）\n");
        }
        try {
            Page np = new NotesPage(a);
            np.view();
            sb.append("记录：").append(np.lastError == null ? "正常" : "渲染异常 · " + Crash.shortMsg(np.lastError)).append("\n");
        } catch (Throwable t) {
            sb.append("记录：构建异常 · ").append(Crash.shortMsg(t)).append("\n");
        }
        String last = Crash.last(a);
        sb.append("\n上次崩溃：").append(last.isEmpty() ? "无记录" : last);

        final String report = sb.toString();
        LinearLayout box = Ui.column(a);
        TextView t = Ui.sub(a, report);
        t.setTextIsSelectable(true);
        box.addView(t);
        TextView copy = Ui.tv(a, "复制这份报告", Tokens.FS_BODY, Ui.text(a), true);
        copy.setPadding(0, Ui.dp(a, 14), 0, 0);
        copy.setOnClickListener(v -> {
            try {
                ClipboardManager cm = (ClipboardManager) a.getSystemService(Activity.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(ClipData.newPlainText("selfcheck", report));
                Toastx.show(a, "已复制");
            } catch (Throwable ignored) { }
        });
        box.addView(copy);
        Sheet.show(a, "页面自检", box);
    }
}
