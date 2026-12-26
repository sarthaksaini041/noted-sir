import { BadRequest, body, route } from "@/lib/api";
import { signCall } from "@/lib/sarvam/voiceAgents";

export const POST = route("call", async (req) => {
  const input = await body(req);
  if (new URL(req.url).search || Object.keys(input).length !== 1 || input.interaction_type !== "call")
    throw new BadRequest("Start a practice call.");
  const url = await signCall(req.signal);
  if (!url) return Response.json({ error: "Practice calls are off." }, { status: 404 });
  return Response.json({ url }, { headers: { "Cache-Control": "private, no-store" } });
});
