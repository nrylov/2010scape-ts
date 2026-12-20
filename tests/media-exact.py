"""W04 exact icons: compare local/w04/exact.json (bun tests/media-exact.ts) against an original-client inventory screenshot.
usage: python3 tests/media-exact.py [ref=local/w04/ref-inv.png] [empty=local/w04/ref-empty.png] [json=local/w04/exact.json]
Per icon: best placement in the inventory panel, then over the 36x32 box: exact = ours opaque and ref identical, maxd = max channel
difference there, sil = box pixels whose opacity disagrees (ref icon pixel = differs from the empty-inventory screenshot).
Count-text pixels (yellow/white/green text, its 0x000001 shadow) are ignored."""
import json, sys
import numpy as np
from PIL import Image
ref_p = sys.argv[1] if len(sys.argv) > 1 else 'local/w04/ref-inv.png'
emp_p = sys.argv[2] if len(sys.argv) > 2 else 'local/w04/ref-empty.png'
js_p = sys.argv[3] if len(sys.argv) > 3 else 'local/w04/exact.json'
ref = np.asarray(Image.open(ref_p).convert('RGB')).astype(np.int32)
emp = np.asarray(Image.open(emp_p).convert('RGB')).astype(np.int32)
icons = json.load(open(js_p))
X0, Y0, X1, Y1 = 824, 455, 1024, 735
text = np.zeros(ref.shape[:2], bool)
for c in [(255, 255, 0), (255, 255, 255), (0, 255, 128), (0, 0, 1)]:
    text |= (ref == np.array(c)).all(-1)
rows = []
for slot, (key, px) in enumerate(icons.items()):
    if not px: rows.append((key, None)); continue
    a = np.array(px, dtype=np.int64).reshape(32, 36) & 0xffffffff
    rgb = np.stack([(a >> 16) & 255, (a >> 8) & 255, a & 255], -1).astype(np.int32)
    op = (a & 0xffffff) != 0
    best = None
    if key.count('|') == 1:  # inventory: slot origins in the resizable layout
        gx, gy = 845 + 42 * (slot % 4), 473 + 36 * (slot // 4); xs, ys = range(gx - 3, gx + 4), range(gy - 3, gy + 4)
    else:  # free placement in the panel
        xs, ys = range(X0, X1 - 36), range(Y0 - 40, Y1 - 32)
    for y in ys:
        win = np.lib.stride_tricks.sliding_window_view(ref[y:y + 32, xs[0]:xs[-1] + 36], (32, 36), axis=(0, 1))[0]  # (nx, 3, 32, 36)
        win = np.transpose(win, (0, 2, 3, 1))
        tw = np.lib.stride_tricks.sliding_window_view(text[y:y + 32, xs[0]:xs[-1] + 36], (32, 36))[0]
        d = np.abs(win - rgb[None]).max(-1)
        m = op[None] & ~tw
        cost = ((d > 0) & m).sum((1, 2))
        i = int(np.argmin(cost))
        if best is None or cost[i] < best[0]: best = (int(cost[i]), xs[0] + i, y)
    _, x, y = best
    r = ref[y:y + 32, x:x + 36]; t = text[y:y + 32, x:x + 36]
    refop = (r == np.array([0, 0, 2])).all(-1)  # the black outline colour 0x000002 marks the ref silhouette edge
    d = np.abs(r - rgb).max(-1)
    m = op & ~t
    exact = 100.0 * (d[m] == 0).mean(); within2 = 100.0 * (d[m] <= 2).mean(); maxd = int(d[m].max())
    sil = int((refop & ~op).sum())  # ref outline pixels where ours is transparent
    rows.append((key, (x, y, exact, within2, maxd, sil, int(m.sum()))))
print(f"{'icon':<14} {'ref x,y':>9} {'exact%':>7} {'<=2%':>6} {'maxd':>5} {'sil':>4} {'px':>4}")
ex = []
for k, v in rows:
    if v is None: print(f'{k:<14} (no sprite)'); continue
    x, y, e, w, md, s, n = v; ex.append(e)
    print(f'{k:<14} {x:>4},{y:<4} {e:7.1f} {w:6.1f} {md:5d} {s:4d} {n:4d}')
print('mean exact %', round(float(np.mean(ex)), 1), 'icons fully exact', sum(1 for e in ex if e == 100.0), '/', len(ex))
