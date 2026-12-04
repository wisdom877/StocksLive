package com.yang.workbench;

import android.app.Activity;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 某一页构造就失败时的占位页：只报错+重试，不影响另外两页。 */
final class BrokenPage extends Page {
    private final Throwable err;
    BrokenPage(Activity a, Throwable err) { super(a); this.err = err; }

    @Override String title() { return "这一页没能起来"; }

    @Override void render() {
        clearBody();
        LinearLayout card = Ui.cardView(c);
        card.addView(Ui.head(c, "这一页出错了"));
        card.addView(Ui.sub(c, Crash.shortMsg(err)));
        TextView again = Ui.tv(c, "重试", Tokens.FS_SUB, Ui.text(c), true);
        again.setPadding(0, Ui.dp(c, 10), 0, 0);
        again.setOnClickListener(v -> a.recreate());
        card.addView(again);
        body.addView(card);
        setState("其余两页仍可用");
    }
}
