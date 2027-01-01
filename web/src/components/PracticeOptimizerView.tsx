"use client";

import React, { memo, useState } from "react";
import { Check, ClipboardCopy, ClipboardPaste, Plus, RotateCcw, Target, X } from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { LeagueVulnerabilityRadar } from "./LeagueVulnerabilityRadar";
import { Pp } from "./Term";
import type { RosterSeason } from "@/lib/roster/season-roster";
import type {
  Bo5PoolErosionReport,
  ScrimPrescriptionReport,
} from "@/lib/draft-engine";
import {
  formatScrimPrescriptionMarkdown,
  type PracticePoolAddition,
  type SeriesFullBlueprintReport,
} from "@/lib/pro-coach";
import { possessive, roleLabel } from "@/lib/i18n";
import type {
  DraftModelBundle,
  Locale,
  Role,
  SeriesFormat,
  TeamDossier,
  TeamsIndexBundle,
} from "@/lib/types";

interface PracticeOptimizerViewProps {
  isBo3: boolean;
  format: SeriesFormat;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  rosterSeason: RosterSeason;
  scrimPrescription: ScrimPrescriptionReport;
  /** false while a fast preview is on screen and the full simulation still runs. */
  prescriptionFinal?: boolean;
  monteCarloErosion: Bo5PoolErosionReport;
  seriesBlueprint: SeriesFullBlueprintReport;
  practiceAdditions: PracticePoolAddition[];
  vetoedPracticeKeys: string[];
  onAddPracticeChamps?: (items: PracticePoolAddition[]) => void;
  onRemovePracticeChamp?: (role: Role, champion: string) => void;
  onClearPracticeChamps?: () => void;
  onVetoPracticeChamp?: (role: Role, champion: string) => void;
  onClearVetoedPractice?: () => void;
  /** Omitted when the page header already has the Paste Pools button. */
  onOpenPastePools?: () => void;
  onOpenPlayerPool?: (side: "our" | "opp", role: Role) => void;
  /** Optional League Vulnerability Radar mount inside standalone Practice workspace */
  showLeagueRadar?: boolean;
  teamsIndex?: TeamsIndexBundle;
  onSelectOpponentAndPlan?: (oppTeamId: string) => void;
  onSelectOpponentOnly?: (oppTeamId: string) => void;
  model: DraftModelBundle;
  locale: Locale;
}

/**
 * Modular Weekly Scrim Optimizer & League Vulnerability Radar (Workstream 3.3 & Workstream 4).
 * Displays before -> after horizontal stress bars with 50% baseline ticks, 1-click Mark Ready / Won't Play
 * synced to persistent top-level Player Overrides, and embeds the 44-team League Vulnerability Radar.
 */
export const PracticeOptimizerView = memo(function PracticeOptimizerView({
  isBo3,
  format,
  ourTeam,
  oppTeam,
  rosterSeason,
  scrimPrescription,
  prescriptionFinal = true,
  monteCarloErosion,
  seriesBlueprint,
  practiceAdditions,
  vetoedPracticeKeys,
  onAddPracticeChamps,
  onRemovePracticeChamp,
  onClearPracticeChamps,
  onVetoPracticeChamp,
  onClearVetoedPractice,
  onOpenPastePools,
  onOpenPlayerPool,
  showLeagueRadar = false,
  teamsIndex,
  onSelectOpponentAndPlan,
  onSelectOpponentOnly,
  model,
  locale,
}: PracticeOptimizerViewProps) {
  const [copiedScrimPlan, setCopiedScrimPlan] = useState(false);

  return (
    <div className="space-y-5">
      <div className="border-t border-white/[0.08] pt-5 first:border-t-0 first:pt-0 space-y-3.5" data-testid="bo5-scrim-prescription">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Target className="h-4 w-4 text-[#34D399]" />
              <h3 className="font-display text-[16px] font-bold text-white">
                Weekly 4-Champion Scrim Prescription
              </h3>
            </div>
            <p className="text-[12px] text-[#94A3B8] max-w-[68ch]">
              4 role-legal (&ge;25% lane share) pro-meta champions paired with verified teammate synergies that cut {possessive(ourTeam.team_name)} {isBo3 ? "Game 3 Decider" : "Game 4–5"} Off-Comfort Risk the most.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#10B981]/35 bg-[#10B981]/12 px-3 py-1.5 font-mono text-[12px] tabular-nums">
              <span className="text-[#94A3B8]">{isBo3 ? "G3" : "G4–5"} Off-Comfort Risk:</span>
              <span className="text-[#CBD5E1]">{scrimPrescription.baselineTeamG45RiskPct.toFixed(1)}%</span>
              <span className="text-[#64748B]">→</span>
              <strong className="text-[#34D399]">{prescriptionFinal ? `${scrimPrescription.projectedTeamG45RiskPct.toFixed(1)}%` : "…"}</strong>
              <span className="rounded bg-[#10B981]/25 px-1.5 py-0.5 font-bold text-[#6EE7B7]">
                {prescriptionFinal ? <>−{scrimPrescription.totalTeamRiskReductionPp.toFixed(1)}<Pp /></> : "Calculating"}
              </span>
            </div>

            {onAddPracticeChamps && onOpenPastePools && (
              <button
                type="button"
                data-testid="open-paste-pools-btn"
                onClick={onOpenPastePools}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-1.5 text-[12px] font-semibold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span>Paste Pools</span>
              </button>
            )}

            <button
              type="button"
              data-testid="copy-scrim-plan-btn"
              disabled={!prescriptionFinal}
              title={prescriptionFinal ? undefined : "The full simulation is still running"}
              onClick={async () => {
                const md = formatScrimPrescriptionMarkdown({
                  ourTeamName: ourTeam.team_name,
                  oppTeamName: oppTeam.team_name,
                  prescription: scrimPrescription,
                  reach: monteCarloErosion.reach,
                  outcomeProbs: seriesBlueprint.outcomeProbs,
                  format,
                  locale,
                });
                try {
                  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                    await navigator.clipboard.writeText(md);
                  }
                  setCopiedScrimPlan(true);
                  window.setTimeout(() => setCopiedScrimPlan(false), 2200);
                  toast.success("Copied Weekly 4-Champion Scrim Plan (Markdown) for team chat", {
                    id: "copy-scrim-plan",
                    duration: 2200,
                  });
                } catch {
                  toast.error("Clipboard blocked by browser — copy from Export CSV instead.");
                }
              }}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-3 py-1.5 text-[12px] font-semibold text-[#BAE6FD] hover:bg-[#38BDF8]/22 hover:text-white cursor-pointer disabled:cursor-wait disabled:opacity-60"
            >
              {copiedScrimPlan ? (
                <Check className="h-3.5 w-3.5 text-[#34D399]" />
              ) : (
                <ClipboardCopy className="h-3.5 w-3.5" />
              )}
              <span>{copiedScrimPlan ? "Copied Plan" : "Copy Scrim Plan"}</span>
            </button>
          </div>
        </div>

        {/* Active Persisted Practice Pool Additions & Skipped ("Won't play") Vetoes Strip */}
        {(practiceAdditions.length > 0 || vetoedPracticeKeys.length > 0) && (
          <div
            data-testid="practice-active-adds-strip"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-[12px]"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#047857]">
                Live Practice Pool ({practiceAdditions.length}):
              </span>
              {practiceAdditions.map((pa) => (
                <span
                  key={`pa-${pa.role}-${pa.champion}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#A7F3D0] bg-white px-2 py-0.5 text-[12px] font-semibold text-[#0B0F17]"
                >
                  <ChampAvatar name={pa.champion} ddKey={model.champions[pa.champion]?.dd_key} size="xs" className="!h-4 !w-4" />
                  <span>{pa.champion}</span>
                  <span className="font-mono text-[12px] text-[#0284C7]">{roleLabel(pa.role, locale)}</span>
                  {onRemovePracticeChamp && (
                    <button
                      type="button"
                      aria-label={`Remove ${pa.champion} from practice pool`}
                      onClick={() => onRemovePracticeChamp(pa.role, pa.champion)}
                      className="ml-0.5 rounded p-0.5 text-[#667085] hover:text-[#E11D48] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
              {vetoedPracticeKeys.length > 0 && (
                <span className="font-mono text-[12px] font-semibold text-[#B45309]">
                  · {vetoedPracticeKeys.length} skipped (&ldquo;Won&apos;t play&rdquo; · persisted)
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                onClearPracticeChamps?.();
                onClearVetoedPractice?.();
              }}
              className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#A7F3D0] bg-white px-2 py-1 font-mono text-[12px] font-bold text-[#047857] hover:bg-[#D1FAE5] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          </div>
        )}

        {/* Ranked Weekly Scrim Recommendations with Horizontal Before -> After Stress Bars */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {scrimPrescription.items.map((item) => {
            const endIdx = isBo3 ? 2 : 4;
            const roleBeforeRisk = Math.round(
              isBo3
                ? monteCarloErosion.games[endIdx]?.byRole[item.role]?.thinPickRiskPct ?? 50
                : monteCarloErosion.g45ByRoleThinPickRiskPct[item.role] ?? 50
            );
            const roleAfterRisk = Math.max(0, Math.round(roleBeforeRisk - item.riskReductionPp));
            const dropPts = Math.max(0, roleBeforeRisk - roleAfterRisk);

            return (
              <div
                key={`scrim-rx-${item.role}-${item.champion}`}
                className="rounded-2xl border border-white/[0.09] bg-white/[0.03] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChampAvatar name={item.champion} ddKey={model.champions[item.champion]?.dd_key} size="sm" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-1.5">
                        <span className="font-mono text-[12px] font-bold uppercase text-[#38BDF8]">
                          #{item.rank} {roleLabel(item.role, locale)}
                        </span>
                        {onOpenPlayerPool ? (
                          <button
                            type="button"
                            onClick={() => onOpenPlayerPool("our", item.role)}
                            className="text-left break-words text-[12px] font-bold text-[#CBD5E1] hover:text-[#38BDF8] hover:underline cursor-pointer"
                          >
                            {item.playerName}
                          </button>
                        ) : (
                          <span className="min-w-0 break-words text-[12px] font-medium text-[#CBD5E1]">{item.playerName}</span>
                        )}
                      </div>
                      <div className="text-[14px] font-bold text-[#0B0F17] leading-snug">
                        Get {item.champion} ready for {item.playerName}
                      </div>
                    </div>
                  </div>

                  <div className="text-right font-mono tabular-nums shrink-0">
                    <div className="rounded-lg border border-[#10B981]/35 bg-[#10B981]/14 px-2 py-0.5 text-[12px] font-bold text-[#34D399]">
                      Role −{item.riskReductionPp.toFixed(1)}
                      <Pp /> risk
                    </div>
                    <div className="mt-0.5 text-[12px] text-[#94A3B8]">
                      {item.currentGames} stage {item.currentGames === 1 ? "game" : "games"} · {item.patchPresencePct.toFixed(0)}% meta
                    </div>
                  </div>
                </div>

                {/* Plain-English Before -> After Stress Bar with 50% Danger Baseline Tick */}
                <div className="rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2 space-y-1.5 tabular-nums">
                  <div className="flex items-center justify-between font-mono text-[12px]">
                    <span className="text-[#94A3B8]">
                      {isBo3 ? "G3" : "G4–5"} Lane Off-Comfort Stress
                    </span>
                    <span className="font-bold">
                      <span className="text-[#CBD5E1]">{roleBeforeRisk}%</span>
                      <span className="mx-1 text-[#64748B]">→</span>
                      <span className="text-[#34D399]">{roleAfterRisk}%</span>
                      {dropPts > 0 && <span className="ml-1 text-[#6EE7B7]">(−{dropPts} pts)</span>}
                    </span>
                  </div>
                  <div className="relative h-2 w-full rounded-full bg-white/[0.1] overflow-hidden">
                    <span aria-hidden="true" title="50% danger threshold" className="absolute left-1/2 top-0 bottom-0 z-20 w-px bg-white/40" />
                    {/* Before Risk Ghost Bar */}
                    <div
                      style={{ width: `${Math.min(100, roleBeforeRisk)}%` }}
                      className="absolute inset-y-0 left-0 rounded-full bg-[#F43F5E]/40"
                    />
                    {/* After Risk Bar */}
                    <div
                      style={{ width: `${Math.min(100, roleAfterRisk)}%` }}
                      className="absolute inset-y-0 left-0 rounded-full bg-[#10B981]"
                    />
                  </div>
                </div>

                {item.synergyPartner && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.07] px-2.5 py-1.5 text-[12px]">
                    <span className="text-[#E0F2FE] min-w-0">
                      Pro Synergy:{" "}
                      <strong>
                        {possessive(item.synergyPartner.teammateName)} {item.synergyPartner.partnerChampion}
                      </strong>
                    </span>
                    <span className="shrink-0 font-mono text-[12px] font-bold text-[#7DD3FC] tabular-nums">
                      {item.synergyPartner.synergyGames} games · {item.synergyPartner.synergyLift.toFixed(1)}×
                    </span>
                  </div>
                )}

                <p className="text-[12px] leading-snug text-[#CBD5E1]">{item.rationale}</p>

                {onAddPracticeChamps && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                    <button
                      type="button"
                      data-testid={`practice-add-${item.role}-${item.champion.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                      onClick={() => {
                        onAddPracticeChamps([{ role: item.role, champion: item.champion }]);
                        toast.success(
                          `Marked ${item.champion} Ready for ${item.playerName} — synced to Player Pool, Plan & Live Draft.`,
                          { id: `practice-add-${item.champion}`, duration: 2400 }
                        );
                      }}
                      className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-2.5 py-1 text-[12px] font-bold text-white hover:bg-[#0369A1] cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Mark Ready</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`practice-skip-${item.role}-${item.champion.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                      onClick={() => {
                        onVetoPracticeChamp?.(item.role, item.champion);
                        toast.info(
                          `Vetoed ${item.champion} for ${item.playerName} ("Won't play") — persisted across all tabs & formats.`,
                          { id: `practice-skip-${item.champion}`, duration: 2200 }
                        );
                      }}
                      className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2 py-1 text-[12px] font-semibold text-[#94A3B8] hover:border-[#E11D48]/40 hover:text-[#FB7185] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      <span>Won&apos;t Play</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 44-Team League Vulnerability Radar embedded directly in Practice workspace */}
      {showLeagueRadar && teamsIndex && onSelectOpponentAndPlan && (
        <LeagueVulnerabilityRadar
          teamsIndex={teamsIndex}
          ourTeamId={ourTeam.team_id}
          oppTeamId={oppTeam.team_id}
          season={rosterSeason}
          model={model}
          locale={locale}
          onSelectOpponentAndPlan={onSelectOpponentAndPlan}
          onSelectOpponentOnly={onSelectOpponentOnly}
        />
      )}
    </div>
  );
});
