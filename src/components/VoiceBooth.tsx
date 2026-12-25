"use client";
import { useEffect, useRef, useState } from "react";
import { micProblem, record, toClips, type Recording } from "@/lib/audio";

const MIN = 8;
const MAX = 14;

/** Records the sender's own voice, with consent spoken in the clip. The clip lives in this tab only. */
export function VoiceBooth({ onVoice, onClose }: { onVoice: (clip: File) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const recording = useRef<Recording | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
    return () => recording.current?.cancel();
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
    setError("");
    try {
      recording.current = await record(() => {});
      setSeconds(0);
    } catch (e) {
      setError(micProblem(e).replace(", or type your rant below", "").replace(" Type your rant below.", ""));
    }
  }

  async function finish() {
    const current = recording.current;
    recording.current = null;
    setSeconds(null);
    if (!current) return;
    try {
      const { clips } = await toClips(await current.stop(), MAX, 1, 24_000);
      onVoice(clips[0]);
    } catch {
      setError("That recording didn't work. Try once more.");
    }
  }

  return (
    <dialog ref={dialog} className="booth" onClose={onClose} aria-labelledby="booth-title">
      <h2 id="booth-title">Lend me your voice</h2>
      <p>Read this aloud, the way you talk on a good day:</p>
      <blockquote>
        This is my own voice, and I agree to let Noted, Sir use it to read my messages. Today I am calm. I am polite.
        And I am definitely not angry at anyone.
      </blockquote>
      {error && <p className="problem" role="alert">{error}</p>}
      <div className="row">
        {seconds === null ? (
          <button className="button" onClick={begin}>Start reading</button>
        ) : (
          <button className="button" onClick={finish} disabled={seconds < MIN}>
            {seconds < MIN ? `Keep going, ${MIN - seconds} s more` : "Done"}
          </button>
        )}
        <button className="text-button" onClick={() => dialog.current?.close()}>Cancel</button>
      </div>
      <p className="small">
        Only record yourself. The clip stays in this tab, goes to Sarvam each time you press play, and is gone when you
        close the page.
      </p>
    </dialog>
  );
}
