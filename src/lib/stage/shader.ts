export const VERTEX = `#version 300 es
uniform vec4 rect;
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 p = rect.xy + rect.zw * uv;
  gl_Position = vec4(p * vec2(2., -2.) + vec2(-1., 1.), 0, 1);
}`;

/** Room and lettering share a camera. Only the wall changes colour as the wave passes behind a word. */
export const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D sheet;
uniform vec3 room, view;
uniform vec2 turn, em, pinch;
uniform float time, level, kick, material, counter;
in vec2 uv;
out vec4 colour;

vec3 wall() {
  // Turn around the centre of the counter. At a quarter turn the divide is out of view.
  float altitude = uv.y / max(.1,counter);
  vec2 p = vec2(uv.x, altitude) - .5;
  float arc = p.y + .06 - .035 * view.y;
  float split = p.x * turn.x + turn.y * (.88 - .46 * arc * arc) + .5 - room.x;
  float wave = sin(uv.y * 13. - time * 1.4) + .48 * sin(uv.y * 31. + time * 1.8);
  split += (.009 + level * .024) * wave + .012 * view.x;
  split += (room.x - .5) * (.69 * arc * arc - .14) + kick * (.32 - 1.8 * arc * arc);
  float aa = max(fwidth(split), .0001);
  vec2 q = (p + .024 * view.xy) * vec2(view.z, counter) * (1. - .035 * level);
  q.x += .6 * turn.y;
  float t = time * (.012 + .013 * room.y);
  float billow = texture(sheet, q * .29 + vec2(0., t)).r;
  float haze = texture(sheet, q * .45 + .25 * billow + vec2(.5, t)).r;
  float d = .55 * billow + .45 * haze;
  float shade = length(p * vec2(1.32, 1.12)) + .57 * (d - .5) - .1 * level;
  vec3 fire = mix(vec3(.99,.145,.035), vec3(.46,.004,.012), smoothstep(.31,.93,shade));
  fire += vec3(.08,.2,.025) * (smoothstep(.47,.79,d) + .44 * level) * (1. - smoothstep(.3,.82,shade));
  fire *= .8 + .2 * room.y;
  vec3 sky = mix(vec3(.025,.105,.73), vec3(.115,.46,1.), smoothstep(.04,.96,altitude));
  float cloud = smoothstep(.76,1.22,altitude + (d - .48) * .88);
  sky = mix(sky, vec3(.84,.91,1.), .84 * cloud);
  sky *= 1. - .28 * room.z;
  // A little contact shadow on the fold where the two surfaces meet.
  vec3 paint = mix(fire, sky, smoothstep(-aa,aa,split));
  return paint * (1. - .22 * (1. - smoothstep(.0,.037,abs(split))));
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
  // The leading edge narrows first, then the rest folds into the mouth.
  p *= 1. + 3.8 * dot(p,pinch) * (1. - 4. * p * p);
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
  return vec4(mix(block,front,face),cover);
}

void main() {
  if (material == 0.) colour = vec4(wall(),1.);
  else colour = letters();
}
`;
