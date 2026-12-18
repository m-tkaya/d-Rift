"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  Film,
  GitCompare,
  Info,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  StickyNote,
  Trash2,
  Trophy,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar, ChampSplashBackdrop } from "./ChampAvatar";
import { RiftMacroMap } from "./RiftMacroMap";
import {
  OrderBadge,
  Season16TimerStrip,
  SectionHeading,
  SideBadge,
  TeamCrest,
} from "./TacticalPrimitives";
import type { ActionSuggestion, DraftEdgeBreakdown } from "@/lib/draft-engine";
import {
  advise2026FirstSelection,
  auditProDraftReplay,
  chooseContextualAiMove,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  detectDuoLockThreats,
  diagnoseOpponentBan,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
  ROLES,
} from "@/lib/draft-engine";
import {
  getRelevantCoachNotes,
  type CoachNote,
  type CoachNoteScope,
} from "@/lib/coach-notes";
import { roleLabel, t } from "@/lib/i18n";
import { getChampionAliases, scoreEntityMatch } from "@/lib/search-engine";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Empirical2026FirstSelection,
  FearlessBurnRecord,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  ShowcaseSeries,
  TeamDossier,
  TeamIndexCard,
} from "@/lib/types";

interface PlanSnapshot {
  label: string;
  actions: string[];
  ourPicks: string[];
  oppPicks: string[];
  ourBans: string[];
  oppBans: string[];
  projectedProb: number;
  netDraftEdgePct: number;
}

interface DraftCockpitViewProps {
  teamsList: TeamIndexCard[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  onOpenTeamPicker?: (side: "our" | "opp") => void;
  onSelectOurTeam: (id: string) => void;
  onSelectOppTeam: (id: string) => void;
  onSwapTeams: () => void;
  gameNumber: number;
  ourMapSide: MapSide;
  setOurMapSide: (side: MapSide) => void;
  ourIsFirstPick: boolean;
  setOurIsFirstPick: (fp: boolean) => void;
  schedule: DraftTurnSlot[];
  actions: string[];
  setActions: React.Dispatch<React.SetStateAction<string[]>>;
  burnedFearless: FearlessBurnRecord[];
  priorSeriesBans: Record<string, string[]>;
  onCompleteGame: (ourWon: boolean) => void;
  onResetGame: () => void;
  onLoadShowcaseGame: (series: ShowcaseSeries, gameIdx: number) => void;
  activeReplayGame?: { series: ShowcaseSeries; gameIdx: number } | null;
  onCloseReplay?: () => void;
  initialAuditOpen?: boolean;
  autoOpponent?: boolean;
  onToggleAutoOpponent?: (next: boolean) => void;
  coachNotes?: CoachNote[];
  onAddCoachNote?: (scope: CoachNoteScope, target: string, text: string) => void;
  onDeleteCoachNote?: (id: string) => void;
  activeBlueprint?: Partial<Record<Role, string>> | null;
  onClearBlueprint?: () => void;
  showcaseSeries: ShowcaseSeries[];
  comfortSlider: number;
  setComfortSlider: (v: number) => void;
  model: DraftModelBundle;
  empirical2026: Empirical2026FirstSelection;
  locale: Locale;
}

function fmtSignedPp(v: number): string {
  if (Math.abs(v) < 0.005) return "0.0pp";
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}pp`;
}

export function DraftCockpitView({
  ourTeam,
  oppTeam,
  ourLineup,
  oppLineup,
  onOpenTeamPicker,
  onSwapTeams,
  gameNumber,
  ourMapSide,
  setOurMapSide,
  ourIsFirstPick,
  setOurIsFirstPick,
  schedule,
  actions,
  setActions,
  burnedFearless,
  priorSeriesBans,
  onCompleteGame,
  onResetGame,
  onLoadShowcaseGame,
  activeReplayGame,
  onCloseReplay,
  initialAuditOpen = false,
  autoOpponent = false,
  onToggleAutoOpponent,
  coachNotes = [],
  onAddCoachNote,
  onDeleteCoachNote,
  activeBlueprint,
  onClearBlueprint,
  showcaseSeries,
  comfortSlider,
  setComfortSlider,
  model,
  empirical2026,
  locale,
}: DraftCockpitViewProps) {
  const isTr = locale === "tr";
  const [searchText, setSearchText] = useState("");
  const [roleFilter, setRoleFilter] = useState<Role | "all">("all");
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number | null>(null);
  const [timerOn, setTimerOn] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [planA, setPlanA] = useState<PlanSnapshot | null>(null);
  const [showPlanDiff, setShowPlanDiff] = useState(false);
  const [replayMenuOpen, setReplayMenuOpen] = useState(false);
  const [winPopoverOpen, setWinPopoverOpen] = useState(false);
  const [winPopoverPinned, setWinPopoverPinned] = useState(false);
  const [auditOpen, setAuditOpen] = useState(initialAuditOpen);
  const [notesPanelOpen, setNotesPanelOpen] = useState(false);
  const [noteScope, setNoteScope] = useState<CoachNoteScope>("team");
  const [noteTarget, setNoteTarget] = useState<string>("");
  const [noteDraftText, setNoteDraftText] = useState<string>("");
  const [lastAiMove, setLastAiMove] = useState<{
    seq: number;
    label: string;
    champion: string;
    teamName: string;
    categoryLabel: string;
    reason: string;
  } | null>(null);
  const replayMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialAuditOpen) setAuditOpen(true);
  }, [initialAuditOpen, activeReplayGame]);

  useEffect(() => {
    setLastAiMove(null);
  }, [ourTeam.team_id, oppTeam.team_id, gameNumber, activeReplayGame]);

  useEffect(() => {
    if (!actions.some(Boolean)) setLastAiMove(null);
  }, [actions]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (replayMenuRef.current && !replayMenuRef.current.contains(e.target as Node)) {
        setReplayMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const nextEmptyIdx = useMemo(() => {
    const idx = actions.findIndex((a) => !a);
    return idx === -1 ? (actions.length < 20 ? actions.length : 19) : idx;
  }, [actions]);

  const activeIdx = selectedSlotIdx !== null ? selectedSlotIdx : nextEmptyIdx;
  const activeSlot = schedule[activeIdx];
  const filledCount = actions.filter(Boolean).length;
  const isDraftComplete = filledCount >= 20;

  // Real 30s shot-clock
  useEffect(() => {
    if (!timerOn || isDraftComplete || secondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerOn, isDraftComplete, secondsLeft]);

  useEffect(() => {
    if (timerOn) setSecondsLeft(30);
  }, [activeIdx, timerOn]);

  // Global Ctrl+Z / Cmd+Z Undo (smart 2-step undo when AI Auto-Opponent is active so AI never loops!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        e.preventDefault();
        setActions((prev) => {
          const next = prev.slice();
          let lastIdx = -1;
          for (let i = next.length - 1; i >= 0; i--) {
            if (next[i]) {
              lastIdx = i;
              break;
            }
          }
          if (lastIdx === -1) return next;
          next[lastIdx] = "";
          if (autoOpponent && !activeReplayGame && schedule[lastIdx]?.teamId !== ourTeam.team_id) {
            for (let j = lastIdx - 1; j >= 0; j--) {
              if (!next[j]) continue;
              next[j] = "";
              if (schedule[j]?.teamId === ourTeam.team_id) break;
            }
          }
          return next;
        });
        setSelectedSlotIdx(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setActions, autoOpponent, activeReplayGame, schedule, ourTeam.team_id]);

  // Partition current game bans & picks cleanly by team
  const { ourBans, oppBans, ourPicks, oppPicks, usedThisGame } = useMemo(() => {
    const ob: string[] = [];
    const eb: string[] = [];
    const op: string[] = [];
    const ep: string[] = [];
    const used = new Set<string>();
    schedule.forEach((slot, idx) => {
      const ch = actions[idx];
      if (!ch) return;
      used.add(ch);
      if (slot.teamId === ourTeam.team_id) {
        if (slot.type === "ban") ob.push(ch);
        else op.push(ch);
      } else {
        if (slot.type === "ban") eb.push(ch);
        else ep.push(ch);
      }
    });
    return { ourBans: ob, oppBans: eb, ourPicks: op, oppPicks: ep, usedThisGame: used };
  }, [schedule, actions, ourTeam.team_id]);

  const burnedSet = useMemo(() => new Set(burnedFearless.map((b) => b.champion)), [burnedFearless]);
  const burnedGameByChamp = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of burnedFearless) m.set(b.champion, b.gameNumber);
    return m;
  }, [burnedFearless]);

  const unavailable = useMemo(() => {
    const s = new Set<string>(burnedSet);
    usedThisGame.forEach((c) => s.add(c));
    return s;
  }, [burnedSet, usedThisGame]);

  const ourRoleRes = useMemo(
    () => resolveTeamRolesAndFlex(ourPicks, model, ourTeam, ourLineup, locale),
    [ourPicks, model, ourTeam, ourLineup, locale]
  );
  const oppRoleRes = useMemo(
    () => resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, locale),
    [oppPicks, model, oppTeam, oppLineup, locale]
  );

  const isOurTurn = activeSlot?.teamId === ourTeam.team_id;
  const actingTeam = isOurTurn ? ourTeam : oppTeam;
  const waitingTeam = isOurTurn ? oppTeam : ourTeam;
  const actingLineup = isOurTurn ? ourLineup : oppLineup;
  const waitingLineup = isOurTurn ? oppLineup : ourLineup;
  const actingPicks = isOurTurn ? ourPicks : oppPicks;
  const waitingPicks = isOurTurn ? oppPicks : ourPicks;
  const actingBans = isOurTurn ? ourBans : oppBans;

  const slotSuggestions: ActionSuggestion[] = useMemo(() => {
    if (!activeSlot || isDraftComplete) return [];
    const priorBansSet = new Set(priorSeriesBans[actingTeam.team_id] ?? []);
    return recommendSlotActions({
      slot: activeSlot,
      actingTeam,
      oppTeam: waitingTeam,
      actingLineup,
      oppLineup: waitingLineup,
      actingPicks,
      oppPicks: waitingPicks,
      actingBans,
      priorSeriesBansByActing: priorBansSet,
      unavailable,
      comfortSlider,
      model,
      limit: 6,
      locale,
    });
  }, [
    activeSlot,
    isDraftComplete,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    actingBans,
    priorSeriesBans,
    unavailable,
    comfortSlider,
    model,
    locale,
  ]);

  const nextOppSlot = useMemo(() => {
    return schedule.slice(activeIdx + 1).find((s) => s.teamId === oppTeam.team_id);
  }, [schedule, activeIdx, oppTeam.team_id]);

  const oppNextPreview = useMemo(() => {
    if (!nextOppSlot || isDraftComplete) return [];
    const priorOppBans = new Set(priorSeriesBans[oppTeam.team_id] ?? []);
    const nextUnavail = new Set(unavailable);
    if (isOurTurn && slotSuggestions[0]) {
      nextUnavail.add(slotSuggestions[0].champion);
    }
    return recommendSlotActions({
      slot: nextOppSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: oppPicks,
      oppPicks: ourPicks,
      actingBans: oppBans,
      priorSeriesBansByActing: priorOppBans,
      unavailable: nextUnavail,
      comfortSlider,
      model,
      limit: 3,
      locale,
    });
  }, [
    nextOppSlot,
    isDraftComplete,
    isOurTurn,
    slotSuggestions,
    oppTeam,
    ourTeam,
    oppLineup,
    ourLineup,
    oppPicks,
    ourPicks,
    oppBans,
    priorSeriesBans,
    unavailable,
    comfortSlider,
    model,
    locale,
  ]);

  const draftEdge: DraftEdgeBreakdown = useMemo(
    () =>
      computeEloDeconfoundedDraftEdge({
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        ourMapSide,
        ourIsFirstPick,
        ourPicks,
        oppPicks,
        burnedFearless: burnedSet,
        comfortSlider,
        model,
        locale,
        gameNumber,
      }),
    [
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide,
      ourIsFirstPick,
      ourPicks,
      oppPicks,
      burnedSet,
      comfortSlider,
      model,
      locale,
      gameNumber,
    ]
  );

  const oppBanDiagnoses = useMemo(() => {
    return schedule
      .map((slot, idx) => ({ slot, ch: actions[idx] }))
      .filter((x) => x.ch && x.slot.type === "ban" && x.slot.teamId === oppTeam.team_id)
      .map((x) =>
        diagnoseOpponentBan(x.ch, x.slot.phase, ourLineup, ourRoleRes.openRoleProbs, model, locale)
      );
  }, [schedule, actions, oppTeam.team_id, ourLineup, ourRoleRes.openRoleProbs, model, locale]);

  const duoThreats = useMemo(
    () =>
      detectDuoLockThreats(
        schedule,
        activeIdx,
        oppTeam.team_id,
        oppLineup,
        oppRoleRes.openRoleProbs,
        unavailable,
        model,
        locale
      ),
    [schedule, activeIdx, oppTeam.team_id, oppLineup, oppRoleRes.openRoleProbs, unavailable, model, locale]
  );

  const fsAdvice = useMemo(
    () =>
      advise2026FirstSelection({
        gameNumber,
        ourTeam,
        oppTeam,
        ourLineup,
        oppLineup,
        burnedFearless: burnedSet,
        model,
        empirical2026,
        locale,
      }),
    [gameNumber, ourTeam, oppTeam, ourLineup, oppLineup, burnedSet, model, empirical2026, locale]
  );

  const liveMacro = useMemo(
    () =>
      computeLiveMacroPlanRead({
        ourTeam,
        oppTeam,
        ourPicks,
        oppPicks,
        model,
        locale,
      }),
    [ourTeam, oppTeam, ourPicks, oppPicks, model, locale]
  );

  const lockChampion = (champName: string) => {
    if (unavailable.has(champName)) return;
    if (!activeSlot) return;
    setActions((prev) => {
      const next = prev.slice();
      while (next.length < 20) next.push("");
      next[activeIdx] = champName;
      return next;
    });
    setSelectedSlotIdx(null);
    setSearchText("");
  };

  const handleClearSelectedSlot = () => {
    if (selectedSlotIdx === null || !actions[selectedSlotIdx]) return;
    setActions((prev) => {
      const next = prev.slice();
      next[selectedSlotIdx] = "";
      return next;
    });
  };

  const replayGameObj = activeReplayGame
    ? activeReplayGame.series.games[activeReplayGame.gameIdx]
    : null;
  const replayTurnCount = useMemo(() => {
    if (!replayGameObj) return 0;
    let cnt = 0;
    for (let i = 0; i < 20; i++) {
      if (actions[i]) cnt++;
      else break;
    }
    return cnt;
  }, [replayGameObj, actions]);

  const applyReplayTurn = (turnIdx: number) => {
    if (!replayGameObj) return;
    const clamped = Math.max(0, Math.min(replayGameObj.draft_actions.length, turnIdx));
    const padded = Array(20).fill("");
    replayGameObj.draft_actions.slice(0, clamped).forEach((da, i) => {
      padded[i] = da.champion;
    });
    setActions(padded);
    setSelectedSlotIdx(null);
  };

  const replayActualNext =
    replayGameObj && replayTurnCount < replayGameObj.draft_actions.length
      ? replayGameObj.draft_actions[replayTurnCount]
      : null;
  // Context-Driven 2-Ply AI Opponent Engine:
  // Plays strictly FOR `oppTeam` using its active 5-player roster, your active 5 players,
  // your live bans (setup reads), your live picks (combo-breaking / lane counters / comp defense),
  // and 2-ply minimax Draft Edge lookahead — ZERO blind historical ban repetition!
  const aiThinking =
    autoOpponent &&
    !activeReplayGame &&
    !isDraftComplete &&
    !isOurTurn &&
    selectedSlotIdx === null &&
    Boolean(activeSlot);

  useEffect(() => {
    if (!aiThinking || !activeSlot) return;
    const aiMove = chooseContextualAiMove({
      slot: activeSlot,
      aiTeam: oppTeam,
      userTeam: ourTeam,
      aiLineup: oppLineup,
      userLineup: ourLineup,
      aiMapSide: ourMapSide === "blue" ? "red" : "blue",
      aiIsFirstPick: !ourIsFirstPick,
      gameNumber,
      aiPicks: oppPicks,
      userPicks: ourPicks,
      aiBans: oppBans,
      userBans: ourBans,
      burnedFearless: burnedSet,
      unavailable,
      comfortSlider,
      model,
      locale,
    });
    if (!aiMove || unavailable.has(aiMove.champion)) return;
    const timer = window.setTimeout(() => {
      setActions((prev) => {
        if (prev[activeIdx]) return prev;
        const next = prev.slice();
        while (next.length < 20) next.push("");
        next[activeIdx] = aiMove.champion;
        return next;
      });
      setLastAiMove({
        seq: activeSlot.seq,
        label: activeSlot.label,
        champion: aiMove.champion,
        teamName: oppTeam.team_name,
        categoryLabel: aiMove.categoryLabel,
        reason: aiMove.reason,
      });
    }, 460);
    return () => window.clearTimeout(timer);
  }, [
    aiThinking,
    activeSlot,
    activeIdx,
    oppTeam,
    ourTeam,
    oppLineup,
    ourLineup,
    ourMapSide,
    ourIsFirstPick,
    gameNumber,
    oppPicks,
    ourPicks,
    oppBans,
    ourBans,
    burnedSet,
    unavailable,
    comfortSlider,
    model,
    locale,
    setActions,
  ]);

  // Pinned Coach Prep Notes relevant to the active teams, starters, or drafted champions
  const relevantCoachNotes = useMemo(() => {
    const players = [
      ...Object.values(ourLineup).map((p) => p.player_name),
      ...Object.values(oppLineup).map((p) => p.player_name),
    ];
    const champs = [...ourPicks, ...oppPicks, ...ourBans, ...oppBans];
    return getRelevantCoachNotes(coachNotes, {
      ourTeamName: ourTeam.team_name,
      oppTeamName: oppTeam.team_name,
      playerNames: players,
      champions: champs,
    });
  }, [coachNotes, ourTeam.team_name, oppTeam.team_name, ourLineup, oppLineup, ourPicks, oppPicks, ourBans, oppBans]);

  const replayTop5Rank = useMemo(() => {
    if (!replayActualNext) return -1;
    return slotSuggestions.slice(0, 5).findIndex((s) => s.champion === replayActualNext.champion);
  }, [replayActualNext, slotSuggestions]);

  // Causal 20-Turn Pro Draft Audit (works in both Public showcase & Local full-corpus replays!)
  const proAudit = useMemo(() => {
    if (!replayGameObj || !auditOpen) return null;
    return auditProDraftReplay({
      game: replayGameObj,
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide,
      ourIsFirstPick,
      burnedFearless: burnedSet,
      priorSeriesBans,
      comfortSlider,
      model,
      locale,
    });
  }, [
    replayGameObj,
    auditOpen,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourMapSide,
    ourIsFirstPick,
    burnedSet,
    priorSeriesBans,
    comfortSlider,
    model,
    locale,
  ]);

  const handleUndo = () => {
    setActions((prev) => {
      const next = prev.slice();
      let lastIdx = -1;
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i]) {
          lastIdx = i;
          break;
        }
      }
      if (lastIdx === -1) return next;
      next[lastIdx] = "";
      if (autoOpponent && !activeReplayGame && schedule[lastIdx]?.teamId !== ourTeam.team_id) {
        for (let j = lastIdx - 1; j >= 0; j--) {
          if (!next[j]) continue;
          next[j] = "";
          if (schedule[j]?.teamId === ourTeam.team_id) break;
        }
      }
      return next;
    });
    setSelectedSlotIdx(null);
  };

  const handleSubmitCoachNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddCoachNote || !noteDraftText.trim()) return;
    const defaultTarget =
      noteScope === "team"
        ? oppTeam.team_name
        : noteScope === "player"
          ? oppLineup.mid?.player_name ?? ourLineup.mid?.player_name ?? oppTeam.team_name
          : slotSuggestions[0]?.champion ?? ourPicks[0] ?? oppPicks[0] ?? "Orianna";
    onAddCoachNote(noteScope, noteTarget.trim() || defaultTarget, noteDraftText.trim());
    setNoteDraftText("");
    toast.success(isTr ? "Koç notu sabitlendi (Stage Sheet'e de eklenir)." : "Coach note pinned (also included on Printable Stage Sheet).");
  };

  const handleSavePlanA = () => {
    setPlanA({
      label: `Plan A (${filledCount}/20)`,
      actions: actions.slice(),
      ourPicks: [...ourPicks],
      oppPicks: [...oppPicks],
      ourBans: [...ourBans],
      oppBans: [...oppBans],
      projectedProb: draftEdge.projectedProb,
      netDraftEdgePct: draftEdge.netDraftEdgePct,
    });
    toast.success(
      isTr
        ? "Plan A kaydedildi — şimdi Plan B dallanmasını test edebilirsin."
        : "Plan A snapshot saved — branch freely and compare Plan A vs B."
    );
  };

  const handleRestorePlanA = () => {
    if (!planA) return;
    setActions(planA.actions.slice());
    setSelectedSlotIdx(null);
    setShowPlanDiff(false);
    toast.info(isTr ? "Plan A tahtasına geri dönüldü." : "Restored Plan A draft board.");
  };

  const filteredChampions = useMemo(() => {
    const q = searchText.trim();
    const roleFiltered = Object.values(model.champions).filter(
      (c) => roleFilter === "all" || (c.role_probs[roleFilter] ?? 0) >= 0.16
    );
    if (!q) {
      return roleFiltered.sort((a, b) => {
        const aUn = unavailable.has(a.name) ? 1 : 0;
        const bUn = unavailable.has(b.name) ? 1 : 0;
        if (aUn !== bUn) return aUn - bUn;
        return b.patch_presence - a.patch_presence;
      });
    }
    return roleFiltered
      .map((c) => ({
        c,
        score: scoreEntityMatch(q, c.name, getChampionAliases(c.name)).score,
      }))
      .filter((x) => x.score >= 54)
      .sort((a, b) => {
        const aUn = unavailable.has(a.c.name) ? 1 : 0;
        const bUn = unavailable.has(b.c.name) ? 1 : 0;
        if (aUn !== bUn) return aUn - bUn;
        if (b.score !== a.score) return b.score - a.score;
        return b.c.patch_presence - a.c.patch_presence;
      })
      .map((x) => x.c);
  }, [model.champions, searchText, roleFilter, unavailable]);

  const ourSlotsBans = schedule
    .map((s, i) => ({ s, i }))
    .filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "ban");
  const ourSlotsPicks = schedule
    .map((s, i) => ({ s, i }))
    .filter((x) => x.s.teamId === ourTeam.team_id && x.s.type === "pick");
  const oppSlotsBans = schedule
    .map((s, i) => ({ s, i }))
    .filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "ban");
  const oppSlotsPicks = schedule
    .map((s, i) => ({ s, i }))
    .filter((x) => x.s.teamId === oppTeam.team_id && x.s.type === "pick");

  const topRec = slotSuggestions[0];
  const isBanTurn = activeSlot?.type === "ban";
  const actingIsFpBan = isBanTurn && (activeSlot.seq === 1 || activeSlot.seq === 3 || activeSlot.seq === 5);

  const ourWinPct = Number((draftEdge.projectedProb * 100).toFixed(1));
  const oppWinPct = Number((100 - ourWinPct).toFixed(1));
  const ourSideColor = ourMapSide === "blue" ? "text-[#60A5FA]" : "text-[#F87171]";
  const oppSideColor = ourMapSide === "blue" ? "text-[#F87171]" : "text-[#60A5FA]";

  const renderBanTile = (s: DraftTurnSlot, i: number) => {
    const ch = actions[i];
    const isAct = i === activeIdx && !isDraftComplete;
    return (
      <button
        key={s.seq}
        type="button"
        onClick={() => setSelectedSlotIdx(i)}
        title={ch ? `${s.label}: ${ch}` : s.label}
        className={`flex flex-col items-center gap-0.5 rounded-lg border p-1 cursor-pointer transition-colors ${
          isAct
            ? "active-slot-ruby border-[#EF4444] bg-[#EF4444]/15"
            : "border-white/[0.06] bg-[#16161B] hover:border-white/20"
        }`}
      >
        {ch ? (
          <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" banned />
        ) : (
          <div className="flex h-8 w-8 items-center justify-center rounded-[5px] bg-white/[0.035] font-mono text-[9.5px] text-[#71717A]">
            {s.label.split(" ")[1]}
          </div>
        )}
        <span className="max-w-full truncate text-[9.5px] text-[#8E8E99] leading-tight">
          {ch || s.label.split(" ")[1]}
        </span>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* ================= 1. COMPACT SINGLE-ROW BROADCAST SCOREBOARD + WIN FORMULA POPOVER ================= */}
      <div className="relative studio-surface rounded-2xl px-3.5 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left Team Cluster */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => onOpenTeamPicker?.("our")}
              className="tactical-btn inline-flex items-center gap-2 rounded-lg bg-white/[0.05] px-2.5 py-1 text-[13px] font-semibold text-white hover:bg-white/[0.1] cursor-pointer"
            >
              <TeamCrest name={ourTeam.team_name} region={ourTeam.explorer.region} size="xs" />
              <span>{ourTeam.team_name}</span>
              <ChevronDown className="h-3 w-3 text-[#71717A]" />
            </button>
            <button
              type="button"
              onClick={() => setOurMapSide(ourMapSide === "blue" ? "red" : "blue")}
              className={`tactical-btn rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                ourMapSide === "blue"
                  ? "bg-[#3B82F6]/18 text-[#60A5FA]"
                  : "bg-[#EF4444]/18 text-[#F87171]"
              }`}
            >
              {ourMapSide === "blue" ? (isTr ? "Mavi" : "Blue") : isTr ? "Kırmızı" : "Red"}
            </button>
            <button
              type="button"
              onClick={() => setOurIsFirstPick(!ourIsFirstPick)}
              className={`tactical-btn rounded-md px-2 py-1 font-mono text-[10.5px] font-semibold cursor-pointer ${
                ourIsFirstPick ? "bg-white/12 text-white" : "bg-white/[0.04] text-[#A1A1AA]"
              }`}
            >
              {ourIsFirstPick ? "FP" : "SP"}
            </button>
          </div>

          {/* Center Interactive Win Projection Trigger + Game Status + Replay Menu */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Hover / Click Win Projection Explainability Trigger */}
            <div
              className="relative"
              onMouseEnter={() => setWinPopoverOpen(true)}
              onMouseLeave={() => {
                if (!winPopoverPinned) setWinPopoverOpen(false);
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setWinPopoverPinned((p) => {
                    const next = !p;
                    setWinPopoverOpen(next);
                    return next;
                  });
                }}
                aria-expanded={winPopoverOpen}
                className="tactical-btn inline-flex items-center gap-2 rounded-lg bg-[#09090B] border border-white/10 px-3 py-1 hover:border-white/25 cursor-pointer"
              >
                <span className={`font-mono text-[13px] font-bold tabular-nums ${ourSideColor}`}>
                  {ourWinPct.toFixed(1)}%
                </span>
                <span className="text-[11px] text-[#71717A]">
                  {isTr ? "Kazanma" : "Win"} ·{" "}
                  <span
                    className={
                      draftEdge.netDraftEdgePct > 0
                        ? "text-[#34D399]"
                        : draftEdge.netDraftEdgePct < 0
                          ? "text-[#F87171]"
                          : "text-[#A1A1AA]"
                    }
                  >
                    {isTr ? "Draft " : "Draft "}
                    {fmtSignedPp(draftEdge.netDraftEdgePct)}
                  </span>
                </span>
                <span className={`font-mono text-[13px] font-bold tabular-nums ${oppSideColor}`}>
                  {oppWinPct.toFixed(1)}%
                </span>
                <Info className="h-3.5 w-3.5 text-[#8E8E99]" />
              </button>

              {/* Transparent Mathematical Win Projection Breakdown Popover */}
              {winPopoverOpen && (
                <div
                  role="dialog"
                  aria-label={isTr ? "Kazanma Olasılığı Hesaplaması" : "Win Projection Breakdown"}
                  className="absolute left-1/2 top-full z-50 mt-2 w-[340px] sm:w-[390px] -translate-x-1/2 rounded-2xl border border-white/12 bg-[#111115]/98 p-4 shadow-2xl backdrop-blur-xl space-y-3 text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-display text-[14.5px] font-bold text-white">
                        {isTr
                          ? "Kazanma Olasılığı Nasıl Hesaplanır?"
                          : "How Win Projection Is Computed"}
                      </div>
                      <div className="text-[11px] text-[#8E8E99]">
                        {ourTeam.team_name} ({ourWinPct.toFixed(1)}%) vs {oppTeam.team_name} (
                        {oppWinPct.toFixed(1)}%) · P(A)+P(B)=100%
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setWinPopoverPinned(false);
                        setWinPopoverOpen(false);
                      }}
                      className="rounded p-1 text-[#71717A] hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Step 1: Pregame Prior (50% -> Pregame Base) */}
                  <div className="rounded-xl bg-white/[0.03] p-2.5 space-y-1.5 text-[11.5px] tabular-nums">
                    <div className="flex items-center justify-between font-semibold text-[#D4D4D8]">
                      <span>
                        {isTr ? "1. Maç Öncesi Temel (Elo + Taraf + Sıra)" : "1. Pregame Baseline (Elo + Side + Order)"}
                      </span>
                      <span className="font-mono text-white">
                        {(draftEdge.pregameBaseProb * 100).toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[#A1A1AA]">
                      <span>
                        {isTr ? "Takım Elo Farkı" : "Team Elo Gap"} ({draftEdge.pregameBreakdown.ourElo} vs{" "}
                        {draftEdge.pregameBreakdown.oppElo})
                      </span>
                      <span
                        className={`font-mono ${
                          draftEdge.pregameBreakdown.eloDeltaPct >= 0 ? "text-[#34D399]" : "text-[#F87171]"
                        }`}
                      >
                        {fmtSignedPp(draftEdge.pregameBreakdown.eloDeltaPct)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[#A1A1AA]">
                      <span>
                        {isTr ? "Harita Tarafı" : "Map Side"} (
                        {ourMapSide === "blue" ? (isTr ? "Mavi" : "Blue") : isTr ? "Kırmızı" : "Red"})
                      </span>
                      <span
                        className={`font-mono ${
                          draftEdge.pregameBreakdown.sideDeltaPct >= 0 ? "text-[#34D399]" : "text-[#F87171]"
                        }`}
                      >
                        {fmtSignedPp(draftEdge.pregameBreakdown.sideDeltaPct)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[#A1A1AA]">
                      <span>
                        {isTr ? "Seçim Sırası" : "Selection Order"} ({ourIsFirstPick ? "FP1" : "SP"}
                        {draftEdge.pregameBreakdown.fpDecayApplied ? " · G3–5 0.65×" : ""})
                      </span>
                      <span
                        className={`font-mono ${
                          draftEdge.pregameBreakdown.orderDeltaPct >= 0 ? "text-[#34D399]" : "text-[#F87171]"
                        }`}
                      >
                        {fmtSignedPp(draftEdge.pregameBreakdown.orderDeltaPct)}
                      </span>
                    </div>
                  </div>

                  {/* Step 2: Live Draft Impact */}
                  <div className="rounded-xl bg-white/[0.03] p-2.5 space-y-1.5 text-[11.5px] tabular-nums">
                    <div className="flex items-center justify-between font-semibold text-[#D4D4D8]">
                      <span>{isTr ? "2. Canlı Draft Etkisi (Sadece Seçimler)" : "2. Live Draft Impact (Picks Only)"}</span>
                      <span
                        className={`font-mono ${
                          draftEdge.netDraftEdgePct >= 0 ? "text-[#34D399]" : "text-[#F87171]"
                        }`}
                      >
                        {fmtSignedPp(draftEdge.netDraftEdgePct)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[#A1A1AA]">
                      <span>{t(locale, "factor_comfort")}</span>
                      <span className="font-mono">{fmtSignedPp(draftEdge.factorsPct.comfortForm)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[#A1A1AA]">
                      <span>{t(locale, "factor_gd14")}</span>
                      <span className="font-mono">{fmtSignedPp(draftEdge.factorsPct.laneGd14)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] text-[#71717A]">
                      <span>
                        {isTr
                          ? "2v2 Sinerji · Counter · Komp · Fearless"
                          : "2v2 Synergy · Counter · Comp · Fearless"}
                      </span>
                      <span className="font-mono">
                        {isTr ? "0.0pp (L2 tarafından sıfırlandı)" : "0.0pp (shrunk by L2)"}
                      </span>
                    </div>
                    {Math.abs(draftEdge.factorsPct.structuralGuard) >= 0.05 && (
                      <div className="flex items-center justify-between border-t border-white/[0.06] pt-1.5 font-medium">
                        <span className="text-[#FCA5A5]">{t(locale, "factor_structural_guard")}</span>
                        <span
                          className={`font-mono font-semibold ${
                            draftEdge.factorsPct.structuralGuard > 0 ? "text-[#34D399]" : "text-[#F87171]"
                          }`}
                        >
                          {fmtSignedPp(draftEdge.factorsPct.structuralGuard)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Honest Statistical Limitation Note */}
                  <div className="rounded-lg bg-[#3B82F6]/10 px-2.5 py-2 text-[11px] leading-relaxed text-[#BFDBFE]">
                    {isTr ? (
                      <>
                        <strong>Şeffaf Model Notu:</strong> 1.213 maçta eğitilip 444 adet 2026 maçında
                        test edildi (<span className="font-mono">LogLoss 0.6481</span> vs Elo+Taraf{" "}
                        <span className="font-mono">0.6502</span>, güven aralığı{" "}
                        <span className="font-mono">
                          {Math.round(draftEdge.probBand[0] * 100)}–{Math.round(draftEdge.probBand[1] * 100)}%
                        </span>
                        ). Pro maçlarda sonucu ağırlıkla Elo + Taraf + Oyuncu Konforu + GD@14 belirlediği
                        için L2 NNLS diğer 4 terimi dürüstçe <span className="font-mono">0.0</span>'a
                        çekti; saf <span className="font-mono">Δ₂</span> Counter ve 2v2 Sinerji ise
                        %52,0 Top-5 önericisinde ve sezgisel 2-Ply AI rakipte aktiftir.
                      </>
                    ) : (
                      <>
                        <strong>Honest Model Note:</strong> Fitted on 1,213 matches &amp; tested on 444
                        held-out 2026 games (<span className="font-mono">LogLoss 0.6481</span> vs Elo+Side{" "}
                        <span className="font-mono">0.6502</span>, uncertainty band{" "}
                        <span className="font-mono">
                          {Math.round(draftEdge.probBand[0] * 100)}–{Math.round(draftEdge.probBand[1] * 100)}%
                        </span>
                        ). Non-negative L2 regularization shrunk zero-signal outcome terms honestly to{" "}
                        <span className="font-mono">0.0</span>; pure <span className="font-mono">Δ₂</span>{" "}
                        Counters &amp; 2v2 Synergies drive our 52.0% Top-5 recommender and heuristic 2-Ply AI.
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            <span className="rounded-md bg-white/[0.06] px-2 py-1 font-mono text-[11px] font-semibold text-white">
              G{gameNumber} · {filledCount}/20
            </span>

            {/* Compact Pro Bo5 Replay Popover Menu (No Permanent Bulky Select Row!) */}
            <div className="relative" ref={replayMenuRef}>
              <button
                type="button"
                onClick={() => setReplayMenuOpen((v) => !v)}
                className="tactical-btn inline-flex items-center gap-1.5 rounded-lg bg-white/[0.05] px-2.5 py-1 text-[11.5px] font-medium text-[#E4E4E7] hover:bg-white/[0.1] cursor-pointer"
              >
                <Film className="h-3.5 w-3.5 text-[#60A5FA]" />
                <span>{isTr ? "Pro Tekrar" : "Pro Replays"}</span>
                <ChevronDown className="h-3 w-3 text-[#71717A]" />
              </button>

              {replayMenuOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-[310px] rounded-xl border border-white/10 bg-[#121215] p-2.5 shadow-2xl space-y-2">
                  <div className="px-1.5 text-[11px] font-medium text-[#8E8E99]">
                    {isTr ? "Resmi 2026 Bo5 Serisi Yükle" : "Load Official 2026 Bo5 Series"}
                  </div>
                  {showcaseSeries.map((sr) => (
                    <div
                      key={sr.series_id}
                      className="rounded-lg bg-white/[0.03] px-2.5 py-2 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="font-semibold text-white truncate">{sr.score_summary}</span>
                        <span className="font-mono text-[10px] text-[#8E8E99]">v{sr.patch}</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {sr.games.map((gm, gIdx) => (
                          <button
                            key={gm.game_number}
                            type="button"
                            onClick={() => {
                              onLoadShowcaseGame(sr, gIdx);
                              setReplayMenuOpen(false);
                            }}
                            className="rounded-md bg-white/[0.07] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-white hover:bg-[#3B82F6] cursor-pointer"
                          >
                            G{gm.game_number}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Team & Utility Controls */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => onToggleAutoOpponent?.(!autoOpponent)}
              disabled={Boolean(activeReplayGame)}
              title={
                isTr
                  ? `Yapay Zeka Rakip (${oppTeam.team_name}): Kendi 5 oyuncusu, senin kadron ve tahtadaki canlı ban/pick bağlamına göre 2 hamle ileri bakarak oynar`
                  : `AI Opponent (${oppTeam.team_name}): Drafts purely from live board context, both teams' rosters, and 2-ply counter lookahead`
              }
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                autoOpponent && !activeReplayGame
                  ? "bg-[#10B981]/20 text-[#34D399] ring-1 ring-inset ring-[#10B981]/45"
                  : "bg-white/[0.04] text-[#A1A1AA] hover:bg-white/[0.1] hover:text-white"
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              <span>{isTr ? "AI Rakip" : "AI Opponent"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNotesPanelOpen((v) => !v);
                if (!noteTarget) setNoteTarget(oppTeam.team_name);
              }}
              title={isTr ? "Koç Hazırlık Notları" : "Coach Prep Notes"}
              className={`tactical-btn inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer ${
                notesPanelOpen || relevantCoachNotes.length > 0
                  ? "bg-[#FBBF24]/15 text-[#FDE68A]"
                  : "bg-white/[0.04] text-[#A1A1AA] hover:bg-white/[0.1] hover:text-white"
              }`}
            >
              <StickyNote className="h-3.5 w-3.5" />
              {relevantCoachNotes.length > 0 && (
                <span className="font-mono text-[10px] font-bold">{relevantCoachNotes.length}</span>
              )}
            </button>
            <button
              type="button"
              onClick={onSwapTeams}
              title={t(locale, "swap_teams")}
              className="tactical-btn rounded-lg bg-white/[0.04] p-1.5 text-[#A1A1AA] hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (!timerOn) setSecondsLeft(30);
                setTimerOn((v) => !v);
              }}
              title="30s Shot Clock"
              className={`tactical-btn inline-flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11px] cursor-pointer ${
                timerOn && secondsLeft === 0
                  ? "bg-[#EF4444]/20 text-[#FCA5A5] font-semibold"
                  : timerOn
                    ? "bg-[#3B82F6]/18 text-[#93C5FD]"
                    : "bg-white/[0.04] text-[#8E8E99] hover:text-white"
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {timerOn ? `${secondsLeft}s` : "30s"}
            </button>
            {selectedSlotIdx !== null && actions[selectedSlotIdx] && (
              <button
                type="button"
                onClick={handleClearSelectedSlot}
                className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-[#EF4444]/16 px-2 py-1 text-[11px] text-[#FCA5A5] hover:bg-[#EF4444]/25 cursor-pointer"
              >
                <Eraser className="h-3 w-3" />
                {actions[selectedSlotIdx]}
              </button>
            )}
            <button
              type="button"
              onClick={handleUndo}
              title={`${t(locale, "undo_btn")} (Ctrl+Z)`}
              className="tactical-btn rounded-lg bg-white/[0.04] p-1.5 text-[#A1A1AA] hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onResetGame}
              title={t(locale, "reset_game_btn")}
              className="tactical-btn rounded-lg bg-white/[0.04] p-1.5 text-[#A1A1AA] hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleSavePlanA}
              title={t(locale, "branch_save_btn")}
              className="tactical-btn rounded-lg bg-white/[0.04] p-1.5 text-[#60A5FA] hover:bg-white/[0.1] cursor-pointer"
            >
              <Bookmark className="h-3.5 w-3.5" />
            </button>
            {planA && (
              <button
                type="button"
                onClick={() => setShowPlanDiff((v) => !v)}
                className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-[#3B82F6]/16 px-2 py-1 text-[11px] font-medium text-[#93C5FD] cursor-pointer"
              >
                <GitCompare className="h-3 w-3" />
                A/B
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenTeamPicker?.("opp")}
              className="tactical-btn inline-flex items-center gap-2 rounded-lg bg-white/[0.05] px-2.5 py-1 text-[13px] font-semibold text-white hover:bg-white/[0.1] cursor-pointer"
            >
              <span>{oppTeam.team_name}</span>
              <TeamCrest name={oppTeam.team_name} region={oppTeam.explorer.region} size="xs" />
            </button>
          </div>
        </div>

        {/* Hairline Side-Matched Win Tension Progress Bar */}
        <div
          className="relative h-1 w-full overflow-hidden rounded-full cursor-pointer"
          onClick={() => {
            setWinPopoverPinned((p) => {
              const next = !p;
              setWinPopoverOpen(next);
              return next;
            });
          }}
          title={isTr ? "Detaylı hesaplama için tıkla" : "Click for Win Projection formula"}
        >
          <div
            className={`absolute inset-0 ${
              ourMapSide === "blue" ? "bg-[#EF4444]/45" : "bg-[#3B82F6]/45"
            }`}
          />
          <div
            className={`relative h-full transition-all duration-300 ${
              ourMapSide === "blue" ? "bg-[#3B82F6]" : "bg-[#EF4444]"
            }`}
            style={{ width: `${Math.max(5, Math.min(95, ourWinPct))}%` }}
          />
          <div className="absolute left-1/2 top-0 bottom-0 w-[1.5px] bg-white/50" />
        </div>
      </div>

      {/* Inline Context-Aware AI Opponent Status Banner */}
      {autoOpponent && !activeReplayGame && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#10B981]/30 bg-[#10B981]/[0.07] px-3.5 py-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#10B981]/20 px-2 py-0.5 text-[10.5px] font-bold text-[#34D399]">
              <Bot className="h-3 w-3" />
              {aiThinking
                ? isTr
                  ? `AI · ${oppTeam.team_name} tahtayı okuyor...`
                  : `AI · ${oppTeam.team_name} reading board...`
                : isTr
                  ? `AI · ${oppTeam.team_name} (2-Ply Sezgisel)`
                  : `AI · ${oppTeam.team_name} (2-Ply Heuristic)`}
            </span>
            {lastAiMove ? (
              <span className="inline-flex flex-wrap items-center gap-1.5 text-[#D4D4D8] min-w-0">
                <strong className="text-white">
                  {lastAiMove.label} {lastAiMove.champion}
                </strong>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#6EE7B7]">
                  {lastAiMove.categoryLabel}
                </span>
                <span className="text-[#A1A1AA] truncate">— {lastAiMove.reason}</span>
              </span>
            ) : (
              <span className="text-[#A1A1AA]">
                {isTr
                  ? `Sen ${ourTeam.team_name}, AI ${oppTeam.team_name} — ezber ban atmaz; iki kadroya, açık rollere ve canlı ban/pick bağlamına göre karşılık verir.`
                  : `You play ${ourTeam.team_name}, AI plays ${oppTeam.team_name} — zero blind habits; reacts to open roles, both rosters, and live bans/picks.`}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenTeamPicker && (
              <button
                type="button"
                onClick={() => onOpenTeamPicker("opp")}
                className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#E4E4E7] hover:bg-white/12 cursor-pointer"
              >
                {isTr ? "AI Takımını Değiştir" : "Switch AI Team"}
              </button>
            )}
            <button
              type="button"
              onClick={() => onToggleAutoOpponent?.(false)}
              className="text-[11px] font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              {isTr ? "Durdur" : "Pause AI"}
            </button>
          </div>
        </div>
      )}

      {/* Pinned Coach Prep Notes Strip & Inline Drawer */}
      {(relevantCoachNotes.length > 0 || notesPanelOpen) && (
        <div className="rounded-xl border border-[#FBBF24]/25 bg-[#121215] px-3.5 py-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#FDE68A]">
                <StickyNote className="h-3.5 w-3.5" />
                {isTr ? "Koç Hazırlık Notları" : "Pinned Coach Notes"} ({relevantCoachNotes.length})
              </span>
              {!notesPanelOpen &&
                relevantCoachNotes.slice(0, 3).map((n) => (
                  <span
                    key={n.id}
                    className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-0.5 text-[11.5px] text-[#E4E4E7]"
                  >
                    <strong className="text-[#FDE68A]">{n.target}:</strong>
                    <span className="truncate max-w-[260px]">{n.text}</span>
                  </span>
                ))}
            </div>
            <button
              type="button"
              onClick={() => setNotesPanelOpen((v) => !v)}
              className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#D4D4D8] hover:bg-white/12 cursor-pointer"
            >
              {notesPanelOpen ? (isTr ? "Daralt" : "Collapse") : isTr ? "Not Ekle / Yönet" : "Add / Manage"}
            </button>
          </div>

          {notesPanelOpen && (
            <div className="space-y-2.5 border-t border-white/[0.06] pt-2.5">
              {relevantCoachNotes.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {relevantCoachNotes.map((n) => (
                    <div
                      key={n.id}
                      className="flex items-start justify-between gap-2 rounded-lg bg-white/[0.035] px-2.5 py-1.5 text-[11.5px]"
                    >
                      <div className="min-w-0">
                        <span className="mr-1.5 rounded bg-[#FBBF24]/15 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase text-[#FDE68A]">
                          {n.scope}
                        </span>
                        <strong className="text-white">{n.target}:</strong>{" "}
                        <span className="text-[#D4D4D8]">{n.text}</span>
                      </div>
                      {onDeleteCoachNote && (
                        <button
                          type="button"
                          onClick={() => onDeleteCoachNote(n.id)}
                          aria-label="Delete note"
                          className="shrink-0 rounded p-1 text-[#71717A] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {onAddCoachNote && (
                <form onSubmit={handleSubmitCoachNote} className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-lg bg-[#09090B] p-0.5 text-[11px]">
                    {(
                      [
                        ["team", isTr ? "Takım" : "Team"],
                        ["player", isTr ? "Oyuncu" : "Player"],
                        ["champion", isTr ? "Şampiyon" : "Champion"],
                      ] as const
                    ).map(([sc, lbl]) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => {
                          setNoteScope(sc);
                          if (sc === "team") setNoteTarget(oppTeam.team_name);
                          else if (sc === "player") setNoteTarget(oppLineup.mid?.player_name ?? "");
                          else setNoteTarget(slotSuggestions[0]?.champion ?? ourPicks[0] ?? "");
                        }}
                        className={`rounded-md px-2 py-1 font-medium cursor-pointer ${
                          noteScope === sc
                            ? "bg-white/14 text-white font-semibold"
                            : "text-[#8E8E99] hover:text-white"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={noteTarget}
                    onChange={(e) => setNoteTarget(e.target.value)}
                    placeholder={
                      noteScope === "team"
                        ? oppTeam.team_name
                        : noteScope === "player"
                          ? oppLineup.mid?.player_name ?? "Player"
                          : topRec?.champion ?? "Champion"
                    }
                    className="w-36 rounded-lg border border-white/10 bg-[#09090B] px-2.5 py-1.5 text-[11.5px] text-white placeholder:text-[#71717A] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={noteDraftText}
                    onChange={(e) => setNoteDraftText(e.target.value)}
                    placeholder={
                      isTr
                        ? "Örn: Red FP'de Orianna bırakma, R4/R5 Skarner tuzağına dikkat..."
                        : "e.g., Deny Orianna on Red FP, watch R4/R5 jungler pinch..."
                    }
                    className="min-w-[200px] flex-1 rounded-lg border border-white/10 bg-[#09090B] px-2.5 py-1.5 text-[11.5px] text-white placeholder:text-[#71717A] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="tactical-btn inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-[11.5px] font-semibold text-[#09090B] hover:bg-[#E4E4E7] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isTr ? "Sabitle" : "Pin Note"}</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Ultra-Slim Single-Line Replay Bar + 20-Turn AI Audit Toggle */}
      {replayGameObj && activeReplayGame && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#121215] border border-white/[0.07] px-3.5 py-1.5 text-[12px]">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded bg-[#3B82F6]/16 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#93C5FD]">
                REPLAY
              </span>
              <span className="font-semibold text-white">
                {activeReplayGame.series.score_summary} · G{replayGameObj.game_number}
              </span>
              <span className="font-mono text-[11px] text-[#8E8E99]">Turn {replayTurnCount}/20</span>
              {replayActualNext && (
                <span className="inline-flex items-center gap-1.5 text-[#D4D4D8]">
                  <span className="text-[#71717A]">{isTr ? "Gerçek:" : "Actual:"}</span>
                  <ChampAvatar
                    name={replayActualNext.champion}
                    ddKey={model.champions[replayActualNext.champion]?.dd_key}
                    size="xs"
                    banned={replayActualNext.type === "ban"}
                    className="!w-5 !h-5"
                  />
                  <strong className="text-white">
                    {replayActualNext.type.toUpperCase()} {replayActualNext.champion}
                  </strong>
                  {replayTop5Rank >= 0 && (
                    <span className="rounded bg-[#10B981]/16 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#34D399]">
                      Top-5 HIT (#{replayTop5Rank + 1})
                    </span>
                  )}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAuditOpen((v) => !v)}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  auditOpen
                    ? "bg-[#3B82F6] text-white"
                    : "bg-[#3B82F6]/16 text-[#93C5FD] hover:bg-[#3B82F6]/28"
                }`}
              >
                <Sparkles className="h-3 w-3" />
                <span>{isTr ? "20-Tur AI Denetimi" : "20-Turn AI Audit"}</span>
              </button>
              <button
                type="button"
                disabled={replayTurnCount <= 0}
                onClick={() => applyReplayTurn(replayTurnCount - 1)}
                className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] text-white disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <input
                type="range"
                min={0}
                max={replayGameObj.draft_actions.length}
                value={replayTurnCount}
                onChange={(e) => applyReplayTurn(Number(e.target.value))}
                aria-label={t(locale, "replay_scrubber_title")}
                className="w-28 sm:w-36 accent-[#3B82F6]"
              />
              <button
                type="button"
                disabled={replayTurnCount >= replayGameObj.draft_actions.length}
                onClick={() => applyReplayTurn(replayTurnCount + 1)}
                className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-[#09090B] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {onCloseReplay && (
                <button
                  type="button"
                  onClick={() => {
                    setAuditOpen(false);
                    onCloseReplay();
                  }}
                  className="rounded p-1 text-[#71717A] hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* 20-Turn Causal AI vs Pro Reality Audit Drawer */}
          {auditOpen && proAudit && (
            <div className="studio-surface rounded-2xl border border-[#3B82F6]/30 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-[#60A5FA]" />
                    <h3 className="font-display text-[15px] font-bold text-white">
                      {isTr
                        ? "20-Tur Draft Denetimi — DraftEdge AI vs Gerçek Pro Kararları"
                        : "20-Turn Draft Audit — DraftEdge AI vs. Pro Stage Reality"}
                    </h3>
                  </div>
                  <p className="text-[11.5px] text-[#8E8E99]">
                    {isTr
                      ? "Her tur yalnızca o ana kadarki açık bilgilerle nedensel olarak hesaplanır. Herhangi bir tura tıklayarak tahtaya zıpla."
                      : "Every turn is scored causally with zero future leakage. Click any turn or turning point to jump the board directly."}
                  </p>
                </div>

                {/* Compact KPI Pills */}
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] tabular-nums">
                  <div className="rounded-lg bg-[#10B981]/14 px-2.5 py-1 text-[#34D399] font-semibold">
                    Top-5: {proAudit.top5Hits}/{proAudit.totalTurns} ({proAudit.hitRateTop5Pct}%)
                  </div>
                  <div className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-white">
                    #1 {isTr ? "Tam" : "Exact"}: <strong>{proAudit.top1Hits}</strong> · Top-3:{" "}
                    <strong>{proAudit.top3Hits}</strong>
                  </div>
                  <div className="rounded-lg bg-white/[0.05] px-2.5 py-1 text-[#D4D4D8]">
                    {isTr ? "Ban" : "Bans"} {proAudit.banTop5Hits}/{proAudit.banTurns} ·{" "}
                    {isTr ? "Seçim" : "Picks"} {proAudit.pickTop5Hits}/{proAudit.pickTurns}
                  </div>
                  <div
                    className={`rounded-lg px-2.5 py-1 font-semibold ${
                      proAudit.finalDraftEdgePct >= 0
                        ? "bg-[#3B82F6]/16 text-[#93C5FD]"
                        : "bg-[#EF4444]/16 text-[#FCA5A5]"
                    }`}
                  >
                    {isTr ? "Final Draft:" : "Final Edge:"} {fmtSignedPp(proAudit.finalDraftEdgePct)}
                  </div>
                </div>
              </div>

              {/* 3 Highest-Impact Turning Points */}
              {proAudit.turningPoints.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-[#8E8E99]">
                    {isTr ? "Kırılma Anları:" : "Key Turning Points:"}
                  </span>
                  {proAudit.turningPoints.map((tp) => (
                    <button
                      key={tp.seq}
                      type="button"
                      onClick={() => applyReplayTurn(tp.seq)}
                      className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] cursor-pointer ${
                        replayTurnCount === tp.seq
                          ? "border-[#3B82F6] bg-[#3B82F6]/18 text-white"
                          : "border-white/[0.08] bg-white/[0.03] text-[#E4E4E7] hover:bg-white/[0.08]"
                      }`}
                    >
                      <span className="font-mono text-[10px] text-[#8E8E99]">
                        T{tp.seq} · {tp.label}
                      </span>
                      <ChampAvatar
                        name={tp.actualChampion}
                        ddKey={model.champions[tp.actualChampion]?.dd_key}
                        size="xs"
                        className="!w-4 !h-4"
                      />
                      <strong className="text-white">{tp.actualChampion}</strong>
                      <span
                        className={`font-mono text-[10.5px] font-semibold ${
                          tp.edgeDeltaPct > 0
                            ? "text-[#34D399]"
                            : tp.edgeDeltaPct < 0
                              ? "text-[#F87171]"
                              : "text-[#A1A1AA]"
                        }`}
                      >
                        {fmtSignedPp(tp.edgeDeltaPct)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Compact 20-Turn Clickable Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5 max-h-[260px] overflow-y-auto pr-1">
                {proAudit.turns.map((tr) => {
                  const isCurrent = replayTurnCount === tr.seq;
                  const badgeStyle =
                    tr.verdict === "exact"
                      ? "bg-[#10B981]/20 text-[#34D399]"
                      : tr.verdict === "top3"
                        ? "bg-[#3B82F6]/20 text-[#93C5FD]"
                        : tr.verdict === "top5"
                          ? "bg-white/12 text-[#E4E4E7]"
                          : "bg-amber-500/15 text-amber-300";
                  const badgeText =
                    tr.verdict === "exact"
                      ? "AI #1"
                      : tr.aiRank !== null && tr.aiRank <= 5
                        ? `Top-5 (#${tr.aiRank})`
                        : tr.aiRank !== null
                          ? `#${tr.aiRank}`
                          : isTr
                            ? "Sürpriz"
                            : "Pivot";
                  return (
                    <button
                      key={tr.seq}
                      type="button"
                      onClick={() => applyReplayTurn(tr.seq)}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? "border-[#3B82F6] bg-[#3B82F6]/14"
                          : "border-white/[0.06] bg-white/[0.025] hover:bg-white/[0.06]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChampAvatar
                          name={tr.actualChampion}
                          ddKey={model.champions[tr.actualChampion]?.dd_key}
                          size="xs"
                          banned={tr.type === "ban"}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 text-[11px]">
                            <span className="font-mono text-[#71717A]">
                              {tr.seq}. {tr.label}
                            </span>
                            <span className="truncate font-semibold text-white">
                              {tr.actualChampion}
                            </span>
                          </div>
                          <div className="truncate text-[10px] text-[#8E8E99]">
                            {isTr ? "AI #1:" : "AI #1:"} {tr.aiTop1}
                            {tr.type === "pick" && (
                              <span
                                className={`ml-1.5 font-mono ${
                                  tr.edgeDeltaPct > 0
                                    ? "text-[#34D399]"
                                    : tr.edgeDeltaPct < 0
                                      ? "text-[#F87171]"
                                      : "text-[#71717A]"
                                }`}
                              >
                                {fmtSignedPp(tr.edgeDeltaPct)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold ${badgeStyle}`}
                      >
                        {badgeText}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional Bo5 Blueprint Bar */}
      {activeBlueprint && Object.keys(activeBlueprint).length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#121215] border border-[#3B82F6]/30 px-3.5 py-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <Layers className="h-3.5 w-3.5 text-[#60A5FA]" />
            <span className="font-semibold text-[#93C5FD]">
              {isTr ? `Bo5 Planı (M${gameNumber})` : `Bo5 Blueprint (G${gameNumber})`}
            </span>
            {ROLES.map((r) => {
              const ch = activeBlueprint[r];
              if (!ch) return null;
              const locked = ourPicks.includes(ch);
              const blocked = unavailable.has(ch) && !locked;
              return (
                <button
                  key={r}
                  type="button"
                  disabled={blocked || locked || isDraftComplete}
                  onClick={() => lockChampion(ch)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] cursor-pointer disabled:cursor-default ${
                    locked
                      ? "bg-[#10B981]/16 text-[#34D399]"
                      : blocked
                        ? "bg-[#EF4444]/14 text-[#FCA5A5] line-through opacity-65"
                        : "bg-white/[0.06] text-white hover:bg-white/[0.12]"
                  }`}
                >
                  <span className="text-[#8E8E99]">{roleLabel(r, locale)}</span>
                  <span className="font-medium">{ch}</span>
                </button>
              );
            })}
          </div>
          {onClearBlueprint && (
            <button
              type="button"
              onClick={onClearBlueprint}
              className="rounded p-1 text-[#71717A] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Optional Plan A vs B Diff Strip */}
      {showPlanDiff && planA && (
        <div className="studio-surface rounded-2xl border-[#3B82F6]/30 p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#93C5FD]">
              <GitCompare className="h-4 w-4" />
              {t(locale, "plan_a_vs_b_title")}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRestorePlanA}
                className="rounded-md bg-white/[0.06] px-2.5 py-1 text-[11.5px] text-white hover:bg-white/12 cursor-pointer"
              >
                {t(locale, "branch_restore_btn")}
              </button>
              <button
                type="button"
                onClick={() => setShowPlanDiff(false)}
                className="rounded p-1 text-[#8E8E99] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
            <div className="rounded-xl bg-white/[0.03] p-2.5 space-y-1">
              <div className="flex justify-between font-mono">
                <span className="text-[#A1A1AA]">{planA.label}</span>
                <span className="font-semibold text-white">
                  {(planA.projectedProb * 100).toFixed(1)}% ({fmtSignedPp(planA.netDraftEdgePct)})
                </span>
              </div>
              <div className="text-[#D4D4D8]">
                {ourTeam.team_name}: {planA.ourPicks.join(", ") || "—"}
              </div>
            </div>
            <div className="rounded-xl bg-[#3B82F6]/10 p-2.5 space-y-1">
              <div className="flex justify-between font-mono">
                <span className="text-[#93C5FD]">Plan B ({isTr ? "Canlı" : "Live"})</span>
                <span className="font-semibold text-[#34D399]">
                  {ourWinPct.toFixed(1)}% (Δ {fmtSignedPp(draftEdge.netDraftEdgePct - planA.netDraftEdgePct)} vs A)
                </span>
              </div>
              <div className="text-white">
                {ourTeam.team_name}: {ourPicks.join(", ") || "—"}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= 2. ZERO-SCROLL 3-COLUMN BROADCAST STAGE (ALL 20 SLOTS + GRID ABOVE FOLD!) ================= */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT 3 COLS: Our 5 Compact Splash Picks (58px) + Grouped [B1-3]|[B4-5] Bans */}
        <div className="xl:col-span-3 studio-surface rounded-2xl p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2 min-w-0">
              <SideBadge side={ourMapSide} locale={locale} />
              <OrderBadge isFp={ourIsFirstPick} />
              <span className="truncate font-display text-[15px] font-bold text-white">
                {ourTeam.team_name}
              </span>
            </div>
            <span className={`font-mono text-[14px] font-bold tabular-nums ${ourSideColor}`}>
              {ourWinPct.toFixed(1)}%
            </span>
          </div>

          <div className="space-y-1.5">
            {ourSlotsPicks.map(({ s, i }) => {
              const ch = actions[i];
              const isAct = i === activeIdx && !isDraftComplete;
              const resolved = ch ? ourRoleRes.resolvedPicks.find((r) => r.champion === ch) : undefined;
              return (
                <button
                  key={s.seq}
                  type="button"
                  onClick={() => setSelectedSlotIdx(i)}
                  className={`relative h-[58px] w-full overflow-hidden rounded-xl border px-2.5 text-left transition-all cursor-pointer flex items-center ${
                    isAct
                      ? ourMapSide === "blue"
                        ? "active-slot-blue border-[#3B82F6] bg-[#101828]"
                        : "active-slot-ruby border-[#EF4444] bg-[#1F1013]"
                      : ch
                        ? "border-white/[0.08] bg-[#16161B] hover:border-white/25"
                        : "border-white/[0.05] bg-[#151519] hover:border-white/15"
                  }`}
                >
                  {ch && (
                    <ChampSplashBackdrop
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      align="left"
                      tone={ourMapSide === "blue" ? "blue" : "ruby"}
                    />
                  )}
                  <div className="relative z-10 flex items-center gap-2.5 min-w-0 w-full">
                    {ch ? (
                      <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" />
                    ) : (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white/[0.04] font-mono text-[10px] font-semibold text-[#71717A]">
                        {s.label.split(" ")[1]}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className={`font-mono text-[9.5px] font-semibold ${ourSideColor}`}>
                        {s.label} {resolved ? `· ${roleLabel(resolved.primaryRole, locale)}` : ""}
                      </div>
                      <div className="truncate font-display text-[15px] font-bold text-white leading-tight">
                        {ch || (isAct ? (isTr ? "Seçim Bekleniyor..." : "Selecting...") : "—")}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Grouped [B1-B3] | [B4-B5] Bans (100% Visible Above Fold!) */}
          <div className="flex items-center gap-1.5 pt-1">
            <div className="grid flex-1 grid-cols-3 gap-1">
              {ourSlotsBans.slice(0, 3).map(({ s, i }) => renderBanTile(s, i))}
            </div>
            <div className="h-8 w-[1px] bg-white/10" />
            <div className="grid w-[39%] grid-cols-2 gap-1">
              {ourSlotsBans.slice(3, 5).map(({ s, i }) => renderBanTile(s, i))}
            </div>
          </div>

          {/* Compact Comp Telemetry Line */}
          <div className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5 font-mono text-[10.5px] text-[#A1A1AA]">
            <span>
              AD {draftEdge.compDiagnostics.ourDamageSplit.ad} · AP{" "}
              {draftEdge.compDiagnostics.ourDamageSplit.ap} · Tank{" "}
              {draftEdge.compDiagnostics.ourDamageSplit.tank}
            </span>
            <span className="text-white">
              Eng {draftEdge.compDiagnostics.ourEngage} · Frt {draftEdge.compDiagnostics.ourFrontline}
            </span>
          </div>
        </div>

        {/* CENTER 6 COLS: Compact Tactical #1 Call Strip + Spacious Champion Grid + Horizontal Hard Fearless Tray */}
        <div className="xl:col-span-6 space-y-3">
          {/* Sleek Compact #1 AI Call Strip (~122px instead of 235px!) */}
          {!isDraftComplete && activeSlot && topRec ? (
            <div
              className={`relative overflow-hidden rounded-2xl border p-3.5 space-y-2.5 ${
                isBanTurn
                  ? "border-[#EF4444]/35 bg-[#170D10]"
                  : "border-[#3B82F6]/35 bg-[#0F1520]"
              }`}
            >
              <ChampSplashBackdrop
                name={topRec.champion}
                ddKey={model.champions[topRec.champion]?.dd_key}
                align="left"
                tone={isBanTurn ? "ruby" : "blue"}
              />
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <ChampAvatar
                    name={topRec.champion}
                    ddKey={model.champions[topRec.champion]?.dd_key}
                    size="md"
                    banned={isBanTurn}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${
                          isBanTurn ? "bg-[#EF4444] text-white" : "bg-[#3B82F6] text-white"
                        }`}
                      >
                        {isBanTurn ? t(locale, "top_ban_call") : t(locale, "top_pick_call")}
                      </span>
                      <span className="font-display text-[19px] font-bold text-white leading-none">
                        {topRec.champion}
                      </span>
                      <span className="text-[11.5px] text-[#A1A1AA]">
                        {roleLabel(topRec.role, locale)} · {actingTeam.team_name} ({activeSlot.label})
                      </span>
                      {isBanTurn && topRec.safeToBan && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-[#10B981]/16 px-1.5 py-0.5 text-[10px] font-medium text-[#34D399]">
                          <Shield className="h-2.5 w-2.5" />
                          {t(locale, "safe_to_ban_badge")}
                        </span>
                      )}
                      {actingIsFpBan && (
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[#D4D4D8]">
                          FP1 Protect
                        </span>
                      )}
                      {topRec.rosterFit && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            topRec.rosterFit.status === "proven_comfort"
                              ? "bg-[#10B981]/16 text-[#34D399]"
                              : topRec.rosterFit.status === "low_wr_comfort" ||
                                  topRec.rosterFit.status === "off_meta_comfort"
                                ? "bg-amber-500/18 text-amber-300"
                                : "bg-[#6366F1]/18 text-[#C7D2FE]"
                          }`}
                        >
                          {topRec.rosterFit.label}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#D4D4D8]">
                      <span className="truncate">{topRec.reason}</span>
                      {topRec.factors && topRec.factors.length > 0 && (
                        <span className="inline-flex flex-wrap items-center gap-1 font-mono text-[10px] tabular-nums">
                          {topRec.factors.slice(0, 3).map((f) => (
                            <span
                              key={f.label}
                              className={`rounded px-1.5 py-[0.5px] ${
                                f.value >= 0
                                  ? "bg-[#10B981]/14 text-[#34D399]"
                                  : "bg-[#EF4444]/14 text-[#F87171]"
                              }`}
                            >
                              {f.label} {f.value >= 0 ? "+" : ""}
                              {f.value.toFixed(2)}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11.5px] font-semibold text-[#D4D4D8] tabular-nums">
                    {Math.round(topRec.probability * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => lockChampion(topRec.champion)}
                    className={`tactical-btn rounded-xl px-3.5 py-2 text-[12.5px] font-semibold cursor-pointer ${
                      isBanTurn
                        ? "bg-[#EF4444] text-white hover:bg-[#DC2626]"
                        : "bg-white text-[#09090B] hover:bg-[#E4E4E7]"
                    }`}
                  >
                    {isBanTurn ? t(locale, "click_to_ban") : t(locale, "click_to_pick")}
                  </button>
                </div>
              </div>

              {topRec.volatileBlindWarning && (
                <div className="relative z-10 inline-flex items-center gap-1.5 rounded-md bg-amber-500/14 px-2 py-0.5 text-[11px] text-amber-200">
                  <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
                  <span>{topRec.volatileBlindWarning}</span>
                </div>
              )}

              {/* Compact Runner-Up Row (#2..#5) */}
              <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-2 border-t border-white/[0.08]">
                {slotSuggestions.slice(1, 5).map((rec, idx) => (
                  <button
                    key={rec.champion}
                    type="button"
                    onClick={() => lockChampion(rec.champion)}
                    className="tactical-btn flex items-center gap-2 rounded-lg bg-black/45 px-2 py-1.5 text-left hover:bg-black/65 cursor-pointer"
                  >
                    <ChampAvatar
                      name={rec.champion}
                      ddKey={model.champions[rec.champion]?.dd_key}
                      size="xs"
                      banned={isBanTurn}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11.5px] font-semibold text-white">
                        #{idx + 2} {rec.champion}
                      </div>
                      <div className="flex items-center gap-1 font-mono text-[9.5px] text-[#A1A1AA] truncate">
                        <span>
                          {roleLabel(rec.role, locale)} · {Math.round(rec.probability * 100)}%
                        </span>
                        {rec.rosterFit && (
                          <span
                            className={`truncate ${
                              rec.rosterFit.status === "proven_comfort"
                                ? "text-[#34D399]"
                                : rec.rosterFit.status === "low_wr_comfort" ||
                                    rec.rosterFit.status === "off_meta_comfort"
                                  ? "text-amber-300"
                                  : "text-[#A5B4FC]"
                            }`}
                          >
                            ·{" "}
                            {rec.rosterFit.status === "meta_reach"
                              ? "0g"
                              : rec.rosterFit.status === "low_wr_comfort"
                                ? isTr
                                  ? "Düşük WR"
                                  : "Low WR"
                                : rec.rosterFit.status === "off_meta_comfort"
                                  ? isTr
                                    ? "Eski Yama"
                                    : "Off-Meta"
                                  : isTr
                                    ? "Konfor"
                                    : "Comfort"}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="studio-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2 font-display text-[18px] font-bold text-white">
                <Trophy className="h-5 w-5 text-[#60A5FA]" />
                {isTr ? `Maç ${gameNumber} Draftı Tamamlandı` : `Game ${gameNumber} Draft Complete`}
              </div>
              {gameNumber >= 5 ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.07] px-3 py-1.5 text-[12px] font-medium text-white">
                  <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
                  {t(locale, "series_complete_badge")}
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onCompleteGame(true)}
                    className="tactical-btn rounded-lg bg-[#10B981]/18 px-3.5 py-1.5 text-[12px] font-semibold text-[#34D399] hover:bg-[#10B981]/28 cursor-pointer"
                  >
                    {t(locale, "next_game_our_win")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onCompleteGame(false)}
                    className="tactical-btn rounded-lg bg-[#EF4444]/16 px-3.5 py-1.5 text-[12px] font-semibold text-[#F87171] hover:bg-[#EF4444]/26 cursor-pointer"
                  >
                    {t(locale, "next_game_opp_win")}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Spacious Drafter.lol Champion Portrait Grid */}
          <div className="studio-surface rounded-2xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5 rounded-lg bg-[#09090B] p-0.5">
                {(["all", ...ROLES] as const).map((rf) => (
                  <button
                    key={rf}
                    type="button"
                    onClick={() => setRoleFilter(rf)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                      roleFilter === rf
                        ? "bg-white text-[#09090B] font-semibold"
                        : "text-[#8E8E99] hover:text-white"
                    }`}
                  >
                    {rf === "all" ? (isTr ? "Tümü" : "All") : roleLabel(rf, locale)}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 min-w-[150px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const firstOpen = filteredChampions.find((c) => !unavailable.has(c.name));
                      if (firstOpen) lockChampion(firstOpen.name);
                    }
                  }}
                  placeholder={t(locale, "search_placeholder")}
                  className="w-full rounded-lg border border-white/10 bg-[#09090B] pl-8 pr-2.5 py-1 text-[12px] text-white placeholder:text-[#71717A] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              <div
                className="flex items-center gap-1.5 text-[10.5px] text-[#8E8E99]"
                title={
                  isTr
                    ? "0 = Saf Yama Metası (1.85× Meta), 50 = Dengeli (%52,0 Backtest Paritesi), 100 = Kanıtlı Oyuncu Konforu (1.85× Konfor). Hem önerileri hem AI Rakibi canlı günceller."
                    : "0 = Pure Patch Meta (1.85× Meta), 50 = Balanced (exact 52.0% Backtest Parity), 100 = Proven Player Comfort (1.85× Comfort). Updates both recommendations and AI Opponent live."
                }
              >
                <button
                  type="button"
                  onClick={() => setComfortSlider(10)}
                  className={`cursor-pointer transition-colors ${
                    comfortSlider < 35 ? "text-[#93C5FD] font-semibold" : "hover:text-white"
                  }`}
                >
                  Meta
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={comfortSlider}
                  onChange={(e) => setComfortSlider(Number(e.target.value))}
                  aria-label={t(locale, "meta_comfort_slider")}
                  className="w-16 sm:w-20 accent-[#3B82F6]"
                />
                <button
                  type="button"
                  onClick={() => setComfortSlider(90)}
                  className={`cursor-pointer transition-colors ${
                    comfortSlider > 65 ? "text-[#34D399] font-semibold" : "hover:text-white"
                  }`}
                >
                  {isTr ? "Konfor" : "Comfort"}
                </button>
                <button
                  type="button"
                  onClick={() => setComfortSlider(50)}
                  title={isTr ? "Varsayılan dengeli moda (50%) sıfırla" : "Reset to exact 50% backtest parity"}
                  className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] tabular-nums cursor-pointer ${
                    comfortSlider === 50
                      ? "bg-white/[0.06] text-[#D4D4D8]"
                      : comfortSlider < 50
                        ? "bg-[#3B82F6]/18 text-[#93C5FD] font-semibold"
                        : "bg-[#10B981]/18 text-[#34D399] font-semibold"
                  }`}
                >
                  {comfortSlider === 50
                    ? "50%"
                    : comfortSlider < 50
                      ? `M ${100 - comfortSlider}%`
                      : `C ${comfortSlider}%`}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-7 md:grid-cols-8 gap-1.5 max-h-[288px] overflow-y-auto pr-1">
              {filteredChampions.map((cm) => {
                const isUnavail = unavailable.has(cm.name);
                const burnedG = burnedGameByChamp.get(cm.name);
                return (
                  <button
                    key={cm.name}
                    type="button"
                    disabled={isUnavail || isDraftComplete}
                    onClick={() => lockChampion(cm.name)}
                    className={`tactical-btn flex flex-col items-center gap-1 rounded-lg p-1 cursor-pointer disabled:cursor-not-allowed ${
                      isUnavail ? "opacity-30" : "hover:bg-white/[0.06]"
                    }`}
                  >
                    <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="md" burnedGame={burnedG} />
                    <span className="max-w-full truncate text-[10px] font-medium text-[#D4D4D8]">
                      {cm.name}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Single-Row Horizontal Hard Fearless Vault Directly Below Grid (Drafter.lol Standard!) */}
            <div className="border-t border-white/[0.06] pt-2.5 flex items-center gap-2.5">
              <div className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-[#E2B978]">
                <Lock className="h-3 w-3" />
                <span>
                  {t(locale, "fearless_vault")} ({burnedFearless.length})
                </span>
              </div>
              {burnedFearless.length === 0 ? (
                <span className="text-[11px] text-[#71717A] truncate">{t(locale, "no_burned_yet")}</span>
              ) : (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 min-w-0 flex-1">
                  {burnedFearless.map((b) => (
                    <ChampAvatar
                      key={`${b.champion}-${b.gameNumber}`}
                      name={b.champion}
                      ddKey={model.champions[b.champion]?.dd_key}
                      size="sm"
                      burnedGame={b.gameNumber}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT 3 COLS: Opponent 5 Mirrored Compact Splash Picks (58px) + Grouped [B4-5]|[B1-3] Bans */}
        <div className="xl:col-span-3 studio-surface rounded-2xl p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className={`font-mono text-[14px] font-bold tabular-nums ${oppSideColor}`}>
              {oppWinPct.toFixed(1)}%
            </span>
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate font-display text-[15px] font-bold text-white">
                {oppTeam.team_name}
              </span>
              <OrderBadge isFp={!ourIsFirstPick} />
              <SideBadge side={ourMapSide === "blue" ? "red" : "blue"} locale={locale} />
            </div>
          </div>

          <div className="space-y-1.5">
            {oppSlotsPicks.map(({ s, i }) => {
              const ch = actions[i];
              const isAct = i === activeIdx && !isDraftComplete;
              const resolved = ch ? oppRoleRes.resolvedPicks.find((r) => r.champion === ch) : undefined;
              const oppSide: MapSide = ourMapSide === "blue" ? "red" : "blue";
              return (
                <button
                  key={s.seq}
                  type="button"
                  onClick={() => setSelectedSlotIdx(i)}
                  className={`relative h-[58px] w-full overflow-hidden rounded-xl border px-2.5 text-right transition-all cursor-pointer flex items-center justify-end ${
                    isAct
                      ? oppSide === "blue"
                        ? "active-slot-blue border-[#3B82F6] bg-[#101828]"
                        : "active-slot-ruby border-[#EF4444] bg-[#1F1013]"
                      : ch
                        ? "border-white/[0.08] bg-[#16161B] hover:border-white/25"
                        : "border-white/[0.05] bg-[#151519] hover:border-white/15"
                  }`}
                >
                  {ch && (
                    <ChampSplashBackdrop
                      name={ch}
                      ddKey={model.champions[ch]?.dd_key}
                      align="right"
                      tone={oppSide === "blue" ? "blue" : "ruby"}
                    />
                  )}
                  <div className="relative z-10 flex items-center justify-end gap-2.5 min-w-0 w-full">
                    <div className="min-w-0 flex-1">
                      <div className={`font-mono text-[9.5px] font-semibold ${oppSideColor}`}>
                        {resolved ? `${roleLabel(resolved.primaryRole, locale)} · ` : ""}
                        {s.label}
                      </div>
                      <div className="truncate font-display text-[15px] font-bold text-white leading-tight">
                        {ch || (isAct ? (isTr ? "Rakip Sırası..." : "Opp Turn...") : "—")}
                      </div>
                    </div>
                    {ch ? (
                      <ChampAvatar name={ch} ddKey={model.champions[ch]?.dd_key} size="sm" />
                    ) : (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white/[0.04] font-mono text-[10px] font-semibold text-[#71717A]">
                        {s.label.split(" ")[1]}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Mirrored Grouped [B4-B5] | [B1-B3] Bans (100% Visible Above Fold!) */}
          <div className="flex items-center gap-1.5 pt-1">
            <div className="grid w-[39%] grid-cols-2 gap-1">
              {oppSlotsBans.slice(3, 5).map(({ s, i }) => renderBanTile(s, i))}
            </div>
            <div className="h-8 w-[1px] bg-white/10" />
            <div className="grid flex-1 grid-cols-3 gap-1">
              {oppSlotsBans.slice(0, 3).map(({ s, i }) => renderBanTile(s, i))}
            </div>
          </div>

          {/* Compact Next Opponent Preview (hidden while 2-Ply AI controls opponent so signals never contradict!) */}
          {autoOpponent && !activeReplayGame ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[#10B981]/10 border border-[#10B981]/20 px-2.5 py-1.5 text-[11px] text-[#6EE7B7]">
              <span className="inline-flex items-center gap-1.5 truncate">
                <Bot className="h-3 w-3 shrink-0" />
                <span className="truncate">
                  {isTr
                    ? `2-Ply Sezgisel AI (${oppTeam.team_name}) aktif`
                    : `2-Ply Heuristic AI controls ${oppTeam.team_name}`}
                </span>
              </span>
            </div>
          ) : (
            oppNextPreview.length > 0 &&
            nextOppSlot && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-[11px]">
                <span className="text-[#8E8E99] shrink-0">{nextOppSlot.label}:</span>
                <div className="flex items-center gap-2 min-w-0 truncate">
                  {oppNextPreview.slice(0, 2).map((r) => (
                    <span key={r.champion} className="inline-flex items-center gap-1 text-[#E4E4E7] truncate">
                      <ChampAvatar
                        name={r.champion}
                        ddKey={model.champions[r.champion]?.dd_key}
                        size="xs"
                        className="!w-4 !h-4"
                      />
                      <span className="truncate">{r.champion}</span>
                      <span className="font-mono text-[10px] text-[#71717A]">
                        {Math.round(r.probability * 100)}%
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )
          )}
        </div>
      </div>

      {/* ================= 3. CLEAN STUDIO LOWER INTELLIGENCE DECK (ZERO LEFTOVER GOLD!) ================= */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-2">
        {/* Panel A: Honest Win-Impact Formula & 2026 First Selection Advisor */}
        <div className="studio-surface rounded-2xl p-5 space-y-4">
          <SectionHeading
            title={t(locale, "draft_edge_heading")}
            subtitle={
              isTr
                ? `Güven aralığı ${Math.round(draftEdge.probBand[0] * 100)}–${Math.round(draftEdge.probBand[1] * 100)}% · LogLoss 0.6481`
                : `Uncertainty band ${Math.round(draftEdge.probBand[0] * 100)}–${Math.round(draftEdge.probBand[1] * 100)}% · LogLoss 0.6481`
            }
            right={
              <span className="rounded-md bg-[#10B981]/14 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#34D399]">
                P(A)+P(B)=100%
              </span>
            }
          />

          <div className="space-y-1.5 text-[12px] tabular-nums">
            <div className="flex items-center justify-between text-[#A1A1AA]">
              <span>
                {t(locale, "pregame_elo_prior")} ({draftEdge.pregameBreakdown.ourElo} vs{" "}
                {draftEdge.pregameBreakdown.oppElo})
              </span>
              <span className="font-mono font-semibold text-white">
                {(draftEdge.pregameBaseProb * 100).toFixed(1)}%
              </span>
            </div>
            <div className="flex items-center justify-between text-[#A1A1AA]">
              <span>{t(locale, "net_draft_edge")}</span>
              <span
                className={`font-mono font-semibold ${
                  draftEdge.netDraftEdgePct >= 0 ? "text-[#34D399]" : "text-[#F87171]"
                }`}
              >
                {fmtSignedPp(draftEdge.netDraftEdgePct)}
              </span>
            </div>
          </div>

          {/* Active Fitted Model Factors vs L2-Shrunk Terms & Structural Guard */}
          <div className="space-y-1.5 pt-2.5 border-t border-white/[0.06] text-[12px] tabular-nums">
            {(
              [
                [t(locale, "factor_comfort"), draftEdge.factorsPct.comfortForm],
                [t(locale, "factor_gd14"), draftEdge.factorsPct.laneGd14],
                ...(Math.abs(draftEdge.factorsPct.structuralGuard) >= 0.05
                  ? ([[t(locale, "factor_structural_guard"), draftEdge.factorsPct.structuralGuard]] as const)
                  : []),
              ] as const
            ).map(([lbl, val]) => (
              <div key={lbl} className="flex items-center justify-between">
                <span className="text-[#A1A1AA]">{lbl}</span>
                <span
                  className={`font-mono ${
                    val > 0 ? "text-[#34D399]" : val < 0 ? "text-[#F87171]" : "text-[#71717A]"
                  }`}
                >
                  {fmtSignedPp(val)}
                </span>
              </div>
            ))}
            <div className="pt-1.5 text-[11px] text-[#71717A] leading-relaxed">
              {isTr
                ? "Şeffaflık: L2 NNLS regresyonu zayıf sinyalli 4 terimi (2v2, Counter, Komp, Fearless) Win% üzerinde 0.0'a indirdi; saf Δ₂ Counter & 2v2 Sinerji önericide (%52,0 Top-5) ve 2-Ply sezgisel AI'da aktiftir. Rol Dışı / Komp Koruması sezgisel güvenlik katmanıdır (yasal pro kompta 0.0pp)."
                : "Transparency: Non-negative L2 shrunk 4 low-signal outcome terms (2v2, Counter, Comp, Fearless) to 0.0 on Win%; pure Δ₂ Counters & 2v2 Synergies actively power the 52.0% Top-5 recommender and heuristic 2-Ply AI. Off-Role / Comp Guard is a symmetric heuristic safeguard (0.0pp on legal pro comps)."}
            </div>
          </div>

          <div className="rounded-xl bg-white/[0.03] p-3.5 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#60A5FA]">
              {t(locale, "first_selection_advisor_heading")}
            </div>
            <div className="text-[13px] font-semibold text-white">{fsAdvice.headline}</div>
            <p className="text-[12px] leading-relaxed text-[#A1A1AA]">{fsAdvice.rationale}</p>
            <div className="flex flex-wrap gap-1.5 pt-1 font-mono text-[10px] text-[#D4D4D8]">
              {fsAdvice.options.map((o) => (
                <span key={o.id} className="rounded-md bg-white/[0.06] px-2 py-0.5">
                  {o.empiricalStat}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Panel B: Ban Intent Diagnosis + Duo-Lock Radar */}
        <div className="studio-surface rounded-2xl p-5 space-y-4">
          <SectionHeading title={t(locale, "ban_intent_heading")} />

          {duoThreats.length > 0 && (
            <div className="space-y-2">
              {duoThreats.map((dt) => (
                <div
                  key={`${dt.champA}-${dt.champB}`}
                  className="rounded-xl bg-amber-500/[0.09] border border-amber-400/25 p-3 space-y-1"
                >
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Duo-Lock ({dt.turnWindow}): {dt.champA} + {dt.champB}
                  </div>
                  <p className="text-[12px] text-[#D4D4D8]">{dt.note}</p>
                </div>
              ))}
            </div>
          )}

          {oppBanDiagnoses.length === 0 ? (
            <div className="rounded-xl bg-white/[0.03] p-3.5 text-[12px] text-[#8E8E99]">
              {isTr
                ? "Rakip ban yaptığında hedef ban, sıcak form veya setup ipucu tanısı burada görünür."
                : "Lock opponent bans to diagnose Target Bans, Hot-Form denials, or empirical Setup Tells."}
            </div>
          ) : (
            <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
              {oppBanDiagnoses.map((d, i) => (
                <div key={`${d.champion}-${i}`} className="rounded-xl bg-white/[0.03] p-3 space-y-1">
                  <div className="flex items-center gap-2">
                    <ChampAvatar
                      name={d.champion}
                      ddKey={model.champions[d.champion]?.dd_key}
                      size="xs"
                      banned
                    />
                    <span className="text-[12.5px] font-semibold text-white">{d.headline}</span>
                  </div>
                  <p className="text-[11.5px] text-[#A1A1AA]">{d.detail}</p>
                  {d.counterAction && (
                    <div className="text-[11px] font-medium text-[#60A5FA]">{d.counterAction}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="border-t border-white/[0.06] pt-3 space-y-1.5">
            <div className="text-[11.5px] font-medium text-[#8E8E99]">
              {oppTeam.team_name} · {t(locale, "unfilled_roles")}
            </div>
            <div className="grid grid-cols-5 gap-1.5 font-mono text-[10.5px]">
              {ROLES.map((r) => {
                const openP = oppRoleRes.openRoleProbs[r];
                return (
                  <div
                    key={r}
                    className={`rounded-lg px-1.5 py-1.5 text-center ${
                      openP >= 0.5
                        ? "bg-[#3B82F6]/16 text-[#93C5FD]"
                        : "bg-white/[0.03] text-[#71717A]"
                    }`}
                  >
                    <div>{roleLabel(r, locale)}</div>
                    <div className="font-semibold">{Math.round(openP * 100)}%</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Panel C: iTero-Grade Side-by-Side Comp Profile & Season 16 Live Macro Plan */}
        <div className="studio-surface rounded-2xl p-5 space-y-3.5">
          <SectionHeading
            title={t(locale, "comp_profile_heading")}
            subtitle={t(locale, "live_macro_read_heading")}
          />

          {/* Side-by-Side Team Comp Comparison (Our Team vs Opponent: Early/Mid/Late, AD/AP%, Tankiness, Engage) */}
          {(() => {
            const ourP = draftEdge.compDiagnostics.ourProfile;
            const oppP = draftEdge.compDiagnostics.oppProfile;
            const ourBarBg = ourMapSide === "blue" ? "bg-[#3B82F6]" : "bg-[#EF4444]";
            const oppBarBg = ourMapSide === "blue" ? "bg-[#EF4444]" : "bg-[#3B82F6]";
            const rows: Array<{ label: string; ourVal: number; oppVal: number }> = [
              { label: isTr ? "Erken Oyun" : "Early Power", ourVal: ourP.earlyPower, oppVal: oppP.earlyPower },
              { label: isTr ? "Orta Oyun" : "Mid Power", ourVal: ourP.midPower, oppVal: oppP.midPower },
              { label: isTr ? "Geç Oyun" : "Late Scaling", ourVal: ourP.latePower, oppVal: oppP.latePower },
              { label: isTr ? "Ön Cephe / Tank" : "Tankiness", ourVal: ourP.tankiness, oppVal: oppP.tankiness },
              { label: isTr ? "Savaş Başlatma" : "Engage", ourVal: ourP.engage, oppVal: oppP.engage },
            ];
            return (
              <div className="rounded-xl bg-white/[0.03] p-3.5 space-y-2.5 text-[11.5px]">
                <div className="flex items-center justify-between font-semibold">
                  <span className={`truncate max-w-[44%] ${ourSideColor}`}>{ourTeam.team_name}</span>
                  <span className="font-mono text-[10px] text-[#71717A]">0–5.0</span>
                  <span className={`truncate max-w-[44%] text-right ${oppSideColor}`}>{oppTeam.team_name}</span>
                </div>

                {/* AD vs AP Damage Split Bars */}
                <div className="grid grid-cols-2 gap-2.5 pb-1 border-b border-white/[0.06]">
                  {[
                    { p: ourP, name: ourTeam.team_name },
                    { p: oppP, name: oppTeam.team_name },
                  ].map((side, sIdx) => (
                    <div key={sIdx} className="space-y-1">
                      <div className="flex items-center justify-between font-mono text-[10px]">
                        <span className="text-[#FBBF24]">AD {side.p.adPct}%</span>
                        <span className="text-[#A5B4FC]">AP {side.p.apPct}%</span>
                      </div>
                      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div className="bg-[#F59E0B] transition-all" style={{ width: `${side.p.adPct}%` }} />
                        <div className="bg-[#818CF8] transition-all" style={{ width: `${side.p.apPct}%` }} />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Early / Mid / Late / Tankiness / Engage Symmetric Center-Out Bars */}
                <div className="space-y-1.5 tabular-nums">
                  {rows.map((r) => (
                    <div key={r.label} className="grid grid-cols-[36px_1fr_84px_1fr_36px] items-center gap-1.5">
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          r.ourVal > r.oppVal + 0.15 ? ourSideColor : "text-[#D4D4D8]"
                        }`}
                      >
                        {r.ourVal > 0 ? r.ourVal.toFixed(1) : "—"}
                      </span>
                      <div className="flex h-1.5 justify-end overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className={`rounded-full transition-all ${ourBarBg}`}
                          style={{ width: `${Math.min(100, (r.ourVal / 5) * 100)}%` }}
                        />
                      </div>
                      <span className="text-center text-[10.5px] font-medium text-[#8E8E99] truncate">
                        {r.label}
                      </span>
                      <div className="flex h-1.5 justify-start overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className={`rounded-full transition-all ${oppBarBg}`}
                          style={{ width: `${Math.min(100, (r.oppVal / 5) * 100)}%` }}
                        />
                      </div>
                      <span
                        className={`text-right font-mono text-[11px] font-semibold ${
                          r.oppVal > r.ourVal + 0.15 ? oppSideColor : "text-[#D4D4D8]"
                        }`}
                      >
                        {r.oppVal > 0 ? r.oppVal.toFixed(1) : "—"}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="border-t border-white/[0.06] pt-2 text-[11.5px] text-[#E4E4E7]">
                  {draftEdge.compDiagnostics.midJungleSynergyLabel}
                </div>

                {draftEdge.compDiagnostics.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-1.5 text-[11.5px] text-[#FCA5A5]">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            );
          })()}

          <Season16TimerStrip locale={locale} />

          <ul className="space-y-1.5 text-[12px] text-[#D4D4D8]">
            {liveMacro.bullets.map((b, i) => (
              <li key={i} className="rounded-lg bg-white/[0.025] px-3 py-2 leading-relaxed">
                {b}
              </li>
            ))}
          </ul>

          <RiftMacroMap teamName={oppTeam.team_name} macro={oppTeam.macro} locale={locale} compact />
        </div>
      </div>
    </div>
  );
}
