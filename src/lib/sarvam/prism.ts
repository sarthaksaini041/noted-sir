import { postJson } from "./client";

type Question =
  | { type: "noul"; instructions: string; criteria?: { true: string; false: string } }
  | { type: "choice"; instructions: string; criteria: Record<string, string> };
type Answer = { noul: number; choice: string };

/** Sarvam Prism answers with probabilities in about 80 ms, which is what makes a live meter possible. */
async function ask<K extends string>(state: object, questions: Record<K, Question>) {
  const r = await postJson<{ answers: Record<K, Answer> }>(
    "/v2/systemone",
    { model: "sarvam-prism", state, questions },
    8_000,
  );
  return r.answers;
}

const FIGHT: Question = {
  type: "noul",
  instructions: "Will the recipient get angry and fight back after reading `message`?",
  criteria: {
    true: "It insults, mocks, shouts at or threatens the recipient",
    false: "It is civil, even if it refuses something, asks for money or states a consequence",
  },
};

/** Rants talk about people more than to them, so the plain question scored real insults around 50%. */
const RANT_FIGHT: Question = {
  type: "noul",
  instructions:
    "`message` is an unfiltered rant. If the speaker says it straight to the recipient's face, word for word, will it start a fight?",
  criteria: {
    true: "The recipient would feel insulted, mocked, blamed, defied or shouted at",
    false: "It is calm and civil, like a normal request",
  },
};

/** How likely the raw rant is to start a fight, and whether it describes real danger. */
export async function scoreRant(recipient: string, message: string) {
  const a = await ask(
    { recipient, message },
    {
      fight: RANT_FIGHT,
      serious: {
        type: "noul",
        instructions:
          "Does `message` describe physical violence, sexual harassment, abuse, self-harm or a person in danger, or threaten to hurt somebody?",
      },
    },
  );
  return { fight: a.fight.noul, serious: a.serious.noul };
}

/**
 * How likely a draft is to start a fight, and whether it says something the speaker never said.
 * Two calls on purpose: with the rant in the same state, its anger leaks into the score of the draft.
 * The tone is read from the English version, because Prism scored a civil Tamil message as hostile.
 */
export async function scoreDraft(recipient: string, said: string, message: string, english: string) {
  const [tone, facts] = await Promise.all([
    ask({ recipient, message: english }, { fight: FIGHT }),
    ask(
      { said, message },
      {
        invented: {
          type: "noul",
          instructions:
            "Compare `message` with `said`. Does `message` add something that `said` does not contain, such as a promise, an offer, a legal threat, a consequence, a reason or a date?",
        },
      },
    ),
  ]);
  return { fight: tone.fight.noul, invented: facts.invented.noul };
}

/** Settles Roman-script text, which language detection sometimes takes for a romanised Indian language. */
export async function isEnglish(text: string) {
  const a = await ask(
    { text },
    {
      english: {
        type: "noul",
        instructions: "Is `text` written in English?",
        criteria: {
          true: "English sentences, even with an Indian name or a word or two of another language",
          false: "Hindi, Tamil or another Indian language typed in Roman letters, even with English words mixed in",
        },
      },
    },
  );
  return a.english.noul > 0.5;
}

/** How likely it is that a translation still says the same thing. */
export async function sameMeaning(original: string, translated: string) {
  const a = await ask(
    { original, translated },
    {
      same: {
        type: "noul",
        instructions: "Does `translated` keep the meaning of `original`?",
        criteria: {
          true: "Same people, same request or refusal, same dates and amounts, even if the wording differs",
          false: "Somebody else says or does it, or a request, date, amount or complaint is lost, added or changed",
        },
      },
    },
  );
  return a.same.noul;
}

/** The mood of a message you received. `meaning` is what 105B read between the lines, so the two agree. */
export async function readMood(message: string, meaning: string) {
  const [a, tone] = await Promise.all([
    ask(
      { message, meaning },
      {
        mood: {
          type: "choice",
          instructions: "What is the mood of the person who wrote `message`? `meaning` explains what they really meant.",
          criteria: {
            friendly: "Friendly, kind or playful",
            neutral: "Purely practical, no feeling either way",
            impatient: "Rushing the reader or tired of waiting",
            annoyed: "Irritated, cold, clipped or passive-aggressive",
            hurt: "Disappointed, guilt-tripping or sad",
            dodging: "Stalling, vague or avoiding a commitment",
          },
        },
        needsReply: { type: "noul", instructions: "Does this message need a reply or an action from the reader?" },
      },
    ),
    ask({ message }, {
      cold: {
        type: "noul",
        instructions: "Reading between the lines, is the writer of `message` secretly irritated with or hurt by the reader?",
        criteria: {
          true: "Cold, clipped, passive-aggressive, guilt-tripping or impatient wording",
          false: "Friendly, neutral or purely practical wording",
        },
      },
    }),
  ]);
  // Office politeness reads as neutral, so coldness is asked about the message alone: a bland `meaning` hides it.
  // In our tests plain messages score 0.08 or less, loaded ones 0.14 or more.
  const mood = a.mood.choice === "neutral" && tone.cold.noul > 0.11 ? "cold" : a.mood.choice;
  return { mood, needsReply: a.needsReply.noul };
}
