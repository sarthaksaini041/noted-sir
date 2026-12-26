import { connection } from "next/server";
import { App } from "@/components/App";
import { isCallEnabled } from "@/lib/sarvam/voiceAgents";

export default async function Page() {
  await connection();
  return <App callEnabled={isCallEnabled()} />;
}
