package com.yang.workbench;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.MotionEvent;
import android.view.View;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 自绘月历（对应 web 端 wkCalHtml）：周一起始、六行定高不跳动、
 * 今天描边、选中实心、有日程的日期下方一颗点（颜色可区分类型/班次）。
 */
public class MonthCal extends View {

    public interface OnPick { void onPick(String day); }

    private int year, month;               // month 1-12
    private String selected;               // yyyy-MM-dd
    private final Map<String, Integer> dots = new HashMap<>();  // day → 颜色
    private OnPick pick;

    private final Paint pText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pDim = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pFill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint pStroke = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();

    private float cellH, cellW, headH;
    private static final String[] WD = {"一", "二", "三", "四", "五", "六", "日"};

    public MonthCal(Context c) {
        super(c);
        Calendar now = Calendar.getInstance();
        year = now.get(Calendar.YEAR);
        month = now.get(Calendar.MONTH) + 1;
        selected = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(now.getTime());
    }

    public void setPickListener(OnPick l) { this.pick = l; }

    public void setMonth(int y, int m) {
        int mm = m;
        int yy = y;
        while (mm < 1) { mm += 12; yy--; }
        while (mm > 12) { mm -= 12; yy++; }
        year = yy; month = mm;
        invalidate();
    }

    public int year() { return year; }
    public int month() { return month; }

    public void setSelected(String day) { selected = day; invalidate(); }
    public String selected() { return selected; }

    /** marks: key 为 "yyyy-MM-dd"，value 为点的颜色。 */
    public void setMarks(Map<String, Integer> marks) {
        dots.clear();
        if (marks != null) dots.putAll(marks);
        invalidate();
    }

    private static String two(int v) { return v < 10 ? "0" + v : String.valueOf(v); }

    public static String key(int y, int m, int d) { return y + "-" + two(m) + "-" + two(d); }

    @Override protected void onMeasure(int wSpec, int hSpec) {
        int w = MeasureSpec.getSize(wSpec);
        float d = getResources().getDisplayMetrics().density;
        headH = 22 * d;
        cellH = 40 * d;
        cellW = w / 7f;
        setMeasuredDimension(w, (int) (headH + cellH * 6));
    }

    private Calendar first() {
        Calendar c = Calendar.getInstance();
        c.set(year, month - 1, 1, 0, 0, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c;
    }

    @Override protected void onDraw(Canvas cv) {try {

            float d = getResources().getDisplayMetrics().density;
            pDim.setColor(Ui.muted(getContext()));
            pDim.setTextSize(11 * d);
            pDim.setTextAlign(Paint.Align.CENTER);
            for (int i = 0; i < 7; i++) {
                cv.drawText(WD[i], cellW * i + cellW / 2f, headH - 6 * d, pDim);
            }

            Calendar f = first();
            int firstCol = (f.get(Calendar.DAY_OF_WEEK) + 5) % 7;   // 周一=0
            Calendar nc = (Calendar) f.clone();
            nc.add(Calendar.MONTH, 1);
            nc.add(Calendar.DAY_OF_MONTH, -1);
            int dim = nc.get(Calendar.DAY_OF_MONTH);

            Calendar today = Calendar.getInstance();
            String tk = key(today.get(Calendar.YEAR), today.get(Calendar.MONTH) + 1,
                    today.get(Calendar.DAY_OF_MONTH));

            pText.setTextSize(15 * d);
            pText.setTextAlign(Paint.Align.CENTER);
            for (int day = 1; day <= dim; day++) {
                int idx = firstCol + day - 1;
                int col = idx % 7, row = idx / 7;
                if (row > 5) break;
                float cx = cellW * col + cellW / 2f;
                float cy = headH + cellH * row + cellH / 2f - 2 * d;
                String k = key(year, month, day);
                boolean sel = k.equals(selected);
                boolean isToday = k.equals(tk);

                if (sel) {
                    pFill.setColor(Ui.dark(getContext()) ? 0xFFF5F5F7 : 0xFF1D1D1F);
                    cv.drawCircle(cx, cy, 15 * d, pFill);
                } else if (isToday) {
                    pStroke.setColor(Ui.muted(getContext()));
                    pStroke.setStyle(Paint.Style.STROKE);
                    pStroke.setStrokeWidth(Math.max(1, 1 * d));
                    cv.drawCircle(cx, cy, 15 * d, pStroke);
                }

                pText.setColor(sel ? (Ui.dark(getContext()) ? 0xFF000000 : 0xFFFFFFFF) : Ui.text(getContext()));
                Paint.FontMetrics fm = pText.getFontMetrics();
                cv.drawText(String.valueOf(day), cx, cy - (fm.ascent + fm.descent) / 2f, pText);

                Integer dot = dots.get(k);
                if (dot != null) {
                    pFill.setColor(dot);
                    cv.drawCircle(cx, cy + 19 * d, 2.2f * d, pFill);
                }
            }
        } catch (Throwable t) {
            Crash.log(getContext(), "MonthCal.onDraw", t);
        }
    }


    @Override public boolean onTouchEvent(MotionEvent e) {
        if (e.getAction() == MotionEvent.ACTION_UP) {
            float x = e.getX(), y = e.getY();
            if (y < headH) return true;
            int col = (int) (x / cellW);
            int row = (int) ((y - headH) / cellH);
            if (col < 0 || col > 6 || row < 0 || row > 5) return true;
            Calendar f = first();
            int firstCol = (f.get(Calendar.DAY_OF_WEEK) + 5) % 7;
            int day = row * 7 + col - firstCol + 1;
            Calendar nc = (Calendar) f.clone();
            nc.add(Calendar.MONTH, 1);
            nc.add(Calendar.DAY_OF_MONTH, -1);
            if (day >= 1 && day <= nc.get(Calendar.DAY_OF_MONTH)) {
                selected = key(year, month, day);
                invalidate();
                if (pick != null) pick.onPick(selected);
            }
            return true;
        }
        return true;
    }
}
