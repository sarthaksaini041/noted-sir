"use client";
import { useEffect, useRef, useState } from "react";
import { decodedPicture, sharePicture } from "@/lib/card";
import { toClips } from "@/lib/audio";
import { formOf, problem, request } from "@/lib/request";
import type { Decoded } from "@/lib/types";
import type { Scene } from "./Stage";
import "./decode.css";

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
  picture.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
  if (!blob) throw new Error("I couldn't open that picture. Try a PNG or a JPG.");
  return new File([blob], "screenshot.jpg", { type: "image/jpeg" });
}

type Props = {
  onReply: (message: string) => void;
  onScene: (scene: Scene) => void;
  onLayout: (layout: string) => void;
};

type Result = Decoded & { message: string };
type Phase = "idle" | "typing" | "reading" | "listening" | "thinking" | "tearing" | "done";

/** The API doesn't label clues. Only mark a phrase it actually repeats in the explanation. */
function quoted({ message, meaning }: Result) {
  const words = (s: string) => Array.from(s.matchAll(/[\p{L}\p{M}\p{N}]+/gu));
  const original = words(message);
  const explanation = words(meaning);
  let best = 2; // Three words, to avoid marking incidental matches like "you are".
  let start = 0;
  let end = 0;
  for (const [i, word] of original.entries()) {
    for (const j of explanation.keys()) {
      let n = 0;
      while (original[i + n] && explanation[j + n] &&
        original[i + n][0].toLowerCase() === explanation[j + n][0].toLowerCase()) n++;
      if (n <= best) continue;
      const last = original[i + n - 1];
      start = word.index;
      end = last.index + last[0].length;
      best = n;
    }
  }
  if (!end) return message;
  return <>{message.slice(0, start)}<mark>{message.slice(start, end)}</mark>{message.slice(end)}</>;
}

function Scan({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return (
    <div className="decode-scan" aria-hidden="true">
      {url ? <img src={url} alt="" /> : file.name}
    </div>
  );
}

export function Decode({ onReply, onScene, onLayout }: Props) {
  const [message, setMessage] = useState("");
  const [sample, setSample] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<Result | null>(null);
  const [upload, setUpload] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sharing, setSharing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const quote = useRef<HTMLQuoteElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const example = useRef(0);
  const run = useRef(0);
  const done = phase === "done";
  const typing = phase === "typing";
  const idle = phase === "idle";
  const status = {
    reading: upload?.type === "application/pdf" ? "Reading the PDF…" : "Reading the screenshot…",
    listening: "Listening…",
    thinking: "Reading between the lines…",
    tearing: "Our best read…",
  };

  useEffect(() => {
    const visibility = () => {
      for (const animation of document.querySelector(".decode-dock")?.getAnimations({ subtree: true }) ?? []) {
        if (document.hidden) animation.pause();
        else if (animation.playState === "paused") animation.play();
      }
    };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      run.current++;
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(() => {
    onLayout(done ? "served" : "open");
    if (done) {
      const box = quote.current;
      const clue = box?.querySelector("mark");
      if (box && clue) box.scrollTop = clue.offsetTop - box.clientHeight / 3;
      scrollTo({ top: 0 });
      heading.current?.focus({ preventScroll: true });
    }
  }, [onLayout, done]);
  useEffect(() => {
    if (!idle) return;
    const text = message.trim();
    onScene(text ? { text, heat: 0.04 } : { text: "Koi baat nahi.", sent: "Call me!", heat: 0.04 });
  }, [idle, message, onScene]);

  function reset() {
    run.current++;
    setPhase("idle");
    setError("");
    setAnswer(null);
    setUpload(null);
    if (done && answer?.message === message.trim()) setMessage("");
    requestAnimationFrame(() => input.current?.focus());
  }

  async function work(source: File | string, play = false) {
    const id = ++run.current;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // A stopped example or an old upload must never proceed to the next request.
    const check = async () => {
      if (document.hidden) await new Promise((resolve) => requestAnimationFrame(resolve));
      if (id !== run.current) throw new DOMException("Stopped", "AbortError");
    };
    const wait = async (ms: number) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      await check();
    };
    setError("");
    setNote("");
    setDragging(false);
    try {
      let text: string;
      if (typeof source === "string") {
        text = source;
        if (play && !still) {
          setPhase("typing");
          const words = source.split(" ");
          for (let i = 1; i <= words.length; i++) {
            const soFar = words.slice(0, i).join(" ");
            setSample(soFar);
            if (i % 5 === 1 || i === words.length) onScene({ text: soFar, heat: 0.04 });
            await wait(i === words.length ? 650 : 165);
          }
        }
      } else if (source.type.startsWith("audio/") || /\.(opus|ogg|m4a|mp3|wav|aac)$/i.test(source.name)) {
        setPhase("listening");
        onScene({ text: "Hmm…", heat: 0.04, act: "chew" });
        const { clips, cut } = await toClips(source, 29, 4).catch(() => {
          throw new Error("Your browser can't open that audio. Try an MP3 or an M4A.");
        });
        await check();
        if (cut) setNote("That was a long one. I listened to the first two minutes.");
        const parts = await Promise.all(clips.map((clip) => request<{ text: string }>("listen", formOf({ audio: clip }))));
        text = parts.map((p) => p.text).join(" ");
      } else {
        setPhase("reading");
        onScene({ text: "Hmm…", heat: 0.04, act: "chew" });
        setUpload(source);
        const small = await shrink(source).catch(() => {
          throw new Error("I couldn't open that file. Try a PNG, a JPG or a PDF.");
        });
        await check();
        if (small.size > 4_000_000) throw new Error("Keep the file under 4 MB.");
        const job = await request<{ id: string }>("read", formOf({ file: small }));
        text = "";
        for (let i = 0; i < 40; i++) {
          await wait(1200);
          const result = await request<{ status: string; text?: string }>(`read/${job.id}`);
          await check();
          if (result.status === "failed") throw new Error("I couldn't read that one. Try a sharper picture.");
          if (result.status === "done") {
            text = result.text ?? "";
            break;
          }
          if (i === 39) throw new Error("That took too long. Try again.");
        }
      }
      await check();
      text = text.trim();
      if (!text) throw new Error("I couldn't find any words in that.");
      if (text.length > 3000) setNote("I read the first 3,000 characters.");
      text = text.slice(0, 3000);
      // Keep a pasted draft intact while trying a sample or opening a file.
      setSample(text);
      if (!play && typeof source !== "string" && !message.trim()) setMessage(text);
      setPhase("thinking");
      onScene({ text, heat: 0.04, act: "chew" });
      const [decoded] = await Promise.all([request<Decoded>("decode", { message: text }), wait(still ? 0 : 880)]);
      await check();
      setAnswer({ ...decoded, message: text });
      const reveal = { text: decoded.headline, heat: HEAT[decoded.mood] ?? 0.6 };
      if (!still) {
        onScene({ ...reveal, act: "peel" });
        setPhase("tearing");
        // Start the hold from a painted frame, even if the stage was slow to switch heads.
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await wait(600);
      }
      onScene(reveal);
      setPhase("done");
    } catch (e) {
      if (id !== run.current) return;
      setError(problem(e));
      setPhase("idle");
      requestAnimationFrame(() => input.current?.focus());
    } finally {
      if (id === run.current) setUpload(null);
    }
  }

  useEffect(() => {
    if (!idle) return;
    function paste(e: ClipboardEvent) {
      const file = e.clipboardData?.files[0];
      if (!file) return;
      e.preventDefault();
      void work(file);
    }
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [idle, message, onScene]);

  async function picture(result: Result) {
    const id = run.current;
    setSharing(true);
    setError("");
    try {
      const file = await decodedPicture(result.message, result.headline);
      if (id === run.current) await sharePicture(file);
    } catch (e) {
      if (id === run.current) setError(problem(e));
    } finally {
      setSharing(false);
    }
  }

  if (done && answer)
    return (
      <div className="served decode">
        <div className="hole" data-stage-hole />
        <article className="panel decode-answer">
          <h1 ref={heading} tabIndex={-1}>
            {answer.meaning}<span className="sr"> {answer.headline}</span>
          </h1>
          <dl>
            <dt>Tone</dt><dd>{MOODS[answer.mood] ?? answer.mood}</dd>
            {answer.wants && <>
              <dt>{answer.needsReply < 0.35 ? "Optional" : "Next"}</dt>
              <dd>{answer.wants}</dd>
            </>}
            {answer.watchOut && <><dt>Watch out</dt><dd>{answer.watchOut}</dd></>}
          </dl>
          {note && <p className="small">{note}</p>}
          {error && <p className="problem" role="alert">{error}</p>}
          <button className="button" onClick={() => onReply(answer.message)}>Write a reply</button>
          <div className="row">
            <button className="text-button" disabled={sharing} onClick={() => picture(answer)}>
              {sharing ? "Making picture…" : "Share picture"}
            </button>
            <button className="text-button" onClick={reset}>
              {message.trim() && answer.message !== message.trim() ? "Back to my text" : "Decode another"}
            </button>
          </div>
          <blockquote ref={quote} tabIndex={answer.message.length > 160 ? 0 : undefined}>“{quoted(answer)}”</blockquote>
        </article>
      </div>
    );

  return (
    <div
      className="open decode"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        if (idle) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        const file = e.dataTransfer.files[0];
        if (!file) return;
        e.preventDefault();
        setDragging(false);
        if (idle) void work(file);
      }}
      onKeyDown={(e) => { if (e.key === "Escape" && !idle) reset(); }}
    >
      <div className="hole" data-stage-hole />
      <div className="dock deep decode-dock">
        {idle || typing ? (
          <>
            <div className="prompt">
              <h1>What did <span>they mean?</span></h1>
              <p id="decode-hint">Paste their message for a read on their tone and what to do next.</p>
              {error && <p className="decode-error" role="alert">{error}</p>}
            </div>
            <form onSubmit={(e) => {
              e.preventDefault();
              if (idle && message.trim()) void work(message);
            }}>
              <textarea
                ref={input}
                aria-label="The message you received"
                aria-describedby="decode-hint"
                rows={2}
                maxLength={3000}
                value={typing ? sample : message}
                readOnly={typing}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing && idle) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                onChange={(e) => { setError(""); setMessage(e.target.value); }}
                placeholder="Paste text or drop a screenshot…"
              />
              {typing ? (
                <button autoFocus className="button" type="button" onClick={reset}>Stop</button>
              ) : (
                <>
                  <button className="button" disabled={!message.trim()}>Decode message</button>
                  <label className="file text-button">
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,application/pdf,audio/*,.opus,.ogg"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void work(file);
                      }}
                    />
                    <svg width="1.15em" height="1.15em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M12 16V3M6 9l6-6 6 6M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5" />
                    </svg>
                    Image, PDF or audio
                  </label>
                  <button type="button" className="link" onClick={() => work(EXAMPLES[example.current++ % EXAMPLES.length], true)}>
                    Try an example
                  </button>
                </>
              )}
            </form>
          </>
        ) : (
          <>
            <div>
              <p role="status">{!done && status[phase]}</p>
              <button autoFocus className="text-button" onClick={reset}>Stop</button>
            </div>
            {phase === "reading" && upload ? <Scan file={upload} /> : phase === "listening" ? null : (
              <div className="decode-tape" aria-hidden="true" data-tear={phase === "tearing"}>
                <strong>{answer?.headline}</strong>
                <span>“{sample}”</span>
                <span>“{sample}”</span>
              </div>
            )}
          </>
        )}
      </div>
      {dragging && <div className="decode-drop">Drop it here</div>}
    </div>
  );
}
