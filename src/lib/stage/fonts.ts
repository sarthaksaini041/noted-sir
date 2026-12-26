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

export type FontSource = { family: string; source: string; weight: string; unicodeRange: string };

/** Worker canvases have their own FontFaceSet. Reuse Next's local URLs and
 * unicode ranges so each phrase loads exactly the same subsets as the page. */
export function stageFonts() {
  const sources: FontSource[] = [];
  for (const sheet of document.styleSheets) {
    if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const style = rule.style;
      const family = style.fontFamily.replace(/["']/g, "");
      if (!/^(Anek|Baloo)/.test(family)) continue;
      const url = style.getPropertyValue("src").match(/url\(["']?([^"')]+)/)?.[1];
      if (url) sources.push({
        family, source: new URL(url, sheet.href || document.baseURI).href,
        weight: style.fontWeight, unicodeRange: style.getPropertyValue("unicode-range"),
      });
    }
  }
  return sources;
}
