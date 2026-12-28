"use client";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { micProblem, record, toClips, type Recording } from "@/lib/audio";
import { LANGUAGES } from "@/lib/languages";
import { formOf, problem, request } from "@/lib/request";
import type { Filtered } from "@/lib/types";
import "./say.css";
import type { Practice } from "./Call";
import { Slip } from "./Slip";
import type { Scene } from "./Stage";

const STARTERS: Record<string, string> = {
  "my boss": "Sunday? I’ll do it Monday!",
  "my landlord": "The tap’s still leaking. Fix it today!",
  "my client": "Three edits and still no payment!",
  "my professor": "Two days for this? I need till Friday.",
  "my flatmate": "Your dishes have been there all week!",
  "a friend who owes me money": "Bhai, when am I getting my money back?",
  "an older relative": "Please stop asking when I’ll get married!",
};
const PEOPLE = Object.keys(STARTERS);
const EXAMPLES = [
  {
    who: 0,
    text: "Yaar yeh boss pagal hai kya? Sunday ko kaun kaam karta hai? Main nahi karne wala yeh presentation, Monday ko dekhunga!",
  },
  {
    who: 1,
    text: "Three weeks! Three weeks this tap has been leaking and this useless man keeps saying tomorrow, tomorrow, tomorrow. Fix it by Friday or I'm cutting the plumber's money from the rent!",
  },
  { who: 5, text: "भाई तूने पाँच हज़ार लिए थे अक्टूबर में, अब फ़ोन भी नहीं उठाता! शर्म कर और पैसे वापस दे!" },
  { who: 2, text: "மூணு தடவை design மாத்திட்டேன், இன்னும் பணம் வரல! இனிமே பணம் வந்தா தான் வேலை செய்வேன்!" },
];
/** What you say on one side, what they get on the other. The first screen explains the app by itself. */
export const DEMO: Scene[] = [
  { text: "Boss pagal hai yaar!", sent: "Noted, sir.", heat: 0.95 },
  { text: "Paise kab dega?!", sent: "Gentle reminder", heat: 0.95 },
  { text: "முடியாது போடா!", sent: "Let me check, ma’am", heat: 0.95 },
];
const MAX_SECONDS = 29;
const MAX_CHARS = 1500;
/** An example is spoken at this pace, a few words on the stage at a time. */
const WORD_MS = 190;
const WORDS_ON_STAGE = 4;

type Phase = "idle" | "typing" | "example" | "permission" | "recording" | "transcribing" | "working" | "served";
type Props = {
  level: RefObject<number>;
  replyingTo: string;
  onForget: () => void;
  onDraftChange: (hasDraft: boolean) => void;
  onScene: (scene: Scene) => void;
  onLayout: (layout: string) => void;
  practising: boolean;
  onPractice?: (call: Practice) => void;
};

const lastWords = (text: string) => text.trim().split(/\s+/).slice(-7).join(" ");
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function whenVisible(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const resume = () => {
      document.removeEventListener("visibilitychange", resume);
      signal.removeEventListener("abort", resume);
      resolve();
    };
    document.addEventListener("visibilitychange", resume);
    signal.addEventListener("abort", resume);
  });
}
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function heatOf(text: string, pace: number) {
  const end = text.slice(-65);
  const marks = end.match(/[!?！？।]/g)?.length ?? 0;
  return Math.min(1, 0.48 + pace * 0.23 + marks * 0.09 + (/[A-Z]{3}/.test(end) ? 0.18 : 0));
}

function Mic() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      aria-hidden="true"
    >
      <rect x="8.5" y="2" width="7" height="13" rx="3.5" fill="currentColor" />
      <path d="M4 11a8 8 0 0 0 16 0M12 19v4" />
    </svg>
  );
}

function TypeIcon() {
  return (
    <svg aria-hidden="true" width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="1" y="5" width="22" height="14" rx="3" />
      <path d="M4.5 9h2m2 0h2m2 0h2m2 0h2M6.5 12h2m2 0h2m2 0h2M8 15.5h8" />
    </svg>
  );
}

const CHEWS = [
  "Writing three drafts…",
  "Spitting out the insults…",
  "Keeping the point…",
  "Checking for sarcasm…",
  "Still chewing…",
];

function Chewing({ cancel }: { cancel: () => void }) {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setBeat((n) => Math.min(n + 1, CHEWS.length - 1));
    }, 3000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <div className="prompt">
        <h1 role="status">{CHEWS[beat]}</h1>
        <p>You’ll pick the tone. Nothing gets sent automatically.</p>
      </div>
      <button className="text-button live-control" onClick={cancel}>
        Cancel
      </button>
    </>
  );
}

export function Say({ level, replyingTo, onForget, onDraftChange, onScene, onLayout, practising, onPractice }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [who, setWho] = useState("my boss");
  const [other, setOther] = useState("");
  const [typed, setTyped] = useState("");
  const [exampleTo, setExampleTo] = useState("");
  const [said, setSaid] = useState("");
  const [heat, setHeat] = useState(0.48);
  const [result, setResult] = useState<Filtered | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const recording = useRef<Recording | null>(null);
  const [preview, setPreview] = useState("Bolo!");
  const session = useRef<AbortController | null>(null);
  const dock = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lastKey = useRef(0);
  const example = useRef(0);
  const previousPhase = useRef(phase);
  const recipient = who === "other" ? other.trim() || "someone I know" : who;
  const starter = replyingTo ? "I need more time. Can we talk tomorrow?" : STARTERS[who] ?? "I’ve waited a week. I need an answer today!";
  const hasDraft = !!(typed.trim() || other.trim());

  useLayoutEffect(() => onDraftChange(hasDraft), [hasDraft, onDraftChange]);
  useLayoutEffect(() => onLayout(phase === "served" ? "served" : "open"), [onLayout, phase]);
  useLayoutEffect(() => {
    // Returning from Decode must never restart an interrupted recording.
    if (session.current?.signal.aborted) cancel();
    return () => {
      session.current?.abort();
      recording.current = null;
      level.current = 0;
    };
  }, [level]);

  useLayoutEffect(() => {
    if (previousPhase.current === phase) return;
    previousPhase.current = phase;
    if (phase === "served") {
      window.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    } else {
      dock.current?.querySelector<HTMLElement>("textarea, .primary, .live-control")?.focus({ preventScroll: true });
    }
  }, [phase]);

  useEffect(() => {
    if (phase !== "idle") return;
    let i = 0;
    onScene(DEMO[0]);
    if (still()) return;
    const timer = setInterval(() => {
      if (!document.hidden) onScene(DEMO[++i % DEMO.length]);
    }, 5200);
    return () => clearInterval(timer);
  }, [phase, onScene]);

  useEffect(() => {
    if (phase !== "typing") return;
    level.current = typed ? heat : 0;
    const words = lastWords(typed) || "Bolo!";
    const timer = setTimeout(() => onScene({ text: words, heat, act: typed ? "rage" : "idle" }), 90);
    const settle = setTimeout(() => {
      level.current = 0;
      setHeat(heatOf(typed, 0));
    }, 480);
    return () => {
      clearTimeout(timer);
      clearTimeout(settle);
      level.current = 0;
    };
  }, [phase, typed, heat, level, onScene]);

  useEffect(() => {
    if (phase === "recording")
      onScene({ text: preview, heat, act: heat > .64 ? "rage" : "listen" });
  }, [phase, preview, heat, onScene]);

  function cancel(typeInstead = false) {
    session.current?.abort();
    session.current = null;
    recording.current = null;
    level.current = 0;
    setError("");
    setPhase(typeInstead || typed ? "typing" : "idle");
  }

  const hideMic = useEffectEvent(() => {
    if (document.hidden && (phase === "recording" || phase === "permission")) {
      cancel();
      setError("Recording cancelled when you left the tab. Try again.");
    }
  });
  useEffect(() => {
    const hide = () => hideMic();
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);

  const finish = useEffectEvent(() => void stop());
  useEffect(() => {
    if (phase !== "recording") return;
    const started = performance.now();
    const timer = setInterval(() => {
      const elapsed = Math.floor((performance.now() - started) / 1000);
      setSeconds(elapsed);
      if (elapsed >= MAX_SECONDS) finish();
    }, 250);
    return () => clearInterval(timer);
  }, [phase]);

  function begin() {
    session.current?.abort();
    session.current = new AbortController();
    setError("");
    return session.current.signal;
  }

  async function follow(current: Recording) {
    while (recording.current === current) {
      await wait(2000);
      if (recording.current !== current) return;
      try {
        const { clips } = await toClips(current.soFar(), MAX_SECONDS, 1);
        if (recording.current !== current) return;
        const { text } = await request<{ text: string }>("listen", formOf({ audio: clips[0], live: "1" }));
        if (recording.current === current && text) {
          setPreview(lastWords(text));
          setHeat(heatOf(text, level.current));
        }
      } catch {
        // Only a preview. The complete recording is transcribed on stop.
      }
    }
  }

  async function start() {
    if (session.current) return;
    const signal = begin();
    setPhase("permission");
    try {
      let next = 0;
      const current = await record((loudness) => {
        level.current = loudness;
        if (performance.now() > next) {
          setHeat(0.48 + loudness * 0.52);
          next = performance.now() + 110;
        }
      }, signal);
      if (signal.aborted) return;
      recording.current = current;
      setPreview("Bolo!");
      setHeat(.48);
      setSeconds(0);
      setPhase("recording");
      void follow(current);
    } catch (e) {
      if (signal.aborted) return;
      session.current = null;
      setError(micProblem(e) + " You can type instead.");
      setPhase("typing");
    }
  }

  async function stop() {
    const current = recording.current;
    const signal = session.current?.signal;
    if (!current || !signal) return;
    recording.current = null;
    level.current = 0;
    setPhase("transcribing");
    onScene({ text: preview, heat, act: "chew" });
    try {
      const audio = await current.stop();
      if (signal.aborted) return;
      const { clips } = await toClips(audio, MAX_SECONDS, 1).catch(() => {
        throw new Error("I couldn’t read that recording. Try again or type your rant.");
      });
      if (signal.aborted) return;
      const heard = await request<{ text: string }>("hear", formOf({ audio: clips[0] }));
      if (!signal.aborted) await filter([typed.trim(), heard.text].filter(Boolean).join(" "), recipient);
    } catch (e) {
      if (signal.aborted) return;
      cancel();
      setError(problem(e));
    }
  }

  async function play() {
    if (typed.trim() && !window.confirm("Replace your typed rant with an example?")) return;
    const signal = begin();
    const x = EXAMPLES[example.current++ % EXAMPLES.length];
    if (!still()) {
      const words = x.text.split(" ");
      setExampleTo(PEOPLE[x.who]);
      setSaid("");
      setPhase("example");
      for (let i = 0; i < words.length; i++) {
        if (document.hidden && !signal.aborted) await whenVisible(signal);
        if (signal.aborted) return;
        const soFar = words.slice(0, i + 1).join(" ");
        const intensity = heatOf(soFar, (i + 1) / words.length);
        if (i % WORDS_ON_STAGE === 0)
          onScene({ text: words.slice(i, i + WORDS_ON_STAGE).join(" "), heat: intensity, act: "rage" });
        setHeat(intensity);
        setSaid(soFar);
        level.current = intensity;
        const pace = WORD_MS * (1.25 - intensity * 0.45);
        await wait(pace * 0.55);
        if (signal.aborted) return;
        level.current = 0.15;
        await wait(pace * (/[?!.,]$/.test(words[i]) ? 1.3 : 0.45));
      }
      if (document.hidden && !signal.aborted) await whenVisible(signal);
      if (signal.aborted) return;
      level.current = 0;
    }
    setWho(PEOPLE[x.who]);
    await filter(x.text, PEOPLE[x.who]);
  }

  async function filter(value: string, to: string) {
    const text = value.trim();
    if (!text || text.length > MAX_CHARS) {
      cancel();
      setTyped(text);
      setPhase("typing");
      setError(text ? `Trim your rant to ${MAX_CHARS} characters to get your drafts.` : "Add your rant first.");
      return;
    }
    const signal = begin();
    setTyped(text);
    setPhase("working");
    onScene({ text: lastWords(text), heat: 0.98, act: "chew" });
    try {
      const [filtered] = await Promise.all([
        request<Filtered>("filter", { rant: text, recipient: to, replyingTo }),
        wait(still() ? 0 : 760),
      ]);
      if (signal.aborted) return;
      session.current = null;
      setResult(filtered);
      setPhase("served");
    } catch (e) {
      if (signal.aborted) return;
      session.current = null;
      setError(problem(e));
      setPhase("typing");
    }
  }

  function back(fresh: boolean) {
    setResult(null);
    if (fresh) {
      setTyped("");
      setOther("");
      setWho(PEOPLE[0]);
      onForget();
    }
    setPhase(fresh ? "idle" : "typing");
    window.scrollTo(0, 0);
  }

  if (phase === "served" && result)
    return (
      <div className="served" inert={practising}>
        <div className="hole" data-stage-hole={practising ? undefined : ""} />
        <div className="panel rant-result">
          <h1 ref={heading} tabIndex={-1} className="sr">
            Your message is ready
          </h1>
          <Slip
            rant={typed}
            result={result}
            recipient={recipient}
            recipientLabel={recipient}
            onScene={onScene}
            onPractice={onPractice}
            onBack={back}
          />
          {result.serious > 0.6 && (
            <p className="serious">
              <b>This sounds serious.</b> A nicer message may not be the right step. In India you can call{" "}
              <a href="tel:112">112</a> in an emergency, <a href="tel:181">181</a> for the women’s helpline, or{" "}
              <a href="tel:14416">14416</a> to talk to a counsellor.
            </p>
          )}
        </div>
      </div>
    );

  const typing = phase === "typing";
  const remaining = Math.max(0, MAX_SECONDS - seconds);
  return (
    <div className="open rant" onKeyDown={(e) => {
      if (e.key === "Escape" && !e.nativeEvent.isComposing && session.current) cancel();
    }}>
      <div className="hole" data-stage-hole>
        {phase === "idle" && <img className="opening-pose" src="/opening.webp" alt="" width="777" height="602" fetchPriority="low" />}
      </div>
      <div ref={dock} className="dock" data-phase={phase} style={{ "--heat": heat } as CSSProperties}>
        {(phase === "idle" || typing) && (
          <>
            <div className="prompt">
              <h1>{replyingTo ? "What do you want to say back?" : typing ? "What happened?" : (
                <>One rant. <span>Three drafts.</span></>
              )}</h1>
              <p id="rant-hint">
                {typing ? "Say what you want. No manners needed." : (
                  <>Speak or type in {LANGUAGES.length} languages.<br />Try “{starter}”</>
                )}
              </p>
            </div>
            <div className="choose">
              {replyingTo && (
                <p className="answering">
                  They wrote “{replyingTo.slice(0, 60)}
                  {replyingTo.length > 60 ? "…" : ""}”{" "}
                  <button className="link" onClick={onForget}>
                    Forget it
                  </button>
                </p>
              )}
              <div className="sentence">
                <label>
                  {replyingTo ? "Reply to" : "Message for"}{" "}
                  <select value={who} onChange={(e) => setWho(e.target.value)}>
                    {PEOPLE.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                    <option value="other">someone else</option>
                  </select>
                </label>
                {who === "other" && (
                  <input
                    autoFocus
                    aria-label="Who is it?"
                    placeholder="HR, the gym, my bank…"
                    maxLength={60}
                    value={other}
                    onChange={(e) => setOther(e.target.value)}
                  />
                )}
              </div>
              {error && (
                <p className="problem" role="alert">
                  {error}
                </p>
              )}
              {typing ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!session.current) void filter(typed, recipient);
                  }}
                >
                  <textarea
                    aria-label="Your rant"
                    value={typed}
                    aria-describedby="rant-hint"
                    maxLength={MAX_CHARS}
                    rows={3}
                    placeholder={starter}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing && typed.trim()) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    onChange={(e) => {
                      const now = performance.now();
                      const pace = Math.max(0, 1 - (now - lastKey.current) / 440);
                      lastKey.current = now;
                      setHeat(heatOf(e.target.value, pace));
                      setTyped(e.target.value);
                      setError("");
                    }}
                  />
                  {typed.length >= MAX_CHARS - 100 && <small className="length">{typed.length} / {MAX_CHARS}</small>}
                  <button className="button" disabled={!typed.trim() || typed.length > MAX_CHARS}>
                    Get 3 drafts
                  </button>
                  <button type="button" className="text-button" onClick={start}>
                    <Mic /> {typed.trim() ? "Add voice" : "Record"}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setError("");
                      setPhase("idle");
                    }}
                  >
                    Back
                  </button>
                </form>
              ) : (
                <>
                  <button className="button huge primary" autoFocus={!!replyingTo} onClick={start} aria-describedby="rant-hint">
                    <Mic />
                    <span>{typed.trim() ? "Add a recording" : "Start recording"}
                      <small>Press again to stop · {MAX_SECONDS}s max</small>
                    </span>
                  </button>
                  <div className="others">
                    <button className="link" onClick={() => setPhase("typing")}>
                      <TypeIcon /> {typed ? "Keep typing" : "Type instead"}
                    </button>
                    <button className="link" onClick={play}>
                      <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 16 16" fill="currentColor"><path d="M3 1.5v13L14 8Z" /></svg>
                      Try an example
                    </button>
                  </div>
                </>
              )}
            </div>
          </>
        )}
        {phase === "example" && (
          <>
            <h1 className="tremble">To {exampleTo}</h1>
            <div>
              <p className="spoken">{said}</p>
              <button className="text-button live-control" onClick={() => cancel()}>
                Cancel example
              </button>
            </div>
          </>
        )}
        {phase === "permission" && (
          <>
            <div className="prompt" role="status">
              <h1>Allow microphone access</h1>
              <p>Choose Allow in your browser. Start talking when you see “Recording”.</p>
            </div>
            <div className="row">
              <button className="button live-control" onClick={() => cancel(true)}>Type instead</button>
              <button className="text-button" onClick={() => cancel()}>Cancel</button>
            </div>
          </>
        )}
        {phase === "recording" && (
          <>
            <div className="prompt">
              <h1 role="status">Recording</h1>
              <p id="record-hint">Say what happened and what you want.</p>
            </div>
            <div>
              <div className="record-status">
                <span className="levels" aria-hidden="true">{[1, 2, 3, 4, 5].map((bar) => <i key={bar} />)}</span>
                <span className="time" role="timer">{remaining}s left</span>
              </div>
              <button
                className="button huge live-control stop"
                aria-describedby="record-hint"
                onClick={stop}
              >
                <svg width="1em" height="1em" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /></svg>
                <span>Stop recording<small>Get your three drafts</small></span>
              </button>
              <button className="text-button" onClick={() => cancel()}>
                Cancel recording
              </button>
            </div>
          </>
        )}
        {phase === "transcribing" && (
          <>
            <h1 role="status">Turning speech into text…</h1>
            <button className="text-button live-control" onClick={() => cancel()}>Cancel</button>
          </>
        )}
        {phase === "working" && <Chewing cancel={() => cancel()} />}
      </div>
    </div>
  );
}
