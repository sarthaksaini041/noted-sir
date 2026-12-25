import { BadRequest, body, route, text } from "@/lib/api";
import { isLanguage } from "@/lib/languages";
import { sameMeaning } from "@/lib/sarvam/prism";
import { backToEnglish, detectLanguage, toNativeScript, translate, translateLiterally } from "@/lib/sarvam/translate";

/**
 * Translates a message and checks the result. Mayura sounds natural but sometimes changes who said what.
 * So the message is translated back, Prism compares the two, and a literal translation steps in if it is closer.
 */
export const POST = route("translate", 60, async (req) => {
  const input = await body(req);
  const message = text(input.message, "a message", 1000);
  if (!isLanguage(input.to)) throw new BadRequest("Pick a language from the list.");
  const to = input.to;

  let source = message;
  let from = "en-IN";
  if (input.isEnglish !== true) {
    const found = await detectLanguage(message);
    from = isLanguage(found.lang) ? found.lang : "hi-IN";
    if (found.script === "Latn" && from !== "en-IN") source = await toNativeScript(message, from);
  }
  if (from === to) return Response.json({ message: source, back: "", same: 1 });
  if (to === "en-IN") {
    const english = await backToEnglish(source, from);
    return Response.json({ message: english, back: "", same: await sameMeaning(source, english) });
  }

  const checked = async (translated: string) => {
    const back = await backToEnglish(translated.slice(0, 2000), to);
    return { message: translated, back, same: await sameMeaning(source, back) };
  };
  const natural = await checked(await translate(source, from, to, input.gender === "Female" ? "Female" : "Male"));
  if (natural.same >= 0.7) return Response.json(natural);
  const literal = await checked(await translateLiterally(source, from, to));
  return Response.json(literal.same > natural.same ? literal : natural);
});
