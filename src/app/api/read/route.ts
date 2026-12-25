import { BadRequest, route, upload } from "@/lib/api";
import { startReading } from "@/lib/sarvam/documentAi";

const TYPES = ["image/png", "image/jpeg", "application/pdf"];

export const POST = route("read", 15, async (req) => {
  const { file } = await upload(req, "file", 4_000_000);
  if (!TYPES.includes(file.type)) throw new BadRequest("Use a PNG, a JPG or a PDF.");
  const job = await startReading(file);
  return Response.json({ id: job.job_id });
});
