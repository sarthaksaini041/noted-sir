import { body, route, text } from "@/lib/api";
import { filterPrompt, writingStyle } from "@/lib/prompts";
import { scoreDraft, scoreRant } from "@/lib/sarvam/prism";
import { write } from "@/lib/sarvam/sarvam105b";
import { detectLanguage } from "@/lib/sarvam/translate";
import type { Filtered, Tone } from "@/lib/types";

type Written = Record<Tone, { headline: string; text: string; english: string }>;
const TONES: Tone[] = ["polite", "firm", "final"];

export const POST = route("filter", async (req) => {
  const input = await body(req);
  const rant = text(input.rant, "your rant", 1500);
  const recipient = text(input.recipient, "who it is for", 80);
  const channel = input.channel === "email" ? "an email" : "a chat message";
  const replyingTo = typeof input.replyingTo === "string" ? input.replyingTo.slice(0, 3000) : "";

  const user = replyingTo ? `They wrote:\n${replyingTo}\n\nThe rant about it:\n${rant}` : `The rant:\n${rant}`;
  const { lang } = await detectLanguage(rant);
  const [raw, drafts] = await Promise.all([
    scoreRant(recipient, rant),
    write<Written>(filterPrompt(recipient, channel, writingStyle(rant, lang), lang), user, (d) =>
      TONES.every((t) => d?.[t]?.text?.trim().length > 8 && d[t].headline?.trim() && d[t].english?.trim().length > 8),
    ),
  ]);
  const scores = await Promise.all(TONES.map((t) => scoreDraft(recipient, rant, drafts[t].text, drafts[t].english)));
  const result: Filtered = {
    ...raw,
    lang,
    drafts: Object.fromEntries(TONES.map((t, i) => [t, { ...drafts[t], ...scores[i] }])) as Filtered["drafts"],
  };
  return Response.json(result);
});
