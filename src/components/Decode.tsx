"use client";
import { useEffect, useRef, useState } from "react";
import { toClips } from "@/lib/audio";
import { formOf, problem, request } from "@/lib/request";
import type { Decoded } from "@/lib/types";
import type { Scene } from "./Stage";

const EXAMPLES = [
  "Beta, tum busy ho, koi baat nahi. Hum toh aise hi hain.",
  "Per my last email, kindly revert by EOD. Let's take the rest offline.",
  "Bhai kal pakka de dunga paise, tension mat le",
];
/** How far the thorns come out for each mood. */
const HEAT: Record<string, number> = { friendly: 0.03, neutral: 0.1, dodging: 0.75, impatient: 0.85, hurt: 0.8, cold: 0.95, annoyed: 1 };
const MOODS: Record<string, string> = {
  friendly: "Actually friendly",
  neutral: "No drama",
  impatient: "Losing patience",
  annoyed: "Annoyed",
  cold: "Politely annoyed",
  hurt: "Hurt",
  dodging: "Dodging you",
};

/** Screenshots from phones are large. Sarvam reads a smaller copy just as well, and it uploads faster. */
async function shrink(file: File) {
  if (file.type === "application/pdf") return file;
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
  if (!blob) throw new Error("I couldn't open that picture. Try a PNG or a JPG.");
  return new File([blob], "screenshot.jpg", { type: "image/jpeg" });
}

type Props = {
  onReply: (message: string) => void;
  onScene: (scene: Scene) => void;
  onLayout: (layout: string) => void;
};

/** A sweet message arrives as a balloon. Then its thorns come out. */
export function Decode({ onReply, onScene, onLayout }: Props) {
  const [message, setMessage] = useState("");
  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<(Decoded & { message: string }) | null>(null);
  const card = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  const example = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => onLayout(answer ? "served" : "open"), [onLayout, answer]);
  useEffect(() => {
    if (answer || step || playing) return;
    const text = message.trim();
    onScene(text ? { text, heat: 0.04 } : { text: "Noted.", sent: "I’m furious!", heat: 0.04 });
  }, [answer, step, playing, message, onScene]);

  /** Pastes an example in front of you, word by word, before it is decoded like any other message. */
  async function play(text: string) {
    const words = text.split(" ");
    setError("");
    setPlaying(true);
    for (let i = 1; i <= words.length && alive.current; i++) {
      const soFar = words.slice(0, i).join(" ");
      setMessage(soFar);
      // The words in the sky take a moment to build, so they follow a few words at a time.
      if (i % 5 === 1 || i === words.length) onScene({ text: soFar, heat: 0.04 });
      await new Promise((r) => setTimeout(r, 170));
    }
    await new Promise((r) => setTimeout(r, 700));
    if (!alive.current) return;
    setPlaying(false);
    await work("Reading between the lines…", async () => text);
  }

  async function work(first: string, getText: () => Promise<string>) {
    setError("");
    setNote("");
    setAnswer(null);
    setStep(first);
    try {
      const text = (await getText()).trim().slice(0, 3000);
      if (!text) throw new Error("I couldn't find any words in that.");
      if (!alive.current) return;
      setMessage(text);
      setStep("Reading between the lines…");
      onScene({ text, heat: 0.04 });
      const [decoded] = await Promise.all([
        request<Decoded>("decode", { message: text }),
        new Promise((r) => setTimeout(r, 1300)),
      ]);
      if (!alive.current) return;
      setAnswer({ ...decoded, message: text });
      onScene({ text: decoded.headline, heat: HEAT[decoded.mood] ?? 0.6 });
      scrollTo({ top: 0 });
      setTimeout(() => card.current?.focus({ preventScroll: true }), 50);
    } catch (e) {
      setError(problem(e));
    } finally {
      setStep("");
    }
  }

  const readFile = (file: File) =>
    file.type.startsWith("audio/") || /\.(opus|ogg|m4a|mp3|wav|aac)$/i.test(file.name)
      ? work("Listening to the voice note…", async () => {
          const { clips, cut } = await toClips(file, 29, 4).catch(() => {
            throw new Error("Your browser can't open that audio. Try an MP3 or an M4A.");
          });
          if (cut) setNote("That was a long one. I listened to the first two minutes.");
          const parts = await Promise.all(clips.map((clip) => request<{ text: string }>("listen", formOf({ audio: clip }))));
          return parts.map((p) => p.text).join(" ");
        })
      : work("Reading it…", async () => {
          const small = await shrink(file).catch(() => {
            throw new Error("I couldn't open that file. Try a PNG, a JPG or a PDF.");
          });
          if (small.size > 4_000_000) throw new Error("Keep the file under 4 MB.");
          const { id } = await request<{ id: string }>("read", formOf({ file: small }));
          for (let i = 0; i < 40 && alive.current; i++) {
            await new Promise((r) => setTimeout(r, 1200));
            const r = await request<{ status: string; text?: string }>(`read/${id}`);
            if (r.status === "done") return r.text ?? "";
            if (r.status === "failed") throw new Error("I couldn't read that one. Try a sharper picture.");
          }
          throw new Error("That took too long. Try again.");
        });

  if (answer)
    return (
      <div className="served">
        <div className="hole" data-stage-hole />
        <article className="panel">
          <p className="they-said">
            They said “{answer.message.length > 160 ? `${answer.message.slice(0, 160)}…` : answer.message}”
          </p>
          <p className="mood">{MOODS[answer.mood] ?? answer.mood}</p>
          <h1 ref={card} tabIndex={-1} className="meaning">
            {answer.meaning}
          </h1>
          <dl>
            <dt>Do this</dt>
            <dd>{answer.needsReply < 0.35 ? `No reply needed. ${answer.wants}` : answer.wants}</dd>
            {answer.watchOut && (
              <>
                <dt>Watch out</dt>
                <dd>{answer.watchOut}</dd>
              </>
            )}
          </dl>
          {note && <p className="small">{note}</p>}
          <div className="row">
            <button className="button" onClick={() => onReply(answer.message)}>
              Rant back
            </button>
            <button
              className="text-button"
              onClick={() => {
                setAnswer(null);
                setMessage("");
              }}
            >
              Decode another
            </button>
          </div>
        </article>
      </div>
    );

  return (
    <div className="open">
      <div className="hole" data-stage-hole />
      {step ? (
        <div className="dock live">
          <p role="status">{step}</p>
        </div>
      ) : (
        <div className="dock deep">
          <h1>Paste what they sent. See what they really mean.</h1>
          <div className="choose">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void work("Reading between the lines…", async () => message);
              }}
            >
              <textarea
                aria-label="The message you received"
                rows={2}
                maxLength={3000}
                value={message}
                readOnly={playing}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Paste what they sent you"
              />
              <button className="button" disabled={playing || !message.trim()}>
                What do they mean?
              </button>
              <label className="file text-button">
                <input
                  type="file"
                  disabled={playing}
                  accept="image/png,image/jpeg,image/webp,application/pdf,audio/*,.opus,.ogg"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void readFile(file);
                  }}
                />
                Screenshot or voice note
              </label>
            </form>
            <button
              className="link"
              disabled={playing}
              onClick={() => play(EXAMPLES[example.current++ % EXAMPLES.length])}
            >
              Try an example
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="problem floating" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
