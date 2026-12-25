"use client";
import { useEffect, useRef, useState } from "react";
import { beforeAfter, download, followUp, percent } from "@/lib/card";
import { LANGUAGES } from "@/lib/languages";
import { formOf, problem, request } from "@/lib/request";
import type { Filtered, Tone } from "@/lib/types";
import { VoiceBooth } from "./VoiceBooth";

const TONES: { id: Tone; label: string }[] = [
  { id: "polite", label: "Polite" },
  { id: "firm", label: "Firm" },
  { id: "final", label: "Last warning" },
];

type Message = { headline: string; text: string; english: string; fight: number; invented: number; back: string; same: number; edited: boolean };
type Score = { fight: number; invented: number };
type Props = {
  rant: string;
  result: Filtered;
  recipient: string;
  recipientLabel: string;
  onShow: (text: string, fight: number) => void;
};

/** The message you can really send: edit it, translate it, hear it, test it, send it. */
export function Slip({ rant, result, recipient, recipientLabel, onShow }: Props) {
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
  const scoring = useRef<ReturnType<typeof setTimeout>>(undefined);
  const ticket = useRef(0);
  const audio = useRef<HTMLAudioElement | null>(null);

  const key = lang === "spoken" ? `${tone}:spoken` : `${tone}:${lang}:${gender}`;
  const spoken = messages[`${tone}:spoken`];
  const message = messages[key];
  const shown = message ?? spoken;

  // Typing should not redraw the lettering on every key.
  useEffect(() => {
    const timer = setTimeout(() => onShow(shown.headline || shown.text, shown.fight), shown.edited ? 450 : 0);
    return () => clearTimeout(timer);
  }, [onShow, shown.headline, shown.text, shown.fight, shown.edited]);
  useEffect(() => {
    audio.current?.pause();
    setCopied(false);
    setError("");
  }, [key]);
  useEffect(
    () => () => {
      audio.current?.pause();
      clearTimeout(scoring.current);
    },
    [],
  );

  useEffect(() => {
    if (message) return;
    let current = true;
    setBusy("translate");
    request<{ message: string; back: string; same: number }>("translate", {
      message: spoken.edited ? spoken.text : spoken.english,
      isEnglish: !spoken.edited,
      to: lang,
      gender,
    })
      .then((r) => {
        if (current) setMessages((all) => ({ ...all, [key]: { ...spoken, text: r.message, back: r.back, same: r.same, edited: false } }));
      })
      .catch((e) => {
        if (!current) return;
        setLang("spoken");
        // After the language resets, so the reset does not wipe the explanation.
        setTimeout(() => setError(problem(e)));
      })
      .finally(() => current && setBusy(""));
    return () => {
      current = false;
    };
  }, [message, spoken, lang, gender, key]);

  function edit(text: string) {
    const id = ++ticket.current;
    setCopied(false);
    setMessages((all) => {
      const next = { ...all, [key]: { ...shown, text, headline: "", back: "", same: 1, edited: true } };
      // A changed original makes its translations out of date.
      if (lang === "spoken") for (const k of Object.keys(next)) if (k.startsWith(`${tone}:`) && k !== key) delete next[k];
      return next;
    });
    clearTimeout(scoring.current);
    if (!text.trim()) return;
    scoring.current = setTimeout(async () => {
      try {
        const score = await request<Score>("score", { recipient, rant, message: text });
        if (id === ticket.current)
          setMessages((all) => (all[key] ? { ...all, [key]: { ...all[key], ...score } } : all));
      } catch {
        // The meter keeps its last value. Editing still works.
      }
    }, 300);
  }

  async function run(name: string, task: () => Promise<void>) {
    setBusy(name);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy("");
    }
  }

  const play = (clip: File | null) =>
    run(clip ? "mine" : "speak", async () => {
      audio.current?.pause();
      const sound = await request<Blob>(
        "speak",
        formOf({ message: shown.text, lang: lang === "spoken" ? undefined : lang, voice: clip ?? undefined }),
      );
      const url = URL.createObjectURL(sound);
      audio.current = new Audio(url);
      audio.current.onended = () => URL.revokeObjectURL(url);
      await audio.current.play();
    });

  const picture = () =>
    run("picture", async () => {
      const file = await beforeAfter({ text: rant, fight: result.fight }, shown);
      if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] }))
        await navigator.share({ files: [file] }).catch(() => {});
      else download(file);
    });

  const waiting = busy === "translate";
  const empty = !shown.text.trim();

  return (
    <section className="slip" aria-label="Your message" aria-busy={waiting}>
        <p className="chance" aria-live="polite">
          <strong>{percent(shown.fight)}</strong> chance of a fight
        </p>
        <fieldset className="tones">
          <legend className="sr">How hard should it be?</legend>
          {TONES.map((t) => (
            <label key={t.id}>
              <input type="radio" name="tone" checked={tone === t.id} onChange={() => setTone(t.id)} />
              <span>{t.label}</span>
            </label>
          ))}
        </fieldset>
        <label className="sr" htmlFor="message">
          Message to {recipientLabel}
        </label>
        <textarea
          id="message"
          value={shown.text}
          readOnly={waiting}
          maxLength={1000}
          onChange={(e) => edit(e.target.value)}
          rows={3}
          lang={lang === "spoken" ? undefined : lang}
        />
        {shown.back && <p className="back">“{shown.back}”</p>}
        {shown.same < 0.5 && (
          <p className="careful" role="status">
            The translation may have changed your meaning.
          </p>
        )}
        {shown.invented > 0.75 && (
          <p className="careful" role="status">
            You never said some of this. Check it.
          </p>
        )}
        <div className="pickers">
          <label>
            In{" "}
            <select value={lang} onChange={(e) => setLang(e.target.value)}>
              <option value="spoken">my own words</option>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          {lang !== "spoken" && lang !== "en-IN" && (
            <label>
              from{" "}
              <select value={gender} onChange={(e) => setGender(e.target.value as "Male" | "Female")}>
                <option value="Male">a man</option>
                <option value="Female">a woman</option>
              </select>
            </label>
          )}
        </div>

      {error && <p className="problem" role="alert">{error}</p>}

      <div className="row">
        <a
          className="button"
          aria-disabled={empty || waiting}
          href={empty || waiting ? undefined : `https://wa.me/?text=${encodeURIComponent(shown.text)}`}
          target="_blank"
          rel="noreferrer"
        >
          WhatsApp it
        </a>
        <button
          className="text-button"
          disabled={empty || waiting}
          onClick={() => run("copy", async () => {
            await navigator.clipboard.writeText(shown.text);
            setCopied(true);
          })}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button className="text-button" disabled={!!busy || empty} onClick={() => play(null)}>
          {busy === "speak" ? "Warming up…" : "Hear it"}
        </button>
      </div>

      <details className="more">
        <summary>More</summary>
        <div className="row">
        <button className="text-button" disabled={!!busy || empty} onClick={() => (voice ? play(voice) : setBooth(true))}>
          {busy === "mine" ? "Clearing your throat…" : "In my voice"}
        </button>
        <button
          className="text-button"
          disabled={!!busy || empty}
          onClick={() =>
            run("reply", async () => {
              const r = await request<{ reply: string }>("reply", { recipient, message: shown.text });
              setReply({ to: shown.text, text: r.reply });
            })
          }
        >
          {busy === "reply" ? "They're typing…" : "What will they reply?"}
        </button>
        <button className="text-button" disabled={!!busy || empty} onClick={picture}>
          Before and after
        </button>
        <button className="text-button" onClick={() => followUp(recipientLabel)}>
          Remind me tomorrow
        </button>
        <a
          className="text-button"
          aria-disabled={empty || waiting}
          href={empty || waiting ? undefined : `mailto:?body=${encodeURIComponent(shown.text)}`}
        >
          Email
        </a>
        </div>
      </details>

      {reply && reply.to === shown.text && (
        <p className="reply" role="status">
          <b>They might say:</b> {reply.text}
        </p>
      )}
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
