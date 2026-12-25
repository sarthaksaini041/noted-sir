import { BadRequest, route, upload } from "@/lib/api";
import { dictateRant } from "@/lib/sarvam/dictate";

export const POST = route("hear", 40, async (req) => {
  const { file } = await upload(req, "audio", 2_000_000);
  const heard = await dictateRant(file);
  if (!heard.text) throw new BadRequest("I couldn't hear any words. Try again, a bit closer to the mic.");
  return Response.json(heard);
});
