import { rasterize, type Box, type Part } from "./raster";
import { FRAGMENT, VERTEX } from "./shader";

const UNIFORMS = ["rect", "room", "view", "counter", "turn", "time", "level", "kick", "material", "em", "pinch"] as const;
export type Motion = {
  /** Fraction of the journey from the resting position into a mouth. */
  pull: number;
  mouth: [number, number];
  drop: number;
  dent: number;
};
export type Look = {
  /** 0.5 splits the room, above 1 only anger, below 0 only calm. */
  edge: number; angry: number; calm: number; flip: boolean; level: number; time: number; gone: number;
  turn?: number; counter?: number; view?: [number, number]; kick?: number; words?: Motion[];
};
type Tile = {
  bounds: Box; angry: boolean; width: number; height: number; size: number; texture: Uint8ClampedArray;
};
export type Sculpture = Tile[];

/** 0 is the calm room, 1 is the angry one. */
export const roomAt = (heat: number) => Math.min(1, Math.max(0, (heat - 0.2) / 0.5));

// Each Indic block spans 128 code points, in order from Devanagari through Malayalam.
const SCRIPT_FONTS = ["round", "bangla", "gurmukhi", "gujarati", "odia", "tamil", "telugu", "kannada", "malayalam"];
async function withFonts(part: Omit<Part, "family">, style: CSSStyleDeclaration): Promise<Part> {
  const stack = style.getPropertyValue(part.angry ? "--angry" : "--calm");
  const faces = new Set<string>();
  for (const ch of part.text) {
    const font = SCRIPT_FONTS[(ch.charCodeAt(0) - 0x900) >> 7];
    if (font) faces.add(style.getPropertyValue("--" + font).split(",")[0].trim());
  }
  // With a long CSS fallback list, a Latin punctuation mark can satisfy fonts.load
  // while the face needed by the rest of the line is still being fetched.
  const family = [...faces, stack].join(", ");
  await Promise.all([...faces, stack].map((f) => document.fonts.load(`800 80px ${f}`, part.text).catch(() => {})));
  return { ...part, family };
}

/** A repeating sheet of turbulence. The shader samples it at different depths as the room moves. */
function turbulence() {
  const pixels = new Uint8ClampedArray(256 * 256);
  for (let cells = 8; cells <= 128; cells *= 2) {
    const grid = Float32Array.from({ length: cells * cells }, () => Math.random());
    const at = (x: number, y: number) => grid[(y % cells) * cells + x % cells];
    const mix = (a: number, b: number, t: number) => a + (b - a) * t * t * (3 - 2 * t);
    const weight = 132 * 8 / cells;
    for (let i = 0; i < pixels.length; i++) {
      const x = (i % 256) * cells / 256, y = (i >> 8) * cells / 256;
      const a = Math.floor(x), b = Math.floor(y);
      const top = mix(at(a, b), at(a + 1, b), x - a);
      const bottom = mix(at(a, b + 1), at(a + 1, b + 1), x - a);
      pixels[i] += weight * mix(top, bottom, y - b);
    }
  }
  return pixels;
}

/** Draw the room once and shade just the two small patches that contain words. */
export class Renderer {
  private gl: WebGL2RenderingContext;
  private at: Record<string, WebGLUniformLocation | null>;
  private noise: WebGLTexture;
  private tiles: WebGLTexture[];
  private shown: Sculpture = [];
  private worker: Worker;
  private generation = 0;
  private pending = Promise.resolve();
  private width = 0;
  private height = 0;

  constructor(private canvas: HTMLCanvasElement, keep = false) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: keep, depth: false });
    if (!gl) throw new Error("WebGL 2 is not available");
    this.gl = gl;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "The shader did not compile");
    gl.useProgram(program);
    this.at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]));
    const texture = (wrap: number) => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, wrap);
      for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.LINEAR);
      return tex;
    };
    this.tiles = [texture(gl.CLAMP_TO_EDGE), texture(gl.CLAMP_TO_EDGE)];
    this.noise = texture(gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, turbulence());
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.worker = new Worker(new URL("./sculpt.worker.ts", import.meta.url), { type: "module" });
  }

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  /** Wait for the requested scripts, then only rasterize the latest edit when the worker is free. */
  async sculpt(parts: Omit<Part, "family">[], detail: number): Promise<Sculpture> {
    const id = ++this.generation;
    const { width: w, height: h } = this;
    const scale = detail / Math.max(w, h);
    const style = getComputedStyle(document.body);
    const set = await Promise.all(parts.map((p) => withFonts(p, style)));
    await this.pending;
    if (id !== this.generation) return [];
    const jobs = set.map((p) => ({ ...p, ...rasterize(p, Math.round(w * scale), Math.round(h * scale)) }));
    const work = new Promise<Uint8ClampedArray[]>((resolve, reject) => {
      this.worker.onmessage = ({ data }) => resolve(data);
      this.worker.onerror = reject;
      this.worker.postMessage(jobs, jobs.map((j) => j.raster.mask.buffer));
    });
    this.pending = work.then(() => {}, () => {});
    const textures = await work;
    return jobs.map(({ bounds, angry, raster: { width, height, size } }, i) =>
      ({ bounds, angry, width, height, size, texture: textures[i] }));
  }

  empty() {
    this.shown = [];
  }

  show(s: Sculpture) {
    const { gl } = this;
    this.shown = s;
    s.forEach((tile, i) => {
      gl.bindTexture(gl.TEXTURE_2D, this.tiles[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tile.width, tile.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, tile.texture);
    });
  }

  draw({ edge, angry, calm, flip, level, time, gone, turn = Number(flip), counter = 1, view = [0, 0], kick = 0, words }: Look) {
    const { gl, at, canvas, width, height } = this;
    // Resizing an opaque WebGL buffer clears it to black. Repaint in the same frame,
    // even when a mobile browser changes its toolbar height during the handoff.
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    gl.uniform3f(at.room, edge, angry, calm);
    gl.uniform3f(at.view, view[0], view[1], width / height);
    const yaw = Math.PI * turn;
    const pan = Math.sin(yaw);
    gl.uniform2f(at.turn, Math.cos(yaw), pan);
    gl.uniform1f(at.counter, counter);
    gl.uniform1f(at.level, level);
    gl.uniform1f(at.time, time);
    gl.uniform1f(at.kick, kick);
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.uniform1f(at.material, 0);
    gl.uniform4f(at.rect, 0, 0, 1, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.enable(gl.BLEND);
    this.shown.forEach(({ bounds: b, width, height, size, angry: hot }, i) => {
      const motion = words?.[i];
      const pull = motion?.pull ?? 0;
      if (pull > 0.98 || gone >= 1 || pan > .9999) return;
      const [mx, my] = motion?.mouth ?? [0.5, 0.5];
      const drop = motion?.drop ?? 0;
      const dent = motion?.dent ?? 0;
      const scale = (1 - pull) * (1 - gone);
      const w = b.w * scale * (1 + dent * 0.13) * Math.abs(Math.cos(yaw));
      const h = b.h * scale * (1 - dent * 0.22 + drop * 0.2) * (1 - pan * 0.28);
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      // Curve around the cheek when the mouths sit directly underneath the words.
      const arc = Math.sin(Math.PI * pull) * Math.min(0.15, Math.abs(my - cy) * .38);
      const orbit = (flip ? 1 : -1) * pan * (hot ? .36 : .075);
      const x = cx + (mx - cx) * pull + (hot === flip ? arc : -arc) + orbit + view[0] * .004;
      const y = cy + (my - cy) * pull - drop * 0.19 + dent * b.h * 0.08 - view[1] * 0.004;
      gl.bindTexture(gl.TEXTURE_2D, this.tiles[i]);
      gl.uniform1f(at.material, hot ? 1 : -1);
      gl.uniform2f(at.em, size / width, size / height);
      gl.uniform2f(at.pinch, (mx - cx) * pull * (1 - pull), (my - cy) * pull * (1 - pull));
      gl.uniform4f(at.rect, x - w / 2, y - h / 2, w, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
  }

  dispose() {
    this.generation++;
    this.worker.terminate();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
