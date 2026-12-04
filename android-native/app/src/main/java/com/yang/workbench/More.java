package com.yang.workbench;

import android.content.Context;
import android.content.Intent;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 顶栏「⋯」里的低频入口：设置、待机、刷新缓存、退出登录。 */
public final class More {
    private More() {}

    public static void show(final Context c) {
        LinearLayout box = Ui.column(c);
        box.addView(item(c, "设置", "深浅色、服务器地址、通知权限、版本", v ->
                c.startActivity(new Intent(c, SettingsActivity.class))));
        box.addView(item(c, "待机面板", "常亮、降亮、双击退出", v ->
                c.startActivity(new Intent(c, StandbyActivity.class))));
        box.addView(item(c, "页面自检", "逐页构建并报告异常，排查「点哪页闪退」", v -> {
            if (c instanceof android.app.Activity) SelfCheck.show((android.app.Activity) c);
            else Toastx.show(c, "请在主界面使用");
        }));
        box.addView(item(c, "刷新数据", "清本机快照后重新拉取", v -> {
            Store.setSnap(c, "board", "");
            Store.setSnap(c, "feed", "");
            Store.setSnap(c, "notes", "");
            Toastx.show(c, "已清缓存，切页即重拉");
        }));
        box.addView(item(c, "退出登录", "清除本机密钥，回登录页", v -> {
            Store.setKey(c, "");
            Store.setCookie(c, "");
            Intent lo = new Intent(c, LoginActivity.class);
            lo.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            c.startActivity(lo);
        }));
        Sheet.show(c, "更多", box);
    }

    private static TextView item(final Context c, String title, String sub, android.view.View.OnClickListener l) {
        TextView t = Ui.body(c, title);
        t.setPadding(0, Ui.dp(c, 12), 0, Ui.dp(c, 12));
        t.setBackground(Ui.ripple(c, null));
        t.setOnClickListener(l);
        t.setTag(sub);
        return t;
    }
}
