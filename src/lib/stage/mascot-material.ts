import { Mesh, type MeshPhysicalMaterial, ShaderMaterial, Vector3 } from "three";

export type Bend = { gulp: { value: number }; from: { value: Vector3 }; one: { value: Vector3 }; two: { value: Vector3 }; to: { value: Vector3 } };

// The light rig travels with the camera. Analytic soft boxes and the two coloured
// walls need neither an environment map nor an offscreen pass to prefilter one.
const vertexShader = (shapes: number[]) => `
  varying vec3 pigment, surface, view;
  #ifdef LID
    varying vec3 shell;
  #endif
  #ifdef NECK
    uniform float gulp;
    uniform vec3 from, one, two, to;
    uniform mat4 unpack;
  #endif
  ${shapes.length ? `uniform float weights[${shapes.length}];` : ""}
  ${shapes.map(i => `attribute vec3 delta${i}, slope${i};`).join("\n")}

  void main() {
    vec3 p = position, n = normal;
    ${shapes.map(i => `p += delta${i} * weights[${i}]; n += slope${i} * weights[${i}];`).join("\n")}
    #ifdef LID
      shell = normal;
    #endif
    #ifdef NECK
      // Unpack the straight neck and carry each cross-section along a cubic.
      vec3 rest = (unpack * vec4(p, 1.)).xyz;
      float t = rest.y, s = 1. - t;
      vec3 along = normalize(s*s*(one - from) + 2.*s*t*(two - one) + t*t*(to - two));
      vec3 across = normalize(cross(along, vec3(0., 0., 1.))), toward = cross(across, along);
      n = across * n.x + along * n.y + toward * n.z;
      float bulge = 1. + .8 * (1. - smoothstep(.0, .23, abs(t - (1.3 - 1.6 * gulp))));
      p = s*s*s*from + 3.*s*s*t*one + 3.*s*t*t*two + t*t*t*to + (across * rest.x + toward * rest.z) * bulge;
    #endif
    pigment = color.rgb;
    surface = normalMatrix * n;
    vec4 mv = modelViewMatrix * vec4(p, 1.);
    view = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = `
  varying vec3 pigment, surface, view;
  uniform float coat, roughness, mouth, glass;
  #ifdef LID
    varying vec3 shell;
    uniform float closed;
  #endif

  // Rounded studio strips. Broaden highlights on subpixel ridges as they turn.
  float strip(vec2 uv, vec2 size, float blur) {
    vec2 d = max(abs(uv) - size, vec2(0.));
    float q = blur / (blur + dot(d, d));
    return q * q;
  }
  void main() {
    vec3 n = normalize(surface);
    #ifdef DOUBLE_SIDED
      if (!gl_FrontFacing) n = -n;
    #endif
    vec3 v = normalize(view), r = reflect(-v, n);
    vec3 base = pigment;
    #ifdef LID
      vec3 lid = normalize(shell);
      float crease = abs(lid.z - .35 * lid.y + .16 * lid.x * lid.x);
      float lash = (1. - smoothstep(.045, .10, crease)) * smoothstep(.37, .68, lid.y);
      base *= 1. - .99 * closed * lash;
    #endif

    float key = max(0., dot(n, vec3(-.40, .68, .61)) + .14);
    vec3 light = vec3(.255, .214, .26) + key * vec3(.86, .825, .805);
    light += vec3(.38, .089, .04) * max(0., -.51 * n.y - .77 * n.x);
    light += vec3(.145, .205, .405) * max(0., n.x);
    float cavity = mouth * smoothstep(.002, .016, base.r - base.b);
    float shine = coat * (1. - cavity);
    float edge = 1. - clamp(dot(v, n), 0., 1.);
    vec3 rim = mix(vec3(1., .054, .014), vec3(.07, .275, 1.), smoothstep(-.55, .38, n.x));
    float back = max(0., -r.z);
    vec3 reflection = rim * back * back * (.12 + 1.48 * edge * edge);
    reflection += vec3(.15, .20, .36) * max(0., r.y) * (.13 + edge);

    vec3 dx = dFdx(n), dy = dFdy(n);
    float spread = min(.25, dot(dx, dx) + dot(dy, dy));
    float blur = .0013 + .045 * roughness * roughness + .32 * spread;
    float front = smoothstep(.04, .42, r.z);
    float softbox = strip(r.xy - vec2(-.40, .57), vec2(.156, .040), blur);
    float fill = strip(r.xy - vec2(.82, .22), vec2(.021, .32), blur * .64);
    float top = strip(r.xy - vec2(.09, .96), vec2(.38, .01), blur);
    reflection += front * (softbox * vec3(1., .95, .82) + fill * vec3(.39, .63, 1.) + top * vec3(.32, .36, .47))
      * ((1.15 + .4 * glass) / (1. + 63. * blur));

    // Roll the white latex into the highlights, keeping the wrinkles and
    // knuckles legible against a white counter.
    vec3 diffuse = base * light;
    vec3 excess = max(diffuse - .64, vec3(0.));
    vec3 lit = diffuse - excess + excess / (1. + 3.2 * excess) + shine * reflection;
    // Light returned through the iris, below the corneal highlight.
    lit += glass * base * (.08 + .45 * max(0., -n.y));
    gl_FragColor = vec4(lit, 1.);
    #include <colorspace_fragment>
  }
`;

/** Bind quantized position/normal deltas directly. Even the most expressive face
 * uses only eleven attributes, and no morph textures have to be built at load. */
export function dress(mesh: Mesh, closed?: { value: number }, bend?: Bend) {
  const { geometry, morphTargetInfluences: weights } = mesh;
  const { name, roughness, clearcoat, side } = mesh.material as MeshPhysicalMaterial;
  const shapes: number[] = [];
  if (weights?.length) {
    const { position, normal } = geometry.morphAttributes;
    if (!position || !normal || !geometry.morphTargetsRelative) throw new Error(`Invalid shape keys on ${mesh.name}`);
    position.forEach((attribute, i) => {
      geometry.setAttribute(`delta${i}`, attribute);
      geometry.setAttribute(`slope${i}`, normal[i]);
      shapes.push(i);
    });
    geometry.morphAttributes = {};
    mesh.frustumCulled = false;
  }
  const material = new ShaderMaterial({
    name, vertexShader: vertexShader(shapes), fragmentShader, vertexColors: true, side,
    uniforms: {
      coat: { value: mesh.name === "body_beast" ? .30 : clearcoat ?? 0 }, roughness: { value: roughness },
      mouth: { value: Number(mesh.name === "beast_skin") }, glass: { value: Number(name === "eye") },
      weights: { value: weights },
    },
  });
  if (bend) {
    mesh.updateMatrix();
    material.defines.NECK = 1;
    Object.assign(material.uniforms, bend, { unpack: { value: mesh.matrix.clone() } });
    mesh.position.set(0, 0, 0);
    mesh.scale.set(1, 1, 1);
    mesh.quaternion.identity();
    mesh.frustumCulled = false;
  }
  if (closed) {
    material.defines.LID = 1;
    material.uniforms.closed = closed;
  }
  mesh.material = material;
}

export function neck(): Bend {
  return {
    gulp: { value: 0 }, from: { value: new Vector3() }, one: { value: new Vector3() },
    two: { value: new Vector3() }, to: { value: new Vector3() },
  };
}
