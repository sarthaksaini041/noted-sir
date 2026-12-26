export type Tone = "polite" | "firm" | "final";
export type Draft = { headline: string; text: string; english: string; fight: number; invented: number };
export type Filtered = { lang: string; fight: number; serious: number; drafts: Record<Tone, Draft> };
export type Decoded = { headline: string; meaning: string; wants: string; watchOut: string; mood: string; needsReply: number };
