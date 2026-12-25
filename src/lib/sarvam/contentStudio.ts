import { postForm } from "./client";

/**
 * Content Studio instant voice cloning: reads the message in the sender's own voice.
 * The clip goes along with each request and is never saved as a voice in the workspace.
 */
export async function speakAsMe(text: string, lang: string, clip: File) {
  const r = await postForm<{ audio_b64: string }>("/voices/clone", {
    ref_audio: clip,
    text,
    language_code: lang,
    output_audio_codec: "mp3",
    remove_background_noise: "true",
  });
  return Buffer.from(r.audio_b64, "base64");
}
