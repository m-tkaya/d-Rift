"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Ban,
  Bot,
  ChevronDown,
  ClipboardCopy,
  Compass,
  FileSearch,
  Flame,
  Layers,
  Play,
  Plus,
  Printer,
  Radar,
  Shield,
  ShieldAlert,
  Swords,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { RiftMacroMap } from "./RiftMacroMap";
import { ScrimIntelBar } from "./ScrimIntelBar";
import { EvidenceGradeBadge, StageReveal, TeamCrest } from "./TacticalPrimitives";
import { TargetPriorityDumbbellCard } from "./TargetPriorityDumbbellCard";
import { Term } from "./Term";
import {
  buildOpponentBrief,
  formatBriefMarkdown,
  resolveSymmetricH2H,
  type BriefItem,
  type BriefItemKind,
} from "@/lib/brief-engine";
import {
  getRelevantCoachNotes,
  type CoachNote,
  type CoachNoteScope,
} from "@/lib/coach-notes";
import {
  computeOpponentTargetDumbbell,
  countPlayerOverrides,
  findMirrorPlayers,
  getTeamScrimIntel,
  shortTeamLabel,
  summarizeScrimIntelLine,
  type PlayerChampOverrideMap,
  type ScrimIntelEntry,
  type ScrimThreatLevel,
} from "@/lib/pro-coach";
import { ROLES } from "@/lib/draft-engine";
import { fmtWL, possessive, roleLabel, t } from "@/lib/i18n";
import type { ScoutingSubTab } from "@/lib/search-engine";
import type {
  ActiveWorkspace,
  Bo5GamePlan,
  DraftModelBundle,
  EvidenceSelection,
  FilmRoomQuery,
  Locale,
  MatchFormat,
  PatchIntelBundle,
  PlayerProfile,
  Role,
  ScenarioKey,
  ShowcaseSeries,
  TeamDossier,
  TeamsIndexBundle,
} from "@/lib/types";

interface PrepBriefProps {
  teamsIndex: TeamsIndexBundle;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  bo5Plans: Bo5GamePlan[];
  bo3Plans?: Bo5GamePlan[];
  playerOverrides?: PlayerChampOverrideMap;
  onOpenPlayerPool?: (side: "our" | "opp", role: Role) => void;
  onOpenTeamPicker: (side: "our" | "opp") => void;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  onSelectMatchupPair?: (ourId: string, oppId: string) => void;
  onSwapTeams: () => void;
  matchFormat?: MatchFormat;
  onChangeMatchFormat?: (fmt: MatchFormat) => void;
  onNavigate: (ws: ActiveWorkspace) => void;
  onDrillDown: (opts: {
    workspace: ActiveWorkspace;
    subTab?: ScoutingSubTab;
    scenario?: ScenarioKey;
    focusSide?: "our" | "opp";
  }) => void;
  onInspectEvidence: (sel: EvidenceSelection) => void;
  onOpenPatchIntel: (opts: { mode: "patch" | "tournament"; patch?: string; tournament?: string }) => void;
  onOpenFilmRoom: (q: FilmRoomQuery) => void;
  onLoadShowcaseGame: (series: ShowcaseSeries, gameIdx: number, openAudit?: boolean) => void;
  onStartAiSparring: () => void;
  onPrintStageSheet: () => void;
  coachNotes: CoachNote[];
  onAddCoachNote: (scope: CoachNoteScope, target: string, text: string) => void;
  onDeleteCoachNote: (id: string) => void;
  scrimIntel: ScrimIntelEntry[];
  onAddScrimIntel: (entry: {
    teamId: string;
    teamName: string;
    playerName: string;
    role: Role;
    champion: string;
    threat: ScrimThreatLevel;
    note?: string;
  }) => void;
  onAddScrimIntelBatch?: (
    entries: Array<{
      teamId: string;
      teamName: string;
      playerName: string;
      role: Role;
      champion: string;
      threat: ScrimThreatLevel;
      note?: string;
    }>
  ) => void;
  onDeleteScrimIntel: (id: string) => void;
  showcaseSeries: ShowcaseSeries[];
  patchIntel: PatchIntelBundle;
  model: DraftModelBundle;
  top5Pct?: string;
  locale: Locale;
}

const KIND_STYLE: Record<
  BriefItemKind,
  {
    Icon: React.ComponentType<{ className?: string }>;
    pillCls: string;
    iconCls: string;
  }
> = {
  ban: {
    Icon: Ban,
    pillCls: "bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]",
    iconCls: "text-[#E11D48]",
  },
  protect: {
    Icon: Shield,
    pillCls: "bg-[#F0F9FF] text-[#0369A1] border-[#BAE6FD]",
    iconCls: "text-[#0284C7]",
  },
  side: {
    Icon: ArrowLeftRight,
    pillCls: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
    iconCls: "text-[#D97706]",
  },
  macro: {
    Icon: Compass,
    pillCls: "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]",
    iconCls: "text-[#059669]",
  },
  fearless: {
    Icon: Flame,
    pillCls: "bg-[#F3F5F8] text-[#344054] border-[#CBD5E1]",
    iconCls: "text-[#D97706]",
  },
};

/**
 * Step 1 — 60-Second Matchup Prep Brief (V6 "Prep -> Plan -> Draft").
 * Gives a pro LoL coach 5 plain-language, evidence-verified game plan calls above the fold
 * with clickable match receipts, direct drill-downs, and 1-click transition to Bo5 Plan & Live Draft.
 */
export function PrepBrief({
  teamsIndex,
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  bo5Plans,
  bo3Plans,
  playerOverrides = {},
  onOpenPlayerPool,
  onOpenTeamPicker,
  onSelectOurTeam,
  onSelectOppTeam,
  onSelectMatchupPair,
  onSwapTeams,
  matchFormat = "bo5",
  onChangeMatchFormat,
  onNavigate,
  onDrillDown,
  onInspectEvidence,
  onOpenPatchIntel,
  onOpenFilmRoom,
  onLoadShowcaseGame,
  onStartAiSparring,
  onPrintStageSheet,
  coachNotes,
  onAddCoachNote,
  onDeleteCoachNote,
  scrimIntel,
  onAddScrimIntel,
  onAddScrimIntelBatch,
  onDeleteScrimIntel,
  showcaseSeries,
  patchIntel,
  model,
  top5Pct,
  locale,
}: PrepBriefProps) {
  const [noteInput, setNoteInput] = useState("");
  const [noteFormOpen, setNoteFormOpen] = useState(false);
  const [briefPerspective, setBriefPerspective] = useState<"attack" | "self_scout">("attack");

  useEffect(() => {
    setBriefPerspective("attack");
  }, [ourTeam.team_id, oppTeam.team_id]);

  const isSelfScout = briefPerspective === "self_scout";
  const oppShort = shortTeamLabel(oppTeam, ourTeam, "Opp");

  const featuredMatchups = useMemo(() => {
    const findId = (needle: string) =>
      teamsIndex.teams.find((tm) => tm.team_name.toLowerCase().includes(needle.toLowerCase()))?.team_id;
    const candidates: Array<{ label: string; tag: string; a?: string; b?: string }> = [
      { label: "Cloud9 Kia vs LYON", tag: "LCS Playoffs", a: findId("Cloud9"), b: findId("LYON") },
      { label: "Cloud9 Kia vs FlyQuest", tag: "LCS", a: findId("Cloud9"), b: findId("FlyQuest") },
      { label: "T1 vs Gen.G", tag: "LCK", a: findId("T1"), b: findId("Gen.G") },
      { label: "G2 Esports vs Karmine Corp", tag: "LEC", a: findId("G2 Esports"), b: findId("Karmine") },
    ];
    return candidates.filter((c): c is { label: string; tag: string; a: string; b: string } => Boolean(c.a && c.b));
  }, [teamsIndex.teams]);

  const briefOurTeam = isSelfScout ? oppTeam : ourTeam;
  const briefOppTeam = isSelfScout ? ourTeam : oppTeam;
  const briefOurLineup = isSelfScout ? oppLineup : ourLineup;
  const briefOppLineup = isSelfScout ? ourLineup : oppLineup;

  const briefItems = useMemo(() => {
    const activePlans = matchFormat === "bo3" && bo3Plans ? bo3Plans : bo5Plans;
    return buildOpponentBrief({
      ourTeam: briefOurTeam,
      oppTeam: briefOppTeam,
      ourLineup: briefOurLineup,
      oppLineup: briefOppLineup,
      model,
      teamsIndex,
      locale,
      bo5Plans: isSelfScout ? undefined : activePlans,
      matchFormat,
      perspective: isSelfScout ? "self_scout" : "attack",
    });
  }, [
    isSelfScout,
    briefOurTeam,
    briefOppTeam,
    briefOurLineup,
    briefOppLineup,
    model,
    teamsIndex,
    locale,
    bo5Plans,
    bo3Plans,
    matchFormat,
  ]);

  const prepDumbbellReport = useMemo(() => {
    if (matchFormat === "bo1") return null;
    const fmt = matchFormat === "bo3" ? "bo3" : "bo5";
    const activePlans = fmt === "bo3" && bo3Plans ? bo3Plans : bo5Plans;
    return computeOpponentTargetDumbbell({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      plans: activePlans,
      format: fmt,
      model,
      simulations: 240,
    });
  }, [matchFormat, ourTeam, oppTeam, ourLineup, oppLineup, bo3Plans, bo5Plans, model]);

  // Dynamic Hero Splash keyed to opponent's #1 priority denial threat
  const heroChamp = useMemo(() => {
    const threatChamp =
      briefItems.find((i) => i.kind === "ban")?.champions[0] ??
      briefOppTeam.how_to_win.find((c) => c.type === "priority_denial" && c.champion)?.champion;
    if (threatChamp && model.champions[threatChamp]) {
      return model.champions[threatChamp];
    }
    return Object.values(model.champions).sort((a, b) => b.patch_presence - a.patch_presence)[0];
  }, [briefItems, briefOppTeam, model.champions]);

  const h2h = useMemo(() => resolveSymmetricH2H(ourTeam, oppTeam), [ourTeam, oppTeam]);

  const oppScrimIntel = useMemo(
    () => getTeamScrimIntel(scrimIntel, oppTeam.team_id),
    [scrimIntel, oppTeam.team_id]
  );
  const scrimBriefSummary = useMemo(
    () => summarizeScrimIntelLine(oppScrimIntel, oppTeam.team_name, locale),
    [oppScrimIntel, oppTeam.team_name, locale]
  );

  const matchupNotes = useMemo(
    () =>
      getRelevantCoachNotes(coachNotes, {
        ourTeamName: ourTeam.team_name,
        oppTeamName: oppTeam.team_name,
        playerNames: [
          ...Object.values(ourLineup).map((p) => p.player_name),
          ...Object.values(oppLineup).map((p) => p.player_name),
        ],
        champions: briefItems.flatMap((i) => i.champions),
      }),
    [coachNotes, ourTeam.team_name, oppTeam.team_name, ourLineup, oppLineup, briefItems]
  );

  const recentProGames = useMemo(() => {
    const out: Array<{
      series: ShowcaseSeries;
      gameIdx: number;
      date: string;
      patch: string;
      blueName: string;
      redName: string;
      blueWon: boolean;
      bluePicks: string[];
      redPicks: string[];
      gameNumber: number;
    }> = [];
    for (const sr of showcaseSeries) {
      for (let gi = sr.games.length - 1; gi >= 0; gi--) {
        const gm = sr.games[gi];
        const t1IsBlue = gm.team1_side === "blue";
        const blueId = t1IsBlue ? sr.team1_id : sr.team2_id;
        const redId = t1IsBlue ? sr.team2_id : sr.team1_id;
        out.push({
          series: sr,
          gameIdx: gi,
          date: sr.date,
          patch: gm.patch,
          blueName: t1IsBlue ? sr.team1_name : sr.team2_name,
          redName: t1IsBlue ? sr.team2_name : sr.team1_name,
          blueWon: gm.winner_team_id === blueId,
          bluePicks: gm.draft_actions
            .filter((a) => a.type === "pick" && a.team_id === blueId)
            .map((a) => a.champion)
            .slice(0, 5),
          redPicks: gm.draft_actions
            .filter((a) => a.type === "pick" && a.team_id === redId)
            .map((a) => a.champion)
            .slice(0, 5),
          gameNumber: gm.game_number,
        });
      }
    }
    return out.slice(0, 4);
  }, [showcaseSeries]);

  const handleCopyBrief = () => {
    const md = formatBriefMarkdown({
      ourTeam: briefOurTeam,
      oppTeam: briefOppTeam,
      items: briefItems,
      locale,
      h2h: isSelfScout ? resolveSymmetricH2H(oppTeam, ourTeam) : h2h,
      coachNotes: matchupNotes,
      scrimIntel: isSelfScout ? [] : oppScrimIntel,
    });
    navigator.clipboard
      ?.writeText(md)
      .then(() => toast.success(t(locale, "coach_brief_copied")))
      .catch(() => toast.error("Clipboard access blocked."));
  };

  const handleOpenEvidence = (item: BriefItem) => {
    const wilsonText = item.evidence.wilson90
      ? ` · 90% CI ${Math.round(item.evidence.wilson90[0] * 100)}–${Math.round(item.evidence.wilson90[1] * 100)}%`
      : "";
    const resolvedTeamId =
      item.evidence.teamId ??
      (item.kind === "protect" ? briefOurTeam.team_id : briefOppTeam.team_id);
    onInspectEvidence({
      title: item.headline,
      subtitle: `${item.evidence.label}${wilsonText}`,
      teamId: resolvedTeamId,
      teamName: item.evidence.teamName,
      champion: item.evidence.champion,
      receiptIds: item.evidence.receiptIds,
      gameLog: item.evidence.gameLog,
      totalK: item.evidence.k,
      totalN: item.evidence.n,
      totalLabel: item.evidence.label,
      secondaryGroup: item.evidence.secondaryGroup,
    });
  };

  const handleSubmitNote = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = noteInput.trim();
    if (!trimmed) return;
    onAddCoachNote("team", oppTeam.team_name, trimmed);
    setNoteInput("");
    toast.success(
      "Coach note saved (synced to Stage Sheet).",
      { duration: 1800 }
    );
  };

  const isBo1 = matchFormat === "bo1";
  const isBo3 = matchFormat === "bo3";
  const formatBadgeLabel = isBo1
    ? "Bo1 · Single Game"
    : isBo3
      ? "Bo3 · Hard Fearless"
      : "Bo5 · Hard Fearless";

  const executiveVerdict = useMemo(() => {
    const ban = briefItems.find((i) => i.kind === "ban")?.headline;
    const side = briefItems.find((i) => i.kind === "side")?.headline;
    const fearless = !isBo1 ? briefItems.find((i) => i.kind === "fearless")?.headline : undefined;
    const parts = [ban, side, fearless]
      .filter((s): s is string => Boolean(s))
      .map((s) => s.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s*—.*$/, "").trim());
    return parts.join(" · ");
  }, [briefItems, isBo1]);

  return (
    <div className="space-y-3">
      {/* ================= 1. CLOUD9 EDITORIAL STUDIO MATCHUP HEADER ================= */}
      <section className="bento-card relative overflow-hidden rounded-2xl px-4 py-3 sm:px-5 sm:py-3.5">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] bg-[#0284C7]" />

        <div className="space-y-2.5">
          {/* Top Row: Featured Matchup Presets + Verified AI Accuracy + Patch */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {featuredMatchups.map((m) => {
                const isSelected = ourTeam.team_id === m.a && oppTeam.team_id === m.b;
                return (
                  <button
                    key={m.label}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (onSelectMatchupPair) {
                        onSelectMatchupPair(m.a, m.b);
                      } else {
                        onSelectOurTeam(m.a);
                        onSelectOppTeam(m.b);
                      }
                    }}
                    className={`tactical-btn inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] cursor-pointer ${
                      isSelected
                        ? "border-[#0B0F17] bg-[#0B0F17] text-white font-semibold"
                        : "border-[#E4E7EC] bg-[#F8F9FA] text-[#344054] font-medium hover:border-[#CBD5E1] hover:bg-white hover:text-[#0B0F17]"
                    }`}
                  >
                    <span>{m.label}</span>
                    <span className={`text-[10px] ${isSelected ? "text-[#7DD3FC] font-semibold" : "text-[#667085]"}`}>
                      {m.tag}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {top5Pct && (
                <div className="relative group hidden md:inline-flex">
                  <button
                    type="button"
                    onClick={() => onNavigate("proof")}
                    title={`2026 holdout: predicts the next pro ban/pick inside its Top 5 calls ${top5Pct}% of the time (8,860 pro turns across 1,697 official GRID matches). Click to open Proof Lab.`}
                    className="tactical-btn inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#047857] hover:bg-[#D1FAE5] tabular-nums cursor-pointer"
                  >
                    <span>{top5Pct}% Draft AI (Top-5) · 1,697 Pro Games</span>
                  </button>
                  <div
                    role="tooltip"
                    className="pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity duration-150 absolute top-full right-0 mt-1.5 z-30 w-72 rounded-xl border border-[#E4E7EC] bg-white p-2.5 text-left shadow-xl"
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#059669]">
                      Verified 2026 Draft Accuracy
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#344054]">
                      Predicts the opponent&apos;s next pro ban or pick inside its Top 5 calls{" "}
                      <strong className="text-[#0B0F17]">{top5Pct}%</strong> of the time across 8,860
                      held-out 2026 turns (1,697 official GRID matches). Click to inspect Proof Lab →
                    </p>
                  </div>
                </div>
              )}
              {!ourTeam.has_2026 && !oppTeam.has_2026 ? (
                <button
                  type="button"
                  onClick={() => onOpenPatchIntel({ mode: "patch" })}
                  title={`Both teams are 2025 Season rosters (latest GRID patch: ${patchIntel.latest_patch}) — click to browse 2025 & 2026 patch history`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#B45309] hover:bg-[#FEF3C7] cursor-pointer"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#D97706]" />
                  2025 Era · v15.x Roster
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenPatchIntel({ mode: "patch", patch: patchIntel.latest_patch })}
                  title={`Latest official GRID pro match patch (${patchIntel.latest_patch}) — click to open Patch Intel`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F5F8] border border-[#E4E7EC] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17] cursor-pointer"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0284C7]" />
                  Patch {patchIntel.latest_patch}
                </button>
              )}
            </div>
          </div>

          {/* Matchup Headline + 3-Second Coach Verdict + Primary Format Action */}
          <StageReveal
            transitionKey={`${ourTeam.team_id}-${oppTeam.team_id}-${matchFormat}`}
            className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
          >
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-broadcast text-[26px] sm:text-[32px] font-extrabold uppercase tracking-[-0.02em] text-[#0B0F17] leading-none flex flex-wrap items-center gap-x-2">
                  <button
                    type="button"
                    onClick={() => onOpenTeamPicker("our")}
                    title={`Switch our team (${ourTeam.team_name})`}
                    className="inline-flex items-center gap-2 hover:text-[#0284C7] transition-colors cursor-pointer"
                  >
                    <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="sm" />
                    <span>{ourTeam.team_name}</span>
                  </button>
                  <span className="text-[#94A3B8] font-semibold text-[0.58em]">VS</span>
                  <button
                    type="button"
                    onClick={() => onOpenTeamPicker("opp")}
                    title={`Switch opponent (${oppTeam.team_name})`}
                    className="inline-flex items-center gap-2 hover:text-[#E11D48] transition-colors cursor-pointer"
                  >
                    <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="sm" />
                    <span>{oppTeam.team_name}</span>
                  </button>
                </h1>
                <span
                  data-testid="prep-format-badge"
                  className="inline-flex items-center rounded-md border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#0369A1]"
                >
                  {formatBadgeLabel}
                </span>
              </div>

              {executiveVerdict && (
                <p
                  data-testid="prep-verdict-line"
                  className="text-[13px] font-medium text-[#344054] leading-snug max-w-[78ch]"
                >
                  <span
                    className={`mr-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                      isSelfScout
                        ? "bg-[#FFFBEB] border border-[#FDE68A] text-[#B45309]"
                        : "bg-[#0B0F17] text-white"
                    }`}
                  >
                    {isSelfScout ? "Opp Attack Plan" : "Verdict"}
                  </span>
                  {executiveVerdict}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-[#667085] tabular-nums">
                <span>
                  <Term id="elo" locale={locale}>Elo</Term>{" "}
                  <strong className="text-[#0B0F17] font-semibold">{Math.round(ourTeam.elo)}</strong> vs{" "}
                  <strong className="text-[#0B0F17] font-semibold">{Math.round(oppTeam.elo)}</strong>
                </span>
                <span className="text-[#CBD5E1]">·</span>
                {h2h ? (
                  <span>
                    <Term id="h2h" locale={locale}>H2H</Term>{" "}
                    <strong className="text-[#0284C7] font-semibold">
                      {h2h.series_wins}–{h2h.series_losses} series
                    </strong>{" "}
                    <span>
                      ({fmtWL(h2h.wins, h2h.games - h2h.wins, locale)})
                    </span>
                  </span>
                ) : (
                  <span>
                    {ourTeam.has_2026 === false && oppTeam.has_2026 === false
                      ? "No prior 2025 meeting"
                      : "First 2026 meeting"}
                  </span>
                )}
                <span className="text-[#CBD5E1]">·</span>
                <span>
                  Opp Coach:{" "}
                  <strong className="text-[#0B0F17] font-semibold">
                    {oppTeam.coach_dna.active_regime.head_coach}
                  </strong>
                </span>
              </div>
            </div>

            {/* Clean Primary Action Pair (no duplicate team pickers!) */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onSwapTeams}
                aria-label={t(locale, "swap_teams")}
                title={t(locale, "swap_teams")}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-2.5 py-2 text-[12px] font-semibold text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17] cursor-pointer"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-[#0284C7]" />
                <span className="hidden sm:inline">Swap</span>
              </button>
              <button
                type="button"
                data-testid="prep-hero-primary-cta"
                onClick={() => onNavigate(isBo1 ? "draft" : isBo3 ? "bo3" : "plan")}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3.5 py-2 text-[12.5px] font-bold text-white hover:bg-[#0369A1] shadow-[0_2px_8px_-2px_rgba(2,132,199,0.45)] cursor-pointer"
              >
                <span>
                  {isBo1 ? "Launch Live Bo1 Draft" : isBo3 ? "Plan Bo3 Series" : "Plan Bo5 Series"}
                </span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </StageReveal>
        </div>
      </section>

      {ourTeam.has_2026 !== oppTeam.has_2026 && (
        <div
          role="note"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-[12px] text-[#92400E]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#D97706]" />
          <span>
            <strong>Cross-Season Matchup:</strong>{" "}
            {ourTeam.team_name} ({ourTeam.active_era_label}) vs {oppTeam.team_name} ({oppTeam.active_era_label}).{" "}
            2025-only rosters have 0 games under 2026 <em>First Selection</em> (Red+FP / Blue+SP) — interpret side/order & patch-meta gaps accordingly.
          </span>
        </div>
      )}

      {(() => {
        const mirrorList = findMirrorPlayers(ourLineup, oppLineup);
        if (mirrorList.length === 0) return null;
        return (
          <div
            role="note"
            data-testid="mirror-player-warning"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-[12px] text-[#92400E]"
          >
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              <strong>Cross-Era Roster Overlap:</strong>{" "}
              {mirrorList.map((m) => `${m.playerName} (${roleLabel(m.ourRole, locale)})`).join(", ")}{" "}
              appears on both active rosters across different splits — swap a sub or compare same-split rosters for a live match.
            </span>
          </div>
        );
      })()}

      {/* ================= 2. 60-SECOND GAME PLAN CARD (5 PLAIN-LANGUAGE CALLS) ================= */}
      <section
        data-tour="prep-gameplan"
        className="scroll-mt-24 bento-card rounded-2xl overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E4E7EC] px-5 py-2.5 sm:px-6">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-[18px] font-extrabold tracking-[-0.02em] text-[#0B0F17]">
                {t(locale, "prep_gameplan_title")}
              </h2>
              <span className="rounded-md border border-[#E4E7EC] bg-[#F3F5F8] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#344054]">
                {isBo1 ? "Bo1 · 1 Game" : isBo3 ? "Bo3 · 3 Games" : "Bo5 · 5 Games"}
              </span>
            </div>
            <p className="text-[12px] text-[#667085]">
              {isBo1
                ? "Single-game stage draft brief from official GRID telemetry — zero Fearless carryover."
                : t(locale, "prep_gameplan_sub")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Local Perspective Toggle */}
            <div
              role="group"
              aria-label="Brief perspective"
              className="inline-flex items-center rounded-lg border border-[#E2E5EC] bg-[#EEF0F4] p-0.5 text-[11.5px]"
            >
              <button
                type="button"
                aria-pressed={!isSelfScout}
                onClick={() => setBriefPerspective("attack")}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                  !isSelfScout
                    ? "bg-[#0E1014] text-white shadow-xs"
                    : "text-[#0F172A] hover:bg-white/70"
                }`}
              >
                <span className="whitespace-nowrap">
                  {t(locale, "brief_mode_attack")} {oppTeam.team_name}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={isSelfScout}
                onClick={() => setBriefPerspective("self_scout")}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                  isSelfScout
                    ? "bg-[#D97706] text-white shadow-xs"
                    : "text-[#0F172A] hover:bg-white/70"
                }`}
              >
                <ShieldAlert className={`h-3.5 w-3.5 ${isSelfScout ? "text-white" : "text-[#D97706]"}`} />
                <span>{t(locale, "brief_mode_self_scout")}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopyBrief}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#D8DCE6] bg-[#F8F9FB] px-3 py-1.5 text-[12px] font-semibold text-[#0F172A] hover:bg-[#EEF0F4] cursor-pointer"
            >
              <ClipboardCopy className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>{t(locale, "prep_cta_copy")}</span>
            </button>
            <button
              type="button"
              data-tour="prep-print"
              onClick={onPrintStageSheet}
              aria-label={t(locale, "whiteboard_btn")}
              title={t(locale, "whiteboard_btn")}
              className="scroll-mt-24 tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#D8DCE6] bg-[#F8F9FB] px-3 py-1.5 text-[12px] font-semibold text-[#0F172A] hover:bg-[#EEF0F4] cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5 text-[#475569]" />
              <span className="hidden sm:inline">{t(locale, "whiteboard_btn")}</span>
            </button>
          </div>
        </div>

        {/* Non-Mutating Self-Scout Perspective Banner */}
        {isSelfScout && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#FDE68A] bg-[#FFFBEB] px-5 py-2.5 sm:px-6 text-[12px]">
            <div className="flex items-center gap-2 min-w-0 text-[#92400E]">
              <ShieldAlert className="h-4 w-4 shrink-0 text-[#D97706]" />
              <span>
                <strong className="text-[#0F172A]">{t(locale, "brief_self_scout_banner_title")}</strong>{" "}
                How {oppTeam.team_name} can attack {ourTeam.team_name} — your active team stays locked as {ourTeam.team_name}{" "}
                {isBo1
                  ? "in Live Bo1 Draft."
                  : isBo3
                    ? "across Bo3 Plan & Live Draft."
                    : "across Bo5 Plan & Live Draft."}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setBriefPerspective("attack")}
              className="tactical-btn shrink-0 rounded-lg border border-[#F59E0B] bg-white px-2.5 py-1 text-[11.5px] font-bold text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
            >
              {t(locale, "brief_return_attack")}
            </button>
          </div>
        )}

        {/* 5 Scannable Rows */}
        <div className="divide-y divide-[#EEF0F4]">
          {!isSelfScout && scrimBriefSummary && oppScrimIntel.length > 0 && (
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5 bg-[#F5F3FF]/70 px-5 py-4 sm:px-6">
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="flex flex-col items-start gap-2 shrink-0 w-[108px] sm:w-[116px]">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[#DDD6FE] bg-white px-2 py-0.5 text-[10.5px] font-bold tracking-wide text-[#6D28D9]">
                    <Radar className="h-3 w-3 shrink-0 text-[#7C3AED]" />
                    <span>SCRIM INTEL</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {oppScrimIntel.slice(0, 2).map((entry) => (
                      <ChampAvatar
                        key={entry.id}
                        name={entry.champion}
                        ddKey={model.champions[entry.champion]?.dd_key}
                        size="sm"
                      />
                    ))}
                  </div>
                </div>
                <div className="min-w-0 flex-1 max-w-[68ch]">
                  <h3 className="text-[15px] font-bold text-[#0F172A] leading-snug">
                    {scrimBriefSummary.headline}
                  </h3>
                  <p className="mt-1 text-[13px] text-[#475569] leading-relaxed">
                    {scrimBriefSummary.detail}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap md:flex-col md:items-end items-center justify-between gap-2 shrink-0 pl-0 md:pl-4">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD6FE] bg-white px-2.5 py-1 text-[11px] font-bold text-[#6D28D9]">
                  Coach Scrim Read · Local
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate("draft")}
                  className="text-[11.5px] font-semibold text-[#6D28D9] hover:text-[#4C1D95] transition-colors cursor-pointer"
                >
                  Test in Live Draft →
                </button>
              </div>
            </div>
          )}
          {briefItems.map((item, idx) => {
            const isBo1SingleGameRow = isBo1 && item.kind === "fearless";
            const style = KIND_STYLE[item.kind];
            const Icon = isBo1SingleGameRow ? Swords : style.Icon;
            const wilsonRange = item.evidence.wilson90
              ? `${Math.round(item.evidence.wilson90[0] * 100)}–${Math.round(item.evidence.wilson90[1] * 100)}%`
              : null;
            const displayTag = item.tag;
            const displayHeadline = item.headline;
            const displayDetail = item.detail;
            const drillLabel = isBo1SingleGameRow
              ? "Launch Live Bo1 Draft →"
              : item.kind === "fearless" && isBo3
                ? "Open Bo3 plan →"
                : item.drillDown.label;

            return (
              <div
                key={item.kind}
                className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 px-5 py-2.5 sm:px-6 broadcast-row-hover transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {/* Category Tag + Avatars */}
                  <div className="flex flex-col items-start gap-1.5 shrink-0 w-[108px] sm:w-[116px]">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-bold tracking-wide ${style.pillCls}`}
                    >
                      <Icon className={`h-3 w-3 shrink-0 ${style.iconCls}`} />
                      <span>{displayTag}</span>
                    </span>
                    {item.kind === "side" && (ourTeam.has_2026 || oppTeam.has_2026) && (
                      <span className="font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#B45309]">
                        2026 · Side ≠ Pick
                      </span>
                    )}
                    {!isBo1SingleGameRow && item.champions.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        {item.champions.slice(0, 2).map((champ) => {
                          const avatarTeamId =
                            item.evidence.teamId ??
                            (item.kind === "protect"
                              ? briefOurTeam.team_id
                              : briefOppTeam.team_id);
                          const avatarTeamName =
                            item.evidence.teamName ||
                            (item.kind === "protect"
                              ? briefOurTeam.team_name
                              : briefOppTeam.team_name);
                          return (
                            <button
                              key={champ}
                              type="button"
                              onClick={() =>
                                onOpenFilmRoom({
                                  champion: champ,
                                  teamId: avatarTeamId,
                                  teamName: avatarTeamName,
                                })
                              }
                              aria-label={`${champ} — ${t(locale, "film_inspect_champ_hint")}`}
                              title={`${champ} — ${t(locale, "film_inspect_champ_hint")}`}
                              className="tactical-btn rounded-lg cursor-pointer hover:ring-2 hover:ring-[#0284C7]/50"
                            >
                              <ChampAvatar
                                name={champ}
                                ddKey={model.champions[champ]?.dd_key}
                                size="sm"
                              />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Plain-Language Call */}
                  <div className="min-w-0 flex-1 max-w-[68ch]">
                    <h3 className="text-[14.5px] font-bold text-[#0B0F17] leading-snug">
                      {displayHeadline}
                    </h3>
                    <p className="mt-0.5 text-[12.5px] text-[#475467] leading-snug">
                      {displayDetail}
                    </p>
                    {item.kind === "ban" && item.fallbacks && item.fallbacks.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wide text-[#64748B]">
                          Likely backups when {item.fallbacks[0].forChampion} is gone
                          {!isSelfScout && (
                            <span className="ml-1.5 font-normal normal-case tracking-normal text-[#94A3B8]">
                              (red = danger · green = favorable)
                            </span>
                          )}
                          :
                        </span>
                        {item.fallbacks.slice(0, 3).map((fb) => {
                          const wrPct = Math.round(fb.wr * 100);
                          const losses = Math.max(0, fb.games - fb.wins);
                          const isDanger = !isSelfScout && wrPct >= 70 && fb.games >= 3;
                          const isGood = !isSelfScout && wrPct < 45;
                          const recordCls = isSelfScout
                            ? wrPct >= 60 && fb.games >= 2
                              ? "text-[#047857] font-semibold"
                              : wrPct < 45 && fb.games >= 2
                                ? "text-[#DC2626] font-semibold"
                                : "text-[#475569]"
                            : isDanger
                              ? "text-[#DC2626] font-bold"
                              : isGood
                                ? "text-[#047857] font-semibold"
                                : "text-[#475569]";
                          return (
                            <button
                              key={`${fb.playerName}-${fb.champion}`}
                              type="button"
                              onClick={() =>
                                onOpenFilmRoom({
                                  champion: fb.champion,
                                  playerName: fb.playerName,
                                  teamId: item.evidence.teamId ?? briefOppTeam.team_id,
                                  teamName: item.evidence.teamName || briefOppTeam.team_name,
                                })
                              }
                              title={`Played by ${fb.playerName} in ${fb.games} games when ${fb.forChampion} was banned/burned (${fb.wins}W–${losses}L, ${wrPct}% WR) — click for film`}
                              className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] font-medium text-[#0F172A] cursor-pointer tabular-nums ${
                                isDanger
                                  ? "border-[#FECACA] bg-[#FEF2F2]"
                                  : isGood
                                    ? "border-[#A7F3D0] bg-[#ECFDF5]"
                                    : "border-[#D8DCE6] bg-[#F8F9FB] hover:border-[#1D4ED8]/60"
                              }`}
                            >
                              <ChampAvatar
                                name={fb.champion}
                                ddKey={model.champions[fb.champion]?.dd_key}
                                size="xs"
                                className="!h-4 !w-4"
                              />
                              <span className="font-semibold">{fb.champion}</span>
                              <span className={`font-mono text-[10.5px] ${recordCls}`}>
                                {fb.wins}W–{losses}L ({wrPct}%)
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Clickable Evidence Receipt Chip + Drill-Down Link */}
                <div className="flex flex-wrap md:flex-col md:items-end items-center justify-between gap-2 shrink-0 pl-0 md:pl-4">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-tour={idx === 0 ? "prep-evidence-chip" : undefined}
                      onClick={() => handleOpenEvidence(item)}
                      title={`${item.evidence.label}${wilsonRange ? ` · 90% confidence range: ${wilsonRange}` : ""} — ${t(locale, "click_for_receipts")}`}
                      className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8F9FB] px-2.5 py-1 text-[11.5px] font-semibold text-[#0F172A] hover:border-[#1D4ED8] hover:bg-[#EFF6FF] cursor-pointer tabular-nums"
                    >
                      <FileSearch className="h-3.5 w-3.5 text-[#1D4ED8]" />
                      <span>{item.evidence.label}</span>
                      {wilsonRange && (
                        <span className="hidden xl:inline text-[10.5px] text-[#64748B]">
                          · 90% CI {wilsonRange}
                        </span>
                      )}
                    </button>
                    {item.evidence.grade === "low_sample" && (
                      <EvidenceGradeBadge grade="low_sample" locale={locale} />
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (isBo1SingleGameRow) {
                        onNavigate("draft");
                        return;
                      }
                      if (item.kind === "fearless" && isBo3) {
                        onNavigate("bo3");
                        return;
                      }
                      onDrillDown({
                        workspace: item.drillDown.workspace,
                        subTab: item.drillDown.subTab,
                        scenario: item.drillDown.scenario,
                        focusSide: isSelfScout || item.kind === "protect" ? "our" : "opp",
                      });
                    }}
                    className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-1 text-[11.5px] font-semibold text-[#0369A1] hover:border-[#7DD3FC] hover:bg-[#E0F2FE] transition-colors cursor-pointer"
                  >
                    {drillLabel}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Local Scrim / Pocket-Pick Override Bar (Syncs to Live Draft & Stage Sheet) */}
        {!isSelfScout && (
          <ScrimIntelBar
            oppTeam={oppTeam}
            oppLineup={oppLineup}
            entries={oppScrimIntel}
            onAdd={onAddScrimIntel}
            onAddBatch={onAddScrimIntelBatch}
            onDelete={onDeleteScrimIntel}
            model={model}
            locale={locale}
          />
        )}

        {/* Compact Coach Pre-Match Note Strip (Collapsed by default to keep Game Plan uncluttered!) */}
        <div className="border-t border-white/[0.06] bg-white/[0.015] px-5 py-2.5 sm:px-6 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {matchupNotes.length === 0 ? (
                <span className="text-[11.5px] text-[#475569]">
                  Pre-match coach notes sync to your Stage Whiteboard & A4 print sheet.
                </span>
              ) : (
                matchupNotes.slice(0, 4).map((note) => (
                  <span
                    key={note.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#38BDF8]/25 bg-[#38BDF8]/10 px-2.5 py-0.5 text-[11.5px] text-[#E2E8F0]"
                  >
                    <span className="font-semibold text-[#7DD3FC]">{note.target}:</span>
                    <span>{note.text}</span>
                    <button
                      type="button"
                      onClick={() => onDeleteCoachNote(note.id)}
                      aria-label="Delete note"
                      className="inline-flex items-center justify-center rounded p-1.5 -m-1 sm:p-0.5 sm:m-0 text-[#94A3B8] hover:text-[#FB7185] cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                ))
              )}
            </div>
            <button
              type="button"
              onClick={() => setNoteFormOpen((v) => !v)}
              className="tactical-btn inline-flex items-center gap-1 rounded-xl border border-white/[0.11] bg-white/[0.05] px-2.5 py-1 text-[11.5px] font-medium text-[#CBD5E1] hover:bg-white/[0.11] hover:text-white cursor-pointer shrink-0"
            >
              <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{noteFormOpen ? "Close" : t(locale, "prep_add_note")}</span>
            </button>
          </div>
          {noteFormOpen && (
            <form
              onSubmit={(e) => {
                handleSubmitNote(e);
                setNoteFormOpen(false);
              }}
              className="flex items-center gap-2 pt-1"
            >
              <input
                id="prep-brief-coach-note"
                name="prep-brief-coach-note"
                aria-label={t(locale, "prep_note_placeholder")}
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder={t(locale, "prep_note_placeholder")}
                className="flex-1 min-w-0 rounded-xl border border-white/[0.09] bg-black/35 px-3 py-1.5 text-[12.5px] text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/50 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!noteInput.trim()}
                className="tactical-btn inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-[12px] font-semibold text-[#05070B] hover:bg-[#E2E8F0] disabled:opacity-40 cursor-pointer"
              >
                <span>{t(locale, "prep_add_note")}</span>
              </button>
            </form>
          )}
        </div>
      </section>

      {/* ================= 3. SINGLE FORMAT-MATCHED PRIMARY CTA + COMPACT WORKFLOW STRIP ================= */}
      <section data-testid="prep-workflow-ctas" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {isBo1 ? (
          <button
            type="button"
            data-testid="prep-primary-cta"
            onClick={() => onNavigate("draft")}
            className="tactical-btn flex items-center justify-between gap-3 rounded-2xl bg-[#0284C7] px-4 py-3.5 text-left text-white shadow-[0_8px_22px_-8px_rgba(2,132,199,0.5)] hover:bg-[#0369A1] cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/18 text-white">
                <Swords className="h-4.5 w-4.5" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-white/90">
                  Step 2 · Single Stage Game
                </div>
                <div className="text-[15px] font-bold truncate">Launch Live Bo1 Draft</div>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-white" />
          </button>
        ) : (
          <button
            type="button"
            data-testid="prep-primary-cta"
            onClick={() => onNavigate(isBo3 ? "bo3" : "plan")}
            className="tactical-btn flex items-center justify-between gap-3 rounded-2xl bg-[#0284C7] px-4 py-3.5 text-left text-white shadow-[0_8px_22px_-8px_rgba(2,132,199,0.5)] hover:bg-[#0369A1] cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/18 text-white">
                <Layers className="h-4.5 w-4.5" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-white/90">
                  Step 2 · {isBo3 ? "3 Games Hard Fearless" : "5 Games Hard Fearless"}
                </div>
                <div className="text-[15px] font-bold truncate">
                  {isBo3 ? "Plan Bo3 Series" : "Plan Bo5 Series"}
                </div>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-white" />
          </button>
        )}

        {isBo1 ? (
          <button
            type="button"
            onClick={() => onNavigate("pool")}
            className="interactive-card tactical-btn flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B0F17] text-white">
                <Layers className="h-4.5 w-4.5" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#667085]">
                  Bo1 Comfort &amp; Target Bans
                </div>
                <div className="text-[15px] font-bold text-[#0B0F17] truncate">
                  Pool Matrix &amp; Overrides
                </div>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#667085]" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate("draft")}
            className="interactive-card tactical-btn flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B0F17] text-white">
                <Swords className="h-4.5 w-4.5" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#667085]">
                  Step 3 · {matchFormat.toUpperCase()}
                </div>
                <div className="text-[15px] font-bold text-[#0B0F17] truncate">
                  {t(locale, "prep_cta_draft")}
                </div>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#667085]" />
          </button>
        )}

        <button
          type="button"
          onClick={onPrintStageSheet}
          className="interactive-card tactical-btn flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 text-left cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F3F5F8] border border-[#E4E7EC] text-[#344054]">
              <Printer className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#667085]">
                IF–THEN · 1-Page A4 · .json
              </div>
              <div className="text-[15px] font-bold text-[#0B0F17] truncate">
                {t(locale, "whiteboard_btn")}
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[#667085]" />
        </button>
      </section>

      {/* ================= 3B. TARGET PRIORITY DUMBBELL (BO3/BO5) ================= */}
      {!isBo1 && prepDumbbellReport && (
        <TargetPriorityDumbbellCard
          ourTeam={ourTeam}
          oppTeam={oppTeam}
          report={prepDumbbellReport}
          balancedGames={isBo3 ? 3 : 5}
          totalGames={isBo3 ? 3 : 5}
          linterErrorCount={0}
          model={model}
          locale={locale}
          onInspectPinchRole={() => onNavigate(isBo3 ? "bo3" : "plan")}
          onOpenPlayerPool={onOpenPlayerPool}
        />
      )}

      {/* ================= 3C. SIDE-BY-SIDE ATTACK VS PROTECT ACTIVE LINEUPS (CLICK ANY PLAYER -> POOL DRAWER) ================= */}
      <section
        data-testid="prep-attack-protect-rosters"
        className="grid grid-cols-1 lg:grid-cols-2 gap-3"
      >
        {(
          [
            {
              side: "opp" as const,
              title: `Attack ${oppTeam.team_name} Pools`,
              subtitle: "Click any opponent starter to inspect fallbacks, pin bans, or simulate swaps",
              accentCls: "text-[#DC2626]",
              pillCls: "border-[#FECDD3] bg-[#FFF1F2] text-[#BE123C]",
              team: oppTeam,
              lineup: oppLineup,
            },
            {
              side: "our" as const,
              title: `Protect ${ourTeam.team_name} Pools`,
              subtitle: "Click any of our starters to add scrim picks, veto champs, or try out subs",
              accentCls: "text-[#0284C7]",
              pillCls: "border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]",
              team: ourTeam,
              lineup: ourLineup,
            },
          ] as const
        ).map((panel) => (
          <div key={panel.side} className="bento-card rounded-2xl p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-2 border-b border-[#E4E7EC] pb-2">
              <div>
                <h3 className={`font-display text-[14.5px] font-extrabold ${panel.accentCls}`}>
                  {panel.title}
                </h3>
                <p className="text-[11.5px] text-[#667085]">{panel.subtitle}</p>
              </div>
              <TeamCrest name={panel.team.team_name} region={panel.team.explorer.region} size="xs" />
            </div>

            <div className="divide-y divide-[#EEF0F4]">
              {ROLES.map((r) => {
                const pl = panel.lineup[r];
                if (!pl) return null;
                const proven = pl.pool.filter((p) => p.games >= 3 && p.raw_wr >= 0.45).length;
                const ovCount = countPlayerOverrides(panel.team.team_id, pl.player_id, playerOverrides);
                const gd = pl.avg_gd14 !== null ? `${pl.avg_gd14 >= 0 ? "+" : ""}${Math.round(pl.avg_gd14)}g` : "—";
                return (
                  <div
                    key={`${panel.side}-${r}`}
                    className="flex items-center justify-between gap-2 py-2 text-[12px] tabular-nums"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-9 shrink-0 rounded bg-[#F3F5F8] border border-[#E4E7EC] py-0.5 text-center font-mono text-[9.5px] font-bold uppercase text-[#475467]">
                        {roleLabel(r, locale)}
                      </span>
                      <button
                        type="button"
                        data-testid={`prep-player-btn-${panel.side}-${r}`}
                        onClick={() => onOpenPlayerPool?.(panel.side, r)}
                        className="truncate font-bold text-[#0B0F17] hover:text-[#0284C7] hover:underline cursor-pointer"
                      >
                        {pl.player_name}
                      </button>
                      {ovCount > 0 && (
                        <span className={`rounded border px-1.5 py-px font-mono text-[9.5px] font-bold ${panel.pillCls}`}>
                          {ovCount} edited
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="hidden sm:flex items-center gap-1">
                        {pl.pool.slice(0, 2).map((pe) => (
                          <ChampAvatar
                            key={`${panel.side}-${r}-${pe.champion}`}
                            name={pe.champion}
                            ddKey={model.champions[pe.champion]?.dd_key}
                            size="xs"
                            className="!h-5 !w-5"
                          />
                        ))}
                      </div>
                      <span className="font-mono text-[10.5px] text-[#475467]">
                        <strong className={proven <= 3 ? "text-[#DC2626]" : "text-[#0B0F17]"}>
                          {proven}
                        </strong>{" "}
                        proven
                      </span>
                      <span
                        className={`w-12 text-right font-mono text-[10.5px] font-bold ${
                          (pl.avg_gd14 ?? 0) >= 100
                            ? "text-[#059669]"
                            : (pl.avg_gd14 ?? 0) <= -100
                              ? "text-[#DC2626]"
                              : "text-[#667085]"
                        }`}
                      >
                        {gd}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      {/* ================= 3D. COMPACT 0-14m GRID MACRO SNAPSHOT (x/y TELEMETRY EDGE ON SCREEN 1) ================= */}
      <section
        data-testid="prep-grid-macro-snapshot"
        className="bento-card rounded-2xl p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] pb-2.5">
          <div>
            <div className="flex items-center gap-2">
              <Compass className="h-4 w-4 text-[#059669]" />
              <h3 className="font-display text-[15px] font-extrabold text-[#0B0F17]">
                0–14m Official GRID Macro Snapshot — {oppTeam.team_name}
              </h3>
            </div>
            <p className="text-[11.5px] text-[#667085]">
              Direct Summoner&apos;s Rift x/y pathing, jungle starts, and turret plate strong-side shares ({oppTeam.macro.games} official GRID games).
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onDrillDown({ workspace: "scouting", subTab: "macro", focusSide: "opp" })
            }
            className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-[11.5px] font-semibold text-[#047857] hover:bg-[#D1FAE5] cursor-pointer"
          >
            <span>Full Macro Dossier →</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-5">
            <RiftMacroMap
              teamName={oppTeam.team_name}
              macro={oppTeam.macro}
              locale={locale}
              compact
            />
          </div>

          <div className="lg:col-span-7 space-y-3 tabular-nums">
            {(
              [
                {
                  label: "Jungle Start: Top Quadrant (1:30–2:15)",
                  pct: Math.round((oppTeam.macro.jungle_start_top.rate ?? 0.5) * 100),
                  sub: `${oppTeam.macro.jungle_start_top.k} of ${oppTeam.macro.jungle_start_top.n} games · baseline 50%`,
                  color: "bg-[#0284C7]",
                },
                {
                  label: "First Voidgrubs Control (8:00)",
                  pct: Math.round((oppTeam.macro.first_grubs.rate ?? 0.5) * 100),
                  sub: `${oppTeam.macro.first_grubs.k} of ${oppTeam.macro.first_grubs.n} games · baseline 50%`,
                  color: "bg-[#D97706]",
                },
                {
                  label: "First Dragon Control (5:00)",
                  pct: Math.round((oppTeam.macro.first_dragon.rate ?? 0.5) * 100),
                  sub: `${oppTeam.macro.first_dragon.k} of ${oppTeam.macro.first_dragon.n} games · baseline 50%`,
                  color: "bg-[#059669]",
                },
              ] as const
            ).map((m) => (
              <div key={m.label} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="font-bold text-[#0B0F17]">{m.label}</span>
                  <span className="font-mono font-extrabold text-[#0B0F17]">{m.pct}%</span>
                </div>
                <div className="relative h-2 w-full rounded-full bg-[#E4E7EC] overflow-hidden">
                  <span
                    aria-hidden="true"
                    title="50% balanced baseline"
                    className="absolute left-1/2 top-0 bottom-0 z-10 w-px bg-[#0B0F17]/35"
                  />
                  <div className={`h-full rounded-full ${m.color}`} style={{ width: `${m.pct}%` }} />
                </div>
                <div className="font-mono text-[10px] text-[#667085]">{m.sub}</div>
              </div>
            ))}

            {/* 0-14m Turret Plate Strong-Side Split */}
            <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-bold text-[#0B0F17]">0–14m Turret Plate Distribution</span>
                <span className="font-mono text-[10px] text-[#667085]">
                  {oppTeam.macro.plates_total_n} plates recorded
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                {(["top", "mid", "bot"] as const).map((lane) => {
                  const pct = Math.round((oppTeam.macro.plate_shares_0_14m[lane] ?? 0) * 100);
                  return (
                    <div key={`plate-${lane}`} className="rounded-lg border border-[#E4E7EC] bg-white px-2.5 py-1.5 text-center">
                      <div className="text-[9.5px] uppercase font-bold text-[#667085]">{lane}</div>
                      <div className="text-[13px] font-extrabold text-[#0B0F17]">{pct}%</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================= 4. QUICK LAUNCH & RECENT PRO DRAFTS ================= */}
      <section className="bento-card rounded-[24px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="font-display text-[15px] font-bold text-white">
              {t(locale, "prep_deep_tools_title")}
            </h3>
            {ourTeam.team_id !== "47351" && oppTeam.team_id !== "47351" && (
              <p className="text-[11px] text-[#94A3B8]">
                Official 2026 Showcase Film (Cloud9 Kia · {showcaseSeries.length} Series ·{" "}
                {showcaseSeries.reduce((sum, s) => sum + s.games.length, 0)} Games) — click any game to replay turn-by-turn
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onStartAiSparring}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-full border border-[#10B981]/30 bg-[#10B981]/12 px-3 py-1 text-[11.5px] font-semibold text-[#6EE7B7] hover:bg-[#10B981]/20 cursor-pointer"
            >
              <Bot className="h-3.5 w-3.5" />
              <span>Spar vs Live AI</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate("proof")}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-3 py-1 text-[11.5px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/20 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Replay Real 2026 Match</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {recentProGames.map((g) => (
            <button
              key={`${g.series.series_id}-${g.gameNumber}`}
              type="button"
              onClick={() => onLoadShowcaseGame(g.series, g.gameIdx, false)}
              className="studio-tile tactical-btn flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left cursor-pointer"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="font-semibold text-[#7DD3FC] truncate">{g.blueName}</span>
                  <span className="text-[#64748B]">vs</span>
                  <span className="font-semibold text-[#FDA4AF] truncate">{g.redName}</span>
                  <span className="font-mono text-[10.5px] text-[#94A3B8]">
                    Game {g.gameNumber} · v{g.patch}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center gap-0.5">
                    {g.bluePicks.map((ch) => (
                      <ChampAvatar key={`b-${ch}`} name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" />
                    ))}
                  </div>
                  <span className="text-[10px] text-[#64748B]">vs</span>
                  <div className="flex items-center gap-0.5">
                    {g.redPicks.map((ch) => (
                      <ChampAvatar key={`r-${ch}`} name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" />
                    ))}
                  </div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 shrink-0 text-[#64748B]" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
