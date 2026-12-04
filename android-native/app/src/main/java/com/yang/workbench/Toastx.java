package com.yang.workbench;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

/**
 * 合并式提示：同一条文案在 4 秒内重复出现只更新计数（“已保存 ×3”），
 * 避免 web/iOS 里那种一屏弹三四个 toast 的噪音。对应 web 端 toast 合流口径。
 */
public final class Toastx {
    private Toastx() {}

    private static Toast cur;
    private static String lastMsg = "";
    private static int count = 1;
    private static long lastAt = 0L;
    private static final Handler H = new Handler(Looper.getMainLooper());
    private static final Runnable CLEAR = () -> { count = 1; lastMsg = ""; };

    public static void show(final Context c, final String msg) {
        if (msg == null || msg.isEmpty()) return;
        if (Looper.myLooper() == null) {          // 后台线程直接 toast 会抛「no Looper」
            H.post(() -> show(c, msg));
            return;
        }
        final Context app = c.getApplicationContext();
        long now = System.currentTimeMillis();
        if (msg.equals(lastMsg) && now - lastAt < 4000) count++;
        else { count = 1; lastMsg = msg; }
        lastAt = now;
        String text = count > 1 ? msg + " ×" + count : msg;
        if (cur != null) cur.cancel();
        cur = Toast.makeText(app, text, Toast.LENGTH_SHORT);
        cur.show();
        H.removeCallbacks(CLEAR);
        H.postDelayed(CLEAR, 4000);
    }
}
