# -*- coding: utf-8 -*-
"""
生成「汽车零部件数字设计平台」软件设计模块图（树形结构图）
风格参照：白底、黑框、层级树、竖排文字
输出：release/图2.1 软件设计模块图.png
"""
import os
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'release')
OUT_FILE = os.path.join(OUT_DIR, '图2.1 软件设计模块图.png')

S = 2  # 超采样倍数
W, H = 2060, 880
BOLD = max(1, int(1.0 * S))  # 加粗描边宽度

FONT_PATHS = [
    r'C:\Windows\Fonts\simsun.ttc',
    r'C:\Windows\Fonts\simhei.ttf',
    r'C:\Windows\Fonts\msyh.ttc',
]


def load_font(size):
    for p in FONT_PATHS:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                continue
    return ImageFont.load_default()


class Box:
    def __init__(self, cx, top, w, h, text, font, vertical=True, bold=False):
        self.cx, self.top, self.w, self.h = cx, top, w, h
        self.text, self.font = text, font
        self.vertical, self.bold = vertical, bold

    @property
    def left(self):
        return self.cx - self.w / 2

    @property
    def right(self):
        return self.cx + self.w / 2

    @property
    def bottom(self):
        return self.top + self.h

    @property
    def cy(self):
        return self.top + self.h / 2


def draw_vertical_text(img, box, color=(0, 0, 0)):
    """竖排文字：汉字逐字正立、自上而下堆叠；连续的英文/数字整体旋转 90° 后嵌入"""
    f = box.font
    d = ImageDraw.Draw(img)

    # ---- 切分为「汉字段」与「西文段」----
    segs = []
    cur_t, cur_s = None, ''
    for ch in box.text:
        t = 'ascii' if ord(ch) < 128 else 'cjk'
        if t != cur_t and cur_s:
            segs.append((cur_t, cur_s))
            cur_s = ''
        cur_t = t
        cur_s += ch
    if cur_s:
        segs.append((cur_t, cur_s))

    # ---- 预估每段高度 ----
    cjk_step = int(f.size * 1.12)          # 汉字行距
    blocks = []
    for t, s in segs:
        if t == 'cjk':
            blocks.append(('cjk', list(s), cjk_step * len(s)))
        else:
            bbox = d.textbbox((0, 0), s, font=f)
            w = bbox[2] - bbox[0]
            h = bbox[3] - bbox[1]
            pad = 4
            tmp = Image.new('RGBA', (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
            td = ImageDraw.Draw(tmp)
            td.text((pad - bbox[0], pad - bbox[1]), s, font=f, fill=color,
                    stroke_width=BOLD, stroke_fill=color)
            rot = tmp.rotate(-90, expand=True)
            blocks.append(('rot', rot, rot.height))

    total = sum(b[2] for b in blocks)
    y = box.cy * S - total / 2

    # ---- 逐块绘制 ----
    for kind, payload, h in blocks:
        if kind == 'cjk':
            for ch in payload:
                bbox = d.textbbox((0, 0), ch, font=f)
                cw = bbox[2] - bbox[0]
                ch_h = bbox[3] - bbox[1]
                px = int(box.cx * S - cw / 2 - bbox[0])
                py = int(y + (cjk_step - ch_h) / 2 - bbox[1])
                d.text((px, py), ch, font=f, fill=color,
                       stroke_width=BOLD, stroke_fill=color)
                y += cjk_step
        else:
            px = int(box.cx * S - payload.width / 2)
            img.alpha_composite(payload, (px, int(y)))
            y += h


def draw_horizontal_text(img, box, color=(0, 0, 0)):
    d = ImageDraw.Draw(img)
    f = box.font
    bbox = d.textbbox((0, 0), box.text, font=f)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    x = box.cx * S - tw / 2 - bbox[0]
    y = box.cy * S - th / 2 - bbox[1]
    d.text((x, y), box.text, font=f, fill=color,
           stroke_width=BOLD, stroke_fill=color)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    img = Image.new('RGBA', (W * S, H * S), (255, 255, 255, 255))
    d = ImageDraw.Draw(img)

    f0 = load_font(33 * S)
    f1 = load_font(32 * S)
    f2 = load_font(37 * S)
    f3 = load_font(35 * S)

    # ---------- 节点定义 ----------
    # L0
    root = Box(1010, 45, 220, 54, '系统首页', f0, vertical=False)

    # L1
    m1 = Box(545, 172, 250, 58, '设计计算模块', f1, vertical=False)
    m2 = Box(1410, 172, 226, 60, '数据管理模块', f1, vertical=False)
    m3 = Box(1895, 172, 190, 60, '系统管理', f1, vertical=False)

    # L2（竖排）
    L2_TOP, L2_W, L2_H = 288, 100, 278
    n_param = Box(110, L2_TOP, L2_W, L2_H, '参数输入处理', f2)
    n_formula = Box(286, L2_TOP, L2_W, L2_H, '公式计算', f2)
    n_fluid = Box(462, L2_TOP, L2_W, L2_H, '流体设计', f2)
    n_struct = Box(638, L2_TOP, L2_W, L2_H, '结构设计', f2)
    n_nvh = Box(814, L2_TOP, L2_W, L2_H, 'NVH设计', f2)
    n_calib = Box(990, L2_TOP, L2_W, L2_H, '标定优化', f2)

    n_proj = Box(1130, L2_TOP, L2_W, L2_H, '项目管理', f2)
    n_asset = Box(1270, L2_TOP, L2_W, L2_H, '数据资产维护', f2)
    n_hist = Box(1410, L2_TOP, L2_W, L2_H, '计算历史', f2)
    n_know = Box(1550, L2_TOP, L2_W, L2_H, '知识经验库', f2)
    n_mat = Box(1690, L2_TOP, L2_W, L2_H, '材料库', f2)

    n_basic = Box(1830, L2_TOP, L2_W, L2_H, '基础信息维护', f2)
    n_log = Box(1960, L2_TOP, L2_W, L2_H, '日志与诊断', f2)

    # L3（竖排，成对挂在下层）
    L3_TOP, L3_W, L3_H = 608, 80, 228
    pairs = [
        (n_param, Box(68, L3_TOP, L3_W, L3_H, '参数校验', f3),
                  Box(152, L3_TOP, L3_W, L3_H, '单位换算', f3)),
        (n_formula, Box(244, L3_TOP, L3_W, L3_H, '公式注册', f3),
                    Box(328, L3_TOP, L3_W, L3_H, '表达式求值', f3)),
        (n_fluid, Box(420, L3_TOP, L3_W, L3_H, '流阻计算', f3),
                  Box(504, L3_TOP, L3_W, L3_H, '压降校核', f3)),
        (n_struct, Box(596, L3_TOP, L3_W, L3_H, '强度校核', f3),
                   Box(680, L3_TOP, L3_W, L3_H, '模态计算', f3)),
        (n_nvh, Box(772, L3_TOP, L3_W, L3_H, '传递损失', f3),
                Box(856, L3_TOP, L3_W, L3_H, '消音器设计', f3)),
        (n_calib, Box(948, L3_TOP, L3_W, L3_H, '标定求解', f3),
                  Box(1032, L3_TOP, L3_W, L3_H, '智能优化', f3)),
    ]

    line_color = (60, 60, 60)
    lw = max(1, int(1.4 * S))

    # ---------- 连线 ----------
    # 根 → L1（总线式）
    bus_y = 136
    d.line([(750 * S, root.bottom * S), (750 * S, bus_y * S)], fill=line_color, width=lw)
    d.line([(m1.cx * S, bus_y * S), (m3.cx * S, bus_y * S)], fill=line_color, width=lw)
    for b in (m1, m2, m3):
        d.line([(b.cx * S, bus_y * S), (b.cx * S, b.top * S)], fill=line_color, width=lw)

    # L1 → L2（分组总线）
    group1 = [n_param, n_formula, n_fluid, n_struct, n_nvh, n_calib]
    group2 = [n_proj, n_asset, n_hist, n_know, n_mat]
    group3 = [n_basic, n_log]
    for parent, group in ((m1, group1), (m2, group2), (m3, group3)):
        gy = parent.bottom + 26
        d.line([(parent.cx * S, parent.bottom * S), (parent.cx * S, gy * S)], fill=line_color, width=lw)
        d.line([(group[0].cx * S, gy * S), (group[-1].cx * S, gy * S)], fill=line_color, width=lw)
        for b in group:
            d.line([(b.cx * S, gy * S), (b.cx * S, b.top * S)], fill=line_color, width=lw)

    # L2 → L3（成对）
    for parent, left, right in pairs:
        my = parent.bottom + 22
        d.line([(parent.cx * S, parent.bottom * S), (parent.cx * S, my * S)], fill=line_color, width=lw)
        d.line([(left.cx * S, my * S), (right.cx * S, my * S)], fill=line_color, width=lw)
        for b in (left, right):
            d.line([(b.cx * S, my * S), (b.cx * S, b.top * S)], fill=line_color, width=lw)

    # ---------- 画框 ----------
    all_boxes = [root, m1, m2, m3, n_param, n_formula, n_fluid, n_struct, n_nvh, n_calib,
                 n_proj, n_asset, n_hist, n_know, n_mat, n_basic, n_log]
    for _, a, b in pairs:
        all_boxes += [a, b]

    for b in all_boxes:
        d.rectangle(
            [b.left * S, b.top * S, b.right * S, b.bottom * S],
            fill=(255, 255, 255, 255),
            outline=(0, 0, 0),
            width=max(1, int(1.6 * S)),
        )

    # ---------- 写字 ----------
    for b in all_boxes:
        if b.vertical:
            draw_vertical_text(img, b)
        else:
            draw_horizontal_text(img, b)

    final = img.convert('RGB')
    final.save(OUT_FILE, dpi=(200, 200))
    print('OK ->', OUT_FILE, final.size)


if __name__ == '__main__':
    main()
