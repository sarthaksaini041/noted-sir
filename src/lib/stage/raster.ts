/** Where the lettering goes, as fractions of the canvas. */
export type Box = { x: number; y: number; w: number; h: number };
export type Part = { text: string; box: Box; angry: boolean; family: string };
export type Job = Part & { width: number; height: number; ink?: ReturnType<typeof rasterize> };
export type Raster = { mask: Float32Array; width: number; height: number; size: number; indic: boolean };

const INDIC = /[\u0900-\u0DFF]/;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Only abbreviate the sculpture. Never leave half a conjunct, vowel sign or emoji behind. */
export function forStage(text: string, max = 44) {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  const end = graphemes.segment(clean).containing(max)?.index ?? max;
  const space = clean.lastIndexOf(" ", end);
  return clean.slice(0, space > end / 2 ? space : end) + "…";
}

function wrap(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, text: string, maxWidth: number) {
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

/** Fit and centre the actual ink. Baloo's vowel signs can sit well outside Latin cap height. */
export function rasterize({ family, box, angry, text }: Part, width: number, height: number) {
  const canvas = typeof document === "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  const indic = INDIC.test(text);
  const w = width * box.w;
  const h = height * box.h;
  const setFont = (size: number) => {
    ctx.font = `800 ${size}px ${family}`;
    // Tracking can break shaping and split the connecting headline of Indic words.
    ctx.letterSpacing = indic ? "0px" : `${size * (angry ? 0.024 : 0.025)}px`;
  };

  const measure = (size: number) => {
    setFont(size);
    const lines = wrap(ctx, text, w);
    const ink = lines.map((line) => ctx.measureText(line));
    const ascent = Math.max(...ink.map((m) => m.actualBoundingBoxAscent));
    const descent = Math.max(...ink.map((m) => m.actualBoundingBoxDescent));
    const lead = Math.max(size * (indic ? 1.15 : 0.96), ascent + descent + size * (indic ? 0.14 : 0.07));
    const wide = Math.max(...ink.map((m) => Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight)));
    return { lines, wide, high: (lines.length - 1) * lead + ascent + descent, lead, ascent };
  };

  // Only split a single long token when even at reading size it will not fit.
  const minimum = Math.min(w / 8, h / 3);
  setFont(minimum);
  text = text.replace(/\S+/g, (word) => {
    if (ctx.measureText(word).width <= w) return word;
    let line = "";
    const chunks: string[] = [];
    for (const { segment } of graphemes.segment(word)) {
      if (line && ctx.measureText(line + segment).width > w) {
        chunks.push(line);
        line = "";
      }
      line += segment;
    }
    return [...chunks, line].join(" ");
  });

  let size = 1;
  let high = Math.min(h, w * 0.72);
  for (let i = 0; i < 9; i++) {
    const mid = (size + high) / 2;
    const ink = measure(mid);
    if (ink.wide <= w && ink.high <= h) size = mid;
    else high = mid;
  }
  const ink = measure(size);
  // A tight tile per phrase keeps the worker away from the empty room and the other head.
  const padding = size * (angry ? 0.48 : 0.22) + 4;
  const W = canvas.width = Math.ceil(ink.wide + padding * 2);
  const H = canvas.height = Math.ceil(ink.high + padding * 2);
  setFont(size);
  ctx.textAlign = "center";
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.lineWidth = size * (indic ? 0.006 : 0.018);
  ink.lines.forEach((line, i) => {
    const base = (H - ink.high) / 2 + ink.ascent + i * ink.lead;
    ctx.fillText(line, W / 2, base);
    if (!angry) ctx.strokeText(line, W / 2, base);
  });
  const { data } = ctx.getImageData(0, 0, W, H);
  const mask = new Float32Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] / 255;
  return {
    raster: { mask, width: W, height: H, size, indic },
    bounds: { x: box.x + box.w / 2 - W / width / 2, y: box.y + box.h / 2 - H / height / 2, w: W / width, h: H / height },
  };
}
