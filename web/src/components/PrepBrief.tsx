"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Pencil,
  ArrowRight,
  Ban,
  Bot,
  ClipboardCopy,
  Compass,
  FileSearch,
  Flame,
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
import { ChampAvatar } from "./ChampAvatar";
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
  countPlayerComfortPicks,
  countPlayerOverrides,
  findMirrorPlayers,
  getTeamScrimIntel,
  summarizeScrimIntelLine,
  type PlayerChampOverrideMap,
  type ScrimIntelEntry,
  type ScrimThreatLevel,
} from "@/lib/pro-coach";
import { countCoachAdded, hasPlayerData, stageRecord } from "@/lib/player-data";
import { ROLES } from "@/lib/draft-engine";
import { fmtWL, roleLabel, t } from "@/lib/i18n";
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

/** The call and its first reason stay in view; the rest of the evidence opens on a click. */
function BriefDetail({ text }: { text: string }) {
  const cut = text.search(/(?<!\bDr)\.\s+(?=[A-Z])/);
  const lead = cut > 0 ? text.slice(0, cut + 1) : text;
  const rest = cut > 0 ? text.slice(cut + 1).trim() : "";
  return (
    <div className="mt-0.5 text-[12px] text-[#475467] leading-[1.38]">
      <p className="m-0">{lead}</p>
      {rest && (
        <details data-testid="brief-detail">
          <summary className="inline-block min-h-[24px] cursor-pointer pt-0.5 font-semibold text-[#0369A1]">
            All reasons and data
          </summary>
          <p className="m-0">{rest}</p>
        </details>
      )}
    </div>
  );
}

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
  /** Opens Game 2 planning after an example Game 1 loss. */
  onLostGameOneExample?: () => void;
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
 * Step 1 — Broadcast War Brief (Ground-Up Redesign).
 * Above the fold: Compact Matchup Command Strip + 2-Column War Brief (60s Game Plan | 0-14m Official GRID Rift Macro).
 * Below the fold: Unified 5v5 Lane-vs-Lane Comfort & GD@14 Matchup Table + Bo3/Bo5 Target Priority Dumbbell + Pro Film Strip.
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
  onLostGameOneExample,
  matchFormat = "bo5",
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
  locale,
}: PrepBriefProps) {
  const [noteInput, setNoteInput] = useState("");
  const [noteFormOpen, setNoteFormOpen] = useState(false);
  const [scrimDrawerOpen, setScrimDrawerOpen] = useState(false);
  const [briefPerspective, setBriefPerspective] = useState<"attack" | "self_scout">("attack");

  useEffect(() => {
    setBriefPerspective("attack");
  }, [ourTeam.team_id, oppTeam.team_id]);

  const isSelfScout = briefPerspective === "self_scout";
  const isBo1 = matchFormat === "bo1";
  const isBo3 = matchFormat === "bo3";
  const formatBadgeLabel = isBo1
    ? "Bo1 · Single Game"
    : isBo3
      ? "Bo3 · Hard Fearless"
      : "Bo5 · Hard Fearless";

  const featuredMatchups = useMemo(() => {
    const findId = (needle: string) =>
      teamsIndex.teams.find((tm) => tm.team_name.toLowerCase().includes(needle.toLowerCase()))?.team_id;
    const candidates: Array<{ label: string; tag: string; a?: string; b?: string }> = [
      { label: "Cloud9 Kia vs LYON", tag: "LCS", a: findId("Cloud9"), b: findId("LYON") },
      { label: "Cloud9 Kia vs FlyQuest", tag: "LCS", a: findId("Cloud9"), b: findId("FlyQuest") },
      { label: "Cloud9 Kia vs Team Liquid Alienware", tag: "LCS", a: findId("Cloud9"), b: findId("Team Liquid") },
      { label: "G2 Esports vs Karmine Corp", tag: "LEC", a: findId("G2 Esports"), b: findId("Karmine") },
    ];
    return candidates.filter((c): c is { label: string; tag: string; a: string; b: string } => Boolean(c.a && c.b));
  }, [teamsIndex.teams]);

  const briefOurTeam = isSelfScout ? oppTeam : ourTeam;
  const briefOppTeam = isSelfScout ? ourTeam : oppTeam;
  const briefOurLineup = isSelfScout ? oppLineup : ourLineup;
  const briefOppLineup = isSelfScout ? ourLineup : oppLineup;

  const briefItems = useMemo(() => {
    const activePlans = isBo3 && bo3Plans ? bo3Plans : bo5Plans;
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
    isBo3,
    matchFormat,
  ]);

  const prepDumbbellReport = useMemo(() => {
    if (isBo1) return null;
    const fmt = isBo3 ? "bo3" : "bo5";
    const activePlans = isBo3 && bo3Plans ? bo3Plans : bo5Plans;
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
  }, [isBo1, isBo3, ourTeam, oppTeam, ourLineup, oppLineup, bo3Plans, bo5Plans, model]);

  const h2h = useMemo(() => resolveSymmetricH2H(ourTeam, oppTeam), [ourTeam, oppTeam]);
  const oppScrimIntel = useMemo(() => getTeamScrimIntel(scrimIntel, oppTeam.team_id), [scrimIntel, oppTeam.team_id]);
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

  const oppThinnestRole = useMemo(() => {
    let minRole: Role = "top";
    let minCount = Infinity;
    for (const r of ROLES) {
      if (!hasPlayerData(oppLineup[r])) continue;
      const c = countPlayerComfortPicks(oppLineup[r]);
      if (c < minCount) {
        minCount = c;
        minRole = r;
      }
    }
    return minRole;
  }, [oppLineup]);

  const recentProGames = useMemo(() => {
    const out: Array<{
      series: ShowcaseSeries;
      gameIdx: number;
      patch: string;
      blueName: string;
      redName: string;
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
          patch: gm.patch,
          blueName: t1IsBlue ? sr.team1_name : sr.team2_name,
          redName: t1IsBlue ? sr.team2_name : sr.team1_name,
          bluePicks: gm.draft_actions.filter((a) => a.type === "pick" && a.team_id === blueId).map((a) => a.champion).slice(0, 5),
          redPicks: gm.draft_actions.filter((a) => a.type === "pick" && a.team_id === redId).map((a) => a.champion).slice(0, 5),
          gameNumber: gm.game_number,
        });
      }
    }
    return out.slice(0, 4);
  }, [showcaseSeries]);

  const executiveVerdict = useMemo(() => {
    const ban = briefItems.find((i) => i.kind === "ban")?.headline;
    const side = briefItems.find((i) => i.kind === "side")?.headline;
    const fearless = !isBo1 ? briefItems.find((i) => i.kind === "fearless")?.headline : undefined;
    return [ban, side, fearless]
      .filter((s): s is string => Boolean(s))
      .map((s) => s.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s*—.*$/, "").trim())
      .join(" · ");
  }, [briefItems, isBo1]);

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
      ? ` · likely range ${Math.round(item.evidence.wilson90[0] * 100)}–${Math.round(item.evidence.wilson90[1] * 100)}%`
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
      splits: item.evidence.splits,
      recentPatches: item.evidence.recentPatches,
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
    setNoteFormOpen(false);
    toast.success("Coach note saved (synced to Stage Sheet).", { duration: 1800 });
  };

  const macroFocusTeam = isSelfScout ? ourTeam : oppTeam;
  const mirrorList = findMirrorPlayers(ourLineup, oppLineup);

  return (
    <div className="space-y-3.5">
      {/* ================= ZONE 1: COMPACT MATCHUP COMMAND STRIP ================= */}
      <section className="bento-card relative overflow-hidden rounded-2xl px-4 py-3 sm:px-5">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] bg-[#0284C7]" />

        <div className="space-y-2">
          {!isBo1 && !isSelfScout && onLostGameOneExample && (
            <div
              data-testid="prep-core-sentence"
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-[#E4E7EC] pb-2"
            >
              <p className="m-0 text-[15px] font-semibold leading-snug text-[#0B0F17]">
                60 seconds between games: a new plan without the burned champions.
              </p>
              <button
                type="button"
                data-testid="prep-lost-game-one"
                onClick={onLostGameOneExample}
                title="Example: your planned Game 1 is over and lost. See the plan for Game 2."
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0B0F17] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#1E293B] cursor-pointer"
              >
                You lost Game 1. What now?
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {/* Compact Preset & Provenance Bar */}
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
                      if (onSelectMatchupPair) onSelectMatchupPair(m.a, m.b);
                      else {
                        onSelectOurTeam(m.a);
                        onSelectOppTeam(m.b);
                      }
                    }}
                    className={`tactical-btn inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] cursor-pointer ${
                      isSelected
                        ? "border-[#0B0F17] bg-[#0B0F17] text-white font-semibold"
                        : "border-[#E4E7EC] bg-[#F8F9FA] text-[#344054] font-medium hover:border-[#CBD5E1] hover:bg-white hover:text-[#0B0F17]"
                    }`}
                  >
                    <span>{m.label}</span>
                    <span className={`text-[12px] ${isSelected ? "text-[#7DD3FC] font-semibold" : "text-[#667085]"}`}>
                      {m.tag}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onOpenPatchIntel(
                    !ourTeam.has_2026 && !oppTeam.has_2026
                      ? { mode: "patch" }
                      : { mode: "patch", patch: patchIntel.latest_patch }
                  )
                }
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[12px] font-semibold cursor-pointer ${
                  !ourTeam.has_2026 && !oppTeam.has_2026
                    ? "bg-[#FFFBEB] border-[#FDE68A] text-[#B45309] hover:bg-[#FEF3C7]"
                    : "bg-[#F3F5F8] border-[#E4E7EC] text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    !ourTeam.has_2026 && !oppTeam.has_2026 ? "bg-[#D97706]" : "bg-[#0284C7]"
                  }`}
                />
                {!ourTeam.has_2026 && !oppTeam.has_2026
                  ? "2025 Era · v15.x"
                  : `Patch ${patchIntel.latest_patch}`}
              </button>
            </div>
          </div>

          {/* Matchup Headline + Verdict + Single Primary Action */}
          <StageReveal
            transitionKey={`${ourTeam.team_id}-${oppTeam.team_id}-${matchFormat}`}
            className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-broadcast text-[24px] sm:text-[28px] font-extrabold uppercase tracking-[-0.02em] text-[#0B0F17] leading-none flex flex-wrap items-center gap-x-2">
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
                  className="inline-flex items-center rounded-md border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[12px] font-bold text-[#0369A1]"
                >
                  {formatBadgeLabel}
                </span>
                <span className="hidden xl:inline-flex items-center gap-2 text-[12px] text-[#667085] tabular-nums">
                  <span>
                    <Term id="elo" locale={locale}>Elo</Term>{" "}
                    <strong className="text-[#0B0F17]">{Math.round(ourTeam.elo)}</strong>–
                    <strong className="text-[#0B0F17]">{Math.round(oppTeam.elo)}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    {h2h
                      ? `H2H ${h2h.series_wins}–${h2h.series_losses} (${fmtWL(h2h.wins, h2h.games - h2h.wins, locale)})`
                      : ourTeam.has_2026 === false && oppTeam.has_2026 === false
                        ? "No 2025 H2H"
                        : "First 2026 H2H"}
                  </span>
                  <span>·</span>
                  <span>
                    Coach <strong className="text-[#0B0F17]">{oppTeam.coach_dna.active_regime.head_coach}</strong>
                  </span>
                </span>
              </div>

              {executiveVerdict && (
                <p
                  data-testid="prep-verdict-line"
                  className="text-[12.5px] font-medium text-[#344054] leading-snug max-w-[82ch]"
                >
                  <span
                    className={`mr-1.5 rounded px-1.5 py-0.5 font-mono text-[12px] font-bold uppercase tracking-wider ${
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
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onSwapTeams}
                aria-label={t(locale, "swap_teams")}
                title={t(locale, "swap_teams")}
                className="tactical-btn inline-flex items-center gap-1 rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-2.5 py-1.5 text-[12px] font-semibold text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17] cursor-pointer"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-[#0284C7]" />
                <span className="hidden sm:inline">Swap</span>
              </button>
              {onOpenPlayerPool && (
                <button
                  type="button"
                  data-testid="prep-edit-pools"
                  onClick={() => onOpenPlayerPool("our", "top")}
                  title="Edit our champion pools: core, scrim and veto picks"
                  className="tactical-btn inline-flex items-center gap-1 rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-2.5 py-1.5 text-[12px] font-semibold text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17] cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5 text-[#0284C7]" />
                  Edit pools
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyBrief}
                className="tactical-btn inline-flex items-center gap-1 rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-2.5 py-1.5 text-[12px] font-semibold text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17] cursor-pointer"
              >
                <ClipboardCopy className="h-3.5 w-3.5 text-[#0284C7]" />
                <span className="hidden sm:inline">{t(locale, "prep_cta_copy")}</span>
              </button>
              <button
                type="button"
                data-tour="prep-print"
                onClick={onPrintStageSheet}
                aria-label="Stage Sheet"
                title="Stage Sheet"
                className="scroll-mt-24 tactical-btn inline-flex items-center gap-1 rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-2.5 py-1.5 text-[12px] font-semibold text-[#344054] hover:border-[#CBD5E1] hover:text-[#0B0F17] cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5 text-[#475569]" />
                <span className="hidden sm:inline">Stage Sheet</span>
              </button>
              <button
                type="button"
                data-testid="prep-hero-primary-cta"
                onClick={() => onNavigate(isBo1 ? "draft" : isBo3 ? "bo3" : "plan")}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3.5 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] shadow-[0_2px_8px_-2px_rgba(2,132,199,0.45)] cursor-pointer"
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

      {/* Optional Cross-Era / Mirror Warnings */}
      {ourTeam.has_2026 !== oppTeam.has_2026 && (
        <div
          role="note"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-[12px] text-[#92400E]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#D97706]" />
          <span>
            <strong>Cross-Season Matchup:</strong> {ourTeam.team_name} ({ourTeam.active_era_label}) vs{" "}
            {oppTeam.team_name} ({oppTeam.active_era_label}). 2025-only rosters have 0 games under 2026 First Selection.
          </span>
        </div>
      )}

      {mirrorList.length > 0 && (
        <div
          role="note"
          data-testid="mirror-player-warning"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-[12px] text-[#92400E]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#D97706]" />
          <span>
            <strong>Cross-Era Roster Overlap:</strong>{" "}
            {mirrorList.map((m) => `${m.playerName} (${roleLabel(m.ourRole, locale)})`).join(", ")} appears on both active rosters across different splits.
          </span>
        </div>
      )}

      {/* ================= ZONE 2: ABOVE-THE-FOLD 2-COLUMN BROADCAST WAR BRIEF ================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        {/* LEFT 7 COLS: 60-Second Game Plan (5 Crisp Executive Calls) */}
        <section
          data-tour="prep-gameplan"
          className="lg:col-span-7 scroll-mt-24 bento-card rounded-2xl overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] px-4 py-2.5 sm:px-5">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-[16px] font-extrabold tracking-[-0.02em] text-[#0B0F17]">
                {t(locale, "prep_gameplan_title")}
              </h2>
              <span className="rounded-md border border-[#E4E7EC] bg-[#F3F5F8] px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#344054]">
                {isBo1 ? "Bo1 · 1 Game" : isBo3 ? "Bo3 · 3 Games" : "Bo5 · 5 Games"}
              </span>
            </div>

            <div
              role="group"
              aria-label="Brief perspective"
              className="inline-flex items-center rounded-lg border border-[#E2E5EC] bg-[#EEF0F4] p-0.5 text-[12px]"
            >
              <button
                type="button"
                aria-pressed={!isSelfScout}
                onClick={() => setBriefPerspective("attack")}
                className={`tactical-btn inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 font-semibold cursor-pointer ${
                  !isSelfScout ? "bg-[#0E1014] text-white shadow-xs" : "text-[#0F172A] hover:bg-white/70"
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
                className={`tactical-btn inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 font-semibold cursor-pointer ${
                  isSelfScout ? "bg-[#D97706] text-white shadow-xs" : "text-[#0F172A] hover:bg-white/70"
                }`}
              >
                <ShieldAlert className={`h-3 w-3 ${isSelfScout ? "text-white" : "text-[#D97706]"}`} />
                <span>{t(locale, "brief_mode_self_scout")}</span>
              </button>
            </div>
          </div>

          {isSelfScout && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#FDE68A] bg-[#FFFBEB] px-4 py-2 sm:px-5 text-[12px]">
              <div className="flex items-center gap-1.5 min-w-0 text-[#92400E]">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                <span>
                  <strong className="text-[#0F172A]">{t(locale, "brief_self_scout_banner_title")}</strong>{" "}
                  How {oppTeam.team_name} can attack {ourTeam.team_name} — active team stays {ourTeam.team_name}.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setBriefPerspective("attack")}
                className="tactical-btn shrink-0 rounded-lg border border-[#F59E0B] bg-white px-2 py-0.5 text-[12px] font-bold text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
              >
                {t(locale, "brief_return_attack")}
              </button>
            </div>
          )}

          {!isSelfScout && scrimBriefSummary && oppScrimIntel.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DDD6FE] bg-[#F5F3FF] px-4 py-2 sm:px-5 text-[12px]">
              <div className="flex items-center gap-2 min-w-0">
                <Radar className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
                <span className="font-bold text-[#5B21B6] truncate">{scrimBriefSummary.headline}</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("draft")}
                className="text-[12px] font-bold text-[#6D28D9] hover:underline cursor-pointer shrink-0"
              >
                Test in Live Draft →
              </button>
            </div>
          )}

          {/* 5 Tight, Scannable Game Plan Rows (All 5 above the 900px fold!) */}
          <div className="divide-y divide-[#EEF0F4]">
            {briefItems.map((item, idx) => {
              const isBo1SingleGameRow = isBo1 && item.kind === "fearless";
              const style = KIND_STYLE[item.kind];
              const Icon = isBo1SingleGameRow ? Swords : style.Icon;
              const wilsonRange = item.evidence.wilson90
                ? `${Math.round(item.evidence.wilson90[0] * 100)}–${Math.round(item.evidence.wilson90[1] * 100)}%`
                : null;
              const drillLabel = isBo1SingleGameRow
                ? "Live Bo1 Draft →"
                : item.kind === "fearless" && isBo3
                  ? "Open Bo3 Plan →"
                  : item.drillDown.label;

              return (
                <div
                  key={item.kind}
                  className="px-4 py-2 sm:px-5 broadcast-row-hover transition-colors space-y-1"
                >
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-2.5">
                    <div className="flex w-full min-w-0 flex-col gap-1.5 sm:w-auto sm:flex-1 sm:flex-row sm:items-start sm:gap-2.5">
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:w-[92px] sm:flex-col sm:flex-nowrap sm:items-start sm:gap-1">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[12px] font-bold tracking-wide ${style.pillCls}`}
                        >
                          <Icon className={`h-3 w-3 shrink-0 ${style.iconCls}`} />
                          <span>{item.tag}</span>
                        </span>
                        {!isBo1SingleGameRow && item.champions.length > 0 && (
                          <div className="flex items-center gap-1">
                            {item.champions.slice(0, item.kind === "ban" ? 3 : 2).map((champ) => {
                              const avatarTeamId =
                                item.evidence.teamId ??
                                (item.kind === "protect" ? briefOurTeam.team_id : briefOppTeam.team_id);
                              const avatarTeamName =
                                item.evidence.teamName ||
                                (item.kind === "protect" ? briefOurTeam.team_name : briefOppTeam.team_name);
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
                                  className="tactical-btn rounded-md cursor-pointer hover:ring-2 hover:ring-[#0284C7]/50"
                                >
                                  <ChampAvatar
                                    name={champ}
                                    ddKey={model.champions[champ]?.dd_key}
                                    size="xs"
                                    className="!h-6 !w-6"
                                  />
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div data-testid="brief-row-text" className="min-w-0 sm:flex-1">
                        <h3 className="text-[13px] font-bold text-[#0B0F17] leading-snug">
                          {item.headline}
                        </h3>
                        <BriefDetail text={item.detail} />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1 sm:shrink-0 sm:flex-col sm:flex-nowrap sm:items-end">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-tour={idx === 0 ? "prep-evidence-chip" : undefined}
                          onClick={() => handleOpenEvidence(item)}
                          title={`${item.evidence.label}${wilsonRange ? ` · likely range ${wilsonRange}` : ""} — ${t(locale, "click_for_evidence")}`}
                          className="tactical-btn inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#F8F9FB] px-2 py-0.5 text-[12px] font-semibold text-[#0F172A] hover:border-[#0284C7] hover:bg-[#F0F9FF] cursor-pointer tabular-nums"
                        >
                          <FileSearch className="h-3 w-3 text-[#0284C7]" />
                          <span>{item.evidence.label}</span>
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
                        className="text-[12px] font-semibold text-[#0284C7] hover:text-[#0369A1] hover:underline cursor-pointer"
                      >
                        {drillLabel}
                      </button>
                    </div>
                  </div>

                  {/* Backups strip for BAN row — aligned strictly with red = danger (>=55% WR), green = favorable (<45% WR) */}
                  {item.kind === "ban" && item.fallbacks && item.fallbacks.length > 0 && (
                    <div className="sm:pl-[102px] flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[12px] font-semibold uppercase tracking-wide text-[#64748B]">
                        Backups if {item.fallbacks[0].forChampion} banned:
                      </span>
                      {item.fallbacks.slice(0, 3).map((fb) => {
                        const wrPct = Math.round(fb.wr * 100);
                        const losses = Math.max(0, fb.games - fb.wins);
                        const isDanger = !isSelfScout && wrPct >= 55 && fb.games >= 2;
                        const isGood = !isSelfScout && wrPct < 45;
                        const badgeCls = isDanger
                          ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                          : isGood
                            ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                            : "border-[#E4E7EC] bg-[#F8F9FA] text-[#344054]";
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
                            title={`Played by ${fb.playerName} (${stageRecord(fb.wins, fb.games)}) when ${fb.forChampion} was denied — click for film`}
                            className={`tactical-btn inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[12px] font-semibold cursor-pointer tabular-nums ${badgeCls}`}
                          >
                            <ChampAvatar
                              name={fb.champion}
                              ddKey={model.champions[fb.champion]?.dd_key}
                              size="xs"
                              className="!h-3.5 !w-3.5"
                            />
                            <span>{fb.champion}</span>
                            <span className="font-mono text-[12px]">
                              {stageRecord(fb.wins, fb.games)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Compact Theme-Safe Coach Notes & Scrim Controls Footer */}
          <div className="border-t border-[#E4E7EC] bg-[#F8F9FA] px-4 py-2 sm:px-5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {matchupNotes.length === 0 ? (
                  <span className="text-[12px] text-[#667085]">
                    Pre-match notes &amp; scrim reads sync straight to Stage Sheet &amp; Live Draft.
                  </span>
                ) : (
                  matchupNotes.slice(0, 3).map((note) => (
                    <span
                      key={note.id}
                      className="inline-flex items-center gap-1 rounded-md border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 text-[12px] text-[#0B0F17]"
                    >
                      <span className="font-bold text-[#0369A1]">{note.target}:</span>
                      <span className="truncate max-w-[220px]">{note.text}</span>
                      <button
                        type="button"
                        onClick={() => onDeleteCoachNote(note.id)}
                        aria-label="Delete note"
                        className="text-[#667085] hover:text-[#DC2626] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  ))
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {!isSelfScout && (
                  <button
                    type="button"
                    onClick={() => setScrimDrawerOpen((v) => !v)}
                    className={`tactical-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[12px] font-semibold cursor-pointer ${
                      scrimDrawerOpen || oppScrimIntel.length > 0
                        ? "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]"
                        : "border-[#CBD5E1] bg-white text-[#344054] hover:border-[#0284C7] hover:text-[#0284C7]"
                    }`}
                  >
                    <Radar className="h-3 w-3" />
                    <span>Scrim Intel{oppScrimIntel.length > 0 ? ` (${oppScrimIntel.length})` : ""}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setNoteFormOpen((v) => !v)}
                  className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-[12px] font-semibold text-[#344054] hover:border-[#0284C7] hover:text-[#0284C7] cursor-pointer"
                >
                  <Plus className="h-3 w-3 text-[#0284C7]" />
                  <span>{noteFormOpen ? "Close" : t(locale, "prep_add_note")}</span>
                </button>
              </div>
            </div>

            {noteFormOpen && (
              <form onSubmit={handleSubmitNote} className="flex items-center gap-2 pt-0.5">
                <input
                  id="prep-brief-coach-note"
                  name="prep-brief-coach-note"
                  aria-label={t(locale, "prep_note_placeholder")}
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder={t(locale, "prep_note_placeholder")}
                  className="flex-1 min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-[12px] text-[#0B0F17] placeholder:text-[#94A3B8] focus:border-[#0284C7] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!noteInput.trim()}
                  className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-[#0284C7] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] disabled:opacity-40 cursor-pointer"
                >
                  <span>{t(locale, "prep_add_note")}</span>
                </button>
              </form>
            )}

            {!isSelfScout && scrimDrawerOpen && (
              <div className="pt-1">
                <ScrimIntelBar
                  oppTeam={oppTeam}
                  oppLineup={oppLineup}
                  entries={oppScrimIntel}
                  onAdd={onAddScrimIntel}
                  onAddBatch={onAddScrimIntelBatch}
                  onDelete={onDeleteScrimIntel}
                  model={model}
                  locale={locale}
                  compact
                />
              </div>
            )}
          </div>
        </section>

        {/* RIGHT 5 COLS: ABOVE-THE-FOLD 0-14m OFFICIAL GRID MACRO MAP (OUR SIGNATURE DIFFERENTIATOR) */}
        <section
          data-testid="prep-grid-macro-snapshot"
          className="lg:col-span-5 bento-card rounded-2xl p-3 space-y-2"
        >
          <div className="flex items-start justify-between gap-2 border-b border-[#E4E7EC] pb-2">
            <div>
              <div className="flex items-center gap-1.5">
                <Compass className="h-4 w-4 text-[#059669] shrink-0" />
                <h2 className="font-display text-[14.5px] font-extrabold text-[#0B0F17]">
                  0–14m GRID Macro · {macroFocusTeam.team_name}
                </h2>
              </div>
              <p className="text-[12px] text-[#667085]">
                Official x/y jungle pathing &amp; early kills ({macroFocusTeam.macro.games} GRID games ·{" "}
                {macroFocusTeam.has_2026 === false ? "Season 15 · 2025 data" : "Season 16 · 2026 data"})
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onDrillDown({
                  workspace: "scouting",
                  subTab: "macro",
                  focusSide: isSelfScout ? "our" : "opp",
                })
              }
              className="tactical-btn shrink-0 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-1 text-[12px] font-semibold text-[#047857] hover:bg-[#D1FAE5] cursor-pointer"
            >
              Full Macro →
            </button>
          </div>

          <div className="mx-auto max-w-[330px] lg:max-w-[320px]">
            <RiftMacroMap
              teamName={macroFocusTeam.team_name}
              macro={macroFocusTeam.macro}
              season={macroFocusTeam.has_2026 === false ? 15 : 16}
              locale={locale}
              compact
              hideZoneCard
            />
          </div>

          <div className="grid grid-cols-3 gap-1.5 tabular-nums">
            {(
              [
                {
                  label: "Top Start",
                  pct: Math.round((macroFocusTeam.macro.jungle_start_top.rate ?? 0.5) * 100),
                  sub: `${macroFocusTeam.macro.jungle_start_top.k}/${macroFocusTeam.macro.jungle_start_top.n}`,
                  color: "bg-[#0284C7]",
                },
                {
                  label: "1st Grubs",
                  pct: Math.round((macroFocusTeam.macro.first_grubs.rate ?? 0.5) * 100),
                  sub: `${macroFocusTeam.macro.first_grubs.k}/${macroFocusTeam.macro.first_grubs.n}`,
                  color: "bg-[#D97706]",
                },
                {
                  label: "1st Drake",
                  pct: Math.round((macroFocusTeam.macro.first_dragon.rate ?? 0.5) * 100),
                  sub: `${macroFocusTeam.macro.first_dragon.k}/${macroFocusTeam.macro.first_dragon.n}`,
                  color: "bg-[#059669]",
                },
              ] as const
            ).map((m) => (
              <div
                key={m.label}
                className="rounded-lg border border-[#E4E7EC] bg-[#F8F9FA] px-2 py-1.5 space-y-1"
              >
                <div className="flex items-baseline justify-between gap-1 text-[12px]">
                  <span className="font-semibold text-[#344054] truncate">{m.label}</span>
                  <strong className="font-mono text-[12px] text-[#0B0F17]">{m.pct}%</strong>
                </div>
                <div className="relative h-1.5 w-full rounded-full bg-[#E4E7EC] overflow-hidden">
                  <span
                    aria-hidden="true"
                    title="50% balanced baseline"
                    className="absolute left-1/2 top-0 bottom-0 z-10 w-px bg-[#0B0F17]/35"
                  />
                  <div className={`h-full rounded-full ${m.color}`} style={{ width: `${m.pct}%` }} />
                </div>
                <div className="font-mono text-[12px] text-[#667085]">{m.sub} games</div>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-2.5 py-1.5 flex items-center justify-between gap-2">
            <span className="text-[12px] font-bold text-[#0B0F17]">0–14m Plates</span>
            <div className="flex items-center gap-1.5 font-mono text-[12px] tabular-nums">
              {(["top", "mid", "bot"] as const).map((lane) => (
                <span key={lane} className="rounded bg-white border border-[#E4E7EC] px-1.5 py-0.5">
                  <span className="text-[12px] uppercase text-[#667085] mr-1">{lane}</span>
                  <strong className="text-[#0B0F17]">
                    {Math.round((macroFocusTeam.macro.plate_shares_0_14m[lane] ?? 0) * 100)}%
                  </strong>
                </span>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* ================= ZONE 3: UNIFIED 5v5 LANE-VS-LANE POOLS & GD@14 TABLE ================= */}
      <section
        data-testid="prep-attack-protect-rosters"
        className="bento-card rounded-2xl overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] px-4 py-2.5 sm:px-5">
          <div>
            <h2 className="font-display text-[15px] font-extrabold text-[#0B0F17]">
              5v5 Lane Matchups · Comfort Depth (≥3 Games) &amp; GD@14
            </h2>
            <p className="text-[12px] text-[#667085]">
              Click any player to open their GRID Pool Drawer, veto/add scrim picks, check Lane H2H, or swap a pro transfer.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[12px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-[#0284C7]">
              <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
              <span>{ourTeam.team_name} (Us)</span>
            </span>
            <span className="text-[#CBD5E1]">vs</span>
            <span className="inline-flex items-center gap-1.5 text-[#DC2626]">
              <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
              <span>{oppTeam.team_name} (Opp)</span>
            </span>
          </div>
        </div>

        <div className="divide-y divide-[#EEF0F4]">
          {ROLES.map((r) => {
            const ourPl = ourLineup[r];
            const oppPl = oppLineup[r];
            if (!ourPl || !oppPl) return null;
            const ourComfort = countPlayerComfortPicks(ourPl);
            const oppComfort = countPlayerComfortPicks(oppPl);
            const ourOv = countPlayerOverrides(ourTeam.team_id, ourPl.player_id, playerOverrides);
            const oppOv = countPlayerOverrides(oppTeam.team_id, oppPl.player_id, playerOverrides);
            const fmtGd14 = (v: number | null) =>
              v !== null ? `${v >= 0 ? "+" : ""}${Math.round(v)}` : "—";

            return (
              <div
                key={`lane-row-${r}`}
                className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_64px_minmax(0,1fr)] items-center gap-2 px-4 py-2 sm:px-5 hover:bg-[#F8F9FA] transition-colors tabular-nums"
              >
                {/* Our Player */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      data-testid={`prep-player-btn-our-${r}`}
                      onClick={() => onOpenPlayerPool?.("our", r)}
                      className="truncate font-bold text-[13px] text-[#0B0F17] hover:text-[#0284C7] hover:underline cursor-pointer"
                    >
                      {ourPl.player_name}
                    </button>
                    {ourOv > 0 && (
                      <span className="rounded border border-[#BAE6FD] bg-[#F0F9FF] px-1.5 py-px font-mono text-[12px] font-bold text-[#0369A1]">
                        {ourOv} edited
                      </span>
                    )}
                    <div className="hidden sm:flex items-center gap-1">
                      {ourPl.pool.slice(0, 2).map((pe) => (
                        <ChampAvatar
                          key={`our-${r}-${pe.champion}`}
                          name={pe.champion}
                          ddKey={model.champions[pe.champion]?.dd_key}
                          size="xs"
                          className="!h-5 !w-5"
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono text-[12px]">
                    <span className="text-[#475467]">
                      {hasPlayerData(ourPl) ? (
                        <>
                          <strong className={ourComfort <= 3 ? "text-[#DC2626]" : "text-[#0B0F17]"}>
                            {ourComfort}
                          </strong>{" "}
                          comfort{countCoachAdded(ourPl) > 0 ? ` + ${countCoachAdded(ourPl)} coach-added` : ""}
                        </>
                      ) : (
                        "no data"
                      )}
                    </span>
                    <span
                      title="Average Gold Difference at 14 minutes"
                      className={`w-[78px] text-right font-bold ${
                        (ourPl.avg_gd14 ?? 0) >= 100
                          ? "text-[#059669]"
                          : (ourPl.avg_gd14 ?? 0) <= -100
                            ? "text-[#DC2626]"
                            : "text-[#667085]"
                      }`}
                    >
                      {fmtGd14(ourPl.avg_gd14)} <span className="text-[12px] font-medium">GD@14</span>
                    </span>
                  </div>
                </div>

                {/* Center Role Pill */}
                <div className="flex justify-start md:justify-center">
                  <span className="w-11 rounded-md border border-[#E4E7EC] bg-[#F3F5F8] py-0.5 text-center font-mono text-[12px] font-bold uppercase text-[#344054]">
                    {roleLabel(r, locale)}
                  </span>
                </div>

                {/* Opponent Player */}
                <div className="flex items-center justify-between gap-2 min-w-0 md:flex-row-reverse">
                  <div className="flex items-center gap-2 min-w-0 md:flex-row-reverse">
                    <button
                      type="button"
                      data-testid={`prep-player-btn-opp-${r}`}
                      onClick={() => onOpenPlayerPool?.("opp", r)}
                      className="truncate font-bold text-[13px] text-[#0B0F17] hover:text-[#DC2626] hover:underline cursor-pointer"
                    >
                      {oppPl.player_name}
                    </button>
                    {!isBo1 && r === oppThinnestRole && (
                      <span className="rounded border border-[#FECDD3] bg-[#FFF1F2] px-1.5 py-px font-mono text-[12px] font-extrabold uppercase text-[#BE123C]">
                        Pinch
                      </span>
                    )}
                    {oppOv > 0 && (
                      <span className="rounded border border-[#FECDD3] bg-[#FFF1F2] px-1.5 py-px font-mono text-[12px] font-bold text-[#BE123C]">
                        {oppOv} edited
                      </span>
                    )}
                    <div className="hidden sm:flex items-center gap-1">
                      {oppPl.pool.slice(0, 2).map((pe) => (
                        <ChampAvatar
                          key={`opp-${r}-${pe.champion}`}
                          name={pe.champion}
                          ddKey={model.champions[pe.champion]?.dd_key}
                          size="xs"
                          className="!h-5 !w-5"
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono text-[12px] md:flex-row-reverse">
                    <span className="text-[#475467]">
                      {hasPlayerData(oppPl) ? (
                        <>
                          <strong className={oppComfort <= 4 ? "text-[#DC2626]" : "text-[#0B0F17]"}>
                            {oppComfort}
                          </strong>{" "}
                          comfort
                        </>
                      ) : (
                        "no data"
                      )}
                    </span>
                    <span
                      title="Average Gold Difference at 14 minutes"
                      className={`w-[78px] text-left font-bold ${
                        (oppPl.avg_gd14 ?? 0) >= 100
                          ? "text-[#059669]"
                          : (oppPl.avg_gd14 ?? 0) <= -100
                            ? "text-[#DC2626]"
                            : "text-[#667085]"
                      }`}
                    >
                      {fmtGd14(oppPl.avg_gd14)} <span className="text-[12px] font-medium">GD@14</span>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ================= ZONE 4: TARGET PRIORITY DUMBBELL (BO3/BO5 — LIVES ONLY ON PREP!) ================= */}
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

      {/* ================= ZONE 5: THEME-SAFE COMPACT 2026 PRO FILM REPLAY STRIP ================= */}
      <section className="bento-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-[14.5px] font-extrabold text-[#0B0F17]">
              {t(locale, "prep_deep_tools_title")}
            </h3>
            <p className="text-[12px] text-[#667085]">
              Click any official 2026 pro draft to replay turn-by-turn or branch a What-If scenario.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onStartAiSparring}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 text-[12px] font-semibold text-[#047857] hover:bg-[#D1FAE5] cursor-pointer"
            >
              <Bot className="h-3.5 w-3.5" />
              <span>Spar vs Live AI</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate("proof")}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-1 text-[12px] font-semibold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Replay Real 2026 Match</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {recentProGames.map((g) => (
            <button
              key={`${g.series.series_id}-${g.gameNumber}`}
              type="button"
              onClick={() => onLoadShowcaseGame(g.series, g.gameIdx, false)}
              className="tactical-btn flex flex-col gap-1.5 rounded-xl border border-[#E4E7EC] bg-[#F8F9FA] px-3 py-2 text-left hover:border-[#0284C7] hover:bg-white cursor-pointer"
            >
              <div className="flex items-center justify-between gap-1 text-[12px] font-bold">
                <span className="truncate text-[#0284C7]">{g.blueName}</span>
                <span className="text-[12px] text-[#94A3B8]">vs</span>
                <span className="truncate text-[#DC2626]">{g.redName}</span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-0.5">
                  {g.bluePicks.slice(0, 3).map((ch) => (
                    <ChampAvatar key={`b-${ch}`} name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" className="!h-4 !w-4" />
                  ))}
                </div>
                <span className="font-mono text-[12px] text-[#667085]">
                  G{g.gameNumber} · v{g.patch}
                </span>
                <div className="flex items-center gap-0.5">
                  {g.redPicks.slice(0, 3).map((ch) => (
                    <ChampAvatar key={`r-${ch}`} name={ch} ddKey={model.champions[ch]?.dd_key} size="xs" className="!h-4 !w-4" />
                  ))}
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
