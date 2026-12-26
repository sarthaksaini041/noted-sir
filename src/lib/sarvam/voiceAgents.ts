import "server-only";
import { SarvamError } from "./client";

function settings() {
  const org = process.env.SARVAM_AGENT_ORG_ID?.trim();
  const workspace = process.env.SARVAM_AGENT_WORKSPACE_ID?.trim();
  const app = process.env.SARVAM_AGENT_APP_ID?.trim();
  const key = process.env.SARVAM_AGENT_API_KEY?.trim() || process.env.SARVAM_API_KEY?.trim();
  if (!key || ![org, workspace, app].every((id) => id && /^[a-zA-Z0-9_-]+$/.test(id))) return null;
  const base = process.env.SARVAM_BASE_URL || "https://apps.sarvam.ai";
  const path = `/api/app-runtime/orgs/${org}/workspaces/${workspace}/apps/${app}/url?interaction_type=call`;
  return { key, base, path };
}

/** Pass only this boolean from the server page to the draft actions. */
export const isCallEnabled = () => settings() !== null;

/** Only the single-use ticket goes to the browser. Never retry a signing request. */
export async function signCall(signal: AbortSignal) {
  const config = settings();
  if (!config) return null;
  const { base, path, key } = config;
  const response = await fetch(base + path, {
    headers: { "X-API-Key": key },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw new SarvamError(response.status, "Call unavailable");
  const { url, reference_id } = await response.json();
  if (typeof url !== "string" || !reference_id) throw new Error("Missing call ticket");
  const socket = new URL(url);
  const local = socket.protocol === "ws:" && ["localhost", "127.0.0.1"].includes(socket.hostname)
    && base === `http://${socket.host}`;
  if (!local && socket.protocol !== "wss:") throw new Error("Invalid call ticket");
  return url;
}
