import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import type { Metadata, Viewport } from "next";
import {
  Anek_Latin,
  Baloo_2,
  Baloo_Bhai_2,
  Baloo_Bhaina_2,
  Baloo_Chettan_2,
  Baloo_Da_2,
  Baloo_Paaji_2,
  Baloo_Tamma_2,
  Baloo_Tammudu_2,
  Baloo_Thambi_2,
  Funnel_Display,
} from "next/font/google";
import "./globals.css";

const ui = Funnel_Display({ subsets: ["latin"], variable: "--ui" });
const hard = Anek_Latin({ subsets: ["latin"], weight: "800", variable: "--hard" });
// Baloo is drawn for every script the app speaks. Browsers download only the scripts on the page.
const round = Baloo_2({ subsets: ["latin"], variable: "--round" });
const bangla = Baloo_Da_2({ subsets: ["bengali"], variable: "--bangla", preload: false });
const gujarati = Baloo_Bhai_2({ subsets: ["gujarati"], variable: "--gujarati", preload: false });
const gurmukhi = Baloo_Paaji_2({ subsets: ["gurmukhi"], variable: "--gurmukhi", preload: false });
const kannada = Baloo_Tamma_2({ subsets: ["kannada"], variable: "--kannada", preload: false });
const malayalam = Baloo_Chettan_2({ subsets: ["malayalam"], variable: "--malayalam", preload: false });
const odia = Baloo_Bhaina_2({ subsets: ["oriya"], variable: "--odia", preload: false });
const tamil = Baloo_Thambi_2({ subsets: ["tamil"], variable: "--tamil", preload: false });
const telugu = Baloo_Tammudu_2({ subsets: ["telugu"], variable: "--telugu", preload: false });
const fonts = [ui, hard, round, bangla, gujarati, gurmukhi, kannada, malayalam, odia, tamil, telugu];

const description =
  "Rant in any of 11 languages. Noted, Sir turns it into a message you can really send, and tells you the chance that it starts a fight.";

export const metadata: Metadata = {
  title: "Noted, Sir: say it, then send it nicely",
  description,
  // Vercel sets this, so link previews find the picture.
  metadataBase: new URL(
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000",
  ),
  twitter: { card: "summary_large_image" },
  openGraph: { title: "Noted, Sir", description, type: "website" },
};
export const viewport: Viewport = { themeColor: "#ff290a", interactiveWidget: "resizes-content" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={fonts.map((f) => f.variable).join(" ")}>
      <body>
        {children}
        {/* Page views and loading speed only. Nothing people say or type is sent. */}
        {process.env.VERCEL && (
          <>
            <Analytics />
            <SpeedInsights />
          </>
        )}
      </body>
    </html>
  );
}
