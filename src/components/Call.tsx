"use client";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { BrowserAudioInterface, ServerMsg } from "@sarvam/voice-agents-sdk/browser";
import { LANGUAGES } from "@/lib/languages";
import type { Scene } from "./Stage";
import "./call.css";

export type Practice = {
  recipient: string;
  message: string;
  lang: string;
};

type Props = Practice & {
  level: RefObject<number>;
  onScene: (s: Scene) => void;
  onLayout: (l: string) => void;
  onClose: () => void;
};

const SECONDS = 120;
const RATE = 16000;
const BUSY = "Line busy. Try again later.";
const DROPPED = "Call dropped. Check your connection.";
const TIMEOUT = "No answer. Try again later.";

function language(lang: string, message: string) {
  const selected = LANGUAGES.find((l) => l.code === lang);
  if (selected) return selected.english;
  // The original draft can still be in its own script when the picker says “As spoken”.
  const script = message.match(/[\u0900-\u0d7f]/)?.[0];
  if (!script) return "English";
  return ["Hindi", "Bengali", "Punjabi", "Gujarati", "Odia", "Tamil", "Telugu", "Kannada", "Malayalam"]
    [Math.floor((script.charCodeAt(0) - 0x900) / 128)];
}

type Update = { text: string; heat: number; speaker: string };
type Events = {
  update: (line: Update) => void;
  tick: (seconds: number) => void;
  end: (title: string, detail: string, heat: number) => void;
};

// In SDK 0.0.42 ConversationAgent prints unrecognised events (including transcriptions)
// and signed URLs. Use its browser audio driver and handle just the call frames here.
function dial({ recipient, message, lang, level }: Props, events: Events) {
  const controller = new AbortController();
  const { signal } = controller;
  let audio: BrowserAudioInterface | undefined;
  let socket: WebSocket | undefined;
  let live = false;
  let clock = 0;
  let deadline = 0;
  let mouth = 0;
  let heat = 0.65;
  let turns = 0;
  let lastInput = 0;
  let last = { text: "Hello?", speaker: recipient };
  const timeout = window.setTimeout(() => end(TIMEOUT), 20000);

  function stop() {
    if (signal.aborted) return;
    controller.abort();
    clearTimeout(timeout);
    clearTimeout(deadline);
    clearInterval(clock);
    clearTimeout(mouth);
    level.current = 0;
    socket?.close();
    void audio?.stop().catch(() => {});
  }

  function end(error?: string, timedOut = false) {
    if (signal.aborted) return;
    stop();
    if (error) return events.end("Call ended", error, 0.2);
    const line = !turns ? "The silent treatment. Bold choice."
      : heat > 0.6 ? "The neighbours heard your point."
      : heat > 0.35 ? "A little steam. No fire alarm."
      : "Ice cold. Even the mic needs a sweater.";
    if (!live) return events.end("Call cancelled", "Line closed", 0.1);
    events.end(line, timedOut ? "Time’s up" : "Practice over", heat);
  }

  function send(type: string, fields: object) {
    if (socket?.readyState === WebSocket.OPEN && !signal.aborted)
      socket.send(JSON.stringify({ type: "client." + type, origin: "client", timestamp: Date.now() / 1000, ...fields }));
  }

  // Estimate vocal intensity locally. Ignore pauses and ease toward the current speaking volume.
  let volume = 0;
  let samples = 0;
  function listen(bytes: Uint8Array) {
    if (!live || signal.aborted) return;
    lastInput = Date.now();
    const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
    let energy = 0;
    for (const sample of pcm) energy += sample * sample;
    const rms = Math.sqrt(energy / pcm.length) / 32768;
    if (rms > 0.012) {
      volume += rms;
      if (++samples === 10) {
        const target = Math.min(1, volume / samples * 6);
        heat += (target - heat) * 0.4;
        events.update({ ...last, heat });
        volume = samples = 0;
      }
    }
    send("media.audio_chunk", { audio_base64: btoa(String.fromCharCode(...bytes)), format: "audio/wav", sample_rate: RATE });
  }

  async function receive(data: string) {
    if (signal.aborted) return;
    const msg: ServerMsg = JSON.parse(data);
    if (msg.type.endsWith(".error")) return end(live ? DROPPED : BUSY);
    switch (msg.type) {
      case "server.action.interaction_connected":
        if (live) return;
        live = true;
        lastInput = Date.now();
        clearTimeout(timeout);
        events.update({ ...last, heat });
        return;
      case "server.system.ping":
        return send("system.pong", { event_id: msg.event_id });
      case "server.event.transcription":
        if (!msg.content.trim()) return;
        if (msg.role === "user") turns++;
        last = { speaker: msg.role === "user" ? "You" : recipient, text: msg.content };
        events.update({ ...last, heat });
        return;
      case "server.media.audio_chunk":
        if (msg.status === "failed") return end(DROPPED);
        if (msg.audio_base64) {
          const bytes = Uint8Array.from(atob(msg.audio_base64), (c) => c.charCodeAt(0));
          await audio?.output(bytes, msg.sample_rate ?? RATE);
        }
        return;
      case "server.event.user_interrupt":
        audio?.interrupt();
        level.current = 0;
        return;
      case "server.action.interaction_end":
        return end(live ? undefined : BUSY);
    }
  }

  async function start() {
    const { BrowserAudioInterface } = await import("@sarvam/voice-agents-sdk/browser");
    if (signal.aborted) return;
    audio = new BrowserAudioInterface(RATE, {
      outputLevelCallback: ({ rms }) => {
        if (signal.aborted) return;
        level.current = Math.min(1, rms * 8);
        clearTimeout(mouth);
        mouth = window.setTimeout(() => { level.current = 0; }, 160);
      },
    });
    try {
      await audio.start(async (bytes) => {
        try { listen(bytes); } catch { end(DROPPED); }
      });
    } catch (e) {
      if (!signal.aborted) end(e instanceof DOMException && e.name === "NotAllowedError"
        ? "Allow the mic in your browser and try again." : "Check your mic and close other calls.");
      return;
    } finally {
      // The user can hang up while the browser's permission prompt is still open.
      if (signal.aborted) await audio.stop().catch(() => {});
    }
    if (signal.aborted) return;
    const response = await fetch("/api/call", {
      method: "POST", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ interaction_type: "call" }),
    });
    if (!response.ok) return end(response.status === 404 ? "Practice calls are off." : BUSY);
    const { url } = await response.json();
    if (signal.aborted) return;
    const params = new URLSearchParams({
      user_identifier: crypto.randomUUID(), user_identifier_type: "custom",
      input_sample_rate: String(RATE), output_sample_rate: String(RATE), interaction_type: "call",
    });
    // Append without re-encoding the provider's signature.
    socket = new WebSocket(url + (url.includes("?") ? "&" : "?") + params);
    socket.onopen = () => {
      if (signal.aborted) return;
      const until = Date.now() + SECONDS * 1000;
      deadline = window.setTimeout(() => end(undefined, true), SECONDS * 1000);
      clock = window.setInterval(() => {
        const left = Math.ceil((until - Date.now()) / 1000);
        if (left <= 0) end(undefined, true);
        else if (live && Date.now() - lastInput > 4000) end("The mic cut out. Check your connection.");
        else events.tick(left);
      }, 1000);
      send("action.interaction_start", {
        agent_variables: { recipient, message }, initial_language_name: language(lang, message),
      });
    };
    socket.onmessage = (e) => void receive(e.data).catch(() => end(DROPPED));
    socket.onerror = socket.onclose = () => end(live ? DROPPED : BUSY);
  }
  const hide = () => { if (document.hidden) end(); };
  document.addEventListener("visibilitychange", hide, { signal });
  window.addEventListener("pagehide", () => end(), { signal });
  window.addEventListener("offline", () => end(DROPPED), { signal });
  void start().catch(() => end(DROPPED));
  return { stop, end };
}

export function Call(props: Props) {
  const { recipient, onLayout, onScene, onClose } = props;
  const call = useRef<ReturnType<typeof dial> | null>(null);
  const [phase, setPhase] = useState<"ready" | "dialling" | "live" | "done">("ready");
  const [line, setLine] = useState("Two minutes. Stay cool.");
  const [detail, setDetail] = useState("");
  const [seconds, setSeconds] = useState(SECONDS);
  const [heat, setHeat] = useState(0.85);
  const active = phase === "dialling" || phase === "live";
  const who = recipient.replace(/^my /i, "your ");

  useLayoutEffect(() => onLayout("call-open"), [onLayout]);
  useEffect(() => {
    window.scrollTo(0, 0);
    return () => call.current?.stop();
  }, []);
  // The name can take its time to sculpt. The words on the counter must land immediately.
  const stageText = phase === "live" ? detail : line;
  const act = { ready: "idle", dialling: "phoneRing", live: "onCall", done: "hangUp" } as const;
  const cue = act[phase];
  useLayoutEffect(() => onScene({ text: stageText, heat, act: cue }), [onScene, stageText, heat, cue]);

  function start() {
    if (call.current) return;
    setPhase("dialling");
    setLine("Calling…");
    call.current = dial(props, {
      update: ({ text, speaker, heat }) => {
        setPhase("live");
        setLine(text);
        setDetail(speaker === recipient ? who : speaker);
        setHeat(heat);
      },
      tick: setSeconds,
      end: (title, detail, heat) => {
        call.current = null;
        setPhase("done");
        setLine(title);
        setDetail(detail);
        setHeat(heat);
      },
    });
  }

  function close() {
    if (active) call.current?.end();
    else onClose();
  }

  return (
    <section className="practice-call" aria-label="Practice call" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <div data-stage-hole />
      <div className="call-counter">
        <div role="status">
          {phase === "live" ? (
            <h1 className="call-caption"><span className="sr">{detail}. </span>{line}</h1>
          ) : (
            <>
              <h1>{phase === "ready" ? `Practise with ${who}` : phase === "dialling" ? "Allow mic access to talk" : detail}</h1>
              {phase === "ready" && <p>Sarvam can save your message, voice and transcript.</p>}
              <p className="sr">{line}</p>
            </>
          )}
        </div>
        <div className="call-actions">
          {phase === "ready" && <button className="text-button" onClick={onClose}>Back</button>}
          <button type="button" className="button call-action" data-active={active} autoFocus
            onClick={phase === "ready" ? start : close}>
            {phase !== "done" && <svg aria-hidden="true" viewBox="0 0 32 32" fill="currentColor">
              <path d="M4 4 9 2q2-1 3 2l2 6q.4 1.5-1 2.5L11 14q3 5 8 8l2-3q1-1 3-.4l5 2q2 1 1 3l-2 5q-1 2-4 1C13 27 5 19 3 9Q2 5 4 4Z"/>
            </svg>}
            {phase === "ready" ? "Start call" : active ? "Hang up" : "Back to message"}
            {active && <span className="time">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>}
          </button>
        </div>
      </div>
    </section>
  );
}
