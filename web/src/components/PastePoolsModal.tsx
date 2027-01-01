"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ClipboardPaste, Sparkles, X } from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { ROLES } from "@/lib/draft-engine";
import { roleLabel } from "@/lib/i18n";
import { parsePastedPoolsText, type ParsedPastedPoolItem } from "@/lib/pro-coach";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type { DraftModelBundle, Locale, PlayerProfile, Role } from "@/lib/types";

interface PastePoolsModalProps {
  open: boolean;
  onClose: () => void;
  teamName: string;
  lineup: Record<Role, PlayerProfile>;
  mode: "our_practice" | "opp_scrim";
  model: DraftModelBundle;
  locale: Locale;
  onApply: (items: ParsedPastedPoolItem[]) => void;
}

/**
 * Coach-friendly Paste Pools Modal.
 * Accepts free-form lines ("Loki: Galio, LeBlanc"), tab-separated Excel/Google Sheets rows,
 * or newline champion lists — resolves canonical Riot champion names & dd_key aliases live.
 */
export function PastePoolsModal({
  open,
  onClose,
  teamName,
  lineup,
  mode,
  model,
  locale,
  onApply,
}: PastePoolsModalProps) {
  const [rawText, setRawText] = useState("");
  const [defaultRole, setDefaultRole] = useState<Role>("mid");
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);

  useEffect(() => {
    if (open) setRawText("");
  }, [open, teamName, mode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const parsed = useMemo(() => {
    if (!open || !rawText.trim()) return { items: [] as ParsedPastedPoolItem[], skippedLines: [] as Array<{ line: number; text: string }> };
    return parsePastedPoolsText({
      text: rawText,
      model,
      lineup,
      defaultRole,
    });
  }, [open, rawText, model, lineup, defaultRole]);

  if (!open) return null;

  const sampleSnippet = `${lineup.mid?.player_name ?? "Mid"}: Galio, LeBlanc\n${lineup.bot?.player_name ?? "Bot"}: Jinx, Kai'Sa\n${lineup.top?.player_name ?? "Top"}\tGwen`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Paste Champion Pools for ${teamName}`}
        data-testid="paste-pools-modal"
        className="bento-card w-full max-w-xl rounded-2xl p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E4E7EC] pb-3">
          <div className="space-y-0.5">
            <div className="inline-flex items-center gap-2">
              <ClipboardPaste className="h-4 w-4 text-[#0284C7]" />
              <h2 className="font-display text-[17px] font-extrabold text-[#0B0F17]">
                Paste Champion Pools — {teamName}
              </h2>
            </div>
            <p className="text-[12px] text-[#667085]">
              {mode === "our_practice"
                ? "Paste scrim-ready champions from Excel, Google Sheets, or Discord — live 2,000-series Pool Erosion updates immediately."
                : "Paste opponent scrim / SoloQ reads from Sheets or chat — syncs straight into Prep Brief & Live Draft."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Paste Pools modal"
            className="rounded-lg p-1 text-[#667085] hover:bg-[#F3F5F8] hover:text-[#0B0F17] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Fallback Role Selector (for bare champion lists without player/role labels) */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#667085]">
              Fallback Lane:
            </span>
            {ROLES.map((r) => (
              <button
                key={`paste-role-${r}`}
                type="button"
                aria-pressed={defaultRole === r}
                onClick={() => setDefaultRole(r)}
                className={`rounded-lg border px-2 py-0.5 font-mono text-[12px] font-semibold cursor-pointer ${
                  defaultRole === r
                    ? "border-[#0B0F17] bg-[#0B0F17] text-white"
                    : "border-[#E4E7EC] bg-[#F8F9FA] text-[#344054] hover:border-[#CBD5E1]"
                }`}
              >
                {roleLabel(r, locale)}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setRawText(sampleSnippet)}
            className="inline-flex items-center gap-1 font-mono text-[12px] font-semibold text-[#0284C7] hover:underline cursor-pointer"
          >
            <Sparkles className="h-3 w-3" />
            <span>Insert Example</span>
          </button>
        </div>

        <textarea
          data-testid="paste-pools-textarea"
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          rows={5}
          placeholder={`Paste lines from Sheets, Excel, or chat:\n${sampleSnippet}`}
          className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8F9FA] px-3 py-2.5 font-mono text-[12px] text-[#0B0F17] placeholder:text-[#94A3B8] focus:border-[#0284C7] focus:bg-white focus:outline-none"
        />

        {/* Live Parsed Preview */}
        {parsed.items.length > 0 && (
          <div
            data-testid="paste-pools-preview"
            className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-[12px] font-bold text-[#047857]">
              <span>
                Ready to apply ({parsed.items.length}{" "}
                {parsed.items.length === 1 ? "champion" : "champions"})
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {parsed.items.map((item) => (
                <span
                  key={`${item.role}-${item.champion}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#A7F3D0] bg-white px-2 py-0.5 text-[12px] font-semibold text-[#0B0F17]"
                >
                  <ChampAvatar
                    name={item.champion}
                    ddKey={model.champions[item.champion]?.dd_key}
                    size="xs"
                    className="!h-4 !w-4"
                  />
                  <span>{item.champion}</span>
                  <span className="font-mono text-[12px] text-[#0284C7]">
                    {item.playerName} ({roleLabel(item.role, locale)})
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        {parsed.skippedLines.length > 0 && (
          <div
            data-testid="paste-pools-skipped"
            className="max-h-28 overflow-y-auto rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[12px] text-[#92400E]"
          >
            <div className="font-bold">Not added, no champion matches ({parsed.skippedLines.length}):</div>
            <ul>
              {parsed.skippedLines.map((x, i) => (
                <li key={`${x.line}-${i}`} className="break-words">
                  Line {x.line}: <span className="font-mono">{x.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {rawText.trim().length > 0 && parsed.items.length === 0 && (
          <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-[12px] text-[#BE123C]">
            No recognized LoL champions found yet. Try lines like{" "}
            <code className="font-mono font-bold">{lineup.mid?.player_name ?? "Mid"}: Galio, Orianna</code>.
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1 border-t border-[#E4E7EC]">
          <button
            type="button"
            onClick={onClose}
            className="tactical-btn rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-3.5 py-2 text-[12px] font-semibold text-[#344054] hover:border-[#CBD5E1] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="paste-pools-submit-btn"
            disabled={parsed.items.length === 0}
            onClick={() => {
              onApply(parsed.items);
              setRawText("");
              onClose();
            }}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 py-2 text-[12px] font-bold text-white hover:bg-[#0369A1] disabled:opacity-45 cursor-pointer"
          >
            <Check className="h-3.5 w-3.5" />
            <span>
              Apply {parsed.items.length > 0 ? `${parsed.items.length} ` : ""}Pool
              {parsed.items.length === 1 ? "" : "s"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
