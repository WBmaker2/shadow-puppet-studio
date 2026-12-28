"""그림자 인형극 스튜디오 PWA 아이콘 생성 (외부 이미지·폰트 없음)."""
from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def make_icon(size: int, maskable: bool = False) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), "#1d1521")
    d = ImageDraw.Draw(img)

    # maskable은 가장자리 20% 안전 영역을 비우기 위해 화면을 더 작게 그린다.
    margin = s * (0.22 if maskable else 0.10)
    x0, y0, x1, y1 = margin, margin + s * 0.02, s - margin, s - margin - s * 0.02
    radius = (x1 - x0) * 0.08

    # 바깥 램프 빛
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.rounded_rectangle((x0 - s * 0.04, y0 - s * 0.04, x1 + s * 0.04, y1 + s * 0.04), radius=radius * 1.4, fill=(240, 182, 79, 90))
    glow = glow.filter(ImageFilter.GaussianBlur(s * 0.045))
    img.alpha_composite(glow)
    d = ImageDraw.Draw(img)

    # 막(스크린)
    d.rounded_rectangle((x0, y0, x1, y1), radius=radius, fill="#ffdf9e")
    # 위쪽은 밝고 아래쪽은 노을빛
    for i in range(int((y1 - y0) * 0.42)):
        t = i / max(1, (y1 - y0) * 0.42)
        yy = y1 - i
        col = (
            int(255 - 6 * t),
            int(223 - 38 * t),
            int(158 - 28 * t),
            255,
        )
        inset = radius * 0.55 if i < radius * 0.55 else radius * 0.25
        d.line((x0 + radius * 0.42, yy, x1 - radius * 0.42, yy), fill=col[:3] + (70,))
    d.rounded_rectangle((x0, y0, x1, y1), radius=radius, outline="#f0b64f", width=max(2, int(s * 0.016)))

    # 달
    r = (x1 - x0) * 0.095
    cx, cy = x1 - (x1 - x0) * 0.2, y0 + (y1 - y0) * 0.22
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill="#fff6df")
    d.ellipse((cx - r * 0.35, cy - r * 0.3, cx + r * 0.85, cy + r * 0.9), fill="#ffdf9e")

    # 토끼 실루엣
    ink = "#1d1521"
    deep = "#2a1f33"
    base_y = y1 - (y1 - y0) * 0.16
    px = x0 + (x1 - x0) * 0.42
    unit = (x1 - x0) / 100

    # 몸통
    d.ellipse((px - 23 * unit, base_y - 45 * unit, px + 23 * unit, base_y + 6 * unit), fill=deep)
    # 머리
    hx, hy = px + 2 * unit, base_y - 52 * unit
    d.ellipse((hx - 17 * unit, hy - 17 * unit, hx + 17 * unit, hy + 17 * unit), fill=ink)
    # 귀
    d.rounded_rectangle((hx - 11 * unit, hy - 47 * unit, hx - 3 * unit, hy - 6 * unit), radius=4 * unit, fill=ink)
    d.rounded_rectangle((hx + 4 * unit, hy - 50 * unit, hx + 12 * unit, hy - 7 * unit), radius=4 * unit, fill=ink)
    # 팔(달 쪽으로 든 손)
    d.line((px + 16 * unit, base_y - 30 * unit, px + 41 * unit, base_y - 52 * unit), fill=deep, width=int(7 * unit))
    d.ellipse((px + 36 * unit, base_y - 61 * unit, px + 46 * unit, base_y - 50 * unit), fill=deep)
    # 꼬리
    d.ellipse((px - 33 * unit, base_y - 16 * unit, px - 21 * unit, base_y - 4 * unit), fill="#3b2b45")
    # 발
    d.ellipse((px - 22 * unit, base_y - 6 * unit, px + 2 * unit, base_y + 8 * unit), fill=ink)
    d.ellipse((px + 2 * unit, base_y - 6 * unit, px + 26 * unit, base_y + 8 * unit), fill=ink)

    # 바닥 그림자
    d.rounded_rectangle((x0 + (x1 - x0) * 0.08, y1 - (y1 - y0) * 0.1, x1 - (x1 - x0) * 0.08, y1 - (y1 - y0) * 0.035), radius=unit * 4, fill=(42, 31, 51, 180))

    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    make_icon(192).save(OUT / "icon-192.png")
    make_icon(512).save(OUT / "icon-512.png")
    make_icon(512, maskable=True).save(OUT / "icon-maskable-512.png")
    print("icons written to", OUT)
