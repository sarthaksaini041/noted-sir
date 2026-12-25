import "server-only";

/** Tests point this at a fake server, so they cost nothing. */
const BASE = process.env.SARVAM_BASE_URL || "https://api.sarvam.ai";

export class SarvamError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request(path: string, init: RequestInit, timeoutMs: number) {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new SarvamError(401, "SARVAM_API_KEY is not set");
  const send = () =>
    fetch(BASE + path, {
      ...init,
      headers: { ...init.headers, "api-subscription-key": key },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  // One retry when the connection itself fails. A slow or refused request is not sent twice.
  const res = await send().catch((error) => {
    if (error instanceof TypeError) return send();
    throw error;
  });
  if (!res.ok) throw new SarvamError(res.status, (await res.text()).slice(0, 500));
  return res.json();
}

export const postJson = <T>(path: string, body: unknown, timeoutMs = 20_000): Promise<T> =>
  request(
    path,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    timeoutMs,
  );

export function postForm<T>(path: string, fields: Record<string, string | File>, timeoutMs = 30_000): Promise<T> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return request(path, { method: "POST", body: form }, timeoutMs);
}

export const getJson = <T>(path: string, timeoutMs = 15_000): Promise<T> => request(path, { method: "GET" }, timeoutMs);
