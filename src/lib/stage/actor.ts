import type { Act, Creature, Pose } from "./creature";

type Cue = { name: Act; heat?: number };
type Size = { width: number; height: number };
export type Draw = { pose: Pose; cue?: Cue; poke: boolean; size?: Size };
export type Command =
  | { canvas: OffscreenCanvas; model: ArrayBuffer }
  | { portrait: Pose; size: Size; port: MessagePort }
  | Draw;

let onStage: Actor | undefined;

/** The single live rig also poses for the share picture. */
export async function photograph(pose: Pose, ctx: CanvasRenderingContext2D, at: Size & { x: number; y: number }) {
  return onStage?.photograph(pose, ctx, at);
}

/** Submit at most one pose at a time. Camera motion, heat and the wall stay
 * on the stage clock even if the GPU is a few frames behind. */
export class Actor {
  private worker?: Worker;
  private local?: Creature;
  private cue?: Cue;
  private size?: Size;
  private startled = false;
  private loaded = false;
  private busy = false;
  private drawn = false;
  private retry = false;
  private abort = new AbortController();

  constructor(canvas: HTMLCanvasElement, private request: () => void) {
    onStage = this;
    this.load(canvas).catch((error) => {
      if (!this.abort.signal.aborted) console.warn("The mascot did not load:", error);
    });
  }

  private async load(canvas: HTMLCanvasElement) {
    const { signal } = this.abort;
    const model = fetch("/mascot.glb", { signal }).then((res) => res.arrayBuffer());
    if (typeof canvas.transferControlToOffscreen === "function") {
      try {
        const worker = this.worker = new Worker(new URL("./actor.worker.ts", import.meta.url), { type: "module" });
        const ready = new Promise<boolean>((resolve) => {
          worker.onerror = () => resolve(false);
          worker.onmessage = ({ data }) => resolve(data === "ready");
        });
        const bytes = await model;
        signal.throwIfAborted();
        const surface = canvas.transferControlToOffscreen();
        worker.postMessage({ canvas: surface, model: bytes } satisfies Command, [surface, bytes]);
        if (!await ready) throw new Error("Worker WebGL unavailable");
        worker.onmessage = () => {
          this.busy = false;
          if (!this.drawn || this.retry) this.request();
          this.drawn = true;
          this.retry = false;
        };
      } catch {
        signal.throwIfAborted();
        this.worker?.terminate();
        this.worker = undefined;
        // Some browsers expose OffscreenCanvas without WebGL in workers.
        // A canvas that has been transferred cannot take a new context.
        const replacement = document.createElement("canvas");
        canvas.replaceWith(replacement);
        canvas = replacement;
      }
    }
    if (!this.worker) {
      const [{ Creature }, bytes] = await Promise.all([import("./creature"), model]);
      const buffer = bytes.byteLength ? bytes : await fetch("/mascot.glb", { signal }).then((res) => res.arrayBuffer());
      signal.throwIfAborted();
      this.local = new Creature(canvas);
      await this.local.load(buffer);
    }
    this.loaded = true;
    this.request();
  }

  act(name: Act, { heat }: { heat?: number }) {
    this.cue = { name, heat };
  }

  poke() { this.startled = true; }

  resize(width: number, height: number) { this.size = { width, height }; }

  draw(pose: Pose) {
    if (!this.loaded) return false;
    if (this.busy) {
      this.retry = true;
      return this.drawn;
    }
    const frame: Draw = { pose, size: this.size, cue: this.cue, poke: this.startled };
    this.cue = this.size = undefined;
    this.startled = false;
    if (this.local) return this.local.draw(frame);
    this.busy = true;
    this.worker!.postMessage(frame);
    return this.drawn;
  }

  async photograph(pose: Pose, ctx: CanvasRenderingContext2D, at: Size & { x: number; y: number }) {
    if (this.local) return this.local.photograph(pose, ctx, at);
    if (!this.worker || !this.drawn) return;
    const { port1, port2 } = new MessageChannel();
    const { signal } = this.abort;
    let cancel: () => void;
    const bitmap = new Promise<ImageBitmap>((resolve, reject) => {
      cancel = () => reject(new Error("Could not draw the picture."));
      signal.addEventListener("abort", cancel, { once: true });
      port1.onmessage = ({ data }) => data ? resolve(data) : cancel();
    });
    this.worker.postMessage({ portrait: pose, size: at, port: port2 } satisfies Command, [port2]);
    try {
      const image = await bitmap;
      ctx.drawImage(image, at.x, at.y);
      image.close();
    } finally {
      signal.removeEventListener("abort", cancel!);
      port1.close();
    }
  }

  dispose() {
    if (onStage === this) onStage = undefined;
    this.abort.abort();
    this.worker?.terminate();
    this.local?.dispose();
  }
}
