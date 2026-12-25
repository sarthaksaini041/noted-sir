"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { micProblem, record, toClips, type Recording } from "@/lib/audio";
import { percent } from "@/lib/card";
import { formOf, problem, request } from "@/lib/request";
import type { Filtered } from "@/lib/types";
import { Slip } from "./Slip";
import type { Scene } from "./Stage";

const PEOPLE = [
  "my boss", "my landlord", "my client", "my professor", "my flatmate", "a friend who owes me money", "an older relative",
];
const EXAMPLES = [
  { who: 0, text: "Yaar yeh boss pagal hai kya? Sunday ko kaun kaam karta hai? Main nahi karne wala yeh presentation, Monday ko dekhunga!" },
  { who: 1, text: "Three weeks! Three weeks this tap has been leaking and this useless man keeps saying tomorrow, tomorrow, tomorrow. Fix it by Friday or I'm cutting the plumber's money from the rent!" },
  { who: 5, text: "भाई तूने पाँच हज़ार लिए थे अक्टूबर में, अब फ़ोन भी नहीं उठाता! शर्म कर और पैसे वापस दे!" },
  { who: 2, text: "மூணு தடவை design மாத்திட்டேன், இன்னும் பணம் வரல! இனிமே பணம் வந்தா தான் வேலை செய்வேன்!" },
];
/** What you say on one side, what they get on the other. The first screen explains the app by itself. */
export const DEMO: Scene[] = [
  { text: "Boss pagal hai kya?!", sent: "Noted, sir.", heat: 0.95 },
  { text: "Paise kab dega?!", sent: "Gentle reminder", heat: 0.95 },
  { text: "முடியாது போடா!", sent: "Let me check, ma’am", heat: 0.95 },
];
const MAX_SECONDS = 29;
/** An example is spoken at this pace, a few words on the stage at a time. */
const WORD_MS = 270;
const WORDS_ON_STAGE = 4;
/** Long enough to enjoy the thorns before the message calms them down. */
const HOLD_MS = 1500;

type Phase = "idle" | "example" | "recording" | "working" | "served";
type Props = {
  level: RefObject<number>;
  replyingTo: string;
  onForget: () => void;
  onScene: (scene: Scene) => void;
  onLayout: (layout: string) => void;
};

const lastWords = (text: string, count = 7) => text.split(/\s+/).slice(-count).join(" ");

export function Say({ level, replyingTo, onForget, onScene, onLayout }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [who, setWho] = useState("my boss");
  const [other, setOther] = useState("");
  const [rant, setRant] = useState("");
  const [typed, setTyped] = useState("");
  const [said, setSaid] = useState("");
  const [typing, setTyping] = useState(false);
  const [result, setResult] = useState<Filtered | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const recording = useRef<Recording | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const run = useRef(0);
  const example = useRef(0);
  const recipient = who === "other" ? other.trim() || "someone I know" : who;

  useEffect(() => onLayout(phase === "served" ? "served" : "open"), [onLayout, phase]);
  useEffect(() => () => {
    run.current++;
    level.current = 0;
    recording.current?.cancel();
  }, [level]);

  useEffect(() => {
    if (phase !== "idle" || typing) return;
    let i = 0;
    onScene(DEMO[0]);
    const timer = setInterval(() => {
      if (!document.hidden) onScene(DEMO[++i % DEMO.length]);
    }, 5200);
    return () => clearInterval(timer);
  }, [phase, typing, onScene]);

  useEffect(() => {
    if (phase !== "recording") return;
    if (seconds >= MAX_SECONDS) {
      void stop();
      return;
    }
    const timer = setTimeout(() => setSeconds((s) => s + 1), 1000);
    return () => clearTimeout(timer);
  });

  /** Sends what you have said so far every couple of seconds, so your words land on screen while you shout. */
  async function follow(current: Recording) {
    while (recording.current === current) {
      await new Promise((r) => setTimeout(r, 2000));
      if (recording.current !== current) return;
      try {
        const { clips } = await toClips(current.soFar(), MAX_SECONDS, 1);
        const { text } = await request<{ text: string }>("listen", formOf({ audio: clips[0], live: "1" }));
        if (recording.current === current && text) onScene({ text: lastWords(text), heat: 0.95 });
      } catch {
        // Only a preview. The full recording is still sent at the end.
      }
    }
  }

  async function start() {
    setError("");
    try {
      const current = await record((loudness) => (level.current = loudness));
      recording.current = current;
      setSeconds(0);
      setPhase("recording");
      onScene({ text: "Bolo!", heat: 0.8 });
      void follow(current);
    } catch (e) {
      setError(micProblem(e));
    }
  }

  async function stop() {
    const current = recording.current;
    recording.current = null;
    if (!current) return;
    const id = ++run.current;
    setPhase("working");
    try {
      const { clips } = await toClips(await current.stop(), MAX_SECONDS, 1);
      const heard = await request<{ text: string }>("hear", formOf({ audio: clips[0] }));
      if (id === run.current) await filter(heard.text, recipient);
    } catch (e) {
      if (id === run.current) fail(e);
    }
  }

  function fail(e: unknown) {
    setError(problem(e));
    setPhase("idle");
  }

  /** Plays an example the way a real rant goes: the beast says it word by word, then it is filtered like any other. */
  async function play(x: (typeof EXAMPLES)[number]) {
    const id = ++run.current;
    const words = x.text.split(" ");
    setWho(PEOPLE[x.who]);
    setTyping(false);
    setError("");
    setSaid("");
    setPhase("example");
    for (let i = 0; i < words.length; i++) {
      if (i % WORDS_ON_STAGE === 0) onScene({ text: words.slice(i, i + WORDS_ON_STAGE).join(" "), heat: 0.95 });
      setSaid(words.slice(0, i + 1).join(" "));
      level.current = 0.95;
      await new Promise((r) => setTimeout(r, WORD_MS * 0.55));
      if (id !== run.current) return;
      level.current = 0.25;
      await new Promise((r) => setTimeout(r, WORD_MS * (/[?!.,]$/.test(words[i]) ? 1.3 : 0.45)));
      if (id !== run.current) return;
    }
    level.current = 0;
    await filter(x.text, PEOPLE[x.who]);
  }

  function stopExample() {
    run.current++;
    level.current = 0;
    setPhase("idle");
  }

  async function filter(text: string, to: string) {
    const id = ++run.current;
    setRant(text);
    setTyped(text);
    setError("");
    setPhase("working");
    onScene({ text, heat: 0.98 });
    try {
      const [filtered] = await Promise.all([
        request<Filtered>("filter", { rant: text, recipient: to, replyingTo }),
        new Promise((r) => setTimeout(r, HOLD_MS)),
      ]);
      if (id !== run.current) return;
      setResult(filtered);
      setPhase("served");
      scrollTo({ top: 0 });
      setTimeout(() => heading.current?.focus({ preventScroll: true }), 50);
    } catch (e) {
      if (id === run.current) fail(e);
    }
  }

  const show = useCallback((text: string, heat: number) => onScene({ text: text.trim() || "…", heat }), [onScene]);

  function again() {
    run.current++;
    setResult(null);
    setTyped("");
    setTyping(false);
    setPhase("idle");
    onForget();
  }

  if (phase === "served" && result)
    return (
      <div className="served">
        <div className="hole" data-stage-hole />
        <div className="panel">
          <h1 ref={heading} tabIndex={-1} className="sr">
            Your message is ready
          </h1>
          <Slip key={run.current} rant={rant} result={result} recipient={recipient} recipientLabel={recipient} onShow={show} />
          {result.serious > 0.6 && (
            <p className="serious">
              <b>This sounds serious.</b> A nicer message may not be the right step. In India you can call{" "}
              <a href="tel:112">112</a> in an emergency, <a href="tel:181">181</a> for the women’s helpline, or{" "}
              <a href="tel:14416">14416</a> to talk to a counsellor.
            </p>
          )}
          <details className="said">
            <summary>You said this ({percent(result.fight)})</summary>
            <textarea aria-label="Your rant" value={typed} maxLength={1500} rows={4} onChange={(e) => setTyped(e.target.value)} />
            <button className="text-button" disabled={!typed.trim()} onClick={() => filter(typed.trim(), recipient)}>
              Filter this again
            </button>
          </details>
          <button className="text-button" onClick={again}>
            New rant
          </button>
        </div>
      </div>
    );

  return (
    <div className="open">
      <div className="hole" data-stage-hole />
      {phase === "idle" && (
        <div className="dock">
          <h1>Rant in any Indian language. Get a message you can actually send.</h1>
          <div className="choose">
            {replyingTo && (
              <p className="answering">
                Answering “{replyingTo.slice(0, 60)}
                {replyingTo.length > 60 ? "…" : ""}”{" "}
                <button className="link" onClick={onForget}>
                  Forget it
                </button>
              </p>
            )}
            <p className="sentence">
              <label>
                I’m angry at{" "}
                <select value={who} onChange={(e) => setWho(e.target.value)}>
                  {PEOPLE.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                  <option value="other">someone else</option>
                </select>
              </label>
              {who === "other" && (
                <input aria-label="Who is it?" placeholder="HR, the gym, my bank…" maxLength={60} value={other} onChange={(e) => setOther(e.target.value)} />
              )}
            </p>
            {typing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void filter(typed.trim(), recipient);
                }}
              >
                <textarea
                  autoFocus
                  aria-label="Your rant"
                  value={typed}
                  maxLength={1500}
                  rows={3}
                  placeholder="Any language. No manners needed."
                  onChange={(e) => {
                    setTyped(e.target.value);
                    onScene({ text: lastWords(e.target.value.trim()) || "Bolo!", heat: 0.95 });
                  }}
                />
                <button className="button" disabled={!typed.trim()}>
                  Filter it
                </button>
                <button type="button" className="text-button" onClick={() => setTyping(false)}>
                  Use the mic
                </button>
              </form>
            ) : (
              <button className="button huge" onClick={start}>
                Start ranting
              </button>
            )}
            <p className="others">
              {!typing && (
                <button className="link" onClick={() => setTyping(true)}>
                  Type it
                </button>
              )}
              <button
                className="link"
                onClick={() => void play(EXAMPLES[example.current++ % EXAMPLES.length])}
              >
                Try an example
              </button>
            </p>
          </div>
        </div>
      )}
      {phase === "example" && (
        <div className="dock live">
          <p className="spoken">
            To {recipient}: “{said}”
          </p>
          <button className="text-button" onClick={stopExample}>
            Stop
          </button>
        </div>
      )}
      {phase === "recording" && (
        <div className="dock live">
          <button className="button huge" onClick={stop}>
            Done ranting <span className="time">{MAX_SECONDS - seconds}</span>
          </button>
        </div>
      )}
      {phase === "working" && (
        <div className="dock live">
          <p role="status">Calming it down…</p>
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
