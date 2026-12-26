// A stand-in for api.sarvam.ai with canned answers, so testing the app costs nothing.
import { randomUUID } from "node:crypto";
import { WebSocketServer } from "ws";
import { createServer } from "node:http";

const DRAFTS = {
  polite: { headline: "Sunday not possible", text: "Sir, Sunday ko main available nahi hoon. Monday ko dekhunga.", english: "Sir, I am not available on Sunday. I will look at it on Monday." },
  firm: { headline: "Monday it is", text: "Main Sunday ko kaam nahi karunga. Monday ko dekhunga.", english: "I will not work on Sunday. I will look at it on Monday." },
  final: { headline: "No Sunday work", text: "Sunday ko kaam nahi hoga. Yeh aakhri baar bol raha hoon.", english: "There will be no work on Sunday. This is the last time I am saying it." },
};
const DECODED = { headline: "Stop ignoring me", meaning: "They’re still waiting for an answer to their last email.", wants: "Send an update.", watchOut: "They expect it by the end of today." };

const answers = {
  "/v2/chat/completions": (body) => {
    const system = body.messages[0].content;
    const content = body.model === "gemma4" ? "Okay, Monday morning then." : JSON.stringify(/polite/.test(system) ? DRAFTS : DECODED);
    return { choices: [{ message: { content } }] };
  },
  "/v2/systemone": (body) => ({
    answers: Object.fromEntries(
      Object.entries(body.questions).map(([name, q]) => {
        if (name === "mood") return [name, { choice: "annoyed" }];
        if (name === "needsReply") return [name, { noul: 0.95 }];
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
  if (req.url === signingPath) return ticket(req, res);
  const isJson = req.headers["content-type"]?.includes("json");
  const answer = req.url.endsWith("/status") ? () => ({ status: "completed" })
    : req.url.endsWith("/results") ? () => ({ documents: [{ pages: [{ blocks: [{ text: "Per my last email", reading_order: 0 }] }] }] })
    : answers[req.url];
  res.writeHead(answer ? 200 : 404, { "content-type": "application/json" });
  res.end(JSON.stringify(answer ? answer(isJson ? JSON.parse(Buffer.concat(chunks)) : null) : { error: `No fake answer for ${req.url}` }));
});

// Match the Voice Agents runtime path and key, and issue one local socket per ticket.
const signingPath = "/api/app-runtime/orgs/org/workspaces/workspace/apps/practice/url?interaction_type=call";
const tickets = new Set();
const sockets = new WebSocketServer({ noServer: true });
function ticket(req, res) {
  if (req.method !== "GET" || !["fake", "agent-only"].includes(req.headers["x-api-key"])) {
    res.writeHead(401).end();
    return;
  }
  const path = `/practice/${randomUUID()}`;
  tickets.add(path);
  setTimeout(() => tickets.delete(path), 30000).unref();
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ url: `ws://localhost:${fake.address().port}${path}?signed=1`, reference_id: "test-only", internal: "server-only" }));
}

fake.on("upgrade", (req, socket, head) => {
  const { pathname, searchParams: query } = new URL(req.url, "http://localhost");
  if (!tickets.delete(pathname) || query.get("signed") !== "1" || query.get("interaction_type") !== "call"
    || query.get("user_identifier_type") !== "custom" || !query.get("user_identifier")
    || query.get("input_sample_rate") !== "16000" || query.get("output_sample_rate") !== "16000") {
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(req, socket, head, practise);
});

// A voice-like test tone. Never save or echo the microphone frames.
function practise(ws) {
  let started = false;
  let pong = false;
  let frames = 0;
  const send = (type, data) => ws.send(JSON.stringify({ type: "server." + type, ...data }));
  function speak(content) {
    send("event.transcription", { role: "bot", content });
    let n = 0;
    const timer = setInterval(() => {
      if (ws.readyState !== ws.OPEN || n === 16) {
        clearInterval(timer);
        if (ws.readyState === ws.OPEN) send("media.audio_chunk", { status: "completed" });
        return;
      }
      const pcm = Buffer.alloc(3200);
      for (let i = 0; i < 1600; i++)
        pcm.writeInt16LE(Math.round(6000 * Math.sin(i * Math.PI / 800) * Math.sin(i * Math.PI / (40 + n))), i * 2);
      send("media.audio_chunk", { status: "pending", sample_rate: 16000, audio_base64: pcm.toString("base64") });
      n++;
    }, 100);
  }
  ws.on("error", () => ws.terminate());
  ws.on("message", (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return ws.close(1007); }
    if (!started) {
      if (msg.type !== "client.action.interaction_start" || !msg.agent_variables?.recipient
        || !msg.agent_variables.message || !msg.initial_language_name) return ws.close(1008);
      started = true;
      send("action.interaction_connected", { interaction_id: "test" });
      send("system.ping", { event_id: 1 });
      speak("Why can’t you do it today?");
    } else if (msg.type === "client.system.pong" && msg.event_id === 1) {
      pong = true;
    } else if (msg.type === "client.media.audio_chunk" && msg.audio_base64 && msg.sample_rate === 16000 && pong) {
      frames++;
      if (frames === 90) send("event.transcription", { role: "user", content: "Monday works for me." });
      if (frames === 155) speak("Fine. Monday it is.");
      if (frames === 250) send("action.interaction_end");
    }
  });
}

// Run it alone to try the app by hand: node scripts/fake-sarvam.mjs, then SARVAM_BASE_URL=http://localhost:4010 npm run dev
if (process.argv[1] === import.meta.filename) fake.listen(4010, () => console.log("Fake Sarvam on http://localhost:4010"));
