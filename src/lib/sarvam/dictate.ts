import { postForm } from "./client";

/** Sarvam Dictate: turns a spoken rant into clean text, typed the way people text (Roman script). */
export async function dictateRant(file: File) {
  const r = await postForm<{ text: string; language_code: string | null }>("/v2/dictate", {
    file,
    language_code: "auto",
    mode: "translit",
  });
  // Dictate says or-IN for Odia. Translate, Bulbul and cloning say od-IN.
  const lang = r.language_code === "or-IN" ? "od-IN" : r.language_code;
  return { text: r.text.trim(), lang: lang ?? "en-IN" };
}
