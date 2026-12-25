import { BadRequest, route } from "@/lib/api";
import { readingResult } from "@/lib/sarvam/documentAi";

export const GET = route<{ params: Promise<{ id: string }> }>("read-status", 300, async (_req, ctx) => {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequest("Unknown file.");
  return Response.json(await readingResult(id));
});
