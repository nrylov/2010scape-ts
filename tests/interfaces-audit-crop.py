"""usage: python3 tests/interfaces-audit-crop.py <name> <x0,y0,x1,y1> <out.png> [dirA dirB ...]  side-by-side crops of local/audit/<dir>/<name>.png with mean abs diff of first two"""
import sys
from PIL import Image, ImageChops, ImageStat
name, box, out = sys.argv[1], tuple(int(v) for v in sys.argv[2].split(',')), sys.argv[3]
dirs = sys.argv[4:] or ['ref', 'ours']
ims = [Image.open(f'local/audit/{d}/{name}.png').convert('RGB').crop(box) for d in dirs]
w, h = ims[0].size
sheet = Image.new('RGB', (w * len(ims), h))
for i, im in enumerate(ims): sheet.paste(im, (i * w, 0))
sheet.save(out)
d = ImageChops.difference(ims[0], ims[1]); s = ImageStat.Stat(d)
print(name, 'mean diff %.2f' % (sum(s.mean) / 3))
