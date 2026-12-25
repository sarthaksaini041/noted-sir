import { chat, parseObject } from "./chat";
import { writeWithOpenModel } from "./tokenFactory";

/**
 * Sarvam 105B writes every draft and decodes every message.
 * If it is down or returns something unusable, an open-weight model on Token Factory takes over.
 *
 * The prompt asks for JSON instead of using a JSON schema. When we tested on 25 Dec 2026, 105B with a
 * schema sometimes returned placeholders ("false", "true") or blank lines until it ran out of tokens.
 * Without one, 48 of 48 answers were valid in the same test.
 */
export async function write<T>(system: string, user: string, isUsable: (value: T) => boolean) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const value = parseObject<T>(await chat("sarvam-105b", system, user, { reasoning_effort: "none" }));
      if (isUsable(value)) return value;
      console.warn("sarvam-105b gave an unusable answer");
    } catch (error) {
      console.warn("sarvam-105b failed:", error instanceof Error ? error.name : "unknown");
      // Broken JSON is worth one more try, it takes about half a second. An outage is not.
      if (!(error instanceof SyntaxError)) break;
    }
  }
  return parseObject<T>(await writeWithOpenModel(system, user));
}
