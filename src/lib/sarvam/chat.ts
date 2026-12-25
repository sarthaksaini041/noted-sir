import { postJson, SarvamError } from "./client";

type Completion = { choices: { message: { content: string | null } }[] };

export async function chat(model: string, system: string, user: string, options: object = {}) {
  const r = await postJson<Completion>("/v2/chat/completions", {
    model,
    max_tokens: 900,
    temperature: 0.4,
    ...options,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
  const content = r.choices[0]?.message.content?.trim();
  if (!content) throw new SarvamError(502, "Empty completion");
  return content;
}

/** Reads the JSON object in an answer, even if the model wrapped it in a code fence. */
export const parseObject = <T>(answer: string) =>
  JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as T;
