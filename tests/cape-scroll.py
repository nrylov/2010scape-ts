"""Vertical drift of the fire-cape lava pattern between frames (normalised cross-correlation of red-green inside a cape box).
usage: python3 tests/cape-scroll.py x0 x1 y0 y1 frame0.png frame1.png ...   prints dy (px, + = downward) per frame vs the first."""
import sys
import numpy as np
from PIL import Image
x0, x1, y0, y1 = map(int, sys.argv[1:5])
fr = [np.asarray(Image.open(f).convert('RGB')).astype(float) for f in sys.argv[5:]]
pat = lambda a: a[:, :, 0] - a[:, :, 1]
ref = pat(fr[0])[y0:y1, x0:x1]; ref = ref - ref.mean()
for i, f in enumerate(fr):
    p = pat(f); best = (-2, 0, 0)
    for dy in range(-(y1 - y0) // 2, (y1 - y0) // 2):
        for dx in range(-2, 3):
            b = p[y0 + dy:y1 + dy, x0 + dx:x1 + dx]
            if b.shape != ref.shape: continue
            b = b - b.mean(); c = (ref * b).sum() / np.sqrt((ref * ref).sum() * (b * b).sum() + 1e-9)
            if c > best[0]: best = (c, dy, dx)
    print(i, 'dy', best[1], 'dx', best[2], 'corr %.2f' % best[0])
