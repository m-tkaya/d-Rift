import type { Metadata, Viewport } from "next";
import "./globals.css";

const GOOGLE_FONTS_STYLESHEET =
  "https://fonts.googleapis.com/css2?family=Archivo:wght@600;700;800;900&family=JetBrains+Mono:wght@500;600;700&family=Schibsted+Grotesk:wght@400;500;600;700;800&display=swap";

export const metadata: Metadata = {
  title: "d-Rift — 2026 LoL Fearless & First-Selection Coaching Studio",
  description:
    "Pro League of Legends Macro Scouting, Coach Draft DNA, 2026 First-Selection & Hard Fearless Draft Simulator built on 1,697 official GRID matches.",
};

export const viewport: Viewport = {
  themeColor: "#0E1014",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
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
