/** GLSL ES 3.00 sources. One program serves both quality presets; `u_mode` selects baked vertex light (0) or environment light (1). */
export const WORLD_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec4 a_normal; // xyz normal, w directional-light scale (768 / model contrast; 1 when unbound)
layout(location=2) in vec4 a_unlit;
layout(location=3) in vec4 a_baked;
layout(location=4) in vec2 a_uv;
layout(location=5) in vec2 a_mat;
layout(location=6) in vec4 a_light; // point lights of a static model vertex (lights.ts): kind << 10 | factor * 64, 0 = none
invariant gl_Position;      // the ground light pass redraws ground triangles at exactly their depth
uniform highp int u_lightPass; // 1: ground light pass (a_unlit = light colour at full intensity, alpha = kind)
uniform vec3 u_lightColor[64]; // colour x flicker intensity per kind of this square, 0 = none
uniform int u_dynCount;     // point lights of the tile a moving model stands on (kga fixed function lights 2..5)
uniform vec4 u_dynLight[4]; // xyz = position (camera-relative), w = radius^2
uniform vec3 u_dynColor[4];
uniform mat4 u_viewProj;
uniform vec3 u_origin;
uniform vec3 u_eye;   // camera position in render space (camera-relative: 0 for the world view)
uniform vec3 u_wrap;  // render space + u_wrap = absolute position modulo 8192 (64 tiles) per axis: water noise / ripple phase only
uniform float u_yaw;
uniform vec3 u_tilt; // actors on slopes: pitch about x, roll about z (before the heading), height offset; zero otherwise
uniform float u_decal; // 1: perspective world view (floor-decoration depth bias on), 0: off (ortho top-down)
uniform vec3 u_forward;
uniform float u_fogFar;
uniform vec3 u_sunDir, u_sunColor;
uniform float u_ambient, u_sun, u_back;
uniform vec2 u_groundOrigin; // absolute x / north of the batch origin (scene units): ground uvs = world position / layer scale
out vec2 v_uv2, v_uv3;       // ground layers 2 and 3 (sm.BA / ut multi-material triangles)
flat out float v_mat3;
out float v_w3;
out vec3 v_normal;
out vec3 v_lit; // high preset: the kga fixed-function vertex colour (per-vertex lighting, clamped, Gouraud-interpolated)
out float v_lightScale;
out float v_depth;
out vec2 v_local;
out vec4 v_unlit;
out vec4 v_baked;
out vec2 v_uv;
out float v_mat;
out float v_flags;
out float v_dist;
out vec3 v_world;
void main() {
  float cy = cos(u_yaw), sy = sin(u_yaw);
  vec3 mp = a_pos, nrm = a_normal.xyz;
  if (u_tilt != vec3(0.0)) {
    float cp = cos(u_tilt.x), sp = sin(u_tilt.x), cr = cos(u_tilt.y), sr = sin(u_tilt.y);
    mat3 tilt = mat3(cr, sr, 0.0, -sr, cr, 0.0, 0.0, 0.0, 1.0) * mat3(1.0, 0.0, 0.0, 0.0, cp, sp, 0.0, -sp, cp);
    mp = tilt * mp; nrm = tilt * nrm; mp.y += u_tilt.z;
  }
  vec3 rp = vec3(mp.x * cy + mp.z * sy, mp.y, -mp.x * sy + mp.z * cy);
  vec3 world = rp + u_origin;
  v_world = world + u_wrap;
  v_normal = vec3(nrm.x * cy + nrm.z * sy, nrm.y, -nrm.x * sy + nrm.z * cy);
  v_unlit = a_unlit;
  v_baked = a_baked;
  v_uv = a_uv;
  v_mat = a_mat.x;
  v_flags = a_mat.y;
  float lightScale = a_normal.w;
  v_uv2 = vec2(0.0); v_uv3 = vec2(0.0); v_mat3 = 0.0; v_w3 = 0.0;
  if ((int(a_mat.y + 0.5) & 4) != 0) {
    // ground (region.ts packGroundWord): ut's texture matrix glScalef(1 / q) on the world x / z texcoords, one scale per layer; the batch
    // origin is a whole number of tiles, so mod(origin, scale) keeps the uvs small without moving the texels
    uint A = floatBitsToUint(a_uv.x), B = floatBitsToUint(a_uv.y);
    vec3 sc = max(vec3(float(A & 1023u), float((A >> 10u) & 1023u), float(B & 1023u)), 1.0);
    vec2 lp = vec2(a_pos.x, -a_pos.z);
    v_uv = (lp + mod(u_groundOrigin, sc.x)) / sc.x;
    v_uv2 = (lp + mod(u_groundOrigin, sc.y)) / sc.y;
    v_uv3 = (lp + mod(u_groundOrigin, sc.z)) / sc.z;
    v_mat3 = float((B >> 10u) & 1023u);
    v_w3 = a_normal.w; // layer-3 alpha (the light scale of ground vertices is 1)
    lightScale = 1.0;
  }
  v_dist = distance(world, u_eye);
  v_depth = dot(world - u_eye, u_forward); // GL fog uses the eye-space depth
  if (u_decal > 0.5 && (int(a_mat.y + 0.5) & 8192) != 0 && u_fogFar < 1e8) {
    // sda: viewPos += waterPlane * clamp((eyeDepth - f2) / 256, 0, 1) * depth, f2 = far - (far - near) / 8: towards the far plane the
    // bed (and its locs) rise to the water surface, so deep sea beds are not clipped by the far plane / lost in the fog (client units / 4)
    float dep = a_baked.r * 65280.0 + a_baked.g * 255.0;
    world.y += clamp((v_depth - (u_fogFar - 0.125 * (u_fogFar - 12.5))) / 64.0, 0.0, 1.0) * dep;
    v_depth = dot(world - u_eye, u_forward);
  }
  v_local = vec2(rp.x, -rp.z);
  v_lightScale = lightScale;
  // kga fixed-function lighting is evaluated per VERTEX (GL_LIGHTING, no GL_NORMALIZE: the normal's length, < 1 at vertices whose faces
  // diverge and 2/3 on flat faces, scales the directional terms, see litMesh) and the clamped colour is interpolated: ambient = sun
  // colour * ambient, light 0 = sun colour * sun along L, light 1 = sun colour * -back along -L, GL_COLOR_MATERIAL = vertex colour
  float nl = dot(v_normal, u_sunDir);
  vec3 lightSum = u_sunColor * (u_ambient + lightScale * (u_sun * max(nl, 0.0) - u_back * max(-nl, 0.0)));
  // point lights add to the sum before the clamp: diffuse x max(N.L, 0) x r^2 / d^2 (quadratic attenuation only, unnormalised normal)
  if (a_light.x > 0.0) for (int i = 0; i < 4; i++) {
    float v = a_light[i], k = floor(v / 1024.0);
    lightSum += u_lightColor[int(k)] * ((v - k * 1024.0) / 64.0);
  }
  for (int i = 0; i < u_dynCount; i++) {
    vec3 d = u_dynLight[i].xyz - world;
    float d2 = max(dot(d, d), 1.0);
    lightSum += u_dynColor[i] * (max(dot(v_normal, d) * inversesqrt(d2), 0.0) * u_dynLight[i].w / d2);
  }
  v_lit = clamp(a_unlit.rgb * lightSum, 0.0, 1.0);
  if (u_lightPass == 1) v_lit = a_unlit.rgb * u_lightColor[int(a_unlit.a * 255.0 + 0.5)];
  vec3 pos = world;
  // floor decorations (flag bit 15): pulled towards the eye along the view ray (same pixel, slightly nearer depth) so they always win over
  // the coplanar ground under them; 1 unit + 0.1 % of the distance stays far above the depth resolution and below any real gap
  if (u_decal > 0.5 && int(a_mat.y + 0.5) >= 32768) { vec3 d = world - u_eye; float l = length(d); pos = world - d * (min(1.0 + 0.001 * l, 0.5 * l) / max(l, 1.0)); }
  // underwater scene (flag bit 13): pushed away from the eye along the view ray by the same amount, so where the bed meets the bank at the
  // surface height (depth 0 under the shore) the bank terrain always wins instead of z-fighting with it (shore flicker while turning)
  else if (u_decal > 0.5 && (int(a_mat.y + 0.5) & 8192) != 0) { vec3 d = world - u_eye; float l = length(d); pos = world + d * ((2.0 + 0.002 * l) / max(l, 1.0)); }
  gl_Position = u_viewProj * vec4(pos, 1.0);
}`;

export const WORLD_FRAG = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec3 v_normal;
in vec4 v_unlit;
in vec4 v_baked;
in vec2 v_uv;
in vec2 v_uv2, v_uv3;
flat in float v_mat3;
in float v_w3;
in float v_mat;
in float v_flags;
in float v_dist;
in vec3 v_world;
in float v_lightScale;
in vec3 v_lit;
in float v_depth;
in vec2 v_local;
uniform int u_mode;          // 0 safe: baked vertex light; 1 high: environment light per pixel
uniform vec3 u_sunDir;       // GL space, towards the sun
uniform vec3 u_sunColor;
uniform float u_ambient, u_sun, u_back;
uniform vec3 u_fogColor;
uniform float u_fogNear, u_fogFar;
uniform int u_fogCurve;      // 0 linear (the original), 1 smoothstep, 2 exponential falloff (plugin fog options)
uniform int u_fogSmooth;     // 1: plugin smooth/edge fog (water keeps the general ramp instead of the original pulled-in band)
uniform float u_time;
float fogShape(float t) { return u_fogCurve == 1 ? t * t * (3.0 - 2.0 * t) : u_fogCurve == 2 ? (1.0 - exp(-4.0 * t)) / (1.0 - exp(-4.0)) : t; }
uniform int u_pass;          // 0 opaque, 1 blended
uniform highp int u_lightPass;
uniform sampler2DArray u_tex;
uniform sampler2D u_params;
uniform sampler2D u_layerMap; // R32F: atlas layer + 1 of each global material id (0 = not resident)
uniform int u_texEnabled;
uniform int u_debug;
uniform int u_alphaCoverage; // 1: MSAA target with SAMPLE_ALPHA_TO_COVERAGE: texture alpha becomes sample coverage (kga: alpha test > 0 + SRC_ALPHA blending), else a hard 0.5 alpha test
uniform vec3 u_eye;
uniform vec3 u_wrap;
uniform int u_waterFx;       // 1 = HD water surface (reflection cube + animated normals), 0 = flat tint
uniform highp sampler2DArray u_waterNormals; // 128x128 x 16 time slices of the normal volume (or.a relief shader), alpha = height, mipmapped per slice
uniform samplerCube u_sky;
uniform sampler2D u_waterTable; // per overlay id: row 0 water colour (op 13), row 1 r = op 14, g = op 16 (underwater tint, sda)    // sky cube of the region (six sky materials), reflected by the water
uniform sampler2D u_shadow;   // scenery-shadow alpha of the batch's map square (R8, 1-texel border)
uniform float u_shadowSize;   // texels per side, 0 = no shadows
out vec4 o_color;
vec2 g_dx, g_dy; // screen derivatives of v_uv, taken in uniform control flow at the start of main
vec2 g_dx2, g_dy2, g_dx3, g_dy3; // the same for the ground layer-2 / layer-3 uvs
// id.a / saa / jf: a material texture is 128 or (ah.o small) 64 texels, REPEAT or CLAMP_TO_EDGE per axis, mipmapped (trilinear) or
// LINEAR only. Sampling flags are atlas params row 1 z (textures.ts materialSampling); a 64 texture sits in mip level 1 of its layer.
vec4 sampleMat(vec2 uv, int layer) {
  int f = int(texelFetch(u_params, ivec2(layer, 1), 0).z + 0.5);
  float size = (f & 4) != 0 ? 64.0 : 128.0, lo = 0.5 / size;
  // kga.java:4371 texture-matrix scroll: (ms % (size * 50)) * (animU, animV) / (size * 50), animU/animV = params row 1 xy (ah.b / ah.f)
  float period = size * 0.05;
  uv += texelFetch(u_params, ivec2(layer, 1), 0).xy * (mod(u_time, period) / period);
  if ((f & 1) != 0) uv.x = clamp(uv.x, lo, 1.0 - lo);
  if ((f & 2) != 0) uv.y = clamp(uv.y, lo, 1.0 - lo);
  vec3 p = vec3(uv, float(layer));
  if ((f & 12) == 0) return textureGrad(u_tex, p, g_dx, g_dy);
  float lod = 0.0;
  if ((f & 8) == 0) { vec2 a = g_dx * size, b = g_dy * size; lod = max(0.5 * log2(max(max(dot(a, a), dot(b, b)), 1e-12)), 0.0); }
  return textureLod(u_tex, p, ((f & 4) != 0 ? 1.0 : 0.0) + lod);
}
int matLayer(float m) {
  int id = int(m + 0.5) - 1;
  if (id < 0) return -1;
  return int(texelFetch(u_layerMap, ivec2(id, 0), 0).r + 0.5) - 1;
}
void main() {
  g_dx = dFdx(v_uv); g_dy = dFdy(v_uv); g_dx2 = dFdx(v_uv2); g_dy2 = dFdy(v_uv2); g_dx3 = dFdx(v_uv3); g_dy3 = dFdy(v_uv3);
  if (u_lightPass == 1) { // blended DST_COLOR, ONE (screen *= 1 + light), fogged towards black as the client draws it
    o_color = vec4(v_lit * (1.0 - fogShape(clamp((v_depth - u_fogNear) / max(u_fogFar - u_fogNear, 1.0), 0.0, 1.0))), 1.0);
    return;
  }
  vec4 base = u_mode == 1 ? v_unlit : v_baked;
  vec3 rgb = base.rgb;
  float alpha = v_unlit.a;
  float shoreDepth = 4.0;
  float occ = 1.0;
  vec3 n = normalize(v_normal);
  int flags = int(v_flags + 0.5);
  if (u_debug == 6 && (flags & 4) == 0) discard; // minimap top-down: terrain only (the original draws loc shapes as lines/icons)
  bool water = (flags & 1) != 0;
  if (water) { shoreDepth = alpha * 4.0; alpha = 1.0; } // water vertices carry the distance to the shore (tiles / 4) in their alpha byte
  bool under = (flags & 8192) != 0; // underwater scene (bed + its locs): alpha byte = tint towards the water colour (baked rgb), opaque
  if (under) alpha = 1.0;
  vec3 tc = vec3(1.0);
  float texAlpha = 1.0;
  // ap water (shader 4/8, HD): unit 0 is the noise volume, the material texture is never bound (ap.a(jf, ..) does nothing), so the
  // neighbour ground materials the shore vertices inherit (ks ring blending) must not texture the surface either
  bool apWater = water && u_mode == 1 && u_waterFx == 1 && (flags & 16384) == 0;
  if (u_texEnabled == 1 && !apWater) {
    int layer = matLayer(v_mat);
    if (layer >= 0) {
      vec4 t = sampleMat(v_uv, layer);
      // kga draws every material with GL_ALPHA_TEST GREATER 0 and SRC_ALPHA blending: soft texture alpha, only alpha 0 is cut away. A hard
      // 0.5 cut made leaves, grass and other alpha-textured faces sparkle/flicker under motion as mip filtering moved texels across it.
      if (t.a < (u_alphaCoverage == 1 ? 0.004 : 0.5)) discard;
      if (!water) texAlpha = t.a;
      tc = t.rgb;
      // safe preset only: the baked software colours already carry the floor hue, keep the texture's detail around its mean
      if (u_mode == 0 && (flags & 2) != 0) tc = clamp(tc / texelFetch(u_params, ivec2(layer, 0), 0).rgb, 0.0, 2.0);
    }
    int blend = (flags >> 3) & 1023; // ground blend material (layer + 1), per-vertex weight in v_baked.a (ks/sm/ut multi-material triangles)
    int blayer = blend > 0 ? matLayer(float(blend)) : -1;
    // sm.BA / ut: the layers of a ground triangle are drawn in (scale, texture) key order with GL SRC_ALPHA blending; each layer samples
    // its material at its own scale (uv2 / uv3) with the per-vertex alpha of that layer (v_baked.a, v_w3); the vertex colour is shared
    vec2 sdx = g_dx, sdy = g_dy;
    if (blayer >= 0 && v_baked.a > 0.002) {
      if ((flags & 4) != 0) { g_dx = g_dx2; g_dy = g_dy2; }
      vec4 t2 = sampleMat((flags & 4) != 0 ? v_uv2 : v_uv, blayer);
      vec3 c2 = t2.rgb;
      if (u_mode == 0) c2 = clamp(c2 / texelFetch(u_params, ivec2(blayer, 0), 0).rgb, 0.0, 2.0);
      tc = mix(tc, c2, v_baked.a * t2.a);
    }
    int l3 = (flags & 4) != 0 ? matLayer(v_mat3) : -1;
    if (l3 >= 0 && v_w3 > 0.002) {
      g_dx = g_dx3; g_dy = g_dy3;
      vec4 t3 = sampleMat(v_uv3, l3);
      vec3 c3 = t3.rgb;
      if (u_mode == 0) c3 = clamp(c3 / texelFetch(u_params, ivec2(l3, 0), 0).rgb, 0.0, 2.0);
      tc = mix(tc, c3, v_w3 * t3.a);
    }
    g_dx = sdx; g_dy = sdy;
  }
  if (u_mode == 0) rgb = clamp(rgb * tc, 0.0, 1.0);
  if (u_mode == 1) {
    // kga fixed-function light: ambient = sun colour * ambient (light model), light 0 = sun colour * sun along L, light 1 = sun colour
    // * -back along -L (kga.k/kga.n/kga.VA); GL_COLOR_MATERIAL ambient+diffuse = vertex colour, clamped, then GL_MODULATE texture
    rgb = v_lit * occ * tc; // lit per vertex in WORLD_VERT
    if ((flags & 4) != 0 && u_shadowSize > 0.0) {
      // sm.a/cu.a: shadow pass = black with the shadow texture's alpha, blended over the ground
      float a = texture(u_shadow, (v_local / 8.0 + 1.0) / u_shadowSize).r;
      rgb *= 1.0 - a;
    }
    // sda (underwater scene): unit 1 GL_INTERPOLATE of the lit, textured colour towards the constant water colour by the depth ramp
    if (under) {
      // depth (16 bits in baked r, g; interpolates exactly) and the surface overlay (baked b) -> water colour, Ef = 32 * op 14, Og = op 16
      int wi = int(v_baked.b * 255.0 + 0.5);
      vec3 wcol = texelFetch(u_waterTable, ivec2(wi, 0), 0).rgb;
      vec2 wp = texelFetch(u_waterTable, ivec2(wi, 1), 0).rg * 255.0;
      float dep = 4.0 * (v_baked.r * 65280.0 + v_baked.g * 255.0); // client units
      float wf = wp.x > 0.0 ? clamp(dep / (32.0 * wp.x) + wp.y / 255.0, 0.0, 1.0) : 1.0;
      rgb = mix(rgb, wcol, clamp(2.0 * wf - 0.5, 0.0, 1.0));
    }
    float band = max(u_fogFar - u_fogNear, 1.0);
    float f = fogShape(clamp((v_depth - u_fogNear) / band, 0.0, 1.0));
    if (water) {
      if (u_waterFx == 1 && (flags & 16384) != 0) {
        // nn (material shader 2): the vertex program perturbs the material texcoords per vertex (turbulence 0.025/0.05/0.1 x a
        // scrolling 64-entry noise table: not done) and draws the material texture x vertex colour (GL_MODULATE); unit 1 ADDs the
        // luminance of hi.A at texcoord * 0.125 (slice r = 0 unless shaderParam2 & 1; no 623 water material sets it), alpha = the
        // constant colour's alpha 0xFF: opaque.
        rgb = clamp(rgb + texture(u_waterNormals, vec3(v_uv * 0.125, 0.0)).r, 0.0, 1.0);
        alpha = 1.0;
      } else if (u_waterFx == 1) {
        // ap (material shader 4; shader 8 falls back to it because dca.b() is false, ls.<init>): no material texture. Unit 0 = the
        // LUMINANCE_ALPHA noise volume hi.A (bs, 128x128x16) at texcoord * 0.25 (texture matrix scale), r = (time % 4000) / 4000,
        // GL_COMBINE rgb ADD (texel + vertex colour) x RGB_SCALE 2, alpha MODULATE (texel alpha x vertex alpha 1). Unit 1 adds an eye-linear
        // alpha ramp (2-texel alpha texture, s = 0.25 + 0.5 (depth - fogStart) / band): the surface turns opaque across the fog band.
        // While it draws, the fog is pulled in by one band (kga.a(0.5, vg): end = end - band, start = end - band / 2).
        float ts = fract(u_time / 4.0) * 16.0 - 0.5, t0 = floor(ts);
        vec2 wuv = v_uv * 0.25;
        vec2 la = mix(texture(u_waterNormals, vec3(wuv, mod(t0, 16.0))).rg, texture(u_waterNormals, vec3(wuv, mod(t0 + 1.0, 16.0))).rg, ts - t0);
        rgb = clamp(2.0 * (rgb + la.r), 0.0, 1.0);
        alpha = clamp(la.g + clamp((v_depth - u_fogNear) / band, 0.0, 1.0), 0.0, 1.0);
        if (alpha <= 0.0) discard; // kga alpha test GREATER 0
        if (u_fogSmooth == 0) { float wEnd = u_fogFar - band; f = clamp((v_depth - (wEnd - 0.5 * band)) / (0.5 * band), 0.0, 1.0); }
      } else {
        float w = sin(v_world.x * 0.0207087 + u_time * 1.3) * sin(v_world.z * 0.0168739 - u_time * 1.1);
        rgb = mix(rgb, vec3(0.55, 0.75, 0.95), 0.10 + 0.08 * w);
        if (u_mode == 1) alpha = 0.82;
      }
    }
    rgb = mix(rgb, u_fogColor, f);
  }
  if (u_debug >= 2 && ((u_pass == 0 && alpha < 0.999) || (u_pass == 1 && alpha >= 0.999 && !water))) discard;
  if (u_debug == 4) { // linear eye depth, 1/1024 unit fixed point in 24 bits (tests/flicker.ts attribution)
    float q = floor(clamp(v_depth, 0.0, 16000.0) * 1024.0);
    o_color = vec4(mod(q, 256.0) / 255.0, mod(floor(q / 256.0), 256.0) / 255.0, floor(q / 65536.0) / 255.0, 1.0); return; }
  if (u_debug == 5) { // ground surface point: world x/z modulo 64 tiles in 2-unit steps, 12 + 12 bits (tests/flicker.ts texel stability); 0 = not ground
    if ((flags & 4) == 0) { o_color = vec4(0.0, 0.0, 0.0, 1.0); return; }
    float qx = floor(mod(v_world.x, 8192.0) / 2.0), qz = floor(mod(v_world.z, 8192.0) / 2.0);
    o_color = vec4(mod(qx, 256.0) / 255.0, (floor(qx / 256.0) + mod(qz, 16.0) * 16.0) / 255.0, (floor(qz / 16.0) + 0.0) / 255.0, 1.0); return; }
  if (u_debug == 3) { o_color = vec4(texture(u_shadow, (v_local / 8.0 + 1.0) / max(u_shadowSize, 1.0)).r * 3.0, float(flags) / 8.0, u_shadowSize / 2048.0, 1.0); return; }
  if (u_debug == 2) { o_color = vec4(mod(v_mat, 256.0) / 255.0, mod(floor(v_mat / 256.0), 256.0) / 255.0, mod(floor(v_flags + 0.5), 256.0) / 255.0, 1.0); return; }
  if (u_pass == 0 && alpha < 0.999) discard;
  if (u_pass == 1 && alpha >= 0.999 && !water) discard;
  o_color = vec4(rgb, u_pass == 0 ? (u_alphaCoverage == 1 ? texAlpha : 1.0) : alpha * texAlpha);
}`;
