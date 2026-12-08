# -*- coding: utf-8 -*-
"""从源图生成 Windows 多尺寸 ico 与 png（Local Link 图标）

定位方式：找橙色主体像素的包围盒（方块本体是深色，靠亮橙描边定位），
再把包围盒扩成正方形，保证图标内容完整不被裁切。
"""
import os
import sys
from PIL import Image

SRC = sys.argv[1] if len(sys.argv) > 1 else r"build/icon-src.jpg"
OUT_ICO = sys.argv[2] if len(sys.argv) > 2 else r"build/icon.ico"
OUT_PNG = sys.argv[3] if len(sys.argv) > 3 else r"build/icon.png"

SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]

img = Image.open(SRC).convert("RGBA")
W, H = img.size
print(f"source: {W}x{H}")

px = img.load()

# 找橙色/亮色主体像素（R 明显高于 B，且足够亮）
minx, miny, maxx, maxy = W, H, -1, -1
for y in range(0, H, 2):
    for x in range(0, W, 2):
        r, g, b, a = px[x, y]
        if a > 40 and r > 140 and r - b > 45:
            if x < minx:
                minx = x
            if x > maxx:
                maxx = x
            if y < miny:
                miny = y
            if y > maxy:
                maxy = y

if maxx < 0:
    print("未找到橙色主体，退化为整图缩放")
    box = (0, 0, W, H)
else:
    print(f"橙色主体包围盒: ({minx},{miny})-({maxx},{maxy})")
    # 扩成正方形，中心取包围盒中心
    cx, cy = (minx + maxx) // 2, (miny + maxy) // 2
    half = max(maxx - minx, maxy - miny) // 2
    # 加 9% 呼吸留白，避免描边贴边
    half = int(half * 1.09)
    box = (cx - half, cy - half, cx + half, cy + half)
    # 越界则整体平移回图内
    if box[0] < 0:
        box = (0, box[1], box[2] - box[0], box[3])
    if box[1] < 0:
        box = (box[0], 0, box[2], box[3] - box[1])
    if box[2] > W:
        box = (box[0] - (box[2] - W), box[1], W, box[3])
    if box[3] > H:
        box = (box[0], box[1] - (box[3] - H), box[2], H)
    # 强制正方形
    side = min(box[2] - box[0], box[3] - box[1])
    box = (box[0], box[1], box[0] + side, box[1] + side)

print(f"裁剪框: {box} -> {box[2]-box[0]}x{box[3]-box[1]}")
cropped = img.crop(box)

os.makedirs(os.path.dirname(OUT_ICO), exist_ok=True)

big = cropped.resize((256, 256), Image.LANCZOS)
big.save(OUT_PNG, "PNG")

frames = [cropped.resize((s, s), Image.LANCZOS) for s in SIZES]
frames[-1].save(OUT_ICO, format="ICO", sizes=[(s, s) for s in SIZES],
                append_images=frames[:-1])
print(f"wrote {OUT_ICO} ({os.path.getsize(OUT_ICO)} bytes)")
print(f"wrote {OUT_PNG} ({os.path.getsize(OUT_PNG)} bytes)")
