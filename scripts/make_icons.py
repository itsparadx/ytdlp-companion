"""Draws extension/icons/*.png (a download arrow above a progress bar)."""

import struct
import zlib
from pathlib import Path

GREEN, WHITE, PALE = (11, 107, 87), (255, 255, 255), (126, 190, 174)
OUT = Path(__file__).resolve().parent.parent / "extension/icons"
SAMPLES = 4


def in_round_rect(x, y, left, top, right, bottom, radius):
    if not (left <= x <= right and top <= y <= bottom):
        return False
    dx = max(left + radius - x, 0, x - (right - radius))
    dy = max(top + radius - y, 0, y - (bottom - radius))
    return dx * dx + dy * dy <= radius * radius


def color_at(x, y):
    """Color at a point in the unit square, or None where transparent."""
    if not in_round_rect(x, y, 0, 0, 1, 1, 0.22):
        return None
    if in_round_rect(x, y, 0.43, 0.16, 0.57, 0.42, 0.02):
        return WHITE
    if 0.38 <= y <= 0.63 and abs(x - 0.5) <= 0.63 - y:
        return WHITE
    if in_round_rect(x, y, 0.2, 0.73, 0.8, 0.84, 0.055):
        return WHITE if x < 0.58 else PALE
    return GREEN


def render(size):
    rows = bytearray()
    steps = [(i + 0.5) / SAMPLES for i in range(SAMPLES)]
    for py in range(size):
        rows.append(0)
        for px in range(size):
            hits = [color_at((px + sx) / size, (py + sy) / size) for sx in steps for sy in steps]
            solid = [hit for hit in hits if hit]
            count = len(solid) or 1
            rows += bytes(sum(color[i] for color in solid) // count for i in range(3))
            rows.append(255 * len(solid) // len(hits))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    body = zlib.compress(bytes(rows), 9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", body) + chunk(b"IEND", b"")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        (OUT / f"{size}.png").write_bytes(render(size))
