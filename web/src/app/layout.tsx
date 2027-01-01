import type { Metadata, Viewport } from "next";
import { EARLY_CLICK_SCRIPT } from "@/lib/early-clicks";
import "./globals.css";

const GOOGLE_FONTS_STYLESHEET =
  "https://fonts.googleapis.com/css2?family=Archivo:wght@600;700;800;900&family=Schibsted+Grotesk:wght@400;500;600;700;800&display=swap";

export const metadata: Metadata = {
  metadataBase: new URL("https://d-rift.vercel.app"),
  title: "d-Rift — 2026 LoL Fearless & First-Selection Coaching Studio",
  description:
    "Pro League of Legends Macro Scouting, Coach Draft DNA, 2026 First-Selection & Hard Fearless Draft Simulator built on 1,697 official GRID matches.",
  openGraph: {
    title: "d-Rift — 2026 LoL Fearless & First-Selection Coaching Studio",
    description:
      "60-second pro LoL matchup prep, Bo1/Bo3/Bo5 Hard Fearless Studio, 58.57% Top-5 ML Draft Engine & 2D GRID Macro Scouting across 1,697 pro games.",
    url: "https://d-rift.vercel.app",
    siteName: "d-Rift",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "d-Rift — 2026 LoL Fearless & First-Selection Coaching Studio",
    description:
      "60-second pro LoL matchup prep, Bo1/Bo3/Bo5 Hard Fearless Studio, 58.57% Top-5 ML Draft Engine & 2D GRID Macro Scouting across 1,697 pro games.",
  },
};

export const viewport: Viewport = {
  themeColor: "#0E1014",
};

const PRE_PAINT_THEME_SCRIPT = `(function(){try{var d=document.documentElement;var t=window.localStorage.getItem("drift_theme_v1");if(t==="dark"){d.dataset.theme="dark";d.classList.add("theme-switching");}if(window.localStorage.getItem("drift_tour_seen_v6")){d.dataset.tourSeen="1";}}catch(e){}})();`;

/**
 * The static page always holds Prep. A link to another screen (?ws=draft) used to show Prep first, and a
 * click in that gap hit the wrong screen. Keep the content hidden until the app has opened the linked one.
 * The timer shows the page anyway if the app never starts.
 */
const PENDING_WORKSPACE_SCRIPT = `(function(){try{var ws=new URLSearchParams(location.search).get("ws");if(ws&&ws!=="prep"&&ws!=="home"){var d=document.documentElement;d.dataset.wsPending="1";setTimeout(function(){delete d.dataset.wsPending;},8000);}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PRE_PAINT_THEME_SCRIPT + PENDING_WORKSPACE_SCRIPT + EARLY_CLICK_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link rel="stylesheet" href={GOOGLE_FONTS_STYLESHEET} />
      </head>
      <body>{children}</body>
    </html>
  );
}
