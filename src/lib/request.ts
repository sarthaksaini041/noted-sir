export async function request<T>(path: string, payload?: object | FormData): Promise<T> {
  const isForm = payload instanceof FormData;
  const res = await fetch(`/api/${path}`, {
    method: payload ? "POST" : "GET",
    headers: payload && !isForm ? { "content-type": "application/json" } : undefined,
    body: isForm ? payload : payload && JSON.stringify(payload),
  }).catch(() => {
    throw new Error("You seem to be offline. Try again.");
  });
  if (!res.ok) {
    const answer = await res.json().catch(() => null);
    throw new Error(answer?.error ?? "That didn't work. Try again.");
  }
  return res.headers.get("content-type")?.includes("json") ? res.json() : ((await res.blob()) as T);
}

export const formOf = (fields: Record<string, string | Blob | undefined>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) if (value) form.append(name, value);
  return form;
};

export const problem = (error: unknown) => (error instanceof Error ? error.message : "That didn't work. Try again.");
