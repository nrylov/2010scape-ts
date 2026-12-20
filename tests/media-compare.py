"""W04: compare our icon canvases (local/w04/icons.json) against the original client screenshot (ref image). usage: python3 tests/media-compare.py local/w04/ref-inv.png x0 y0 x1 y1"""
import json, sys, base64, io
import numpy as np
from PIL import Image
from numpy.lib.stride_tricks import sliding_window_view
ref = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(np.int16)
x0, y0, x1, y1 = map(int, sys.argv[2:6])
region = ref[y0:y1, x0:x1]
icons = json.load(open('local/w04/icons.json'))
seen = set(); rows = []
for key, url in icons.items():
    im = np.asarray(Image.open(io.BytesIO(base64.b64decode(url.split(',')[1]))).convert('RGBA')).astype(np.int16)
    mask = im[..., 3] > 0
    if mask.sum() < 20: continue
    win = sliding_window_view(region, (32, 36), axis=(0, 1))  # (H', W', 3, 32, 36)
    win = np.transpose(win, (0, 1, 3, 4, 2))
    d = np.abs(win - im[..., :3][None, None]).sum(-1)
    cost = (d * mask).sum((-1, -2)) / mask.sum()
    iy, ix = np.unravel_index(np.argmin(cost), cost.shape)
    best = d[iy, ix][mask]
    exact = float((best == 0).mean()); close = float((best <= 24).mean())
    # silhouette: ref pixels differing from the panel background around the sprite are not isolated here, so report masked stats only
    rows.append((key, x0 + ix, y0 + iy, round(float(cost[iy, ix]), 1), round(exact * 100, 1), round(close * 100, 1), int(mask.sum())))
print('key | ref x,y | mean |dRGB| per px | %exact | %within 8/chan | opaque px')
for r in rows: print(f'{r[0]:<26} {r[1]},{r[2]}  {r[3]:>6}  {r[4]:>5}  {r[5]:>5}  {r[6]}')
print('MEAN of mean-abs-diff', round(float(np.mean([r[3] for r in rows])), 1), 'mean exact %', round(float(np.mean([r[4] for r in rows])), 1), 'mean within-8 %', round(float(np.mean([r[5] for r in rows])), 1))
