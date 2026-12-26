import { photograph } from "./stage/actor";
import { letteringFont } from "./stage/fonts";
import type { Pose } from "./stage/creature";

export const percent = (p: number) => `${Math.round(p * 100)}%`;

type Side = { text: string; fight: number };
type Half = { label: string; text: string; hot: boolean; fight?: number };

const WIDTH = 1080;
const HEIGHT = 640;
const INK = "#100609";

/** Keep vowel signs, conjuncts and emoji with their base when even one word won't fit. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, limit: number, excerpt: boolean) {
  const lines: string[] = [];
  const fits = (s: string) => ctx.measureText(s).width <= width;
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    if (lines.length >= limit) break;
    line = word;
    if (fits(word)) continue;
    line = "";
    for (const { segment } of new Intl.Segmenter().segment(word)) {
      if (line && !fits(line + segment)) {
        lines.push(line);
        if (lines.length >= limit) break;
        line = "";
      }
      line += segment;
    }
    if (lines.length >= limit) break;
  }
  if (lines.length < limit) return { lines: [...lines, line], clipped: false };

  if (!excerpt) return { lines, clipped: true };
  // Only the smallest size uses this excerpt. Keep the last line within the same margin.
  const last = Array.from(new Intl.Segmenter().segment(lines.pop()!), (part) => part.segment);
  while (last.length && !fits(last.join("") + "…")) last.pop();
  return { lines: [...lines, last.join("") + "…"], clipped: true };
}

function lettering(ctx: CanvasRenderingContext2D, text: string, family: string, hot: boolean, width: number) {
  const indic = /[\u0900-\u0dff]/.test(text);
  // Search the same four-pixel steps, keeping the largest uncut version.
  let lo = 48, hi = 132;
  let size = lo, lines: string[] = [];
  const spacing = indic ? 1.32 : 1.05;
  while (lo <= hi) {
    const mid = 4 * Math.floor((lo + hi) / 8);
    ctx.font = `800 ${mid}px ${family}`;
    const fit = wrap(ctx, text, width, Math.floor(440 / (mid * spacing)), mid === 48);
    if (fit.clipped && mid > 48) hi = mid - 4;
    else {
      size = mid;
      lines = fit.lines;
      lo = mid + 4;
    }
  }
  ctx.font = `800 ${size}px ${family}`;
  const metrics = ctx.measureText(lines.join(""));
  const center = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  lines.forEach((line, i) => {
    const y = 343 + center + (i - (lines.length - 1) / 2) * size * spacing;
    ctx.fillStyle = hot ? "#ba1806" : "#0b43b8";
    ctx.fillText(line, 52, y + size * 0.05, width);
    ctx.fillStyle = hot ? INK : "#fff";
    ctx.fillText(line, 52, y, width);
  });
}

/** The two heads lean across the same torn edge as the message on stage. */
async function poster(halves: [Half, Half], flip: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT * 2 + 70;
  const ctx = canvas.getContext("2d")!;
  const ui = getComputedStyle(document.body).fontFamily;
  const families = await Promise.all(halves.map(({ text, hot }) => letteringFont(text, hot)));
  // If WebGL or the model is unavailable, give the words the whole room
  // and use the site's two-headed icon beside the address.
  const live = document.querySelector(".creature[data-awake]");
  const icon = new Image();
  if (!live) {
    icon.src = "/icon.png";
    await icon.decode().catch(() => {});
  }
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  for (const i of [1, 0]) {
    const { hot } = halves[i];
    ctx.save();
    ctx.translate(0, i * HEIGHT);
    ctx.fillStyle = hot ? "#ff3a18" : "#195ff0";
    ctx.beginPath();
    ctx.moveTo(0, -40);
    ctx.lineTo(WIDTH, -40);
    for (let x = WIDTH; x >= 0; x -= 9) {
      const tear = x < 640 ? (x / 640 - 1) * 40 + 6 * Math.sin(x * 42) + 4 * Math.sin(x * 11) : 0;
      ctx.lineTo(x, HEIGHT + (i ? 0 : tear));
    }
    ctx.fill();
    ctx.restore();
  }
  for (const [i, { hot, label, text, fight }] of halves.entries()) {
    const pose: Pose = { mood: hot ? 1 : -1, yell: hot ? 1 : 0.15, talk: 0.5, time: 3.2, look: [-0.6, 0.15], flip };
    if (live) await photograph(pose, ctx, { x: 616, y: (i + 1) * HEIGHT - 411, width: 464, height: 452 });
    ctx.save();
    ctx.translate(0, i * HEIGHT);
    ctx.fillStyle = hot ? INK : "#fff";
    ctx.font = `800 46px ${ui}`;
    ctx.fillText(label, 52, 83);
    if (fight !== undefined) {
      ctx.textAlign = "right";
      ctx.font = `700 38px ${ui}`;
      ctx.fillText(`${percent(fight)} chance of a fight`, WIDTH - 52, 83);
      ctx.textAlign = "left";
    }
    lettering(ctx, text, families[i], hot, live ? 565 : WIDTH - 104);
    ctx.restore();
  }
  ctx.fillStyle = INK;
  ctx.font = `800 36px ${ui}`;
  ctx.fillText("noted-sir.vercel.app", 52, canvas.height - 21);
  if (icon.naturalWidth) ctx.drawImage(icon, WIDTH - 114, canvas.height - 66, 62, 62);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("The picture didn't work. Try again.");
  return new File([blob], "noted-sir.png", { type: "image/png" });
}

export function beforeAfter(before: Side, after: Side) {
  return poster([
    { ...before, label: "What I said", hot: true },
    { ...after, label: "What I sent", hot: false },
  ], false);
}

export function decodedPicture(message: string, headline: string) {
  return poster([
    { label: "They said", text: message, hot: false },
    { label: "They meant", text: headline, hot: true },
  ], true);
}

export async function sharePicture(file: File) {
  const data = { files: [file] };
  try {
    if (navigator.share && navigator.canShare?.(data)) {
      await navigator.share(data);
      return;
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
  }
  download(file);
}

export function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A calendar file for tomorrow at 10 am, local time. The message itself is left out, calendars are often shared. */
export function followUp(label: string) {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, "0")).join("");
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Noted Sir//EN", "BEGIN:VEVENT",
    `UID:${crypto.randomUUID()}@noted-sir`, `DTSTAMP:${stamp}`, `DTSTART:${date}T100000`, `DTEND:${date}T101500`,
    `SUMMARY:Did they reply? (${label.replace(/[,;\\\n]/g, " ")})`,
    "BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", "DESCRIPTION:Did they reply?", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  download(new File([lines.join("\r\n")], "follow-up.ics", { type: "text/calendar" }));
}
