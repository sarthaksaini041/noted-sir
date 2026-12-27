"use client";
import { useEffect, useRef, useState } from "react";
import { micProblem, record, toClips, type Recording } from "@/lib/audio";

const MIN = 8;
const MAX = 14;

/** Records the sender's own voice, with consent spoken in the clip. The clip lives in this tab only. */
export function VoiceBooth({ onVoice, onClose }: { onVoice: (clip: File) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const recording = useRef<Recording | null>(null);
  const session = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState("");
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    const hide = () => {
      if (document.hidden) {
        session.current?.abort();
        modal.close();
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      session.current?.abort();
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);

  useEffect(() => {
    if (seconds === null) return;
    if (seconds >= MAX) {
      void finish();
      return;
    }
    const timer = setTimeout(() => setSeconds(seconds + 1), 1000);
    return () => clearTimeout(timer);
  });

  async function begin() {
    if (session.current) return;
    const controller = new AbortController();
    session.current = controller;
    setError("");
    setBusy("Allow mic access…");
    try {
      const current = await record(() => {}, controller.signal);
      if (controller.signal.aborted) return;
      recording.current = current;
      setBusy("");
      setSeconds(0);
    } catch (e) {
      if (controller.signal.aborted) return;
      session.current = null;
      setBusy("");
      setError(micProblem(e));
    }
  }

  async function finish() {
    const current = recording.current;
    recording.current = null;
    setSeconds(null);
    const controller = session.current;
    if (!current || !controller) return;
    setBusy("Getting your voice…");
    try {
      const { clips } = await toClips(await current.stop(), MAX, 1, 24_000);
      if (!controller.signal.aborted) {
        dialog.current?.close();
        onVoice(clips[0]);
      }
    } catch {
      if (controller.signal.aborted) return;
      session.current = null;
      setBusy("");
      setError("That recording didn't work. Try once more.");
    }
  }

  return (
    <dialog
      ref={dialog}
      className="booth"
      onClose={() => {
        session.current?.abort();
        onClose();
      }}
      aria-labelledby="booth-title"
    >
      <h2 id="booth-title">Lend me your voice</h2>
      <p>Read this aloud the way you talk on a good day.</p>
      <blockquote>
        This is my own voice, and I agree to let Noted, Sir use it to read my messages. Today I am calm. I am polite.
        And I am definitely not angry at anyone.
      </blockquote>
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button
          className="button"
          aria-disabled={!!busy || (seconds !== null && seconds < MIN)}
          onClick={() => {
            if (busy) return;
            if (seconds === null) void begin();
            else if (seconds >= MIN) void finish();
          }}
        >
          {busy || (seconds === null ? "Start reading" : seconds < MIN ? `Keep going · ${MIN - seconds}s` : "Done")}
        </button>
        <button
          className="text-button"
          onClick={() => {
            session.current?.abort();
            dialog.current?.close();
          }}
        >
          Cancel
        </button>
      </div>
      <p className="small">
        Only record yourself. The clip stays in this tab, goes to Sarvam each time you press play, and is gone when you
        close the page.
      </p>
    </dialog>
  );
}
