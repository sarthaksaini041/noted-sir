import { postForm } from "./client";

/** Saaras v4: hears a voice note somebody sent you, and your rant while you are still ranting (in Roman letters). */
export async function transcribe(file: File, live: boolean) {
  const r = await postForm<{ transcript: string; language_code: string }>("/speech-to-text", {
    file,
    model: "saaras:v4",
    mode: live ? "translit" : "codemix",
    language_code: "unknown",
  });
  return { text: r.transcript.trim(), lang: r.language_code };
}
