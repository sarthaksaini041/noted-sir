import type { Draw } from "./actor";
import {
  AmbientLight, BackSide, BoxGeometry, Color, DirectionalLight, Group, type Material, Mesh, MeshBasicMaterial, type MeshPhysicalMaterial, type Object3D,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, Vector3, WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

/** `mood` runs from 1, the beast in charge, to -1, the balloon in charge. At 0 both heads talk. */
export type Pose = { mood: number; yell: number; talk: number; time: number; still?: boolean; resting?: boolean; opening?: boolean; look: [number, number]; flip: boolean; turn?: number };

/** What the camera sees, in model units: the counter's edge, the height above it, and what hangs below it. */
const FRAME = { edge: -1.57, above: 3.55, below: 0.355, width: 4.05, distance: 9.4 };
/** How far the jaw turns. The model's shape keys were made for the same angles, see mascot/build.py. */
const JAW = { shut: -0.44, scream: 0.36 };
/** Where each head goes: x, y, z, size. */
const PLACES = {
  beast: { both: [-0.92, 0.24, 0, 0.92], beast: [-0.1, 0.16, 0.35, 1.1], calm: [-1.22, -0.42, -0.3, 0.7] },
  calm: { both: [0.92, 0.22, 0, 0.96], beast: [1.5, -0.34, -0.6, 0.66], calm: [0.16, 0.12, 0.35, 1.18] },
};
const ROOTS = { beast: new Vector3(-0.36, -1.12, -0.14), calm: new Vector3(0.37, -1.02, -0.13) };

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

export type Act = "idle" | "listen" | "rage" | "chew" | "swallow" | "present" | "smug" |
  "peel" | "phoneRing" | "onCall" | "hangUp" | "startled";

// Seconds into each gesture to hold for reduced motion.
const STILL: Record<Act, number> = {
  idle: 0, listen: .4, rage: .4, chew: .23, swallow: .24, present: .48, smug: .38,
  peel: .47, phoneRing: .12, onCall: .3, hangUp: .33, startled: .15,
};
const beat = (time: number, start: number, end: number) => time >= start && time < end ? 1 : 0;
const between = (lo: number, hi: number) => mix(lo, hi, Math.random());

function stance() {
  return {
    x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, stretch: 0, eyeX: 0, eyeY: 0,
    mouth: 0, worry: 0, lid: 0, wink: 0, brow: 0, cheek: 0, lead: 0,
  };
}
type Stance = ReturnType<typeof stance>;
const channels = Object.keys(stance()) as (keyof Stance)[];
const step = 1 / 120;

// Keep velocity through interruptions. The eyes arrive first, then the skull, then the soft tissue.
class Head {
  pose = stance();
  private speed = stance();
  private lag = 0;
  private drift = 0;
  get sway() { return Math.max(-1, Math.min(1, this.lag * 3)); }

  follow(target: Stance, snap: boolean) {
    for (const key of channels) {
      const fast = key === "eyeX" || key === "eyeY" || key === "lid" || key === "wink" || key === "mouth";
      const rate = fast ? 52 : key === "lead" ? 16 : 25;
      const damping = fast || key === "lead" ? 1.65 : 1.22;
      const delta = target[key] - this.pose[key];
      this.speed[key] = snap ? 0 : this.speed[key] + step * rate * (rate * delta - damping * this.speed[key]);
      this.pose[key] = snap ? target[key] : this.pose[key] + step * this.speed[key];
    }
    const pull = this.speed.roll - this.speed.x - .45 * this.speed.yaw;
    this.drift += step * (13 * pull - 195 * this.lag - 12 * this.drift);
    this.lag += step * this.drift;
    if (snap) this.lag = this.drift = 0;
  }
}

class Acting {
  beast = new Head();
  calm = new Head();
  private cue: Act = "idle";
  private heat?: number;
  private elapsed = 0;
  private lastTime?: number;
  private remainder = 0;
  private poked = Infinity;
  private blink = between(1, 3);
  private dart = 0;
  private glance = 0;
  private exchange = -between(1.5, 3);
  private interlude: "interrupt" | "stare" | "nod" = "interrupt";
  private tempo = 1;
  private breath = 0;
  private inhale = false;
  private bite = 0;
  private side = 1;
  private shake = 0;
  private jitter = 0;
  private wasStill = false;
  clock = 0;
  gulp = 1;

  act(name: Act, heat?: number) {
    if (name === "swallow") this.gulp = 0;
    if (heat !== undefined) this.heat = clamp(heat);
    if (name === "startled") {
      this.poked = 0;
      return;
    }
    if (name !== this.cue || this.wasStill || name === "hangUp" || name === "smug" || name === "swallow" || name === "peel") {
      this.elapsed = this.bite = 0;
      this.poked = Infinity;
      this.exchange = -between(1.5, 3.5);
    }
    this.cue = name;
  }

  advance(p: Pose, still: boolean) {
    const delta = this.lastTime === undefined ? 0 : p.time - this.lastTime;
    const snap = this.lastTime === undefined || still || this.wasStill;
    this.wasStill = still;
    this.lastTime = p.time;
    if (snap) {
      this.remainder = 0;
      if (still) this.gulp = this.cue === "swallow" && this.poked === Infinity ? .48 : 1;
      this.direct(p, true, still);
      return;
    }
    // Stage wraps at 1,000 s. Discard time spent in a background tab.
    this.remainder += Math.min(.25, Math.max(0, delta < -999 ? delta + 1000 : delta));
    while (this.remainder + 1e-9 >= step) {
      this.remainder -= step;
      this.clock += step;
      this.elapsed += step;
      this.poked += step;
      // Once released, the lump travels down the neck even if another cue interrupts.
      this.gulp = Math.min(1, this.gulp + step / .66);
      this.direct(p, false, false);
    }
  }

  private direct(p: Pose, snap: boolean, still: boolean) {
    const heat = this.heat ?? clamp((p.mood + 1) / 2);
    // Let the springs arrive at the open-eyed resting pose before the clock
    // stops. Reduced motion alone uses an immediate snap.
    if (p.resting) still = true;
    const act = p.resting ? "idle" : this.poked < .83 ? "startled" : this.cue;
    const t = still ? STILL[act] : act === "startled" ? this.poked : this.elapsed;
    const level = still ? .72 : clamp(p.yell);
    const x = still ? 0 : p.look[0] * (p.flip ? -1 : 1), y = still ? 0 : p.look[1];
    const b = stance(), c = stance();
    b.mouth = .1 + .95 * level;
    c.mouth = still ? .3 : p.talk;
    c.worry = clamp(p.mood);
    c.lid = mix(-.12, -1.05, c.worry);
    if (!still && !snap) {
      this.blink -= step;
      if (this.blink < -.13) this.blink = Math.random() < .14 ? .1 : between(1.9, 5.4);
      this.dart -= step;
      if (this.dart < 0) {
        this.glance = this.glance ? 0 : between(-.32, .32);
        this.dart = this.glance ? between(.12, .38) : between(.6, 2.3);
      }
      this.breath -= step;
      if (this.breath < 0) {
        this.inhale = !this.inhale;
        this.breath = this.inhale ? between(.7, 1.25) : between(1.1, 1.8);
      }
      this.jitter -= step;
      if (this.jitter < 0) {
        this.jitter = between(.045, .085);
        this.shake = between(-1, 1);
      }
      if (act === "idle") this.exchange += step * this.tempo;
      if (this.exchange > 2.05) {
        this.exchange = -between(1.9, 5.6);
        this.tempo = between(.8, 1.2);
        this.interlude = this.interlude !== "interrupt" ? "interrupt" : Math.random() < .5 ? "nod" : "stare";
      }
    }
    const noise = still ? 0 : this.shake;
    const breath = still ? 0 : (this.inhale ? 1 : -1) * clamp(this.breath);
    let attention = 1;
    switch (act) {
      case "idle": {
        // Unfreeze the opening pose. The beast winds up, then the balloon
        // flinches a fraction later, just as the first words hit the wall.
        if (p.opening && this.clock < .55) {
          const brace = beat(this.clock, .05, .19);
          const shout = beat(this.clock, .19, .37);
          const wince = beat(this.clock, .23, .39);
          b.y = -.12 * brace + .08 * shout;
          b.stretch = -.12 * brace + .06 * shout;
          b.pitch = .18 * brace - .16 * shout;
          b.mouth = this.clock < .05 ? .78 : shout;
          c.lid = wince * 1.3;
          c.roll = -.22 * wince;
          c.y = -.13 * wince;
          c.mouth = .3;
          break;
        }
        // Look across, interrupt, flinch, take a long breath, smile for the customer.
        const s = still ? -1 : this.exchange;
        if (this.interlude === "stare") {
          // The balloon catches the beast staring. Both immediately look innocent.
          b.eyeX = .52 * beat(s, 0, 1.16);
          b.yaw = .42 * beat(s, .19, 1.18);
          c.eyeX = -.51 * beat(s, .7, 1.46);
          c.brow = .46 * beat(s, .8, 1.53);
          c.roll = .14 * beat(s, .87, 1.51);
          b.pitch = .22 * beat(s, 1.17, 1.46);
          break;
        }
        if (this.interlude === "nod") {
          const nod = beat(s, .14, .3) + beat(s, .46, .62);
          c.pitch = .22 * nod;
          c.y = -.09 * nod;
          c.lid = mix(c.lid, 1.3, nod);
          b.roll = .24 * beat(s, .45, 1.31);
          b.eyeX = .43 * beat(s, .35, 1.26);
          break;
        }
        const across = beat(s, 0, .86), shout = beat(s, .4, .77), wince = beat(s, .48, .91);
        const sigh = beat(s, .96, 1.53), smile = beat(s, 1.54, 1.96);
        b.yaw = .54 * across;
        b.eyeX = .48 * across;
        b.x = .08 * shout;
        b.y = .06 * shout - .09 * beat(s, .21, .4);
        b.roll = -.21 * shout;
        b.mouth = mix(b.mouth, 1, shout);
        b.x += noise * (.045 * shout + .018 * level);
        c.eyeX = -.48 * beat(s, .13, 1);
        c.yaw = -.36 * beat(s, .2, 1.09);
        c.x = .05 * wince;
        c.y = -.14 * wince - .095 * sigh + .065 * smile;
        c.roll = -.24 * wince + .12 * smile;
        c.pitch = .17 * sigh;
        c.stretch = -.10 * wince;
        c.lid = mix(c.lid, 1.32, wince + sigh);
        c.cheek = sigh;
        c.worry = mix(c.worry, 1, wince) * (1 - smile);
        c.mouth = mix(c.mouth, .95, smile);
        attention -= .75 * across;
        break;
      }
      case "listen":
        b.roll = .3; b.y = -.08; b.pitch = .12; b.mouth = .08;
        c.roll = -.32; c.z = .28; c.y = .085; c.brow = .48;
        c.mouth = 0; c.worry = .35; c.lid = -.74;
        break;
      case "rage": {
        const load = beat(t, 0, .13), force = (.33 + .67 * heat) * (.25 + .75 * level);
        b.lead = .55 + .32 * heat;
        b.y = -.18 * load + .045 * force;
        b.z = -.26 * load + .37 * force;
        b.stretch = -.13 * load + .06 * force;
        b.pitch = .22 * load - .19 * force;
        b.x = noise * .105 * force; b.roll = noise * .19 * force;
        b.mouth = .08 + (1 - load) * force;
        c.worry = .62 + .38 * heat; c.lid = -.95; c.mouth = 0;
        c.eyeX = -.46; c.roll = -.22 * force; c.y = -.12 * force;
        if (t > .14 && t < .34) c.lid = 1.27;
        break;
      }
      case "chew": {
        if (!still && (this.bite -= step) < 0) {
          this.bite = between(.31, .49) - .07 * heat;
          this.side *= -1;
        }
        const crunch = still ? .85 : this.bite < .15 ? 1 : 0;
        const side = still ? 1 : this.side;
        c.lead = .84; c.y = .09 - .19 * crunch; c.x = side * .08;
        c.roll = side * .19; c.stretch = .055 - .17 * crunch;
        c.mouth = 1 - crunch; c.cheek = .4 + .6 * crunch;
        c.worry = .15; c.lid = -.33 + .64 * crunch; c.eyeY = .26;
        b.eyeX = .47; b.yaw = .41; b.pitch = -.07; b.mouth = .12;
        break;
      }
      case "swallow": {
        const gulp = beat(t, .12, .36), down = beat(t, .36, .6);
        c.lead = .85; c.pitch = -.43 * gulp + .31 * down;
        c.y = -.1 * beat(t, 0, .12) + .22 * gulp - .18 * down;
        c.stretch = .11 * gulp - .14 * down;
        c.lid = t < .45 ? 1.32 : -.64; c.cheek = 1 - clamp((t - .15) / .18);
        c.mouth = c.worry = 0; b.eyeX = .4; b.eyeY = -.36 * down;
        break;
      }
      case "present": {
        const bow = beat(t, .15, .59), prep = beat(t, 0, .15);
        c.lead = .76; c.y = .1 * prep - .17 * bow; c.z = .38 * bow;
        c.roll = .16 * bow; c.pitch = .33 * bow - .1 * prep;
        c.eyeY = -.35 * bow; c.lid = -.62; c.worry = 0;
        c.mouth = bow ? .9 : c.mouth;
        b.pitch = .2 * bow; b.eyeY = -.34 * bow; b.mouth = .07;
        break;
      }
      case "smug":
        if (t < 1.25) {
          c.lead = .8; c.roll = -.24; c.pitch = -.19; c.brow = .52;
          c.wink = beat(t, .2, .51); c.lid = .09; c.mouth = c.worry = 0;
          b.eyeY = .38; b.roll = .2; b.mouth = .08;
        }
        break;
      case "peel": {
        const pull = beat(t, .15, .54);
        c.roll = -.42 * pull; c.x = .09 * pull; c.y = -.19 * pull;
        c.worry = .95; c.eyeX = -.43; c.lid = -.9; c.mouth = 0;
        b.lead = clamp((t - .1) / .43) * .8;
        b.roll = .27 * pull; b.y = -.15 * beat(t, 0, .15) + .02 * pull;
        b.z = .21 * pull; b.mouth = .15 + .85 * pull;
        break;
      }
      case "phoneRing": {
        const ring = t % 1.62;
        const rattle = ring < .68 ? (Math.floor(ring * 12) % 2 ? 1 : -1) : 0;
        c.roll = .24 * rattle; c.y = .10 * Math.abs(rattle);
        c.lid = -.98; c.brow = .35; c.eyeX = -.52; c.worry = .8; c.mouth = 0;
        b.yaw = .45; b.eyeX = .45; b.roll = .24; b.mouth = .2;
        break;
      }
      case "onCall":
        b.lead = .78; b.roll = -.22; b.pitch = .16 - .13 * level;
        b.y = -.1 + .12 * level; b.z = .23; b.mouth = .04 + .96 * level;
        c.yaw = -.18; c.lid = -.74; c.eyeX = -.46; c.roll = .28;
        c.worry = 1; c.mouth = 0;
        break;
      case "hangUp":
        if (t < 1.05) {
          const slam = beat(t, .13, .42);
          b.y = .08 - .34 * slam; b.pitch = .32 * slam; b.stretch = -.15 * slam;
          b.mouth = 0; c.y = -.21 * slam; c.roll = -.29; c.pitch = .19;
          c.lid = 1.32; c.cheek = 1 - slam; c.worry = c.mouth = 0;
        }
        break;
      case "startled": {
        const jump = beat(t, .055, .29), land = beat(t, .29, .46);
        b.y = .055 * jump - .15 * land; b.roll = .25 * jump; b.mouth = jump;
        c.y = .17 * jump - .18 * land; c.roll = -.32 * jump;
        c.stretch = .085 * jump - .15 * land; c.worry = jump; c.lid = jump ? -1.12 : 1.3 * land;
        c.brow = .45 * jump; c.eyeX = -.36 * beat(t, .46, .82);
        break;
      }
    }
    b.y += .036 * breath; c.y -= .045 * breath;
    b.stretch += .018 * breath; c.stretch -= .025 * breath;
    if (!still && this.blink < 0) c.lid = 1.36;
    for (const h of [b, c]) {
      h.yaw += x * .29 * attention;
      h.pitch -= y * .15 * attention;
      h.eyeX += x * .44 * attention + (still ? 0 : this.glance);
      h.eyeY += y * .34 * attention;
    }
    this.beast.follow(b, snap);
    this.calm.follow(c, snap);
  }
}

/** Three soft boxes, a red wall and a blue wall. Everything shiny on the mascot is a reflection of this. */
function studio() {
  const scene = new Scene();
  const panel = (color: number, power: number, size: [number, number, number], at: [number, number, number]) => {
    const box = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power) }));
    box.position.set(...at);
    scene.add(box);
  };
  scene.add(new Mesh(new BoxGeometry(20, 20, 20), new MeshBasicMaterial({ color: new Color(0.06, 0.055, 0.08), side: BackSide })));
  panel(0xfff6ec, 16, [4.6, 1.8, 0.1], [-2.5, 6, 6]);
  panel(0xe6eeff, 9, [0.5, 6, 0.1], [7, 2, 5]);
  panel(0xffffff, 3, [6, 0.1, 4], [0, 9, -2]);
  panel(0xff1e08, 5, [0.1, 8, 4], [-9, 0, -6]);
  panel(0x2f6bff, 4, [0.1, 8, 3], [9, 0, -7]);
  panel(0xff6a40, 0.9, [9, 0.1, 5], [0, -8, 4]);
  return scene;
}

type Bend = { gulp: { value: number }; from: { value: Vector3 }; one: { value: Vector3 }; two: { value: Vector3 }; to: { value: Vector3 } };

/** The necks are modelled straight, from 0 to 1. The vertex shader lays them along a curve between body and head. */
function bendable(mesh: Mesh): Bend {
  const bend: Bend = {
    gulp: { value: 0 },
    from: { value: new Vector3() }, one: { value: new Vector3() }, two: { value: new Vector3() }, to: { value: new Vector3() },
  };
  mesh.updateMatrix();
  const unpack = { value: mesh.matrix.clone() };
  mesh.position.set(0, 0, 0);
  mesh.scale.set(1, 1, 1);
  mesh.quaternion.identity();
  mesh.frustumCulled = false;
  const material = (mesh.material as Material).clone();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, bend, { unpack });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float gulp; uniform vec3 from, one, two, to; uniform mat4 unpack;`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `vec3 rest = (unpack * vec4(position, 1.)).xyz; float t = rest.y, s = 1. - t;
        vec3 along = normalize(3.*s*s*(one - from) + 6.*s*t*(two - one) + 3.*t*t*(to - two));
        vec3 across = normalize(cross(along, vec3(0., 0., 1.))), toward = cross(across, along);
        vec3 objectNormal = across * normal.x + along * normal.y + toward * normal.z;`,
      )
      .replace(
        "#include <begin_vertex>",
        `float bulge = 1. + .8 * (1. - smoothstep(.0, .23, abs(t - (1.3 - 1.6 * gulp))));
        vec3 transformed = s*s*s*from + 3.*s*s*t*one + 3.*s*t*t*two + t*t*t*to + (across * rest.x + toward * rest.z) * bulge;`,
      );
  };
  mesh.material = material;
  return bend;
}

/** The five animated meshes have at most four relative shape keys each.
 * Feed their quantized deltas straight to the vertex shader instead of
 * unpacking every vertex into float textures on the first visible frame. */
function bindShapes(mesh: Mesh) {
  const { geometry, morphTargetInfluences: weights } = mesh;
  if (!weights?.length || !geometry.morphTargetsRelative || Array.isArray(mesh.material)) return;
  const { position, normal } = geometry.morphAttributes;
  if (!position || !normal || position.length !== normal.length || weights.length > 4) return;

  const material = mesh.material.clone();
  const prepare = mesh.material.onBeforeCompile;
  const indices = position.map((attribute, i) => {
    geometry.setAttribute(`delta${i}`, attribute);
    geometry.setAttribute(`slope${i}`, normal[i]);
    return i;
  });
  geometry.morphAttributes = {};
  mesh.frustumCulled = false;
  material.customProgramCacheKey = () => `shapes:${material.name}:${indices.length}`;
  material.onBeforeCompile = (shader, renderer) => {
    prepare.call(material, shader, renderer);
    shader.uniforms.weights = { value: weights };
    shader.vertexShader = [
      `uniform float weights[${indices.length}];`,
      ...indices.map(i => `attribute vec3 delta${i}, slope${i};`),
      shader.vertexShader
        .replace("#include <morphtarget_vertex>", indices.map(i => `transformed += delta${i} * weights[${i}];`).join("\n"))
        .replace("#include <morphnormal_vertex>", indices.map(i => `objectNormal += slope${i} * weights[${i}];`).join("\n")),
    ].join("\n");
  };
  mesh.material = material;
}

/** Brings the Blender mascot to life on its own see-through canvas. Throws if the browser has no WebGL 2. */
export class Creature {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera();
  private body = new Group();
  private parts = new Map<string, Object3D>();
  private necks?: { beast: Bend; calm: Bend };
  private last?: Pose;
  private gone = false;

  constructor(private canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.camera.position.set(0, 0.1, FRAME.distance);
    const pmrem = new PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(studio(), 0.02).texture;
    pmrem.dispose();
    const light = (color: number, power: number, at: [number, number, number]) => {
      const l = new DirectionalLight(color, power);
      l.position.set(...at);
      this.scene.add(l);
    };
    light(0xfff4ea, 1.9, [-1.5, 3.2, 4]);
    light(0xff2a10, 2.2, [-3.6, 0.8, -2.2]);
    light(0x4a86ff, 0.6, [3.4, 1.2, -2.4]);
    this.scene.add(new AmbientLight(0xffffff, 0.55), this.body);
    // The counter: nothing to see, but it hides the belly and lets the claws hang in front.
    const counter = new Mesh(new PlaneGeometry(12, 4), new MeshBasicMaterial({ colorWrite: false }));
    counter.position.set(0, -1.43 - 2, 0.8);
    counter.renderOrder = -1;
    this.scene.add(counter);
  }

  async load(model: ArrayBuffer) {
    const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(model, "");
    if (this.gone) return;
    scene.traverse((o) => {
      this.parts.set(o.name, o);
      const material = (o as Mesh).material as MeshPhysicalMaterial | undefined;
      if (material?.name === "latex") {
        material.envMapIntensity = 1.2;
        material.color.setRGB(1.19, 1.16, 1.13); // rubber glows a little, plain shading makes it grey
      }
      if (material?.name === "hide") {
        material.envMapIntensity = 0.85;
        material.roughness = 0.34;
        // The inside of the mouth is the red part of the skin. It is a cave, so it must not mirror the studio.
        material.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <lights_physical_fragment>",
            `#include <lights_physical_fragment>
            float cave = smoothstep(.004, .022, vColor.r - vColor.b);
            material.clearcoat *= 1. - cave; material.specularColor *= 1. - .95 * cave;`,
          );
        };
      }
      if (o instanceof Mesh) bindShapes(o);
    });
    // A curved lash on the closed lids keeps a wink readable at phone size.
    for (const side of ["L", "R"] as const) {
      const lid = this.parts.get(`calm_lid${side}`)!.children[0] as Mesh;
      const material = (lid.material as Material).clone();
      material.onBeforeCompile = (shader) => {
        shader.uniforms.closed = this.eyelids[side];
        shader.vertexShader = "varying vec3 shell;\n" + shader.vertexShader.replace(
          "#include <begin_vertex>", "#include <begin_vertex>\n shell = normal;",
        );
        shader.fragmentShader = "varying vec3 shell; uniform float closed;\n" + shader.fragmentShader.replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          vec3 n = normalize(shell);
          float crease = abs(n.z - .35 * n.y + .16 * n.x * n.x);
          float lash = (1. - smoothstep(.045, .10, crease)) * smoothstep(.37, .68, n.y);
          diffuseColor.rgb *= 1. - .98 * closed * lash;`,
        );
      };
      lid.material = material;
    }
    this.body.add(scene);
    const neck = (name: string) => bendable(this.parts.get(name) as Mesh);
    const necks = { beast: neck("neck_beast"), calm: neck("neck_calm") };
    await new Promise(requestAnimationFrame);
    if (this.gone) return;
    await this.renderer.compileAsync(this.scene, this.camera);
    this.necks = necks;
  }

  /** All in one go, so the page never shows the pose: it is redrawn before the next frame reaches the screen. */
  photograph(pose: Pose, ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, at: { x: number; y: number; width: number; height: number }) {
    if (!this.necks) return;
    const shown = this.last;
    const portrait = new Acting();
    portrait.advance(pose, false);
    const { width, height } = this.canvas;
    this.resize(at.width, at.height);
    this.render(pose, portrait);
    // Without this the copy can start before the last parts are drawn, and a random part goes missing.
    this.renderer.getContext().finish();
    ctx.drawImage(this.canvas, at.x, at.y);
    this.resize(width, height);
    if (shown) this.render(shown, this.actor);
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
    const { edge, above, below, distance } = FRAME;
    const unit = Math.max((above + below) / height, FRAME.width / width);
    const near = 4;
    const k = near / distance;
    const bottom = edge - below - this.camera.position.y;
    const side = (width * unit) / 2;
    this.camera.projectionMatrix.makePerspective(-side * k, side * k, (bottom + height * unit) * k, bottom * k, near, 20);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
  }

  private morph(name: string, values: Record<string, number>) {
    const mesh = this.parts.get(name) as Mesh | undefined;
    for (const [key, value] of Object.entries(values)) {
      const i = mesh?.morphTargetDictionary?.[key];
      if (i !== undefined) mesh!.morphTargetInfluences![i] = value;
    }
  }

  private turn(name: string, x: number, y = 0, z = 0) {
    this.parts.get(name)?.rotation.set(x, y, z);
  }

  private eyelids = { L: { value: 0 }, R: { value: 0 } };
  private actor = new Acting();

  draw({ pose, cue, poke, size }: Draw) {
    if (!this.necks) return false;
    if (size) this.resize(size.width, size.height);
    if (cue) this.actor.act(cue.name, cue.heat);
    if (poke) this.actor.act("startled");
    this.last = pose;
    this.actor.advance(pose, !!pose.still);
    this.render(pose, this.actor);
    return true;
  }

  private render({ mood, flip, turn = Number(flip), still }: Pose, actor: Acting) {
    // The hands stay planted. One head ducks behind the other and their
    // flexible necks cross as they trade places, even on a reversed turn.
    const side = Math.cos(turn * Math.PI);
    const cross = Math.sin(turn * Math.PI);
    const { beast, calm } = actor;
    const b = beast.pose, c = calm.pose;
    // Stage owns the base composition. A speaker can lean into the foreground even in the opposite room.
    mood = mix(mix(mood, 1, clamp(b.lead)), -1, clamp(c.lead));
    const hot = Math.max(mood, 0), cool = Math.max(-mood, 0);
    const hot1 = clamp(hot), cool1 = clamp(cool);
    const put = (who: "beast" | "calm", head: Head, yaw: number, roll: number) => {
      const { both, beast, calm } = PLACES[who];
      const place = (i: number) => both[i] + (beast[i] - both[i]) * hot + (calm[i] - both[i]) * cool;
      const h = head.pose, obj = this.parts.get(who)!;
      const size = place(3), width = size / Math.sqrt(1 + h.stretch);
      obj.scale.set(width, size * (1 + h.stretch), width);
      const front = who === "calm" ? 1 : -1;
      obj.rotation.set(h.pitch + .18 * cross, side * Math.max(-.63, Math.min(.6, yaw + h.yaw)), side * (roll + h.roll) + front * cross * .19);
      obj.position.set(
        side * (place(0) + h.x),
        place(1) + h.y + cross * (front > 0 ? .17 : -.36),
        place(2) + h.z + cross * (front > 0 ? .92 : -1.38),
      );
      const bend = this.necks![who];
      const reach = bend.to.value;
      if (who === "beast") reach.set(-.02, -.36, -.31);
      else reach.set(0, -.64, -.02);
      reach.multiply(obj.scale).applyEuler(obj.rotation).add(obj.position);
      const slack = ROOTS[who].distanceTo(reach) * .42;
      bend.from.value.copy(ROOTS[who]);
      bend.one.value.copy(ROOTS[who]);
      bend.one.value.y += slack;
      bend.one.value.z += .02;
      bend.two.value.copy(reach);
      bend.two.value.x += head.sway * .16;
      bend.two.value.y -= slack;
      bend.gulp.value = who === "calm" ? actor.gulp : 0;
    };
    put("beast", beast, mix(mix(-.22, -.05, hot1), .4, cool1), .06 * (1 - hot1) - .2 * cool1);
    put("calm", calm, mix(mix(.2, -.4, hot1), 0, cool1), -.05 + .1 * hot1);

    const open = clamp(b.mouth);
    const jaw = { shut: cool1, scream: open * (1 - cool1), sway: beast.sway };
    this.morph("beast_skin", jaw);
    this.morph("beast_quills", jaw);
    this.turn("beast_jaw", mix(JAW.scream * open, JAW.shut, cool1));
    this.morph("beast_tongue", { hide: Math.max(cool1, .65 * (1 - clamp(open * 2))), lick: beast.sway * open });
    const tape = this.parts.get("tape")!;
    tape.visible = cool > .42;
    for (const teeth of ["beast_teeth", "beast_teeth_low"]) this.parts.get(teeth)!.visible = !tape.visible;
    tape.scale.set(clamp((cool - .42) * 10), 1, 1);

    const worry = clamp(c.worry), talk = clamp(c.mouth) * (1 - worry);
    this.morph("calm_skin", { worry, talk, sway: calm.sway, puff: clamp(c.cheek) });
    this.morph("calm_teeth", { worry, talk });
    const gaze = (n: number) => Math.max(-.65, Math.min(.65, n));
    for (const [eye, sign] of [["L", 1], ["R", -1]] as const) {
      this.turn(`beast_eye${eye}`, -gaze(b.eyeY), side * gaze(b.eyeX) + sign * .12);
      this.turn(`calm_eye${eye}`, -gaze(c.eyeY) + .07 * (1 - worry), side * gaze(c.eyeX) + sign * .08);
      const lid = mix(c.lid, 1.35, sign < 0 ? clamp(c.wink) : 0);
      this.eyelids[eye].value = clamp((lid - .72) * 2);
      this.turn(`calm_lid${eye}`, lid, 0, -sign * .1 * (1 - worry));
      this.turn(`calm_brow${eye}`, 0, 0, sign * mix(-.24, .45, worry) + c.brow);
    }
    for (let i = 0; i < 3; i++) {
      const drop = this.parts.get(`calm_drop${i}`)!;
      const fall = ((still ? .5 : actor.clock) * .7 + i * .37) % 1;
      drop.visible = worry > .5;
      drop.scale.setScalar(clamp(worry * 2 - 1) * Math.min(1, fall * 4) * (1 - fall ** 6));
      drop.children[0].position.y = (this.dropAt[i] ??= drop.children[0].position.y) - .16 * fall * fall;
    }
    this.renderer.render(this.scene, this.camera);
  }
  private dropAt: number[] = [];

  dispose() {
    this.gone = true;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
