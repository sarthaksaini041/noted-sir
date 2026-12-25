import "server-only";
import { spend, type RouteName } from "./limits";
import { SarvamError } from "./sarvam/client";

export class BadRequest extends Error {}

/** Browsers add these headers and scripts on other websites cannot change them, so nobody can build on this API. */
function fromThisSite(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const source = req.headers.get("origin") ?? req.headers.get("referer");
  return !!source && URL.canParse(source) && new URL(source).host === req.headers.get("host");
}
const FULL = {
  route: "That's a lot of messages. Try again in a few minutes.",
  visitor: "You've used today's free rants. Come back tomorrow.",
  site: "Too many people ranted today. Come back tomorrow.",
};

const say = (error: string, status: number) => Response.json({ error }, { status });

/** Wraps a route with limits and error messages a person can act on. Message content is never logged. */
export function route<C = unknown>(name: RouteName, handler: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    if (!fromThisSite(req)) return say("Use this on the website.", 403);
    // Vercel sets this header itself, a visitor cannot fake it.
    const address = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
    const full = await spend(name, address);
    if (full) return say(FULL[full], 429);
    try {
      return await handler(req, ctx);
    } catch (error) {
      if (error instanceof BadRequest) return say(error.message, 400);
      const status = error instanceof SarvamError ? error.status : 0;
      console.error(`${name} failed`, status || (error instanceof Error ? error.name : "unknown"));
      if (status === 401 || status === 403) return say("The Sarvam key is missing or wrong on this server.", 503);
      if (status === 429) return say("Sarvam is busy right now. Try again in a minute.", 503);
      if (status === 402) return say("The demo has run out of Sarvam credits.", 503);
      return say("That didn't work. Try again.", 502);
    }
  };
}

export async function body(req: Request) {
  const value = await req.json().catch(() => null);
  if (!value || typeof value !== "object") throw new BadRequest("Send JSON.");
  return value as Record<string, unknown>;
}

export function text(value: unknown, name: string, max: number) {
  if (typeof value !== "string" || !value.trim()) throw new BadRequest(`Add ${name} first.`);
  if (value.length > max) throw new BadRequest(`Keep ${name} under ${max} characters.`);
  return value.trim();
}

export async function upload(req: Request, field: string, maxBytes: number) {
  const form = await req.formData().catch(() => null);
  const file = form?.get(field);
  if (!form || !(file instanceof File) || !file.size) throw new BadRequest("Add a file first.");
  if (file.size > maxBytes) throw new BadRequest("That file is too big.");
  return { form, file };
}
