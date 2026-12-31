import { autoFillBo5Series, detectJungleSideSplitParadox, ROLES } from "./draft-engine";
import { possessive, roleLabel } from "./i18n";
import { withPlayerData } from "./player-data";
import type { ScoutingSubTab } from "./search-engine";
import type { CoachNote } from "./coach-notes";
import { solve2026RoFsMinimax, type ScrimIntelEntry } from "./pro-coach";
import type {
  ActiveWorkspace,
  Bo5GamePlan,
  DraftModelBundle,
  EvidenceSecondaryGroup,
  GameLogTuple,
  H2HOpponentRecord,
  LegacyWorkspace,
  Locale,
  MatchFormat,
  PlayerProfile,
  Role,
  ScenarioKey,
  TeamDossier,
  TeamsIndexBundle,
} from "./types";

export type BriefItemKind = "ban" | "protect" | "side" | "macro" | "fearless";

export interface BriefEvidence {
  k: number;
  n: number;
  wilson90?: [number, number];
  grade: "strong" | "moderate" | "low_sample";
  label: string;
  teamId?: string;
  teamName: string;
  champion?: string;
  receiptIds: number[];
  gameLog: GameLogTuple[];
  secondaryGroup?: EvidenceSecondaryGroup;
}

export interface BriefDrillDown {
  workspace: ActiveWorkspace;
  subTab?: ScoutingSubTab;
  scenario?: ScenarioKey;
  champion?: string;
  role?: Role;
  label: string;
}

export interface BriefItem {
  kind: BriefItemKind;
  tag: string;
  headline: string;
  detail: string;
  champions: string[];
  fallbacks?: Array<{
    champion: string;
    games: number;
    wins: number;
    wr: number;
    forChampion: string;
    playerName: string;
  }>;
  evidence: BriefEvidence;
  drillDown: BriefDrillDown;
}

/**
 * Symmetric Head-to-Head lookup: checks `ourTeam.h2h_by_opp[oppTeam.team_id]` first;
 * if missing (e.g. one-sided top-K H2H export), checks `oppTeam.h2h_by_opp[ourTeam.team_id]`
 * and returns an exact mirrored copy from `ourTeam`'s perspective.
 */
export function resolveSymmetricH2H(
  ourTeam: TeamDossier,
  oppTeam: TeamDossier
): H2HOpponentRecord | undefined {
  const direct = ourTeam.h2h_by_opp?.[oppTeam.team_id];
  if (direct) return direct;
  const reverse = oppTeam.h2h_by_opp?.[ourTeam.team_id];
  if (!reverse) return undefined;
  return {
    opp_id: oppTeam.team_id,
    opp_name: oppTeam.team_name,
    games: reverse.games,
    wins: Math.max(0, reverse.games - reverse.wins),
    series_wins: reverse.series_losses,
    series_losses: reverse.series_wins,
    bans_by_us: [...(reverse.bans_by_opp ?? [])],
    bans_by_opp: [...(reverse.bans_by_us ?? [])],
    recent: (reverse.recent ?? []).map((g) => ({
      date: g.date,
      patch: g.patch,
      gnum: g.gnum,
      side: g.side === "B" ? "R" : "B",
      fp: g.fp === 1 ? 0 : 1,
      won: g.won === 1 ? 0 : 1,
      gd14: g.gd14 === null ? null : -g.gd14,
      ...(g.opp_picks && g.opp_picks.length > 0 ? { our_picks: [...g.opp_picks] } : {}),
      ...(g.our_picks && g.our_picks.length > 0 ? { opp_picks: [...g.our_picks] } : {}),
    })),
  };
}

export interface RoleFearlessCliff {
  role: Role;
  playerName: string;
  totalComfort: number;
  playedDistinct: number;
  byGameRemaining: number[];
  cliffGame: number | null;
  topChamps: string[];
  playerGames: number;
  playerWins: number;
  receiptIds: number[];
}

export interface LiveRolePressure {
  role: Role;
  playerName: string;
  totalComfort: number;
  remainingComfort: number;
  status: "safe" | "tight" | "critical";
}

/** Map legacy workspace identifiers (`home`, `planner`, `cockpit`) to V6 workspaces. */
export function normalizeWorkspace(ws: string | null | undefined): ActiveWorkspace {
  switch (ws as LegacyWorkspace) {
    case "home":
    case "prep":
      return "prep";
    case "pool":
      return "pool";
    case "bo3":
      return "bo3";
    case "planner":
    case "plan":
    case "series":
      return "plan";
    case "practice":
    case "scrim":
      return "practice";
    case "cockpit":
    case "draft":
      return "draft";
    case "proof":
      return "proof";
    case "scouting":
      return "scouting";
    case "players":
      return "players";
    default:
      return "prep";
  }
}

/**
 * Guarantees `ourTeamId !== oppTeamId` across team pickers, URL query restores, and presets.
 * When a coach selects the team currently on the opposite side, cleanly auto-swaps sides instead of
 * creating a corrupted mirror matchup (`Team A vs Team A`).
 */
export function resolveDistinctMatchup(params: {
  side: "our" | "opp";
  nextId: string;
  currentOurId: string;
  currentOppId: string;
  fallbackTeamIds?: string[];
}): { ourId: string; oppId: string; swapped: boolean } {
  const { side, nextId, currentOurId, currentOppId, fallbackTeamIds = [] } = params;

  const pickFallbackOther = (blockedId: string, preferred?: string): string => {
    if (preferred && preferred !== blockedId) return preferred;
    const alt = fallbackTeamIds.find((id) => id !== blockedId);
    return alt ?? blockedId;
  };

  if (side === "our") {
    if (nextId === currentOppId) {
      const nextOpp = pickFallbackOther(nextId, currentOurId);
      return { ourId: nextId, oppId: nextOpp, swapped: nextOpp !== currentOppId };
    }
    return { ourId: nextId, oppId: currentOppId, swapped: false };
  }

  if (nextId === currentOurId) {
    const nextOur = pickFallbackOther(nextId, currentOppId);
    return { ourId: nextOur, oppId: nextId, swapped: nextOur !== currentOurId };
  }
  return { ourId: currentOurId, oppId: nextId, swapped: false };
}

/** Ensures any loaded `(ourId, oppId)` pair from URL/localStorage/scenario never collapses to `our === opp`. */
export function sanitizeMatchupPair(
  ourId: string,
  oppId: string,
  fallbackTeamIds: string[]
): { ourId: string; oppId: string } {
  if (ourId !== oppId) return { ourId, oppId };
  const alt = fallbackTeamIds.find((id) => id !== ourId);
  return { ourId, oppId: alt ?? oppId };
}

/** Exact 90% Wilson score confidence interval for binomial proportion k/n (z = 1.6448536). */
export function wilsonInterval90(k: number, n: number): [number, number] {
  if (n <= 0) return [0, 1];
  const clampedK = Math.max(0, Math.min(n, k));
  const p = clampedK / n;
  const z = 1.6448536;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return [
    Math.max(0, Number((center - half).toFixed(4))),
    Math.min(1, Number((center + half).toFixed(4))),
  ];
}

/** Unified evidence grade thresholds across all Prep Brief cards: strong >= 16, moderate >= 8, low_sample < 8. */
export function gradeFromSample(n: number): "strong" | "moderate" | "low_sample" {
  if (n >= 16) return "strong";
  if (n >= 8) return "moderate";
  return "low_sample";
}

/**
 * Shared Fearless Bo5 pool cliff calculator used across Prep Brief, Bo5 Series Plan, and Live Draft.
 * Computes remaining 3+ game comfort picks entering Games 1..5 given planned or burned champions.
 */
export function computeFearlessRoleCliff(
  lineup: Record<Role, PlayerProfile>,
  plans: Bo5GamePlan[]
): RoleFearlessCliff[] {
  return ROLES.map((role) => {
    const pl = lineup[role];
    // Unified proven-comfort predicate (>=3g & >=45% WR) matching Role Pinch, Bo3/Bo5 Headline, and Between-Game Modal!
    const comfortEntries = (pl?.pool ?? []).filter((p) => p.games >= 3 && p.raw_wr >= 0.45);
    const totalComfort = comfortEntries.length;
    const byGameRemaining = plans.map((_, idx) => {
      const burnedBefore = new Set<string>();
      for (let prev = 0; prev < idx; prev++) {
        for (const r of ROLES) {
          if (plans[prev]?.ourPicks?.[r]) burnedBefore.add(plans[prev].ourPicks[r]!);
          if (plans[prev]?.oppExpected?.[r]) burnedBefore.add(plans[prev].oppExpected[r]!);
        }
      }
      return comfortEntries.filter((p) => !burnedBefore.has(p.champion)).length;
    });

    let cliffGame: number | null = null;
    for (let gi = 0; gi < byGameRemaining.length; gi++) {
      if (byGameRemaining[gi] <= 2) {
        cliffGame = gi + 1;
        break;
      }
    }

    const receiptSet = new Set<number>();
    for (const entry of (pl?.pool ?? []).slice(0, 3)) {
      for (const id of entry.receipt_ids ?? []) receiptSet.add(id);
    }

    return {
      role,
      playerName: pl?.player_name ?? role.toUpperCase(),
      totalComfort,
      playedDistinct: pl?.played_distinct ?? (pl?.pool?.length ?? 0),
      byGameRemaining,
      cliffGame,
      topChamps: (pl?.pool ?? []).slice(0, 3).map((p) => p.champion),
      playerGames: pl?.games ?? 0,
      playerWins: pl?.wins ?? 0,
      receiptIds: Array.from(receiptSet).slice(0, 8),
    };
  });
}

/**
 * Live Fearless pressure per role for the current draft board (burnedFearless + current game bans/picks).
 * Uses the unified >=3 stage games Comfort Pool SSoT so Scoreboard, PickColumn, Prep, and PlayerPoolDrawer never drift.
 */
export function computeLiveFearlessPressure(
  lineup: Record<Role, PlayerProfile>,
  unavailable: Set<string>
): LiveRolePressure[] {
  return ROLES.map((role) => {
    const pl = lineup[role];
    const pool = pl?.pool ?? [];
    const comfortEntries = pool.filter((p) => p.games >= 3);
    const totalComfort = comfortEntries.length;
    const remainingComfort = comfortEntries.filter((p) => !unavailable.has(p.champion)).length;
    const status: LiveRolePressure["status"] =
      remainingComfort <= 2 ? "critical" : remainingComfort <= 4 ? "tight" : "safe";
    return {
      role,
      playerName: pl?.player_name ?? role.toUpperCase(),
      totalComfort,
      remainingComfort,
      status,
    };
  });
}

function fullRoleName(role: Role): string {
  const map: Record<Role, string> = {
    top: "top",
    jungle: "jungle",
    mid: "mid",
    bot: "bot",
    support: "support",
  };
  return map[role];
}

function lanePlainName(lane: "top" | "mid" | "bot"): string {
  return lane === "top" ? "top lane" : lane === "mid" ? "mid lane" : "bot lane";
}

function sideOrderLabel(key: "blue_fp" | "blue_sp" | "red_fp" | "red_sp"): string {
  const map = {
    blue_fp: "Blue + 1st Pick",
    blue_sp: "Blue + 2nd Pick",
    red_fp: "Red + 1st Pick",
    red_sp: "Red + 2nd Pick",
  };
  return map[key];
}

function scenarioForSideKey(key: "blue_fp" | "blue_sp" | "red_fp" | "red_sp"): ScenarioKey {
  if (key === "red_fp") return "red_fp";
  if (key === "blue_fp") return "first_pick";
  if (key === "blue_sp") return "blue";
  return "red";
}

function matchingGameLogIndices(
  gameLog: GameLogTuple[],
  predicate: (row: GameLogTuple) => boolean,
  limit = 10
): number[] {
  const out: number[] = [];
  for (let i = gameLog.length - 1; i >= 0 && out.length < limit; i--) {
    if (predicate(gameLog[i])) out.push(i);
  }
  return out;
}

export interface BuildOpponentBriefParams {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  teamsIndex: TeamsIndexBundle;
  locale?: Locale;
  bo5Plans?: Bo5GamePlan[];
  matchFormat?: MatchFormat;
  /**
   * "attack" (default): ourTeam scouting oppTeam.
   * "self_scout": ourTeam is the scouting opponent attacking oppTeam (us) — uses explicit team names,
   * deconflicts Card 1 (BAN) vs Card 2 (TARGET-BAN RISK), and eliminates pronoun leakage across all 1,892 pairs.
   */
  perspective?: "attack" | "self_scout";
}

/**
 * Pure deterministic 60-Second Opponent Brief generator ($0 runtime, zero LLM, strictly backed by GRID aggregates).
 * Produces 5 plain-language coach bullets (Ban, Protect, Side/Order, Early Game, Fearless) with clickable k/n evidence.
 */
export function buildOpponentBrief({
  ourTeam,
  oppTeam,
  ourLineup: ourLineupIn,
  oppLineup: oppLineupIn,
  model,
  locale = "en",
  bo5Plans,
  matchFormat = "bo5",
  perspective = "attack",
}: BuildOpponentBriefParams): BriefItem[] {
  const isSelfScout = perspective === "self_scout";
  const ourLineup = ourLineupIn ?? ourTeam.active_lineup;
  const oppLineup = oppLineupIn ?? oppTeam.active_lineup;
  const items: BriefItem[] = [];

  // Cross-era roster transfer check: detect if same player_id starts on both teams (e.g. 2025 vs 2026)
  const ourStarterIds = new Set(
    Object.values(ourLineup)
      .map((p) => p?.player_id)
      .filter(Boolean)
  );
  const crossEraSharedNames = new Set(
    Object.values(oppLineup)
      .filter((p) => p?.player_id && ourStarterIds.has(p.player_id))
      .map((p) => p.player_name)
  );
  const crossEraTag = (playerName: string) =>
    crossEraSharedNames.has(playerName)
      ? ` (Cross-era roster overlap: ${playerName} also starts on ${possessive(ourTeam.team_name)} lineup in another split.)`
      : "";

  // Pre-compute our active starter PROTECT priorities BEFORE Section 1 (BAN)
  // so BAN and PROTECT NEVER contradict each other on the same shared champion across all 1,892 pairs!
  const starterNames = new Set(Object.values(ourLineup).map((p) => p.player_name));
  const activeProtects = ourTeam.protect_our_picks.filter(
    (p) => starterNames.has(p.player_name) && p.games_n > 0 && p.player_wr >= 0.5
  );
  // Sort identically to Stage Whiteboard & Team Scouting (ban_against_rate desc, tie-break player_wr desc)
  const protectCandidates = activeProtects
    .slice()
    .sort((a, b) => {
      if (Math.abs(b.ban_against_rate - a.ban_against_rate) > 1e-6) {
        return b.ban_against_rate - a.ban_against_rate;
      }
      return b.player_wr - a.player_wr || b.games_n - a.games_n;
    });
  const topProtect = protectCandidates[0];
  const secondProtect = protectCandidates.find((p) => p.champion !== topProtect?.champion);
  const fallbackBestStarterPick = !topProtect
    ? Object.values(ourLineup)
        .flatMap((pl) => pl.pool.map((entry) => ({ pl, entry })))
        .filter(({ entry }) => entry.games >= 2 && entry.raw_wr >= 0.5 && entry.wins >= 1)
        .sort(
          (a, b) =>
            b.entry.wins - a.entry.wins ||
            b.entry.raw_wr - a.entry.raw_wr ||
            b.entry.games - a.entry.games
        )[0]
    : undefined;
  const ourProtectedChamps = new Set<string>(
    [
      topProtect?.champion,
      secondProtect?.champion,
      fallbackBestStarterPick?.entry.champion,
    ].filter((c): c is string => Boolean(c))
  );

  // ── 1. BAN — Priority Denials against active opponent lineup (require rawWr >= 0.50 & proven wins!) ──
  const activeOppNames = new Set(Object.values(oppLineup).map((p) => p.player_name));
  const rawDenials = oppTeam.how_to_win.filter((c) => {
    if (c.type !== "priority_denial" || !c.champion) return false;
    if (!activeOppNames.has(c.player_name)) return false;
    const wins = c.with_k ?? 0;
    const games = c.with_n ?? 0;
    const rawWr = c.with_wr ?? (games > 0 ? wins / games : 0);
    return games > 0 && rawWr >= 0.5 && (wins >= 2 || games >= 3);
  });

  // If oppLineup has swapped-in subs with strong comfort (games >= 3 && raw_wr >= 0.50),
  // include their proven winning picks so swapped-in subs get accurate ban targets instead of benched starters!
  const subDenials: typeof rawDenials = [];
  for (const r of ROLES) {
    const activePl = oppLineup[r];
    const defaultPl = oppTeam.active_lineup[r];
    if (!activePl || activePl.player_name === defaultPl?.player_name) continue;
    const bestSubPick = [...(activePl.pool ?? [])]
      .filter((p) => p.games >= 3 && p.raw_wr >= 0.5)
      .sort((a, b) => b.wins - a.wins || b.raw_wr - a.raw_wr || b.games - a.games)[0];
    if (
      bestSubPick &&
      !rawDenials.some(
        (d) => d.player_name === activePl.player_name && d.champion === bestSubPick.champion
      )
    ) {
      subDenials.push({
        type: "priority_denial",
        player_name: activePl.player_name,
        role: r,
        champion: bestSubPick.champion,
        with_k: bestSubPick.wins,
        with_n: bestSubPick.games,
        with_wr: bestSubPick.raw_wr,
        wilson_90: bestSubPick.wilson_90 ?? wilsonInterval90(bestSubPick.wins, bestSubPick.games),
        receipt_ids: bestSubPick.receipt_ids ?? [],
        grade: gradeFromSample(bestSubPick.games),
        impact_score: Number((bestSubPick.wins * bestSubPick.raw_wr).toFixed(3)),
      });
    }
  }

  const allDenials = [...rawDenials, ...subDenials];
  const qualifiedDenials = allDenials.filter((c) => (c.with_n ?? 0) >= 4);
  const denialPool = qualifiedDenials.length > 0 ? qualifiedDenials : allDenials;

  // Deconflict shared priorities with our PROTECT card:
  // If opponent's threat is one of our own protected picks (e.g. Ezreal in C9 vs FlyQuest, Azir in T1 vs BFX),
  // prefer clean non-overlapping ban targets here and surface the contested FP/SP split on PROTECT!
  const cleanDenials = denialPool.filter(
    (c) => c.champion && !ourProtectedChamps.has(c.champion)
  );
  const contestedPrimaryThreat = denialPool.find(
    (c) => c.champion && ourProtectedChamps.has(c.champion)
  );
  const banSourcePool = cleanDenials.length > 0 ? cleanDenials : denialPool;
  const isContestedOnlyBan =
    cleanDenials.length === 0 &&
    Boolean(banSourcePool[0]?.champion && ourProtectedChamps.has(banSourcePool[0].champion));

  const primaryDenial = banSourcePool[0];
  const secondaryDenial =
    banSourcePool.find(
      (c) => c.champion !== primaryDenial?.champion && c.role !== primaryDenial?.role
    ) ?? banSourcePool.find((c) => c.champion !== primaryDenial?.champion);

  if (primaryDenial && primaryDenial.champion) {
    const k1 = primaryDenial.with_k ?? 0;
    const n1 = primaryDenial.with_n ?? 1;
    const wr1 = Math.round((primaryDenial.with_wr ?? k1 / n1) * 100);
    const dropPp = Math.round((primaryDenial.wr_drop_when_denied ?? 0) * 100);
    const w90 = primaryDenial.wilson_90 ?? wilsonInterval90(k1, n1);
    const grade = gradeFromSample(n1);

    const l1 = Math.max(0, n1 - k1);
    const withoutPct =
      primaryDenial.without_wr !== undefined ? Math.round(primaryDenial.without_wr * 100) : null;
    const withoutN = primaryDenial.without_n ?? 0;

    // Preserve true pick-frequency order (#1 -> #3) including losing pivots (<50% WR)
    // so coaches see both dangerous backups (e.g. Sylas 4W-0L) and weak fallbacks (e.g. Cassiopeia 1W-2L).
    const rawFallbacks = (primaryDenial.when_burned_fallbacks ?? [])
      .filter((fb) => Boolean(fb.champion) && fb.games > 0)
      .slice(0, 3)
      .map((fb) => ({
        champion: fb.champion,
        games: fb.games,
        wins: fb.wins,
        wr: fb.wr,
        forChampion: primaryDenial.champion!,
        playerName: primaryDenial.player_name,
      }));
    const topFallback = rawFallbacks[0];
    const topFbLosses = topFallback ? Math.max(0, topFallback.games - topFallback.wins) : 0;
    const dangerBackup = rawFallbacks.find(
      (fb, idx) => idx > 0 && fb.games >= 3 && fb.wr >= 0.75
    );
    const dangerBackupLosses = dangerBackup ? Math.max(0, dangerBackup.games - dangerBackup.wins) : 0;
    const fallbackNote = topFallback
      ? dangerBackup
        ? ` When denied, ${primaryDenial.player_name} often pivots to ${topFallback.champion} (${topFallback.wins}W–${topFbLosses}L, ${Math.round(topFallback.wr * 100)}%) or ${dangerBackup.champion} (${dangerBackup.wins}W–${dangerBackupLosses}L, ${Math.round(dangerBackup.wr * 100)}% WR — prep an answer or 2nd ban).`
        : topFallback.wr >= 0.5
          ? ` When denied, ${primaryDenial.player_name} often pivots to ${topFallback.champion} (${topFallback.wins}W–${topFbLosses}L, ${Math.round(topFallback.wr * 100)}% WR).`
          : ` When denied, ${primaryDenial.player_name} drops onto ${topFallback.champion} (${topFallback.wins}W–${topFbLosses}L, ${Math.round(topFallback.wr * 100)}% WR).`
      : "";
    const primaryPres = model.champions[primaryDenial.champion]?.patch_presence ?? 0;
    const metaBridgeNote =
      primaryPres < 0.15
        ? ` (Off-meta target denial — prioritize active-patch OPs first on Turn 1 unless ${oppTeam.team_name} shows this look.)`
        : "";

    const withoutClause =
      dropPp >= 5 && withoutPct !== null && withoutN >= 3
        ? ` vs ${withoutPct}% team WR across ${withoutN} games without it`
        : "";

    const champs = [primaryDenial.champion];
    let headline: string;
    let detail: string;

    if (isContestedOnlyBan) {
      headline = `Contest ${primaryDenial.champion} on 1st Pick (ban on 2nd Pick vs ${primaryDenial.player_name})`;
      detail = `Shared #1 priority: ${primaryDenial.player_name} is ${k1}W–${l1}L (${wr1}% WR) on ${primaryDenial.champion}${withoutClause}, while ${ourTeam.team_name} also prioritizes it. Claim ${primaryDenial.champion} on 1st Pick (FP) or ban it when picking 2nd (SP).${fallbackNote}${metaBridgeNote}${crossEraTag(primaryDenial.player_name)}${n1 < 8 ? " (Low sample)" : ""}`;
    } else if (secondaryDenial && secondaryDenial.champion) {
      champs.push(secondaryDenial.champion);
      const k2 = secondaryDenial.with_k ?? 0;
      const n2 = secondaryDenial.with_n ?? 1;
      const l2 = Math.max(0, n2 - k2);
      const wr2 = Math.round((secondaryDenial.with_wr ?? k2 / n2) * 100);
      const r1 = fullRoleName(primaryDenial.role);
      const r2 = fullRoleName(secondaryDenial.role);

      headline = `Ban ${possessive(primaryDenial.player_name)} ${primaryDenial.champion} & ${possessive(secondaryDenial.player_name)} ${secondaryDenial.champion}`;
      detail = `${primaryDenial.player_name} is ${k1}W–${l1}L (${wr1}% WR) on ${primaryDenial.champion}${withoutClause}, and ${secondaryDenial.player_name} is ${k2}W–${l2}L (${wr2}%) on ${secondaryDenial.champion}. Removing both squeezes ${possessive(oppTeam.team_name)} ${r1}–${r2} comfort.${fallbackNote}${metaBridgeNote}${crossEraTag(primaryDenial.player_name)}${secondaryDenial.player_name !== primaryDenial.player_name ? crossEraTag(secondaryDenial.player_name) : ""}${n1 < 8 ? " (Low sample)" : ""}`;
    } else {
      headline = `Ban ${possessive(primaryDenial.player_name)} ${primaryDenial.champion} in Phase 1`;
      detail = `${primaryDenial.player_name} is ${k1}W–${l1}L (${wr1}% WR) on ${primaryDenial.champion}${withoutClause}.${fallbackNote}${metaBridgeNote}${crossEraTag(primaryDenial.player_name)}${n1 < 8 ? " (Low sample)" : ""}`;
    }

    const secondaryGroup: EvidenceSecondaryGroup | undefined =
      secondaryDenial && secondaryDenial.champion
        ? {
            title: `${possessive(secondaryDenial.player_name)} ${secondaryDenial.champion}`,
            champion: secondaryDenial.champion,
            receiptIds: secondaryDenial.receipt_ids ?? [],
            totalK: secondaryDenial.with_k ?? 0,
            totalN: secondaryDenial.with_n ?? 0,
            totalLabel: `${secondaryDenial.with_k ?? 0}W–${Math.max(0, (secondaryDenial.with_n ?? 0) - (secondaryDenial.with_k ?? 0))}L`,
          }
        : undefined;

    items.push({
      kind: "ban",
      tag: "BAN",
      headline,
      detail,
      champions: champs,
      ...(rawFallbacks.length > 0 ? { fallbacks: rawFallbacks } : {}),
      evidence: {
        k: k1,
        n: n1,
        wilson90: w90,
        grade,
        label: `${k1}W–${l1}L (${n1} games)`,
        teamId: oppTeam.team_id,
        teamName: oppTeam.team_name,
        champion: primaryDenial.champion,
        receiptIds: primaryDenial.receipt_ids ?? [],
        gameLog: oppTeam.game_log,
        secondaryGroup,
      },
      drillDown: {
        workspace: "scouting",
        subTab: "flow",
        champion: primaryDenial.champion,
        label: "See ban habits →",
      },
    });
  } else {
    // Fallback from active oppLineup pools or scenario champion_picks — strictly active starters & rawWr >= 0.50!
    // Never recommend target-banning a losing (<50% WR) or benched player's pick!
    const lineupPoolPicks = ROLES.flatMap((r) => {
      const pl = oppLineup[r];
      if (!pl) return [];
      return (pl.pool ?? [])
        .filter((p) => p.games >= 3 && p.raw_wr >= 0.5)
        .map((p) => ({
          player: pl.player_name,
          champion: p.champion,
          wins: p.wins,
          picks: p.games,
          wr: p.raw_wr,
          receipt_ids: p.receipt_ids ?? [],
        }));
    }).sort((a, b) => b.wins - a.wins || b.picks * b.wr - a.picks * a.wr);

    const scenarioFallbackPicks = [...(oppTeam.explorer.scenarios.all?.champion_picks ?? [])]
      .filter(
        (c) =>
          activeOppNames.has(c.player) &&
          c.picks > 0 &&
          c.wr >= 0.5 &&
          (c.wins >= 2 || c.picks >= 3)
      )
      .sort((a, b) => b.wins - a.wins || b.picks * b.wr - a.picks * a.wr);

    const cleanLineupPick = lineupPoolPicks.find((p) => !ourProtectedChamps.has(p.champion));
    const cleanScenarioPick = scenarioFallbackPicks.find((p) => !ourProtectedChamps.has(p.champion));
    const topPick = cleanLineupPick ?? cleanScenarioPick ?? lineupPoolPicks[0] ?? scenarioFallbackPicks[0];
    if (topPick) {
      const wr = Math.round(topPick.wr * 100);
      const isContestedFallback = ourProtectedChamps.has(topPick.champion);
      items.push({
        kind: "ban",
        tag: "BAN",
        headline: isContestedFallback
          ? `Contest ${topPick.champion} on 1st Pick (ban on 2nd Pick vs ${topPick.player})`
          : `Contest ${possessive(topPick.player)} ${topPick.champion} priority`,
        detail: isContestedFallback
          ? `Shared priority: ${oppTeam.team_name} is ${topPick.wins}/${topPick.picks} (${wr}%) with ${topPick.champion}, while ${ourTeam.team_name} also protects it. ${
              ourTeam.has_2026 === false && oppTeam.has_2026 === false
                ? "Claim on Blue (FP1) or ban on Red (R5)."
                : "Claim on 1st Pick or ban when picking 2nd."
            }${topPick.picks < 8 ? " (Low sample)" : ""}`
          : `${oppTeam.team_name} is ${topPick.wins}/${topPick.picks} (${wr}%) with ${topPick.champion}. Ban it in Phase 1 unless ${ourTeam.team_name} has a prepared lane answer.${topPick.picks < 8 ? " (Low sample)" : ""}`,
        champions: isContestedFallback ? [] : [topPick.champion],
        evidence: {
          k: topPick.wins,
          n: topPick.picks,
          wilson90: wilsonInterval90(topPick.wins, topPick.picks),
          grade: gradeFromSample(topPick.picks),
          label: `${topPick.wins}W–${Math.max(0, topPick.picks - topPick.wins)}L (${topPick.picks} games)`,
          teamId: oppTeam.team_id,
          teamName: oppTeam.team_name,
          champion: topPick.champion,
          receiptIds: topPick.receipt_ids ?? [],
          gameLog: oppTeam.game_log,
        },
        drillDown: {
          workspace: "scouting",
          subTab: "flow",
          champion: topPick.champion,
          label: "See ban habits →",
        },
      });
    } else {
      // Low-sample / winless opponent with no proven 2+ win signature pick -> default honestly to active patch OPs
      // Exclude our own protected / proven starter comfort picks so Prep Brief never contradicts Live Draft ban guard!
      const ourOwnComfortSet = new Set<string>();
      for (const p of ourTeam.protect_our_picks ?? []) {
        if (Object.values(ourLineup).some((pl) => pl?.player_name === p.player_name)) {
          ourOwnComfortSet.add(p.champion);
        }
      }
      for (const pl of Object.values(ourLineup)) {
        for (const pe of pl?.pool ?? []) {
          if ((pe.games >= 3 && pe.raw_wr >= 0.5) || (pe.games >= 6 && pe.raw_wr >= 0.4)) {
            ourOwnComfortSet.add(pe.champion);
          }
        }
      }
      const allPatchOps = Object.values(model.champions)
        .filter((cm) => cm.patch_presence >= 0.3)
        .sort((a, b) => b.patch_presence - a.patch_presence);
      const safePatchOps = allPatchOps.filter((cm) => !ourOwnComfortSet.has(cm.name));
      const patchOps = (safePatchOps.length >= 2 ? safePatchOps : allPatchOps).slice(0, 2);
      const totalN = Math.max(1, oppTeam.macro.games);
      const totalK = Math.min(totalN, Math.max(0, oppTeam.macro.wins));
      const opNames = patchOps.map((c) => c.name);
      const isSmallSample = oppTeam.macro.games < 8;
      items.push({
        kind: "ban",
        tag: "BAN",
        headline: isSmallSample
          ? `Default to active patch OPs vs ${oppTeam.team_name} (low sample)`
          : `Default to active patch OPs vs ${oppTeam.team_name}`,
        detail: `${oppTeam.team_name} has no proven winning signature pick (≥2 wins) in ${oppTeam.macro.games} official GRID games (${oppTeam.macro.wins}W–${Math.max(0, oppTeam.macro.games - oppTeam.macro.wins)}L). Default Phase-1 bans to top patch priorities${opNames.length > 0 ? ` (${opNames.join(" / ")})` : ""} or live Scrim Intel threats.`,
        champions: opNames,
        evidence: {
          k: totalK,
          n: totalN,
          wilson90: wilsonInterval90(totalK, totalN),
          grade: gradeFromSample(oppTeam.macro.games),
          label: isSmallSample
            ? `Low sample (${oppTeam.macro.games} games)`
            : `${oppTeam.macro.wins}W–${Math.max(0, oppTeam.macro.games - oppTeam.macro.wins)}L (${oppTeam.macro.games} games)`,
          teamId: oppTeam.team_id,
          teamName: oppTeam.team_name,
          champion: opNames[0],
          receiptIds: matchingGameLogIndices(oppTeam.game_log, () => true, 6),
          gameLog: oppTeam.game_log,
        },
        drillDown: {
          workspace: "scouting",
          subTab: "flow",
          label: "See ban habits →",
        },
      });
    }
  }

  // ── 2. PROTECT — Our most target-banned active starter WINNING pick (≥50% WR) ─
  // In self_scout mode, `oppTeam` is the team being scouted (us) and `ourTeam` is the attacking opponent:
  // surface `oppTeam`'s target-ban risk while STRICTLY excluding Card 1's banned champions (0/1,892 duplicates!).
  const card1BanChamps = new Set(items.find((i) => i.kind === "ban")?.champions ?? []);
  if (isSelfScout) {
    const oppProtectFiltered = (oppTeam.protect_our_picks ?? [])
      .map((p) => {
        const pl = oppLineup[p.role];
        const hit = pl?.pool.find((e) => e.champion === p.champion);
        return {
          ...p,
          player_name: pl?.player_name ?? p.player_name,
          player_games: hit?.games ?? p.player_games,
          player_wr: hit?.raw_wr ?? 0,
        };
      })
      .filter(
        (p) =>
          p.games_n >= 4 &&
          p.player_games >= 2 &&
          p.player_wr >= 0.5 &&
          !card1BanChamps.has(p.champion)
      )
      .sort((a, b) => b.ban_against_rate - a.ban_against_rate || b.excess_ban_rate - a.excess_ban_rate);

    const selfTopProtect = oppProtectFiltered[0];
    const selfSecondProtect = oppProtectFiltered.find((p) => p.champion !== selfTopProtect?.champion);

    if (selfTopProtect) {
      const ratePct = Math.round(selfTopProtect.ban_against_rate * 100);
      const excessPp = Math.round(selfTopProtect.excess_ban_rate * 100);
      const topWrPct = Math.round(selfTopProtect.player_wr * 100);
      const selfChamps = [selfTopProtect.champion];
      if (selfSecondProtect) selfChamps.push(selfSecondProtect.champion);
      const backupNote = selfSecondProtect
        ? ` ${possessive(selfSecondProtect.player_name)} ${selfSecondProtect.champion} (${Math.round(selfSecondProtect.ban_against_rate * 100)}%) is ${possessive(oppTeam.team_name)} secondary target-ban vulnerability.`
        : "";
      items.push({
        kind: "protect",
        tag: "TARGET-BAN RISK",
        headline: `${ourTeam.team_name} can target-ban ${possessive(selfTopProtect.player_name)} ${selfTopProtect.champion}`,
        detail: `Across all opponents, teams target-ban ${selfTopProtect.champion} vs ${oppTeam.team_name} in ${ratePct}% of games (${selfTopProtect.banned_against_k} of ${selfTopProtect.games_n} games, +${excessPp}% above global meta; ${selfTopProtect.player_name} ${topWrPct}% WR). Phase-1 target bans force ${oppTeam.team_name} onto secondary comfort or a 1st-Pick tax.${backupNote}`,
        champions: selfChamps,
        evidence: {
          k: selfTopProtect.banned_against_k,
          n: selfTopProtect.games_n,
          wilson90:
            selfTopProtect.wilson_90 ??
            wilsonInterval90(selfTopProtect.banned_against_k, selfTopProtect.games_n),
          grade: gradeFromSample(selfTopProtect.games_n),
          label: `Banned ${selfTopProtect.banned_against_k} of ${selfTopProtect.games_n} games`,
          teamId: oppTeam.team_id,
          teamName: oppTeam.team_name,
          champion: selfTopProtect.champion,
          receiptIds: selfTopProtect.receipt_ids ?? [],
          gameLog: oppTeam.game_log,
        },
        drillDown: {
          workspace: "scouting",
          subTab: "overview",
          champion: selfTopProtect.champion,
          label: "See protection plan →",
        },
      });
    } else {
      const altSelfAnchor = ROLES.flatMap((r) => {
        const pl = oppLineup[r];
        if (!pl) return [];
        return (pl.pool ?? [])
          .filter((e) => e.games >= 2 && e.raw_wr >= 0.5 && !card1BanChamps.has(e.champion))
          .map((entry) => ({ pl, entry }));
      }).sort((a, b) => b.entry.games * b.entry.raw_wr - a.entry.games * a.entry.raw_wr)[0];

      if (altSelfAnchor) {
        const { pl, entry } = altSelfAnchor;
        items.push({
          kind: "protect",
          tag: "TARGET-BAN RISK",
          headline: `${ourTeam.team_name} can target-ban ${possessive(pl.player_name)} ${entry.champion}`,
          detail: `${pl.player_name} is ${entry.wins}/${entry.games} (${Math.round(entry.raw_wr * 100)}%) on ${entry.champion} — ${possessive(oppTeam.team_name)} cleanest secondary winning anchor after primary Phase-1 bans.${entry.games < 8 ? " (Low sample)" : ""}`,
          champions: [entry.champion],
          evidence: {
            k: entry.wins,
            n: entry.games,
            wilson90: entry.wilson_90 ?? wilsonInterval90(entry.wins, entry.games),
            grade: gradeFromSample(entry.games),
            label: `${entry.wins}W–${Math.max(0, entry.games - entry.wins)}L (${entry.games} games)`,
            teamId: oppTeam.team_id,
            teamName: oppTeam.team_name,
            champion: entry.champion,
            receiptIds: entry.receipt_ids ?? [],
            gameLog: oppTeam.game_log,
          },
          drillDown: {
            workspace: "scouting",
            subTab: "roster",
            champion: entry.champion,
            label: "See roster pools →",
          },
        });
      } else {
        const oppN = Math.max(1, oppTeam.macro.games);
        const oppK = Math.min(oppN, Math.max(0, oppTeam.macro.wins));
        items.push({
          kind: "protect",
          tag: "TARGET-BAN RISK",
          headline: `Low target-ban concentration on ${oppTeam.team_name}`,
          detail: `${oppTeam.team_name} has no other 2+ game starter pick at ≥50% WR outside primary ban threats (${oppTeam.macro.wins}W–${Math.max(0, oppTeam.macro.games - oppTeam.macro.wins)}L across ${oppTeam.macro.games} official GRID games), so ${ourTeam.team_name} can ban general patch OPs rather than pinch-banning one comfort pick.`,
          champions: [],
          evidence: {
            k: oppK,
            n: oppN,
            wilson90: wilsonInterval90(oppK, oppN),
            grade: gradeFromSample(oppTeam.macro.games),
            label:
              oppTeam.macro.games < 8
                ? `Low sample (${oppTeam.macro.games} games)`
                : `${oppTeam.macro.wins}W–${Math.max(0, oppTeam.macro.games - oppTeam.macro.wins)}L (${oppTeam.macro.games} games)`,
            teamId: oppTeam.team_id,
            teamName: oppTeam.team_name,
            receiptIds: matchingGameLogIndices(oppTeam.game_log, () => true, 6),
            gameLog: oppTeam.game_log,
          },
          drillDown: {
            workspace: "scouting",
            subTab: "roster",
            label: "See roster pools →",
          },
        });
      }
    }
  } else {
  const nonBannedProtects = isContestedOnlyBan
    ? protectCandidates.filter((p) => p.champion !== primaryDenial?.champion)
    : protectCandidates.filter((p) => !card1BanChamps.has(p.champion));
  const effectiveTopProtect = nonBannedProtects[0] ?? (isContestedOnlyBan ? secondProtect : undefined);
  const effectiveSecondProtect = nonBannedProtects.find(
    (p) => p.champion !== effectiveTopProtect?.champion
  );

  if (effectiveTopProtect) {
    const ratePct = Math.round(effectiveTopProtect.ban_against_rate * 100);
    const excessPp = Math.round(effectiveTopProtect.excess_ban_rate * 100);
    const protectChamps = [effectiveTopProtect.champion];
    if (effectiveSecondProtect) protectChamps.push(effectiveSecondProtect.champion);

    const secondNote = effectiveSecondProtect
      ? ` ${possessive(effectiveSecondProtect.player_name)} ${effectiveSecondProtect.champion} (${Math.round(effectiveSecondProtect.ban_against_rate * 100)}%) is ${possessive(ourTeam.team_name)} backup protection priority.`
      : "";

    const contestedNote =
      !isContestedOnlyBan &&
      contestedPrimaryThreat &&
      contestedPrimaryThreat.champion &&
      protectChamps.includes(contestedPrimaryThreat.champion)
        ? ` Contested priority: ${possessive(oppTeam.team_name)} ${contestedPrimaryThreat.player_name} is also ${contestedPrimaryThreat.with_k ?? 0}W–${Math.max(0, (contestedPrimaryThreat.with_n ?? 0) - (contestedPrimaryThreat.with_k ?? 0))}L (${Math.round((contestedPrimaryThreat.with_wr ?? 0) * 100)}%) on ${contestedPrimaryThreat.champion} — ${
            ourTeam.has_2026 === false && oppTeam.has_2026 === false
              ? "claim on Blue (FP1) or ban on Red (R5)."
              : "claim on 1st Pick (FP) or ban on 2nd Pick (SP)."
          }`
        : "";

    const topWrPct = Math.round(effectiveTopProtect.player_wr * 100);
    items.push({
      kind: "protect",
      tag: "PROTECT",
      headline: `Protect ${possessive(effectiveTopProtect.player_name)} ${effectiveTopProtect.champion} early`,
      detail: `Across all opponents, teams target-ban ${effectiveTopProtect.champion} in ${ratePct}% of games (${effectiveTopProtect.banned_against_k} of ${effectiveTopProtect.games_n} games, +${excessPp}% above global meta; ${effectiveTopProtect.player_name} ${topWrPct}% WR). Take it on 1st Pick or lock it early if left open.${contestedNote}${secondNote}`,
      champions: protectChamps,
      evidence: {
        k: effectiveTopProtect.banned_against_k,
        n: effectiveTopProtect.games_n,
        wilson90:
          effectiveTopProtect.wilson_90 ??
          wilsonInterval90(effectiveTopProtect.banned_against_k, effectiveTopProtect.games_n),
        grade: gradeFromSample(effectiveTopProtect.games_n),
        label: `Banned ${effectiveTopProtect.banned_against_k} of ${effectiveTopProtect.games_n} games`,
        teamId: ourTeam.team_id,
        teamName: ourTeam.team_name,
        champion: effectiveTopProtect.champion,
        receiptIds: effectiveTopProtect.receipt_ids ?? [],
        gameLog: ourTeam.game_log,
      },
      drillDown: {
        workspace: "scouting",
        subTab: "overview",
        champion: effectiveTopProtect.champion,
        label: "See protection plan →",
      },
    });
  } else {
    // Never recommend "protecting" a sub-50% WR losing pick in Phase 1!
    const bestStarterPick = fallbackBestStarterPick;

    if (bestStarterPick) {
      const { pl, entry } = bestStarterPick;
      items.push({
        kind: "protect",
        tag: "PROTECT",
        headline: `Anchor early draft around ${possessive(pl.player_name)} ${entry.champion}`,
        detail: `${pl.player_name} is ${entry.wins}/${entry.games} (${Math.round(entry.raw_wr * 100)}%) on ${entry.champion} — ${possessive(ourTeam.team_name)} cleanest winning comfort anchor in Phase 1.${entry.games < 8 ? " (Low sample)" : ""}`,
        champions: [entry.champion],
        evidence: {
          k: entry.wins,
          n: entry.games,
          wilson90: entry.wilson_90 ?? wilsonInterval90(entry.wins, entry.games),
          grade: gradeFromSample(entry.games),
          label: `${entry.wins}W–${Math.max(0, entry.games - entry.wins)}L (${entry.games} games)`,
          teamId: ourTeam.team_id,
          teamName: ourTeam.team_name,
          champion: entry.champion,
          receiptIds: entry.receipt_ids ?? [],
          gameLog: ourTeam.game_log,
        },
        drillDown: {
          workspace: "scouting",
          subTab: "roster",
          champion: entry.champion,
          label: "See roster pools →",
        },
      });
    } else {
      const starterLosingChamps = new Set(
        Object.values(ourLineup)
          .flatMap((pl) => pl.pool)
          .filter((entry) => entry.games > 0 && entry.raw_wr < 0.5)
          .map((entry) => entry.champion)
      );
      const patchPool = Object.values(model.champions)
        .filter((cm) => cm.patch_presence >= 0.25 && cm.blind_safety >= 0.52)
        .sort((a, b) => b.patch_presence - a.patch_presence);
      const alreadyBanned = new Set(items.find((i) => i.kind === "ban")?.champions ?? []);
      const cleanPatchAnchors = patchPool.filter(
        (cm) => !starterLosingChamps.has(cm.name) && !alreadyBanned.has(cm.name)
      );
      const patchAnchors = (cleanPatchAnchors.length >= 2 ? cleanPatchAnchors : patchPool)
        .slice(0, 2)
        .map((cm) => cm.name);
      const ourN = Math.max(1, ourTeam.macro.games);
      const ourK = Math.min(ourN, Math.max(0, ourTeam.macro.wins));
      items.push({
        kind: "protect",
        tag: "PROTECT",
        headline: `No target-ban liability on ${ourTeam.team_name} — claim S-tier patch priority`,
        detail: `${ourTeam.team_name} has no 2+ game starter pick at ≥50% WR in ${ourTeam.macro.games} official GRID games (${ourTeam.macro.wins}W–${Math.max(0, ourTeam.macro.games - ourTeam.macro.wins)}L), so do not burn 1st Pick protecting a losing comfort pick. Anchor Phase 1 on safe patch staples${patchAnchors.length > 0 ? ` (${patchAnchors.join(" / ")})` : ""}.`,
        champions: patchAnchors,
        evidence: {
          k: ourK,
          n: ourN,
          wilson90: wilsonInterval90(ourK, ourN),
          grade: gradeFromSample(ourTeam.macro.games),
          label:
            ourTeam.macro.games < 8
              ? `Low sample (${ourTeam.macro.games} games)`
              : `${ourTeam.macro.wins}W–${Math.max(0, ourTeam.macro.games - ourTeam.macro.wins)}L (${ourTeam.macro.games} games)`,
          teamId: ourTeam.team_id,
          teamName: ourTeam.team_name,
          champion: patchAnchors[0],
          receiptIds: matchingGameLogIndices(ourTeam.game_log, () => true, 6),
          gameLog: ourTeam.game_log,
        },
        drillDown: {
          workspace: "scouting",
          subTab: "roster",
          label: "See roster pools →",
        },
      });
    }
  }
  }

  // ── 3. SIDE / ORDER — 2026 First Selection Matrix ──────────────────────────
  const mat = oppTeam.explorer.side_order_matrix;
  const fs = oppTeam.coach_dna.first_selection_2026;
  const cells = (["red_fp", "blue_fp", "red_sp", "blue_sp"] as const)
    .map((key) => ({ key, ...mat[key] }))
    .filter((c) => c.games > 0);

  if (cells.length > 0) {
    const redFp = mat.red_fp;
    const highVolCells = cells.filter((c) => c.games >= 6);
    const pool = highVolCells.length > 0 ? highVolCells : cells;

    const highlightRedFp =
      redFp.games >= 6 &&
      redFp.wr >= 0.6 &&
      ((fs.red_side_first_pick_rate ?? 0) >= 0.45 || redFp.wr >= mat.blue_sp.wr + 0.05);

    const bestCell = highlightRedFp
      ? { key: "red_fp" as const, ...redFp }
      : [...pool].sort((a, b) => b.wr - a.wr || b.games - a.games)[0];

    const weakestCell = [...pool]
      .filter((c) => c.key !== bestCell.key)
      .sort((a, b) => a.wr - b.wr || b.games - a.games)[0];

    const bestPct = Math.round(bestCell.wr * 100);
    const bestLosses = bestCell.games - bestCell.wins;
    const bestLabel = sideOrderLabel(bestCell.key);

    const sideChar: "B" | "R" = bestCell.key.startsWith("blue") ? "B" : "R";
    const fpBit: 0 | 1 = bestCell.key.endsWith("fp") ? 1 : 0;
    const receipts = matchingGameLogIndices(
      oppTeam.game_log,
      (row) => row[3] === sideChar && row[4] === fpBit,
      10
    );

    const postLossNote =
      fs.post_loss_opportunities >= 4 && fs.retained_first_pick_rate !== null
        ? ` After a loss, ${oppTeam.team_name} takes 1st Pick ${Math.round(fs.retained_first_pick_rate * 100)}% of the time.`
        : "";

    const isPure2025Era = ourTeam.has_2026 === false && oppTeam.has_2026 === false;
    if (isPure2025Era) {
      const sumSide = (m: typeof mat, side: "blue" | "red") => {
        const a = side === "blue" ? m.blue_fp : m.red_fp;
        const b = side === "blue" ? m.blue_sp : m.red_sp;
        const games = (a?.games ?? 0) + (b?.games ?? 0);
        const wins = (a?.wins ?? 0) + (b?.wins ?? 0);
        return { games, wins, losses: games - wins, pct: games > 0 ? Math.round((wins / games) * 100) : 50 };
      };
      const oppBlue = sumSide(mat, "blue");
      const oppRed = sumSide(mat, "red");
      const ourMat = ourTeam.explorer.side_order_matrix;
      const ourBlue = sumSide(ourMat, "blue");
      const ourRed = sumSide(ourMat, "red");
      const oppStrongerBlue = oppBlue.pct >= oppRed.pct;
      const ourPrefersRed = ourRed.pct >= ourBlue.pct + 5 && !oppStrongerBlue;
      const callSide = ourPrefersRed ? "Red Side (R5 Counter)" : "Blue Side (FP1)";
      const oppStrongLabel = oppStrongerBlue ? "Blue Side (FP1)" : "Red Side (R5)";
      const oppStrongRec = oppStrongerBlue ? oppBlue : oppRed;
      const oppWeakLabel = oppStrongerBlue ? "Red Side (R5)" : "Blue Side (FP1)";
      const oppWeakRec = oppStrongerBlue ? oppRed : oppBlue;
      const receipts2025 = matchingGameLogIndices(
        oppTeam.game_log,
        (row) => row[3] === (oppStrongerBlue ? "B" : "R"),
        10
      );

      items.push({
        kind: "side",
        tag: "SIDE / ORDER",
        headline: oppStrongRec.pct >= 50
          ? `Deny ${oppTeam.team_name} ${oppStrongLabel} → Claim ${callSide}`
          : `Claim ${callSide} vs ${oppTeam.team_name} (2025 Era)`,
        detail: `${oppTeam.team_name} is ${oppStrongRec.wins}–${oppStrongRec.losses} (${oppStrongRec.pct}%) on ${oppStrongLabel} vs ${oppWeakRec.wins}–${oppWeakRec.losses} (${oppWeakRec.pct}%) on ${oppWeakLabel} in 2025 splits. 2025 Era Ruleset (Blue = 1st Pick): ${ourTeam.team_name} sits at ${ourBlue.pct}% Blue (${ourBlue.wins}–${ourBlue.losses}) vs ${ourRed.pct}% Red (${ourRed.wins}–${ourRed.losses}) — claim ${callSide} when holding side selection.`,
        champions: [],
        evidence: {
          k: oppStrongRec.wins,
          n: oppStrongRec.games,
          wilson90: wilsonInterval90(oppStrongRec.wins, oppStrongRec.games),
          grade: gradeFromSample(oppStrongRec.games),
          label: `${oppStrongRec.wins}W–${oppStrongRec.losses}L (${oppStrongRec.pct}%)`,
          teamId: oppTeam.team_id,
          teamName: oppTeam.team_name,
          receiptIds: receipts2025,
          gameLog: oppTeam.game_log,
        },
        drillDown: {
          workspace: "scouting",
          subTab: "flow",
          scenario: scenarioForSideKey(oppStrongerBlue ? "blue_fp" : "red_sp"),
          label: "See side matrix →",
        },
      });
    } else {
    const oppHasDangerousSide = bestCell.wr >= 0.5 && bestCell.wins > 0;
    // Align Prep Brief directly with the exact symmetric 2026 RoFS 2-Stage Minimax solver
    // so Prep Brief, Stage Whiteboard, Scouting RoFS Minimax, and Live Draft NEVER contradict!
    const rofsSolution = solve2026RoFsMinimax({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      gameNumber: 1,
      selector: "us",
      model,
      locale,
    });
    const rec = rofsSolution.recommended;
    const recFloorPct = (rec.ourMinimaxProb * 100).toFixed(1);
    const denialMatchesMinimax =
      (bestCell.key === "blue_fp" && (rec.choiceId === "blue_map" || rec.choiceId === "first_pick")) ||
      (bestCell.key === "red_fp" && (rec.choiceId === "red_map" || rec.choiceId === "first_pick")) ||
      (bestCell.key === "blue_sp" && (rec.choiceId === "blue_map" || rec.choiceId === "second_pick")) ||
      (bestCell.key === "red_sp" && (rec.choiceId === "red_map" || rec.choiceId === "second_pick"));

    const counterOppRec = rec.oppEmpiricalRecord;
    const flatOppRec = counterOppRec ? counterOppRec.replace(/\s*\(([^)]+)\)/, ", $1") : "";
    const cleanOppCounter = rec.oppCounterLabel
      .replace(/[()]/g, "")
      .replace(/\bOpp\b/g, oppTeam.team_name)
      .trim();
    const counterSplitNote =
      flatOppRec && flatOppRec !== "0g" && flatOppRec !== "0 games"
        ? `${cleanOppCounter} — ${oppTeam.team_name} ${flatOppRec}`
        : cleanOppCounter;

    const floorOwnerLabel = isSelfScout
      ? `${possessive(ourTeam.team_name)} ${recFloorPct}% floor`
      : `${recFloorPct}% floor`;
    const edgeOwnerLabel = isSelfScout
      ? `${possessive(ourTeam.team_name)} strongest side/order edge`
      : "our strongest side/order edge";
    const minimaxDirective = !oppHasDangerousSide
      ? `Minimax optimal Stage-1 call is "${rec.choiceLabel}" (${floorOwnerLabel} → ${rec.resultingCellLabel}; ${counterSplitNote}) to lock in ${edgeOwnerLabel}.`
      : denialMatchesMinimax
        ? `${rec.choiceLabel} (Minimax optimal, ${floorOwnerLabel}) — denying ${possessive(oppTeam.team_name)} ${bestLabel} split.`
        : `Minimax optimal Stage-1 call is "${rec.choiceLabel}" (${floorOwnerLabel} → ${rec.resultingCellLabel}; worst-case ${counterSplitNote}) while respecting ${possessive(oppTeam.team_name)} ${bestLabel} split.`;

    const weakNote =
      weakestCell && weakestCell.games >= 5 && weakestCell.wr <= bestCell.wr - 0.04
        ? ` ${possessive(oppTeam.team_name)} softest split is ${sideOrderLabel(weakestCell.key)} (${Math.round(weakestCell.wr * 100)}%, ${weakestCell.wins}–${weakestCell.games - weakestCell.wins}).`
        : "";

    const headline =
      oppHasDangerousSide && denialMatchesMinimax
        ? `Deny ${oppTeam.team_name} ${bestLabel} → ${rec.choiceLabel}`
        : oppHasDangerousSide
          ? `${rec.choiceLabel} vs ${oppTeam.team_name} (Watch ${bestLabel})`
          : `${rec.choiceLabel} vs ${oppTeam.team_name}`;

    const detail = oppHasDangerousSide
      ? `${oppTeam.team_name} is ${bestCell.wins}–${bestLosses} (${bestPct}%) on ${bestLabel}.${postLossNote} ${minimaxDirective}${weakNote}${bestCell.games < 8 ? " (Low sample)" : ""}`
      : `${oppTeam.team_name} struggles across every side/order split (peak ${bestPct}%, ${bestCell.wins}–${bestLosses} on ${bestLabel}).${postLossNote} ${minimaxDirective}${weakNote}${bestCell.games < 8 ? " (Low sample)" : ""}`;

    items.push({
      kind: "side",
      tag: "SIDE / ORDER",
      headline,
      detail,
      champions: [],
      evidence: {
        k: bestCell.wins,
        n: bestCell.games,
        wilson90: wilsonInterval90(bestCell.wins, bestCell.games),
        grade: gradeFromSample(bestCell.games),
        label: `${bestCell.wins}W–${bestLosses}L (${bestPct}%)`,
        teamId: oppTeam.team_id,
        teamName: oppTeam.team_name,
        receiptIds: receipts,
        gameLog: oppTeam.game_log,
      },
      drillDown: {
        workspace: "scouting",
        subTab: "flow",
        scenario: scenarioForSideKey(bestCell.key),
        label: "See side matrix →",
      },
    });
    }
  }

  // ── 4. MACRO — Early-game jungle start & first gank lane ───────────────────
  const jgStart = oppTeam.macro.jungle_start_top;
  const ganks = oppTeam.macro.first_gank_shares;
  const gankN = oppTeam.macro.first_gank_n;
  const junglerName = oppLineup.jungle?.player_name ?? `${possessive(oppTeam.team_name)} jungler`;

  if (jgStart && jgStart.n > 0) {
    const topRate = jgStart.rate;
    const isEvenSplit = topRate >= 0.43 && topRate <= 0.57;
    const startsTop = topRate >= 0.5;
    const startK = startsTop ? jgStart.k : jgStart.n - jgStart.k;
    const startPct = Math.round((startK / jgStart.n) * 100);
    const splitLabel = `${startPct}/${100 - startPct}`;
    const startWilson = startsTop
      ? jgStart.wilson_90
      : wilsonInterval90(startK, jgStart.n);

    const gankPairs: Array<["top" | "mid" | "bot", number]> = [
      ["top", ganks.top],
      ["mid", ganks.mid],
      ["bot", ganks.bot],
    ];
    gankPairs.sort((a, b) => b[1] - a[1]);
    const [topGankLane, topGankShare] = gankPairs[0];
    const gankPct = Math.round(topGankShare * 100);
    const gankLaneText = lanePlainName(topGankLane);

    const recentReceipts = matchingGameLogIndices(oppTeam.game_log, () => true, 10);
    const grubsTime = oppTeam.has_2026 !== false ? "8:00" : "6:00/8:00";
    const wardDeadline =
      oppTeam.has_2026 !== false
        ? topGankLane === "mid"
          ? "2:25"
          : "2:35"
        : topGankLane === "mid"
          ? "3:00"
          : "3:15";

    const sideSplit = detectJungleSideSplitParadox(oppTeam);

    let headline: string;
    let detail: string;

    if (sideSplit) {
      const { blueTopPct, blueBotPct, redTopPct, blueN, redN } = sideSplit;
      const isRedBuffBothSides = sideSplit.blueTopRate <= 0.35 && sideSplit.redTopRate >= 0.65;
      const flipsDominantQuadrant =
        (sideSplit.blueTopRate < 0.5 && sideSplit.redTopRate >= 0.5) ||
        (sideSplit.blueTopRate >= 0.5 && sideSplit.redTopRate < 0.5);
      const bothFavorTop = sideSplit.blueTopRate >= 0.55 && sideSplit.redTopRate >= 0.55;
      const bothFavorBot = sideSplit.blueTopRate <= 0.45 && sideSplit.redTopRate <= 0.45;

      headline = isRedBuffBothSides
        ? `${junglerName} starts Red Buff on both sides (${blueBotPct}% Bot on Blue · ${redTopPct}% Top on Red)`
        : flipsDominantQuadrant
          ? `${junglerName} switches Lv1 start by side (${blueTopPct}% Top on Blue · ${redTopPct}% Top on Red)`
          : bothFavorTop
            ? `${junglerName} starts Top on both sides (${blueTopPct}% Top on Blue · ${redTopPct}% Top on Red)`
            : bothFavorBot
              ? `${junglerName} starts Bot on both sides (${blueBotPct}% Bot on Blue · ${100 - redTopPct}% Bot on Red)`
              : `${junglerName} shifts Lv1 start rate by side (${blueTopPct}% Top on Blue · ${redTopPct}% Top on Red)`;

      const gankTail =
        gankN >= 5
          ? `; first gank leans ${gankLaneText} (${gankPct}%, n=${gankN}).`
          : `. Early ${grubsTime} Voidgrubs control sits at ${Math.round(oppTeam.macro.first_grubs.rate * 100)}%.`;

      detail = `Side-dependent Lv1 pathing: ${junglerName} starts Top ${blueTopPct}% (${blueBotPct}% Bot) on Blue side (n=${blueN}) vs ${redTopPct}% Top on Red side (n=${redN})${gankTail}`;
    } else {
      headline = isEvenSplit
        ? gankN >= 5
          ? `Scout ${junglerName} Lv1 — splits starts ${splitLabel}, ${gankPct}% first gank ${gankLaneText}`
          : `Scout ${junglerName} Lv1 — splits top/bot starts ${splitLabel}`
        : gankN >= 5
          ? `Track ${junglerName} ${startsTop ? "top-start" : "bot-start"} into ${gankLaneText} (${gankPct}%)`
          : `${junglerName} starts ${startsTop ? "top-side" : "bot-side"} camps ${startPct}% of games`;

      detail = isEvenSplit
        ? gankN >= 5
          ? `${junglerName} splits top/bot camp starts evenly (${startK}/${jgStart.n}, ${startPct}%), so early ward tracking is essential; first gank leans ${gankLaneText} (${gankPct}%, n=${gankN}).`
          : `${junglerName} splits top/bot camp starts evenly (${startK}/${jgStart.n}, ${startPct}%), so early ward tracking is essential. Early ${grubsTime} Voidgrubs control sits at ${Math.round(oppTeam.macro.first_grubs.rate * 100)}%.`
        : gankN >= 5
          ? `${junglerName} opens ${startsTop ? "top" : "bot"} camps in ${startPct}% of games (${startK}/${jgStart.n}) and hits ${gankLaneText} on ${gankPct}% of first ganks (n=${gankN}). Have river vision set on ${gankLaneText} before ${wardDeadline}.`
          : `${junglerName} starts ${startsTop ? "top" : "bot"} camps ${startPct}% of the time (${startK}/${jgStart.n}). Early ${grubsTime} Voidgrubs control sits at ${Math.round(oppTeam.macro.first_grubs.rate * 100)}%.`;
    }

    items.push({
      kind: "macro",
      tag: "EARLY GAME",
      headline,
      detail,
      champions: oppLineup.jungle?.pool?.[0]?.champion ? [oppLineup.jungle.pool[0].champion] : [],
      evidence: {
        k: startK,
        n: jgStart.n,
        wilson90: startWilson,
        grade: gradeFromSample(jgStart.n),
        label: `${startsTop ? "Top" : "Bot"} start: ${startK} of ${jgStart.n} games`,
        teamId: oppTeam.team_id,
        teamName: oppTeam.team_name,
        receiptIds: recentReceipts,
        gameLog: oppTeam.game_log,
      },
      drillDown: {
        workspace: "scouting",
        subTab: "macro",
        label: "2D Rift Macro Map →",
      },
    });
  }

  // ── 5. FEARLESS / SINGLE-GAME FOCUS — Format-Matched Bo1 / Bo3 / Bo5 ────────
  const effectiveSeriesFormat = matchFormat === "bo3" ? "bo3" : "bo5";
  const expectedPlanLen = matchFormat === "bo3" ? 3 : 5;
  const effectivePlans =
    bo5Plans && bo5Plans.length === expectedPlanLen
      ? bo5Plans
      : autoFillBo5Series(
          "comfort_first",
          ourTeam,
          oppTeam,
          model,
          ourLineup,
          oppLineup,
          effectiveSeriesFormat
        );
  const oppCliffs = withPlayerData(computeFearlessRoleCliff(oppLineup, effectivePlans), oppLineup);
  const ourCliffs = withPlayerData(computeFearlessRoleCliff(ourLineup, effectivePlans), ourLineup);
  // Team-wide pool totals only compare when every starter on both sides has data.
  const fullPoolData = oppCliffs.length === ROLES.length && ourCliffs.length === ROLES.length;

  const qualifiedCliffs = oppCliffs.filter((c) => c.playerGames >= 10);
  const cliffPool = qualifiedCliffs.length > 0 ? qualifiedCliffs : oppCliffs;
  const tightest = [...cliffPool].sort((a, b) => {
    const targetIdx = matchFormat === "bo3" ? 2 : 3;
    const remA = a.byGameRemaining[targetIdx] ?? a.totalComfort;
    const remB = b.byGameRemaining[targetIdx] ?? b.totalComfort;
    if (a.totalComfort !== b.totalComfort) return a.totalComfort - b.totalComfort;
    if (remA !== remB) return remA - remB;
    return (a.byGameRemaining[effectivePlans.length - 1] ?? 0) - (b.byGameRemaining[effectivePlans.length - 1] ?? 0);
  })[0];

  if (matchFormat === "bo1") {
    // Bo1 Single-Game Focus: zero Hard Fearless carryover — focus on single-game comfort & target-ban priority
    const topSingleGameThreat = [...oppCliffs]
      .sort((a, b) => a.totalComfort - b.totalComfort || b.playerGames - a.playerGames)[0] ?? tightest;
    const threatRole = topSingleGameThreat ? roleLabel(topSingleGameThreat.role, locale) : "MID";
    const threatName = topSingleGameThreat?.playerName ?? oppTeam.team_name;
    const threatChamps = topSingleGameThreat?.topChamps.slice(0, 2) ?? [];
    const threatN = Math.max(1, topSingleGameThreat?.playerGames ?? oppTeam.macro.games);
    const threatK = Math.min(threatN, Math.max(0, topSingleGameThreat?.playerWins ?? oppTeam.macro.wins));
    items.push({
      kind: "fearless",
      tag: "SINGLE GAME",
      headline: `Bo1 Stage Draft Focus — single-game comfort & target-ban priority`,
      detail: isSelfScout
        ? `All ${Object.keys(model.champions).length} champions are open with zero Fearless carryover. ${ourTeam.team_name} can target Phase-1 bans at ${threatName} (${threatRole}${threatChamps.length > 0 ? `: ${threatChamps.join(" / ")}` : ""}) and anchor ${possessive(ourTeam.team_name)} best Game 1 win condition with Phase-2 counter leverage against ${oppTeam.team_name}.`
        : `All ${Object.keys(model.champions).length} champions are open with zero Fearless carryover. Focus Phase-1 target bans on ${threatName} (${threatRole}${threatChamps.length > 0 ? `: ${threatChamps.join(" / ")}` : ""}) and anchor ${possessive(ourTeam.team_name)} best Game 1 win condition with Phase-2 counter leverage against ${oppTeam.team_name}.`,
      champions: threatChamps,
      evidence: {
        k: threatK,
        n: threatN,
        grade: gradeFromSample(threatN),
        label: `Single-game priority (${threatN} stage games)`,
        teamId: oppTeam.team_id,
        teamName: oppTeam.team_name,
        champion: threatChamps[0],
        receiptIds: topSingleGameThreat?.receiptIds ?? matchingGameLogIndices(oppTeam.game_log, () => true, 6),
        gameLog: oppTeam.game_log,
      },
      drillDown: {
        workspace: "draft",
        label: "Launch Live Bo1 Draft →",
      },
    });
  } else if (tightest) {
    const isBo3Format = matchFormat === "bo3";
    const roleName = roleLabel(tightest.role, locale);
    const isLowSampleRoster =
      (oppTeam.macro.games < 10 && tightest.totalComfort === 0) ||
      (tightest.playerGames < 10 && tightest.totalComfort <= 1);

    if (isLowSampleRoster) {
      const teamGamesN = Math.max(1, oppTeam.macro.games);
      const playerGamesK = Math.min(teamGamesN, Math.max(0, tightest.playerGames));
      const isStarterSubSample = oppTeam.macro.games >= 10 && tightest.playerGames < 10;
      items.push({
        kind: "fearless",
        tag: "FEARLESS",
        headline: isStarterSubSample
          ? `Limited stage tape on ${tightest.playerName} (${roleName}, ${tightest.playerGames} ${tightest.playerGames === 1 ? "game" : "games"}) — probe pool`
          : `Low sample (${oppTeam.macro.games} games total) — scout ${possessive(oppTeam.team_name)} Fearless depth`,
        detail: isStarterSubSample
          ? `${tightest.playerName} has only ${tightest.playerGames} official GRID ${tightest.playerGames === 1 ? "game" : "games"} (${tightest.playedDistinct} distinct picks) in ${roleName}, so 3+ game comfort thresholds are a sample-size artifact rather than a proven pool cliff. Check Scrim Intel / SoloQ pools before committing bans.`
          : `${oppTeam.team_name} has only ${oppTeam.macro.games} official GRID games recorded (${tightest.playerName} has ${tightest.playerGames} ${tightest.playerGames === 1 ? "game" : "games"} / ${tightest.playedDistinct} distinct picks in ${roleName}), so 3+ game comfort thresholds are not populated yet. Check Scrim Intel / SoloQ pools before committing to an early Fearless pinch.`,
        champions: tightest.topChamps.slice(0, 2),
        evidence: {
          k: playerGamesK,
          n: teamGamesN,
          grade: "low_sample",
          label: isStarterSubSample
            ? `Low sample — ${tightest.playerGames} ${tightest.playerGames === 1 ? "game" : "games"}`
            : `Low sample — ${oppTeam.macro.games} games total`,
          teamId: oppTeam.team_id,
          teamName: oppTeam.team_name,
          champion: tightest.topChamps[0],
          receiptIds: tightest.receiptIds,
          gameLog: oppTeam.game_log,
        },
        drillDown: {
          workspace: isBo3Format ? "bo3" : "plan",
          role: tightest.role,
          label: isBo3Format ? "Open Bo3 plan →" : "Open series plan →",
        },
      });
    } else {
      const ourSameRole = ourCliffs.find((c) => c.role === tightest.role);
      const ourTotalComfort = ourCliffs.reduce((sum, c) => sum + c.totalComfort, 0);
      const oppTotalComfort = oppCliffs.reduce((sum, c) => sum + c.totalComfort, 0);
      const ourNarrowest = [...ourCliffs].sort((a, b) => a.totalComfort - b.totalComfort)[0];

      const remG3 = tightest.byGameRemaining[2] ?? tightest.totalComfort;
      const remG4 = tightest.byGameRemaining[3] ?? remG3;
      const remG5 = tightest.byGameRemaining[4] ?? remG3;
      const hitGame = isBo3Format
        ? Math.min(3, Math.max(2, tightest.cliffGame ?? 3))
        : Math.max(2, tightest.cliffGame ?? (remG4 <= 3 ? 4 : 5));

      const lowWrExcluded = (oppLineup[tightest.role]?.pool ?? []).filter(
        (p) => p.games >= 3 && p.raw_wr < 0.45
      );
      const displayComfortCount = tightest.totalComfort;
      const winlessNote =
        lowWrExcluded.length > 0
          ? `; excl. ${lowWrExcluded[0].wins}W–${lowWrExcluded[0].games - lowWrExcluded[0].wins}L ${lowWrExcluded[0].champion}`
          : "";
      const pickWord = displayComfortCount === 1 ? "pick" : "picks";
      const champWord = displayComfortCount === 1 ? "champ" : "champs";

      const sameLaneEdge = ourSameRole ? ourSameRole.totalComfort - displayComfortCount : 0;
      const teamTrulyFavoredDeep =
        sameLaneEdge > 0 &&
        ourTotalComfort >= oppTotalComfort &&
        (ourNarrowest?.totalComfort ?? 0) >= displayComfortCount;

      let ourEdge: string;
      if (fullPoolData && ourSameRole && teamTrulyFavoredDeep) {
        ourEdge = ` ${ourSameRole.playerName} holds ${ourSameRole.totalComfort} comfort ${ourSameRole.totalComfort === 1 ? "pick" : "picks"} in ${roleName} (${ourTotalComfort} vs ${oppTotalComfort} team-wide), so pushing to ${isBo3Format ? "Game 3" : "late games"} favors ${ourTeam.team_name}.`;
      } else if (fullPoolData && ourSameRole && sameLaneEdge > 0 && ourNarrowest) {
        const ourNarRole = roleLabel(ourNarrowest.role, locale);
        ourEdge = ` ${ourSameRole.playerName} has a ${roleName} edge (${ourSameRole.totalComfort} vs ${displayComfortCount}), but ${oppTeam.team_name} is deeper overall (${oppTotalComfort} vs ${ourTotalComfort} total; ${possessive(ourTeam.team_name)} ${ourNarRole} ${ourNarrowest.playerName} has ${ourNarrowest.totalComfort}) — attack ${roleName} via targeted bans rather than stalling to ${isBo3Format ? "Game 3" : "Game 5"}.`;
      } else {
        ourEdge = ` Pinching ${roleName} in Games 1–2 forces ${oppTeam.team_name} onto off-comfort picks by Game ${hitGame}.`;
      }

      const denom = Math.max(1, tightest.playedDistinct, tightest.totalComfort);
      const kSafe = Math.min(tightest.totalComfort, denom);

      const isDeepRoster = isBo3Format ? remG3 >= 4 : remG5 >= 4;
      const hasDrop = isBo3Format
        ? remG3 < tightest.totalComfort
        : remG4 < tightest.totalComfort || remG5 < tightest.totalComfort;

      let dropTrajectory: string;
      if (isBo3Format) {
        dropTrajectory = `dropping to ${remG3} left by Game 3`;
      } else if (hitGame <= 3) {
        if (remG3 === remG5) {
          dropTrajectory = `dropping to ${remG3} left by Game 3`;
        } else if (remG4 === remG5) {
          dropTrajectory = `dropping to ${remG3} left by Game 3 and ${remG4} by Game 4`;
        } else if (remG3 === remG4) {
          dropTrajectory = `dropping to ${remG3} left by Game 3 and ${remG5} by Game 5`;
        } else {
          dropTrajectory = `dropping to ${remG3} left by Game 3, ${remG4} by Game 4, and ${remG5} by Game 5`;
        }
      } else {
        dropTrajectory =
          remG4 === remG5
            ? `dropping to ${remG4} left by Game 4`
            : `dropping to ${remG4} left by Game 4 and ${remG5} by Game 5`;
      }

      const headline = isDeepRoster
        ? `Deep ${isBo3Format ? "Bo3" : "Fearless"} pools across all 5 lanes (narrowest: ${tightest.playerName}, ${roleName})`
        : isBo3Format
          ? `Game 3 Fearless pressure on ${tightest.playerName} (${roleName})`
          : `Pinch ${tightest.playerName} (${roleName}) — pool thins by Game ${hitGame}`;
      const detail = isDeepRoster
        ? `Even ${possessive(oppTeam.team_name)} narrowest role (${tightest.playerName}, ${displayComfortCount} comfort ${pickWord}) keeps ${isBo3Format ? remG3 : remG5} proven picks through ${isBo3Format ? "Game 3" : "Game 5"} — win via targeted phase bans or comp counters rather than hoping for a raw pool cliff.${crossEraTag(tightest.playerName)}`
        : hasDrop && displayComfortCount >= 2
          ? `${tightest.playerName} has ${displayComfortCount} ${lowWrExcluded.length > 0 ? "winning" : "proven"} comfort ${pickWord} (3+ games${winlessNote}), ${dropTrajectory}.${ourEdge}${crossEraTag(tightest.playerName)}`
          : isBo3Format
            ? `${tightest.playerName} holds only ${displayComfortCount} ${lowWrExcluded.length > 0 ? "winning" : "proven"} comfort ${pickWord} (3+ games${winlessNote}) in ${roleName}; targeting ${roleName} early across Games 1–2 creates Game 3 Fearless pressure.${ourEdge}${crossEraTag(tightest.playerName)}`
            : `${tightest.playerName} holds only ${displayComfortCount} ${lowWrExcluded.length > 0 ? "winning" : "proven"} comfort ${pickWord} (3+ games${winlessNote}) in ${roleName}; targeting ${roleName} early across Games 1–3 compresses ${possessive(oppTeam.team_name)} Game 4–5 pool.${ourEdge}${crossEraTag(tightest.playerName)}`;

      items.push({
        kind: "fearless",
        tag: isBo3Format ? "BO3 FEARLESS" : "FEARLESS",
        headline,
        detail,
        champions: tightest.topChamps.slice(0, 2),
        evidence: {
          k: kSafe,
          n: denom,
          grade: gradeFromSample(tightest.playerGames),
          label: `${displayComfortCount} proven ${champWord} (${tightest.playerGames} games)`,
          teamId: oppTeam.team_id,
          teamName: oppTeam.team_name,
          champion: tightest.topChamps[0],
          receiptIds: tightest.receiptIds,
          gameLog: oppTeam.game_log,
        },
        drillDown: {
          workspace: isBo3Format ? "bo3" : "plan",
          role: tightest.role,
          label: isBo3Format ? "Open Bo3 plan →" : "Open series plan →",
        },
      });
    }
  }

  return items;
}

export function formatBriefMarkdown({
  ourTeam,
  oppTeam,
  items,
  locale = "en",
  h2h,
  coachNotes,
  scrimIntel,
}: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  items: BriefItem[];
  locale?: Locale;
  h2h?: H2HOpponentRecord;
  coachNotes?: CoachNote[];
  scrimIntel?: ScrimIntelEntry[];
}): string {
  const header = `# d-Rift 60-Second Matchup Brief: ${ourTeam.team_name} vs ${oppTeam.team_name}`;
  const meta = `Opponent Coach: ${oppTeam.coach_dna.active_regime.head_coach} | Elo: ${Math.round(ourTeam.elo)} vs ${Math.round(oppTeam.elo)}${h2h ? ` | H2H: ${h2h.series_wins}–${h2h.series_losses} series (${h2h.wins}W–${h2h.games - h2h.wins}L)` : ""}`;

  const lines = [
    header,
    meta,
    "",
    ...items.map(
      (item, idx) =>
        `${idx + 1}. **[${item.tag}] ${item.headline}** (${item.evidence.label})\n   ${item.detail}`
    ),
  ];

  if (scrimIntel && scrimIntel.length > 0) {
    lines.push("", "## Scrim / Pocket-Pick Intel");
    for (const entry of scrimIntel) {
      const badge = entry.threat === "must_ban" ? "MUST-BAN" : "WATCH";
      lines.push(
        `- [${badge}] ${entry.playerName} (${roleLabel(entry.role, locale)}) — ${entry.champion}${entry.note ? `: ${entry.note}` : ""}`
      );
    }
  }

  if (coachNotes && coachNotes.length > 0) {
    lines.push("", "## Coach Notes");
    for (const note of coachNotes.slice(0, 5)) {
      lines.push(`- [${note.target}] ${note.text}`);
    }
  }

  return lines.join("\n");
}
