package com.yang.workbench;

/**
 * 设计令牌：逐条对应 web/static/style.css 的 --var（深色为默认，因为手机端默认深色）。
 * 只在 tools/tokens_from_css.py 判为「过期」时人工核对，不随意改值。
 */
public final class Tokens {
    private Tokens() {}

    // 深色（默认）
    public static final int BG        = 0xFF000000; // --bg (dark)
    public static final int CARD      = 0xFF1C1C1E; // --card (dark)
    public static final int TEXT      = 0xFFF5F5F7; // --text (dark)
    public static final int MUTED     = 0xFF98989D; // --muted (dark)
    public static final int LINE      = 0x1FFFFFFF; // --line  rgba(255,255,255,.12)
    public static final int UP        = 0xFFE5322D; // --up   红涨
    public static final int DOWN      = 0xFF12A150; // --down 绿跌
    public static final int NOTE      = 0xFFFFB340; // --note
    public static final int OK        = 0xFF7EE0A1; // --ok (dark)
    public static final int GLASS_TOP = 0x18FFFFFF; // --glass-bg 上缘
    public static final int GLASS_BTN = 0x0CFFFFFF; // --glass-bg 下缘
    public static final int GLASS_LINE= 0x24FFFFFF; // --glass-line (dark)

    // 浅色
    public static final int L_BG      = 0xFFF5F5F7;
    public static final int L_CARD    = 0xFFFFFFFF;
    public static final int L_TEXT    = 0xFF1D1D1F;
    public static final int L_MUTED   = 0xFF86868B;
    public static final int L_LINE    = 0x14000000;

    // 尺寸（dp）
    public static final float RADIUS      = 16f;  // --radius
    public static final float RADIUS_PILL = 999f;
    public static final float GAP         = 12f;  // 卡片间距 12px
    public static final float PAD         = 16f;  // 页边距
    public static final float CARD_PAD    = 16f;
    public static final float NAV_H       = 58f;
    public static final float TOUCH       = 44f;

    // 字号（sp）
    public static final float FS_TITLE = 20f;
    public static final float FS_HEAD  = 17f;
    public static final float FS_BODY  = 15f;
    public static final float FS_SUB   = 13f;
    public static final float FS_MINI  = 11f;

    // 动效
    public static final int ANIM_FAST = 180;
    public static final int ANIM_MID  = 240;
    public static final int ANIM_SLOW = 320;
}
