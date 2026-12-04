package com.yang.workbench;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 待机面板：原生常亮 + 亮度降到 28% + 全屏沉浸，双击退出。 */
public class StandbyActivity extends Activity {

    private final Handler h = new Handler(Looper.getMainLooper());
    private TextView clock;
    private long lastTap;

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (clock != null) clock.setText(Fmt.clock().substring(0, 5));
            h.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = 0.28f;
        getWindow().setAttributes(lp);

        LinearLayout root = Ui.column(this);
        root.setBackgroundColor(0xFF000000);
        root.setGravity(Gravity.CENTER);

        clock = Ui.num(this, Fmt.clock().substring(0, 5), 84, 0xFFF5F5F7, true);
        clock.setGravity(Gravity.CENTER);
        root.addView(clock);

        TextView date = Ui.tv(this, Fmt.dateCn(), Tokens.FS_BODY, 0xFF6E6E73, false);
        date.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams dlp = Ui.lp(-1, -2);
        dlp.topMargin = Ui.dp(this, 10);
        date.setLayoutParams(dlp);
        root.addView(date);

        TextView hint = Ui.tv(this, "常亮中 · 双击退出", Tokens.FS_MINI, 0xFF3A3A3E, false);
        hint.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams hlp = Ui.lp(-1, -2);
        hlp.topMargin = Ui.dp(this, 28);
        hint.setLayoutParams(hlp);
        root.addView(hint);

        root.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                long now = System.currentTimeMillis();
                if (now - lastTap < 400) { finish(); return; }
                lastTap = now;
            }
        });
        setContentView(root);
        hideBars();
    }

    private void hideBars() {
        View d = getWindow().getDecorView();
        d.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        if (Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }
    }

    @Override protected void onResume() { super.onResume(); h.post(tick); }

    @Override protected void onPause() {
        super.onPause();
        h.removeCallbacks(tick);
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        getWindow().setAttributes(lp);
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
