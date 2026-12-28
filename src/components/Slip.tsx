"use client";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { beforeAfter, followUp, percent, sharePicture } from "@/lib/card";
import { LANGUAGES } from "@/lib/languages";
import { formOf, problem, request } from "@/lib/request";
import type { Filtered, Tone } from "@/lib/types";
import type { Practice } from "./Call";
import type { Scene } from "./Stage";
import { VoiceBooth } from "./VoiceBooth";

const TONES: { id: Tone; label: string }[] = [
  { id: "polite", label: "Polite" },
  { id: "firm", label: "Firm" },
  { id: "final", label: "Last warning" },
];

type Message = {
  headline: string;
  text: string;
  english: string;
  fight: number;
  invented: number;
  back: string;
  same: number;
  edited: boolean;
  score?: "checking" | "failed";
};
type Score = { fight: number; invented: number };
type Props = {
  rant: string;
  result: Filtered;
  recipient: string;
  recipientLabel: string;
  onPractice?: (call: Practice) => void;
  onBack: (fresh: boolean) => void;
  onScene: (scene: Scene) => void;
};

function ToneSwitch({ tone, choose }: { tone: Tone; choose: (tone: Tone) => void }) {
  const index = TONES.findIndex((t) => t.id === tone);
  function slide(e: PointerEvent<HTMLFieldSetElement>) {
    const bounds = e.currentTarget.getBoundingClientRect();
    const at = Math.min(2, Math.max(0, Math.floor((3 * (e.clientX - bounds.left)) / bounds.width)));
    if (at !== index) choose(TONES[at].id);
    e.currentTarget.querySelectorAll("input")[at].focus({ preventScroll: true });
  }

  return (
    <fieldset
      className="tones"
      style={{ "--stop": index } as CSSProperties}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        slide(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e);
      }}
    >
      <legend className="sr">Tone of your message</legend>
      {TONES.map((t) => (
        <label key={t.id}>
          <input type="radio" name="tone" checked={tone === t.id} onChange={() => choose(t.id)} />
          <span>{t.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

function revealFeedback(element: HTMLParagraphElement | null) {
  element?.scrollIntoView({ block: "nearest" });
}

function silence(sound: HTMLAudioElement | null) {
  if (!sound) return;
  sound.pause();
  URL.revokeObjectURL(sound.src);
}

/** The message you can really send: edit it, translate it, hear it, test it, send it. */
export function Slip({ rant, result, recipient, recipientLabel, onScene, onPractice, onBack }: Props) {
  const [tone, setTone] = useState<Tone>("polite");
  const [lang, setLang] = useState("spoken");
  const [gender, setGender] = useState<"Male" | "Female">("Male");
  const [messages, setMessages] = useState<Record<string, Message>>(() =>
    Object.fromEntries(
      Object.entries(result.drafts).map(([t, d]) => [`${t}:spoken`, { ...d, back: "", same: 1, edited: false }]),
    ),
  );
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [reply, setReply] = useState<{ to: string; text: string } | null>(null);
  const [voice, setVoice] = useState<File | null>(null);
  const [booth, setBooth] = useState(false);
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [playing, setPlaying] = useState("");
  const [translationError, setTranslationError] = useState("");
  const ticket = useRef(0);
  const clipboard = useRef(0);
  const audio = useRef<HTMLAudioElement | null>(null);

  const key = lang === "spoken" ? `${tone}:spoken` : `${tone}:${lang}:${gender}`;
  const spoken = messages[`${tone}:spoken`];
  const message = messages[key];
  const shown = message ?? spoken;
  const waiting = !message;
  const empty = waiting || !shown.text.trim();
  // Size once for all three tones so a warning never displaces Copy.
  const needsReview = Object.values(result.drafts).some((draft) => draft.invented > 0.75);
  const added = shown.invented > 0.75;
  const changed = shown.same < 0.5;
  const check = changed ? "Meaning may have changed" : added ? "Check for added details" : shown.back ? "Check translation" : "";
  const original = Math.round(result.fight * 100);
  const current = Math.round(shown.fight * 100);
  const comparison = current === original ? "same as" : current > original ? "up from" : "down from";

  useLayoutEffect(() => {
    if (editor.current) editor.current.scrollTop = 0;
  }, [key, waiting]);

  // Typing should not redraw the lettering on every key.
  useEffect(() => {
    const show = () => onScene({
      text: shown.headline || shown.text, heat: shown.fight, act: copied ? "smug" : "present",
    });
    if (!shown.edited || copied) return show();
    const timer = setTimeout(show, 450);
    return () => clearTimeout(timer);
  }, [onScene, shown.headline, shown.text, shown.fight, shown.edited, copied]);
  useEffect(() => {
    setPlaying("");
    setBusy("");
    setCopied(false);
    setBlocked(false);
    setError("");
    setReply(null);
    return () => {
      ticket.current++;
      clipboard.current++;
      silence(audio.current);
      audio.current = null;
    };
  }, [key, shown.text]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2100);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    function hide() {
      if (!document.hidden) return;
      ticket.current++;
      clipboard.current++;
      silence(audio.current);
      audio.current = null;
      setPlaying("");
      setBusy("");
    }
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);

  useEffect(() => {
    if (message) return;
    let current = true;
    setTranslationError("");
    request<{ message: string; back: string; same: number }>("translate", {
      message: spoken.edited ? spoken.text : spoken.english,
      isEnglish: !spoken.edited,
      to: lang,
      gender,
    })
      .then((r) => {
        if (current)
          setMessages((all) => ({
            ...all,
            [key]: { ...spoken, text: r.message, back: r.back, same: r.same, edited: false },
          }));
      })
      .catch((e) => {
        if (!current) return;
        setLang("spoken");
        setTranslationError(problem(e));
      });
    return () => {
      current = false;
    };
  }, [message, spoken, lang, gender, key]);

  function edit(text: string) {
    setTranslationError("");
    setMessages((all) => {
      const next: Record<string, Message> = {
        ...all, [key]: { ...shown, text, headline: "", back: "", same: 1, edited: true, score: "checking" },
      };
      // A changed original makes its translations out of date.
      if (lang === "spoken")
        for (const k of Object.keys(next)) if (k.startsWith(`${tone}:`) && k !== key) delete next[k];
      return next;
    });
  }

  useEffect(() => {
    if (message?.score !== "checking" || !message.text.trim()) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const score = await request<Score>("score", { recipient, rant, message: message.text });
        if (current) setMessages((all) => ({ ...all, [key]: { ...all[key], ...score, score: undefined } }));
      } catch {
        if (current) setMessages((all) => ({ ...all, [key]: { ...all[key], score: "failed" } }));
      }
    }, 450);
    return () => {
      clearTimeout(timer);
      current = false;
    };
  }, [key, message?.score, message?.text, recipient, rant]);

  async function run(name: string, task: (active: () => boolean) => Promise<void>) {
    if (busy || empty) return;
    const id = ++ticket.current;
    const active = () => ticket.current === id;
    setBusy(name);
    setError("");
    setTranslationError("");
    try {
      await task(active);
    } catch (e) {
      if (active()) setError(problem(e));
    } finally {
      if (active()) setBusy("");
    }
  }

  // Closing the tools or starting practice must silence even a pending preview.
  function stopPreview() {
    ticket.current++;
    silence(audio.current);
    audio.current = null;
    setPlaying("");
    setBusy("");
  }

  function play(clip: File | null) {
    const name = clip ? "mine" : "speak";
    silence(audio.current);
    audio.current = null;
    setPlaying("");
    if (playing === name) return;
    void run(name, async (active) => {
      const sound = await request<Blob>(
        "speak",
        formOf({ message: shown.text, lang: lang === "spoken" ? undefined : lang, voice: clip ?? undefined }),
      );
      if (!active() || document.hidden) return;
      const player = new Audio(URL.createObjectURL(sound));
      audio.current = player;
      const done = () => {
        silence(player);
        if (audio.current === player) {
          audio.current = null;
          setPlaying("");
        }
      };
      player.onended = done;
      try {
        await player.play();
        if (audio.current === player) setPlaying(name);
      } catch {
        done();
        throw new Error("That audio wouldn’t play. Try again.");
      }
    });
  }

  // Copy remains available during slow audio, reply and image requests.
  async function copy() {
    const id = ++clipboard.current;
    setBlocked(false);
    try {
      await navigator.clipboard.writeText(shown.text);
      if (id === clipboard.current) setCopied(true);
    } catch {
      if (id !== clipboard.current) return;
      editor.current?.focus();
      editor.current?.select();
      setCopied(false);
      setBlocked(true);
    }
  }

  const picture = () =>
    run("picture", async (active) => {
      const file = await beforeAfter({ text: rant, fight: result.fight }, shown);
      if (active()) await sharePicture(file);
    });

  return (
    <section className="slip" aria-label="Your message" aria-busy={waiting}>
      <ToneSwitch tone={tone} choose={(next) => {
        setTranslationError("");
        setTone(next);
      }} />
      <div className="paper" data-copied={copied} data-review={needsReview}>
        <div className="paper-heading">
          <label htmlFor="message">To {recipientLabel}</label>
          <button className="edit-message" onClick={() => editor.current?.focus()} disabled={waiting}>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="m4 16 13-13 4 4-13 13-5 1zM14 6l4 4" />
            </svg>
            Edit
          </button>
        </div>
        <textarea
          ref={editor}
          id="message"
          aria-label={`Edit message to ${recipientLabel}`}
          value={shown.text}
          placeholder="Type your message"
          readOnly={waiting}
          maxLength={1000}
          onChange={(e) => edit(e.target.value)}
          rows={4}
          lang={lang === "spoken" ? undefined : lang}
          aria-describedby={check ? "check-details" : undefined}
        />
        {check && (
          <details className={added || changed ? "check careful" : "check"} key={key}>
            <summary id="check-details"><span role="status">{check}</span></summary>
            {shown.back && <p><b>Translated back</b> “{shown.back}”</p>}
            {(added || changed) && <p><b>Your rant</b> “{rant}”</p>}
          </details>
        )}
        <button className="button copy" disabled={empty} onClick={copy} aria-live="polite">
          {waiting ? "Translating…" : copied ? "Copied" : "Copy message"}
          <svg
            viewBox="0 0 24 24"
            width="1.2em"
            height="1.2em"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            aria-hidden="true"
          >
            {copied ? <path d="M3 12l6 6L21 5" /> : <path d="M8 8h13v13H8zM3 16V3h13" />}
          </svg>
        </button>
        {blocked && <p ref={revealFeedback} className="careful" role="alert">Copy blocked. Use Copy on the selected text.</p>}
      </div>

      <p className="chance" aria-live="polite" aria-atomic="true">
        <strong key={tone + shown.fight} style={{ "--fight": shown.fight } as CSSProperties}>
          {shown.text.trim() ? percent(shown.fight) : "—"}
        </strong>
        <span>
          chance of a fight
          <small>
            {!shown.text.trim() ? "Add a message to check" : shown.score === "checking" ? "Updating estimate…" :
              shown.score === "failed" ? "Last estimate · Couldn’t update" :
              `Estimate · ${comparison} ${percent(result.fight)} in your rant`}
          </small>
        </span>
      </p>

      <div className="pickers">
        <label>
          Language{" "}
          <select value={lang} onChange={(e) => {
            setTranslationError("");
            setLang(e.target.value);
          }}>
            <option value="spoken">Original</option>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>
            ))}
          </select>
        </label>
        {lang !== "spoken" && lang !== "en-IN" && (
          <select aria-label="Write as" value={gender} onChange={(e) => setGender(e.target.value as "Male" | "Female")}>
            <option value="Male">As a man</option>
            <option value="Female">As a woman</option>
          </select>
        )}
      </div>
      {translationError && <p ref={revealFeedback} className="problem" role="alert">{translationError} Showing the original.</p>}

      <div className="tools">
        <details className="more" onToggle={(e) => {
          if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: "nearest" });
          else stopPreview();
        }}>
          <summary className="more-toggle">{onPractice ? "Share, practise & more" : "Share, listen & more"}</summary>
          <div className="row">
            <a
              className="text-button"
              aria-disabled={empty}
              href={empty ? undefined : `https://wa.me/?text=${encodeURIComponent(shown.text)}`}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp
            </a>
            <a
              className="text-button"
              aria-disabled={empty}
              href={empty ? undefined : `mailto:?body=${encodeURIComponent(shown.text)}`}
            >
              Email
            </a>
            <button className="text-button" disabled={empty} aria-disabled={!!busy || empty} onClick={picture}>
              {busy === "picture" ? "Making picture…" : "Save before and after"}
            </button>
            <button className="text-button" onClick={() => followUp(recipientLabel)}>
              Remind me tomorrow
            </button>
          </div>

          <div className="row">
            {onPractice && (
              <button
                className="text-button"
                disabled={empty}
                onClick={() => {
                  stopPreview();
                  onPractice({ recipient, message: shown.text, lang: lang === "spoken" ? result.lang : lang });
                }}
              >
                Practise the call
              </button>
            )}
            <button className="text-button" disabled={empty} aria-disabled={!!busy || empty} onClick={() => !busy && play(null)}>
              {busy === "speak" ? "Warming up…" : playing === "speak" ? "Stop audio" : "Hear it"}
            </button>
            <button
              className="text-button"
              disabled={empty} aria-disabled={!!busy || empty}
              onClick={() => !busy && (voice ? play(voice) : setBooth(true))}
            >
              {busy === "mine" ? "Clearing your throat…" : playing === "mine" ? "Stop my voice" : "In my voice"}
            </button>
            <button
              className="text-button"
              disabled={empty} aria-disabled={!!busy || empty}
              onClick={() => {
                if (busy) return;
                if (reply) return setReply(null);
                void run("reply", async (active) => {
                  const r = await request<{ reply: string }>("reply", { recipient, message: shown.text });
                  if (active()) setReply({ to: shown.text, text: r.reply });
                });
              }}
            >
              {busy === "reply" ? "They’re typing…" : reply ? "Hide reply" : "What might they say?"}
            </button>
          </div>

          {reply && reply.to === shown.text && (
            <p ref={revealFeedback} className="reply" role="status">
              <b>They might say</b> “{reply.text}”
            </p>
          )}

          {error && <p ref={revealFeedback} className="problem" role="alert">{error}</p>}
          <button className="text-button" onClick={() => onBack(false)}>Edit rant</button>
        </details>
        <button className="text-button new-rant" onClick={() => onBack(true)}>New rant</button>
      </div>
      {booth && (
        <VoiceBooth
          onClose={() => setBooth(false)}
          onVoice={(clip) => {
            setVoice(clip);
            setBooth(false);
            void play(clip);
          }}
        />
      )}
    </section>
  );
}
