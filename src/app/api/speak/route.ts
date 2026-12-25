import { BadRequest, route, text } from "@/lib/api";
import { isLanguage } from "@/lib/languages";
import { speak } from "@/lib/sarvam/bulbul";
import { speakAsMe } from "@/lib/sarvam/contentStudio";
import { detectLanguage, toNativeScript } from "@/lib/sarvam/translate";

export const POST = route("speak", 30, async (req) => {
  const form = await req.formData().catch(() => null);
  if (!form) throw new BadRequest("Add a message first.");
  let message = text(form.get("message"), "a message", 1000);
  const clip = form.get("voice");
  if (clip instanceof File && clip.size > 2_000_000) throw new BadRequest("That voice clip is too big.");

  let lang = form.get("lang");
  if (!isLanguage(lang)) {
    const found = await detectLanguage(message);
    lang = isLanguage(found.lang) ? found.lang : "hi-IN";
    if (found.script === "Latn" && lang !== "en-IN") message = await toNativeScript(message, lang);
  }
  const audio =
    clip instanceof File && clip.size ? await speakAsMe(message, lang, clip) : await speak(message, lang);
  return new Response(new Uint8Array(audio), { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
});
