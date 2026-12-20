# W04 item icons: exact 623 software sprites

Item sprites (36x32) are built by the original client's software toolkit even in OpenGL mode (`ut.a` creates a
software `cb` toolkit for them). Ours reproduces that pipeline from the decompiled client
(`~/Repositories/2010scape/local/reference/623-clean-cfr`):

- `src/media/item623.ts`: native model units (`kk.a(2)`: pre-v13 geometry << 2), resize `daa.R`, normals `daa.n`,
  lighting `daa.b(boolean)` (light -50,-10,-50 at 65535, ambient 64+def, contrast 768+def), item camera `oba.a`
  (`ae` matrix with the 16384-entry float tables `qf`, translation via the integer `li` tables, `-(minY/2)` over face
  vertices only), projection `daa.b(q, mj, int, int)` (integer screen vertices, 512 scale, centre 16,16, near 50),
  face order (opaque by index, then translucent by priority), palette `ii.d`.
- `src/media/soft623.ts`: `ue` flat / Gouraud / textured triangles and scanlines transcribed with the fixed-point
  arithmetic; textured faces use the `cb.i` material pixels (64 or 128, brightness 0.7f, mirrored, transposed and
  3x3-blurred per material flags from index 26).
- Floats follow the browser reference build (TeaVM: double arithmetic, float[] stored as float32).

## Palette gamma
`ii.d` draws the gamma once per client start: `0.7 + (-0.015 + 0.03 * Math.random())` (no brightness preference is
involved; the palette is reference-counted per toolkit). Ours uses the constant 0.7, so two original clients
differ from each other and from ours by up to 2 per channel. `globalThis.__iconGamma` overrides it for comparisons.

## Verification
`bun tests/media-exact.ts [gamma...]` renders headlessly (JS5 of the scratch server), `python3 tests/media-exact.py`
compares against an original-client screenshot (`tests/media-ref.ts`). Fitted gamma per reference run:

| reference run | icons | exact |
| --- | --- | --- |
| `local/w04/ref-inv.png` (inventory, gamma 0.68976) | 28 | 28/28 100% of model pixels; count text 8/8 identical |
| `local/w04/ref-5.png` (equipment, gamma 0.69144) | 11 | 11/11 100% |

At the default 0.7 every model pixel is within 2 per channel of both runs. `tests/media-exact.test.ts` pins the
28 verified inventory sprites. The WebKit build produces the same pixels as the headless render.

## Not covered
Near-plane clipping (`daa.c`; faces with a vertex nearer than 50 are skipped), the fog path, v14+ Type 1 models
with complex texture mappings (geometry falls back to the shared decoder's downscaled units), textures not yet
loaded when the original built its icon (it then uses the material's average colour and caches that). Type-6 model
widgets still use the older float rasteriser in `raster.ts` (the original draws those with its GL toolkit).
