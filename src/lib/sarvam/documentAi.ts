import { getJson, postForm } from "./client";

type Results = {
  documents: { pages: { blocks: { text: string; reading_order: number }[] }[] }[];
};

/** Document AI reads a chat screenshot, a notice or a letter, in any Indian language or English. */
export const startReading = (file: File) =>
  postForm<{ job_id: string }>("/doc-ai/v1/job/parse", { file, output_format: "md" });

export async function readingResult(jobId: string) {
  const { status } = await getJson<{ status: string }>(`/doc-ai/v1/job/${jobId}/status`);
  if (status === "failed" || status === "rejected") return { status: "failed" as const };
  if (status !== "completed" && status !== "partially_completed") return { status: "reading" as const };
  const r = await getJson<Results>(`/doc-ai/v1/job/${jobId}/results`);
  const text = r.documents
    .flatMap((d) => d.pages)
    .flatMap((p) => [...p.blocks].sort((a, b) => a.reading_order - b.reading_order))
    .map((b) => b.text.replace(/<[^>]+>/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return { status: "done" as const, text };
}
