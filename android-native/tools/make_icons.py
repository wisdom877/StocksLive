#!/usr/bin/env python3
"""从 iOS/HD 的 1024 图标生成安卓 mipmap + adaptive icon 两层，保证与 iOS 版视觉一致。

用法：python3 tools/make_icons.py
输入：native/repo/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png（iOS 真图标）
输出：app/src/main/res/mipmap-*/ic_launcher[_round].png、ic_launcher_{bg,fg}.png、
      mipmap-anydpi-v26/ic_launcher.xml
"""
import os

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
REPO = os.path.dirname(ROOT)
SRC = os.path.join(REPO, "native/repo/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png")
RES = os.path.join(ROOT, "app/src/main/res")

LEGACY = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
LAYER = 432  # 108dp @ xxxhdpi


def box_blur(a, r):
    """对 (H,W) 或 (H,W,C) 做半径 r 的均值模糊（积分图，边界复制）。"""
    if a.ndim == 2:
        a = a[:, :, None]
        squeeze = True
    else:
        squeeze = False
    pad = np.pad(a, ((r + 1, r), (r + 1, r), (0, 0)), mode="edge")
    cs = np.cumsum(np.cumsum(pad, axis=0), axis=1)
    cs = np.pad(cs, ((1, 0), (1, 0), (0, 0)))
    h, w = a.shape[:2]
    k = 2 * r + 1
    out = (cs[k:k + h, k:k + w] - cs[0:h, k:k + w] - cs[k:k + h, 0:w] + cs[0:h, 0:w]) / (k * k)
    return out[:, :, 0] if squeeze else out


def main():
    im = Image.open(SRC).convert("RGB")
    if im.size != (1024, 1024):
        im = im.resize((1024, 1024), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32) / 255.0
    lum = a.mean(2)

    ink_mask = lum < 0.62           # 字标笔画
    ink = a[ink_mask].mean(0)       # 笔画本色（深紫）
    ink_lum = ink.mean()

    # 底：把字标抹掉，用“非笔画像素”做加权大半径均值，还原渐变
    fill_w = (~ink_mask).astype(np.float32)
    inner = box_blur(a * fill_w[:, :, None], 48) / np.maximum(box_blur(fill_w, 48), 1e-3)[:, :, None]
    plate = a * fill_w[:, :, None] + inner * (1 - fill_w[:, :, None])
    plate = box_blur(plate, 8)  # 抹平残影

    # 前景：alpha 由“底亮度 - 当前亮度”反推，保留抗锯齿
    plate_lum = plate.mean(2)
    alpha = np.clip((plate_lum - lum) / np.maximum(plate_lum - ink_lum, 1e-3), 0.0, 1.0)
    alpha = np.where(ink_mask, np.maximum(alpha, 0.35), alpha)

    # 1) 传统方形图标（API 24/25 与部分启动器使用）
    for d, px in LEGACY.items():
        out_dir = os.path.join(RES, "mipmap-" + d)
        os.makedirs(out_dir, exist_ok=True)
        im.resize((px, px), Image.LANCZOS).save(os.path.join(out_dir, "ic_launcher.png"), optimize=True)
        sq = Image.new("RGBA", (px, px), (0, 0, 0, 0))
        mask = Image.new("L", (px, px), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, px - 1, px - 1), fill=255)
        sq.paste(im.resize((px, px), Image.LANCZOS), (0, 0), mask)
        sq.save(os.path.join(out_dir, "ic_launcher_round.png"), optimize=True)

    # 2) adaptive icon 两层（API 26+）
    lay_dir = os.path.join(RES, "mipmap-xxxhdpi")
    os.makedirs(lay_dir, exist_ok=True)
    Image.fromarray((np.clip(plate, 0, 1) * 255).astype(np.uint8)).resize(
        (LAYER, LAYER), Image.LANCZOS).save(os.path.join(lay_dir, "ic_launcher_bg.png"), optimize=True)

    fg = Image.new("RGBA", (LAYER, LAYER), (0, 0, 0, 0))
    ys, xs = np.where(alpha > 0.02)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    glyph = np.zeros((y1 - y0 + 1, x1 - x0 + 1, 4), np.uint8)
    glyph[:, :, :3] = (np.clip(ink, 0, 1) * 255).astype(np.uint8)
    glyph[:, :, 3] = (alpha[y0:y1 + 1, x0:x1 + 1] * 255).astype(np.uint8)
    g = Image.fromarray(glyph, "RGBA")
    target_w = int(LAYER * 0.62)                      # 收进 72dp 安全区，不被圆形遮罩切边
    target_h = max(1, round(g.height * target_w / g.width))
    g = g.resize((target_w, target_h), Image.LANCZOS)
    fg.paste(g, ((LAYER - target_w) // 2, (LAYER - target_h) // 2), g)
    fg.save(os.path.join(lay_dir, "ic_launcher_fg.png"), optimize=True)

    anydpi = os.path.join(RES, "mipmap-anydpi-v26")
    os.makedirs(anydpi, exist_ok=True)
    with open(os.path.join(anydpi, "ic_launcher.xml"), "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="utf-8"?>\n'
                '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                '    <background android:drawable="@mipmap/ic_launcher_bg"/>\n'
                '    <foreground android:drawable="@mipmap/ic_launcher_fg"/>\n'
                '</adaptive-icon>\n')

    print("icons ok: legacy 5 densities + adaptive(bg/fg 432) + anydpi-v26")


if __name__ == "__main__":
    main()
