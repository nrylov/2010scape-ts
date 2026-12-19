/** GLSL ES 3.00 sources. One program serves both quality presets; `u_mode` selects baked vertex light (0) or environment light (1). */
export const WORLD_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_normal;
layout(location=2) in vec4 a_unlit;
layout(location=3) in vec4 a_baked;
layout(location=4) in vec2 a_uv;
layout(location=5) in vec2 a_mat;
uniform mat4 u_viewProj;
uniform vec3 u_origin;
uniform vec3 u_eye;
uniform float u_yaw;
out vec3 v_normal;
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
uniform int u_texEnabled;
uniform int u_debug;
out vec4 o_color;
void main() {
  vec4 base = u_mode == 1 ? v_unlit : v_baked;
  vec3 rgb = base.rgb;
  float alpha = u_mode == 1 ? v_unlit.a : v_unlit.a;
  float occ = u_mode == 1 ? v_baked.a : 1.0;
  vec3 n = normalize(v_normal);
  bool water = v_flags > 0.5 && v_flags < 1.5;
  if (v_mat > 0.5 && u_texEnabled == 1) {
    vec2 uv = v_uv;
    vec4 t = texture(u_tex, vec3(uv, v_mat - 1.0));
    if (t.a < 0.5) discard;
    vec3 tc = t.rgb;
    if (v_flags > 1.5 && v_flags < 2.5) tc = clamp(tc / texelFetch(u_params, ivec2(int(v_mat) - 1, 0), 0).rgb, 0.0, 2.0);
    rgb = clamp(rgb * tc, 0.0, 1.0);
  }
  if (u_mode == 1) {
    float nl = dot(n, u_sunDir);
    float light = u_ambient + u_sun * max(nl, 0.0) - u_back * max(-nl, 0.0);
    rgb = clamp(rgb * u_sunColor * light * occ, 0.0, 1.0);
    if (water) {
      float w = sin(v_world.x * 0.021 + u_time * 1.3) * sin(v_world.z * 0.017 - u_time * 1.1);
      vec3 vdir = normalize(v_world - vec3(0.0));
      rgb = mix(rgb, vec3(0.55, 0.75, 0.95), 0.10 + 0.08 * w);
      alpha = 0.82;
    }
    float f = clamp((v_dist - u_fogNear) / max(u_fogFar - u_fogNear, 1.0), 0.0, 1.0);
    rgb = mix(rgb, u_fogColor, f);
  }
  if (u_debug == 2) { o_color = vec4(mod(v_mat, 256.0) / 255.0, floor(v_mat / 256.0) / 255.0, v_flags / 255.0, 1.0); return; }
  if (u_pass == 0 && alpha < 0.999) discard;
  if (u_pass == 1 && alpha >= 0.999 && !water) discard;
  o_color = vec4(rgb, alpha);
}`;
