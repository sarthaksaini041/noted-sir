import { body, route, text } from "@/lib/api";
import { decodePrompt, writingStyle } from "@/lib/prompts";
import { readMood } from "@/lib/sarvam/prism";
import { write } from "@/lib/sarvam/sarvam105b";
import { detectLanguage } from "@/lib/sarvam/translate";
import type { Decoded } from "@/lib/types";

type Written = Pick<Decoded, "headline" | "meaning" | "wants" | "watchOut">;

export const POST = route("decode", 40, async (req) => {
  const message = text((await body(req)).message, "a message", 3000);
  const { lang } = await detectLanguage(message);
  const written = await write<Written>(
    decodePrompt(writingStyle(message, lang)),
    `The message:\n${message}`,
    (d) => d?.meaning?.trim().length > 8 && !!d.headline?.trim(),
  );
  const mood = await readMood(message, written.meaning);
  return Response.json({ ...written, ...mood } satisfies Decoded);
});
