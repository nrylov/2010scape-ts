"""side-by-side: python3 tests/media-sbs.py ref.png out.png key:x:y ..."""
import json, sys, base64, io
from PIL import Image
ref = Image.open(sys.argv[1]).convert('RGB'); icons = json.load(open('local/w04/icons.json'))
cells = sys.argv[3:]; S = 5
out = Image.new('RGB', (len(cells) * 36 * S + (len(cells) + 1) * 4, 2 * 32 * S + 12), (60, 60, 60))
for i, c in enumerate(cells):
    key, x, y = c.rsplit(':', 2); x = int(x); y = int(y)
    r = ref.crop((x, y, x + 36, y + 32)).resize((36 * S, 32 * S), Image.NEAREST)
    o = Image.open(io.BytesIO(base64.b64decode(icons[key].split(',')[1]))).convert('RGBA')
    bg = Image.new('RGBA', (36, 32), (66, 58, 47, 255)); bg.alpha_composite(o); o = bg.convert('RGB').resize((36 * S, 32 * S), Image.NEAREST)
    out.paste(r, (4 + i * (36 * S + 4), 4)); out.paste(o, (4 + i * (36 * S + 4), 8 + 32 * S))
out.save(sys.argv[2])
