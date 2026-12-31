import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";

export const runtime = "nodejs";
export const alt = "d-Rift — 2026 LoL Fearless & First-Selection Coaching Studio";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

function loadOgFont(filename: string): ArrayBuffer {
  const buf = fs.readFileSync(path.join(process.cwd(), "src", "app", "og-fonts", filename));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

export default function OpenGraphImage() {
  const archivoExtraBold = loadOgFont("Archivo-800.ttf");
  const schibstedRegular = loadOgFont("SchibstedGrotesk-400.ttf");
  const schibstedSemiBold = loadOgFont("SchibstedGrotesk-600.ttf");

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "54px 64px",
          background:
            "radial-gradient(ellipse 68% 68% at 6% 0%, rgba(29, 78, 216, 0.34), transparent 60%), radial-gradient(ellipse 62% 68% at 96% 12%, rgba(220, 38, 38, 0.24), transparent 56%), linear-gradient(155deg, #0E1014 0%, #141925 52%, #0A0D14 100%)",
          color: "#F8FAFC",
          fontFamily: "Schibsted Grotesk, sans-serif",
        }}
      >
        {/* Top Row: Split-Diamond Rift Monolith + Competition Pill */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <svg
              width="52"
              height="52"
              viewBox="0 0 64 64"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <polygon points="32,4 45.2,20.5 22.8,48.5 9.6,32" fill="#FFFFFF" />
              <polygon points="48.8,25 54.4,32 32,60 26.4,53" fill="#FFFFFF" />
              <polygon points="32,4 28.4,11.6 15.6,27.8 9.6,32" fill="#2563EB" />
              <polygon points="54.4,32 48.4,36.2 35.6,52.4 32,60" fill="#DC2626" />
            </svg>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span
                style={{
                  fontFamily: "Archivo, sans-serif",
                  fontSize: 38,
                  fontWeight: 800,
                  letterSpacing: "-0.03em",
                  lineHeight: 1,
                }}
              >
                d-Rift
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#94A3B8",
                  marginTop: 5,
                  letterSpacing: "0.08em",
                }}
              >
                CLOUD9 EDITORIAL STUDIO · HARD FEARLESS INTELLIGENCE
              </span>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "9px 20px",
              borderRadius: 999,
              border: "1px solid rgba(56, 189, 248, 0.4)",
              background: "rgba(29, 78, 216, 0.18)",
              color: "#93C5FD",
              fontSize: 18,
              fontWeight: 600,
            }}
          >
            Cloud9 × JetBrains 2026 · Season 16
          </div>
        </div>

        {/* Center Hero */}
        <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 1050 }}>
          <div
            style={{
              fontFamily: "Archivo, sans-serif",
              fontSize: 54,
              fontWeight: 800,
              lineHeight: 1.06,
              letterSpacing: "-0.03em",
            }}
          >
            60-Second Pro LoL Prep &amp; Hard Fearless Bo1–Bo5 Studio
          </div>
          <div style={{ fontSize: 23, fontWeight: 400, color: "#CBD5E1", lineHeight: 1.38 }}>
            Decoupled 2026 First Selection, 2D GRID Macro Scouting, 3-Way Exact ML Parity
            (Python · TS · MCP) &amp; Offline Kotlin IDE Plugin across 1,697 official pro matches.
          </div>
        </div>

        {/* Bottom 4 Proof Telemetry Tiles */}
        <div style={{ display: "flex", gap: 18 }}>
          {[
            ["58.57%", "2026 Holdout Top-5", "#34D399"],
            ["83.4%", "Ban-Sheet Rerank", "#38BDF8"],
            ["1,697", "Official GRID Games", "#F8FAFC"],
            ["44 Teams", "LCK · LEC · LCS · LTA", "#F8FAFC"],
          ].map(([val, lbl, accent]) => (
            <div
              key={lbl}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                padding: "16px 20px",
                borderRadius: 16,
                border: "1px solid rgba(148, 163, 184, 0.22)",
                background: "rgba(15, 20, 32, 0.86)",
              }}
            >
              <span
                style={{
                  fontFamily: "Archivo, sans-serif",
                  fontSize: 36,
                  fontWeight: 800,
                  color: accent,
                  letterSpacing: "-0.02em",
                }}
              >
                {val}
              </span>
              <span style={{ fontSize: 15, color: "#94A3B8", marginTop: 5, fontWeight: 600 }}>
                {lbl}
              </span>
            </div>
          ))}
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Archivo", data: archivoExtraBold, weight: 800, style: "normal" },
        { name: "Schibsted Grotesk", data: schibstedRegular, weight: 400, style: "normal" },
        { name: "Schibsted Grotesk", data: schibstedSemiBold, weight: 600, style: "normal" },
      ],
    }
  );
}
