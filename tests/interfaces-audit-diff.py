"""Compares local/audit/ref/<case>.png with local/audit/ours/<case>.png inside the 'interface mask' (pixels either client changed vs its own _base.png,
dilated) and writes local/audit/diff/<case>.png (ref | ours | heat) plus local/audit/results.json. usage: python3 tests/interfaces-audit-diff.py [regex]"""
import os, sys, re, json
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
R, O, D = 'local/audit/ref', 'local/audit/ours', 'local/audit/diff'
os.makedirs(D, exist_ok=True)
flt = re.compile(sys.argv[1]) if len(sys.argv) > 1 else None
load = lambda p: np.asarray(Image.open(p).convert('RGB')).astype(np.int16)
# overlay regions that are never comparable: ref fps/mem text block, hover text top-left, minimap/orbs (3D/live), chat text area handled by base diff
IGN = np.zeros((768, 1024), bool); IGN[0:100, 690:830] = True; IGN[0:22, 0:330] = True; IGN[0:200, 830:1024] = True
def dil(m, n=4):
    im = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(n * 2 + 1)); return np.asarray(im) > 0
def ero(m, n=2):
    im = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(n * 2 + 1)); return np.asarray(im) > 0
TAB = np.zeros((768, 1024), bool); TAB[452:745, 822:1022] = True; TAB[736:768, 545:1024] = True   # side panel + stone row
bR, bO = load(f'{R}/_base.png'), load(f'{O}/_base.png')
res = {}
for f in sorted(os.listdir(R)):
    n = f[:-4]
    if not f.endswith('.png') or n.startswith('_') or not os.path.exists(f'{O}/{f}') or (flt and not flt.search(n)): continue
    a, b = load(f'{R}/{f}'), load(f'{O}/{f}')
    ma = np.abs(a - bR).max(2) > 40; mb = np.abs(b - bO).max(2) > 40
    if n.startswith('tab-'): mask = TAB.copy()
    else: mask = dil(ero(ma, 3) & ero(mb, 3), 8) & ~IGN   # interface pixels change in BOTH clients; moving actors/water rarely coincide
    if mask.sum() < 50: res[n] = {'mean': 0.0, 'bad': 0.0, 'px': int(mask.sum()), 'note': 'no interface pixels'}; continue
    d = np.abs(a - b).mean(2)
    res[n] = {'mean': round(float(d[mask].mean()), 2), 'bad': round(float((d[mask] > 40).mean()), 4), 'px': int(mask.sum()),
              'only_ref': int((ma & ~mb & ~IGN).sum()), 'only_ours': int((mb & ~ma & ~IGN).sum())}
    ys, xs = np.where(mask); x0, x1, y0, y1 = max(xs.min() - 6, 0), min(xs.max() + 6, 1023), max(ys.min() - 6, 0), min(ys.max() + 6, 767)
    heat = np.zeros((768, 1024, 3), np.uint8); heat[..., 0] = np.clip(d * 3, 0, 255); heat[..., 1] = np.clip(d * 3, 0, 255) * (mask)
    tri = [Image.fromarray(x.astype(np.uint8)).crop((x0, y0, x1, y1)) for x in (a, b)] + [Image.fromarray(heat).crop((x0, y0, x1, y1))]
    w, h = tri[0].size; c = Image.new('RGB', (w * 3 + 8, h + 14), (30, 30, 30))
    for i, t in enumerate(tri): c.paste(t, (i * (w + 4), 14))
    ImageDraw.Draw(c).text((2, 1), f'{n}  REF | OURS | diff  mean={res[n]["mean"]} bad={res[n]["bad"]}', fill=(255, 255, 0)); c.save(f'{D}/{n}.png')
json.dump(res, open('local/audit/results.json', 'w'), indent=1)
for n, r in sorted(res.items(), key=lambda kv: -kv[1]['mean']): print(f"{r['mean']:7.2f} bad={r['bad']:.3f} px={r['px']:7d} {n}")
