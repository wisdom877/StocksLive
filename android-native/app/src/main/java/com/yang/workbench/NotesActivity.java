package com.yang.workbench;

import android.app.Activity;
import android.os.Bundle;
import android.view.ViewGroup;

/** 记录（对应 iOS 顶栏 ✎）：宿主 Activity + 复用 NotesPage 的列表与编辑弹层。 */
public class NotesActivity extends Activity {
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(android.graphics.Color.TRANSPARENT);
        NotesPage page = new NotesPage(this);
        setContentView(page.view(), new ViewGroup.LayoutParams(-1, -1));
        page.load();
    }

    @Override
    public boolean dispatchTouchEvent(android.view.MotionEvent ev) {
        try {
            return super.dispatchTouchEvent(ev);
        } catch (Throwable t) {
            Crash.log(this, "touch/" + getClass().getSimpleName(), t);
            Toastx.show(this, "操作出错：" + Crash.shortMsg(t));
            return true;
        }
    }
}
