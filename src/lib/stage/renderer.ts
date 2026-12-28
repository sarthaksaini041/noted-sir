import { letteringFont, stageFonts } from "./fonts";
import { rasterize, type Box, type Part, type Job } from "./raster";
import { FRAGMENT, VERTEX } from "./shader";

const UNIFORMS = ["rect", "room", "view", "light", "counter", "turn", "time", "level", "kick", "material", "em"] as const;
export type Motion = { opacity: number; dent: number };
export type Look = {
  /** 0.5 splits the room, above 1 only anger, below 0 only calm. */
  edge: number; angry: number; calm: number; level: number; time: number;
  /** Centre of the cast, height above the counter and bottom of the nav in viewport units. */
  light: [number, number, number];
  turn: number; counter: number; view: [number, number]; kick: number; words: Motion[];
};
type Tile = {
  bounds: Box; angry: boolean; width: number; height: number; size: number; texture: Uint8ClampedArray;
};
export type Sculpture = Tile[];

/** 0 is the calm room, 1 is the angry one. */
export const roomAt = (heat: number) => Math.min(1, Math.max(0, (heat - 0.2) / 0.5));

/** Both wavefronts have the same bevel at every angle. Sample it once at
 * texel centres, storing zero at 115 so the highlights and shadows fit in R8. */
function waveProfile() {
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const ridge = (d: number) => {
    const crest = Math.max(0, 1 - 12 * Math.abs(d));
    const rim = Math.max(0, 1 - 110 * Math.abs(d + .004));
    const t = clamp((d - .009) / (.15 - .009));
    const shadow = clamp((d + .002) * 90) * (1 - t * t * (3 - 2 * t));
    return .3 * crest + .24 * rim - .64 * shadow;
  };
  const samples = new Uint8Array(2048);
  for (let i = 0; i < samples.length; i++) {
    const radius = (i + .5) / samples.length;
    samples[i] = Math.round(115 + 255 * (ridge(radius - .46) + .64 * ridge(radius - .64)));
  }
  return samples;
}

/** Draw the room once and shade just the two small patches that contain words. */
export class Renderer {
  private gl: WebGL2RenderingContext;
  private at: Record<string, WebGLUniformLocation | null>;
  private noise: WebGLTexture;
  private tiles: WebGLTexture[];
  private shown: Sculpture = [];
  private worker: Worker;
  private workerFonts = false;
  private generation = 0;
  // Only the current three tone choices need to survive a drag back and forth.
  private tones = new Map<string, Sculpture>();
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
    // Keep the wave profile bound while the noise and lettering swap on unit 0.
    gl.activeTexture(gl.TEXTURE1);
    texture(gl.CLAMP_TO_EDGE);
    const profile = waveProfile();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, profile.length, 1, 0, gl.RED, gl.UNSIGNED_BYTE, profile);
    gl.uniform1i(gl.getUniformLocation(program, "profile"), 1);
    gl.activeTexture(gl.TEXTURE0);
    this.tiles = [texture(gl.CLAMP_TO_EDGE), texture(gl.CLAMP_TO_EDGE)];
    this.noise = texture(gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([128]));
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.worker = new Worker(new URL("./sculpt.worker.ts", import.meta.url), { type: "module" });
    this.pending = new Promise((resolve, reject) => {
      this.worker.onerror = reject;
      this.worker.onmessage = ({ data: { sheet, fonts } }) => {
        this.workerFonts = fonts;
        gl.bindTexture(gl.TEXTURE_2D, this.noise);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, sheet);
        resolve();
      };
      this.worker.postMessage(stageFonts());
    });
  }

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  /** Coalesce edits while the worker is busy. Keep editable rants out of the cache. */
  async sculpt(parts: Omit<Part, "family">[], detail: number, tone: boolean): Promise<Sculpture> {
    const id = ++this.generation;
    const scale = detail / Math.max(this.width, this.height);
    const width = Math.round(this.width * scale), height = Math.round(this.height * scale);
    if (!tone) this.tones.clear();
    const key = tone ? JSON.stringify([parts, width, height]) : "";
    const cached = this.tones.get(key);
    if (cached) return cached;
    const set = await Promise.all(parts.map(async (p) => ({ ...p, family: await letteringFont(p.text, p.angry) })));
    await this.pending;
    if (id !== this.generation) return [];
    const jobs: Job[] = set.map((p) => ({
      ...p, width, height, ink: this.workerFonts ? undefined : rasterize(p, width, height),
    }));
    const work = new Promise<Sculpture>((resolve, reject) => {
      this.worker.onmessage = ({ data }) => resolve(data);
      this.worker.onerror = reject;
      this.worker.postMessage(jobs, jobs.flatMap((j) => j.ink ? [j.ink.raster.mask.buffer] : []));
    });
    this.pending = work.then(() => {}, () => {});
    const result = await work;
    if (tone && id === this.generation) {
      if (this.tones.size >= 3) this.tones.delete(this.tones.keys().next().value!);
      this.tones.set(key, result);
    }
    return result;
  }

  show(s: Sculpture) {
    const { gl } = this;
    this.shown = s;
    s.forEach((tile, i) => {
      gl.bindTexture(gl.TEXTURE_2D, this.tiles[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tile.width, tile.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, tile.texture);
    });
  }

  draw({ edge, angry, calm, level, time, turn, counter, view, light, kick, words }: Look) {
    const { gl, at, canvas, width, height } = this;
    // Resizing an opaque WebGL buffer clears it to black. Repaint in the same frame,
    // even when a mobile browser changes its toolbar height during the handoff.
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    // The counter is opaque. Leave one extra pixel for fractional transforms.
    const covered = Math.max(0, Math.floor((1 - counter) * height) - 1);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, covered, width, height - covered);
    gl.uniform3f(at.room, edge, angry, calm);
    gl.uniform3f(at.view, view[0], view[1], width / height);
    gl.uniform3f(at.light, ...light);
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
    // One strip of horizontal bands lets the GPU interpolate the smooth lighting
    // and divide between rows. Use finer steps on wide screens for the seam.
    const bands = width < 900 ? 40 : 80;
    gl.uniform4f(at.rect, 0, 0, 1, (height - covered) / height / bands);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 2 * (bands + 1));

    gl.enable(gl.BLEND);
    this.shown.forEach(({ bounds: b, width, height, size, angry: hot }, i) => {
      const { opacity, dent } = words[i];
      if (opacity <= .01) return;
      const w = b.w * (1 + dent * .065);
      const h = b.h * (1 - dent * .12);
      const x = b.x + b.w / 2 + view[0] * .004;
      const y = b.y + b.h / 2 + dent * b.h * .045 - view[1] * .004;
      gl.bindTexture(gl.TEXTURE_2D, this.tiles[i]);
      gl.uniform1f(at.material, hot ? opacity : -opacity);
      gl.uniform2f(at.em, size / width, size / height);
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
