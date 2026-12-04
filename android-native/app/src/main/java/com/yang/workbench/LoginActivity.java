package com.yang.workbench;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** 登录：密钥（X-App-Key）或站点密码（POST /api/v1/login），二者任一通过即进入主界面。 */
public class LoginActivity extends Activity {

    private EditText input;
    private TextView err;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Crash.install(this);
        if (Store.logged(this)) {
            // 已有凭据：先静默验一次，通过就直接进主界面
            Net.get(this, "/api/v1/boot", new Net.Cb() {
                @Override public void ok(JSONObject o) {
                    if (o.optBoolean("authed", false)) enter();
                    else build();
                }
                @Override public void fail(String m) { build(); }
            });
            return;
        }
        build();
    }

    private void enter() {
        startActivity(new Intent(this, MainActivity.class));
        finish();
    }

    private void build() {
        ScrollView sc = new ScrollView(this);
        sc.setBackgroundColor(Tokens.BG);
        LinearLayout root = Ui.column(this);
        int p = Ui.dp(this, 26);
        root.setPadding(p, Ui.dp(this, 72), p, p);
        sc.addView(root, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView logo = Ui.tv(this, "黄杨", 34, Tokens.TEXT, true);
        logo.setLetterSpacing(-0.02f);
        root.addView(logo);
        TextView logo2 = Ui.tv(this, "科技", 34, 0xFF6E6E73, true);
        logo2.setLetterSpacing(-0.02f);
        root.addView(logo2);

        TextView sub = Ui.tv(this, "工作台 · 安卓原生版", Tokens.FS_SUB, Tokens.MUTED, false);
        LinearLayout.LayoutParams slp = Ui.lp(-1, -2);
        slp.topMargin = Ui.dp(this, 10);
        sub.setLayoutParams(slp);
        root.addView(sub);

        View gap = new View(this);
        root.addView(gap, Ui.lp(1, Ui.dp(this, 44)));

        LinearLayout card = Ui.column(this);
        card.setBackground(Ui.round(this, Tokens.CARD, Tokens.RADIUS));
        int cp = Ui.dp(this, 18);
        card.setPadding(cp, cp, cp, cp);
        root.addView(card, new LinearLayout.LayoutParams(-1, -2));

        card.addView(Ui.mini(this, "访问密钥"));
        input = new EditText(this);
        input.setHint("32 位密钥，或站点登录密码");
        input.setHintTextColor(0xFF5A5A5E);
        input.setTextColor(Tokens.TEXT);
        input.setTextSize(Tokens.FS_BODY);
        input.setSingleLine(true);
        input.setTypeface(Typeface.MONOSPACE);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        input.setBackground(Ui.round(this, 0xFF26262A, 10));
        int ip = Ui.dp(this, 12);
        input.setPadding(ip, Ui.dp(this, 10), ip, Ui.dp(this, 10));
        LinearLayout.LayoutParams ilp = Ui.lp(-1, -2);
        ilp.topMargin = Ui.dp(this, 8);
        input.setLayoutParams(ilp);
        input.setText(Store.key(this));
        card.addView(input);

        TextView ok = Ui.tv(this, "连 接", Tokens.FS_BODY, Color.BLACK, true);
        ok.setGravity(Gravity.CENTER);
        ok.setBackground(Ui.ripple(this, Ui.round(this, 0xFFF5F5F7, 12)));
        LinearLayout.LayoutParams olp = Ui.lp(-1, Ui.dp(this, 46));
        olp.topMargin = Ui.dp(this, 14);
        ok.setLayoutParams(olp);
        ok.setOnClickListener(v -> submit());
        card.addView(ok);

        err = Ui.tv(this, "", Tokens.FS_SUB, Tokens.UP, false);
        LinearLayout.LayoutParams elp = Ui.lp(-1, -2);
        elp.topMargin = Ui.dp(this, 12);
        err.setLayoutParams(elp);
        card.addView(err);

        TextView server = Ui.mini(this, "服务器 · " + Store.base(this).replace("https://", ""));
        server.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams svlp = Ui.lp(-1, -2);
        svlp.topMargin = Ui.dp(this, 26);
        server.setLayoutParams(svlp);
        server.setOnClickListener(v -> editBase());
        root.addView(server);

        TextView tip = Ui.tv(this, "密钥只保存在本机，不上传任何地方。", Tokens.FS_MINI, 0xFF5A5A5E, false);
        tip.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tlp = Ui.lp(-1, -2);
        tlp.topMargin = Ui.dp(this, 8);
        tip.setLayoutParams(tlp);
        root.addView(tip);

        setContentView(sc);
    }

    private void submit() {
        final String v = input.getText().toString().trim();
        if (v.length() < 4) { err.setText("请输入完整密钥"); return; }
        err.setText("正在验证…");
        Store.setKey(this, v);
        Store.setCookie(this, "");
        Net.get(this, "/api/v1/boot", new Net.Cb() {
            @Override public void ok(JSONObject o) {
                if (o.optBoolean("authed", false)) { enter(); return; }
                // 回落：当密码登录
                JSONObject body = new JSONObject();
                try { body.put("password", v); } catch (Exception ignored) { }
                Net.post(LoginActivity.this, "/api/v1/login", body, new Net.Cb() {
                    @Override public void ok(JSONObject o2) { enter(); }
                    @Override public void fail(String m) {
                        err.setText("验证失败：" + m + "（密钥不对或网络不通）");
                    }
                });
            }
            @Override public void fail(String m) { err.setText("连不上服务器：" + m); }
        });
    }

    private void editBase() {
        EditText e = new EditText(this);
        e.setText(Store.base(this));
        e.setSingleLine(true);
        new AlertDialog.Builder(this)
                .setTitle("站点地址")
                .setView(e)
                .setPositiveButton("保存", (d, w) -> {
                    String s = e.getText().toString().trim();
                    if (!s.isEmpty()) Store.setBase(this, s);
                    build();
                })
                .setNegativeButton("取消", null)
                .show();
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
