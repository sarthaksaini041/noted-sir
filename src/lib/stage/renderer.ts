import { rasterize, type Part } from "./raster";
import { FRAGMENT, VERTEX } from "./shader";

const UNIFORMS = ["R", "T", "room3", "flip", "time", "level", "size", "gone"] as const;

/**
 * `edge` is where the angry room ends and the calm one starts: 0.5 shows both, above 1 only anger, below 0 only calm.
 * `flip` puts the calm room on the left.
 */
export type Look = { edge: number; angry: number; calm: number; flip: boolean; level: number; time: number; gone: number };
export type Sculpture = { texture: Float32Array; width: number; height: number; size: number };

/** 0 is the calm room, 1 is the angry one. */
export const roomAt = (heat: number) => Math.min(1, Math.max(0, (heat - 0.2) / 0.5));

/** Draws sculpted lettering on one canvas. Throws if the browser has no WebGL 2. */
export class Renderer {
  private gl: WebGL2RenderingContext;
  private at: Record<string, WebGLUniformLocation | null>;
  private worker = new Worker(new URL("./sculpt.worker.ts", import.meta.url), { type: "module" });
  private jobs = new Map<number, (texture: Float32Array) => void>();
  private lastJob = 0;
  private busy = false;
  private waiting?: () => void;
  private shown?: Sculpture;

  constructor(private canvas: HTMLCanvasElement, keep = false) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: keep });
    if (!gl) throw new Error("WebGL 2 is not available");
    // Without this, float textures cannot be smoothed and the edges turn blocky.
    if (!gl.getExtension("OES_texture_float_linear")) throw new Error("Float textures are not available");
    this.gl = gl;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("The shader did not compile");
    gl.useProgram(program);
    this.at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]));
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.LINEAR);
    this.worker.onmessage = ({ data }: MessageEvent<{ id: number; texture: Float32Array }>) => {
      this.jobs.get(data.id)?.(data.texture);
      this.jobs.delete(data.id);
      this.busy = false;
      const next = this.waiting;
      this.waiting = undefined;
      next?.();
    };
  }

  resize(width: number, height: number) {
    if (this.canvas.width !== width || this.canvas.height !== height) Object.assign(this.canvas, { width, height });
  }

  /** Only the newest words matter. While the worker is busy, one job waits and a newer one takes its place. */
  private send(job: () => void) {
    const run = () => {
      this.busy = true;
      job();
    };
    if (this.busy) this.waiting = run;
    else run();
  }

  /** Angry words start from hard letters, calm ones from round letters that look good inflated. */
  async sculpt(parts: Omit<Part, "family">[], detail: number): Promise<Sculpture> {
    const { width: w, height: h } = this.canvas;
    const scale = Math.min(1, detail / Math.max(w, h));
    const style = getComputedStyle(document.body);
    const set = parts.map((p) => ({ ...p, family: style.getPropertyValue(p.angry ? "--angry" : "--calm") }));
    await Promise.all(set.map((p) => document.fonts.load(`800 80px ${p.family}`, p.text).catch(() => {})));
    const raster = rasterize(set, Math.round(w * scale), Math.round(h * scale));
    const text = parts.map((p) => p.text).join(" ");
    const id = ++this.lastJob;
    const texture = await new Promise<Float32Array>((done) => {
      this.send(() => {
        this.jobs.set(id, done);
        this.worker.postMessage({ id, raster, text }, [raster.plain.buffer, raster.bulky.buffer]);
      });
    });
    return { texture, width: raster.width, height: raster.height, size: raster.size };
  }

  /** An empty room, so there is something to look at while the first words are being sculpted. */
  empty() {
    this.show({ texture: new Float32Array([1e4, 1e4, 0, 0]), width: 1, height: 1, size: 0.1 });
  }

  show(s: Sculpture) {
    const { gl } = this;
    this.shown = s;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, s.width, s.height, 0, gl.RGBA, gl.FLOAT, s.texture);
  }

  draw({ edge, angry, calm, flip, level, time, gone }: Look) {
    const { gl, at, shown } = this;
    if (!shown) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform2f(at.R, this.canvas.width, this.canvas.height);
    gl.uniform2f(at.T, shown.width, shown.height);
    gl.uniform3f(at.room3, edge, angry, calm);
    gl.uniform1f(at.flip, flip ? -1 : 1);
    gl.uniform1f(at.level, level);
    gl.uniform1f(at.time, time);
    gl.uniform1f(at.size, shown.size);
    gl.uniform1f(at.gone, gone);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    this.worker.terminate();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
