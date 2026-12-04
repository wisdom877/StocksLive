package com.yang.workbench;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 原生 K 线（对应 web app-chart.js 的默认形态）：
 * 主图蜡烛 + MA5/10/20、量副图、MACD(12,26,9) 副图；拖动平移、双指缩放、长按十字光标。
 */
public class KlineView extends View {

    public static class Bar {
        public String t;
        public float o, h, l, c, v;
    }

    private final List<Bar> bars = new ArrayList<>();
    private float[] dif = new float[0], dea = new float[0], macd = new float[0];
    private int window = 60;
    private int end = 0;
    private float downX, lastX;
    private boolean dragging, cross, scaling;
    private float crossX, crossY;

    private final Paint pCandle = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pWick = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pGrid = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pLine = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pVol = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pCross = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private final ScaleGestureDetector scale;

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
        scale = new ScaleGestureDetector(c, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override public boolean onScale(ScaleGestureDetector d) {
                scaling = true;
                cross = false;
                int target = Math.round(window / d.getScaleFactor());
                window = Math.max(20, Math.min(240, target));
                end = Math.min(bars.size(), Math.max(window, end));
                invalidate();
                return true;
            }
        });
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
        computeMacd();
        invalidate();
    }

    /** MACD(12,26,9)：DIF=EMA12-EMA26，DEA=EMA9(DIF)，柱=2×(DIF-DEA)。 */
    private void computeMacd() {
        int n = bars.size();
        dif = new float[n];
        dea = new float[n];
        macd = new float[n];
        if (n == 0) return;
        float e12 = bars.get(0).c, e26 = bars.get(0).c, d = 0f;
        for (int i = 0; i < n; i++) {
            float c = bars.get(i).c;
            e12 = e12 + (c - e12) * 2f / 13f;
            e26 = e26 + (c - e26) * 2f / 27f;
            dif[i] = e12 - e26;
            d = d + (dif[i] - d) * 2f / 10f;
            dea[i] = d;
            macd[i] = (dif[i] - dea[i]) * 2f;
        }
    }

    private int start() { return Math.max(0, end - window); }

    @Override protected void onDraw(Canvas cv) {try {

            super.onDraw(cv);
            int w = getWidth(), h = getHeight();
            if (bars.isEmpty() || w == 0) return;
            float rightPad = dp(44), top = dp(8), bottom = dp(15);
            float total = h - top - bottom;
            float priceH = total * 0.56f;
            float volH = total * 0.14f;
            float macdH = total - priceH - volH - dp(18);
            float volTop = top + priceH + dp(8);
            float macdTop = volTop + volH + dp(10);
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
            for (int i = s; i < e; i++) {
                hi = Math.max(hi, Math.max(dif[i], dea[i]));
                lo = Math.min(lo, Math.min(dif[i], dea[i]));
            }
            float pad = (hi - lo) * 0.08f + 0.01f;
            float hiP = hi + pad, loP = lo - pad;

            for (int g = 0; g <= 4; g++) {
                float y = top + priceH * g / 4f;
                cv.drawLine(0, y, plotW, y, pGrid);
                cv.drawText(Fmt.price(hiP - (hiP - loP) * g / 4f), plotW + dp(4), y + dp(3), pText);
            }
            // 量副图与 MACD 分隔
            cv.drawLine(0, volTop - dp(4), plotW, volTop - dp(4), pGrid);
            cv.drawLine(0, macdTop - dp(5), plotW, macdTop - dp(5), pGrid);
            pText.setColor(0xFF6E6E73);
            cv.drawText("VOL", dp(2), volTop + dp(8), pText);
            cv.drawText("MACD(12,26,9)", dp(2), macdTop + dp(8), pText);
            pText.setColor(0xFF98989D);

            for (int i = s; i < e; i++) {
                Bar b = bars.get(i);
                float cx = (i - s) * step + step / 2f;
                float yo = yOf(b.o, hiP, loP, top, priceH);
                float yc = yOf(b.c, hiP, loP, top, priceH);
                float yh = yOf(b.h, hiP, loP, top, priceH);
                float yl = yOf(b.l, hiP, loP, top, priceH);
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

            drawMa(cv, 5, 0xFFFFC24B, s, e, step, hiP, loP, top, priceH);
            drawMa(cv, 10, 0xFF5AA9FF, s, e, step, hiP, loP, top, priceH);
            drawMa(cv, 20, 0xFFC48BFF, s, e, step, hiP, loP, top, priceH);

            // MACD：正负分别按上下半区缩放，柱体居中
            float mmax = 0.0001f;
            for (int i = s; i < e; i++) mmax = Math.max(mmax, Math.max(Math.abs(macd[i]), Math.max(Math.abs(dif[i]), Math.abs(dea[i]))));
            float zeroY = macdTop + macdH / 2f;
            cv.drawLine(0, zeroY, plotW, zeroY, pGrid);
            pLine.setColor(0xFFFFC24B);
            path.reset();
            boolean first = true;
            for (int i = s; i < e; i++) {
                float x = (i - s) * step + step / 2f;
                float y = zeroY - (dif[i] / mmax) * (macdH / 2f - dp(2));
                if (first) { path.moveTo(x, y); first = false; } else path.lineTo(x, y);
            }
            if (!first) cv.drawPath(path, pLine);
            pLine.setColor(0xFF5AA9FF);
            path.reset();
            first = true;
            for (int i = s; i < e; i++) {
                float x = (i - s) * step + step / 2f;
                float y = zeroY - (dea[i] / mmax) * (macdH / 2f - dp(2));
                if (first) { path.moveTo(x, y); first = false; } else path.lineTo(x, y);
            }
            if (!first) cv.drawPath(path, pLine);
            for (int i = s; i < e; i++) {
                float x = (i - s) * step + step / 2f;
                float y = zeroY - (macd[i] / mmax) * (macdH / 2f - dp(2));
                pCandle.setColor(macd[i] >= 0 ? 0xCCE5322D : 0xCC12A150);
                cv.drawRect(x - bw / 2f, Math.min(zeroY, y), x + bw / 2f, Math.max(zeroY, y) + (Math.abs(y - zeroY) < dp(0.8f) ? dp(0.8f) : 0), pCandle);
            }

            if (cross) {
                cv.drawLine(crossX, top, crossX, macdTop + macdH, pCross);
                cv.drawLine(0, crossY, plotW, crossY, pCross);
                int idx = s + (int) Math.floor(crossX / step);
                if (idx >= 0 && idx < bars.size()) {
                    Bar b = bars.get(idx);
                    String s1 = b.t + "  开" + Fmt.price(b.o) + " 高" + Fmt.price(b.h)
                            + " 低" + Fmt.price(b.l) + " 收" + Fmt.price(b.c);
                    String s2 = "DIF " + String.format(java.util.Locale.CHINA, "%.3f", dif[idx])
                            + "  DEA " + String.format(java.util.Locale.CHINA, "%.3f", dea[idx])
                            + "  MACD " + String.format(java.util.Locale.CHINA, "%.3f", macd[idx]);
                    pText.setColor(0xFFE8E8ED);
                    cv.drawText(s1, dp(6), top + dp(10), pText);
                    pText.setColor(0xFF98989D);
                    cv.drawText(s2, dp(6), macdTop + dp(10), pText);
                }
            }

            if (n > 1) {
                cv.drawText(bars.get(s).t, 0, h - dp(3), pText);
                String r = bars.get(e - 1).t;
                cv.drawText(r, plotW - pText.measureText(r), h - dp(3), pText);
            }
        } catch (Throwable t) {
            Crash.log(getContext(), "KlineView.onDraw", t);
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

    @Override public boolean onTouchEvent(MotionEvent ev) {
        scale.onTouchEvent(ev);
        if (ev.getPointerCount() > 1) {
            cross = false;
            invalidate();
            return true;
        }
        if (scaling) {
            if (ev.getActionMasked() == MotionEvent.ACTION_UP || ev.getActionMasked() == MotionEvent.ACTION_CANCEL) scaling = false;
            return true;
        }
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

    public int window() { return window; }
}
