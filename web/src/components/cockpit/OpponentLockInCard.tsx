"use client";

import React, { memo, useState } from "react";
import {
  ChevronDown,
  Compass,
  Link2,
  ShieldAlert,
  Shuffle,
  Swords,
  UserCheck,
} from "lucide-react";
import { ChampAvatar } from "../ChampAvatar";
import { Pp } from "../Term";
import type { LaneMatchupRead, OpponentFlexVerdict, OpponentLockInIntel } from "@/lib/pro-coach";
import { roleLabel } from "@/lib/i18n";
import type { DraftModelBundle, DraftTurnSlot, Locale, TeamDossier } from "@/lib/types";

interface OpponentLockInCardProps {
  intel: OpponentLockInIntel;
  oppTeam: TeamDossier;
  oppPicks: string[];
  focusedOppChamp: string | null;
  onSelectOppChamp: (champ: string) => void;
  isOurTurn: boolean;
  activeSlot: DraftTurnSlot | undefined;
  isDraftComplete: boolean;
  onLockChampion: (champ: string) => void;
  laneMatchups?: LaneMatchupRead[];
  draftGankRead?: {
    targetLane: "top" | "mid" | "bot";
    status: "confirms_hist" | "pivots_from_hist" | "draft_only";
    shortLabel: string;
    detail: string;
    ourJglNote?: string;
  } | null;
  model: DraftModelBundle;
  locale: Locale;
}

function verdictStyle(verdict: OpponentFlexVerdict): string {
  switch (verdict) {
    case "true_roster_flex":
      return "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]";
    case "pocket_offrole":
      return "border-[#F5D0FE] bg-[#FDF4FF] text-[#A21CAF]";
    case "fake_flex":
      return "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]";
    case "meta_unproven":
      return "border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]";
    case "single_role_lock":
      return "border-[#E2E5EC] bg-[#F1F5F9] text-[#334155]";
  }
}

export const OpponentLockInCard = memo(function OpponentLockInCard({
  intel,
  oppTeam,
  oppPicks,
  focusedOppChamp,
  onSelectOppChamp,
  isOurTurn,
  activeSlot,
  isDraftComplete,
  onLockChampion,
  laneMatchups,
  draftGankRead,
  model,
  locale,
}: OpponentLockInCardProps) {
  const [expanded, setExpanded] = useState(true);

  const canPickCounter = Boolean(
    isOurTurn && !isDraftComplete && activeSlot?.type === "pick"
  );
  const canBanThreat = Boolean(
    isOurTurn && !isDraftComplete && activeSlot?.type === "ban"
  );
  const activeChamp =
    focusedOppChamp && oppPicks.includes(focusedOppChamp)
      ? focusedOppChamp
      : intel.champion;

  return (
    <div
      data-testid="opp-lockin-card"
      className="bento-card rounded-2xl border-[#FECACA] bg-white px-3.5 py-2.5 space-y-2"
    >
      {/* Top Header: Focused Opponent Pick + Flex Verdict + Multi-Pick Switcher + Collapse Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <ChampAvatar
            name={intel.champion}
            ddKey={intel.ddKey ?? model.champions[intel.champion]?.dd_key}
            size="sm"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#DC2626]">
                {oppTeam.team_name} PICK READ
              </span>
              <span className="font-broadcast text-[17px] font-extrabold uppercase tracking-tight text-[#0F172A] leading-none">
                {intel.champion}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${verdictStyle(
                  intel.verdict
                )}`}
              >
                <Shuffle className="h-2.5 w-2.5 shrink-0" />
                <span>{intel.verdictBadge}</span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {oppPicks.length > 1 && (
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#EEF0F4] p-0.5 border border-[#E2E5EC]">
              {oppPicks.map((ch) => {
                const isSelected = ch === activeChamp;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => onSelectOppChamp(ch)}
                    className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[#DC2626] text-white"
                        : "text-[#475569] hover:text-[#0F172A]"
                    }`}
                  >
                    {ch}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse" : "Expand"}
            className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] px-2 py-1 text-[10.5px] font-semibold text-[#334155] hover:bg-[#EEF0F4] hover:text-[#0F172A] cursor-pointer"
          >
            <span>{expanded ? "Hide" : "Details"}</span>
            <ChevronDown
              className={`h-3 w-3 transition-transform duration-150 ${
                expanded ? "rotate-180" : ""
              }`}
            />
          </button>
        </div>
      </div>

      {/* Plain-Language Flex & Player Verdict Line */}
      <p className="text-[12px] leading-snug text-[#334155] font-medium">{intel.verdictSummary}</p>

      {expanded && (
        <div className="space-y-2 border-t border-[#EEF0F4] pt-2">
          {/* Row A: Global Meta Roles vs Opponent's Actual 5-Starter Pools */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-[#64748B]">
                Pro Meta:
              </span>
              {intel.metaRoles.slice(0, 3).map((mr) => (
                <span
                  key={mr.role}
                  className="rounded-md border border-[#E2E5EC] bg-[#F8F9FB] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#334155] tabular-nums"
                >
                  {roleLabel(mr.role, locale)} {mr.pct}%
                </span>
              ))}
              <span className="font-mono text-[10px] text-[#64748B] tabular-nums">
                ({intel.patchPresencePct}% meta)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#64748B]">
                <UserCheck className="h-3 w-3 text-[#DC2626]" />
                <span>Opp Roster:</span>
              </span>
              {intel.rosterMatches.length > 0 ? (
                intel.rosterMatches.map((m) => (
                  <span
                    key={`${m.role}-${m.playerName}`}
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      m.isOffMetaRole
                        ? "border-[#F0ABFC] bg-[#FDF4FF] text-[#A21CAF]"
                        : "border-[#E2E5EC] bg-[#F8F9FB] text-[#334155]"
                    }`}
                  >
                    <strong className="font-sans font-bold text-[#0F172A]">{m.playerName}</strong>
                    <span>{roleLabel(m.role, locale)}</span>
                    <span className="text-[#64748B]">
                      {m.games} {m.games === 1 ? "game" : "games"} · {m.wrPct}%
                    </span>
                    {m.isOffMetaRole && (
                      <span className="rounded bg-[#A21CAF] px-1 text-[9px] font-bold uppercase text-white">
                        OFF-META
                      </span>
                    )}
                  </span>
                ))
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#DC2626]">
                  <ShieldAlert className="h-3 w-3" />
                  0 pro games on starters (meta/scrim pull)
                </span>
              )}
            </div>
          </div>

          {/* Row B: Best Open Counters (Ours) + Unlocked 2v2 Threats (Opp) */}
          {(intel.bestCounters.length > 0 || intel.synergyThreats.length > 0) && (
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="min-w-0 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 px-2.5 py-2 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5 text-[10.5px] font-bold text-[#047857]">
                  <span className="inline-flex items-center gap-1">
                    <Swords className="h-3 w-3" />
                    <span>
                      {intel.bestCounters.length > 0
                        ? "Best Open Counters (Us)"
                        : "Our Lane Answer (Locked)"}
                    </span>
                  </span>
                  {canPickCounter && intel.bestCounters.length > 0 && (
                    <span className="text-[9.5px] font-mono uppercase text-[#059669]">
                      Click to Pick
                    </span>
                  )}
                </div>
                {intel.bestCounters.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {intel.bestCounters.map((ctr) => {
                      const showGd = ctr.avgGd14 !== null && Math.abs(ctr.avgGd14) >= 60;
                      const showElo = ctr.eloEdgePct >= 1;
                      const inner = (
                        <>
                          <ChampAvatar
                            name={ctr.champion}
                            ddKey={ctr.ddKey ?? model.champions[ctr.champion]?.dd_key}
                            size="xs"
                            className="!w-5 !h-5"
                          />
                          <div className="min-w-0 text-left leading-tight">
                            <div className="flex flex-wrap items-center gap-x-1 gap-y-0 text-[11px] font-bold text-[#0F172A]">
                              <span className="break-words">{ctr.champion}</span>
                              {ctr.counterType === "scaling_counter" && (
                                <span
                                  title="Concedes early lane gold (negative GD@14m) but outscales to win the game"
                                  className="rounded bg-[#EDE9FE] px-1 py-px font-mono text-[8.5px] font-bold uppercase text-[#6D28D9]"
                                >
                                  Outscales
                                </span>
                              )}
                              {showElo && (
                                <span
                                  title="Pure lane win-rate edge after adjusting for team Elo (LoLalytics Delta-2)"
                                  className="font-mono text-[9.5px] text-[#059669] tabular-nums"
                                >
                                  +{ctr.eloEdgePct}% edge
                                </span>
                              )}
                              {showGd && ctr.avgGd14 !== null && (
                                <span
                                  className={`font-mono text-[9.5px] tabular-nums ${
                                    ctr.avgGd14 >= 0 ? "text-[#059669]" : "text-[#B45309]"
                                  }`}
                                >
                                  {ctr.avgGd14 >= 0 ? `+${ctr.avgGd14}g` : `${ctr.avgGd14}g`}
                                </span>
                              )}
                              <span
                                title={
                                  ctr.lowSample
                                    ? `Low pro sample (${ctr.games} ${ctr.games === 1 ? "game" : "games"}) — interpret cautiously`
                                    : `${ctr.games} pro ${ctr.games === 1 ? "game" : "games"}`
                                }
                                className={`font-mono text-[8.5px] tabular-nums ${
                                  ctr.lowSample
                                    ? "rounded bg-[#FEF3C7] px-1 text-[#B45309] font-semibold"
                                    : "text-[#64748B]"
                                }`}
                              >
                                {ctr.games} {ctr.games === 1 ? "game" : "games"}{ctr.lowSample ? "!" : ""}
                              </span>
                            </div>
                            <div className="break-words font-mono text-[9.5px] text-[#475569] tabular-nums">
                              {ctr.ourPlayerName} ({roleLabel(ctr.role, locale)}) ·{" "}
                              {ctr.ourPlayerGames > 0
                                ? `${ctr.ourPlayerGames} ${ctr.ourPlayerGames === 1 ? "game" : "games"} · ${ctr.ourPlayerWrPct}%`
                                : "Meta counter (0 games)"}
                            </div>
                          </div>
                        </>
                      );
                      return canPickCounter ? (
                        <button
                          key={ctr.champion}
                          type="button"
                          onClick={() => onLockChampion(ctr.champion)}
                          className="tactical-btn inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-[#6EE7B7] bg-white px-2 py-1 hover:border-[#059669] hover:shadow-xs cursor-pointer"
                        >
                          {inner}
                        </button>
                      ) : (
                        <div
                          key={ctr.champion}
                          className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-[#D1FAE5] bg-white px-2 py-1"
                        >
                          {inner}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  (() => {
                    const matchedLane = laneMatchups?.find(
                      (m) => m.oppChamp === intel.champion && Boolean(m.ourChamp)
                    );
                    if (matchedLane && matchedLane.ourChamp) {
                      return (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#334155]">
                          <ChampAvatar
                            name={matchedLane.ourChamp}
                            ddKey={model.champions[matchedLane.ourChamp]?.dd_key}
                            size="xs"
                            className="!w-5 !h-5"
                          />
                          <span>
                            <strong className="text-[#0F172A]">
                              {roleLabel(matchedLane.role, locale)} locked: {matchedLane.ourChamp}
                            </strong>
                          </span>
                          <span className="rounded bg-white border border-[#A7F3D0] px-1.5 py-px font-mono text-[10px] font-semibold text-[#047857] tabular-nums">
                            {matchedLane.directPro && matchedLane.directPro.games >= 1 ? (
                              <>
                                {matchedLane.directPro.eloEdgePp >= 0 ? "+" : ""}
                                {matchedLane.directPro.eloEdgePp}
                                <Pp /> · {matchedLane.directPro.games} {matchedLane.directPro.games === 1 ? "game" : "games"} H2H
                              </>
                            ) : (
                              matchedLane.verdictBadge
                            )}
                          </span>
                        </div>
                      );
                    }
                    return (
                      <div className="text-[10.5px] text-[#64748B]">
                        No ≥4 games verified open-role lane counters available.
                      </div>
                    );
                  })()
                )}
              </div>

              <div className="min-w-0 rounded-xl border border-[#FDE68A] bg-[#FFFBEB]/70 px-2.5 py-2 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5 text-[10.5px] font-bold text-[#B45309]">
                  <span className="inline-flex items-center gap-1">
                    <Link2 className="h-3 w-3" />
                    <span>Unlocked 2v2 Threats (Opp)</span>
                  </span>
                  {canBanThreat && (
                    <span className="text-[9.5px] font-mono uppercase text-[#D97706]">
                      Click to Ban
                    </span>
                  )}
                </div>
                {intel.synergyThreats.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {intel.synergyThreats.map((th) => {
                      const inner = (
                        <>
                          <ChampAvatar
                            name={th.partner}
                            ddKey={th.ddKey ?? model.champions[th.partner]?.dd_key}
                            size="xs"
                            banned={canBanThreat}
                            className="!w-5 !h-5"
                          />
                          <div className="min-w-0 text-left leading-tight">
                            <div className="flex flex-wrap items-center gap-x-1 gap-y-0 text-[11px] font-bold text-[#0F172A]">
                              <span className="break-words">+{th.partner}</span>
                              <span className="font-mono text-[9.5px] text-[#B45309] tabular-nums">
                                {th.lift.toFixed(1)}× ({th.games} games)
                              </span>
                            </div>
                            <div className="break-words font-mono text-[9.5px] text-[#475569] tabular-nums">
                              {th.oppPlayerName} ({roleLabel(th.partnerRole, locale)})
                              {th.oppPlayerGames > 0
                                ? ` · ${th.oppPlayerGames} ${th.oppPlayerGames === 1 ? "game" : "games"} · ${th.oppPlayerWrPct}%`
                                : ""}
                            </div>
                          </div>
                        </>
                      );
                      return canBanThreat ? (
                        <button
                          key={th.partner}
                          type="button"
                          onClick={() => onLockChampion(th.partner)}
                          className="tactical-btn inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-[#FCD34D] bg-white px-2 py-1 hover:border-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                        >
                          {inner}
                        </button>
                      ) : (
                        <div
                          key={th.partner}
                          className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-[#FEF3C7] bg-white px-2 py-1"
                        >
                          {inner}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-[10.5px] text-[#64748B]">
                    No open-role high-lift 2v2 synergy threats remaining.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Row C: Automatic Live 0–14m Jungler Plan Read */}
          {intel.junglerMacro && (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-[11px]">
              <div className="inline-flex min-w-0 flex-wrap items-center gap-1 font-bold text-[#1D4ED8]">
                <Compass className="h-3.5 w-3.5 shrink-0" />
                <span className="break-words">
                  0–14m Jungler Plan (
                  {intel.junglerMacro.isChampionSpecific
                    ? `${intel.junglerMacro.junglerName}${intel.junglerMacro.sampleN > 0 ? ` · n=${intel.junglerMacro.sampleN}` : ""}`
                    : `Team Baseline${intel.junglerMacro.sampleN > 0 ? ` · n=${intel.junglerMacro.sampleN}` : ""} · ${intel.junglerMacro.rosterGames} ${intel.junglerMacro.rosterGames === 1 ? "game" : "games"} on ${intel.junglerMacro.junglerName}`}
                  )
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10.5px] text-[#334155] tabular-nums">
                <span>
                  Top Start{" "}
                  <strong className="text-[#0F172A]">{intel.junglerMacro.startTopPct}%</strong>
                </span>
                {(draftGankRead?.status === "pivots_from_hist" || intel.junglerMacro.primaryGankLane) && (
                  <span>
                    1st Gank{" "}
                    {draftGankRead?.status === "pivots_from_hist" ? (
                      <strong className="text-[#B45309]">
                        {roleLabel(draftGankRead.targetLane, locale)} (Draft Shift
                        {intel.junglerMacro.primaryGankLane
                          ? ` · Hist ${roleLabel(intel.junglerMacro.primaryGankLane, locale)}`
                          : ""}
                        )
                      </strong>
                    ) : (
                      <strong className="text-[#B45309]">
                        {roleLabel(intel.junglerMacro.primaryGankLane!, locale)}
                        {draftGankRead?.status === "confirms_hist" ? " (Draft✓)" : ""}
                      </strong>
                    )}
                  </span>
                )}
                <span>
                  Grubs/Drake{" "}
                  <strong className="text-[#1D4ED8]">
                    {intel.junglerMacro.grubsPct}% / {intel.junglerMacro.drakePct}%
                  </strong>
                </span>
                <span>
                  Plates{" "}
                  <strong className="text-[#0F172A]">
                    {roleLabel(intel.junglerMacro.strongPlateLane, locale)}
                  </strong>
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
