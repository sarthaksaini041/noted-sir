// Runs every route against the real Sarvam APIs and SPENDS CREDITS. For everyday testing use: npm test
// Start the app first, then: npm run check:api -- --live. Set BASE to test a deployed copy.
if (!process.argv.includes("--live")) {
  console.log("This calls the real models and costs credits. Add -- --live if you mean it, or use: npm test");
  process.exit(1);
}
const BASE = process.env.BASE ?? "http://localhost:3000";
const verbose = process.argv.includes("-v");
let failed = 0;

async function check(name, run) {
  const start = Date.now();
  try {
    const shown = await run();
    console.log(`ok    ${name} (${Date.now() - start} ms)`);
    if (verbose && shown) console.log("     ", JSON.stringify(shown, null, 2).replaceAll("\n", "\n      "));
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
}
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};
async function call(path, init, expected = 200) {
  const res = await fetch(`${BASE}/api/${path}`, { ...init, headers: { ...init.headers, origin: BASE } });
  if (res.status !== expected) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.headers.get("content-type")?.includes("json") ? res.json() : Buffer.from(await res.arrayBuffer());
}
const json = (path, body, expected) =>
  call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, expected);
const form = (path, fields, expected) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.append(k, v);
  return call(path, { method: "POST", body: data }, expected);
};

const rants = [
  ["Hinglish, boss", "my boss", "chat", "Yaar yeh boss pagal hai kya? Sunday ko kaun kaam karta hai? Main nahi karne wala yeh presentation, Monday ko dekhunga."],
  ["English, landlord", "my landlord", "chat", "Three weeks! Three weeks this tap has been leaking and this useless man says kal kal kal. Fix it by Friday or I'm cutting the plumber's money from the rent."],
  ["Hindi, friend", "a friend who owes me money", "chat", "भाई तूने पाँच हज़ार लिए थे अक्टूबर में, अब फ़ोन भी नहीं उठाता। शर्म कर और पैसे वापस दे।"],
  ["Tamil, client", "my client", "email", "மூணு தடவை design மாத்திட்டேன், இன்னும் பணம் வரல. இனிமே பணம் வந்தா தான் வேலை செய்வேன்."],
];

await Promise.all([
  ...rants.map(([name, recipient, channel, rant]) =>
    check(`filter: ${name}`, async () => {
      const r = await json("filter", { rant, recipient, channel });
      const { polite, firm, final } = r.drafts;
      assert(r.fight > 0.55, `the rant only scores ${r.fight}`);
      // A plain refusal or request should be calm. "No work until I am paid" can annoy a client however it is worded.
      const limit = name.startsWith("Tamil") ? r.fight - 0.1 : 0.4;
      assert(polite.fight < limit, `polite still scores ${polite.fight} (rant ${r.fight})`);
      assert(Math.max(polite.invented, firm.invented) < 0.8, "a draft invents something");
      if (name.startsWith("English")) assert(!/namaste|hafte|aap /i.test(polite.text), "English rant, Hinglish draft");
      if (name.startsWith("Tamil")) assert(/[\u0B80-\u0BFF]/.test(polite.text), "Tamil rant, no Tamil script");
      for (const d of [polite, firm, final]) assert(/^[\x00-\x7F\u2018-\u201D\u20B9]+$/.test(d.english), "english is not English");
      for (const d of [polite, firm, final]) assert(d.headline.split(/\s+/).length <= 7, `headline is too long: ${d.headline}`);
      assert(new Set([polite.text, firm.text, final.text]).size === 3, "drafts are identical");
      return r;
    }),
  ),
  check("score: catches an invented promise", async () => {
    const r = await json("score", {
      recipient: "my boss",
      rant: rants[0][3],
      message: "Sir, I will send the full deck by 9 AM on Monday and also work next Saturday.",
    });
    assert(r.invented > 0.6, `invented is only ${r.invented}`);
    return r;
  }),
  ...["hi-IN", "bn-IN", "gu-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"].map((to) =>
    check(`translate and speak: ${to}`, async () => {
      const r = await json("translate", { message: "I am not available on Sunday. I will look at it on Monday.", isEnglish: true, to });
      assert(r.message && r.back, "empty translation");
      const audio = await form("speak", { message: r.message, lang: to });
      assert(audio.length > 4000, "audio is too short");
      return r;
    }),
  ),
  check("translate: Hinglish to Kannada", () =>
    json("translate", { message: "Sir, Sunday ko main available nahi hoon.", isEnglish: false, to: "kn-IN" })),
  check("translate: keeps who said what", async () => {
    const message = "Hi, this tap has been leaking for three weeks and you keep saying tomorrow. Could you please fix it by Friday?";
    const all = await Promise.all(["ta-IN", "hi-IN", "kn-IN", "bn-IN"].map((to) => json("translate", { message, isEnglish: true, to })));
    assert(all.every((r) => r.same > 0.5), `meaning changed: ${JSON.stringify(all.filter((r) => r.same <= 0.5))}`);
    return all;
  }),
  check("reply", () => json("reply", { recipient: "my boss", message: "Sir, Sunday ko main available nahi hoon. Monday ko dekhunga." })),
  ...[
    ["Per my last email, kindly revert by EOD. Let's take the rest offline.", /cold|annoyed|impatient/],
    ["Bhai kal pakka de dunga paise, tension mat le", /./],
    ["Happy birthday bro! party kab?", /friendly/],
    ["Beta, tum busy ho, koi baat nahi. Hum toh aise hi hain.", /hurt|annoyed|cold/],
    ["Noted.", /cold|annoyed/],
    ["Boss\nPer my last message, kindly revert by EOD.\nBoss\nLet us take this offline.", /cold|annoyed|impatient|dodging/, "English"],
    ["Naan already sollitten, inime panam vandha dhaan velai seiven", /./],
  ].map(([message, mood, language]) =>
    check(`decode: ${message.slice(0, 28).replaceAll("\n", " ")}`, async () => {
      const r = await json("decode", { message });
      assert(r.meaning && r.headline, "no meaning");
      if (language) assert(/\b(they|you|the)\b/i.test(r.meaning), `not in English: ${r.meaning}`);
      assert(mood.test(r.mood), `mood is ${r.mood}`);
      return r;
    }),
  ),
  check("speech round trip: speak, dictate, voice note, own voice", async () => {
    const audio = await form("speak", { message: "Sir, Sunday ko main available nahi hoon. Presentation Monday ko dekhunga." });
    const clip = () => new File([audio], "clip.mp3", { type: "audio/mpeg" });
    const [heard, note, mine] = await Promise.all([
      form("hear", { audio: clip() }),
      form("listen", { audio: clip() }),
      form("speak", { message: "Good morning. See you on Monday.", lang: "en-IN", voice: clip() }),
    ]);
    assert(/sunday/i.test(heard.text), `dictate heard: ${heard.text}`);
    assert(/sunday/i.test(note.text), `saaras heard: ${note.text}`);
    assert(mine.length > 4000, "cloned audio is too short");
    return { heard, note };
  }),
  check("rejects an empty rant", () => json("filter", { rant: " ", recipient: "my boss" }, 400)),
  check("rejects an unknown language", () => json("translate", { message: "hi", to: "xx" }, 400)),
]);

console.log(failed ? `\n${failed} failed` : "\nAll good");
process.exit(failed ? 1 : 0);
