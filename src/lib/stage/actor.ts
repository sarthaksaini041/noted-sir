import type { Act, Creature, Pose } from "./creature";

type Cue = { name: Act; heat?: number };
type Size = { width: number; height: number };
export type Draw = { pose: Pose; cue?: Cue; poke: boolean; size?: Size };

let onStage: Actor | undefined;

/** The single live rig also poses for the share picture. */
export async function photograph(pose: Pose, ctx: CanvasRenderingContext2D, at: Size & { x: number; y: number }) {
  return onStage?.photograph(pose, ctx, at);
}

/** Loads the mascot once and passes it each pose, with the cues that arrived since the last frame. */
export class Actor {
  private local?: Creature;
  private cue?: Cue;
  private size?: Size;
  private startled = false;
  private loaded = false;
  private abort = new AbortController();

  constructor(canvas: HTMLCanvasElement, private request: () => void) {
    onStage = this;
    this.load(canvas).catch((error) => {
      if (!this.abort.signal.aborted) console.warn("The mascot did not load:", error);
    });
  }

  private async load(canvas: HTMLCanvasElement) {
    const { signal } = this.abort;
    // Build the studio while the much larger mesh is still on the wire.
    const [rig, model] = await Promise.all([
      import("./creature").then(async ({ Creature }) => {
        await new Promise(requestAnimationFrame);
        signal.throwIfAborted();
        this.local = new Creature(canvas);
        return this.local;
      }),
      // The public model is cached for a day. Keep it in step with the opening pose and pupil rig.
      fetch("/mascot.glb?v=2", { signal }).then((res) => res.arrayBuffer()),
    ]);
    signal.throwIfAborted();
    await rig.load(model);
    signal.throwIfAborted();
    this.loaded = true;
    this.request();
  }

  act(name: Act, { heat }: { heat?: number }) {
    this.cue = { name, heat };
  }

  poke() { this.startled = true; }

  resize(width: number, height: number) { this.size = { width, height }; }

  draw(pose: Pose) {
    if (!this.loaded || !this.local) return false;
    const frame: Draw = { pose, size: this.size, cue: this.cue, poke: this.startled };
    this.cue = this.size = undefined;
    this.startled = false;
    return this.local.draw(frame);
  }

  async photograph(pose: Pose, ctx: CanvasRenderingContext2D, at: Size & { x: number; y: number }) {
    return this.local?.photograph(pose, ctx, at);
  }

  dispose() {
    if (onStage === this) onStage = undefined;
    this.abort.abort();
    this.local?.dispose();
  }
}
