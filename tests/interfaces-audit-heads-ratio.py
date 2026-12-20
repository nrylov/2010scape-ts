"""Mean-colour ratio ref/ours over our head pixels, split into skin-toned and other (hair/metal/cloth) pixels, per case and page.
usage: python3 tests/interfaces-audit-heads-ratio.py [dirB=ours] [cases...]"""
import sys, glob, os
import numpy as np
from PIL import Image
HEAD = (8, 612, 108, 742); HEADP = (412, 612, 512, 742)
B = sys.argv[1] if len(sys.argv) > 1 else 'ours'
names = sys.argv[2:] or ['hans', 'cook', 'wiseold', 'doric', 'fenk', 'ug', 'aris']
tot = {'skin': [], 'other': []}
for n in names:
    for pg in (0, 2, 3):
        fa, fb = f'local/audit/ref/h-{n}-{pg}.png', f'local/audit/{B}/h-{n}-{pg}.png'
        if not (os.path.exists(fa) and os.path.exists(fb)): continue
        box = HEADP if pg == 2 else HEAD
        A = np.asarray(Image.open(fa).convert('RGB').crop(box)).astype(float); O = np.asarray(Image.open(fb).convert('RGB').crop(box)).astype(float)
        bg = np.median(O.reshape(-1, 3), axis=0); mask = np.abs(O - bg).max(axis=2) > 28
        for _ in range(2):
            e = mask.copy(); e[1:] &= mask[:-1]; e[:-1] &= mask[1:]; e[:, 1:] &= mask[:, :-1]; e[:, :-1] &= mask[:, 1:]; mask = e
        if mask.sum() < 200: continue
        r, g, b = O[..., 0], O[..., 1], O[..., 2]
        skin = mask & (r - b > 60) & (r > g); other = mask & ~skin
        out = []
        for k, m in (('skin', skin), ('other', other)):
            if m.sum() >= 60:
                x = A[m].mean(0) / O[m].mean(0); out.append(f'{k}[{int(m.sum())}] {x[0]:.2f}/{x[1]:.2f}/{x[2]:.2f}'); tot[k].append(float(x.mean()))
        print(f'{n}-{pg}', ' | '.join(out))
print('mean ref/ours skin %.3f other %.3f' % (np.mean(tot['skin']), np.mean(tot['other'])))
