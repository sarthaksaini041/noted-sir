import {
  AmbientLight, BackSide, BoxGeometry, Color, DirectionalLight, Group, type Material, Mesh, MeshBasicMaterial, type MeshPhysicalMaterial, type Object3D,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, Vector3, WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

/** `mood` runs from 1, the beast in charge, to -1, the balloon in charge. At 0 both heads talk. */
export type Pose = { mood: number; yell: number; talk: number; time: number; look: [number, number]; flip: boolean };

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

type Bend = { from: { value: Vector3 }; one: { value: Vector3 }; two: { value: Vector3 }; to: { value: Vector3 } };

/** The necks are modelled straight, from 0 to 1. The vertex shader lays them along a curve between body and head. */
function bendable(mesh: Mesh): Bend {
  const bend: Bend = {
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
        uniform vec3 from, one, two, to; uniform mat4 unpack;`,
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
        `vec3 transformed = s*s*s*from + 3.*s*s*t*one + 3.*s*t*t*two + t*t*t*to + across * rest.x + toward * rest.z;`,
      );
  };
  mesh.material = material;
  return bend;
}

/** The mascot on the page, which also poses for the picture people share. */
let onStage: Creature | null = null;

/** Draws one pose into a picture. Does nothing if the mascot could not load. */
export function photograph(pose: Pose, ctx: CanvasRenderingContext2D, at: { x: number; y: number; width: number; height: number }) {
  onStage?.photograph(pose, ctx, at);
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

  constructor(private canvas: HTMLCanvasElement) {
    onStage = this;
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
    this.load().catch((error) => console.warn("The mascot did not load:", error));
  }

  private async load() {
    const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync("/mascot.glb");
    if (this.gone) return;
    scene.traverse((o) => {
      this.parts.set(o.name, o);
      const material = (o as Mesh).material as MeshPhysicalMaterial | undefined;
      if (material?.name === "latex") {
        material.envMapIntensity = 1.2;
        material.color.setRGB(1.3, 1.27, 1.22); // rubber glows a little, plain shading makes it grey
      }
      if (material?.name === "hide") {
        material.envMapIntensity = 0.85;
        material.roughness = 0.27;
        // The inside of the mouth is the red part of the skin. It is a cave, so it must not mirror the studio.
        material.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <lights_physical_fragment>",
            `#include <lights_physical_fragment>
            float cave = smoothstep(.04, .2, vColor.r);
            material.clearcoat *= 1. - cave; material.specularColor *= 1. - .8 * cave;`,
          );
        };
      }
    });
    this.body.add(scene);
    const neck = (name: string) => bendable(this.parts.get(name) as Mesh);
    const necks = { beast: neck("neck_beast"), calm: neck("neck_calm") };
    await this.renderer.compileAsync(this.scene, this.camera);
    this.necks = necks;
  }

  /** All in one go, so the page never shows the pose: it is redrawn before the next frame reaches the screen. */
  photograph(pose: Pose, ctx: CanvasRenderingContext2D, at: { x: number; y: number; width: number; height: number }) {
    const shown = this.last;
    const { width, height } = this.canvas;
    this.resize(at.width, at.height);
    const drawn = this.draw(pose);
    // Without this the copy can start before the last parts are drawn, and a random part goes missing.
    this.renderer.getContext().finish();
    if (drawn) ctx.drawImage(this.canvas, at.x, at.y);
    this.resize(width, height);
    if (shown) this.draw(shown);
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

  /** Returns false while the model is still loading. */
  draw(pose: Pose) {
    if (!this.necks) return false;
    this.last = pose;
    const { mood, yell, talk, time: t, look: [lookX, lookY], flip } = pose;
    const hot = Math.max(mood, 0);
    const cool = Math.max(-mood, 0);
    const [hot1, cool1] = [clamp(hot), clamp(cool)];
    const x = flip ? -lookX : lookX;
    const put = (who: "beast" | "calm", dx: number, dy: number, turn: [number, number, number]) => {
      const { both, beast, calm } = PLACES[who];
      const [px, py, pz, size] = both.map((v, i) => v + (beast[i] - v) * hot + (calm[i] - v) * cool);
      const head = this.parts.get(who)!;
      head.position.set(px + dx, py + dy, pz);
      head.scale.setScalar(size);
      head.rotation.set(...turn);
      const bend = this.necks![who];
      const [ox, oy, oz] = who === "beast" ? [-0.02, -0.36, -0.14] : [0, -0.64, -0.02];
      const reach = new Vector3(ox, oy, oz).multiplyScalar(size).applyEuler(head.rotation).add(head.position);
      const slack = ROOTS[who].distanceTo(reach) * 0.42;
      bend.from.value.copy(ROOTS[who]);
      bend.one.value.copy(ROOTS[who]).add(new Vector3(0, slack, 0.02));
      bend.two.value.copy(reach).add(new Vector3(0, -slack, 0));
      bend.to.value.copy(reach);
    };

    // The beast shakes with its own noise. Taped shut, it struggles in short fits.
    const fit = cool1 * (Math.sin(t * 1.3) > 0.55 ? 1 : 0.1);
    const shake = 0.02 * yell * (1 - cool1);
    put("beast", 0.05 * Math.sin(t * 1.9) + shake * Math.sin(t * 31) + 0.03 * fit * Math.sin(t * 23), 0.04 * Math.sin(t * 2.7) + shake * Math.cos(t * 27), [
      -0.1 * yell * (1 - cool1) - lookY * 0.16,
      mix(mix(-0.22, -0.05, hot1), 0.4, cool1) + x * 0.32,
      0.07 * Math.sin(t * 1.7) + 0.06 * (1 - hot1) - 0.2 * cool1 + 0.08 * fit * Math.sin(t * 19),
    ]);
    const nervous = hot1 * 0.012 * Math.sin(t * 38);
    put("calm", 0.035 * Math.sin(t * 0.8) + nervous, 0.045 * Math.sin(t * 1.15), [
      -lookY * 0.14 + 0.03 * talk * (1 - hot1),
      mix(mix(0.2, -0.4, hot1), 0, cool1) + x * 0.26,
      -0.05 + 0.06 * Math.sin(t * 0.9) + 0.1 * hot1,
    ]);

    const open = 0.1 + 0.95 * yell;
    const jaw = { shut: cool1, scream: open * (1 - cool1) };
    this.morph("beast_skin", jaw);
    this.morph("beast_quills", jaw);
    this.turn("beast_jaw", mix(JAW.scream * open, JAW.shut, cool1));
    this.morph("beast_tongue", { hide: Math.max(cool1, 0.45 * (1 - clamp(open * 2.5))), lick: Math.sin(t * 5.5) * yell * (1 - cool1) });
    const tape = this.parts.get("tape")!;
    tape.visible = cool > 0.5;
    // Shut, the teeth would stick out through the tape.
    for (const teeth of ["beast_teeth", "beast_teeth_low"]) this.parts.get(teeth)!.visible = !tape.visible;
    tape.scale.set(clamp(cool * 2 - 1), 1, 1);
    const gaze: [number, number] = [-lookY * 0.35, x * 0.45];
    for (const eye of ["beast_eyeL", "beast_eyeR"])
      this.turn(eye, gaze[0] + 0.05 * yell * Math.sin(t * 29), gaze[1] + 0.05 * yell * Math.cos(t * 23) + (eye.endsWith("L") ? 0.12 : -0.12));

    this.morph("calm_skin", { worry: hot1, talk: talk * (1 - hot1) });
    this.morph("calm_teeth", { worry: hot1, talk: talk * (1 - hot1) });
    const blink = Math.max(0, 1 - Math.abs(((t + 1.1) % 3.7) - 0.1) / 0.1);
    // One eyelid twitches. Everything is fine.
    const twitch = Math.sin(t * 1.7) > 0.86 ? Math.sin(t * 47) * 0.09 * (1 - hot1) : 0;
    for (const [side, sign] of [["L", 1], ["R", -1]] as const) {
      this.turn(`calm_eye${side}`, gaze[0] + 0.12 * (1 - hot1), gaze[1] + sign * 0.08);
      this.turn(`calm_lid${side}`, mix(mix(0.14, -1.05, hot1), 0.95, blink) + (sign < 0 ? twitch : 0), 0, -sign * 0.1 * (1 - hot1));
      this.turn(`calm_brow${side}`, 0, 0, sign * mix(-0.24, 0.45, hot1));
    }
    for (let i = 0; i < 3; i++) {
      const drop = this.parts.get(`calm_drop${i}`)!;
      const fall = (t * 0.7 + i * 0.37) % 1;
      drop.visible = hot > 0.5;
      drop.scale.setScalar(Math.min(1, fall * 4) * (1 - fall ** 6));
      drop.children[0].position.y = (this.dropAt[i] ??= drop.children[0].position.y) - 0.16 * fall * fall;
    }
    this.body.scale.x = flip ? -1 : 1;
    this.parts.get("word_pin")!.scale.x = flip ? -1 : 1;
    this.renderer.render(this.scene, this.camera);
    return true;
  }
  private dropAt: number[] = [];

  dispose() {
    this.gone = true;
    if (onStage === this) onStage = null;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
