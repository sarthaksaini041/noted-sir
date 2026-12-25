import { postJson } from "./client";
import { isEnglish } from "./prism";

type Translation = { translated_text: string };

export type Gender = "Male" | "Female";

/** Mayura in colloquial mode, so the result reads like a text and not like a government notice. */
export async function translate(input: string, from: string, to: string, gender: Gender) {
  if (from === to) return input;
  const r = await postJson<Translation>("/translate", {
    input,
    source_language_code: from,
    target_language_code: to,
    model: "mayura:v1",
    mode: "modern-colloquial",
    speaker_gender: gender,
  });
  return r.translated_text;
}

/** Sarvam Translate is more formal than Mayura, and more literal. The fallback when Mayura loses the meaning. */
export async function translateLiterally(input: string, from: string, to: string) {
  const r = await postJson<Translation>("/translate", {
    input,
    source_language_code: from,
    target_language_code: to,
    model: "sarvam-translate:v1",
    mode: "formal",
  });
  return r.translated_text;
}

/** Sarvam Translate checks the result. It stays literal, where Mayura likes to add a polite "Sir". */
export const backToEnglish = (input: string, from: string) => translateLiterally(input, from, "en-IN");

/** "Sunday ko nahi aaunga" to native script, which Bulbul reads and Mayura translates far better. */
export async function toNativeScript(input: string, lang: string) {
  const r = await postJson<{ transliterated_text: string }>("/transliterate", {
    input,
    source_language_code: "auto",
    target_language_code: lang,
  });
  return r.transliterated_text;
}

export async function detectLanguage(input: string) {
  const r = await postJson<{ language_code: string | null; script_code: string | null }>("/text-lid", {
    input: input.slice(0, 1000),
  });
  let lang = r.language_code ?? "en-IN";
  if (r.script_code === "Latn") {
    const english = await isEnglish(input.slice(0, 1000));
    lang = english ? "en-IN" : lang === "en-IN" ? "hi-IN" : lang;
  }
  return { lang, script: r.script_code };
}
