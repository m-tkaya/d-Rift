"use client";

import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const showDetail = process.env.NODE_ENV !== "production" && Boolean(error?.message);
  return (
    <div
      className="min-h-screen flex items-center justify-center p-6"
      style={{ backgroundColor: "var(--bg-canvas, #F4F5F7)", color: "var(--ink-primary, #0F172A)" }}
    >
      <div
        className="max-w-md w-full rounded-2xl border p-6 shadow-[0_8px_24px_-12px_rgba(14,16,20,0.18)] space-y-4"
        style={{
          backgroundColor: "var(--bg-surface, #FFFFFF)",
          borderColor: "var(--border-subtle, #E2E5EC)",
        }}
      >
        <div className="flex items-center gap-2.5 text-[#DC2626]">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <h1 className="font-broadcast text-[20px] font-extrabold uppercase tracking-tight">
            Workspace Recovery
          </h1>
        </div>
        <p
          className="text-[13px] leading-relaxed"
          style={{ color: "var(--ink-secondary, #334155)" }}
        >
          An unexpected rendering error interrupted the coaching workspace. Your local scrim notes
          and stage rules remain safe in browser storage.
        </p>
        {showDetail && (
          <div
            className="rounded-lg border px-3 py-2 font-mono text-[11px] break-words"
            style={{
              backgroundColor: "var(--bg-raised, #F8F9FB)",
              borderColor: "var(--border-subtle, #E2E5EC)",
              color: "var(--ink-muted, #64748B)",
            }}
          >
            {error.message}
          </div>
        )}
        <button
          type="button"
          onClick={() => reset()}
          className="tactical-btn inline-flex items-center gap-2 rounded-lg bg-[#0E1014] px-4 py-2 text-[12px] font-bold text-white hover:bg-[#1F242E] cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reload Workspace</span>
        </button>
      </div>
    </div>
  );
}
