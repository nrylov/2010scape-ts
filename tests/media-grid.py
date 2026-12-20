"""W04: per-slot comparison on the 4x7 inventory grid. usage: python3 tests/media-grid.py ref.png icons.json x0 y0   (x0,y0 = top-left of slot 0's 36x32 sprite)"""
import json, sys, base64, io
import numpy as np
from PIL import Image
ref = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(int)
icons = json.load(open(sys.argv[2])); X0 = int(sys.argv[3]); Y0 = int(sys.argv[4])
def img(u): return np.asarray(Image.open(io.BytesIO(base64.b64decode(u.split(',')[1]))).convert('RGBA')).astype(int)
tot = []
print('slot key | cost@0 (mean |d| per opaque px, 0..765) | best shift (dx,dy) cost | %px within 12/chan @0')
for idx, (k, u) in enumerate(icons.items()):
    x = X0 + 42 * (idx % 4); y = Y0 + 36 * (idx // 4)
    a = img(u); m = a[..., 3] > 0
    def cost(dx, dy):
        r = ref[y + dy:y + dy + 32, x + dx:x + dx + 36]
        d = np.abs(r - a[..., :3]).sum(-1)
        return (d * m).sum() / m.sum(), d
    c0, d0 = cost(0, 0)
    best = min(((cost(dx, dy)[0], dx, dy) for dx in range(-2, 3) for dy in range(-2, 3)))
    within = float(((d0 <= 36) & m).sum() / m.sum()) * 100
    tot.append((c0, best[0], within))
    print(f'{idx:2d} {k.split("|")[0]:>8}|{k.split("|")[1]:<8} {c0:6.1f}   {best[1]:+d},{best[2]:+d} {best[0]:6.1f}   {within:5.1f}')
print('MEAN cost@0 %.1f  best %.1f  within %.1f' % tuple(np.mean(tot, 0)))
