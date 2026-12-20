/** GLSL ES 3.00 sources. One program serves both quality presets; `u_mode` selects baked vertex light (0) or environment light (1). */
export const WORLD_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec4 a_normal; // xyz normal, w directional-light scale (768 / model contrast; 1 when unbound)
layout(location=2) in vec4 a_unlit;
layout(location=3) in vec4 a_baked;
layout(location=4) in vec2 a_uv;
layout(location=5) in vec2 a_mat;
uniform mat4 u_viewProj;
uniform vec3 u_origin;
uniform vec3 u_eye;
uniform float u_yaw;
uniform vec3 u_forward;
out vec3 v_normal;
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
  vec3 rp = vec3(a_pos.x * cy + a_pos.z * sy, a_pos.y, -a_pos.x * sy + a_pos.z * cy);
  vec3 world = rp + u_origin;
  v_world = world;
  v_normal = vec3(a_normal.x * cy + a_normal.z * sy, a_normal.y, -a_normal.x * sy + a_normal.z * cy);
  v_unlit = a_unlit;
  v_baked = a_baked;
  v_uv = a_uv;
  v_mat = a_mat.x;
  v_flags = a_mat.y;
  v_dist = distance(world, u_eye);
  v_depth = dot(world - u_eye, u_forward); // GL fog uses the eye-space depth
  v_local = vec2(rp.x, -rp.z);
  v_lightScale = a_normal.w;
  gl_Position = u_viewProj * vec4(world, 1.0);
}`;

export const WORLD_FRAG = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec3 v_normal;
in vec4 v_unlit;
in vec4 v_baked;
in vec2 v_uv;
in float v_mat;
in float v_flags;
in float v_dist;
in vec3 v_world;
in float v_lightScale;
in float v_depth;
in vec2 v_local;
uniform int u_mode;          // 0 safe: baked vertex light; 1 high: environment light per pixel
uniform vec3 u_sunDir;       // GL space, towards the sun
uniform vec3 u_sunColor;
uniform float u_ambient, u_sun, u_back;
uniform vec3 u_fogColor;
uniform float u_fogNear, u_fogFar;
uniform float u_time;
uniform int u_pass;          // 0 opaque, 1 blended
uniform sampler2DArray u_tex;
uniform sampler2D u_params;
uniform sampler2D u_layerMap; // R32F: atlas layer + 1 of each global material id (0 = not resident)
uniform int u_texEnabled;
uniform int u_debug;
uniform vec3 u_eye;
uniform int u_waterFx;       // 1 = HD water surface (reflection cube + animated normals), 0 = flat tint
uniform highp sampler3D u_waterNormals; // 128x128x16 normal volume (or.a relief shader), alpha = height
uniform samplerCube u_sky;    // sky cube of the region (six sky materials), reflected by the water
uniform sampler2D u_shadow;   // scenery-shadow alpha of the batch's map square (R8, 1-texel border)
uniform float u_shadowSize;   // texels per side, 0 = no shadows
out vec4 o_color;
int matLayer(float m) {
  int id = int(m + 0.5) - 1;
  if (id < 0) return -1;
  return int(texelFetch(u_layerMap, ivec2(id, 0), 0).r + 0.5) - 1;
}
void main() {
  vec4 base = u_mode == 1 ? v_unlit : v_baked;
  vec3 rgb = base.rgb;
  float alpha = v_unlit.a;
  float shoreDepth = 4.0;
  float occ = 1.0;
  vec3 n = normalize(v_normal);
  int flags = int(v_flags + 0.5);
  bool water = (flags & 1) != 0;
  if (water) { shoreDepth = alpha * 4.0; alpha = 1.0; } // water vertices carry the distance to the shore (tiles / 4) in their alpha byte
  vec3 tc = vec3(1.0);
  if (u_texEnabled == 1) {
    int layer = matLayer(v_mat);
    if (layer >= 0) {
      vec4 t = texture(u_tex, vec3(v_uv, float(layer)));
      if (t.a < 0.5) discard;
      tc = t.rgb;
      // safe preset only: the baked software colours already carry the floor hue, keep the texture's detail around its mean
      if (u_mode == 0 && (flags & 2) != 0) tc = clamp(tc / texelFetch(u_params, ivec2(layer, 0), 0).rgb, 0.0, 2.0);
    }
    int blend = flags >> 3; // ground blend material (layer + 1), per-vertex weight in v_baked.a (ks/sm/ut multi-material triangles)
    int blayer = blend > 0 ? matLayer(float(blend)) : -1;
    if (blayer >= 0 && v_baked.a > 0.002) {
      vec4 t2 = texture(u_tex, vec3(v_uv, float(blayer)));
      vec3 c2 = t2.rgb;
      if (u_mode == 0) c2 = clamp(c2 / texelFetch(u_params, ivec2(blayer, 0), 0).rgb, 0.0, 2.0);
      tc = mix(tc, c2, v_baked.a * t2.a);
    }
  }
  if (u_mode == 0) rgb = clamp(rgb * tc, 0.0, 1.0);
  if (u_mode == 1) {
    // kga fixed-function light: ambient = sun colour * ambient (light model), light 0 = sun colour * sun along L, light 1 = sun colour
    // * -back along -L (kga.k/kga.n/kga.VA); GL_COLOR_MATERIAL ambient+diffuse = vertex colour, clamped, then GL_MODULATE texture
    float nl = dot(n, u_sunDir);
    float light = u_ambient + v_lightScale * (u_sun * max(nl, 0.0) - u_back * max(-nl, 0.0));
    rgb = clamp(rgb * u_sunColor * light * occ, 0.0, 1.0) * tc;
    if ((flags & 4) != 0 && u_shadowSize > 0.0) {
      // sm.a/cu.a: shadow pass = black with the shadow texture's alpha, blended over the ground
      float a = texture(u_shadow, (v_local / 8.0 + 1.0) / u_shadowSize).r;
      rgb *= 1.0 - a;
    }
    float f = clamp((v_depth - u_fogNear) / max(u_fogFar - u_fogNear, 1.0), 0.0, 1.0);
    if (water) {
      if (u_waterFx == 1) {
        // dca / em fragment shader (623 GL water): reflect the view ray off a normal from the animated volume, look the reflection up in
        // the sky cube, fresnel * shore as the surface alpha, sun specular on top, fogged like the rest of the scene
        vec3 wv = normalize(v_world - u_eye);
        vec4 nt = texture(u_waterNormals, vec3(v_world.xz / 1024.0, fract(u_time / 40.0)));
        vec3 wn = normalize(nt.rbg * 2.0 - 1.0);
        vec3 refl = reflect(wv, wn);
        vec3 env = texture(u_sky, refl).rgb;
        float spec = pow(clamp(dot(u_sunDir, refl), 0.0, 1.0), 96.0 + 928.0 * abs(u_sunDir.y));
        float shore = clamp(shoreDepth / 1.5 - 0.35 * nt.a, 0.0, 1.0);
        float fres = pow(1.0 - abs(dot(wv, wn)), 2.0);
        vec3 surface = env + u_sunColor * spec * shore;
        vec3 base = mix(rgb, u_fogColor, f);
        rgb = mix(base, mix(surface, u_fogColor, f), clamp(fres * shore, 0.0, 1.0));
        f = 0.0;
      } else {
        float w = sin(v_world.x * 0.021 + u_time * 1.3) * sin(v_world.z * 0.017 - u_time * 1.1);
        rgb = mix(rgb, vec3(0.55, 0.75, 0.95), 0.10 + 0.08 * w);
        if (u_mode == 1) alpha = 0.82;
      }
    }
    rgb = mix(rgb, u_fogColor, f);
  }
  if (u_debug == 3) { o_color = vec4(texture(u_shadow, (v_local / 8.0 + 1.0) / max(u_shadowSize, 1.0)).r * 3.0, float(flags) / 8.0, u_shadowSize / 2048.0, 1.0); return; }
  if (u_debug == 2) { o_color = vec4(mod(v_mat, 256.0) / 255.0, floor(v_mat / 256.0) / 255.0, v_flags / 255.0, 1.0); return; }
  if (u_pass == 0 && alpha < 0.999) discard;
  if (u_pass == 1 && alpha >= 0.999 && !water) discard;
  o_color = vec4(rgb, alpha);
}`;
