import type { CoachNote } from "../coach-notes";
import {
  AA_BUFF_ENCHANTERS,
  ALLIN_CC_BOTS,
  AOE_WOMBO_PAYOFFS,
  assignBestRoleMap,
  BALL_DELIVERY_PARTNERS,
  CASTER_POKE_BOTS,
  ENGAGE_TANK_SUPS,
  evaluateBotSupDuo,
  evaluateCompSynergySide,
  evaluateIncrementalPickSynergy,
  FARM_FRAGILE_JUNGLERS,
  HARD_CC_ENGAGE_SUPS,
  HIGH_ECON_CARRIES,
  HYPER_CARRY_BOTS,
  isLegalProRole,
  isTrueCarryThreat,
  isTruePrimaryTank,
  KNOCKUP_ENABLERS,
  MELEE_CHAMPS,
  OBJECTIVE_BURN_DPS,
  OBJECTIVE_ZONE_CONTROLLERS,
  PASSIVE_ENCHANTERS,
  PEEL_WARDEN_SUPS,
  POKE_PUSH_SUPS,
  PRIMARY_INITIATORS,
  type CompSynergyComparison,
  type CompSynergySideSummary,
} from "../comp-synergy";
import type {
  CoachGuardedSuggestion,
  DraftEdgeBreakdown,
  DynamicBo5ReachProbs,
  ResolvedPickRole,
  ScrimPrescriptionReport,
} from "../draft-engine";
import {
  applyCoachBanDisplayGuard,
  build20TurnSchedule,
  buildTeamProtectBanRiskMap,
  compute2026RoFsMinimaxCore,
  computeEloDeconfoundedDraftEdge,
  computeSeriesOutcomeProbs,
  detectJungleSideSplitParadox,
  enrichSuggestionsWithTwoPlyExpectimax,
  evalRoleScopedRosterFit,
  PRO_KNOWN_FLEX_ROLES,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
  ROLES,
  simulateBo5PoolErosion,
  type ActionSuggestion,
  type SeriesOutcomeProbs,
} from "../draft-engine";
import { possessive, roleLabel } from "../i18n";
import { compactSearch, damerauLevenshtein, getChampionAliases } from "../search-engine";
import type {
  Bo5GamePlan,
  ChampionModelEntry,
  DraftModelBundle,
  DraftTurnSlot,
  FearlessBurnRecord,
  Locale,
  MapSide,
  PlayerDirectoryEntry,
  PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "../types";

import type { PoolTierOverrideMap, ScrimIntelEntry, ScrimThreatLevel } from "./pool-overrides";
import type { CompWinConditionRead, FiveAxisCompAudit, LaneMatchupRead } from "./scrim-optimizer";
import { summarizeBo5GameComps, type RoFsMinimaxSolution } from "./series-planner";

// ============================================================================
// 6. OFFICIAL BROADCAST VOD SEARCH BRIDGE ($0, zero hallucinated video IDs)
// ============================================================================

/**
 * Constructs a clean, direct YouTube VOD search URL for any official GRID match.
 * Works across all 1,697 matches with $0 API cost and zero fabricated timestamps.
 */
export function buildOfficialVodUrl(params: {
  team1: string;
  team2: string;
  gameNumber?: number;
  date?: string;
  event?: string;
}): string {
  const year = params.date ? params.date.slice(0, 4) : "2026";
  const parts = [
    params.team1,
    "vs",
    params.team2,
    params.gameNumber ? `Game ${params.gameNumber}` : "",
    params.event ? params.event.replace(/\s*-\s*/g, " ") : year,
    "LoL Esports VOD",
  ].filter(Boolean);
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(parts.join(" "))}`;
}

// ============================================================================
// 7. INTERACTIVE COACH WHITEBOARD: CONTESTED PICKS, SEASON 16 TIMELINE,
//    IF-THEN STAGE DECISION TREE & JSON COACH PACK EXPORT/IMPORT
// ============================================================================

export interface ContestedPickItem {
  champion: string;
  role: Role;
  ourPlayer: string;
  ourGames: number;
  ourWrPct: number;
  oppPlayer: string;
  oppGames: number;
  oppWrPct: number;
  combinedGames: number;
}

/**
 * Finds shared contested champions played >= 2 games by BOTH active starters in the same lane.
 */
export function computeContestedPicks(
  ourLineup: Record<Role, PlayerProfile>,
  oppLineup: Record<Role, PlayerProfile>
): ContestedPickItem[] {
  const out: ContestedPickItem[] = [];
  for (const role of ROLES) {
    const ourPl = ourLineup[role];
    const oppPl = oppLineup[role];
    if (!ourPl || !oppPl) continue;
    const oppByChamp = new Map(oppPl.pool.map((p) => [p.champion, p]));
    for (const ourEntry of ourPl.pool) {
      if (ourEntry.games < 2) continue;
      const oppEntry = oppByChamp.get(ourEntry.champion);
      if (!oppEntry || oppEntry.games < 2) continue;
      out.push({
        champion: ourEntry.champion,
        role,
        ourPlayer: ourPl.player_name,
        ourGames: ourEntry.games,
        ourWrPct: Math.round(ourEntry.raw_wr * 100),
        oppPlayer: oppPl.player_name,
        oppGames: oppEntry.games,
        oppWrPct: Math.round(oppEntry.raw_wr * 100),
        combinedGames: ourEntry.games + oppEntry.games,
      });
    }
  }
  return out.sort((a, b) => b.combinedGames - a.combinedGames);
}

export interface WhiteboardTimestampCard {
  timeLabel: string;
  title: string;
  headline: string;
  detail: string;
  tone: "blue" | "amber" | "emerald" | "rose";
}

/**
 * Builds the 4-card Timestamped Early-Game Coach Whiteboard:
 * - Season 16 (`has_2026 !== false`): 0:55 camps -> 2:55 Scuttle -> 3:30 First Gank -> 8:00 Voidgrubs
 * - Season 15 (`has_2026 === false`): 1:30 camps -> 3:30 Scuttle/First Gank -> 5:00 First Drake -> 6:00 First Voidgrubs
 */
export function buildSeason16Whiteboard(params: {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  locale?: Locale;
}): WhiteboardTimestampCard[] {
  const { oppTeam, oppLineup, locale = "en" } = params;
  const m = oppTeam.macro;
  const jgName = oppLineup.jungle?.player_name ?? "Jungler";
  const isSeason16 = oppTeam.has_2026 !== false;

  const startTop = m.jungle_start_top;
  const prefersTop = startTop.rate >= 0.5;
  const startPct = Math.round((prefersTop ? startTop.rate : 1 - startTop.rate) * 100);
  const startK = prefersTop ? startTop.k : startTop.n - startTop.k;
  const isEvenStart = startTop.n > 0 && startTop.rate >= 0.43 && startTop.rate <= 0.57;

  // Simpson's Paradox guard: single shared detector across Prep Brief, Whiteboard & Live Macro
  const sideSplitStart = detectJungleSideSplitParadox(oppTeam);

  const gankOrder: Array<["top" | "mid" | "bot", number]> = [
    ["top", m.first_gank_shares.top],
    ["mid", m.first_gank_shares.mid],
    ["bot", m.first_gank_shares.bot],
  ];
  gankOrder.sort((a, b) => b[1] - a[1]);
  const [topGankLane, topGankShare] = gankOrder[0];

  const plateOrder: Array<["top" | "mid" | "bot", number]> = [
    ["top", m.plate_shares_0_14m.top],
    ["mid", m.plate_shares_0_14m.mid],
    ["bot", m.plate_shares_0_14m.bot],
  ];
  plateOrder.sort((a, b) => b[1] - a[1]);
  const [strongPlateLane, strongPlateShare] = plateOrder[0];

  const grubsPct = Math.round(m.first_grubs.rate * 100);
  const drakePct = Math.round(m.first_dragon.rate * 100);
  const fbPct = Math.round(m.first_blood.rate * 100);

  if (!isSeason16) {
    return [
      {
        timeLabel: "1:30",
        title: "Opening Camp Start",
        headline: sideSplitStart
          ? `Side-Split: Blue ${sideSplitStart.blueTopPct}% / Red ${sideSplitStart.redTopPct}% Top`
          : isEvenStart
            ? `50/50 Split (${startPct}%)`
            : `${startPct}% ${prefersTop ? "Top" : "Bot"} Quadrant`,
        detail: sideSplitStart
          ? `${jgName} flips 1:30 clear by map side (Blue ${sideSplitStart.blueTopPct}% Top, n=${sideSplitStart.blueN} vs Red ${sideSplitStart.redTopPct}% Top, n=${sideSplitStart.redN}) — adjust Lv1 ward by side.`
          : isEvenStart
            ? `${jgName} (${startK}/${startTop.n} games) splits top/bot starts evenly at 1:30 camp spawn — place Lv1 river ward.`
            : `${jgName} (${startK}/${startTop.n} games) clears ${prefersTop ? "top-to-bot" : "bot-to-top"} from 1:30 camp spawn.`,
        tone: "blue",
      },
      {
        timeLabel: "3:30",
        title: "Scuttle & First Gank",
        headline:
          m.first_gank_n >= 4
            ? `${roleLabel(topGankLane, locale)} (${Math.round(topGankShare * 100)}%) · FB ${fbPct}%`
            : `${fbPct}% First Blood Rate`,
        detail:
          m.first_gank_n >= 4
            ? `${Math.round(topGankShare * 100)}% of tracked first ganks target ${topGankLane.toUpperCase()} around 3:30 Scuttle (n=${m.first_gank_n}).`
            : `Prep ${prefersTop ? "bot" : "top"} river ward before 3:30 Scuttle spawn; track clear finish.`,
        tone: "rose",
      },
      {
        timeLabel: "5:00",
        title: "First Dragon Spawn",
        headline: `Drake ${drakePct}% · FB ${fbPct}%`,
        detail: `Season 15 First Dragon spawns at 5:00; ${Math.round(strongPlateShare * 100)}% of 0–14m outer plates funnel into ${strongPlateLane.toUpperCase()}.`,
        tone: "amber",
      },
      {
        timeLabel: "6:00 / 8:00",
        title: "Voidgrubs · Mid/Late",
        headline: `Grubs ${grubsPct}% · Drake ${drakePct}%`,
        detail: `Season 15 Voidgrubs spawn at 6:00 (15.1–15.8) or 8:00 (15.9+); mid/late timers: 20:00 Atakhan · 25:00 Baron.`,
        tone: "emerald",
      },
    ];
  }

  return [
    {
      timeLabel: "0:55",
      title: "Opening Camp Start",
      headline: sideSplitStart
        ? `Side-Split: Blue ${sideSplitStart.blueTopPct}% / Red ${sideSplitStart.redTopPct}% Top`
        : isEvenStart
          ? `50/50 Split (${startPct}%)`
          : `${startPct}% ${prefersTop ? "Top" : "Bot"} Quadrant`,
      detail: sideSplitStart
        ? `${jgName} flips 0:55 clear by map side (Blue ${sideSplitStart.blueTopPct}% Top, n=${sideSplitStart.blueN} vs Red ${sideSplitStart.redTopPct}% Top, n=${sideSplitStart.redN}) — adjust Lv1 ward by side.`
        : isEvenStart
          ? `${jgName} (${startK}/${startTop.n} games) splits top/bot starts evenly at 0:55 camp spawn — place Lv1 river ward.`
          : `${jgName} (${startK}/${startTop.n} games) clears ${prefersTop ? "top-to-bot" : "bot-to-top"} at camp spawn.`,
      tone: "blue",
    },
    {
      timeLabel: "2:55",
      title: "Scuttle & First Blood",
      headline: `${fbPct}% First Blood Rate`,
      detail: (() => {
        const wardLane = m.first_gank_n >= 4 ? topGankLane : prefersTop ? "bot" : "top";
        const wardClock = wardLane === "mid" ? "2:25" : "2:35";
        return `Prep ${wardLane} river ward by ${wardClock} before 2:55 Scuttle spawn; track clear finish.`;
      })(),
      tone: "amber",
    },
    {
      timeLabel: "3:30",
      title: "Primary First Gank",
      headline:
        m.first_gank_n >= 4
          ? `${roleLabel(topGankLane, locale)} (${Math.round(topGankShare * 100)}%)`
          : "Mixed / Low n",
      detail:
        m.first_gank_n >= 4
          ? `${Math.round(topGankShare * 100)}% of tracked first ganks target ${topGankLane.toUpperCase()} (n=${m.first_gank_n}).`
          : "Insufficient tracked first-gank sample for a single-lane call.",
      tone: "rose",
    },
    {
      timeLabel: "8:00",
      title: "Voidgrubs vs Dragon",
      headline: `Grubs ${grubsPct}% · Drake ${drakePct}%`,
      detail: `${grubsPct >= drakePct ? `Prioritizes 8:00 Voidgrubs (${grubsPct}%) over 5:00 Drake (${drakePct}%)` : `Leans 5:00 First Dragon (${drakePct}%) over 8:00 Voidgrubs (${grubsPct}%)`} · ${Math.round(strongPlateShare * 100)}% of 0–14m outer plates hit ${strongPlateLane.toUpperCase()}.`,
      tone: "emerald",
    },
  ];
}

export interface StageRule {
  id: string;
  teamId: string; // opponent team_id (so rules are scoped to matchup prep)
  ifCondition: string;
  thenAction: string;
  createdAt: string;
  auto?: boolean;
}

const STAGE_RULES_STORAGE_KEY = "drift_stage_rules_v1";

export function loadStageRules(): StageRule[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STAGE_RULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is StageRule =>
        Boolean(
          r &&
            typeof r.id === "string" &&
            typeof r.teamId === "string" &&
            typeof r.ifCondition === "string" &&
            typeof r.thenAction === "string"
        )
    );
  } catch {
    return [];
  }
}

export function saveStageRules(rules: StageRule[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAGE_RULES_STORAGE_KEY, JSON.stringify(rules.slice(0, 40)));
  } catch {
    // ignore storage quota errors
  }
}

export function createStageRule(
  teamId: string,
  ifCondition: string,
  thenAction: string
): StageRule {
  return {
    id: `sr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    teamId,
    ifCondition: ifCondition.trim(),
    thenAction: thenAction.trim(),
    createdAt: new Date().toISOString().slice(0, 10),
  };
}

/**
 * Auto-seeds 3 concrete GRID-backed IF -> THEN stage decision rules for the active matchup.
 */
export function generateAutoStageRules(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  rofsMinimax: RoFsMinimaxSolution;
  locale?: Locale;
}): StageRule[] {
  const { ourTeam, oppTeam, rofsMinimax } = params;
  const effOurLineup = params.ourLineup ?? ourTeam.active_lineup;
  const effOppLineup = params.oppLineup ?? oppTeam.active_lineup;
  const activeOurNames = new Set(Object.values(effOurLineup).map((p) => p.player_name));
  const activeOppNames = new Set(Object.values(effOppLineup).map((p) => p.player_name));
  const rules: StageRule[] = [];

  const denial = oppTeam.how_to_win.find(
    (c) =>
      c.type === "priority_denial" &&
      c.champion &&
      activeOppNames.has(c.player_name) &&
      (c.when_burned_fallbacks?.length ?? 0) > 0
  );
  if (denial && denial.champion && denial.when_burned_fallbacks) {
    const rawSlice = denial.when_burned_fallbacks.slice(0, 2);
    const winningOnly = rawSlice.filter((f) => f.games >= 2 && f.wr >= 0.5);
    const topFallbacks = winningOnly.length > 0 ? winningOnly : rawSlice;
    const allProven = topFallbacks.length > 0 && topFallbacks.every((f) => f.games >= 2 && f.wr >= 0.5);
    const fb = topFallbacks
      .map((f) => `${f.champion} ${f.games} ${f.games === 1 ? "game" : "games"}, ${Math.round(f.wr * 100)}%`)
      .join(" / ");
    rules.push({
      id: `auto-denial-${oppTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: `${denial.champion} is banned or burned vs ${oppTeam.team_name}`,
      thenAction: `Prep for ${possessive(denial.player_name)} ${allProven ? "proven" : "most frequent"} fallback — in ${denial.champion}-denied games: ${fb}`,
      createdAt: "GRID",
      auto: true,
    });
  }

  const oppBanTargetSet = new Set(
    oppTeam.how_to_win
      .filter((c) => c.type === "priority_denial" && c.champion && activeOppNames.has(c.player_name))
      .slice(0, 4)
      .map((c) => c.champion!)
  );
  const protect = [...ourTeam.protect_our_picks]
    .filter((p) => activeOurNames.has(p.player_name) && p.player_wr >= 0.5)
    .sort((a, b) => b.ban_against_rate - a.ban_against_rate)[0];
  if (protect) {
    const ourPl = Object.values(effOurLineup).find((p) => p.player_name === protect.player_name);
    const cleanBackup = ourPl?.pool.find(
      (p) => p.champion !== protect.champion && !oppBanTargetSet.has(p.champion) && p.games >= 2 && p.raw_wr >= 0.5
    );
    const backup =
      cleanBackup ??
      ourPl?.pool.find((p) => p.champion !== protect.champion && p.games >= 2 && p.raw_wr >= 0.5);
    rules.push({
      id: `auto-protect-${ourTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: `${oppTeam.team_name} Phase-1 bans ${protect.champion} (${Math.round(protect.ban_against_rate * 100)}% target-ban)`,
      thenAction: backup
        ? `Pivot ${protect.player_name} cleanly to ${backup.champion} (${backup.wins}W–${backup.games - backup.wins}L, ${Math.round(backup.raw_wr * 100)}%)`
        : "Claim the highest open S-tier patch priority on Rotation 1",
      createdAt: "GRID",
      auto: true,
    });
  }

  const isPureSeason15 = ourTeam.has_2026 === false && oppTeam.has_2026 === false;
  if (isPureSeason15) {
    const sm = ourTeam.explorer?.side_order_matrix;
    const bG = (sm?.blue_fp?.games ?? 0) + (sm?.blue_sp?.games ?? 0);
    const bW = (sm?.blue_fp?.wins ?? 0) + (sm?.blue_sp?.wins ?? 0);
    const rG = (sm?.red_fp?.games ?? 0) + (sm?.red_sp?.games ?? 0);
    const rW = (sm?.red_fp?.wins ?? 0) + (sm?.red_sp?.wins ?? 0);
    const bPct = bG > 0 ? Math.round((bW / bG) * 100) : null;
    const rPct = rG > 0 ? Math.round((rW / rG) * 100) : null;
    const pickRed = bPct !== null && rPct !== null && rPct >= bPct + 5;
    rules.push({
      id: `auto-rofs-${oppTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: "We hold post-loss Side Selection (2025 Era Ruleset)",
      thenAction:
        bPct !== null && rPct !== null
          ? pickRed
            ? `Claim Red Side for R5 counter-pick (${ourTeam.team_name} Red ${rPct}% vs Blue ${bPct}% in 2025)`
            : `Claim Blue Side for FP1 priority (${ourTeam.team_name} Blue ${bPct}% vs Red ${rPct}% in 2025)`
          : "Claim Blue Side (FP1) when strong meta OPs are open; Red Side for R5 solo-lane counter",
      createdAt: "GRID",
      auto: true,
    });
  } else {
    rules.push({
      id: `auto-rofs-${oppTeam.team_id}`,
      teamId: oppTeam.team_id,
      ifCondition: "We hold 2026 First Selection after a loss",
      thenAction: `${rofsMinimax.recommended.choiceLabel} → ${rofsMinimax.recommended.resultingCellLabel} (${(rofsMinimax.recommended.ourMinimaxProb * 100).toFixed(1)}% Minimax floor)`,
      createdAt: "GRID",
      auto: true,
    });
  }

  return rules;
}

export interface CoachPackExport {
  schema: "d_rift_coach_pack_v1" | "draftedge_coach_pack_v1";
  exportedAt: string;
  format?: SeriesFormat;
  ourTeamId: string;
  ourTeamName: string;
  oppTeamId: string;
  oppTeamName: string;
  bo5Plans: Bo5GamePlan[];
  bo3Plans?: Bo5GamePlan[];
  scrimIntel: ScrimIntelEntry[];
  coachNotes: CoachNote[];
  stageRules: StageRule[];
  poolOverrides?: PoolTierOverrideMap;
}

export function serializeCoachPack(pack: Omit<CoachPackExport, "schema" | "exportedAt">): string {
  const payload: CoachPackExport = {
    schema: "d_rift_coach_pack_v1",
    exportedAt: new Date().toISOString(),
    ...pack,
  };
  return JSON.stringify(payload, null, 2);
}

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sanitizePoolOverrides(raw: unknown): PoolTierOverrideMap | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: PoolTierOverrideMap = Object.create(null);
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
    if (v !== "S" && v !== "A" && v !== "pocket" && v !== "ban") continue;
    const parts = k.split(":");
    if (
      parts.length >= 3 &&
      parts[0].length > 0 &&
      !FORBIDDEN_OBJECT_KEYS.has(parts[0]) &&
      ROLES.includes(parts[1] as Role) &&
      parts.slice(2).join(":").length > 0 &&
      !FORBIDDEN_OBJECT_KEYS.has(parts.slice(2).join(":"))
    ) {
      out[k] = v;
    }
  }
  return { ...out };
}

export function parseCoachPack(rawJson: string): CoachPackExport | null {
  if (typeof rawJson !== "string" || rawJson.length === 0 || rawJson.length > 512 * 1024) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawJson);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      (parsed.schema !== "draftedge_coach_pack_v1" && parsed.schema !== "d_rift_coach_pack_v1")
    ) {
      return null;
    }
    if (typeof parsed.ourTeamId !== "string" || typeof parsed.oppTeamId !== "string") return null;
    if (!Array.isArray(parsed.bo5Plans) || (parsed.bo5Plans.length !== 5 && parsed.bo5Plans.length !== 3)) return null;

    const sanitizeRolePickMap = (raw: unknown): Partial<Record<Role, string>> => {
      const out: Partial<Record<Role, string>> = {};
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
      for (const r of ROLES) {
        const val = (raw as Record<string, unknown>)[r];
        if (typeof val === "string" && val.trim().length > 0 && val.length <= 64) {
          out[r] = val.trim();
        }
      }
      return out;
    };

    const sanitizePlanArray = (arr: unknown[], expectedLen: number): Bo5GamePlan[] | null => {
      if (arr.length !== expectedLen) return null;
      const out: Bo5GamePlan[] = [];
      for (let i = 0; i < expectedLen; i++) {
        const gp = arr[i];
        if (!gp || typeof gp !== "object" || Array.isArray(gp)) return null;
        const rec = gp as Record<string, unknown>;
        const gn = (
          typeof rec.gameNumber === "number" && rec.gameNumber >= 1 && rec.gameNumber <= expectedLen
            ? rec.gameNumber
            : i + 1
        ) as 1 | 2 | 3 | 4 | 5;
        const ourMapSide: MapSide | undefined =
          rec.ourMapSide === "blue" || rec.ourMapSide === "red" ? rec.ourMapSide : undefined;
        const ourIsFirstPick: boolean | undefined =
          typeof rec.ourIsFirstPick === "boolean" ? rec.ourIsFirstPick : undefined;
        out.push({
          gameNumber: gn,
          ourPicks: sanitizeRolePickMap(rec.ourPicks),
          oppExpected: sanitizeRolePickMap(rec.oppExpected),
          notes: typeof rec.notes === "string" ? rec.notes.slice(0, 500) : "",
          ...(ourMapSide ? { ourMapSide } : {}),
          ...(ourIsFirstPick !== undefined ? { ourIsFirstPick } : {}),
        });
      }
      return out;
    };

    const cleanPlans = sanitizePlanArray(parsed.bo5Plans, parsed.bo5Plans.length);
    if (!cleanPlans) return null;
    const cleanBo3Plans = Array.isArray(parsed.bo3Plans)
      ? sanitizePlanArray(parsed.bo3Plans, 3) ?? undefined
      : undefined;
    const cleanFormat: SeriesFormat | undefined =
      parsed.format === "bo3" || parsed.format === "bo5"
        ? parsed.format
        : cleanPlans.length === 3
          ? "bo3"
          : undefined;

    const cleanScrim: ScrimIntelEntry[] = Array.isArray(parsed.scrimIntel)
      ? (parsed.scrimIntel as unknown[])
          .filter(
            (x: unknown): x is Record<string, unknown> =>
              Boolean(x && typeof x === "object" && !Array.isArray(x)) &&
              typeof (x as Record<string, unknown>).id === "string" &&
              typeof (x as Record<string, unknown>).teamId === "string" &&
              typeof (x as Record<string, unknown>).champion === "string" &&
              ROLES.includes((x as Record<string, unknown>).role as Role) &&
              ((x as Record<string, unknown>).threat === "must_ban" ||
                (x as Record<string, unknown>).threat === "watch")
          )
          .slice(0, 200)
          .map((x: Record<string, unknown>) => ({
            id: String(x.id).slice(0, 80),
            teamId: String(x.teamId).slice(0, 40),
            teamName: typeof x.teamName === "string" ? x.teamName.slice(0, 80) : "",
            playerName: typeof x.playerName === "string" ? x.playerName.slice(0, 60) : "",
            role: x.role as Role,
            champion: String(x.champion).slice(0, 60),
            threat: x.threat as ScrimThreatLevel,
            note: typeof x.note === "string" ? x.note.slice(0, 240) : "",
            createdAt: typeof x.createdAt === "string" ? x.createdAt : new Date().toISOString(),
          }))
      : [];

    const cleanNotes: CoachNote[] = Array.isArray(parsed.coachNotes)
      ? (parsed.coachNotes as unknown[])
          .filter(
            (x: unknown): x is Record<string, unknown> =>
              Boolean(x && typeof x === "object" && !Array.isArray(x)) &&
              typeof (x as Record<string, unknown>).id === "string" &&
              typeof (x as Record<string, unknown>).text === "string" &&
              ((x as Record<string, unknown>).scope === "team" ||
                (x as Record<string, unknown>).scope === "player" ||
                (x as Record<string, unknown>).scope === "champion")
          )
          .slice(0, 200)
          .map((x: Record<string, unknown>) => ({
            id: String(x.id).slice(0, 80),
            scope: x.scope as CoachNote["scope"],
            target: typeof x.target === "string" ? x.target.slice(0, 80) : "",
            text: String(x.text).slice(0, 500),
            createdAt: typeof x.createdAt === "string" ? x.createdAt : new Date().toISOString(),
          }))
      : [];

    const cleanRules: StageRule[] = Array.isArray(parsed.stageRules)
      ? (parsed.stageRules as unknown[])
          .filter(
            (x: unknown): x is Record<string, unknown> =>
              Boolean(x && typeof x === "object" && !Array.isArray(x)) &&
              typeof (x as Record<string, unknown>).id === "string" &&
              typeof (x as Record<string, unknown>).ifCondition === "string" &&
              typeof (x as Record<string, unknown>).thenAction === "string"
          )
          .slice(0, 100)
          .map((x: Record<string, unknown>) => ({
            id: String(x.id).slice(0, 80),
            teamId:
              typeof x.teamId === "string" && x.teamId.trim().length > 0
                ? x.teamId.slice(0, 40)
                : parsed.oppTeamId.slice(0, 40),
            ifCondition: String(x.ifCondition).slice(0, 240),
            thenAction: String(x.thenAction).slice(0, 240),
            createdAt: typeof x.createdAt === "string" ? x.createdAt : new Date().toISOString(),
            auto: typeof x.auto === "boolean" ? x.auto : undefined,
          }))
      : [];

    const cleanPool = sanitizePoolOverrides(parsed.poolOverrides);
    return {
      schema: "d_rift_coach_pack_v1",
      exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : new Date().toISOString(),
      ourTeamId: parsed.ourTeamId.slice(0, 40),
      ourTeamName: typeof parsed.ourTeamName === "string" ? parsed.ourTeamName.slice(0, 80) : "",
      oppTeamId: parsed.oppTeamId.slice(0, 40),
      oppTeamName: typeof parsed.oppTeamName === "string" ? parsed.oppTeamName.slice(0, 80) : "",
      ...(cleanFormat ? { format: cleanFormat } : {}),
      bo5Plans: cleanPlans,
      ...(cleanBo3Plans ? { bo3Plans: cleanBo3Plans } : {}),
      scrimIntel: cleanScrim,
      coachNotes: cleanNotes,
      stageRules: cleanRules,
      poolOverrides: cleanPool,
    };
  } catch {
    return null;
  }
}

const CANONICAL_SHORT_TEAM_LABELS: Record<string, string> = {
  "cloud9 kia": "Cloud9",
  "team liquid alienware": "Liquid",
  "team vitality": "Vitality",
  "team heretics": "Heretics",
  "100 thieves": "100T",
  "natus vincere": "NAVI",
  "oksavingsbank brion": "BRION",
  "bnk fearx": "FearX",
  "dn freecs": "FREECS",
  "movistar koi": "KOI",
  "vivo keyd stars": "Keyd",
  "los ratones": "Los Ratones",
  "red kalunga": "RED Kalunga",
  "nongshim red force": "Nongshim",
  "hanwha life esports": "HLE",
  "gen.g esports": "Gen.G",
  "dplus kia": "Dplus KIA",
  "kt rolster": "KT",
  "g2 esports": "G2",
  "sk gaming": "SK",
  "shopify rebellion": "Shopify",
  "pain gaming": "paiN",
  "fluxo w7m": "Fluxo",
  "maryville university": "Maryville",
  "cupid esports": "Cupid",
  "zeu5 esports": "Zeu5",
};

/**
 * Produces a concise, collision-free pro esports team label (e.g., "Cloud9", "LYON", "Liquid",
 * "NAVI", "BRION", "FearX", "KOI", "Keyd", "Los Ratones", or full name if sibling orgs like
 * "Karmine Corp" vs "Karmine Corp Blue" collide).
 */
export function shortTeamLabel(
  team: Pick<TeamDossier, "team_name"> | undefined,
  otherTeam: Pick<TeamDossier, "team_name"> | undefined,
  fallback: string
): string {
  const raw = team?.team_name?.trim();
  if (!raw) return fallback;
  const compact = (name: string): string => {
    const canon = CANONICAL_SHORT_TEAM_LABELS[name.trim().toLowerCase()];
    if (canon) return canon;
    const tokens = name.trim().split(/\s+/);
    if (tokens.length === 1) return tokens[0];
    if (tokens[0].toLowerCase() === "team" && tokens.length >= 2) {
      return tokens[1];
    }
    if (/^\d+$/.test(tokens[0]) && tokens.length >= 2) {
      return `${tokens[0]}${tokens[1][0].toUpperCase()}`;
    }
    return tokens[0];
  };
  const mine = compact(raw);
  const otherRaw = otherTeam?.team_name?.trim();
  if (otherRaw) {
    const theirs = compact(otherRaw);
    if (
      mine.toLowerCase() === theirs.toLowerCase() &&
      raw.toLowerCase() !== otherRaw.toLowerCase()
    ) {
      return raw;
    }
  }
  return mine;
}


/**
 * Formats a clean Discord / Notion Markdown Post-Draft Review summary (V7.0 Phase 1).
 */
export function formatDraftReviewMarkdown(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  gameNumber: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  ourBans: string[];
  oppBans: string[];
  ourPicks: string[];
  oppPicks: string[];
  laneMatchups: LaneMatchupRead[];
  winCondition: CompWinConditionRead;
  fiveAxis: FiveAxisCompAudit;
  locale?: Locale;
}): string {
  const {
    ourTeam,
    oppTeam,
    gameNumber,
    ourMapSide,
    ourIsFirstPick,
    ourBans,
    oppBans,
    ourPicks,
    oppPicks,
    laneMatchups,
    winCondition,
    fiveAxis,
    locale = "en",
  } = params;
  const ourSideStr = ourMapSide === "blue" ? "Blue" : "Red";
  const oppSideStr = ourMapSide === "blue" ? "Red" : "Blue";
  const ourOrderStr = ourIsFirstPick ? "FP" : "SP";
  const oppOrderStr = ourIsFirstPick ? "SP" : "FP";
  const ourShort = shortTeamLabel(ourTeam, oppTeam, "Us");
  const oppShort = shortTeamLabel(oppTeam, ourTeam, "Opp");

  const lines: string[] = [
    `## d-Rift Game ${gameNumber} Post-Draft Review — ${ourTeam.team_name} (${ourSideStr}/${ourOrderStr}) vs ${oppTeam.team_name} (${oppSideStr}/${oppOrderStr})`,
    "",
    `- **${ourTeam.team_name} Picks:** ${ourPicks.join(", ") || "—"} | **Bans:** ${ourBans.join(", ") || "—"}`,
    `- **${oppTeam.team_name} Picks:** ${oppPicks.join(", ") || "—"} | **Bans:** ${oppBans.join(", ") || "—"}`,
    "",
    "### 5-Axis Comp Audit",
    `> **${fiveAxis.verdictHeadline}**`,
    ...fiveAxis.axes.map((a) => {
      const tag =
        a.winner === "ours"
          ? `✅ ${ourShort}`
          : a.winner === "opp"
            ? `⚠️ ${oppShort}`
            : "➖";
      return `- **${a.label}:** ${a.ourScore.toFixed(1)} vs ${a.oppScore.toFixed(1)} (${tag})`;
    }),
    `- **Execution:** ${ourShort} (${fiveAxis.executionDifficulty.oursLabel}) vs ${oppShort} (${fiveAxis.executionDifficulty.oppLabel})`,
    "",
    "### Win Condition & Game Plan",
    `- **${winCondition.ourIdentity.label}** (${winCondition.ourIdentity.spikeWindow}) vs **${winCondition.oppIdentity.label}** (${winCondition.oppIdentity.spikeWindow})`,
    `- ${winCondition.headline} — ${winCondition.clashPlan}`,
  ];

  if (fiveAxis.redFlags.length > 0) {
    lines.push("", "### Structural Red Flags");
    for (const rf of fiveAxis.redFlags) {
      lines.push(`- ⚠️ ${rf.label}`);
    }
  }

  const filledLanes = laneMatchups.filter((l) => l.ourChamp && l.oppChamp);
  if (filledLanes.length > 0) {
    lines.push("", "### 1v1 Lane Matchups");
    for (const l of filledLanes) {
      lines.push(
        `- **${roleLabel(l.role, locale)}:** ${l.ourChamp} vs ${l.oppChamp} — \`${l.verdictBadge}\``
      );
    }
  }

  return lines.join("\n");
}

// ============================================================================
// 9. SMART COACH FILTERS FOR CHAMPION GRID (V7.0 Phase 1)
// ============================================================================


// ============================================================================
// 14. EXCEL-SAFE RFC-4180 CSV EXPORTS (PLAYER DIRECTORY & BO5 SERIES PLAN)
// ============================================================================

/**
 * Escapes a single CSV cell per RFC-4180 with Excel formula-injection neutralization
 * (prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, or `\n=` on non-numeric strings with `'`).
 */
export function escapeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "";
  }
  let s = String(val);
  const isPureSignedNumber = /^-?\d+(\.\d+)?$/.test(s);
  if (!isPureSignedNumber && /^[\t\r\n]*[=+\-@]|^[\t\r\n]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Builds an Excel-compatible UTF-8 BOM + CRLF CSV string. */
export function toCsvString(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Formats the filtered Global Player Directory (220+ starters) as an Excel-safe CSV. */
export function formatPlayerDirectoryCsv(
  players: PlayerDirectoryEntry[],
  locale: Locale = "en"
): string {
  const headers = [
    "Player",
    "Team",
    "Role",
    "League",
    "Tier",
    "Era",
    "Games",
    "Wins",
    "Win Rate %",
    "GD@14",
    "GPM",
    "Gold %",
    "CS/Min",
    "Ctrl Wards/g",
    "Wards Clr/m",
    "Solo Kills/g",
    "Early Deaths (0-14m)",
    "KP %",
    "KDA",
    "Vision/m",
    "Forward %",
    "Comfort (3+ games)",
    "Unique Champs",
    "Top Champions",
  ];

  const roundOrEmpty = (v: number | null | undefined, digits = 1): number | string =>
    v === null || v === undefined || !Number.isFinite(v)
      ? ""
      : Number(v.toFixed(digits));

  const pctOrEmpty = (v: number | null | undefined): number | string =>
    v === null || v === undefined || !Number.isFinite(v)
      ? ""
      : Number((v * 100).toFixed(1));

  const rows = players.map((p) => [
    p.player_name,
    p.team_name,
    roleLabel(p.role, locale),
    p.region,
    p.tier === "tier1" ? "Tier-1" : "Tier-2",
    p.era_label,
    p.games,
    p.wins,
    pctOrEmpty(p.win_rate),
    roundOrEmpty(p.avg_gd14, 0),
    roundOrEmpty(p.avg_gpm, 0),
    roundOrEmpty(p.avg_gold_pct, 1),
    roundOrEmpty(p.avg_cs_per_min, 2),
    roundOrEmpty(p.avg_control_wards, 2),
    roundOrEmpty(p.avg_wards_cleared_per_min, 2),
    roundOrEmpty(p.avg_solo_kills, 2),
    roundOrEmpty(p.avg_early_deaths_14m, 2),
    roundOrEmpty(p.avg_kp, 1),
    roundOrEmpty(p.avg_kda, 2),
    roundOrEmpty(p.avg_vision_per_min, 2),
    roundOrEmpty(p.avg_forward_pct, 1),
    p.comfort_count_ge3,
    p.played_distinct,
    (p.top_champs ?? []).join(" / "),
  ]);

  return toCsvString(headers, rows);
}

/** Resolves per-game 2026 First Selection (decoupled Map Side + Pick Order) with clean Bo5 defaults. */
export function resolveBo5GameSelection(plan: Pick<Bo5GamePlan, "gameNumber" | "ourMapSide" | "ourIsFirstPick">): {
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
} {
  const defaultBlue = plan.gameNumber % 2 === 1;
  return {
    ourMapSide: plan.ourMapSide ?? (defaultBlue ? "blue" : "red"),
    ourIsFirstPick: plan.ourIsFirstPick ?? defaultBlue,
  };
}

/** Formats a concise human-readable 2026 First Selection tag (e.g. "Blue + FP", "Red + FP"). */
export function formatBo5SelectionShort(ourMapSide: MapSide, ourIsFirstPick: boolean): string {
  const side = ourMapSide === "blue" ? "Blue" : "Red";
  const order = ourIsFirstPick ? "FP" : "SP";
  return `${side} + ${order}`;
}

export interface SideOrderMatrixCell {
  key: "blue_fp" | "blue_sp" | "red_fp" | "red_sp";
  sideLabel: "Blue" | "Red";
  orderLabel: "1st Pick" | "2nd Pick";
  games: number;
  wins: number;
  losses: number;
  wrPct: number | null;
}

/** Reads the exact real GRID win-rate cell from `team.explorer.side_order_matrix` (null WR when n=0). */
export function getSideOrderMatrixCell(
  team: TeamDossier,
  side: MapSide,
  isFirstPick: boolean
): SideOrderMatrixCell {
  const key = `${side}_${isFirstPick ? "fp" : "sp"}` as SideOrderMatrixCell["key"];
  const raw = team.explorer?.side_order_matrix?.[key];
  const games = raw?.games ?? 0;
  const wins = raw?.wins ?? 0;
  return {
    key,
    sideLabel: side === "blue" ? "Blue" : "Red",
    orderLabel: isFirstPick ? "1st Pick" : "2nd Pick",
    games,
    wins,
    losses: Math.max(0, games - wins),
    wrPct: games > 0 ? Math.round((wins / games) * 100) : null,
  };
}

/** Formats the 5-Game Hard Fearless Bo5 Series Blueprint as an Excel-safe CSV. */
export function formatBo5SeriesPlanCsv(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Partial<Record<Role, PlayerProfile>>;
  oppLineup?: Partial<Record<Role, PlayerProfile>>;
  plans: Bo5GamePlan[];
  model: DraftModelBundle;
  locale?: Locale;
}): string {
  const { ourTeam, oppTeam, ourLineup, oppLineup, plans, model, locale = "en" } = params;
  const compReads = summarizeBo5GameComps({ plans, model, locale });
  const activeOur = ourLineup ?? ourTeam.active_lineup ?? {};
  const activeOpp = oppLineup ?? oppTeam.active_lineup ?? {};

  const headers = [
    "Game",
    "Lane",
    `${ourTeam.team_name} Starter`,
    `${ourTeam.team_name} Pick`,
    `${oppTeam.team_name} Starter`,
    `${oppTeam.team_name} Expected`,
    "Comp Identity",
    "Structure Status",
    "Side / Order",
  ];

  const rows: Array<Array<string | number>> = [];
  plans.forEach((gp, gi) => {
    const gc = compReads[gi];
    const sel = resolveBo5GameSelection(gp);
    const selLabel = formatBo5SelectionShort(sel.ourMapSide, sel.ourIsFirstPick);
    const compLabel = gc?.ready ? gc.fullLabel : "Incomplete (<3 picks)";
    const statusLabel = !gc?.ready
      ? "—"
      : gc.isBalanced
        ? "Balanced"
        : gc.warnings.map((w) => w.label).join(" · ");

    for (const r of ROLES) {
      rows.push([
        `Game ${gp.gameNumber}`,
        roleLabel(r, locale),
        activeOur[r]?.player_name ?? "—",
        gp.ourPicks[r] ?? "",
        activeOpp[r]?.player_name ?? "—",
        gp.oppExpected[r] ?? "",
        compLabel,
        statusLabel,
        selLabel,
      ]);
    }
  });

  return toCsvString(headers, rows);
}

/** Triggers a browser CSV file download cleanly. */
export function downloadCsvFile(csvContent: string, filename: string): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Formats a 5-game Hard Fearless Bo5 series plan as a native JetBrains `.drift` DSL file
 * compatible with the offline `d-Rift` IntelliJ/PyCharm/WebStorm custom language plugin.
 */
export function formatBo5SeriesPlanDriftDsl(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  plans: Bo5GamePlan[];
}): string {
  const { ourTeam, oppTeam, plans } = params;
  const roleAlias: Record<Role, string> = {
    top: "top",
    jungle: "jgl",
    mid: "mid",
    bot: "bot",
    support: "sup",
  };
  const formatLabel = plans.length <= 3 ? "Bo3" : "Bo5";
  const lines: string[] = [
    `# d-Rift ${formatLabel} Hard Fearless Series Plan (.drift DSL)`,
    `# Exported from d-Rift Web Studio — open directly in PyCharm / IntelliJ IDEA / WebStorm`,
    `match ${ourTeam.team_name} vs ${oppTeam.team_name}`,
  ];
  for (const gp of plans) {
    const sel = resolveBo5GameSelection(gp);
    const sideStr = sel.ourMapSide === "blue" ? "Blue" : "Red";
    const orderStr = sel.ourIsFirstPick ? "1st Pick (FP)" : "2nd Pick (SP)";
    const ourParts = ROLES.filter((r) => Boolean(gp.ourPicks[r])).map(
      (r) => `${roleAlias[r]} ${gp.ourPicks[r]}`
    );
    const oppParts = ROLES.filter((r) => Boolean(gp.oppExpected[r])).map(
      (r) => `${roleAlias[r]} ${gp.oppExpected[r]}`
    );
    if (ourParts.length > 0 || oppParts.length > 0) {
      lines.push(`# game ${gp.gameNumber} selection: ${sideStr} + ${orderStr}`);
    }
    if (ourParts.length > 0) {
      lines.push(`game ${gp.gameNumber}: ${ourParts.join(" | ")}`);
    }
    if (oppParts.length > 0) {
      lines.push(`opp  ${gp.gameNumber}: ${oppParts.join(" | ")}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function downloadTextFile(content: string, filename: string, mime = "text/plain;charset=utf-8;"): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================================================
// 11. FAZ 2 — STRUCTURED COACH DRAFT SCENARIO FOCUS OVERLAY ($0, ZERO PARITY DRIFT)
// ============================================================================


/**
 * Formats the Weekly 4-Champion Pro-Synergy Scrim Prescription into concise,
 * Discord/Slack-ready Markdown with exact Monte Carlo risk reductions and synergy receipts.
 */
export function formatScrimPrescriptionMarkdown(params: {
  ourTeamName: string;
  oppTeamName: string;
  prescription: ScrimPrescriptionReport;
  reach?: DynamicBo5ReachProbs;
  outcomeProbs?: { reachProbs: number[]; expectedGames: number };
  format?: SeriesFormat;
  locale?: Locale;
}): string {
  const {
    ourTeamName,
    oppTeamName,
    prescription,
    reach,
    outcomeProbs,
    format = "bo5",
    locale = "en",
  } = params;
  const isBo3 = format === "bo3";
  const reachSegment = isBo3
    ? outcomeProbs
      ? ` | Bo3 Reach: Game 3 ${((outcomeProbs.reachProbs[2] ?? 0.5) * 100).toFixed(1)}%, Avg Length ${outcomeProbs.expectedGames.toFixed(1)} games`
      : ""
    : outcomeProbs
      ? ` | Bo5 Reach: Game 4 ${((outcomeProbs.reachProbs[3] ?? reach?.reachProbs[3] ?? 0) * 100).toFixed(1)}%, Game 5 ${((outcomeProbs.reachProbs[4] ?? reach?.reachProbs[4] ?? 0) * 100).toFixed(1)}%, Avg Length ${outcomeProbs.expectedGames.toFixed(1)} games`
      : reach
        ? ` | Bo5 Reach: Game 4 ${(reach.reachProbs[3] * 100).toFixed(1)}%, Game 5 ${(reach.reachProbs[4] * 100).toFixed(1)}%, Avg Length ${reach.expectedGames.toFixed(1)} games`
        : "";
  const lines: string[] = [
    `**d-Rift Weekly 4-Champion Scrim Plan (${isBo3 ? "Bo3" : "Bo5"}) — ${ourTeamName} vs ${oppTeamName}**`,
    `${isBo3 ? "G3" : "G4–5"} Thin-Pick Risk: ${prescription.baselineTeamG45RiskPct.toFixed(1)}% → **${prescription.projectedTeamG45RiskPct.toFixed(1)}%** (**−${prescription.totalTeamRiskReductionPp.toFixed(1)}pp**)${reachSegment}`,
    "",
  ];

  for (const item of prescription.items) {
    const synText = item.synergyPartner
      ? ` | Synergy: ${possessive(item.synergyPartner.teammateName)} ${item.synergyPartner.partnerChampion} (${item.synergyPartner.synergyGames} ${item.synergyPartner.synergyGames === 1 ? "game" : "games"}, ${item.synergyPartner.synergyLift.toFixed(1)}× pro lift)`
      : "";
    lines.push(
      `${item.rank}. **${item.champion}** (${roleLabel(item.role, locale)} · ${item.playerName}) — **−${item.riskReductionPp.toFixed(1)}pp risk** | ${item.currentGames} ${item.currentGames === 1 ? "game" : "games"} logged | ${item.patchPresencePct.toFixed(0)}% pro meta${synText}`
    );
  }

  return lines.join("\n");
}

