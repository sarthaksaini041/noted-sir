export const VERTEX = `#version 300 es
uniform vec4 rect;
uniform vec3 room, view, light;
uniform vec2 turn;
uniform float time, level, kick, material, counter;
out float split;
out vec2 q;
out vec4 shade;
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 pos = rect.xy + rect.zw * uv;
  gl_Position = vec4(pos * vec2(2., -2.) + vec2(-1., 1.), 0, 1);
  if (material != 0.) return;
  uv = pos;

  // Turn around the centre of the counter. At a quarter turn the divide is out of view.
  float altitude = uv.y / max(.1,counter);
  vec2 p = vec2(uv.x, altitude) - .5;
  float arc = p.y + .06 - .035 * view.y;
  split = p.x * turn.x + turn.y * (.88 - .46 * arc * arc) + .5 - room.x;
  float wave = sin(uv.y * 13. - time * 1.4) + .48 * sin(uv.y * 31. + time * 1.8);
  split += (.009 + level * .024) * wave + .012 * view.x;
  split += (room.x - .5) * (.69 * arc * arc - .14) + kick * (.32 - 1.8 * arc * arc);

  // Anchor the sound waves to the heads as they cross the stage. Keep a
  // common radius on tall phones and wide screens, even as the dock grows.
  q = (uv - vec2(light.x, counter)) * vec2(view.z, 1.) / max(.08, light.y);
  q.y += .49;
  q += .024 * view.xy + vec2(.15 * turn.y, 0.);
  q *= 1. - .085 * level - .048 * kick;

  // Fade the crests below the words, light the pool, shade the foot and the nav.
  shade = vec4(
    smoothstep(-.60, -.43, q.y),
    smoothstep(.6, 1.06, altitude),
    1. - .23 * smoothstep(.84, 1.03, altitude),
    .78 * (1. - smoothstep(.46 * light.z, light.z + .145 * counter, uv.y))
  );
}`;

/** Room and lettering share a camera. Only the wall changes colour as the wave passes behind a word. */
export const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D sheet, profile;
uniform vec3 room, view;
uniform vec2 em;
uniform float time, level, material;
in float split;
in vec2 q;
in vec4 shade;
in vec2 uv;
out vec4 colour;

vec3 wall() {
  float aa = max(fwidth(split), .0001);
  float cool = smoothstep(-aa, aa, split);
  float fold = .23 * (1. - smoothstep(.0, .032, abs(split)));

  // The ridges span .377 to .79, with up to .065 displacement from the teeth.
  float radius = length(q);
  float relief = 0.;
  if (shade.x > 0. && radius < .86 && radius > .31) {
    float offset = .04 * q.x;
    // Fold the angle into octants for the red teeth. Blue keeps circular arcs.
    if (cool < 1.) {
      vec2 a = abs(q + vec2(-q.y, q.x) * .13);
      float angle = min(a.x, a.y) / max(a.x, a.y);
      float tooth = abs(fract(2. * angle) - .5) - .25;
      offset = mix(.26 * tooth, offset, cool);
    }
    relief = (textureLod(profile, vec2(radius + offset, .5), 0.).r - 115. / 255.) * shade.x;
  }

  float air = texture(sheet, q * .32 + vec2(.0, time * .015)).r - .5;
  float bounce = 1. - smoothstep(.16, .82, radius + .12 * air);
  float pool = shade.y;
  float wash = bounce + .64 * relief + .22 * level + .25 * air;
  float x = uv.x - .5;
  float falloff = (shade.z - fold - .26 * x * x) * (1. - shade.w);

  // Only the antialiased seam needs both paints.
  vec3 paint = vec3(0.);
  if (cool < 1.) {
    vec3 fire = vec3(.99,.16,.105) + vec3(.09,.27,-.025) * wash;
    fire += vec3(.26,.07,.055) * relief;
    fire *= (.94 + .06 * room.y - .17 * pool) * falloff;
    paint = fire + vec3(.48,.0,.114) * shade.w;
  }
  if (cool > 0.) {
    vec3 sky = vec3(.085,.235,.83) + vec3(-.06,.34,.23) * wash;
    sky += vec3(.035,.19,.26) * relief + vec3(.11,.23,.14) * pool;
    sky *= (1. - .22 * room.z) * falloff;
    paint = mix(paint, sky + vec3(.014,.026,.39) * shade.w, cool);
  }
  // Stationary dithering keeps the broad gradients from banding.
  float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711,.00584))));
  return paint + (grain - .5) * .023;
}

vec3 enamel(vec2 slope, float depth) {
  vec3 n = normalize(vec3(slope, .64));
  vec3 r = reflect(normalize(vec3(.22 * (uv - .5) - .14 * view.xy, -1.)), n);
  float strip = 1. - smoothstep(.042,.21,abs(r.y - .71 + r.x * .18));
  float side = 1. - smoothstep(.025,.14,abs(r.x + .87));
  float rim = 1. - smoothstep(.0,.043,depth);
  vec3 base = vec3(.029,.009,.015) + vec3(.44,.064,.03) * rim * max(-r.y,0.);
  return base + vec3(.95,.91,.84) * (strip * .81 + side * .37) * (.15 + .85 * rim);
}

vec3 latex(vec2 slope, float depth) {
  float edge = 1. - smoothstep(.0,.048,depth);
  vec3 shade = mix(vec3(.37,.55,.98), vec3(.93,.97,1.), smoothstep(-.8,.53,slope.y));
  vec3 c = mix(vec3(1.), shade, .92 * edge);
  return c + .12 * (1. - smoothstep(.0,.43,length(slope - vec2(-.42,.36) - view.xy * .15)));
}

vec4 letters() {
  bool hot = material > 0.;
  float energy = room.y * room.y;
  vec2 p = uv - .5;
  float rate = time * (8. + 23. * energy);
  vec2 tremor = vec2(sin(rate + uv.y * 5.), cos(rate * 1.13 + uv.x * 6.));
  p += em * (hot ? tremor * energy * (.008 + .041 * level) : vec2(0.,.018 * sin(time * 1.8 + uv.x * 2.)));
  p += .5;
  vec4 tile = texture(sheet, p);
  float grow = hot ? min(1.,.66 + .32 * energy + .21 * level + .035 * tremor.x) : 0.;
  float depth = (mix(tile.r,tile.g,grow) - .5) * .3984;
  float aa = max(.0015,.6 * fwidth(p.y) / em.y);
  float face = smoothstep(-aa,aa,depth);
  // The lower lip is a deep blue on balloons and a dark oxblood on the metal letters.
  vec2 under = vec2(0., hot ? .033 : .059) * em;
  vec2 back = texture(sheet,p-under).rg;
  float base = (mix(back.r,back.g,grow) - .5) * .3984;
  float lip = max(depth,base) + (hot ? .003 : .014);
  float cover = smoothstep(-aa,aa,lip);
  vec3 block = hot ? vec3(.26,.013,.006) : vec3(.005,.036,.32);
  vec2 slope = (tile.ba - .5) * 2.656;
  vec3 front = hot ? enamel(slope, depth) : latex(slope, depth);
  return vec4(mix(block,front,face),cover * abs(material));
}

void main() {
  if (material == 0.) colour = vec4(wall(),1.);
  else colour = letters();
}
`;
