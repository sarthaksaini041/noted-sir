/** Where the lettering goes, as fractions of the canvas. */
export type Box = { x: number; y: number; w: number; h: number };
/** Words, where they go, and whether they grow thorns. */
export type Part = { text: string; box: Box; angry: boolean; family: string };
export type Raster = { plain: Float32Array; bulky: Float32Array; width: number; height: number; size: number };

const INDIC = /[\u0900-\u0DFF]/;

/** Long messages are cut for the lettering. The full text is always in the panel next to it. */
export const forStage = (text: string, max = 44) =>
  text.length <= max ? text : `${text.slice(0, max).replace(/\s+\S*$/, "")}…`;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** Draws the words twice at the same place: as they are, and with fat rounded strokes for the balloons. */
export function rasterize(parts: Part[], width: number, height: number): Raster {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const leadOf = (text: string) => (INDIC.test(text) ? 1.18 : 0.96);
  const setIn = ({ text, box, family }: Part, size: number) => {
    ctx.font = `800 ${size}px ${family}`;
    ctx.letterSpacing = `${size * 0.045}px`;
    return wrap(ctx, text, box.w * width);
  };
  const fits = (part: Part, size: number) => {
    const lines = setIn(part, size);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    return lines.length * size * leadOf(part.text) <= part.box.h * height && widest <= part.box.w * width;
  };
  // One size for everything, so neither side looks more important.
  let size = Math.min(width * 0.2, ...parts.map((p) => p.box.h * height * 0.7));
  while (size > 12 && !parts.every((p) => fits(p, size))) size *= 0.95;
  // Calm words have no thorns around them, so they can fill more of their side.
  const sizes = parts.map((p) => {
    let own = size;
    while (!p.angry && own < size * 1.45 && fits(p, own * 1.04)) own *= 1.04;
    return own;
  });
  const paint = (bulk: boolean) => {
    ctx.clearRect(0, 0, width, height);
    ctx.textAlign = "center";
    ctx.fillStyle = ctx.strokeStyle = "#fff";
    ctx.lineJoin = ctx.lineCap = "round";
    for (const [n, part] of parts.entries()) {
      const size = sizes[n];
      const { box, text } = part;
      const lead = leadOf(text);
      const lines = setIn(part, size);
      const top = box.y * height + (box.h * height - lines.length * size * lead) / 2;
      ctx.lineWidth = size * (part.angry || INDIC.test(text) ? 0.012 : 0.02);
      lines.forEach((line, i) => {
        const at = [(box.x + box.w / 2) * width, top + size * (0.8 + i * lead)] as const;
        ctx.fillText(line, ...at);
        if (bulk) ctx.strokeText(line, ...at);
      });
    }
    const { data } = ctx.getImageData(0, 0, width, height);
    const alpha = new Float32Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3] / 255;
    return alpha;
  };
  return { plain: paint(false), bulky: paint(true), width, height, size: parts.length > 1 ? size : sizes[0] };
}
