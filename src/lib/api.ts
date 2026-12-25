import "server-only";
import { SarvamError } from "./sarvam/client";

export class BadRequest extends Error {}

/** Best effort: each server instance counts for itself. It stops one visitor from draining the credits. */
const hits = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 10 * 60_000;

function overLimit(key: string, limit: number) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  const entry = hits.get(key);
  if (!entry || entry.resetAt < now) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  return ++entry.count > limit;
}

const say = (error: string, status: number) => Response.json({ error }, { status });

/** Wraps a route with a rate limit and error messages a person can act on. Message content is never logged. */
export function route<C = unknown>(name: string, limit: number, handler: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
    if (overLimit(`${name}:${ip}`, limit)) return say("That's a lot of messages. Try again in a few minutes.", 429);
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
