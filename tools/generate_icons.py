"""使用标准库生成扩展 PNG 图标，无需额外依赖。"""
from pathlib import Path
import math
import struct
import zlib

ROOT = Path(__file__).resolve().parents[1] / 'extension' / 'assets'

def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

def distance_to_segment(x, y, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0, min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - a[0] - t * dx, y - a[1] - t * dy)

def generate(size):
    segments = list(zip([(25, 32), (36, 72), (50, 44), (64, 72)], [(36, 72), (50, 44), (64, 72), (75, 32)]))
    rows = bytearray()
    for py in range(size):
        rows.append(0)
        for px in range(size):
            x, y = (px + 0.5) * 100 / size, (py + 0.5) * 100 / size
            edge = math.hypot(max(18 - x, 0, x - 82), max(18 - y, 0, y - 82))
            alpha = 255 if edge < 17 else 0
            color = (int(80 + y * .2), int(128 + x * .35), int(208 + y * .15), alpha)
            if min(distance_to_segment(x, y, a, b) for a, b in segments) < 4:
                color = (246, 253, 255, alpha)
            rows.extend(color)
    header = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    (ROOT / f'icon{size}.png').write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(bytes(rows))) + chunk(b'IEND', b''))

ROOT.mkdir(parents=True, exist_ok=True)
for dimension in (16, 48, 128):
    generate(dimension)
