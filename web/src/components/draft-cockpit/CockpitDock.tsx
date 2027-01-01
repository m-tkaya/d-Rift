"use client";

import { stageRecord } from "@/lib/player-data";
import { isWinPctSupported, NO_WIN_PCT_LABEL, NO_WIN_PCT_NOTE } from "@/lib/draft/comp-audit";
import {
  ClipboardCopy,
  Compass, Flame, Plus,
  Printer,
  Radar, ShieldAlert, StickyNote,
  Trash2
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "../ChampAvatar";
import { RiftMacroMap } from "../RiftMacroMap";
import { ScrimIntelBar } from "../ScrimIntelBar";
import { IntelTabs } from "../cockpit/IntelTabs";
import { OpponentLockInCard } from "../cockpit/OpponentLockInCard";
import { RolePriorityCard } from "../cockpit/RolePriorityCard";
import { TacticalBoardRead } from "../cockpit/TacticalBoardRead";
import { pickOrderEvidence } from "@/lib/coach/side-advice";
import {
  formatWinPct, matchesFearlessVaultMetaClass
} from "@/lib/pro-coach";
import {
  MIN_LANE_CALL_GAMES, resolveMatchupEra, resolveWardCall,
  ROLES
} from "@/lib/draft-engine";
import { roleLabel } from "@/lib/i18n";
import type {
  FearlessBurnRecord, Role
} from "@/lib/types";
import { type DraftCockpitVm } from "./useDraftCockpit";

export function CockpitDock({ vm }: { vm: DraftCockpitVm }) {
  const {
    oppLineup,
    liveMacro,
    oppTeam,
    ourTeam,
    locale,
    ourPicks,
    oppPicks,
    liveMapPressure,
    draftEdge,
    duoThreats,
    oppBanDiagnoses,
    isDraftComplete,
    fiveAxis,
    oppMapSide,
    stageFocus,
    deniedFallbacks,
    seriesFormat,
    burnedFearless,
    relevantCoachNotes,
    oppScrimIntel,
    dockTab,
    setDockTab,
    model,
    lockChampion,
    oppLockInIntel,
    rolePriorityReport,
    ourMapSide,
    ourIsFirstPick,
    empirical2026,
    focusedOppChamp,
    setFocusedOppChamp,
    isOurTurn,
    activeSlot,
    laneMatchups,
    bot2v2Read,
    winCondition,
    crossRoleBlueprints,
    coordinatedPackages,
    onPinBlueprint,
    ourRoleRes,
    handleCopyDraftReview,
    onOpenFilmRoom,
    hasManualFlexOverrides,
    setOurRoleOverrides,
    setOppRoleOverrides,
    handleCycleFlexRole,
    ourLineup,
    unavailable,
    matchesVaultSurvivalClass,
    vaultSurvivalFilter,
    setVaultSurvivalFilter,
    vaultViewMode,
    setVaultViewMode,
    gameNumber,
    burnedSet,
    fsAdvice,
    oppRoleRes,
    top5Pct,
    winLogLoss,
    intelOpenReq,
    onPrintStageSheet,
    onDeleteCoachNote,
    onAddCoachNote,
    handleSubmitCoachNote,
    setNoteScope,
    setNoteTarget,
    slotSuggestions,
    noteScope,
    noteTarget,
    noteDraftText,
    setNoteDraftText,
    onAddScrimIntel,
    onAddScrimIntelBatch,
    onDeleteScrimIntel,
  } = vm;
  return (
    <>
      {(() => {
        const oppJglName = oppLineup.jungle?.player_name ?? "Opp JGL";
        const topStartPct = Math.round(liveMacro.startTopProb * 100);
        const grubsPct = Math.round(liveMacro.grubsProb * 100);
        const drakePct = Math.round(liveMacro.drakeProb * 100);
        const fbPct = Math.round((liveMacro.firstBloodRate ?? oppTeam.macro.first_blood?.rate ?? 0.5) * 100);
        const era = resolveMatchupEra(ourTeam, oppTeam);
        const grubsTimer = era.grubsShortTime;
        const effectiveGankLane =
          liveMacro.draftGankRead?.status === "pivots_from_hist"
            ? liveMacro.draftGankRead.targetLane
            : liveMacro.primaryGankLane;
        const gankLaneLabel = effectiveGankLane
          ? roleLabel(effectiveGankLane, locale)
          : null;
        const startN = oppTeam.macro.jungle_start_top.n;
        const wardAction = resolveWardCall(era, effectiveGankLane, startN >= MIN_LANE_CALL_GAMES ? topStartPct : null);
        const gankTail = gankLaneLabel ? `1st ${gankLaneLabel}` : "no gank call";
        const isLockedJgl = Boolean(liveMacro.conditionedOnJungler);
        const hasAnyPicks = ourPicks.length + oppPicks.length > 0;
        const hasLiveBoard = liveMapPressure.ready;
        const gd14Pct =
          liveMacro.gd14LeadProb !== undefined ? Math.round(liveMacro.gd14LeadProb * 100) : null;
        const winNow = formatWinPct(draftEdge.projectedProb, draftEdge.probBand);
        const alertCount = duoThreats.length + oppBanDiagnoses.length;
        // On a finished draft the verdict card owns every warning, so the dock repeats none of them.
        const redFlags = isDraftComplete ? [] : fiveAxis.redFlags;
        const oppSideSlice = oppTeam.explorer.scenarios[oppMapSide];
        const useOppSideSlice = Boolean(oppSideSlice && oppSideSlice.summary.games >= 4);

        return (
          <section
            data-testid="live-tactical-dock"
            className={stageFocus ? "hidden" : "bento-card rounded-2xl overflow-hidden"}
          >
            {/* Always-Visible Summary Pill Bar + 4 Clean Dock Tabs */}
            <div className="border-b border-[#E4E7EC] bg-[#F8F9FB] px-3.5 py-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {/* Segmented Dock Tabs (Fearless Vault hidden cleanly in Bo1) */}
                <div
                  role="tablist"
                  aria-label="Live draft tactical dock"
                  className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#E4E7EC] bg-white p-0.5 text-[12px] font-bold"
                >
                  {(
                    [
                      ["comp", "Comp Audit & Win%", redFlags.length > 0 ? redFlags.length : deniedFallbacks.length > 0 ? deniedFallbacks.length : undefined],
                      ["macro", "0–14m Macro", undefined],
                      ...(seriesFormat !== "bo1"
                        ? ([["fearless", "Fearless Vault", burnedFearless.length > 0 ? burnedFearless.length : alertCount > 0 ? alertCount : undefined]] as const)
                        : []),
                      ["notes", "Notes & Export", relevantCoachNotes.length + oppScrimIntel.length > 0 ? relevantCoachNotes.length + oppScrimIntel.length : undefined],
                    ] as const
                  ).map(([id, label, badge]) => {
                    const active = dockTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`tactical-dock-tab-${id}`}
                        onClick={() => setDockTab(id)}
                        className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 cursor-pointer ${
                          active
                            ? "bg-[#0B0F17] text-white shadow-xs"
                            : "text-[#475467] hover:bg-[#F3F5F8] hover:text-[#0B0F17]"
                        }`}
                      >
                        <span>{label}</span>
                        {badge !== undefined && (
                          <span
                            className={`rounded-full px-1.5 py-px font-mono text-[12px] font-extrabold tabular-nums ${
                              id === "comp" && redFlags.length > 0
                                ? "bg-[#DC2626] text-white"
                                : active
                                  ? "bg-black/20 text-white"
                                  : "bg-[#E4E7EC] text-[#344054]"
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Always-Visible Summary Status Pills (Win%, Red Comp Alerts) */}
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px] tabular-nums">
                  <span
                    data-testid="dock-summary-win-pill"
                    data-win-exact={(draftEdge.projectedProb * 100).toFixed(2)}
                    className={`rounded-lg border px-2 py-1 font-bold ${
                      draftEdge.netDraftEdgePct <= -1.5
                        ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                        : draftEdge.netDraftEdgePct >= 1.5
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                          : "border-[#E4E7EC] bg-white text-[#0B0F17]"
                    }`}
                  >
                    {isWinPctSupported(draftEdge.structuralRisk) ? (
                      <>
                        Win% {winNow.our} <span className="font-normal">({winNow.band})</span>
                      </>
                    ) : (
                      <span title={NO_WIN_PCT_NOTE}>Win% {NO_WIN_PCT_LABEL}</span>
                    )}
                  </span>

                  {redFlags.slice(0, 3).map((rf) => (
                    <button
                      key={`dock-rf-${rf.side}-${rf.label}`}
                      type="button"
                      data-testid="dock-red-flag-pill"
                      onClick={() => setDockTab("comp")}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#DC2626] bg-[#FEF2F2] px-2 py-1 font-sans text-[12px] font-bold text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
                    >
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#DC2626]" />
                      <span>{rf.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Active Dock Tab Body */}
            <div className="p-3.5 sm:p-4 space-y-3.5">
              {/* TAB 1: COMP AUDIT & WIN% (Including Enemy Pivot Watch + Pre-Draft Summary at 0/20!) */}
              {dockTab === "comp" && (
                <div className="space-y-3.5">
                  {deniedFallbacks.length > 0 && (
                    <div
                      data-testid="dock-enemy-pivot-watch"
                      className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-bold uppercase tracking-wider text-[#B45309]">
                          <Radar className="h-3.5 w-3.5 shrink-0" />
                          <span>Enemy Pivot Watch ({deniedFallbacks.length})</span>
                        </span>
                        <span className="font-mono text-[12px] text-[#667085]">
                          Click any historical fallback to ban, steal, or lock
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {deniedFallbacks.map((alert) => (
                          <div
                            key={`dock-pv-${alert.role}-${alert.deniedChampion}`}
                            className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-[#FDE68A] bg-white px-2.5 py-1.5 text-[12px]"
                          >
                            <span className="inline-flex items-center gap-1.5 text-[#344054] shrink-0">
                              <ChampAvatar
                                name={alert.deniedChampion}
                                ddKey={model.champions[alert.deniedChampion]?.dd_key}
                                size="xs"
                                banned
                                className="!h-4 !w-4"
                              />
                              <strong className="text-[#0B0F17]">{alert.deniedChampion}</strong>
                              <span className="text-[#667085]">denied →</span>
                              <strong className="text-[#B45309]">{alert.playerName}</strong>
                              <span className="font-mono text-[12px] uppercase text-[#667085]">
                                ({roleLabel(alert.role, locale)})
                              </span>
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {alert.pivots.map((pv) => {
                                const losses = Math.max(0, pv.games - pv.wins);
                                return (
                                  <button
                                    key={`dock-pv-btn-${alert.deniedChampion}-${pv.champion}`}
                                    type="button"
                                    onClick={() => lockChampion(pv.champion)}
                                    className="tactical-btn inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-[#F8F9FA] px-2 py-0.5 text-[12px] text-[#0B0F17] hover:border-[#0284C7] hover:bg-[#F0F9FF] cursor-pointer tabular-nums"
                                  >
                                    <ChampAvatar
                                      name={pv.champion}
                                      ddKey={model.champions[pv.champion]?.dd_key}
                                      size="xs"
                                      className="!h-4 !w-4"
                                    />
                                    <span className="font-semibold">{pv.champion}</span>
                                    <span className="font-mono text-[12px] text-[#475467]">
                                      ({stageRecord(pv.wins, pv.wins + losses)})
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {!hasAnyPicks && !oppLockInIntel && !rolePriorityReport && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12px]">
                      <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                        <div className="font-mono text-[12px] font-bold uppercase text-[#0284C7]">
                          Pre-Game Edge · {ourTeam.team_name}
                        </div>
                        <div className="text-[14px] font-extrabold text-[#0B0F17] tabular-nums">
                          {winNow.our} vs {winNow.opp}
                        </div>
                        <p className="text-[12px] text-[#667085]">
                          {ourMapSide === "blue" ? "Blue Side" : "Red Side"} ·{" "}
                          {ourIsFirstPick ? "1st Pick (FP1)" : "2nd Pick (SP5 Counter)"} · Elo{" "}
                          {Math.round(ourTeam.elo)} vs {Math.round(oppTeam.elo)}. {pickOrderEvidence(model, empirical2026)}.
                        </p>
                      </div>
                      <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                        <div className="font-mono text-[12px] font-bold uppercase text-[#D97706]">
                          Opp Opening Macro Tell
                        </div>
                        <div className="text-[13px] font-bold text-[#0B0F17]">
                          {oppJglName}: {topStartPct}% Top → {gankTail}
                        </div>
                        <button
                          type="button"
                          onClick={() => setDockTab("macro")}
                          className="font-mono text-[12px] font-bold text-[#0284C7] hover:underline cursor-pointer"
                        >
                          Open 0–14m 2D Rift Map →
                        </button>
                      </div>
                    </div>
                  )}

                  {(oppLockInIntel || rolePriorityReport) && (
                    <div
                      className={`grid grid-cols-1 gap-3.5 items-start ${
                        oppLockInIntel && rolePriorityReport ? "lg:grid-cols-2" : ""
                      }`}
                    >
                      {oppLockInIntel && (
                        <div id="live-opp-lockin-card" className="scroll-mt-24">
                          <OpponentLockInCard
                            intel={oppLockInIntel}
                            oppTeam={oppTeam}
                            oppPicks={oppPicks}
                            focusedOppChamp={focusedOppChamp}
                            onSelectOppChamp={setFocusedOppChamp}
                            isOurTurn={isOurTurn}
                            activeSlot={activeSlot}
                            isDraftComplete={isDraftComplete}
                            onLockChampion={lockChampion}
                            laneMatchups={laneMatchups}
                            model={model}
                            locale={locale}
                          />
                        </div>
                      )}
                      {rolePriorityReport && (
                        <div id="live-role-priority-card" className="scroll-mt-24">
                          <RolePriorityCard
                            report={rolePriorityReport}
                            canQuickPick={Boolean(!isDraftComplete && activeSlot?.type === "pick")}
                            onLockChampion={lockChampion}
                            model={model}
                            locale={locale}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <TacticalBoardRead
                    ourTeam={ourTeam}
                    oppTeam={oppTeam}
                    ourMapSide={ourMapSide}
                    laneMatchups={laneMatchups}
                    bot2v2Read={bot2v2Read}
                    winCondition={winCondition}
                    fiveAxis={fiveAxis}
                    lanesOnly={isDraftComplete}
                    crossRoleBlueprints={crossRoleBlueprints}
                    coordinatedPackages={coordinatedPackages}
                    canQuickPick={Boolean(isOurTurn && !isDraftComplete && activeSlot?.type === "pick")}
                    onQuickPick={lockChampion}
                    onPinPackage={
                      onPinBlueprint
                        ? (pkg) => {
                            const merged: Partial<Record<Role, string>> = {};
                            for (const r of ourRoleRes.resolvedPicks) merged[r.primaryRole] = r.champion;
                            for (const [r, ch] of Object.entries(pkg.changes) as Array<[Role, string]>) {
                              merged[r] = ch;
                            }
                            onPinBlueprint(merged);
                            toast.success(`Pinned to Live Blueprint: ${pkg.title}`, {
                              id: "pin-pkg-blueprint",
                              duration: 2400,
                            });
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }
                        : undefined
                    }
                    onCopyDraftReview={handleCopyDraftReview}
                    onOpenFilmRoom={onOpenFilmRoom}
                    hasManualFlexOverrides={hasManualFlexOverrides}
                    onResetFlexOverrides={() => {
                      setOurRoleOverrides({});
                      setOppRoleOverrides({});
                      toast.info("Cleared all manual Flex overrides", {
                        id: "flex-override",
                        duration: 1600,
                      });
                    }}
                    onCycleFlexRole={handleCycleFlexRole}
                    model={model}
                    locale={locale}
                  />
                </div>
              )}

              {/* TAB 2: 0-14m MACRO (Live Macro Readout + 4-Tile Command Bar + 2D Summoner's Rift SVG Map) */}
              {dockTab === "macro" && (
                <div className="space-y-4">
                  <div
                    data-testid="live-macro-strip"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E4E7EC] bg-[#F8F9FB] px-3.5 py-2 text-[12px] tabular-nums"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wide text-[#047857]">
                        <Compass className="h-3 w-3 shrink-0" />
                        <span>Live Macro</span>
                      </span>
                      <span className="font-semibold text-[#0B0F17]">
                        {oppJglName} {topStartPct}% Top → {gankTail}
                        {isLockedJgl ? ` (${liveMacro.conditionedOnJungler})` : ""}
                      </span>
                      <span className="rounded-md border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[12px] font-bold text-[#0369A1]">
                        {wardAction}
                      </span>
                      {gd14Pct !== null && (
                        <span className="font-mono text-[12px] text-[#475467]">
                          GD@14 Lead:{" "}
                          <strong className="text-[#0B0F17]">
                            {gd14Pct >= 50
                              ? `${ourTeam.team_name} ${gd14Pct}%`
                              : `${oppTeam.team_name} ${100 - gd14Pct}%`}
                          </strong>
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[12px] font-semibold uppercase tracking-wide text-[#667085]">
                      2D Rift Map · Official GRID x/y
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 tabular-nums">
                    <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 font-mono text-[12px] font-bold uppercase text-[#667085]">
                        <span>0–4m Clear &amp; 1st Gank</span>
                        <span className="rounded bg-[#F0F9FF] border border-[#BAE6FD] px-1.5 py-px text-[#0369A1]">
                          {wardAction}
                        </span>
                      </div>
                      <div className="text-[12.5px] font-bold text-[#0B0F17]">
                        {oppJglName}: {topStartPct}% Top → {gankTail}
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden relative">
                        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[#0B0F17]/25" />
                        <div className="h-full bg-[#0284C7]" style={{ width: `${topStartPct}%` }} />
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 font-mono text-[12px] font-bold uppercase text-[#667085]">
                        <span>5:00 First Drake</span>
                        <span className="font-bold text-[#0B0F17]">
                          {hasLiveBoard ? liveMapPressure.botDiveDrake.badge : `Opp ${drakePct}%`}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#475467]">
                        Opp historical 1st Drake control: <strong>{drakePct}%</strong>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden relative">
                        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[#0B0F17]/25" />
                        <div className="h-full bg-[#059669]" style={{ width: `${drakePct}%` }} />
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 font-mono text-[12px] font-bold uppercase text-[#667085]">
                        <span>{grubsTimer} Voidgrubs</span>
                        <span className="font-bold text-[#0B0F17]">
                          {hasLiveBoard ? liveMapPressure.topGrubs.badge : `Opp ${grubsPct}%`}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#475467]">
                        Opp historical {grubsTimer} Grubs control: <strong>{grubsPct}%</strong>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden relative">
                        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[#0B0F17]/25" />
                        <div className="h-full bg-[#D97706]" style={{ width: `${grubsPct}%` }} />
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-1 font-mono text-[12px] font-bold uppercase text-[#667085]">
                        <span>First Blood &amp; Plates</span>
                        <span className="font-bold text-[#0B0F17]">FB {fbPct}%</span>
                      </div>
                      <div className="text-[12px] text-[#475467]">
                        Strong plate lane: <strong>{liveMacro.strongPlateLane.toUpperCase()}</strong>
                        {` · ${liveMacro.scopeLabel}`}
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden relative">
                        <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[#0B0F17]/25" />
                        <div className="h-full bg-[#DC2626]" style={{ width: `${fbPct}%` }} />
                      </div>
                    </div>
                  </div>

                  <RiftMacroMap
                    teamName={oppTeam.team_name}
                    macro={oppTeam.macro}
                    scenarioSummary={useOppSideSlice && oppSideSlice ? oppSideSlice.summary : undefined}
                    scenarioLabel={useOppSideSlice ? `${oppMapSide.toUpperCase()} Side Slice` : undefined}
                    perspectiveSide={oppMapSide}
                    conditionedJungler={liveMacro.conditionedOnJungler}
                    overrideStartTopProb={liveMacro.startTopProb}
                    overrideGrubRate={liveMacro.grubsProb}
                    overrideDrakeRate={liveMacro.drakeProb}
                    overridePrimaryGank={
                      effectiveGankLane === "top" || effectiveGankLane === "mid" || effectiveGankLane === "bot"
                        ? effectiveGankLane
                        : null
                    }
                    season={era.season}
                    locale={locale}
                  />
                </div>
              )}

              {/* TAB 3: UPGRADED FEARLESS VAULT COACH MATRIX (BY GAME / BY ROLE + CLICKABLE COMFORT & META SURVIVAL FILTERS) */}
              {dockTab === "fearless" && seriesFormat !== "bo1" && (() => {
                const allChamps = Object.values(model.champions);
                const ourComfortSet = new Set<string>();
                const oppComfortSet = new Set<string>();
                for (const r of ROLES) {
                  for (const pe of ourLineup[r]?.pool ?? []) {
                    if (pe.games >= 3) ourComfortSet.add(pe.champion);
                  }
                  for (const pe of oppLineup[r]?.pool ?? []) {
                    if (pe.games >= 3) oppComfortSet.add(pe.champion);
                  }
                }
                const ourOpenComfort = [...ourComfortSet].filter((c) => !unavailable.has(c)).length;
                const oppOpenComfort = [...oppComfortSet].filter((c) => !unavailable.has(c)).length;
                const totalFrontline = allChamps.filter((c) => matchesFearlessVaultMetaClass(c, "frontline")).length;
                const openFrontline = allChamps.filter((c) => matchesVaultSurvivalClass(c, "frontline")).length;
                const totalEngage = allChamps.filter((c) => matchesFearlessVaultMetaClass(c, "engage")).length;
                const openEngage = allChamps.filter((c) => matchesVaultSurvivalClass(c, "engage")).length;
                const totalAdc = allChamps.filter((c) => matchesFearlessVaultMetaClass(c, "marksman")).length;
                const openAdc = allChamps.filter((c) => matchesVaultSurvivalClass(c, "adc")).length;
                const totalAp = allChamps.filter((c) => matchesFearlessVaultMetaClass(c, "ap_carry")).length;
                const openAp = allChamps.filter((c) => matchesVaultSurvivalClass(c, "ap_carry")).length;

                const applyVaultGridFilter = (next: NonNullable<typeof vaultSurvivalFilter>) => {
                  setVaultSurvivalFilter((cur) => (cur === next ? null : next));
                  window.requestAnimationFrame(() =>
                    document
                      .getElementById("draft-champion-grid")
                      ?.scrollIntoView({ behavior: "smooth", block: "center" })
                  );
                };

                const inferBurnRole = (champName: string): Role => {
                  const cm = model.champions[champName];
                  if (!cm) return "mid";
                  return (
                    (Object.entries(cm.active_role_probs) as Array<[Role, number]>).sort((a, b) => b[1] - a[1])[0]?.[0] ??
                    "mid"
                  );
                };

                const gamesMap = new Map<number, FearlessBurnRecord[]>();
                for (const b of burnedFearless) {
                  const arr = gamesMap.get(b.gameNumber) ?? [];
                  arr.push(b);
                  gamesMap.set(b.gameNumber, arr);
                }
                const sortedGameNums = [...gamesMap.keys()].sort((a, b) => a - b);

                return (
                <div id="live-fearless-vault-matrix" className="space-y-4">
                  <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="inline-flex items-center gap-1.5 font-display text-[14.5px] font-extrabold text-[#0B0F17]">
                          <Flame className="h-4 w-4 text-[#D97706]" />
                          <span>Hard Fearless Vault ({burnedFearless.length} Burned)</span>
                        </div>
                        <p className="text-[12px] text-[#667085]">
                          Click any Comfort or Meta Survival chip below to filter the Champion Grid directly to remaining open picks.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <div
                          role="group"
                          aria-label="Fearless Vault grouping"
                          className="inline-flex items-center rounded-lg border border-[#E4E7EC] bg-white p-0.5 font-mono text-[12px] font-bold"
                        >
                          {(
                            [
                              ["game", "By Game"],
                              ["role", "By Role"],
                            ] as const
                          ).map(([mode, lbl]) => (
                            <button
                              key={mode}
                              type="button"
                              aria-pressed={vaultViewMode === mode}
                              onClick={() => setVaultViewMode(mode)}
                              className={`tactical-btn rounded-md px-2 py-0.5 cursor-pointer ${
                                vaultViewMode === mode
                                  ? "bg-[#0B0F17] text-white"
                                  : "text-[#475467] hover:text-[#0B0F17]"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Interactive Comfort & Meta Survival Filter Bar */}
                    <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                      {(
                        [
                          {
                            id: "our_comfort" as const,
                            label: `Our Comfort Left`,
                            val: `${ourOpenComfort}/${ourComfortSet.size}`,
                            tone: "border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]",
                          },
                          {
                            id: "opp_comfort" as const,
                            label: `Opp Comfort Left`,
                            val: `${oppOpenComfort}/${oppComfortSet.size}`,
                            tone: "border-[#FECDD3] bg-[#FFF1F2] text-[#BE123C]",
                          },
                          {
                            id: "frontline" as const,
                            label: `Open Frontline`,
                            val: `${openFrontline}/${totalFrontline}`,
                            tone: openFrontline <= 6 ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]" : "border-[#E4E7EC] bg-white text-[#344054]",
                          },
                          {
                            id: "engage" as const,
                            label: `Open Engage`,
                            val: `${openEngage}/${totalEngage}`,
                            tone: openEngage <= 5 ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]" : "border-[#E4E7EC] bg-white text-[#344054]",
                          },
                          {
                            id: "adc" as const,
                            label: `Open Meta ADC`,
                            val: `${openAdc}/${totalAdc}`,
                            tone: openAdc <= 4 ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]" : "border-[#E4E7EC] bg-white text-[#344054]",
                          },
                          {
                            id: "ap_carry" as const,
                            label: `Open AP Carry`,
                            val: `${openAp}/${totalAp}`,
                            tone: openAp <= 5 ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]" : "border-[#E4E7EC] bg-white text-[#344054]",
                          },
                        ] as const
                      ).map((chip) => {
                        const active = vaultSurvivalFilter === chip.id;
                        return (
                          <button
                            key={chip.id}
                            type="button"
                            aria-pressed={active}
                            data-testid={`vault-filter-${chip.id}`}
                            onClick={() => applyVaultGridFilter(chip.id)}
                            className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[12px] font-semibold cursor-pointer ${
                              active ? "border-[#0284C7] bg-[#0284C7] text-white shadow-xs" : chip.tone
                            }`}
                          >
                            <span className={active ? "text-white" : ""}>{chip.label}</span>
                            <strong className={active ? "text-white" : ""}>{chip.val}</strong>
                          </button>
                        );
                      })}
                      {vaultSurvivalFilter && (
                        <button
                          type="button"
                          onClick={() => setVaultSurvivalFilter(null)}
                          className="font-mono text-[12px] font-bold text-[#667085] hover:text-[#0B0F17] underline cursor-pointer ml-1"
                        >
                          Clear filter
                        </button>
                      )}
                    </div>

                    {/* Clean Matrix Display — Zero Horizontal Scrollbar, Zero Duplicate G1 Labels! */}
                    {burnedFearless.length === 0 ? (
                      <p className="text-[12px] text-[#667085]">
                        No champions burned yet in Game {gameNumber}. Complete Game 1 (or click{" "}
                        <strong>Try G3 Fearless</strong> in the scoreboard) to inspect cross-game locks and comfort damage.
                      </p>
                    ) : vaultViewMode === "game" ? (
                      <div className="space-y-2">
                        {sortedGameNums.map((gn) => {
                          const list = gamesMap.get(gn) ?? [];
                          return (
                            <div
                              key={`vault-game-row-${gn}`}
                              className="rounded-xl border border-[#E4E7EC] bg-white p-2.5 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[12px] font-mono">
                                <span className="font-bold uppercase tracking-wider text-[#B45309]">
                                  Game {gn} Burned ({list.length})
                                </span>
                                <span className="text-[#667085]">
                                  <span className="inline-block h-2 w-2 rounded-full bg-[#0284C7] mr-1 align-middle" />
                                  Our Comfort ·{" "}
                                  <span className="inline-block h-2 w-2 rounded-full bg-[#DC2626] mx-1 align-middle" />
                                  Opp Comfort
                                </span>
                              </div>
                              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                                {list.map((b) => {
                                  const hitOurs = ourComfortSet.has(b.champion);
                                  const hitOpp = oppComfortSet.has(b.champion);
                                  return (
                                    <div
                                      key={`vg-${gn}-${b.champion}`}
                                      className="flex items-center justify-between gap-1.5 rounded-lg border border-[#EEF0F4] bg-[#F8F9FA] px-2 py-1 text-[12px] font-semibold text-[#344054]"
                                    >
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <ChampAvatar
                                          name={b.champion}
                                          ddKey={model.champions[b.champion]?.dd_key}
                                          size="xs"
                                          locale={locale}
                                          className="!h-5 !w-5 opacity-80"
                                        />
                                        <span className="truncate">{b.champion}</span>
                                      </div>
                                      <div className="flex items-center gap-0.5 shrink-0">
                                        {hitOurs && (
                                          <span
                                            title={`Hit ${ourTeam.team_name} ≥3g comfort pool`}
                                            className="h-2 w-2 rounded-full bg-[#0284C7]"
                                          />
                                        )}
                                        {hitOpp && (
                                          <span
                                            title={`Hit ${oppTeam.team_name} ≥3g comfort pool`}
                                            className="h-2 w-2 rounded-full bg-[#DC2626]"
                                          />
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                        {ROLES.map((r) => {
                          const roleBurns = burnedFearless.filter((b) => inferBurnRole(b.champion) === r);
                          return (
                            <div
                              key={`vault-role-col-${r}`}
                              className="rounded-xl border border-[#E4E7EC] bg-white p-2.5 space-y-1.5"
                            >
                              <div className="flex items-center justify-between font-mono text-[12px] font-bold uppercase text-[#475467] border-b border-[#EEF0F4] pb-1">
                                <span>{roleLabel(r, locale)}</span>
                                <span className="text-[#B45309]">{roleBurns.length}</span>
                              </div>
                              {roleBurns.length === 0 ? (
                                <div className="text-[12px] text-[#94A3B8] py-1">None burned</div>
                              ) : (
                                <div className="space-y-1">
                                  {roleBurns.map((b) => (
                                    <div
                                      key={`vr-${r}-${b.champion}`}
                                      className="flex items-center justify-between gap-1 text-[12px] font-semibold text-[#344054]"
                                    >
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <ChampAvatar
                                          name={b.champion}
                                          ddKey={model.champions[b.champion]?.dd_key}
                                          size="xs"
                                          locale={locale}
                                          className="!h-4 !w-4 opacity-80"
                                        />
                                        <span className="truncate">{b.champion}</span>
                                      </div>
                                      <span className="font-mono text-[12px] text-[#667085] shrink-0">
                                        G{b.gameNumber}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <IntelTabs
                    ourTeam={ourTeam}
                    oppTeam={oppTeam}
                    ourLineup={ourLineup}
                    oppLineup={oppLineup}
                    ourMapSide={ourMapSide}
                    ourIsFirstPick={ourIsFirstPick}
                    gameNumber={gameNumber}
                    burnedFearless={burnedSet}
                    oppPicks={oppPicks}
                    fiveAxis={fiveAxis}
                    draftEdge={draftEdge}
                    liveMacro={liveMacro}
                    fsAdvice={fsAdvice}
                    empirical2026={empirical2026}
                    duoThreats={duoThreats}
                    oppBanDiagnoses={oppBanDiagnoses}
                    oppRoleRes={oppRoleRes}
                    top5Pct={top5Pct}
                    winLogLoss={winLogLoss}
                    externalOpenRequest={intelOpenReq}
                    model={model}
                    locale={locale}
                  />
                </div>
                );
              })()}

              {/* TAB 4: NOTES & EXPORT */}
              {dockTab === "notes" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[12.5px] text-[#475467]">
                      Sync private coach notes, scrim reads, and stage exports for{" "}
                      <strong className="text-[#0B0F17]">{ourTeam.team_name} vs {oppTeam.team_name}</strong>.
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyDraftReview}
                        className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-[12px] font-bold text-[#0B0F17] hover:bg-[#F3F5F8] cursor-pointer"
                      >
                        <ClipboardCopy className="h-3.5 w-3.5 text-[#0284C7]" />
                        <span>Copy Draft Review</span>
                      </button>
                      {onPrintStageSheet && (
                        <button
                          type="button"
                          onClick={onPrintStageSheet}
                          className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] cursor-pointer"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>1-Page A4 Stage Sheet</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Private Coach Prep Notes (synced directly with Prep Brief, Scoreboard & Stage Sheet — F2-14) */}
                  <div
                    data-testid="dock-coach-notes-panel"
                    className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#0B0F17]">
                        <StickyNote className="h-3.5 w-3.5 text-[#D97706]" />
                        <span>Coach Notes ({relevantCoachNotes.length})</span>
                      </span>
                      <span className="font-mono text-[12px] text-[#667085]">
                        Local-only · Syncs to A4 Stage Sheet
                      </span>
                    </div>

                    {relevantCoachNotes.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {relevantCoachNotes.map((n) => (
                          <div
                            key={n.id}
                            className="flex items-start justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-white px-2.5 py-1.5 text-[12px]"
                          >
                            <div className="min-w-0">
                              <span className="mr-1.5 rounded bg-[#FFFBEB] border border-[#FDE68A] px-1.5 py-0.5 font-mono text-[12px] font-bold uppercase text-[#B45309]">
                                {n.scope}
                              </span>
                              <strong className="text-[#0B0F17]">{n.target}:</strong>{" "}
                              <span className="text-[#344054]">{n.text}</span>
                            </div>
                            {onDeleteCoachNote && (
                              <button
                                type="button"
                                onClick={() => onDeleteCoachNote(n.id)}
                                aria-label="Delete coach note"
                                className="shrink-0 rounded p-1 text-[#667085] hover:text-[#DC2626] cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[12px] text-[#667085]">
                        No pinned coach notes for this matchup yet — add a team, player, or champion reminder below.
                      </p>
                    )}

                    {onAddCoachNote && (
                      <form onSubmit={handleSubmitCoachNote} className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg border border-[#E4E7EC] bg-white p-0.5 text-[12px]">
                          {(
                            [
                              ["team", "Team"],
                              ["player", "Player"],
                              ["champion", "Champion"],
                            ] as const
                          ).map(([sc, lbl]) => (
                            <button
                              key={`dock-note-scope-${sc}`}
                              type="button"
                              onClick={() => {
                                setNoteScope(sc);
                                if (sc === "team") setNoteTarget(oppTeam.team_name);
                                else if (sc === "player") setNoteTarget(oppLineup.mid?.player_name ?? "");
                                else setNoteTarget(slotSuggestions[0]?.champion ?? ourPicks[0] ?? "");
                              }}
                              className={`rounded-md px-2 py-1 font-semibold cursor-pointer ${
                                noteScope === sc
                                  ? "bg-[#0B0F17] text-white"
                                  : "text-[#475467] hover:text-[#0B0F17]"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <input
                          data-testid="dock-coach-note-target"
                          type="text"
                          aria-label="Dock coach note target"
                          value={noteTarget}
                          onChange={(e) => setNoteTarget(e.target.value)}
                          placeholder={
                            noteScope === "team"
                              ? oppTeam.team_name
                              : noteScope === "player"
                                ? oppLineup.mid?.player_name ?? "Player"
                                : slotSuggestions[0]?.champion ?? "Champion"
                          }
                          className="w-36 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[12px] text-[#0B0F17] placeholder:text-[#667085] focus:border-[#0284C7] focus:outline-none"
                        />
                        <input
                          data-testid="dock-coach-note-text"
                          type="text"
                          aria-label="Dock coach note text"
                          value={noteDraftText}
                          onChange={(e) => setNoteDraftText(e.target.value)}
                          placeholder="e.g., Ban Ryze if they take Red + 1st Pick..."
                          className="min-w-[200px] flex-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[12px] text-[#0B0F17] placeholder:text-[#667085] focus:border-[#0284C7] focus:outline-none"
                        />
                        <button
                          type="submit"
                          data-testid="dock-coach-note-submit"
                          disabled={!noteDraftText.trim()}
                          className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-[#0284C7] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] disabled:opacity-45 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Pin Note</span>
                        </button>
                      </form>
                    )}
                  </div>

                  {onAddScrimIntel && (
                    <ScrimIntelBar
                      oppTeam={oppTeam}
                      oppLineup={oppLineup}
                      entries={oppScrimIntel}
                      onAdd={onAddScrimIntel}
                      onAddBatch={onAddScrimIntelBatch}
                      onDelete={onDeleteScrimIntel ?? (() => {})}
                      model={model}
                      locale={locale}
                      compact
                    />
                  )}
                </div>
              )}
            </div>
          </section>
        );
      })()}
    </>
  );
}
