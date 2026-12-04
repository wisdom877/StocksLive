package com.yang.workbench;

import android.app.Dialog;
import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.function.Consumer;

/**
 * 底部弹层：与 web/iOS 的 sheet 同形态（顶部圆角 24、抓手、标题、正文可滚动、主按钮实心）。
 * 所有编辑类交互都走这里，避免用系统 AlertDialog 破版。
 */
public final class Sheet {
    private Sheet() {}

    public static Dialog show(Context ctx, String title, String sub, View content,
                              String primaryLabel, Runnable onPrimary) {
        final Dialog d = new Dialog(ctx);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout root = Ui.column(ctx);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Ui.dark(ctx) ? 0xFF1C1C1E : 0xFFFFFFFF);
        float r = Ui.dp(ctx, 24);
        bg.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        root.setBackground(bg);
        int p = Ui.dp(ctx, 18);
        root.setPadding(p, Ui.dp(ctx, 8), p, Ui.dp(ctx, 18));

        View handle = new View(ctx);
        handle.setBackground(Ui.round(ctx, Ui.dark(ctx) ? 0x33FFFFFF : 0x22000000, 999));
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(Ui.dp(ctx, 36), Ui.dp(ctx, 4));
        hlp.gravity = Gravity.CENTER_HORIZONTAL;
        hlp.bottomMargin = Ui.dp(ctx, 14);
        root.addView(handle, hlp);

        TextView t = Ui.head(ctx, title);
        root.addView(t);
        if (sub != null && !sub.isEmpty()) {
            TextView s = Ui.sub(ctx, sub);
            LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
            slp.topMargin = Ui.dp(ctx, 6);
            s.setLayoutParams(slp);
            root.addView(s);
        }

        ScrollView sc = new ScrollView(ctx);
        sc.setFillViewport(false);
        LinearLayout.LayoutParams scp = Ui.lp(-1, -2);
        scp.topMargin = Ui.dp(ctx, 12);
        sc.setLayoutParams(scp);
        if (content != null && content.getParent() instanceof ViewGroup) {
            ((ViewGroup) content.getParent()).removeView(content);
        }
        sc.addView(content, new ViewGroup.LayoutParams(-1, -2));
        root.addView(sc);
        // 内容过高时限高，避免遮住整屏
        int maxH = (int) (ctx.getResources().getDisplayMetrics().heightPixels * 0.62f);
        sc.getLayoutParams().height = Math.min(maxH, 10000);

        if (primaryLabel != null) {
            TextView ok = Ui.tv(ctx, primaryLabel, Tokens.FS_BODY,
                    Ui.dark(ctx) ? Color.BLACK : Color.WHITE, true);
            ok.setGravity(Gravity.CENTER);
            ok.setBackground(Ui.ripple(ctx, Ui.round(ctx, Ui.dark(ctx) ? 0xFFF5F5F7 : 0xFF1D1D1F, 14)));
            LinearLayout.LayoutParams olp = Ui.lp(-1, Ui.dp(ctx, 48));
            olp.topMargin = Ui.dp(ctx, 16);
            ok.setLayoutParams(olp);
            ok.setOnClickListener(v -> {
                if (onPrimary != null) onPrimary.run();
                d.dismiss();
            });
            root.addView(ok);
        }

        d.setContentView(root);
        Window w = d.getWindow();
        if (w != null) {
            w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            w.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT);
            w.setGravity(Gravity.BOTTOM);
            w.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.dimAmount = 0.45f;
            w.setAttributes(lp);
        }
        d.show();
        return d;
    }

    public static Dialog show(Context ctx, String title, View content) {
        return show(ctx, title, null, content, null, null);
    }

    /** 单行/多行输入弹层。 */
    public static Dialog input(Context ctx, String title, String hint, String initial,
                               boolean multiline, String primary, Consumer<String> onOk) {
        EditText e = new EditText(ctx);
        e.setHint(hint);
        e.setText(initial == null ? "" : initial);
        e.setTextColor(Ui.text(ctx));
        e.setHintTextColor(Ui.muted(ctx));
        e.setTextSize(Tokens.FS_BODY);
        e.setBackground(Ui.round(ctx, Ui.dark(ctx) ? 0xFF26262A : 0xFFEDEDF0, 12));
        int p = Ui.dp(ctx, 12);
        e.setPadding(p, Ui.dp(ctx, 10), p, Ui.dp(ctx, 10));
        if (multiline) {
            e.setMinLines(4);
            e.setGravity(Gravity.TOP | Gravity.START);
        } else {
            e.setSingleLine(true);
        }
        return show(ctx, title, null, e, primary, () -> {
            String v = e.getText().toString().trim();
            if (onOk != null) onOk.accept(v);
        });
    }

    /** 表单字段：标题 + 输入框，返回输入框便于取值。 */
    public static EditText field(Context ctx, LinearLayout parent, String label, String hint, String initial, boolean multiline) {
        TextView l = Ui.mini(ctx, label);
        LinearLayout.LayoutParams llp = Ui.lp(-1, -2);
        l.setLayoutParams(llp);
        parent.addView(l);

        EditText e = new EditText(ctx);
        e.setHint(hint);
        e.setText(initial == null ? "" : initial);
        e.setTextColor(Ui.text(ctx));
        e.setHintTextColor(Ui.muted(ctx));
        e.setTextSize(Tokens.FS_BODY);
        e.setBackground(Ui.round(ctx, Ui.dark(ctx) ? 0xFF26262A : 0xFFEDEDF0, 10));
        int p = Ui.dp(ctx, 10);
        e.setPadding(p, Ui.dp(ctx, 9), p, Ui.dp(ctx, 9));
        if (multiline) e.setMinLines(3); else e.setSingleLine(true);
        LinearLayout.LayoutParams elp = Ui.lp(-1, -2);
        elp.topMargin = Ui.dp(ctx, 6);
        elp.bottomMargin = Ui.dp(ctx, 12);
        e.setLayoutParams(elp);
        parent.addView(e);
        return e;
    }

    /** 轻量文本变更监听（只关心有内容/为空，用于搜索框即时查询）。 */
    public static void watch(EditText e, Consumer<String> onText) {
        e.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) { onText.accept(s.toString().trim()); }
        });
    }
}
