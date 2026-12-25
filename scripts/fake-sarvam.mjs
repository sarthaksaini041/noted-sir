// A stand-in for api.sarvam.ai with canned answers, so testing the app costs nothing.
import { createServer } from "node:http";

const DRAFTS = {
  polite: { headline: "Sunday not possible", text: "Sir, Sunday ko main available nahi hoon. Monday ko dekhunga.", english: "Sir, I am not available on Sunday. I will look at it on Monday." },
  firm: { headline: "Monday it is", text: "Main Sunday ko kaam nahi karunga. Monday ko dekhunga.", english: "I will not work on Sunday. I will look at it on Monday." },
  final: { headline: "No Sunday work", text: "Sunday ko kaam nahi hoga. Yeh aakhri baar bol raha hoon.", english: "There will be no work on Sunday. This is the last time I am saying it." },
};
const DECODED = { headline: "Stop ignoring me", meaning: "They are annoyed that you have not replied.", wants: "Reply today.", watchOut: "The deadline is today." };

const answers = {
  "/v2/chat/completions": (body) => {
    const system = body.messages[0].content;
    const content = body.model === "gemma4" ? "Okay, Monday morning then." : JSON.stringify(/polite/.test(system) ? DRAFTS : DECODED);
    return { choices: [{ message: { content } }] };
  },
  "/v2/systemone": (body) => ({
    answers: Object.fromEntries(
      Object.entries(body.questions).map(([name, q]) => {
        const angry = /unfiltered rant/.test(q.instructions);
        return [name, { noul: angry ? 0.92 : name === "same" || name === "english" ? 0.95 : 0.06, choice: q.criteria ? Object.keys(q.criteria).at(-2) : "" }];
      }),
    ),
  }),
  "/v2/dictate": () => ({ text: "Yaar Sunday ko kaun kaam karta hai? Monday ko dekhunga!", language_code: "hi-IN" }),
  "/speech-to-text": () => ({ transcript: "Yaar Sunday ko kaun kaam karta hai", language_code: "hi-IN" }),
  "/translate": () => ({ translated_text: "நான் ஞாயிற்றுக்கிழமை வர முடியாது." }),
  "/transliterate": () => ({ transliterated_text: "संडे को नहीं आऊँगा" }),
  "/text-lid": () => ({ language_code: "hi-IN", script_code: "Deva" }),
  "/text-to-speech": () => ({ audios: [Buffer.alloc(6000).toString("base64")] }),
  "/voices/clone": () => ({ audio_b64: Buffer.alloc(6000).toString("base64") }),
  "/doc-ai/v1/job/parse": () => ({ job_id: "11111111-1111-4111-8111-111111111111" }),
};

export const calls = [];
export const fake = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  calls.push(req.url);
  const isJson = req.headers["content-type"]?.includes("json");
  const answer = req.url.endsWith("/status") ? () => ({ status: "completed" })
    : req.url.endsWith("/results") ? () => ({ documents: [{ pages: [{ blocks: [{ text: "Per my last email", reading_order: 0 }] }] }] })
    : answers[req.url];
  res.writeHead(answer ? 200 : 404, { "content-type": "application/json" });
  res.end(JSON.stringify(answer ? answer(isJson ? JSON.parse(Buffer.concat(chunks)) : null) : { error: `No fake answer for ${req.url}` }));
});

// Run it alone to try the app by hand: node scripts/fake-sarvam.mjs, then SARVAM_BASE_URL=http://localhost:4010 npm run dev
if (process.argv[1] === import.meta.filename) fake.listen(4010, () => console.log("Fake Sarvam on http://localhost:4010"));
