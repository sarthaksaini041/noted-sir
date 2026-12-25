import { postJson } from "./client";

/** One calm, conversational Bulbul v4 voice for each language. */
const VOICES: Record<string, string> = {
  "en-IN": "simran_en_conversation",
  "hi-IN": "simran_hi_conversation",
  "bn-IN": "roopa_bn_conversational",
  "gu-IN": "pooja_gu_conversational",
  "kn-IN": "chaitra_kn_conversation",
  "ml-IN": "nimisha_ml_companion",
  "mr-IN": "ishita_mr_conversational",
  "od-IN": "rashmita_or_companion",
  "pa-IN": "anand_pa_conversation",
  "ta-IN": "nila_ta_customer",
  "te-IN": "kavitha_te_conversation",
};

export async function speak(text: string, lang: string) {
  const r = await postJson<{ audios: string[] }>("/text-to-speech", {
    text,
    language_code: lang,
    model: "bulbul:v4-flash",
    speaker: VOICES[lang] ?? VOICES["en-IN"],
    output_audio_codec: "mp3",
  });
  return Buffer.from(r.audios.join(""), "base64");
}
