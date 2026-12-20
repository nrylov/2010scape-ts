"""usage: python3 tests/interfaces-audit-heads-diff.py [dirB=ours] [tag]  -> local/heads/sheet-<tag>.png : per case ref | ours crop of the head (page 0 + page 1) and diff numbers over the head box (10,610,100,740)"""
import sys
import numpy as np
from PIL import Image, ImageChops, ImageStat
B = sys.argv[1] if len(sys.argv) > 1 else 'ours'; tag = sys.argv[2] if len(sys.argv) > 2 else B
names = ['hans','cook','wiseold','guard','doric','fenk','ug','multi697','aris']
HEAD = (8, 612, 108, 742); HEADP = (412, 612, 512, 742)
rows = []
for n in names:
    for pg in (0, 2, 3):
        try: a = Image.open(f'local/audit/ref/h-{n}-{pg}.png').convert('RGB'); b = Image.open(f'local/audit/{B}/h-{n}-{pg}.png').convert('RGB')
        except Exception: continue
        box = HEADP if pg == 2 else HEAD; ca, cb = a.crop(box), b.crop(box)
        A, Bn = np.asarray(ca).astype(float), np.asarray(cb).astype(float)
        bg = np.median(Bn.reshape(-1, 3), axis=0)   # our dialogue panel is a flat parchment: model pixels = far from its median colour
        mask = np.abs(Bn - bg).max(axis=2) > 28
        for _ in range(1):
            e = mask.copy(); e[1:] &= mask[:-1]; e[:-1] &= mask[1:]; e[:, 1:] &= mask[:, :-1]; e[:, :-1] &= mask[:, 1:]; mask = e
        m = float(np.abs(A - Bn)[mask].mean()) if mask.sum() > 150 else float('nan')
        rows.append((f'{n}-{pg}', ca, cb, m)); print(f'{n}-{pg} head diff {m:.2f}')
w, h = HEAD[2]-HEAD[0], HEAD[3]-HEAD[1]
cols = 3
sheet = Image.new('RGB', (cols * (w * 2 + 6), ((len(rows) + cols - 1) // cols) * (h + 4)), (40, 0, 40))
for i, (n, ca, cb, m) in enumerate(rows):
    x, y = (i % cols) * (w * 2 + 6), (i // cols) * (h + 4)
    sheet.paste(ca, (x, y)); sheet.paste(cb, (x + w, y))
sheet.save(f'local/heads/sheet-{tag}.png')
