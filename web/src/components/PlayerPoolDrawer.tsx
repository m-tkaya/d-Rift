"use client";

import { ROLES } from "@/lib/draft/turn-rules";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Ban,
  Check,
  ClipboardPaste,
  FileSearch,
  Flame,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Swords,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { PastePoolsModal } from "./PastePoolsModal";
import { TeamCrest } from "./TacticalPrimitives";
import {
  computeLaneH2HReport,
  computePlayerPoolStressDelta,
  countPlayerComfortPicks,
  createCustomAcademyPlayer,
  playerChampOverrideKey,
  type ActivePlayerChampOverride,
  type PersistedRosterSwap,
  type PlayerChampOverrideMap,
  type PlayerChampOverrideState,
  type PlayerPoolStressDelta,
  type ScrimIntelEntry,
  type ScrimThreatLevel,
} from "@/lib/pro-coach";
import {
  comfortCountLabel,
  hasPlayerData,
  isPlanReadyEntry,
  stageRecord,
  stageRecordFromWr,
} from "@/lib/player-data";
import type { PlayerStressDeltaWorkerResponse } from "@/lib/bo5-erosion.worker";
import { readEarlyJungle } from "@/lib/draft-engine";
import { roleLabel } from "@/lib/i18n";
import { getChampionAliases, scoreEntityMatch } from "@/lib/search-engine";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type {
  DraftModelBundle,
  EvidenceSelection,
  FearlessBurnRecord,
  Locale,
  MatchFormat,
  PlayerDirectoryEntry,
  PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier,
  TeamsIndexBundle,
} from "@/lib/types";

export interface PlayerPoolDrawerTarget {
  side: "our" | "opp";
  role: Role;
}

interface PlayerPoolDrawerProps {
  open: boolean;
  target: PlayerPoolDrawerTarget | null;
  onClose: () => void;
  /** Switch to another lane of the same team. */
  onSelectRole: (role: Role) => void;
  teamsIndex: TeamsIndexBundle;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  baselineOurLineup: Record<Role, PlayerProfile>;
  /** Starters of the selected line-up season, before any manual swap. */
  ourSeasonLineup: Record<Role, PlayerProfile>;
  oppSeasonLineup: Record<Role, PlayerProfile>;
  baselineOppLineup: Record<Role, PlayerProfile>;
  effectiveOurLineup: Record<Role, PlayerProfile>;
  effectiveOppLineup: Record<Role, PlayerProfile>;
  playerOverrides: PlayerChampOverrideMap;
  onSetPlayerChampOverride: (
    teamId: string,
    playerId: string,
    role: Role,
    champion: string,
    state: PlayerChampOverrideState
  ) => void;
  onResetPlayerOverrides: (teamId: string, playerId: string, role: Role) => void;
  activeSwap?: PersistedRosterSwap | null;
  onSwapRosterPlayer: (
    teamId: string,
    role: Role,
    swap: PersistedRosterSwap | null
  ) => void;
  onFetchTeam: (teamId: string) => Promise<TeamDossier | null>;
  scrimIntel: ScrimIntelEntry[];
  onToggleTargetBanPin?: (entry: {
    teamId: string;
    teamName: string;
    playerName: string;
    role: Role;
    champion: string;
    threat: ScrimThreatLevel;
    note?: string;
  }) => void;
  onInspectEvidence?: (sel: EvidenceSelection) => void;
  /** Optional Live Draft / Plan context */
  gameNumber?: number;
  matchFormat?: MatchFormat;
  burnedFearless?: FearlessBurnRecord[];
  bannedChamps?: Set<string>;
  allyLockedPicks?: string[];
  model: DraftModelBundle;
  locale: Locale;
}

const DRAWER_ROLE_TAG: Record<Role, string> = { top: "TOP", jungle: "JGL", mid: "MID", bot: "BOT", support: "SUP" };

function fmtGd14(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const rounded = Math.round(val);
  return `${rounded >= 0 ? "+" : ""}${rounded}g`;
}

/**
 * GRID-Native Player Pool & Roster Control Drawer (Workstream 2 Signature Feature).
 * Closed by default (0 main-screen clutter). Click any player name across Prep, Plan, Practice, or Draft
 * to swap Subs / 220+ Pro Transfers / Custom Academy players, set Data|Core|Scrim|Veto overrides with
 * instant 2,000-sim Pool Stress delta preview, or inspect vs Opposite Laner H2H & Steal Battleground.
 */
export function PlayerPoolDrawer({
  open,
  target,
  onClose,
  onSelectRole,
  teamsIndex,
  ourTeam,
  oppTeam,
  baselineOurLineup,
  ourSeasonLineup,
  oppSeasonLineup,
  baselineOppLineup,
  effectiveOurLineup,
  effectiveOppLineup,
  playerOverrides,
  onSetPlayerChampOverride,
  onResetPlayerOverrides,
  activeSwap,
  onSwapRosterPlayer,
  onFetchTeam,
  scrimIntel,
  onToggleTargetBanPin,
  onInspectEvidence,
  gameNumber = 1,
  matchFormat = "bo5",
  burnedFearless = [],
  bannedChamps,
  allyLockedPicks = [],
  model,
  locale,
}: PlayerPoolDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<"pool" | "h2h">("pool");
  const [swapperOpen, setSwapperOpen] = useState(false);
  const [swapMode, setSwapMode] = useState<"subs" | "transfer" | "custom">("subs");
  const [transferQuery, setTransferQuery] = useState("");
  const [transferSameRoleOnly, setTransferSameRoleOnly] = useState(true);
  const [transferLoadingId, setTransferLoadingId] = useState<string | null>(null);
  const [customName, setCustomName] = useState("");
  const [addChampQuery, setAddChampQuery] = useState("");
  const [addDropdownOpen, setAddDropdownOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    const tSide = target?.side ?? "our";
    const tRole = target?.role ?? "mid";
    const tTeam = tSide === "our" ? ourTeam : oppTeam;
    const hasSubsForRole = Boolean(
      tTeam?.substitutes?.some((s) => s.role === tRole)
    );
    setDrawerTab("pool");
    setSwapperOpen(false);
    setSwapMode(hasSubsForRole ? "subs" : "transfer");
    setTransferQuery("");
    setCustomName("");
    setAddChampQuery("");
    setAddDropdownOpen(false);
  }, [open, target?.side, target?.role, ourTeam, oppTeam]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pasteOpen) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pasteOpen, onClose]);

  const side = target?.side ?? "our";
  const role = target?.role ?? "mid";
  const team = side === "our" ? ourTeam : oppTeam;
  const seasonLineup = side === "our" ? ourSeasonLineup : oppSeasonLineup;
  const oppTeamForH2H = side === "our" ? oppTeam : ourTeam;
  const activeLineup = side === "our" ? effectiveOurLineup : effectiveOppLineup;
  const oppActiveLineup = side === "our" ? effectiveOppLineup : effectiveOurLineup;
  const baseLineup = side === "our" ? baselineOurLineup : baselineOppLineup;

  const player = activeLineup[role];
  const baselinePlayer = (side === "our" ? baselineOurLineup : baselineOppLineup)[role];
  const basePlayer = baseLineup[role];
  const oppPlayer = oppActiveLineup[role];

  const simFormat: SeriesFormat = matchFormat === "bo3" ? "bo3" : "bo5";
  const burnedByChamp = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of burnedFearless) {
      if (!map.has(b.champion)) map.set(b.champion, b.gameNumber);
    }
    return map;
  }, [burnedFearless]);
  const burnedSet = useMemo(() => new Set(burnedByChamp.keys()), [burnedByChamp]);
  const bannedSet = bannedChamps ?? new Set<string>();

  // Gather ALL champions to display: base GRID pool + any coach-added Core/Scrim/Veto champs
  const championRows = useMemo(() => {
    if (!open || !player) return [];
    const basePoolMap = new Map((basePlayer?.pool ?? []).map((p) => [p.champion, p]));
    const effPoolMap = new Map((player.pool ?? []).map((p) => [p.champion, p]));
    const prefix = `${team.team_id}:${player.player_id}:`;
    const overrideMap = new Map<string, ActivePlayerChampOverride>();
    for (const [k, v] of Object.entries(playerOverrides)) {
      if (k.startsWith(prefix)) {
        overrideMap.set(k.slice(prefix.length), v);
      }
    }

    const allChamps = new Set<string>([
      ...basePoolMap.keys(),
      ...effPoolMap.keys(),
      ...overrideMap.keys(),
    ]);

    // Precompute opponent ban-against rates for this team
    const banAgainstByChamp = new Map<string, number>();
    for (const p of team.protect_our_picks ?? []) {
      if (p.role === role && p.ban_against_rate >= 0.15) {
        banAgainstByChamp.set(p.champion, Math.round(p.ban_against_rate * 100));
      }
    }
    const scenarioGames = Math.max(1, team.explorer.scenarios.all?.summary?.games ?? team.macro.games);
    for (const cp of team.explorer.scenarios.all?.champion_picks ?? []) {
      if (cp.role === role && cp.bans_against > 0 && !banAgainstByChamp.has(cp.champion)) {
        const ratePct = Math.round((cp.bans_against / scenarioGames) * 100);
        if (ratePct >= 15) banAgainstByChamp.set(cp.champion, ratePct);
      }
    }

    // Precompute empirical when_burned_fallbacks from team.how_to_win
    const fallbackByChamp = new Map<string, { champion: string; wrPct: number; games: number }>();
    for (const card of team.how_to_win ?? []) {
      if (
        card.type === "priority_denial" &&
        card.champion &&
        card.when_burned_fallbacks &&
        card.when_burned_fallbacks.length > 0 &&
        (card.role === role || card.player_name === player.player_name)
      ) {
        const fb = card.when_burned_fallbacks[0];
        if (fb?.champion) {
          fallbackByChamp.set(card.champion, {
            champion: fb.champion,
            wrPct: Math.round(fb.wr * 100),
            games: fb.games,
          });
        }
      }
    }

    const rows = Array.from(allChamps).map((champ) => {
      const baseEntry = basePoolMap.get(champ);
      const effEntry = effPoolMap.get(champ);
      const overrideState: PlayerChampOverrideState = overrideMap.get(champ) ?? "data";
      const burnedGame = burnedByChamp.get(champ) ?? null;
      const isBanned = bannedSet.has(champ);

      // Build max 2 high-signal badges (strictly earned, no badge soup!)
      const badges: Array<{ label: string; cls: string }> = [];
      if (burnedGame !== null) {
        badges.push({
          label: `Burned G${burnedGame}`,
          cls: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
        });
      } else if (isBanned) {
        badges.push({
          label: "Banned",
          cls: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
        });
      }

      // Fits [Locked Partner] inside Draft
      if (badges.length < 2 && allyLockedPicks.length > 0 && !burnedGame && !isBanned) {
        const synHit = (model.synergy_pairs ?? [])
          .filter(
            (sp) =>
              sp.lift >= 1.2 &&
              sp.elo_edge >= 0 &&
              ((sp.a === champ && allyLockedPicks.includes(sp.b)) ||
                (sp.b === champ && allyLockedPicks.includes(sp.a)))
          )
          .sort((a, b) => b.lift - a.lift)[0];
        if (synHit) {
          const partner = synHit.a === champ ? synHit.b : synHit.a;
          badges.push({
            label: `Fits ${partner}`,
            cls: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
          });
        }
      }

      // Target Ban X%
      const banPct = banAgainstByChamp.get(champ);
      if (badges.length < 2 && banPct && banPct >= 18) {
        badges.push({
          label: `Target Ban ${banPct}%`,
          cls: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
        });
      }

      // Hot Streak
      if (badges.length < 2 && baseEntry?.hot_streak && (baseEntry.games ?? 0) >= 2) {
        badges.push({
          label: "Hot",
          cls: "border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]",
        });
      }

      // Blind P1 or Counter P2
      if (badges.length < 2 && baseEntry && baseEntry.games >= 2) {
        const blindN = baseEntry.blind_p1 ?? 0;
        const counterN = baseEntry.counter_p2 ?? 0;
        if (blindN >= 2 && blindN >= counterN + 1) {
          badges.push({
            label: "Blind P1",
            cls: "border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]",
          });
        } else if (counterN >= 2 && counterN > blindN) {
          badges.push({
            label: "Counter P2",
            cls: "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]",
          });
        }
      }

      // Jungler Top Start X%
      if (badges.length < 2 && role === "jungle") {
        const jgRead = team.macro.jungler_plan_reads?.[champ];
        if (jgRead && jgRead.games >= 2) {
          badges.push({
            label: `Top Start ${Math.round(jgRead.start_top_prob * 100)}%`,
            cls: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
          });
        }
      }

      const pinnedBan = scrimIntel.some(
        (s) =>
          s.teamId === team.team_id &&
          s.champion === champ &&
          s.role === role &&
          s.threat === "must_ban"
      );

      return {
        champion: champ,
        baseEntry,
        effEntry,
        overrideState,
        burnedGame,
        isBanned,
        badges: badges.slice(0, 2),
        fallback: fallbackByChamp.get(champ) ?? null,
        pinnedBan,
      };
    });

    // Keep row positions calm and stable when toggling Data/Core/Scrim/Veto so rows never jump out from under the cursor
    return rows.sort((a, b) => {
      const aCoachAdded = !a.baseEntry && (a.overrideState === "core" || a.overrideState === "scrim") ? 1 : 0;
      const bCoachAdded = !b.baseEntry && (b.overrideState === "core" || b.overrideState === "scrim") ? 1 : 0;
      if (aCoachAdded !== bCoachAdded) return bCoachAdded - aCoachAdded;
      const gDiff = (b.baseEntry?.games ?? 0) - (a.baseEntry?.games ?? 0);
      if (gDiff !== 0) return gDiff;
      return (model.champions[b.champion]?.patch_presence ?? 0) - (model.champions[a.champion]?.patch_presence ?? 0);
    });
  }, [
    open,
    player,
    basePlayer,
    team,
    role,
    playerOverrides,
    burnedByChamp,
    bannedSet,
    allyLockedPicks,
    model,
    scrimIntel,
  ]);

  // Quick-add autocomplete candidates
  const quickAddMatches = useMemo(() => {
    if (!open || !addChampQuery.trim()) return [];
    const q = addChampQuery.trim();
    return Object.values(model.champions)
      .map((c) => ({
        c,
        score: scoreEntityMatch(q, c.name, getChampionAliases(c.name)).score,
        roleFit: (c.active_role_probs[role] ?? 0) >= 0.16 ? 1 : 0,
      }))
      .filter((x) => x.score >= 54)
      .sort((a, b) => b.score - a.score || b.roleFit - a.roleFit || b.c.patch_presence - a.c.patch_presence)
      .slice(0, 7)
      .map((x) => x.c);
  }, [open, addChampQuery, model.champions, role]);

  // 220+ Pro Player Directory filter for Transfer / Try-Out mode
  const transferMatches = useMemo(() => {
    if (!open || !swapperOpen || swapMode !== "transfer") return [];
    const q = transferQuery.trim().toLowerCase();
    return (teamsIndex.players_directory ?? [])
      .filter((p) => {
        if (transferSameRoleOnly && p.role !== role) return false;
        if (p.player_id === player?.player_id) return false;
        if (!q) return true;
        return (
          p.player_name.toLowerCase().includes(q) ||
          p.team_name.toLowerCase().includes(q) ||
          p.region.toLowerCase().includes(q) ||
          p.top_champs.some((ch) => ch.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.games - a.games || b.win_rate - a.win_rate)
      .slice(0, 24);
  }, [open, swapperOpen, swapMode, transferQuery, transferSameRoleOnly, teamsIndex.players_directory, role, player?.player_id]);

  // Official team subs + original starter for quick 1-click swap
  const officialSubs = useMemo(() => {
    if (!open) return [];
    const origStarter = seasonLineup[role];
    // With 2027 line-ups on, the 2026 starter stays available as a swap.
    const dataStarter = team.active_lineup[role];
    const roleSubs = (team.substitutes ?? []).filter((s) => s.role === role);
    const otherSubs = (team.substitutes ?? []).filter((s) => s.role !== role);
    const list: Array<{ player: PlayerProfile; tag: string }> = [];
    if (origStarter && origStarter.player_id !== player?.player_id) {
      list.push({ player: origStarter, tag: "Official Starter" });
    }
    if (
      dataStarter &&
      dataStarter.player_id !== origStarter?.player_id &&
      dataStarter.player_id !== player?.player_id
    ) {
      list.push({ player: dataStarter, tag: `${team.active_era_label} Starter` });
    }
    for (const s of roleSubs) {
      if (s.player_id !== player?.player_id) list.push({ player: s, tag: `${roleLabel(role, locale)} Sub` });
    }
    for (const s of otherSubs.slice(0, 4)) {
      if (s.player_id !== player?.player_id) list.push({ player: s, tag: `Sub (${roleLabel(s.role, locale)})` });
    }
    return list;
  }, [open, team, seasonLineup, role, player?.player_id, locale]);

  // Lane H2H & Steal Battleground report
  const h2hReport = useMemo(() => {
    if (!open || !player || !oppPlayer) return null;
    return computeLaneH2HReport({
      role,
      player,
      oppPlayer,
      model,
      burnedSet,
      bannedSet,
      format: simFormat,
    });
  }, [open, role, player, oppPlayer, model, burnedSet, bannedSet, simFormat]);

  // Fast non-blocking preview (N=160, <3ms) upgraded asynchronously to exact N=2,000 in Web Worker (F2-16)
  const stressKey = useMemo(() => {
    if (!open || !player) return "";
    const sig = (ln: Record<Role, PlayerProfile>) =>
      `${ln[role]?.player_id ?? ""}:${(ln[role]?.pool ?? []).map((p) => `${p.champion}:${p.games}:${p.coachReady ?? ""}`).join(",")}:v=${(ln[role]?.vetoed_champions ?? []).slice().sort().join(",")}`;
    return `${simFormat}:${side}:${role}:${ourTeam.team_id}:${oppTeam.team_id}:${sig(baselineOurLineup)}:${sig(effectiveOurLineup)}:${sig(baselineOppLineup)}:${sig(effectiveOppLineup)}`;
  }, [open, player, simFormat, side, role, ourTeam.team_id, oppTeam.team_id, baselineOurLineup, effectiveOurLineup, baselineOppLineup, effectiveOppLineup]);

  const previewStressDelta = useMemo(() => {
    if (!open || !player) return null;
    return computePlayerPoolStressDelta({
      side,
      role,
      ourTeam,
      oppTeam,
      baselineOurLineup,
      currentOurLineup: effectiveOurLineup,
      baselineOppLineup,
      currentOppLineup: effectiveOppLineup,
      format: simFormat,
      model,
      simulations: 160,
    });
  }, [
    open,
    player,
    side,
    role,
    ourTeam,
    oppTeam,
    baselineOurLineup,
    effectiveOurLineup,
    baselineOppLineup,
    effectiveOppLineup,
    simFormat,
    model,
  ]);

  const [workerStressState, setWorkerStressState] = useState<{
    key: string;
    delta: PlayerPoolStressDelta;
  } | null>(null);
  const stressWorkerRef = useRef<Worker | null>(null);
  const stressWorkerModelRef = useRef<DraftModelBundle | null>(null);
  const stressReqIdRef = useRef(0);

  useEffect(() => {
    return () => {
      stressWorkerRef.current?.terminate();
      stressWorkerRef.current = null;
      stressWorkerModelRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open || !player || !stressKey) return;
    const reqId = ++stressReqIdRef.current;
    const targetKey = stressKey;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const scheduleAsyncFallback = () => {
      if (settled || fallbackTimer !== null) return;
      settled = true;
      fallbackTimer = setTimeout(() => {
        if (stressReqIdRef.current !== reqId) return;
        const exact = computePlayerPoolStressDelta({
          side,
          role,
          ourTeam,
          oppTeam,
          baselineOurLineup,
          currentOurLineup: effectiveOurLineup,
          baselineOppLineup,
          currentOppLineup: effectiveOppLineup,
          format: simFormat,
          model,
          simulations: 2000,
        });
        setWorkerStressState({ key: targetKey, delta: exact });
      }, 0);
    };

    if (typeof Worker === "undefined") {
      scheduleAsyncFallback();
      return () => {
        if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      };
    }

    let worker = stressWorkerRef.current;
    if (!worker) {
      try {
        worker = new Worker(new URL("../lib/bo5-erosion.worker.ts", import.meta.url), {
          type: "module",
        });
        stressWorkerRef.current = worker;
        stressWorkerModelRef.current = null;
      } catch {
        scheduleAsyncFallback();
        return () => {
          if (fallbackTimer !== null) clearTimeout(fallbackTimer);
        };
      }
    }

    const handleMsg = (ev: MessageEvent<PlayerStressDeltaWorkerResponse>) => {
      if (ev.data?.kind !== "stress_delta" || ev.data.id !== reqId) return;
      settled = true;
      setWorkerStressState({ key: targetKey, delta: ev.data.stressDelta });
    };
    const handleErr = () => {
      stressWorkerRef.current?.terminate();
      stressWorkerRef.current = null;
      stressWorkerModelRef.current = null;
      scheduleAsyncFallback();
    };
    worker.addEventListener("message", handleMsg);
    worker.addEventListener("error", handleErr);
    worker.addEventListener("messageerror", handleErr);

    const sendModel = stressWorkerModelRef.current !== model;
    if (sendModel) stressWorkerModelRef.current = model;

    worker.postMessage({
      kind: "stress_delta",
      id: reqId,
      side,
      role,
      ourTeam: {
        team_id: ourTeam.team_id,
        team_name: ourTeam.team_name,
        elo: ourTeam.elo,
        tier: ourTeam.tier,
        recent_form_wr: ourTeam.recent_form_wr,
        active_lineup: ourTeam.active_lineup,
      },
      oppTeam: {
        team_id: oppTeam.team_id,
        team_name: oppTeam.team_name,
        elo: oppTeam.elo,
        tier: oppTeam.tier,
        recent_form_wr: oppTeam.recent_form_wr,
        active_lineup: oppTeam.active_lineup,
      },
      baselineOurLineup,
      currentOurLineup: effectiveOurLineup,
      baselineOppLineup,
      currentOppLineup: effectiveOppLineup,
      format: simFormat,
      ...(sendModel ? { model } : {}),
      simulations: 2000,
    });

    return () => {
      worker?.removeEventListener("message", handleMsg);
      worker?.removeEventListener("error", handleErr);
      worker?.removeEventListener("messageerror", handleErr);
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
    };
  }, [
    open,
    player,
    stressKey,
    side,
    role,
    ourTeam,
    oppTeam,
    baselineOurLineup,
    effectiveOurLineup,
    baselineOppLineup,
    effectiveOppLineup,
    simFormat,
    model,
  ]);

  const stressDelta =
    workerStressState && workerStressState.key === stressKey
      ? workerStressState.delta
      : previewStressDelta;

  if (!open || !target || !player) return null;

  // 4-Metric GRID Identity Strip calculations
  const blindPct = player.p1_blind_rate !== null && player.p1_blind_rate !== undefined
    ? Math.round(player.p1_blind_rate * 100)
    : null;
  const counterPct = player.p2_counter_rate !== null && player.p2_counter_rate !== undefined
    ? Math.round(player.p2_counter_rate * 100)
    : null;
  const draftRoleText =
    blindPct !== null && counterPct !== null
      ? blindPct >= counterPct
        ? `${blindPct}% P1 Blind`
        : `${counterPct}% P2 Counter`
      : blindPct !== null
        ? `${blindPct}% P1 Blind`
        : player.games > 0
          ? "Balanced"
          : "no data";

  const playstyleText = (() => {
    if (role === "jungle") {
      const topStart = team.macro.jungle_start_top?.rate;
      const gankLane = readEarlyJungle(team).gankLane.all;
      if (topStart !== null && topStart !== undefined) {
        return `Top Start ${Math.round(topStart * 100)}%${gankLane ? ` · 1st ${roleLabel(gankLane, locale)}` : ""}`;
      }
    }
    const kp = player.avg_kp !== null && player.avg_kp !== undefined ? `${Math.round(player.avg_kp)}% KP` : null;
    const fwd = player.avg_forward_pct !== null && player.avg_forward_pct !== undefined
      ? `${Math.round(player.avg_forward_pct)}% Fwd`
      : null;
    if (kp && fwd) return `${kp} · ${fwd}`;
    return kp ?? fwd ?? (player.games > 0 ? "Standard" : "no data");
  })();

  // Unified >=3 stage games Comfort Pool SSoT (matches Prep 5v5 table, Draft PickColumn, Scoreboard & Plan summary)
  const comfortCount = countPlayerComfortPicks(player);
  const burnedFromPool = player.pool.filter((p) => burnedSet.has(p.champion)).length;
  const openProven = player.pool.filter(
    (p) => isPlanReadyEntry(p) && !burnedSet.has(p.champion) && !bannedSet.has(p.champion)
  ).length;
  const runwayText =
    burnedFearless.length > 0
      ? `G${gameNumber}: ${burnedFromPool} burned · ${openProven} open`
      : hasPlayerData(player)
        ? `${comfortCountLabel(player)} · ${player.played_distinct} played`
        : "no data";

  const handleSelectTransferPlayer = async (entry: PlayerDirectoryEntry) => {
    setTransferLoadingId(entry.player_id);
    try {
      const sourceDossier = await onFetchTeam(entry.team_id);
      if (!sourceDossier) {
        toast.error(`Could not load ${entry.team_name} roster data.`);
        return;
      }
      const candidates: PlayerProfile[] = [
        ...Object.values(sourceDossier.active_lineup),
        ...(sourceDossier.substitutes ?? []),
        ...(sourceDossier.former_players ?? []),
      ];
      const matched =
        candidates.find((c) => c.player_id === entry.player_id) ??
        candidates.find(
          (c) => c.player_name.toLowerCase() === entry.player_name.toLowerCase()
        );
      if (!matched) {
        toast.error(`Profile for ${entry.player_name} not found in ${entry.team_name}.`);
        return;
      }
      const adapted: PlayerProfile = { ...matched, role };
      onSwapRosterPlayer(team.team_id, role, {
        kind: "transfer",
        sourceTeamId: entry.team_id,
        sourceTeamName: entry.team_name,
        player: adapted,
      });
      setSwapperOpen(false);
      toast.success(
        `Swapped ${roleLabel(role, locale)} → ${entry.player_name} (${entry.team_name} · ${adapted.pool.length} real GRID champs loaded)`,
        { duration: 2600 }
      );
    } finally {
      setTransferLoadingId(null);
    }
  };

  const handleQuickAddChampion = (champName: string) => {
    if (!model.champions[champName]) return;
    onSetPlayerChampOverride(team.team_id, player.player_id, role, champName, "scrim");
    setAddChampQuery("");
    setAddDropdownOpen(false);
    toast.success(`Added ${champName} (Scrim) to ${player.player_name} — synced live.`, {
      duration: 2000,
    });
  };

  return (
    <div
      data-testid="player-pool-drawer"
      role="dialog"
      aria-modal="true"
      aria-label={`${player.player_name} Player Pool & Roster Control`}
      className="fixed inset-0 z-[75] flex justify-end bg-black/60 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[640px] flex-col border-l border-[#E4E7EC] bg-white text-[#0B0F17] shadow-2xl"
      >
        {/* ================= HEADER + 3-MODE ROSTER SWAPPER ================= */}
        <div className="border-b border-[#E4E7EC] px-5 py-4 space-y-3 bg-[#F8F9FB]">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <TeamCrest name={team.team_name} region={team.explorer.region} size="xs" />
                <span className="rounded-md bg-[#0B0F17] px-2 py-0.5 font-mono text-[12px] font-bold uppercase text-white">
                  {roleLabel(role, locale)}
                </span>
                <span className="text-[12px] font-semibold text-[#475467]">
                  {team.team_name}
                </span>
                {activeSwap && (
                  <span
                    data-testid="drawer-active-swap-badge"
                    className="rounded-md border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[12px] font-bold text-[#0369A1]"
                  >
                    {activeSwap.kind === "transfer"
                      ? `Try-Out (${activeSwap.sourceTeamName ?? "Pro"})`
                      : activeSwap.kind === "custom"
                        ? "Custom / Academy"
                        : "Sub Active"}
                  </span>
                )}
              </div>
              <h2
                data-testid="drawer-player-name"
                className="font-broadcast text-[24px] font-extrabold uppercase tracking-tight text-[#0B0F17] leading-none"
              >
                {player.player_name}
              </h2>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="drawer-swap-player-btn"
                aria-expanded={swapperOpen}
                onClick={() => setSwapperOpen((v) => !v)}
                className={`tactical-btn inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12px] font-bold cursor-pointer ${
                  swapperOpen
                    ? "border-[#0284C7] bg-[#0284C7] text-white"
                    : "border-[#CBD5E1] bg-white text-[#0B0F17] hover:border-[#0284C7] hover:text-[#0284C7]"
                }`}
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>Swap Player</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Player Pool Drawer"
                className="tactical-btn rounded-xl border border-[#E4E7EC] bg-white p-1.5 text-[#475467] hover:bg-[#F3F5F8] hover:text-[#0B0F17] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div role="tablist" aria-label={`${team.team_name} players`} className="grid grid-cols-5 gap-1">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                role="tab"
                aria-selected={r === role}
                data-testid={`drawer-role-${r}`}
                title={activeLineup[r]?.player_name}
                onClick={() => onSelectRole(r)}
                className={`tactical-btn min-h-[36px] min-w-0 rounded-lg border px-1.5 py-1 text-center cursor-pointer ${
                  r === role
                    ? "border-[#0B0F17] bg-[#0B0F17] text-white"
                    : "border-[#CBD5E1] bg-white text-[#344054] hover:border-[#0284C7]"
                }`}
              >
                <span className="block font-mono text-[12px] font-bold">{DRAWER_ROLE_TAG[r]}</span>
                <span className="block truncate text-[12px]">{activeLineup[r]?.player_name ?? "—"}</span>
              </button>
            ))}
          </div>

          {/* Expandable Smart 3-Mode Roster Swapper */}
          {swapperOpen && (
            <div
              data-testid="drawer-roster-swapper"
              className="rounded-xl border border-[#BAE6FD] bg-white p-3 space-y-2.5 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Roster swap mode"
                  className="inline-flex rounded-lg border border-[#E4E7EC] bg-[#F3F5F8] p-0.5 text-[12px] font-semibold"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={swapMode === "subs"}
                    data-testid="swap-mode-subs"
                    onClick={() => setSwapMode("subs")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 cursor-pointer ${
                      swapMode === "subs" ? "bg-[#0B0F17] text-white" : "text-[#475467]"
                    }`}
                  >
                    <Users className="h-3 w-3" />
                    <span>Team Subs</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={swapMode === "transfer"}
                    data-testid="swap-mode-transfer"
                    onClick={() => setSwapMode("transfer")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 cursor-pointer ${
                      swapMode === "transfer" ? "bg-[#0B0F17] text-white" : "text-[#475467]"
                    }`}
                  >
                    <Search className="h-3 w-3" />
                    <span>220+ Pro Transfer</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={swapMode === "custom"}
                    data-testid="swap-mode-custom"
                    onClick={() => setSwapMode("custom")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 cursor-pointer ${
                      swapMode === "custom" ? "bg-[#0B0F17] text-white" : "text-[#475467]"
                    }`}
                  >
                    <UserPlus className="h-3 w-3" />
                    <span>Custom / Academy</span>
                  </button>
                </div>

                {activeSwap && (
                  <button
                    type="button"
                    onClick={() => {
                      onSwapRosterPlayer(team.team_id, role, null);
                      setSwapperOpen(false);
                      toast.info(`Restored official starter ${seasonLineup[role]?.player_name}.`);
                    }}
                    className="font-mono text-[12px] font-bold text-[#0284C7] hover:underline cursor-pointer"
                  >
                    Restore {seasonLineup[role]?.player_name}
                  </button>
                )}
              </div>

              {/* Mode 1: Official Team Substitutes */}
              {swapMode === "subs" && (
                <div className="space-y-1.5">
                  {officialSubs.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {officialSubs.map(({ player: subPl, tag }) => (
                        <button
                          key={subPl.player_id}
                          type="button"
                          onClick={() => {
                            const isOriginal = subPl.player_id === seasonLineup[role]?.player_id;
                            onSwapRosterPlayer(
                              team.team_id,
                              role,
                              isOriginal ? null : { kind: "sub", player: { ...subPl, role } }
                            );
                            setSwapperOpen(false);
                            toast.success(`Swapped ${roleLabel(role, locale)} → ${subPl.player_name}`);
                          }}
                          className="tactical-btn flex items-center justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] px-2.5 py-1.5 text-left hover:border-[#0284C7] hover:bg-[#F0F9FF] cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[12.5px] font-bold text-[#0B0F17]">
                              {subPl.player_name}
                            </div>
                            <div className="font-mono text-[12px] text-[#667085]">
                              {tag} · {subPl.games} games · {comfortCountLabel(subPl)}
                            </div>
                          </div>
                          <span className="font-mono text-[12px] font-bold text-[#0284C7]">Swap →</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12px] text-[#667085]">
                      No recorded {team.team_name} substitutes in GRID — switch to{" "}
                      <button
                        type="button"
                        onClick={() => setSwapMode("transfer")}
                        className="font-bold text-[#0284C7] underline cursor-pointer"
                      >
                        220+ Pro Transfer
                      </button>{" "}
                      or{" "}
                      <button
                        type="button"
                        onClick={() => setSwapMode("custom")}
                        className="font-bold text-[#0284C7] underline cursor-pointer"
                      >
                        Custom / Academy
                      </button>
                      .
                    </p>
                  )}
                </div>
              )}

              {/* Mode 2: 220+ Pro Player Transfer / Try-Out Search */}
              {swapMode === "transfer" && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[180px]">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#667085]" />
                      <input
                        data-testid="transfer-search-input"
                        type="text"
                        value={transferQuery}
                        onChange={(e) => setTransferQuery(e.target.value)}
                        placeholder={`Search ${teamsIndex.players_directory.length} pro players by name, team, or champ...`}
                        className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8F9FB] pl-8 pr-3 py-1.5 text-[12px] text-[#0B0F17] focus:border-[#0284C7] focus:bg-white focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      aria-pressed={transferSameRoleOnly}
                      onClick={() => setTransferSameRoleOnly((v) => !v)}
                      className={`rounded-lg border px-2.5 py-1.5 font-mono text-[12px] font-bold cursor-pointer ${
                        transferSameRoleOnly
                          ? "border-[#0284C7] bg-[#F0F9FF] text-[#0369A1]"
                          : "border-[#E4E7EC] bg-[#F8F9FB] text-[#475467]"
                      }`}
                    >
                      {transferSameRoleOnly ? `${roleLabel(role, locale)} Only` : "All Roles"}
                    </button>
                  </div>

                  <div className="max-h-48 overflow-y-auto divide-y divide-[#EEF0F4] rounded-lg border border-[#E4E7EC]">
                    {transferMatches.map((entry) => {
                      const isLoading = transferLoadingId === entry.player_id;
                      return (
                        <button
                          key={`${entry.team_id}-${entry.player_id}`}
                          type="button"
                          disabled={isLoading}
                          data-testid={`transfer-candidate-${entry.player_name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                          onClick={() => void handleSelectTransferPlayer(entry)}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#F0F9FF] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[12.5px] font-bold text-[#0B0F17]">
                                {entry.player_name}
                              </span>
                              <span className="rounded bg-[#F3F5F8] px-1.5 py-px font-mono text-[12px] font-bold text-[#475467]">
                                {entry.team_name} · {entry.region}
                              </span>
                            </div>
                            <div className="font-mono text-[12px] text-[#667085] tabular-nums">
                              {stageRecordFromWr(entry.games, entry.win_rate)} · GD@14{" "}
                              {fmtGd14(entry.avg_gd14)} · {entry.comfort_count_ge3} comfort
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-[12px] font-bold text-[#0284C7]">
                            {isLoading ? "Loading…" : "Load Pool →"}
                          </span>
                        </button>
                      );
                    })}
                    {transferMatches.length === 0 && (
                      <div className="px-3 py-3 text-center text-[12px] text-[#667085]">
                        No matching pro players found.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Mode 3: Custom / Academy Player */}
              {swapMode === "custom" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!customName.trim()) return;
                    const created = createCustomAcademyPlayer(customName, role);
                    onSwapRosterPlayer(team.team_id, role, {
                      kind: "custom",
                      player: created,
                    });
                    setCustomName("");
                    setSwapperOpen(false);
                    toast.success(`Added custom ${roleLabel(role, locale)}: ${created.player_name} — add champions below.`);
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    data-testid="custom-player-name-input"
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder={`Enter academy / try-out ${roleLabel(role, locale)} name...`}
                    className="flex-1 rounded-lg border border-[#CBD5E1] bg-[#F8F9FB] px-3 py-1.5 text-[12px] text-[#0B0F17] focus:border-[#0284C7] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!customName.trim()}
                    className="tactical-btn rounded-lg bg-[#0284C7] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] disabled:opacity-45 cursor-pointer"
                  >
                    Assign
                  </button>
                </form>
              )}
            </div>
          )}

          {/* 4-Metric GRID Identity Strip */}
          <div
            data-testid="drawer-grid-identity-strip"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums"
          >
            <div className="rounded-xl border border-[#E4E7EC] bg-white px-2.5 py-2">
              <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#667085]">
                GD@14 (GRID)
              </div>
              <div
                className={`mt-0.5 font-mono text-[14px] font-extrabold ${
                  (player.avg_gd14 ?? 0) >= 100
                    ? "text-[#059669]"
                    : (player.avg_gd14 ?? 0) <= -100
                      ? "text-[#DC2626]"
                      : "text-[#0B0F17]"
                }`}
              >
                {fmtGd14(player.avg_gd14)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E4E7EC] bg-white px-2.5 py-2">
              <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#667085]">
                Draft Role
              </div>
              <div className="mt-0.5 truncate font-mono text-[12.5px] font-extrabold text-[#0B0F17]">
                {draftRoleText}
              </div>
            </div>
            <div className="rounded-xl border border-[#E4E7EC] bg-white px-2.5 py-2">
              <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#667085]">
                Playstyle
              </div>
              <div className="mt-0.5 font-mono text-[12px] font-bold leading-snug text-[#0B0F17] break-words">
                {playstyleText}
              </div>
            </div>
            <div className="rounded-xl border border-[#E4E7EC] bg-white px-2.5 py-2">
              <div className="font-mono text-[12px] font-bold uppercase tracking-wider text-[#667085]">
                Fearless Runway
              </div>
              <div className="mt-0.5 font-mono text-[12px] font-extrabold text-[#0284C7] leading-snug">
                {burnedFearless.length > 0 ? (
                  <span>
                    G{gameNumber}: {openProven} open{" "}
                    <span className="font-semibold text-[#667085]">({burnedFromPool} out)</span>
                  </span>
                ) : (
                  runwayText
                )}
              </div>
            </div>
          </div>

          {/* Two Clean Internal Tabs: Pool & Overrides | vs Opposite Laner */}
          <div role="tablist" aria-label="Player drawer sections" className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === "pool"}
              data-testid="drawer-tab-pool"
              onClick={() => setDrawerTab("pool")}
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-bold cursor-pointer ${
                drawerTab === "pool"
                  ? "bg-[#0B0F17] text-white"
                  : "bg-white border border-[#E4E7EC] text-[#475467] hover:text-[#0B0F17]"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Pool &amp; Overrides ({championRows.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === "h2h"}
              data-testid="drawer-tab-h2h"
              onClick={() => setDrawerTab("h2h")}
              className={`tactical-btn inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-bold cursor-pointer ${
                drawerTab === "h2h"
                  ? "bg-[#0B0F17] text-white"
                  : "bg-white border border-[#E4E7EC] text-[#475467] hover:text-[#0B0F17]"
              }`}
            >
              <Swords className="h-3.5 w-3.5" />
              <span>vs {oppPlayer?.player_name ?? roleLabel(role, locale)}</span>
            </button>
          </div>
        </div>

        {/* ================= SCROLLABLE BODY ================= */}
        <div className="drawer-scroll flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {drawerTab === "pool" && (
            <>
              {/* Quick-Add Bar + Paste from Sheets */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Plus className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#0284C7]" />
                  <input
                    data-testid="drawer-quick-add-input"
                    type="text"
                    value={addChampQuery}
                    onFocus={() => setAddDropdownOpen(true)}
                    onChange={(e) => {
                      setAddChampQuery(e.target.value);
                      setAddDropdownOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && quickAddMatches.length > 0) {
                        e.preventDefault();
                        handleQuickAddChampion(quickAddMatches[0].name);
                      }
                    }}
                    placeholder="+ Add scrim / pocket champion..."
                    className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8F9FB] pl-8 pr-3 py-2 text-[12.5px] text-[#0B0F17] placeholder:text-[#667085] focus:border-[#0284C7] focus:bg-white focus:outline-none"
                  />
                  {addDropdownOpen && quickAddMatches.length > 0 && (
                    <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-xl border border-[#CBD5E1] bg-white p-1 shadow-xl">
                      {quickAddMatches.map((cm) => (
                        <button
                          key={cm.name}
                          type="button"
                          onClick={() => handleQuickAddChampion(cm.name)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[#F0F9FF] cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2 font-semibold text-[#0B0F17]">
                            <ChampAvatar name={cm.name} ddKey={cm.dd_key} size="xs" className="!h-5 !w-5" />
                            <span>{cm.name}</span>
                          </span>
                          <span className="font-mono text-[12px] text-[#0284C7] font-bold">
                            + Add Scrim ({Math.round(cm.patch_presence * 100)}% P+B)
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="drawer-paste-sheets-btn"
                  onClick={() => setPasteOpen(true)}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-2 text-[12px] font-bold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  <span>Paste from Sheets</span>
                </button>
              </div>

              {/* Per-Champion Rows with 4-State Override (Data | Core | Scrim | Veto) */}
              {championRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8F9FB] p-6 text-center text-[12.5px] text-[#667085]">
                  No recorded stage champions yet for <strong>{player.player_name}</strong>. Use the{" "}
                  <strong>+ Add scrim / pocket champion</strong> search bar or{" "}
                  <strong>Paste from Sheets</strong> above to build their pool.
                </div>
              ) : (
                <div className="divide-y divide-[#EEF0F4] rounded-xl border border-[#E4E7EC] bg-white overflow-hidden">
                  {championRows.map((row) => {
                    const be = row.baseEntry;
                    const wins = be?.wins ?? 0;
                    const games = be?.games ?? 0;
                    const losses = Math.max(0, games - wins);
                    const wrPct = games > 0 ? Math.round((wins / games) * 100) : null;
                    const isLockedOut = row.burnedGame !== null || row.isBanned;
                    const isVetoed = row.overrideState === "veto";

                    return (
                      <div
                        key={row.champion}
                        data-testid={`drawer-champ-row-${row.champion.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                        className={`px-3.5 py-2.5 space-y-1.5 transition-colors ${
                          isVetoed
                            ? "bg-[#FEF2F2]/40 opacity-70"
                            : isLockedOut
                              ? "bg-[#F8F9FB] opacity-75"
                              : "hover:bg-[#F8F9FB]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <ChampAvatar
                              name={row.champion}
                              ddKey={model.champions[row.champion]?.dd_key}
                              size="sm"
                              banned={row.isBanned}
                              burnedGame={row.burnedGame ?? undefined}
                              locale={locale}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-[13.5px] font-bold text-[#0B0F17] ${
                                    isLockedOut || isVetoed ? "line-through text-[#667085]" : ""
                                  }`}
                                >
                                  {row.champion}
                                </span>
                                {row.badges.map((b) => (
                                  <span
                                    key={b.label}
                                    className={`rounded-md border px-1.5 py-px font-mono text-[12px] font-bold ${b.cls}`}
                                  >
                                    {b.label}
                                  </span>
                                ))}
                              </div>

                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[12px] text-[#475467] tabular-nums">
                                {games > 0 ? (
                                  <>
                                    <span
                                      className={
                                        (wrPct ?? 0) >= 55
                                          ? "font-bold text-[#059669]"
                                          : (wrPct ?? 0) < 45 && games >= 3
                                            ? "font-bold text-[#DC2626]"
                                            : "font-semibold text-[#0B0F17]"
                                      }
                                    >
                                      {stageRecord(wins, games)}
                                    </span>
                                    {(row.overrideState === "core" || row.overrideState === "scrim") && (
                                      <span className="font-semibold text-[#0369A1]">
                                        {row.overrideState === "core" ? "Coach Core" : "Coach-added"}
                                      </span>
                                    )}
                                    <span>GD@14 {fmtGd14(be?.avg_gd14)}</span>
                                    {onInspectEvidence && be?.splits && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onInspectEvidence({
                                            title: `${player.player_name} · ${row.champion}`,
                                            subtitle: `${stageRecord(wins, games)} · GD@14 ${fmtGd14(be?.avg_gd14)}`,
                                            teamId: team.team_id,
                                            teamName: team.team_name,
                                            champion: row.champion,
                                            splits: be.splits,
                                            recentPatches:
                                              player.evidence_patches ?? team.evidence_window.recent_patches,
                                            totalK: wins,
                                            totalN: games,
                                            totalLabel: `${wins}W–${losses}L (${games} games)`,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 font-semibold text-[#0284C7] hover:underline cursor-pointer"
                                      >
                                        <FileSearch className="h-3 w-3" />
                                        <span>{games}g evidence</span>
                                      </button>
                                    )}
                                  </>
                                ) : row.overrideState === "veto" ? (
                                  <span className="text-[#DC2626] font-semibold">
                                    Vetoed by coach
                                  </span>
                                ) : (
                                  <span className="text-[#0284C7] font-semibold">
                                    {row.overrideState === "core" ? "Coach Core" : "Coach-added"} · no stage games
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* 4-State Coach Override Control: Data | Core | Scrim | Veto */}
                          <div
                            role="group"
                            aria-label={`${row.champion} pool override`}
                            className="inline-flex items-center rounded-lg border border-[#E4E7EC] bg-[#F3F5F8] p-0.5 font-mono text-[12px] font-bold shrink-0"
                          >
                            {(["data", "core", "scrim", "veto"] as const).map((st) => {
                              const active = row.overrideState === st;
                              const activeCls =
                                st === "core"
                                  ? "bg-[#059669] text-white"
                                  : st === "scrim"
                                    ? "bg-[#0284C7] text-white"
                                    : st === "veto"
                                      ? "bg-[#DC2626] text-white"
                                      : "bg-[#0B0F17] text-white";
                              return (
                                <button
                                  key={st}
                                  type="button"
                                  aria-pressed={active}
                                  data-testid={`override-${row.champion.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${st}`}
                                  onClick={() =>
                                    onSetPlayerChampOverride(
                                      team.team_id,
                                      player.player_id,
                                      role,
                                      row.champion,
                                      st
                                    )
                                  }
                                  className={`rounded-md px-2 py-1 capitalize cursor-pointer transition-colors ${
                                    active ? activeCls : "text-[#475467] hover:text-[#0B0F17]"
                                  }`}
                                >
                                  {st}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Opponent signature empirical fallback + 1-click Pin Target Ban */}
                        {side === "opp" && (row.fallback || (games >= 3 && (wrPct ?? 0) >= 50)) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pl-11 pt-0.5 text-[12px]">
                            <span className="text-[#475467]">
                              {row.fallback ? (
                                <>
                                  If denied → pivots to{" "}
                                  <strong className="text-[#0B0F17]">{row.fallback.champion}</strong>{" "}
                                  ({stageRecordFromWr(row.fallback.games, row.fallback.wrPct / 100)})
                                </>
                              ) : (
                                games >= 5 && (wrPct ?? 0) >= 55 ? (
                                <>Signature winning threat on {oppTeam.team_name}</>
                              ) : (
                                <>Comfort pick, no winning edge shown yet</>
                              )
                              )}
                            </span>
                            {onToggleTargetBanPin && (
                              <button
                                type="button"
                                onClick={() =>
                                  onToggleTargetBanPin({
                                    teamId: team.team_id,
                                    teamName: team.team_name,
                                    playerName: player.player_name,
                                    role,
                                    champion: row.champion,
                                    threat: "must_ban",
                                    note: "Pinned target ban from Player Pool Drawer",
                                  })
                                }
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[12px] font-bold cursor-pointer ${
                                  row.pinnedBan
                                    ? "border-[#DC2626] bg-[#DC2626] text-white"
                                    : "border-[#FECDD3] bg-[#FFF1F2] text-[#BE123C] hover:bg-[#FFE4E6]"
                                }`}
                              >
                                <Ban className="h-3 w-3" />
                                <span>{row.pinnedBan ? "Target Ban Pinned" : "Pin Target Ban"}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* ================= TAB 2: VS OPPOSITE LANER (LANE H2H & STEAL BATTLEGROUND) ================= */}
          {drawerTab === "h2h" && h2hReport && oppPlayer && (
            <div data-testid="drawer-h2h-panel" className="space-y-4">
              {/* Section A: Shared Overlap ("Steal / Deny Battleground") */}
              <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FB] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-[14px] font-extrabold text-[#0B0F17]">
                      Steal / Deny Battleground (Shared Pool)
                    </h3>
                    <p className="text-[12px] text-[#667085]">
                      Champions both <strong>{player.player_name}</strong> and{" "}
                      <strong>{oppPlayer.player_name}</strong> play — taking them secures comfort while draining the opponent.
                    </p>
                  </div>
                  <span className="rounded-md bg-white border border-[#E4E7EC] px-2 py-0.5 font-mono text-[12px] font-bold text-[#0284C7] tabular-nums">
                    {h2hReport.sharedOverlap.length} shared
                  </span>
                </div>

                {h2hReport.sharedOverlap.length === 0 ? (
                  <p className="text-[12px] text-[#667085]">
                    No direct champion overlap recorded between {player.player_name} and {oppPlayer.player_name}.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] bg-white">
                    {h2hReport.sharedOverlap.map((ov) => (
                      <div
                        key={ov.champion}
                        className={`flex items-center justify-between gap-2 px-3 py-2 text-[12px] tabular-nums ${
                          ov.isBurned || ov.isBanned ? "opacity-55 line-through" : ""
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ChampAvatar
                            name={ov.champion}
                            ddKey={model.champions[ov.champion]?.dd_key}
                            size="xs"
                          />
                          <span className="font-bold text-[#0B0F17] truncate">{ov.champion}</span>
                          <span className="font-mono text-[12px] text-[#667085]">
                            {ov.patchPresencePct}% P+B
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[12px] shrink-0">
                          <span className="font-bold text-[#0284C7]">
                            {player.player_name.split(" ")[0]}: {stageRecord(ov.ourWins, ov.ourGames)}
                          </span>
                          <span className="text-[#94A3B8]">vs</span>
                          <span className="font-bold text-[#DC2626]">
                            {oppPlayer.player_name.split(" ")[0]}: {stageRecord(ov.oppWins, ov.oppGames)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Section B: Pro Lane Matchup Edges (model.lane_counters) */}
              <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FB] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-[14px] font-extrabold text-[#0B0F17]">
                      Pro Lane Matchup Edges ({roleLabel(role, locale)})
                    </h3>
                    <p className="text-[12px] text-[#667085]">
                      Verified GRID pro lane matchups between {player.player_name}&apos;s picks and {oppPlayer.player_name}&apos;s pool.
                    </p>
                  </div>
                  <span className="font-mono text-[12px] font-bold text-[#475467]">
                    Matchup edge · GD@14
                  </span>
                </div>

                {h2hReport.matchupEdges.length === 0 ? (
                  <p className="text-[12px] text-[#667085]">
                    No 3+ game pro lane counter matchups recorded across these two active pools.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {h2hReport.matchupEdges.map((edge) => {
                      const pos = edge.eloEdgePp >= 0;
                      const barPct = Math.min(100, Math.abs(edge.eloEdgePp) * 6.5);
                      return (
                        <div
                          key={`${edge.ourChamp}-${edge.oppChamp}`}
                          className={`rounded-lg border border-[#E4E7EC] bg-white px-3 py-2 space-y-1 tabular-nums ${
                            edge.isBurned || edge.isBanned ? "opacity-55" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[12px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <ChampAvatar
                                name={edge.ourChamp}
                                ddKey={model.champions[edge.ourChamp]?.dd_key}
                                size="xs"
                                className="!h-5 !w-5"
                              />
                              <span className="font-bold text-[#0B0F17]">{edge.ourChamp}</span>
                              <span className="text-[#94A3B8] text-[12px]">vs</span>
                              <ChampAvatar
                                name={edge.oppChamp}
                                ddKey={model.champions[edge.oppChamp]?.dd_key}
                                size="xs"
                                className="!h-5 !w-5"
                              />
                              <span className="font-semibold text-[#475467]">{edge.oppChamp}</span>
                              <span className="font-mono text-[12px] text-[#667085]">
                                ({edge.games}g)
                              </span>
                            </div>
                            <div className="flex items-center gap-2 font-mono text-[12px] font-bold shrink-0">
                              <span className={pos ? "text-[#059669]" : "text-[#DC2626]"}>
                                {pos ? "+" : ""}
                                {edge.eloEdgePp.toFixed(1)} pp
                              </span>
                              <span className="text-[#667085]">
                                {fmtGd14(edge.avgGd14)}
                              </span>
                            </div>
                          </div>
                          {/* Visual reference bar with 0 baseline tick */}
                          <div className="relative h-1.5 w-full rounded-full bg-[#EEF0F4] overflow-hidden">
                            <span
                              aria-hidden="true"
                              className="absolute left-1/2 top-0 bottom-0 w-px bg-[#94A3B8]"
                            />
                            <div
                              style={{
                                left: pos ? "50%" : `${50 - barPct / 2}%`,
                                width: `${barPct / 2}%`,
                              }}
                              className={`absolute top-0 bottom-0 rounded-full ${
                                pos ? "bg-[#059669]" : "bg-[#DC2626]"
                              }`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section C: G1 -> G5 Side-by-Side Comfort Runway */}
              <div className="rounded-xl border border-[#E4E7EC] bg-[#F8F9FB] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Flame className="h-4 w-4 text-[#D97706]" />
                    <h3 className="font-display text-[14px] font-extrabold text-[#0B0F17]">
                      G1→G{simFormat === "bo3" ? 3 : 5} Side-by-Side Comfort Runway
                    </h3>
                  </div>
                  <span className="font-mono text-[12px] text-[#475467] tabular-nums">
                    <strong className="text-[#0284C7]">{player.player_name} ({h2hReport.ourProvenTotal})</strong> vs{" "}
                    <strong className="text-[#DC2626]">{oppPlayer.player_name} ({h2hReport.oppProvenTotal})</strong>
                  </span>
                </div>

                <div className="space-y-2 tabular-nums">
                  {h2hReport.runway.map((pt) => {
                    const maxPool = Math.max(5, h2hReport.ourProvenTotal, h2hReport.oppProvenTotal);
                    return (
                      <div key={pt.gameNumber} className="grid grid-cols-[54px_1fr_54px] items-center gap-2 text-[12px] font-mono">
                        <span className="font-bold text-[#344054]">Game {pt.gameNumber}</span>
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <div className="h-2 flex-1 rounded-full bg-[#E4E7EC] overflow-hidden">
                              <div
                                style={{ width: `${Math.min(100, (pt.ourRemaining / maxPool) * 100)}%` }}
                                className="h-full rounded-full bg-[#0284C7]"
                              />
                            </div>
                            <span className="w-7 text-right font-bold text-[#0284C7]">{pt.ourRemaining}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <div className="h-2 flex-1 rounded-full bg-[#E4E7EC] overflow-hidden">
                              <div
                                style={{ width: `${Math.min(100, (pt.oppRemaining / maxPool) * 100)}%` }}
                                className="h-full rounded-full bg-[#DC2626]"
                              />
                            </div>
                            <span className="w-7 text-right font-bold text-[#DC2626]">{pt.oppRemaining}</span>
                          </div>
                        </div>
                        <span
                          className={`text-right text-[12px] font-bold ${
                            pt.ourRemaining > pt.oppRemaining
                              ? "text-[#059669]"
                              : pt.ourRemaining < pt.oppRemaining
                                ? "text-[#DC2626]"
                                : "text-[#667085]"
                          }`}
                        >
                          {pt.ourRemaining - pt.oppRemaining >= 0 ? "+" : ""}
                          {pt.ourRemaining - pt.oppRemaining} edge
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ================= STICKY LIVE 2,000-SIM STRESS DELTA FOOTER ================= */}
        <div
          data-testid="drawer-stress-delta-footer"
          className="border-t border-[#E4E7EC] bg-[#F8F9FB] px-5 py-3 flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="min-w-0 flex-1">
            {stressDelta && (
              <div className="space-y-0.5 tabular-nums">
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px] font-bold text-[#0B0F17]">
                  <span>{stressDelta.targetGameLabel} Off-Comfort Risk:</span>
                  <span className="text-[#667085]">{hasPlayerData(baselinePlayer) ? `${stressDelta.baselineRiskPct}%` : "no data"}</span>
                  <span className="text-[#94A3B8]">→</span>
                  <span
                    className={
                      stressDelta.deltaPts < 0
                        ? "text-[#059669]"
                        : stressDelta.deltaPts > 0
                          ? "text-[#DC2626]"
                          : "text-[#0B0F17]"
                    }
                  >
                    {hasPlayerData(player) ? `${stressDelta.currentRiskPct}%` : "no data"}
                  </span>
                  {stressDelta.deltaPts !== 0 && hasPlayerData(baselinePlayer) && (
                    <span
                      className={`rounded-md px-1.5 py-px text-[12px] font-extrabold ${
                        stressDelta.deltaPts < 0
                          ? "bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]"
                          : "bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]"
                      }`}
                    >
                      ({stressDelta.deltaPts > 0 ? "+" : ""}
                      {stressDelta.deltaPts} pts)
                    </span>
                  )}
                </div>
                <div className="text-[12px] text-[#667085]">
                  2,000-sim Fearless Monte Carlo · Syncs live to Prep, Plan, Practice &amp; Draft
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="drawer-reset-player-btn"
              onClick={() => {
                onResetPlayerOverrides(team.team_id, player.player_id, role);
                if (activeSwap) onSwapRosterPlayer(team.team_id, role, null);
                toast.info(`Reset ${player.player_name} overrides to official GRID baseline.`);
              }}
              className="tactical-btn inline-flex items-center gap-1 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#344054] hover:border-[#94A3B8] hover:text-[#0B0F17] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset player</span>
            </button>
            <button
              type="button"
              data-testid="drawer-done-btn"
              onClick={onClose}
              className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 py-1.5 text-[12px] font-bold text-white hover:bg-[#0369A1] cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Done</span>
            </button>
          </div>
        </div>
      </div>

      {/* Embedded Paste from Sheets Modal */}
      <PastePoolsModal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        teamName={team.team_name}
        lineup={activeLineup}
        mode={side === "our" ? "our_practice" : "opp_scrim"}
        model={model}
        locale={locale}
        onApply={(items) => {
          for (const item of items) {
            const targetPlayer = activeLineup[item.role];
            if (targetPlayer) {
              onSetPlayerChampOverride(
                team.team_id,
                targetPlayer.player_id,
                item.role,
                item.champion,
                "scrim"
              );
            }
          }
          toast.success(
            `Applied ${items.length} pasted champion${items.length === 1 ? "" : "s"} for ${team.team_name}.`
          );
        }}
      />
    </div>
  );
}
