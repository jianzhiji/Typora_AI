# -*- coding: utf-8 -*-
"""生成 TyporaLite 应用图标（多尺寸 ICO，PNG 压缩格式）。"""
import struct
import zlib
from pathlib import Path

BG = (47, 111, 237)
WHITE = (255, 255, 255)
ORANGE = (255, 176, 32)


def in_round_rect(x, y, x0, y0, x1, y1, r):
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def color_at(x, y):
    # 32x32 设计坐标系
    if not in_round_rect(x, y, 1, 1, 31, 31, 8.5):
        return None
    if (7.6 <= x <= 24.4 and 9.2 <= y <= 12.7) or (14.1 <= x <= 17.9 and 12.7 <= y <= 24.4):
        return WHITE
    if (x - 24.4) ** 2 + (y - 22.6) ** 2 <= 2.4 ** 2:
        return ORANGE
    return BG


def render(size):
    ss = 4
    rows = []
    for py in range(size):
        row = bytearray()
        for px in range(size):
            r = g = b = a = 0
            for sy in range(ss):
                for sx in range(ss):
                    fx = (px + (sx + 0.5) / ss) / size * 32
                    fy = (py + (sy + 0.5) / ss) / size * 32
                    c = color_at(fx, fy)
                    if c is not None:
                        r += c[0]
                        g += c[1]
                        b += c[2]
                        a += 255
            n = ss * ss
            if a > 0:
                cnt = a // 255
                row += bytes((r // cnt, g // cnt, b // cnt, a // n))
            else:
                row += bytes((0, 0, 0, 0))
        rows.append(bytes(row))
    return rows


def png_bytes(size, rows):
    raw = b"".join(b"\x00" + row for row in rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def main():
    sizes = [16, 24, 32, 48, 64, 128, 256]
    images = []
    for s in sizes:
        png = png_bytes(s, render(s))
        images.append((s, png))
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = b""
    data = b""
    for s, png in images:
        dim = 0 if s >= 256 else s
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png), offset)
        offset += len(png)
        data += png
    ico = header + entries + data
    out = Path(__file__).resolve().parent.parent / "app" / "assets" / "icon.ico"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(ico)
    # 另存一份 256 PNG 供页面/文档使用
    png_out = out.with_name("icon.png")
    png_out.write_bytes(images[-1][1])
    print("icon written:", out, len(ico), "bytes")


if __name__ == "__main__":
    main()
