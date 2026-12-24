"use client";

import React, { memo, useMemo } from "react";
import {
  ArrowRight,
  BookmarkPlus,
  GitBranch,
  GitCompare,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import {
  compareDraftBranches,
  shortTeamLabel,
  type DraftBranchId,
  type DraftBranchSnapshot,
} from "@/lib/pro-coach";
import { t } from "@/lib/i18n";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale,
  MapSide,
  TeamDossier,
} from "@/lib/types";

const BRANCH_IDS: readonly DraftBranchId[] = ["A", "B", "C"];

interface LiveBoardSummary {
  name: string;
  filledCount: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  actions: string[];
  ourPicks: string[];
  oppPicks: string[];
  projectedProb: number;
  netDraftEdgePct: number;
  ourAxesWon: number;
  oppAxesWon: number;
}

interface ScenarioBranchDrawerProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  branches: Partial<Record<DraftBranchId, DraftBranchSnapshot>>;
  branchNames: Record<DraftBranchId, string>;
  onChangeBranchName: (id: DraftBranchId, name: string) => void;
  onSaveBranch: (id: DraftBranchId) => void;
  onLoadBranch: (id: DraftBranchId) => void;
  onDeleteBranch: (id: DraftBranchId) => void;
  compareLeft: DraftBranchId | "live";
  compareRight: DraftBranchId | "live";
  onChangeCompareLeft: (id: DraftBranchId | "live") => void;
  onChangeCompareRight: (id: DraftBranchId | "live") => void;
  liveBoard: LiveBoardSummary;
  schedule: DraftTurnSlot[];
  onClose: () => void;
  model: DraftModelBundle;
  locale: Locale;
}

function fmtSignedPp(v: number, isTr: boolean): string {
  const unit = isTr ? "p" : "pp";
  if (Math.abs(v) < 0.05) return `0.0${unit}`;
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}${unit}`;
}

export const ScenarioBranchDrawer = memo(function ScenarioBranchDrawer({
  ourTeam,
  oppTeam,
  branches,
  branchNames,
  onChangeBranchName,
  onSaveBranch,
  onLoadBranch,
  onDeleteBranch,
  compareLeft,
  compareRight,
  onChangeCompareLeft,
  onChangeCompareRight,
  liveBoard,
  schedule,
  onClose,
  model,
  locale,
}: ScenarioBranchDrawerProps) {
  const isTr = locale === "tr";
  const ourShort = shortTeamLabel(ourTeam, oppTeam, isTr ? "Biz" : "Us");
  const oppShort = shortTeamLabel(oppTeam, ourTeam, isTr ? "Rakip" : "Opp");

  const defaultBranchLabel = (id: DraftBranchId) => (isTr ? `Dal ${id}` : `Branch ${id}`);
  const displayBranchLabel = (id: DraftBranchId) =>
    branchNames[id]?.trim() || branches[id]?.name?.trim() || defaultBranchLabel(id);
  const trSaveDative = (id: DraftBranchId) =>
    id === "A" ? "Dal A'ya" : id === "B" ? "Dal B'ye" : "Dal C'ye";

  const placeholders: Record<DraftBranchId, string> = isTr
    ? {
        A: "Örn: Ana Plan (Mavi FP)",
        B: "Örn: Ryze Banlıysa",
        C: "Örn: Kırmızı Counter",
      }
    : {
        A: "e.g., Main Plan (Blue FP)",
        B: "e.g., If Ryze Banned",
        C: "e.g., Red Counter Line",
      };

  const savedIds = BRANCH_IDS.filter((id) => Boolean(branches[id]));

  // Keep diff targets valid even if a previously compared branch was deleted
  const effectiveLeftKey: DraftBranchId | "live" =
    compareLeft === "live" || branches[compareLeft] ? compareLeft : savedIds[0] ?? "live";
  const effectiveRightKey: DraftBranchId | "live" =
    (compareRight === "live" || branches[compareRight]) && compareRight !== effectiveLeftKey
      ? compareRight
      : effectiveLeftKey === "live"
        ? savedIds[0] ?? "live"
        : "live";

  const leftData = useMemo<LiveBoardSummary | null>(() => {
    if (effectiveLeftKey === "live") return liveBoard;
    const snap = branches[effectiveLeftKey];
    if (!snap) return null;
    const label =
      branchNames[effectiveLeftKey]?.trim() ||
      snap.name?.trim() ||
      (isTr ? `Dal ${effectiveLeftKey}` : `Branch ${effectiveLeftKey}`);
    return {
      name: label,
      filledCount: snap.filledCount,
      ourMapSide: snap.ourMapSide,
      ourIsFirstPick: snap.ourIsFirstPick,
      actions: snap.actions,
      ourPicks: snap.ourPicks,
      oppPicks: snap.oppPicks,
      projectedProb: snap.projectedProb,
      netDraftEdgePct: snap.netDraftEdgePct,
      ourAxesWon: snap.ourAxesWon,
      oppAxesWon: snap.oppAxesWon,
    };
  }, [effectiveLeftKey, liveBoard, branches, branchNames, isTr]);

  const rightData = useMemo<LiveBoardSummary | null>(() => {
    if (effectiveRightKey === "live") return liveBoard;
    const snap = branches[effectiveRightKey];
    if (!snap) return null;
    const label =
      branchNames[effectiveRightKey]?.trim() ||
      snap.name?.trim() ||
      (isTr ? `Dal ${effectiveRightKey}` : `Branch ${effectiveRightKey}`);
    return {
      name: label,
      filledCount: snap.filledCount,
      ourMapSide: snap.ourMapSide,
      ourIsFirstPick: snap.ourIsFirstPick,
      actions: snap.actions,
      ourPicks: snap.ourPicks,
      oppPicks: snap.oppPicks,
      projectedProb: snap.projectedProb,
      netDraftEdgePct: snap.netDraftEdgePct,
      ourAxesWon: snap.ourAxesWon,
      oppAxesWon: snap.oppAxesWon,
    };
  }, [effectiveRightKey, liveBoard, branches, branchNames, isTr]);

  const comparison = useMemo(() => {
    if (!leftData || !rightData || effectiveLeftKey === effectiveRightKey) return null;
    return compareDraftBranches({
      branchA: leftData,
      branchB: rightData,
      schedule,
      locale,
    });
  }, [leftData, rightData, effectiveLeftKey, effectiveRightKey, schedule, locale]);

  const compareChoices: Array<{ key: DraftBranchId | "live"; label: string }> = [
    ...savedIds.map((id) => ({
      key: id,
      label: displayBranchLabel(id),
    })),
    { key: "live", label: isTr ? "Canlı Tahta" : "Live Board" },
  ];

  const sideOrderTag = (side: MapSide, fp: boolean) => {
    const s = side === "blue" ? (isTr ? "M" : "B") : isTr ? "K" : "R";
    return `${s}/${fp ? "FP" : "SP"}`;
  };

  return (
    <section
      aria-label={t(locale, "branches_title")}
      className="bento-card rounded-[24px] border-[#38BDF8]/30 p-4 space-y-3.5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-[#38BDF8] shrink-0" />
            <h2 className="font-display text-[14.5px] font-bold text-white">
              {t(locale, "branches_title")}
            </h2>
            <span className="rounded-full bg-[#38BDF8]/15 border border-[#38BDF8]/30 px-2 py-0.5 font-mono text-[10px] font-bold text-[#7DD3FC] tabular-nums">
              {savedIds.length}/3
            </span>
          </div>
          <p className="text-[11.5px] text-[#94A3B8]">{t(locale, "branches_sub")}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={isTr ? "Senaryo panelini kapat" : "Close scenario branches"}
          className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/[0.08] hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 3 Branch Cards (A / B / C) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {BRANCH_IDS.map((id) => {
          const snap = branches[id];
          const inputVal = branchNames[id] ?? "";
          return (
            <div
              key={id}
              className={`rounded-2xl border p-3 space-y-2.5 transition-colors ${
                snap
                  ? "border-[#38BDF8]/30 bg-[#0B1426]/90"
                  : "border-white/[0.08] bg-white/[0.02]"
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-bold ${
                    snap
                      ? "bg-[#38BDF8]/22 text-[#7DD3FC] border border-[#38BDF8]/40"
                      : "bg-white/[0.07] text-[#94A3B8]"
                  }`}
                >
                  {id}
                </span>
                <input
                  type="text"
                  value={inputVal}
                  onChange={(e) => onChangeBranchName(id, e.target.value)}
                  maxLength={32}
                  aria-label={
                    isTr ? `Dal ${id} senaryo adı` : `Branch ${id} scenario label`
                  }
                  placeholder={placeholders[id]}
                  className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-black/35 px-2 py-1 text-[11.5px] font-medium text-white placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                />
                {snap && (
                  <button
                    type="button"
                    onClick={() => onDeleteBranch(id)}
                    aria-label={isTr ? `Dal ${id} senaryosunu sil` : `Delete Branch ${id}`}
                    className="shrink-0 rounded-md p-1 text-[#64748B] hover:text-[#FB7185] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {snap ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono text-[10.5px] tabular-nums">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-white font-semibold">
                        {snap.filledCount}/20
                      </span>
                      <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[#CBD5E1]">
                        {sideOrderTag(snap.ourMapSide, snap.ourIsFirstPick)}
                      </span>
                      <span className="text-[#94A3B8]">
                        {isTr ? "Eksen" : "Axes"}{" "}
                        <strong className="text-[#7DD3FC]">{snap.ourAxesWon}</strong>–
                        <strong className="text-[#FDA4AF]">{snap.oppAxesWon}</strong>
                      </span>
                    </div>
                    <span className="font-semibold text-[#34D399]">
                      {isTr
                        ? `%${(snap.projectedProb * 100).toFixed(1)}`
                        : `${(snap.projectedProb * 100).toFixed(1)}%`}
                    </span>
                  </div>

                  {/* Mini Pick Avatars */}
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <div className="flex items-center gap-1 min-w-0">
                      <span className="font-mono text-[#7DD3FC] shrink-0">{ourShort}</span>
                      {snap.ourPicks.length > 0 ? (
                        <div className="flex items-center gap-0.5 overflow-hidden">
                          {snap.ourPicks.map((ch) => (
                            <ChampAvatar
                              key={ch}
                              name={ch}
                              ddKey={model.champions[ch]?.dd_key}
                              size="xs"
                              className="!h-5 !w-5"
                            />
                          ))}
                        </div>
                      ) : (
                        <span className="text-[#64748B]">—</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 min-w-0">
                      {snap.oppPicks.length > 0 ? (
                        <div className="flex items-center gap-0.5 overflow-hidden">
                          {snap.oppPicks.map((ch) => (
                            <ChampAvatar
                              key={ch}
                              name={ch}
                              ddKey={model.champions[ch]?.dd_key}
                              size="xs"
                              className="!h-5 !w-5"
                            />
                          ))}
                        </div>
                      ) : (
                        <span className="text-[#64748B]">—</span>
                      )}
                      <span className="font-mono text-[#FDA4AF] shrink-0">{oppShort}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onLoadBranch(id)}
                      className="tactical-btn flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#1D4ED8] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#1E40AF] cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{isTr ? "Tahtaya Yükle" : "Load Board"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSaveBranch(id)}
                      className="tactical-btn inline-flex items-center justify-center gap-1 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:bg-white/[0.12] hover:text-white cursor-pointer"
                    >
                      <BookmarkPlus className="h-3 w-3 text-[#38BDF8]" />
                      <span>{isTr ? "Güncelle" : "Update"}</span>
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onSaveBranch(id)}
                  className="tactical-btn flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/18 bg-white/[0.03] px-3 py-3 text-[11.5px] font-semibold text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:bg-[#38BDF8]/10 hover:text-white cursor-pointer"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>
                    {isTr
                      ? `Mevcut Tahtayı ${trSaveDative(id)} Kaydet`
                      : `Save Current Board to Branch ${id}`}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Side-by-Side Branch Diff Bar (auto-appears once >= 1 branch is saved) */}
      {savedIds.length >= 1 && comparison && leftData && rightData && (
        <div className="rounded-2xl border border-white/[0.09] bg-black/35 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-[#7DD3FC]">
                <GitCompare className="h-3.5 w-3.5" />
                <span>{isTr ? "Kıyasla:" : "Compare:"}</span>
              </span>
              <div
                role="group"
                aria-label={isTr ? "Kıyaslama sol senaryo" : "Compare left branch"}
                className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] p-0.5"
              >
                {compareChoices.map((ch) => {
                  const active = effectiveLeftKey === ch.key;
                  return (
                    <button
                      key={`L-${ch.key}`}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeCompareLeft(ch.key)}
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold cursor-pointer ${
                        active ? "bg-[#38BDF8] text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                      }`}
                    >
                      {ch.label}
                    </button>
                  );
                })}
              </div>
              <ArrowRight className="h-3 w-3 text-[#64748B]" />
              <div
                role="group"
                aria-label={isTr ? "Kıyaslama sağ senaryo" : "Compare right branch"}
                className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] p-0.5"
              >
                {compareChoices.map((ch) => {
                  const active = effectiveRightKey === ch.key;
                  return (
                    <button
                      key={`R-${ch.key}`}
                      type="button"
                      aria-pressed={active}
                      disabled={ch.key === effectiveLeftKey}
                      onClick={() => onChangeCompareRight(ch.key)}
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                        active ? "bg-white text-[#05070B]" : "text-[#94A3B8] hover:text-white"
                      }`}
                    >
                      {ch.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
              <span
                className={`rounded-md px-2 py-0.5 font-semibold ${
                  comparison.probDeltaPp >= 0.05
                    ? "bg-[#10B981]/18 text-[#6EE7B7]"
                    : comparison.probDeltaPp <= -0.05
                      ? "bg-[#F43F5E]/18 text-[#FDA4AF]"
                      : "bg-white/[0.06] text-[#CBD5E1]"
                }`}
              >
                {isTr ? "Olasılık Δ" : "Prob Δ"} {fmtSignedPp(comparison.probDeltaPp, isTr)}
              </span>
              <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[#CBD5E1]">
                {isTr ? "5 Eksen Δ" : "5-Axis Δ"}{" "}
                <strong
                  className={
                    comparison.axisNetDelta > 0
                      ? "text-[#6EE7B7]"
                      : comparison.axisNetDelta < 0
                        ? "text-[#FDA4AF]"
                        : "text-white"
                  }
                >
                  {comparison.axisNetDelta > 0 ? `+${comparison.axisNetDelta}` : comparison.axisNetDelta}
                </strong>
              </span>
            </div>
          </div>

          <p className="text-[12px] text-[#E2E8F0]">{comparison.summaryLine}</p>

          {(comparison.ourPicksOnlyA.length > 0 ||
            comparison.ourPicksOnlyB.length > 0 ||
            comparison.oppPicksOnlyA.length > 0 ||
            comparison.oppPicksOnlyB.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-1 border-t border-white/[0.07]">
              <div className="space-y-1">
                <div className="font-semibold text-[#7DD3FC]">
                  {leftData.name} ({leftData.filledCount}/20 ·{" "}
                  {sideOrderTag(leftData.ourMapSide, leftData.ourIsFirstPick)})
                </div>
                <div className="text-[#CBD5E1]">
                  {ourShort}:{" "}
                  <strong className="text-white">
                    {comparison.ourPicksOnlyA.join(", ") || (isTr ? "Fark yok" : "No unique picks")}
                  </strong>
                </div>
                {comparison.oppPicksOnlyA.length > 0 && (
                  <div className="text-[#94A3B8]">
                    {oppShort}: {comparison.oppPicksOnlyA.join(", ")}
                  </div>
                )}
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-white">
                  {rightData.name} ({rightData.filledCount}/20 ·{" "}
                  {sideOrderTag(rightData.ourMapSide, rightData.ourIsFirstPick)})
                </div>
                <div className="text-[#CBD5E1]">
                  {ourShort}:{" "}
                  <strong className="text-[#6EE7B7]">
                    {comparison.ourPicksOnlyB.join(", ") || (isTr ? "Fark yok" : "No unique picks")}
                  </strong>
                </div>
                {comparison.oppPicksOnlyB.length > 0 && (
                  <div className="text-[#94A3B8]">
                    {oppShort}: {comparison.oppPicksOnlyB.join(", ")}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
});
