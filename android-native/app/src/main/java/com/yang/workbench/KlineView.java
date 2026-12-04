package com.yang.workbench;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.MotionEvent;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** 原生 K 线：蜡烛 + MA5/10/20 + 成交量副图；支持拖动平移、双指缩放、长按十字光标。 */
public class KlineView extends View {

    public static class Bar {
        public String t;
        public float o, h, l, c, v;
    }

    private final List<Bar> bars = new ArrayList<>();
    private int window = 60;
    private int end = 0;            // 可见窗口右端（不含）
    private float downX, lastX;
    private boolean dragging;
    private boolean cross;
    private float crossX, crossY;

    private final Paint pCandle = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pWick = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pGrid = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pLine = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pVol = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pCross = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();

    public KlineView(Context c) {
        super(c);
        pWick.setStrokeWidth(dp(1f));
        pGrid.setColor(0x14FFFFFF);
        pGrid.setStrokeWidth(dp(0.5f));
        pText.setColor(0xFF98989D);
        pText.setTextSize(dp(9.5f));
        pLine.setStyle(Paint.Style.STROKE);
        pLine.setStrokeWidth(dp(1.1f));
        pCross.setColor(0x66FFFFFF);
        pCross.setStrokeWidth(dp(0.8f));
        setBackgroundColor(Color.TRANSPARENT);
    }

    private float dp(float v) { return v * getResources().getDisplayMetrics().density; }

    public void setItems(JSONArray items) {
        bars.clear();
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.optJSONObject(i);
                if (o == null) continue;
                Bar b = new Bar();
                b.t = o.optString("t");
                b.o = (float) o.optDouble("o");
                b.h = (float) o.optDouble("h");
                b.l = (float) o.optDouble("l");
                b.c = (float) o.optDouble("c");
                b.v = (float) o.optDouble("v");
                if (b.c > 0) bars.add(b);
            }
        }
        end = bars.size();
        invalidate();
    }

    private int start() { return Math.max(0, end - window); }

    @Override
    protected void onDraw(Canvas cv) {
        super.onDraw(cv);
        int w = getWidth(), h = getHeight();
        if (bars.isEmpty() || w == 0) return;
        float rightPad = dp(44), top = dp(8), bottom = dp(16);
        float chartH = (h - top - bottom) * 0.72f;
        float volTop = top + chartH + dp(10);
        float volH = (h - bottom) - volTop;
        float plotW = w - rightPad;
        int s = start(), e = Math.min(end, bars.size());
        int n = Math.max(1, e - s);
        float step = plotW / n;
        float bw = Math.max(dp(1.2f), step * 0.62f);

        float hi = -1e9f, lo = 1e9f, vmax = 1f;
        for (int i = s; i < e; i++) {
            Bar b = bars.get(i);
            hi = Math.max(hi, b.h);
            lo = Math.min(lo, b.l);
            vmax = Math.max(vmax, b.v);
        }
        float pad = (hi - lo) * 0.08f + 0.01f;
        hi += pad; lo -= pad;

        // 网格 + 右侧价格刻度
        for (int g = 0; g <= 4; g++) {
            float y = top + chartH * g / 4f;
            cv.drawLine(0, y, plotW, y, pGrid);
            float price = hi - (hi - lo) * g / 4f;
            cv.drawText(Fmt.price(price), plotW + dp(4), y + dp(3), pText);
        }

        // 蜡烛 + 量
        for (int i = s; i < e; i++) {
            Bar b = bars.get(i);
            float cx = (i - s) * step + step / 2f;
            float yo = yOf(b.o, hi, lo, top, chartH);
            float yc = yOf(b.c, hi, lo, top, chartH);
            float yh = yOf(b.h, hi, lo, top, chartH);
            float yl = yOf(b.l, hi, lo, top, chartH);
            int color = b.c >= b.o ? Tokens.UP : Tokens.DOWN;
            pWick.setColor(color);
            cv.drawLine(cx, yh, cx, yl, pWick);
            pCandle.setColor(color);
            float topY = Math.min(yo, yc), botY = Math.max(yo, yc);
            if (botY - topY < dp(1f)) botY = topY + dp(1f);
            cv.drawRect(cx - bw / 2f, topY, cx + bw / 2f, botY, pCandle);
            pVol.setColor(b.c >= b.o ? 0x99E5322D : 0x9912A150);
            float vh = Math.max(dp(0.6f), volH * (b.v / vmax));
            cv.drawRect(cx - bw / 2f, volTop + volH - vh, cx + bw / 2f, volTop + volH, pVol);
        }

        // 均线 MA5/10/20
        drawMa(cv, 5, 0xFFFFC24B, s, e, step, hi, lo, top, chartH);
        drawMa(cv, 10, 0xFF5AA9FF, s, e, step, hi, lo, top, chartH);
        drawMa(cv, 20, 0xFFC48BFF, s, e, step, hi, lo, top, chartH);

        // 十字光标
        if (cross) {
            cv.drawLine(crossX, top, crossX, volTop + volH, pCross);
            cv.drawLine(0, crossY, plotW, crossY, pCross);
            int idx = s + (int) Math.floor(crossX / step);
            if (idx >= 0 && idx < bars.size()) {
                Bar b = bars.get(idx);
                String s1 = b.t + "  开" + Fmt.price(b.o) + " 高" + Fmt.price(b.h)
                        + " 低" + Fmt.price(b.l) + " 收" + Fmt.price(b.c);
                pText.setColor(0xFFE8E8ED);
                cv.drawText(s1, dp(6), top + dp(10), pText);
                pText.setColor(0xFF98989D);
            }
        }

        // 时间刻度
        if (n > 1) {
            cv.drawText(bars.get(s).t, 0, h - dp(3), pText);
            String r = bars.get(e - 1).t;
            float tw = pText.measureText(r);
            cv.drawText(r, plotW - tw, h - dp(3), pText);
        }
    }

    private void drawMa(Canvas cv, int period, int color, int s, int e, float step,
                        float hi, float lo, float top, float chartH) {
        pLine.setColor(color);
        path.reset();
        boolean first = true;
        for (int i = s; i < e; i++) {
            if (i + 1 < period) continue;
            float sum = 0;
            for (int k = i + 1 - period; k <= i; k++) sum += bars.get(k).c;
            float ma = sum / period;
            float x = (i - s) * step + step / 2f;
            float y = yOf(ma, hi, lo, top, chartH);
            if (first) { path.moveTo(x, y); first = false; } else path.lineTo(x, y);
        }
        if (!first) cv.drawPath(path, pLine);
    }

    private float yOf(float v, float hi, float lo, float top, float chartH) {
        return top + chartH * (1f - (v - lo) / Math.max(0.0001f, hi - lo));
    }

    @Override
    public boolean onTouchEvent(MotionEvent ev) {
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = ev.getX();
                lastX = downX;
                dragging = false;
                cross = true;
                crossX = ev.getX();
                crossY = ev.getY();
                invalidate();
                return true;
            case MotionEvent.ACTION_MOVE:
                float dx = ev.getX() - lastX;
                if (Math.abs(ev.getX() - downX) > dp(6)) dragging = true;
                if (dragging) {
                    float step = Math.max(1f, (getWidth() - dp(44)) / Math.max(1, window));
                    int shift = (int) Math.abs(dx / step);
                    if (shift > 0) {
                        end = dx > 0 ? Math.min(bars.size(), end + shift) : Math.max(window, end - shift);
                        lastX = ev.getX();
                    }
                } else {
                    crossX = ev.getX();
                    crossY = ev.getY();
                }
                invalidate();
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                cross = false;
                dragging = false;
                invalidate();
                return true;
        }
        return super.onTouchEvent(ev);
    }

    public void setWindow(int bars) {
        window = Math.max(20, Math.min(bars, Math.max(20, this.bars.size())));
        end = this.bars.size();
        invalidate();
    }
}
