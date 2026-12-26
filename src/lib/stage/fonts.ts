// Indic blocks run from Devanagari through Malayalam in groups of 128 code points.
const scripts = ["round", "bangla", "gurmukhi", "gujarati", "odia", "tamil", "telugu", "kannada", "malayalam"];

/** fonts.load requests every matching face in a stack, including eight extra copies
 * of Latin punctuation if we pass the full CSS fallback list. */
export async function letteringFont(text: string, angry: boolean) {
  const style = getComputedStyle(document.body);
  const family = (name: string) => style.getPropertyValue("--" + name).split(",")[0].trim();
  const faces = new Set<string>();
  for (const ch of text) {
    const name = scripts[(ch.charCodeAt(0) - 0x900) >> 7];
    if (name) faces.add(family(name));
  }
  faces.add(family(angry ? "hard" : "round"));
  const stack = [...faces].join(", ") + ", sans-serif";
  await document.fonts.load(`800 80px ${stack}`, text).catch(() => {});
  return stack;
}
