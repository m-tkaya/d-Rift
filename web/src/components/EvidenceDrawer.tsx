"use client";

import React, { useEffect, useRef } from "react";
import { X, Film, ShieldCheck } from "lucide-react";
import { ChampAvatar } from "./ChampAvatar";
import { wilsonInterval90 } from "@/lib/brief-engine";
import { t } from "@/lib/i18n";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type {
  DraftModelBundle,
  EvidenceSelection,
  EvidenceSplits,
  FilmRoomQuery,
  Locale,
} from "@/lib/types";

interface EvidenceDrawerProps {
  selection: EvidenceSelection | null;
  model: DraftModelBundle;
  locale: Locale;
  onClose: () => void;
  onOpenFilmRoom?: (q: FilmRoomQuery) => void;
}

function EvidenceRow({ label, k, n }: { label: string; k: number; n: number }) {
  const [lo, hi] = wilsonInterval90(k, n);
  return (
    <tr className="border-b border-white/[0.05] text-[#F6F5F1]">
      <th scope="row" className="py-2 pr-2 text-left text-[12px] font-medium">
        {label}
      </th>
      <td className="py-2 px-2 text-right">
        {k}/{n}
      </td>
      <td className="py-2 px-2 text-right">{n > 0 ? `${Math.round((k / n) * 100)}%` : "—"}</td>
      <td className="py-2 pl-2 text-right text-[#8E8E99]">
        {n > 0 ? `${Math.round(lo * 100)}–${Math.round(hi * 100)}%` : "—"}
      </td>
    </tr>
  );
}

function EvidenceTable({
  k,
  n,
  splits,
  recentPatches,
  locale,
}: {
  k: number;
  n: number;
  splits?: EvidenceSplits;
  recentPatches?: string[];
  locale: Locale;
}) {
  const patchLabel =
    recentPatches && recentPatches.length > 1
      ? `Patches ${recentPatches[0]}–${recentPatches[recentPatches.length - 1]}`
      : `Patch ${recentPatches?.[0] ?? "—"}`;
  return (
    <div className="space-y-2.5">
      <table className="w-full font-mono text-[11.5px] tabular-nums">
        <thead>
          <tr className="border-b border-white/[0.08] text-[10px] uppercase tracking-wider text-[#8E8E99]">
            <th className="py-1.5 pr-2 text-left font-medium">Sample</th>
            <th className="py-1.5 px-2 text-right font-medium">k/n</th>
            <th className="py-1.5 px-2 text-right font-medium">Rate</th>
            <th className="py-1.5 pl-2 text-right font-medium">90% CI</th>
          </tr>
        </thead>
        <tbody>
          <EvidenceRow label="All games" k={k} n={n} />
          {splits?.side && (
            <>
              <EvidenceRow label="Blue side" k={splits.side[0]} n={splits.side[1]} />
              <EvidenceRow label="Red side" k={splits.side[2]} n={splits.side[3]} />
            </>
          )}
          {splits?.period && (
            <>
              <EvidenceRow label={patchLabel} k={splits.period[0]} n={splits.period[1]} />
              <EvidenceRow label="Earlier patches" k={splits.period[2]} n={splits.period[3]} />
            </>
          )}
        </tbody>
      </table>
      {!splits?.side && !splits?.period && (
        <p className="text-[12px] leading-relaxed text-[#8E8E99]">{t(locale, "evidence_empty")}</p>
      )}
    </div>
  );
}

/** Aggregate evidence behind a clicked `k/n`: totals by map side and patch period with 90% Wilson intervals. */
export function EvidenceDrawer({
  selection,
  model,
  locale,
  onClose,
  onOpenFilmRoom,
}: EvidenceDrawerProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(Boolean(selection), dialogRef);

  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, onClose]);

  if (!selection) return null;

  const { secondaryGroup } = selection;

  return (
    <div
      className="fixed inset-0 z-[85] flex justify-end bg-black/65 backdrop-blur-[3px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "evidence_drawer_title")}
    >
      <div
        ref={dialogRef}
        className="flex h-full w-full max-w-[460px] flex-col border-l border-white/10 bg-[#0B0B0F] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            {selection.champion && (
              <ChampAvatar
                name={selection.champion}
                ddKey={model.champions[selection.champion]?.dd_key}
                size="md"
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#38BDF8]">
                <ShieldCheck className="h-3.5 w-3.5" />
                {t(locale, "evidence_drawer_title")}
              </div>
              <h3 className="font-display text-[19px] font-semibold uppercase tracking-wide text-[#F6F5F1] leading-snug break-words">
                {selection.title}
              </h3>
              <p className="text-[12px] text-[#8E8E99]">{selection.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, "close_drawer")}
            className="tactical-btn shrink-0 rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-[#A1A1AA] hover:border-white/25 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-white/[0.06] bg-white/[0.02] px-5 py-2.5 font-mono text-[11px] text-[#A1A1AA] tabular-nums">
          {selection.teamName} · {selection.totalLabel ?? `${selection.totalK}/${selection.totalN} games`}
        </div>

        <div className="drawer-scroll flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <EvidenceTable
            k={selection.totalK}
            n={selection.totalN}
            splits={selection.splits}
            recentPatches={selection.recentPatches}
            locale={locale}
          />

          {secondaryGroup && (
            <div className="space-y-2 border-t border-white/[0.08] pt-4">
              <div className="flex items-center gap-2 min-w-0">
                {secondaryGroup.champion && (
                  <ChampAvatar
                    name={secondaryGroup.champion}
                    ddKey={model.champions[secondaryGroup.champion]?.dd_key}
                    size="xs"
                  />
                )}
                <span className="text-[12.5px] font-semibold text-[#F6F5F1] break-words">
                  Next target · {secondaryGroup.title}
                </span>
              </div>
              <EvidenceTable
                k={secondaryGroup.totalK}
                n={secondaryGroup.totalN}
                splits={secondaryGroup.splits}
                recentPatches={secondaryGroup.recentPatches}
                locale={locale}
              />
            </div>
          )}

          {selection.champion && onOpenFilmRoom && (
            <button
              type="button"
              onClick={() =>
                onOpenFilmRoom({
                  champion: selection.champion,
                  teamId: selection.teamId,
                  teamName: selection.teamName,
                })
              }
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[12px] font-semibold text-[#38BDF8] hover:border-[#38BDF8]/50 cursor-pointer"
            >
              <Film className="h-3.5 w-3.5" />
              Open {selection.champion} in Film Room
            </button>
          )}
        </div>

        <div className="border-t border-white/[0.06] px-5 py-3 font-mono text-[10px] text-[#71717A]">
          GRID match data, aggregates only. Splits with 1-2 games in one part are hidden.
        </div>
      </div>
    </div>
  );
}
