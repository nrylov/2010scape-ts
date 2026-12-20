"""Scores rig variants (local/heads/' + DIR + '/<case>-<amb>-<sun>-<back>.png) against the reference head crops; prints the best variants per case and in total."""
import glob, os, sys
DIR = sys.argv[1] if len(sys.argv) > 1 else 'fit'
from PIL import Image, ImageChops
import numpy as np
HEAD = (8, 612, 108, 742)
cases = sorted({os.path.basename(f).split('-')[0] for f in glob.glob(f'local/heads/{DIR}/*.png')})
tot = {}
for c in cases:
    ref = np.asarray(Image.open(f'local/audit/ref/h-{c}-0.png').convert('RGB').crop(HEAD)).astype(float)
    files = glob.glob(f'local/heads/{DIR}/{c}-*.png')
    imgs = {os.path.basename(f)[len(c) + 1:-4]: np.asarray(Image.open(f).convert('RGB')).astype(float) for f in files}
    keys = sorted(imgs)
    lo = imgs[keys[0]]; hi = imgs[keys[-1]]
    ks = [k for k in keys]
    amb = sorted({k.split('-')[0] for k in keys}, key=float)
    a0 = [k for k in keys if k.startswith(amb[0] + '-')][0]; a1 = [k for k in keys if k.startswith(amb[-1] + '-')][0]
    mask = (np.abs(imgs[a0] - imgs[a1]).max(axis=2) > 10)
    res = {}
    for k, im in imgs.items():
        res[k] = float(np.abs(im - ref)[mask].mean()); tot[k] = tot.get(k, 0) + res[k]
    best = sorted(res.items(), key=lambda kv: kv[1])[:3]
    print(c, 'mask px', int(mask.sum()), 'best', [(k, round(v, 1)) for k, v in best], 'nominal-ish', [(k, round(res[k], 1)) for k in ks if k.startswith('1-0.7-1.2')])
print('TOTAL best', sorted(tot.items(), key=lambda kv: kv[1])[:6])
