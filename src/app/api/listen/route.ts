import { route, upload } from "@/lib/api";
import { transcribe } from "@/lib/sarvam/saaras";

export const POST = route("listen", 240, async (req) => {
  const { file, form } = await upload(req, "audio", 2_000_000);
  return Response.json(await transcribe(file, form.get("live") === "1"));
});
