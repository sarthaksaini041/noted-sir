import type { Pose } from "./stage/creature";
import { Renderer } from "./stage/renderer";
import { forStage } from "./stage/raster";

export const percent = (p: number) => `${Math.round(p * 100)}%`;

type Side = { text: string; fight: number };

/** Sculpts both messages into one picture to share. Runs in the browser, so nothing is uploaded. */
export async function beforeAfter(before: Side, after: Side) {
  const [W, H] = [1080, 675];
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H * 2;
  const ctx = canvas.getContext("2d")!;
  const source = document.createElement("canvas");
  source.width = W;
  source.height = H;
  const renderer = new Renderer(source, true);
  const { photograph } = await import("./stage/creature");
  try {
    for (const [i, { text, fight }] of [before, after].entries()) {
      renderer.show(await renderer.sculpt([{ text: forStage(text, 60), box: { x: 0.08, y: 0.17, w: 0.84, h: 0.3 }, angry: !i }], W));
      // The picture shows the two ends clearly, the numbers below stay honest.
      renderer.draw({ edge: i ? -1 : 2, angry: Math.max(fight, 0.9), calm: Math.min(fight, 0.12), flip: false, level: i ? 0 : 0.6, gone: 0, time: 1 });
      ctx.drawImage(source, 0, i * H);
      const pose: Pose = { mood: i ? -1 : 1, yell: i ? 0.2 : 0.95, talk: 0.5, time: 3.2, look: [0, 0], flip: false };
      photograph(pose, ctx, { x: (W - 780) / 2, y: i * H + H - 400, width: 780, height: 440 });
      ctx.fillStyle = "#fff";
      ctx.font = `800 38px ${getComputedStyle(document.body).fontFamily}`;
      ctx.fillText(i ? "What I sent" : "What I said", 48, i * H + 74);
      const chance = `${percent(fight)} chance of a fight`;
      ctx.fillText(chance, W - 48 - ctx.measureText(chance).width, i * H + 74);
    }
  } finally {
    renderer.dispose();
  }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("The picture didn't work. Try again.");
  return new File([blob], "noted-sir.png", { type: "image/png" });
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
