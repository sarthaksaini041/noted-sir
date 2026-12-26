// Tests every route and every limit against a fake Sarvam. Free to run. Build first: npm run build
import { spawn } from "node:child_process";
import { calls, fake } from "./fake-sarvam.mjs";

const PORT = Number(process.env.TEST_PORT) || 3190;
const BASE = `http://localhost:${PORT}`;
await new Promise((r) => fake.listen(0, r));
const app = spawn("node_modules/.bin/next", ["start", "-p", PORT], {
  env: {
    ...process.env, SARVAM_BASE_URL: `http://localhost:${fake.address().port}`, SARVAM_API_KEY: "fake",
    SARVAM_AGENT_ORG_ID: "org", SARVAM_AGENT_WORKSPACE_ID: "workspace", SARVAM_AGENT_APP_ID: "practice",
    SARVAM_AGENT_API_KEY: "agent-only", SITE_POINTS_PER_DAY: "1500",
  },
  stdio: "ignore",
});
let failed = 0;
const check = (name, ok, shown = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : ` ${JSON.stringify(shown)}`}`);
};
const post = async (path, body, ip, headers = { "sec-fetch-site": "same-origin" }) => {
  const isForm = body instanceof FormData;
  const res = await fetch(`${BASE}/api/${path}`, {
    method: "POST", body: isForm ? body : JSON.stringify(body),
    headers: { ...(isForm ? {} : { "content-type": "application/json" }), "x-real-ip": ip, ...headers },
  });
  return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : (await res.arrayBuffer()).byteLength };
};
const form = (fields) => Object.entries(fields).reduce((f, [k, v]) => (f.append(k, v), f), new FormData());
const file = (type, name) => new File([new Uint8Array(3000)], name, { type });
const count = (all, status) => all.filter((r) => r.status === status).length;

try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(BASE).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const rant = { rant: "Yaar Sunday ko kaun kaam karta hai?", recipient: "my boss" };
  let r = await post("filter", rant, "1.1.1.1");
  check("filter", r.status === 200 && r.body.fight > 0.9 && r.body.drafts.polite.fight < 0.1, r);
  check("keeps the original language for practice", r.body.lang === "hi-IN", r);
  r = await post("score", { ...rant, message: "Please fix it." }, "1.1.1.1");
  check("score", r.status === 200 && r.body.fight < 0.1, r);
  r = await post("translate", { message: "I am not free on Sunday.", isEnglish: true, to: "ta-IN" }, "1.1.1.1");
  check("translate", r.status === 200 && r.body.message, r);
  r = await post("decode", { message: "Noted." }, "1.1.1.1");
  check("decode", r.status === 200 && r.body.meaning, r);
  r = await post("reply", { recipient: "my boss", message: "I am not free." }, "1.1.1.1");
  check("reply", r.status === 200, r);
  r = await post("speak", form({ message: "See you on Monday.", lang: "en-IN" }), "1.1.1.1");
  check("speak", r.status === 200 && r.body > 4000, r);
  r = await post("speak", form({ message: "See you on Monday.", lang: "en-IN", voice: file("audio/wav", "me.wav") }), "1.1.1.1");
  check("speak in my voice", r.status === 200 && r.body > 4000, r);
  r = await post("hear", form({ audio: file("audio/wav", "rant.wav") }), "1.1.1.1");
  check("hear", r.status === 200 && r.body.text, r);
  r = await post("listen", form({ audio: file("audio/wav", "rant.wav"), live: "1" }), "1.1.1.1");
  check("listen", r.status === 200 && r.body.text, r);
  r = await post("read", form({ file: file("image/png", "chat.png") }), "1.1.1.1");
  check("read a screenshot", r.status === 200 && r.body.id, r);
  const read = await fetch(`${BASE}/api/read/${r.body.id}`, { headers: { "sec-fetch-site": "same-origin" } }).then((x) => x.json());
  check("read: result", read.status === "done" && read.text, read);
  r = await post("filter", { rant: " ", recipient: "my boss" }, "1.1.1.2");
  check("rejects an empty rant", r.status === 400, r);

  // Nobody else may use the API, and a refused call must never reach Sarvam
  let before = calls.length;
  r = await post("decode", { message: "Noted." }, "2.1.1.1", {});
  check("refuses scripts", r.status === 403, r);
  r = await post("decode", { message: "Noted." }, "2.1.1.1", { "sec-fetch-site": "cross-site", origin: "https://evil.example" });
  check("refuses other websites", r.status === 403, r);
  r = await post("decode", { message: "Noted." }, "2.1.1.1", { origin: "https://evil.example" });
  check("refuses other origins in old browsers", r.status === 403, r);
  check("refused calls cost nothing", calls.length === before, calls.length - before);
  r = await post("decode", { message: "Noted." }, "2.1.1.1", { origin: BASE });
  check("old browsers on this site still work", r.status === 200, r);

  // The browser cannot supply a different agent, query or API key to the signer.
  before = calls.length;
  const start = { interaction_type: "call" };
  r = await post("call", start, "2.2.1.1", { "sec-fetch-site": "cross-site" });
  check("calls require the same origin", r.status === 403);
  r = await post("call", { ...start, app_id: "other" }, "2.2.1.1");
  check("calls reject app overrides", r.status === 400);
  r = await post("call?version=42", start, "2.2.1.1");
  check("calls reject query overrides", r.status === 400);
  r = await post("call", start, "2.2.1.1");
  check("calls have a separate burst limit", r.status === 429 && calls.length === before);
  const ticket = await fetch(`${BASE}/api/call`, {
    method: "POST", body: JSON.stringify(start),
    headers: { "sec-fetch-site": "same-origin", "x-real-ip": "2.2.1.2", "x-api-key": "ignored" },
  });
  const signed = await ticket.json();
  check("signs only the configured call", ticket.ok && calls.length === before + 1
    && signed.url?.startsWith(`ws://localhost:${fake.address().port}/practice/`));
  check("only a non-cacheable ticket reaches the browser", Object.keys(signed).join() === "url"
    && !signed.url.includes("agent-only") && ticket.headers.get("cache-control")?.includes("no-store"));
  r = await post("call", { interaction_type: "chat" }, "2.2.1.2");
  check("calls reject chat requests", r.status === 400 && calls.length === before + 1);

  // Ten-minute limit, with everything arriving at once. Empty messages count but cost no Sarvam call.
  let all = await Promise.all(Array.from({ length: 30 }, () => post("reply", { message: "" }, "3.1.1.1")));
  check("a burst stops at the route limit", count(all, 400) === 10 && count(all, 429) === 20, all.map((x) => x.status));
  r = await post("reply", { message: "" }, "3.1.1.2");
  check("another visitor is not affected", r.status === 400, r);
  all = [];
  for (let i = 0; i < 12; i++) all.push(await post("reply", { message: "" }, `2001:db8:1:2::${i + 1}`));
  check("one IPv6 block is one visitor", count(all, 429) === 2, all.map((x) => x.status));
  r = await post("reply", { message: "" }, "2001:db8:1:3::1");
  check("the next IPv6 block is somebody else", r.status === 400, r);

  // Daily limits: one visitor first, then the whole site (1500 points in this test)
  all = [];
  for (const [path, times] of [["filter", 15], ["decode", 15], ["hear", 15], ["speak", 15], ["listen", 120], ["score", 100], ["translate", 25]])
    all.push(...(await Promise.all(Array.from({ length: times }, () => post(path, {}, "4.1.1.1")))));
  const daily = all.find((x) => x.status === 429);
  check("one visitor stops at the daily limit", daily?.body.error.includes("today's free rants"), daily);
  let site;
  for (let i = 0; i < 80 && site?.status !== 429; i++) site = await post("filter", {}, `5.1.1.${i}`);
  check("the whole site stops at its daily cap", site.body.error.includes("Too many people"), site);
  before = calls.length;
  await post("filter", rant, "6.1.1.1");
  check("nothing reaches Sarvam after that", calls.length === before);
} finally {
  app.kill();
  fake.close();
}
console.log(failed ? `\n${failed} failed` : "\nAll good, no credits used");
process.exit(failed ? 1 : 0);
