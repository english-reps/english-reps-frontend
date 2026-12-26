#!/usr/bin/env python3
"""Generate opaque PNG PWA icons matching public/favicon.svg."""

import math
from pathlib import Path

from PIL import Image, ImageDraw

BG = (34, 33, 60)  # #22213c
ORANGE = (255, 150, 84)  # #ff9654
SUPERSAMPLE = 4

SVG_CENTER_X = 20.0
SVG_CENTER_Y = 21.5
SVG_HEIGHT = 39.0


def arc_points(
    cx: float,
    cy: float,
    radius: float,
    start_deg: float,
    end_deg: float,
    steps: int = 24,
) -> list[tuple[float, float]]:
    return [
        (
            cx + radius * math.cos(math.radians(start_deg + (end_deg - start_deg) * i / steps)),
            cy + radius * math.sin(math.radians(start_deg + (end_deg - start_deg) * i / steps)),
        )
        for i in range(steps + 1)
    ]


def render_icon(size: int, height_ratio: float) -> Image.Image:
    canvas_size = size * SUPERSAMPLE
    scale = (canvas_size * height_ratio) / SVG_HEIGHT
    cx = canvas_size / 2.0
    cy = canvas_size / 2.0

    def tx(x: float, y: float) -> tuple[float, float]:
        return (
            cx + (x - SVG_CENTER_X) * scale,
            cy + (y - SVG_CENTER_Y) * scale,
        )

    img = Image.new("RGB", (canvas_size, canvas_size), BG)
    draw = ImageDraw.Draw(img)

    # Bookmark silhouette matching public/favicon.svg viewBox 0 0 40 44
    pts: list[tuple[float, float]] = []
    # Top-left corner: (3, 6) -> (7, 2), radius 4 around (7, 6)
    pts.extend(arc_points(7.0, 6.0, 4.0, 180.0, 270.0))
    # Top-right corner: (34, 2) -> (37, 5), radius 3 around (34, 5)
    pts.extend(arc_points(34.0, 5.0, 3.0, 270.0, 360.0))
    # Bottom-right tip, V-notch vertex, bottom-left tip
    pts.extend(arc_points(36.0, 40.0, 1.0, 0.0, 120.0, steps=12))
    pts.append((20.0, 32.0))
    pts.extend(arc_points(4.0, 40.0, 1.0, 60.0, 180.0, steps=12))

    draw.polygon([tx(x, y) for x, y in pts], fill=ORANGE)

    bars = [
        [(12.0, 9.0), (30.0, 9.0), (28.0, 13.0), (10.0, 13.0)],
        [(12.0, 16.0), (26.0, 16.0), (24.0, 20.0), (10.0, 20.0)],
        [(12.0, 23.0), (30.0, 23.0), (28.0, 27.0), (10.0, 27.0)],
    ]
    for bar in bars:
        draw.polygon([tx(x, y) for x, y in bar], fill=BG)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    public_dir = Path(__file__).resolve().parent.parent / "public"
    targets = [
        ("apple-touch-icon.png", 180, 0.64),
        ("pwa-192x192.png", 192, 0.64),
        ("pwa-512x512.png", 512, 0.64),
        ("pwa-maskable-512x512.png", 512, 0.52),
    ]
    for filename, size, ratio in targets:
        out_path = public_dir / filename
        icon = render_icon(size, ratio)
        icon.save(out_path, format="PNG", optimize=True)
        print(f"wrote {out_path} ({icon.size[0]}x{icon.size[1]})")


if __name__ == "__main__":
    main()
