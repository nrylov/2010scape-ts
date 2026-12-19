# Owner notes on scene fidelity (2026-12-19)

Reference screenshots (ignored dir, never commit): local/ref-owner/scene-original-lumbridge.webp (regular client) vs
local/ref-owner/scene-ours-lumbridge.webp (ours, same area: Lumbridge courtyard fountain).

Observed differences (owner: "textures look off"):
- Original ground is darker and desaturated: grey gravel with fine speckle texture, olive/dark-green grass blended softly
  between tiles (smooth ground colour blending across tile borders), grass tufts as many thin blades.
- Original has soft shadows cast by bushes/trees/stairs on the ground (HD shadow map), plus ambient occlusion-like dark
  edges along grass/gravel borders. Ours has none.
- Ours is oversaturated yellow-green (lighting/sun colour and ambient constants unverified, per docs/RENDERER.md) and
  grass texture/blades look flat; floor texture scale and filtering differ (original uses mipmapped, smoothly filtered
  textures with correct world-space scale).
- Bush/tree model shading differs (original smooth-lit, ours flat-shaded and bright).
- Camera pitch/field of view defaults differ (original default camera looks more top-down).
Acceptance: side-by-side captures of the same camera pose differ only by sampling noise; Safe mode is the same code with
features reduced. Source of truth: the original client's GL path (decompiled references; see docs/PARITY-PLAN.md W10).

## Tree models (owner, same day)
local/ref-owner/tree-ours.png vs tree-original.png (ignored dir): in ours the tree is wrong: foliage is split into a
bright saturated-green cap and a grey-green lower body, and the trunk is missing/thin and drawn orange (a stray orange line
through the tree), whereas the original shows uniform dark green leaf texture with a normal brown trunk. Suspects to check
against the original client: loc model recolour/retexture tables (recolorFrom/To, retextureFrom/To applied per loc type),
multi-model/shape selection (loc `types`/shape ids choose models), face colour vs texture priority, alpha/transparent
foliage faces (render types), model scaling/offset opcodes, and texture id -> material mapping for the leaf texture.

## Login title scene (owner, same day)
local/ref-owner/title-scene-ours.png: in the animated 3D login background many things are not rendering correctly (e.g. heavy
flat fog wall hiding the distance, objects/props missing or mis-shaded, teal-tinted ground). Treat as part of the same
fidelity workstream: the title scene (region 37_69 area) exercises fog, skybox/sky colour, custom lighting from the
region environment record, and special models. Verify it against the regular client's login screen.
