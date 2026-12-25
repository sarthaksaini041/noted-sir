import { body, route, text } from "@/lib/api";
import { scoreDraft } from "@/lib/sarvam/prism";
import { backToEnglish, detectLanguage } from "@/lib/sarvam/translate";

/** Scores a message while the sender edits it. */
export const POST = route("score", 300, async (req) => {
  const input = await body(req);
  const recipient = text(input.recipient, "who it is for", 80);
  const rant = text(input.rant, "your rant", 1500);
  const message = text(input.message, "a message", 2000);
  const latin = /^[\u0000-\u024F\u2000-\u20CF]*$/.test(message);
  const english = latin ? message : await backToEnglish(message, (await detectLanguage(message)).lang);
  return Response.json(await scoreDraft(recipient, rant, message, english));
});
