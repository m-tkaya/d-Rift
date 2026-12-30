import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "d-Rift — 2026 LoL Fearless & First-Selection Coaching Studio";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background:
            "radial-gradient(ellipse 70% 70% at 10% 0%, rgba(37, 99, 235, 0.34), transparent 60%), radial-gradient(ellipse 60% 70% at 95% 15%, rgba(220, 38, 38, 0.24), transparent 55%), linear-gradient(145deg, #070A12 0%, #0E1525 55%, #070A12 100%)",
          color: "#F8FAFC",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                background: "linear-gradient(135deg, #2563EB 0%, #38BDF8 100%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 900,
                fontSize: 26,
                color: "#070A12",
              }}
            >
              d
            </div>
            <span style={{ fontSize: 34, fontWeight: 800, letterSpacing: "-0.03em" }}>
              d-Rift
            </span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "8px 18px",
              borderRadius: 999,
              border: "1px solid rgba(56, 189, 248, 0.4)",
              background: "rgba(56, 189, 248, 0.14)",
              color: "#7DD3FC",
              fontSize: 18,
              fontWeight: 700,
            }}
          >
            Cloud9 × JetBrains 2026 · Season 16
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 980 }}>
          <div
            style={{
              fontSize: 58,
              fontWeight: 900,
              lineHeight: 1.06,
              letterSpacing: "-0.035em",
            }}
          >
            60-Second Pro LoL Prep &amp; Bo5 Hard Fearless Studio
          </div>
          <div style={{ fontSize: 25, color: "#CBD5E1", lineHeight: 1.38 }}>
            Decoupled 2026 First Selection, 2D GRID Macro Scouting, Coach Draft DNA, and
            walk-forward ML Draft Intelligence across 1,697 official pro matches.
          </div>
        </div>

        <div style={{ display: "flex", gap: 20 }}>
          {[
            ["57.92%", "2026 Holdout Top-5"],
            ["82.9%", "Ban-Sheet Rerank"],
            ["1,697", "Official GRID Games"],
            ["44 Teams", "LCK · LEC · LCS · LTA"],
          ].map(([val, lbl]) => (
            <div
              key={lbl}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                padding: "16px 20px",
                borderRadius: 16,
                border: "1px solid rgba(148, 163, 184, 0.24)",
                background: "rgba(15, 23, 42, 0.72)",
              }}
            >
              <span style={{ fontSize: 32, fontWeight: 800, color: "#38BDF8" }}>{val}</span>
              <span style={{ fontSize: 15, color: "#94A3B8", marginTop: 4 }}>{lbl}</span>
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size }
  );
}
