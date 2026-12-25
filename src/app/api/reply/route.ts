import { body, route, text } from "@/lib/api";
import { imagineReply } from "@/lib/sarvam/tokenFactory";

export const POST = route("reply", 40, async (req) => {
  const input = await body(req);
  const reply = await imagineReply(text(input.recipient, "who it is for", 80), text(input.message, "a message", 2000));
  return Response.json({ reply });
});
