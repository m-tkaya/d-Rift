import { presenceLabel } from "../meta-window";
import {
ENGAGE_TANK_SUPS,
evaluateBotSupDuo,
evaluateCompSynergySide,
isTrueCarryThreat,
isTruePrimaryTank,
MELEE_CHAMPS
} from "../comp-synergy";
import type {
DraftEdgeBreakdown
} from "../draft-engine";
import {
applyCoachBanDisplayGuard,
build20TurnSchedule,
buildBanPlan,
buildTeamProtectBanRiskMap,
compute2026RoFsMinimaxCore,
computeEloDeconfoundedDraftEdge,
computeSeriesOutcomeProbs,
MIN_LANE_CALL_GAMES,
openPlanBans,
recommendSlotActions,
resolveTeamRolesAndFlex,
ROLES,
simulateBo5PoolErosion,
type SeriesOutcomeProbs
} from "../draft-engine";
import { possessive,roleLabel } from "../i18n";
import type { PoolEntry } from "../types";
import {
  hasPlayerData,
  isComfortPoolEntry,
  isPlanPick,
  isPlanReadyEntry,
  isVetoedBy,
  poolRecordLabel, stageRecord, reasonWinPct } from "../player-data";
import { getSeasonTeam, type RosterSeason, ROSTERS_2027 } from "../roster/season-roster";
import { buildSideOrderAdvice, type SideOrderAdvice } from "./side-advice";
import type {
EvidenceSplits,
Bo5GamePlan,
Empirical2026FirstSelection,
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
TeamsIndexBundle
} from "../types";

import {
classifySideIdentity,
computeCompWinCondition,
computeFiveAxisCompAudit,
summarizeCompMetrics,
type CompIdentityKey,
type FiveAxisCompAudit,
type TeamCompIdentity
} from "./scrim-optimizer";
import { emptyPlayerFallback,primaryRoleOfChampion,resolveBo5GameSelection } from "./shared";

// ============================================================================
// 4. 2026 RIGHT OF FIRST SELECTION (RoFS) 2-STAGE MINIMAX GAME-THEORY SOLVER
// ============================================================================

export type RoFsChoiceId = "blue_map" | "red_map" | "first_pick" | "second_pick";

export interface RoFsMinimaxBranch {
  choiceId: RoFsChoiceId;
  choiceLabel: string;
  stage1Axis: "map_side" | "pick_order";
  oppCounterLabel: string;
  resultingOurSide: MapSide;
  resultingOurIsFp: boolean;
  resultingCellLabel: string;
  /** Guaranteed worst-case (minimax) win probability for US (0..1) */
  ourMinimaxProb: number;
  /** Alternative branch if opponent picks their weaker Stage-2 response (0..1) */
  ourBestCaseProb: number;
  ourEmpiricalRecord: string;
  oppEmpiricalRecord: string;
  isOptimal: boolean;
}

export interface RoFsMinimaxSolution {
  selector: "us" | "opp";
  gameNumber: number;
  recommended: RoFsMinimaxBranch;
  branches: RoFsMinimaxBranch[];
  summaryHeadline: string;
  summaryRationale: string;
  /** Champion access, target protection and opponent habit: kept apart from the measured Win% edge. */
  advice: SideOrderAdvice;
  /** Exact 4 terminal cell probabilities from OUR perspective */
  terminalMatrix: Record<
    "blue_fp" | "blue_sp" | "red_fp" | "red_sp",
    {
      ourWinProb: number;
      ourRecord: string;
      oppRecord: string;
      ourGames: number;
      oppGames: number;
    }
  >;
}

/**
 * Exact 2-Stage Minimax Solver for 2026 Riot First Selection (Map Side != Pick Order).
 * Uses the same learned Win% as Draft; both teams' real GRID side/order splits are reported beside it as k/n.
 * Guarantees mathematical symmetry: P_us(side, fp) + P_opp(!side, !fp) === 1.0000 across Games 1–5.
 */
export function solve2026RoFsMinimax(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  gameNumber: number;
  selector: "us" | "opp";
  burnedFearless?: Set<string>;
  /** Side and order the coach selected for this game; defaults to the plan's default. */
  selection?: { ourMapSide?: MapSide; ourIsFirstPick?: boolean };
  model: DraftModelBundle;
  empirical2026?: Empirical2026FirstSelection;
  locale?: Locale;
}): RoFsMinimaxSolution {
  const { ourTeam, oppTeam, ourLineup, oppLineup, gameNumber, selector, burnedFearless, model, empirical2026 } = params;

  type CellKey = "blue_fp" | "blue_sp" | "red_fp" | "red_sp";
  const cellConfig: Record<CellKey, { side: MapSide; fp: boolean }> = {
    blue_fp: { side: "blue", fp: true },
    blue_sp: { side: "blue", fp: false },
    red_fp: { side: "red", fp: true },
    red_sp: { side: "red", fp: false },
  };

  const fmtRec = (wins: number, games: number) => {
    if (games <= 0) return "0 games";
    const pct = Math.round((wins / games) * 100);
    return `${wins}W–${games - wins}L (${pct}%)`;
  };

  const core = compute2026RoFsMinimaxCore({
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    gameNumber,
    selector,
    burnedFearless,
    model,
  });

  const terminalMatrix = {} as RoFsMinimaxSolution["terminalMatrix"];
  (["blue_fp", "blue_sp", "red_fp", "red_sp"] as const).forEach((key) => {
    const c = core.terminalMatrix[key];
    terminalMatrix[key] = {
      ourWinProb: c.ourWinProb,
      ourRecord: fmtRec(c.ourWins, c.ourGames),
      oppRecord: fmtRec(c.oppWins, c.oppGames),
      ourGames: c.ourGames,
      oppGames: c.oppGames,
    };
  });

  const cellLabel = (side: MapSide, fp: boolean) =>
    `${side === "blue" ? "Blue" : "Red"} + ${fp ? "1st Pick" : "2nd Pick"}`;

  const specs: Array<{
    choiceId: RoFsChoiceId;
    stage1Axis: "map_side" | "pick_order";
    choiceLabel: string;
    optA: { ourCell: CellKey; respLabel: string };
    optB: { ourCell: CellKey; respLabel: string };
  }> =
    selector === "us"
      ? [
          {
            choiceId: "blue_map",
            stage1Axis: "map_side",
            choiceLabel: "Claim Blue Map Side",
            optA: { ourCell: "blue_sp", respLabel: "Opp takes 1st Pick (Red+FP)" },
            optB: { ourCell: "blue_fp", respLabel: "Opp takes 2nd Pick (Red+SP)" },
          },
          {
            choiceId: "first_pick",
            stage1Axis: "pick_order",
            choiceLabel: "Claim 1st Pick (FP1)",
            optA: { ourCell: "red_fp", respLabel: "Opp takes Blue Side (Blue+SP)" },
            optB: { ourCell: "blue_fp", respLabel: "Opp takes Red Side (Red+SP)" },
          },
          {
            choiceId: "second_pick",
            stage1Axis: "pick_order",
            choiceLabel: "Claim 2nd Pick (SP5 Counter)",
            optA: { ourCell: "red_sp", respLabel: "Opp takes Blue Side (Blue+FP)" },
            optB: { ourCell: "blue_sp", respLabel: "Opp takes Red Side (Red+FP)" },
          },
          {
            choiceId: "red_map",
            stage1Axis: "map_side",
            choiceLabel: "Claim Red Map Side",
            optA: { ourCell: "red_sp", respLabel: "Opp takes 1st Pick (Blue+FP)" },
            optB: { ourCell: "red_fp", respLabel: "Opp takes 2nd Pick (Blue+SP)" },
          },
        ]
      : [
          {
            choiceId: "blue_map",
            stage1Axis: "map_side",
            choiceLabel: `${oppTeam.team_name} claims Blue Side`,
            optA: { ourCell: "red_fp", respLabel: "You counter with 1st Pick (Red+FP)" },
            optB: { ourCell: "red_sp", respLabel: "You counter with 2nd Pick (Red+SP)" },
          },
          {
            choiceId: "first_pick",
            stage1Axis: "pick_order",
            choiceLabel: `${oppTeam.team_name} claims 1st Pick (FP1)`,
            optA: { ourCell: "blue_sp", respLabel: "You counter with Blue Side (Blue+SP)" },
            optB: { ourCell: "red_sp", respLabel: "You counter with Red Side (Red+SP)" },
          },
          {
            choiceId: "second_pick",
            stage1Axis: "pick_order",
            choiceLabel: `${oppTeam.team_name} claims 2nd Pick (SP5)`,
            optA: { ourCell: "blue_fp", respLabel: "You counter with Blue Side (Blue+FP)" },
            optB: { ourCell: "red_fp", respLabel: "You counter with Red Side (Red+FP)" },
          },
          {
            choiceId: "red_map",
            stage1Axis: "map_side",
            choiceLabel: `${oppTeam.team_name} claims Red Side`,
            optA: { ourCell: "blue_fp", respLabel: "You counter with 1st Pick (Blue+FP)" },
            optB: { ourCell: "blue_sp", respLabel: "You counter with 2nd Pick (Blue+SP)" },
          },
        ];

  const branches: RoFsMinimaxBranch[] = specs.map((sp) => {
    const bf = core.branchFloors[sp.choiceId];
    const chosen = bf.chosenCell === sp.optA.ourCell ? sp.optA : sp.optB;
    const chosenTerm = terminalMatrix[chosen.ourCell];
    const cfg = cellConfig[chosen.ourCell];

    return {
      choiceId: sp.choiceId,
      choiceLabel: sp.choiceLabel,
      stage1Axis: sp.stage1Axis,
      oppCounterLabel: chosen.respLabel,
      resultingOurSide: cfg.side,
      resultingOurIsFp: cfg.fp,
      resultingCellLabel: cellLabel(cfg.side, cfg.fp),
      ourMinimaxProb: bf.floorProb,
      ourBestCaseProb: bf.bestProb,
      ourEmpiricalRecord: chosenTerm.ourRecord,
      oppEmpiricalRecord: chosenTerm.oppRecord,
      isOptimal: false,
    };
  });

  branches.sort((a, b) =>
    selector === "us"
      ? b.ourMinimaxProb - a.ourMinimaxProb
      : a.ourMinimaxProb - b.ourMinimaxProb
  );
  branches[0].isOptimal = true;
  const recommended = branches[0];

  const recPct = (recommended.ourMinimaxProb * 100).toFixed(1);
  const bluePct = (terminalMatrix.blue_fp.ourWinProb * 100).toFixed(1);
  const redPct = (terminalMatrix.red_fp.ourWinProb * 100).toFixed(1);
  const baseAdvice = buildSideOrderAdvice({
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    burnedFearless,
    gameNumber,
    selection: params.selection,
    model,
    empirical2026,
  });

  // Whoever selects takes side OR order; the other team then decides the rest.
  const pickerTakesSide = recommended.choiceId === "blue_map" || recommended.choiceId === "red_map";
  const planned = resolveBo5GameSelection({
    gameNumber: gameNumber as Bo5GamePlan["gameNumber"],
    ourMapSide: params.selection?.ourMapSide,
    ourIsFirstPick: params.selection?.ourIsFirstPick,
  });
  const expectedOrder = `${recommended.resultingOurIsFp ? "1st" : "2nd"} Pick`;
  const advice: SideOrderAdvice = {
    ...baseAdvice,
    handover:
      selector === "us" && pickerTakesSide
        ? `Taking the side leaves the pick order to ${oppTeam.team_name}: expect ${expectedOrder} for us${
            recommended.resultingOurIsFp === planned.ourIsFirstPick ? "" : ", so prepare that opening too"
          }`
        : null,
  };

  const summaryHeadline =
    selector === "us"
      ? `${recommended.choiceLabel}: ${recPct}% (Blue ${bluePct}% vs Red ${redPct}%)`
      : `Expected Opp Call: ${recommended.choiceLabel} → ${recommended.oppCounterLabel}`;

  const summaryRationale =
    selector === "us"
      ? `Map side carries the measured Win% edge. ${advice.orderAction}. ${advice.handover ? `${advice.handover}. ` : ""}${advice.opponentHabit}. ${advice.pickOrderEvidence}.`
      : `${oppTeam.team_name} gains most from map side, which leaves ${recPct}%. ${advice.orderAction}. ${advice.opponentHabit}. ${advice.pickOrderEvidence}.`;

  return {
    selector,
    gameNumber,
    recommended,
    branches,
    summaryHeadline,
    summaryRationale,
    advice,
    terminalMatrix,
  };
}

// ============================================================================
// 5. DRAFT-TO-MACRO CAUSAL LINKAGES (0 extra JSON bytes — real GRID deltas!)
// ============================================================================

export interface JunglerMacroLinkage {
  champion: string;
  games: number;
  startTopPct: number;
  startTopDeltaPp: number;
  grubsPct: number;
  grubsDeltaPp: number;
  dragonPct: number;
  dragonDeltaPp: number;
  primaryGankLane: "top" | "mid" | "bot" | null;
  topGankCount: number;
  totalGanks: number;
  headlineDelta: string;
}

export interface ChampGoldLinkage {
  champion: string;
  role: Role;
  player: string;
  games: number;
  wins: number;
  wrPct: number;
  avgGd14: number;
  /** Player's own 1v1 lane baseline GD@14 (apples-to-apples vs 1v1 champion GD@14, never 5-player team total). */
  playerBaseGd14: number;
  /** 1v1 Champion GD@14 delta vs this player's own lane average (kept key name for backwards compatibility). */
  gd14DeltaVsTeam: number;
  wrDeltaPp: number;
  splits?: EvidenceSplits;
}

export interface DraftToMacroCausalReport {
  teamBaseGd14: number | null;
  teamBaseWrPct: number;
  teamBaseGrubsPct: number;
  teamBaseDragonPct: number;
  teamBaseTopStartPct: number;
  junglerShifts: JunglerMacroLinkage[];
  championGoldShifts: ChampGoldLinkage[];
}

/**
 * Derives concrete Draft-to-Macro Causal Linkage deltas directly from a team's GRID dossier:
 * 1) How each Jungler pick shifts 0:55 Top-Start, 8:00 Voidgrubs, First Dragon, and First Gank lane vs team baseline;
 * 2) How each priority Champion pick (n >= 3) shifts 14-minute Gold Diff (GD@14 Δ) and Win Rate vs team baseline.
 */
export function computeDraftToMacroLinkages(
  team: TeamDossier,
  _locale: Locale = "en"
): DraftToMacroCausalReport {
  const baseGrubs = team.macro.first_grubs.rate;
  const baseDragon = team.macro.first_dragon.rate;
  const baseTopStart = team.macro.jungle_start_top.rate;
  const baseGd14 = team.macro.avg_gd14;
  const baseWr = team.macro.games > 0 ? team.macro.wins / team.macro.games : 0.5;

  const junglerShifts: JunglerMacroLinkage[] = Object.entries(team.macro.jungler_plan_reads ?? {})
    .filter(([, j]) => j.games >= 2)
    .map(([champion, j]) => {
      const startTopPct = Math.round(j.start_top_prob * 100);
      const grubsPct = Math.round(j.first_grubs_prob * 100);
      const dragonPct = Math.round(j.first_dragon_prob * 100);
      const startTopDeltaPp = Math.round((j.start_top_prob - baseTopStart) * 100);
      const grubsDeltaPp = Math.round((j.first_grubs_prob - baseGrubs) * 100);
      const dragonDeltaPp = Math.round((j.first_dragon_prob - baseDragon) * 100);
      const totalGanks =
        (j.gank_counts?.top ?? 0) + (j.gank_counts?.mid ?? 0) + (j.gank_counts?.bot ?? 0);
      const topGankCount = j.primary_gank_lane ? j.gank_counts?.[j.primary_gank_lane] ?? 0 : 0;

      // Pick the strongest causal shift for headline callout
      const candidates: Array<{ abs: number; text: string }> = [
        {
          abs: Math.abs(grubsDeltaPp),
          text: `Grubs ${grubsDeltaPp >= 0 ? "+" : ""}${grubsDeltaPp}pp (${grubsPct}%)`,
        },
        {
          abs: Math.abs(dragonDeltaPp),
          text: `Drake ${dragonDeltaPp >= 0 ? "+" : ""}${dragonDeltaPp}pp (${dragonPct}%)`,
        },
        {
          abs: Math.abs(startTopDeltaPp),
          text: `Top Start ${startTopDeltaPp >= 0 ? "+" : ""}${startTopDeltaPp}pp (${startTopPct}%)`,
        },
      ];
      candidates.sort((a, b) => b.abs - a.abs);

      return {
        champion,
        games: j.games,
        startTopPct,
        startTopDeltaPp,
        grubsPct,
        grubsDeltaPp,
        dragonPct,
        dragonDeltaPp,
        primaryGankLane: totalGanks >= MIN_LANE_CALL_GAMES ? j.primary_gank_lane : null,
        topGankCount,
        totalGanks,
        headlineDelta: candidates[0].text,
      };
    })
    .sort(
      (a, b) =>
        Math.max(Math.abs(b.grubsDeltaPp), Math.abs(b.dragonDeltaPp), Math.abs(b.startTopDeltaPp)) -
          Math.max(Math.abs(a.grubsDeltaPp), Math.abs(a.dragonDeltaPp), Math.abs(a.startTopDeltaPp)) ||
        b.games - a.games
    );

  const allRosterProfiles = [
    ...Object.values(team.active_lineup ?? {}),
    ...(team.substitutes ?? []),
    ...(team.former_players ?? []),
  ];
  const champRows = team.explorer.scenarios.all?.champion_picks ?? [];
  const championGoldShifts: ChampGoldLinkage[] = champRows
    .filter((c) => c.picks >= 3 && c.avg_gd14 !== null)
    .map((c) => {
      const avgGd14 = Math.round(c.avg_gd14!);
      // Apples-to-apples: `c.avg_gd14` is 1v1 player lane GD@14, so compare against that player's
      // own 1v1 lane average (NOT the 5-player team total `team.macro.avg_gd14`!).
      const matchedProfile =
        allRosterProfiles.find((p) => p.player_name === c.player && p.role === c.role) ??
        allRosterProfiles.find((p) => p.player_name === c.player) ??
        team.active_lineup?.[c.role];
      const playerBaseGd14 =
        matchedProfile?.avg_gd14 !== null && matchedProfile?.avg_gd14 !== undefined
          ? Math.round(matchedProfile.avg_gd14)
          : 0;
      const gd14DeltaVsTeam = Math.round(avgGd14 - playerBaseGd14);
      const wrPct = Math.round(c.wr * 100);
      const wrDeltaPp = Math.round((c.wr - baseWr) * 100);
      return {
        champion: c.champion,
        role: c.role,
        player: c.player,
        games: c.picks,
        wins: c.wins,
        wrPct,
        avgGd14,
        playerBaseGd14,
        gd14DeltaVsTeam,
        wrDeltaPp,
        splits: c.splits,
      };
    })
    .sort((a, b) => Math.abs(b.gd14DeltaVsTeam) - Math.abs(a.gd14DeltaVsTeam));

  return {
    teamBaseGd14: baseGd14 !== null ? Math.round(baseGd14) : null,
    teamBaseWrPct: Math.round(baseWr * 100),
    teamBaseGrubsPct: Math.round(baseGrubs * 100),
    teamBaseDragonPct: Math.round(baseDragon * 100),
    teamBaseTopStartPct: Math.round(baseTopStart * 100),
    junglerShifts,
    championGoldShifts,
  };
}


export type FearlessClassKey = "frontline" | "engage" | "marksman";

export interface FearlessClassCounter {
  key: FearlessClassKey;
  label: string;
  total: number;
  unavailableCount: number;
  remaining: number;
  isLow: boolean;
}

export interface FearlessVaultEconomy {
  uniqueBurned: FearlessBurnRecord[];
  burnedByRole: Record<Role, FearlessBurnRecord[]>;
  burnedCounts: Record<Role, number>;
  classes: FearlessClassCounter[];
}

/**
 * Classifies Hard Fearless burned champions by primary role and computes live Tier-1
 * remaining class economy (Frontline/Tank, Hard Engage, Marksman/Bot) for Games 2-5.
 */
export const FEARLESS_META_PRESENCE_MIN = 0.14;

/**
 * Single Source of Truth predicate for Fearless Vault meta class survival filters,
 * shared identically by `computeFearlessVaultEconomy` (`ChampionGrid` compact strip)
 * and `DraftCockpitView`'s interactive Hard Fearless Vault matrix (0 count drift!).
 */
export function matchesFearlessVaultMetaClass(
  c: ChampionModelEntry,
  key: "frontline" | "engage" | "marksman" | "ap_carry"
): boolean {
  if (c.patch_presence < FEARLESS_META_PRESENCE_MIN) return false;
  if (key === "frontline") return c.frontline >= 2;
  if (key === "engage") return c.engage >= 3;
  if (key === "marksman") return (c.active_role_probs.bot ?? 0) >= 0.35;
  return (
    c.damage === "AP" &&
    ((c.active_role_probs.mid ?? 0) >= 0.35 ||
      (c.active_role_probs.top ?? 0) >= 0.35 ||
      (c.active_role_probs.jungle ?? 0) >= 0.35)
  );
}

export function computeFearlessVaultEconomy(params: {
  burnedFearless: FearlessBurnRecord[];
  unavailable: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
}): FearlessVaultEconomy {
  const { burnedFearless, unavailable, model } = params;

  const uniqueBurned: FearlessBurnRecord[] = [];
  const burnedByRole: Record<Role, FearlessBurnRecord[]> = {
    top: [],
    jungle: [],
    mid: [],
    bot: [],
    support: [],
  };
  const seenBurned = new Set<string>();
  for (const b of burnedFearless) {
    if (seenBurned.has(b.champion)) continue;
    seenBurned.add(b.champion);
    uniqueBurned.push(b);
    const role = b.role ?? primaryRoleOfChampion(model.champions[b.champion]);
    burnedByRole[role].push(b);
  }

  const burnedCounts: Record<Role, number> = {
    top: burnedByRole.top.length,
    jungle: burnedByRole.jungle.length,
    mid: burnedByRole.mid.length,
    bot: burnedByRole.bot.length,
    support: burnedByRole.support.length,
  };

  const allMeta = Object.values(model.champions).filter(
    (c) => c.patch_presence >= FEARLESS_META_PRESENCE_MIN
  );

  const buildClass = (
    key: FearlessClassKey,
    en: string,
    predicate: (c: ChampionModelEntry) => boolean
  ): FearlessClassCounter => {
    const pool = allMeta.filter(predicate);
    const total = pool.length;
    const remaining = pool.filter((c) => !unavailable.has(c.name)).length;
    const unavailableCount = total - remaining;
    const lowThreshold = Math.max(2, Math.floor(total * 0.35));
    return {
      key,
      label: en,
      total,
      unavailableCount,
      remaining,
      isLow: total > 0 && remaining <= lowThreshold,
    };
  };

  const classes: FearlessClassCounter[] = [
    buildClass("frontline", "Meta Frontline", (c) => matchesFearlessVaultMetaClass(c, "frontline")),
    buildClass("engage", "Hard Engage", (c) => matchesFearlessVaultMetaClass(c, "engage")),
    buildClass("marksman", "Meta Bot / ADC", (c) => matchesFearlessVaultMetaClass(c, "marksman")),
  ];

  return { uniqueBurned, burnedByRole, burnedCounts, classes };
}

// ============================================================================
// 12. BO5 PER-GAME COMP IDENTITY & 3-BAN ROLE PINCH STRESS TEST (V7.1 Phase 2)
// ============================================================================

export type Bo5CompWarningCode =
  | "thin_front"
  | "low_engage"
  | "all_ad"
  | "heavy_ap"
  | "zero_carry"
  | "low_waveclear";

export interface Bo5GameCompRead {
  gameNumber: number;
  ready: boolean;
  pickCount: number;
  identityKey: CompIdentityKey;
  shortLabel: string;
  fullLabel: string;
  warnings: Array<{ code: Bo5CompWarningCode; label: string }>;
  isBalanced: boolean;
}

const COMP_SHORT_LABELS: Record<CompIdentityKey, string> = {
  early_snowball: "Snowball",
  hard_dive: "Hard Dive",
  front_to_back_scale: "5v5 Scale",
  poke_siege: "Poke Siege",
  split_131: "1-3-1 Split",
  pick_tempo: "Pick Tempo",
  tank_stall: "0-Carry Stall",
  utility_stall: "0-Carry Utility",
  balanced_skirmish: "2v2 Skirmish",
};

/**
 * Classifies each planned Bo5 game's Comp Identity (Dive / 5v5 Scale / Poke / Snowball)
 * and surfaces structural red flags (Thin Frontline, Low Engage, 4+ AD, Heavy AP).
 */
export function summarizeBo5GameComps(params: {
  plans: Bo5GamePlan[];
  model: DraftModelBundle;
  locale?: Locale;
}): Bo5GameCompRead[] {
  const { plans, model, locale = "en" } = params;

  return plans.map((gp) => {
    const picks = ROLES.map((r) => gp.ourPicks[r]).filter((x): x is string => Boolean(x));
    const pickCount = picks.length;
    const identity = classifySideIdentity(picks, model, locale);
    const metrics = summarizeCompMetrics(picks, model);
    const ready = metrics.n >= 3;
    const warnings: Bo5GameCompRead["warnings"] = [];

    if (ready) {
      let adW = 0;
      let apW = 0;
      let mixW = 0;
      let roleTrueCarries = 0;
      for (const r of ROLES) {
        const ch = gp.ourPicks[r];
        const cm = ch ? model.champions[ch] : undefined;
        if (!cm) continue;
        const dmgScale = r === "support" ? 0.25 : 1.0;
        const isSeraBot = r === "bot" && ch === "Seraphine";
        if (isSeraBot) apW += 1.0;
        else if (cm.damage === "AD") adW += dmgScale;
        else if (cm.damage === "AP") apW += dmgScale;
        else if (cm.damage === "MIX") {
          adW += 0.5 * dmgScale;
          apW += 0.5 * dmgScale;
          mixW += 1;
        }
        if (r !== "support" && (isSeraBot || isTrueCarryThreat(cm))) roleTrueCarries++;
      }

      if (metrics.n >= 4 && (metrics.trueCarries === 0 || (metrics.n >= 5 && roleTrueCarries === 0))) {
        warnings.push({ code: "zero_carry", label: "0 Carries" });
      }
      if (
        (metrics.n >= 4 &&
          (metrics.sumFront <= 2 ||
            (metrics.trueTanks === 0 && (metrics.sumFront < 5 || metrics.maxFront <= 1)))) ||
        (metrics.n === 3 && metrics.sumFront <= 1)
      ) {
        warnings.push({ code: "thin_front", label: "Thin Front" });
      }
      if (metrics.avgs.engage < 0.9) {
        warnings.push({ code: "low_engage", label: "Low Engage" });
      }
      if (metrics.n >= 4 && metrics.sumWaveclear <= 4) {
        warnings.push({ code: "low_waveclear", label: "Low Clear" });
      }
      const hasCarry = metrics.carryCount > 0 && !(metrics.n >= 5 && roleTrueCarries === 0);
      if (
        hasCarry &&
        (adW >= 4.0 ||
          (metrics.n >= 4 && metrics.dmg.ad >= 4 && metrics.dmg.ap === 0) ||
          (metrics.n >= 5 && adW >= 1.0 && apW < 0.5 && mixW === 0))
      ) {
        warnings.push({ code: "all_ad", label: "Full AD" });
      } else if (
        hasCarry &&
        (apW >= 4.0 ||
          (metrics.n >= 4 && metrics.dmg.ap >= 4 && metrics.dmg.ad === 0) ||
          (metrics.n >= 5 && apW >= 1.0 && adW < 0.5 && mixW === 0))
      ) {
        warnings.push({ code: "heavy_ap", label: "Heavy AP" });
      }
    }

    return {
      gameNumber: gp.gameNumber,
      ready,
      pickCount,
      identityKey: identity.key,
      shortLabel: COMP_SHORT_LABELS[identity.key],
      fullLabel: identity.label,
      warnings,
      isBalanced: ready && warnings.length === 0,
    };
  });
}

export interface RolePinchChampSnap {
  champion: string;
  games: number;
  wins: number;
  wrPct: number;
}

export interface RolePinchStressResult {
  gameNumber: number;
  role: Role;
  teamName: string;
  playerName: string;
  banCount: number;
  burnedPrior: string[];
  simulatedBans: RolePinchChampSnap[];
  survivingComfort: RolePinchChampSnap[];
  survivingFallback: RolePinchChampSnap[];
  /** Coach-marked picks without 3+ stage games. The opponent cannot know them, so they are never in `simulatedBans`. */
  coachAdded: string[];
  severity: "broken" | "strained" | "safe" | "no_data";
  verdictLine: string;
}

/** "4W–2L" ("8W–4L · 67%" from 10 games), or the coach label when the pick has no stage record of its own. */
function pivotRecord(p: PoolEntry, damage?: string): string {
  const dmg = damage ? ` · ${damage}` : "";
  if (p.coachReady) return `${poolRecordLabel(p)}${dmg}`;
  return `${stageRecord(p.wins, p.games)}${dmg}`;
}

/**
 * Simulates a targeted N-ban Role Pinch (default 3 bans) in Bo5 Game `gameNumber`
 * after removing all champions burned in Games 1..(gameNumber - 1) of the Bo5 plan.
 */
export function simulateRolePinchStressTest(params: {
  team: TeamDossier;
  lineup?: Partial<Record<Role, PlayerProfile>>;
  plans: Bo5GamePlan[];
  gameNumber: number;
  role: Role;
  banCount?: number;
  model: DraftModelBundle;
  locale?: Locale;
}): RolePinchStressResult {
  const { team, lineup, plans, gameNumber, role, banCount = 3, model, locale = "en" } = params;
  const safeGame = Math.max(1, Math.min(5, gameNumber));
  const safeBans = Math.max(1, Math.min(5, banCount));
  const player = lineup?.[role] ?? team.active_lineup?.[role] ?? emptyPlayerFallback(role);
  const pool = player.pool ?? [];

  const priorBurnSet = new Set<string>();
  for (const gp of plans) {
    if (gp.gameNumber >= safeGame) continue;
    for (const r of ROLES) {
      if (gp.ourPicks[r]) priorBurnSet.add(gp.ourPicks[r]!);
      if (gp.oppExpected[r]) priorBurnSet.add(gp.oppExpected[r]!);
    }
  }

  // Filter pool to genuinely role-legal champions so 1-2 game off-role pockets (e.g. Anivia/Galio/Varus TOP)
  // never hijack Role Pinch target bans or fallbacks even if low global sample inflates secondary active_role_probs.
  const roleLegalPool = pool.filter((p) => {
    const rp = model.champions[p.champion]?.active_role_probs;
    const roleP = rp?.[role] ?? 0;
    const maxOtherRoleP = Math.max(
      0,
      ...ROLES.filter((r) => r !== role).map((r) => rp?.[r] ?? 0)
    );
    if (isPlanReadyEntry(p)) return true;
    return roleP >= 0.35 && roleP >= maxOtherRoleP * 0.65;
  });
  const burnedPrior = roleLegalPool.filter((p) => priorBurnSet.has(p.champion)).map((p) => p.champion);

  // Rank remaining unburned pool picks by real coaching ban threat:
  // Strictly prioritize proven winning 3+ game comfort picks before 1-2 game picks or 0%-WR traps!
  const pinchTier = (p: (typeof pool)[number]): number => {
    if (isPlanPick(p, 3, 0.45)) return 2;
    if (p.games >= 3 && p.wins > 0) return 1;
    if (p.games >= 2 && p.wins === 0) return -1;
    return 0;
  };
  const banThreatScore = (p: (typeof pool)[number]): number => {
    const pres = model.champions[p.champion]?.patch_presence ?? 0;
    const isZeroWrTrap = p.games >= 2 && p.wins === 0;
    const winBonus = p.wins > 0 ? p.raw_wr * 3.0 + Math.min(3, p.wins) * 0.6 : 0;
    const volBonus = Math.min(8, p.games) * 0.45;
    return (isZeroWrTrap ? -5.0 : 0) + winBonus + volBonus + pres * 1.5;
  };
  const openPool = roleLegalPool
    .filter((p) => !priorBurnSet.has(p.champion))
    .sort((a, b) => {
      const ta = pinchTier(a);
      const tb = pinchTier(b);
      if (tb !== ta) return tb - ta;
      const sa = banThreatScore(a);
      const sb = banThreatScore(b);
      if (Math.abs(sb - sa) > 1e-6) return sb - sa;
      if (b.games !== a.games) return b.games - a.games;
      return b.raw_wr - a.raw_wr;
    });

  const toSnap = (p: (typeof openPool)[number]): RolePinchChampSnap => ({
    champion: p.champion,
    games: p.games,
    wins: p.wins,
    wrPct: Math.round(p.raw_wr * 100),
  });

  const coachAdded = openPool.filter((p) => p.coachReady && !isComfortPoolEntry(p)).map((p) => p.champion);
  const coachAddedSet = new Set(coachAdded);
  const simulatedBans = openPool.filter((p) => !coachAddedSet.has(p.champion)).slice(0, safeBans).map(toSnap);
  const bannedSet = new Set(simulatedBans.map((b) => b.champion));
  const remainingAfterPinch = openPool.filter((p) => !bannedSet.has(p.champion) && !coachAddedSet.has(p.champion));

  const survivingComfort = remainingAfterPinch.filter(isComfortPoolEntry).map(toSnap);
  const survivingFallback = remainingAfterPinch.filter((p) => !isComfortPoolEntry(p)).map(toSnap);

  const severity: RolePinchStressResult["severity"] =
    !pool.some((p) => p.games > 0)
      ? "no_data"
      : survivingComfort.length + coachAdded.length === 0
        ? "broken"
        : survivingComfort.length + coachAdded.length === 1
          ? "strained"
          : "safe";

  const roleStr = roleLabel(role, locale);
  const actualBans = simulatedBans.length;
  const banPhrase =
    actualBans === 0
      ? `Prior Fearless burns alone in Game ${safeGame}`
      : `${actualBans} ${roleStr} ${actualBans === 1 ? "ban" : "bans"} in Game ${safeGame}`;
  let verdictLine = "";
  const addedNote =
    coachAdded.length > 0 ? ` Coach-added and unknown to the opponent: ${coachAdded.join(", ")}.` : "";
  if (severity === "no_data") {
    verdictLine = `No GRID stage games for ${player.player_name} in this role, so the pool cannot be stress-tested.`;
  } else if (severity === "broken") {
    const fallbackClause =
      survivingFallback.length > 0
          ? "forced onto 1–2 game fallbacks or off-pool."
          : "zero logged fallbacks remain — forced completely off-pool.";
    verdictLine = `${banPhrase} exhaust all of ${possessive(player.player_name)} 3+ game comfort picks — ${fallbackClause}`;
  } else if (severity === "strained" && survivingComfort.length === 0) {
    verdictLine = `${banPhrase} exhaust all of ${possessive(player.player_name)} 3+ game comfort picks.`;
  } else if (severity === "strained") {
    const topQual =
      survivingComfort[0].wrPct > 50 ? "winning" : survivingComfort[0].wrPct < 45 ? "losing" : "proven";
    verdictLine = `${banPhrase} squeeze ${player.player_name} down to 1 ${topQual} comfort pick (${survivingComfort[0].champion}, ${survivingComfort[0].wins}W–${survivingComfort[0].games - survivingComfort[0].wins}L) — prime Rotation 1 deny/steal target.`;
  } else {
    const winningComfort = survivingComfort.filter((c) => c.wrPct >= 45).length;
    const comfortLabel =
      winningComfort === survivingComfort.length
        ? "comfort picks"
        : `comfort picks (3+ games, ${survivingComfort.length - winningComfort} with a losing record)`;
    verdictLine = `${player.player_name} survives a ${actualBans}-ban ${roleStr} pinch in Game ${safeGame} with ${survivingComfort.length} ${comfortLabel} still open.`;
  }

  return {
    gameNumber: safeGame,
    role,
    teamName: team.team_name,
    playerName: player.player_name,
    banCount: safeBans,
    burnedPrior,
    simulatedBans,
    survivingComfort,
    survivingFallback,
    coachAdded,
    severity,
    verdictLine: verdictLine + addedNote,
  };
}

export function computeAllRolePinchSummary(params: {
  team: TeamDossier;
  lineup?: Partial<Record<Role, PlayerProfile>>;
  plans: Bo5GamePlan[];
  gameNumber: number;
  banCount?: number;
  model: DraftModelBundle;
  locale?: Locale;
}): Record<Role, RolePinchStressResult> {
  const out = {} as Record<Role, RolePinchStressResult>;
  for (const role of ROLES) {
    out[role] = simulateRolePinchStressTest({ ...params, role });
  }
  return out;
}

export function formatRolePinchDirective(result: RolePinchStressResult, locale: Locale = "en"): string {
  const targetedComfortBans = result.simulatedBans.filter(
    (ban) => ban.games >= 3
  ).length;
  const provenPicksLeft = result.survivingComfort.length;
  const role = roleLabel(result.role, locale);

  if (result.severity === "no_data") {
    return `${result.playerName} (${role}): no GRID stage games, no pinch read.`;
  }

  if (provenPicksLeft === 0 && targetedComfortBans === 0) {
    return `${result.playerName} (${role}) enters Game ${result.gameNumber} with no comfort picks (3+ games) left — no targeted bans needed.`;
  }

  if (provenPicksLeft === 0) {
    return `${targetedComfortBans} targeted ${targetedComfortBans === 1 ? "ban closes" : "bans close"} ${result.playerName} (${role})'s 3+ game pool by Game ${result.gameNumber} — 0 comfort picks left.`;
  }

  return `${targetedComfortBans} targeted ${targetedComfortBans === 1 ? "ban leaves" : "bans leave"} ${result.playerName} (${role}) with ${provenPicksLeft} comfort ${provenPicksLeft === 1 ? "pick" : "picks"} by Game ${result.gameNumber}.`;
}

// ============================================================================
// 13. MULTI-BRANCH SCENARIO TREE (BRANCH A / B / C DIFF ENGINE, V7.1 Phase 2)
// ============================================================================

export type DraftBranchId = "A" | "B" | "C";

export interface DraftBranchSnapshot {
  id: DraftBranchId;
  name: string;
  savedAt: string;
  filledCount: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  actions: string[];
  ourRoleOverrides: Partial<Record<string, Role>>;
  oppRoleOverrides: Partial<Record<string, Role>>;
  ourPicks: string[];
  oppPicks: string[];
  ourBans: string[];
  oppBans: string[];
  projectedProb: number;
  /** False when a pick has no pro data in its role; older saved branches have no value and count as supported. */
  winPctSupported?: boolean;
  netDraftEdgePct: number;
  ourAxesWon: number;
  oppAxesWon: number;
  redFlagCount: number;
}

export interface DraftBranchComparison {
  identical: boolean;
  sharedMoves: number;
  firstDivergence: {
    index: number;
    seq: number;
    label: string;
    champA: string;
    champB: string;
  } | null;
  ourPicksOnlyA: string[];
  ourPicksOnlyB: string[];
  oppPicksOnlyA: string[];
  oppPicksOnlyB: string[];
  probDeltaPp: number;
  draftEdgeDeltaPp: number;
  axisNetDelta: number;
  sideOrderChanged: boolean;
  summaryLine: string;
}

/**
 * Compares any two Live Draft scenario branches (or a saved branch vs the current live board),
 * pinpointing exact first divergence turn, pick differences, 5-axis edge swing, and win-prob delta.
 */
export function compareDraftBranches(params: {
  branchA: Pick<
    DraftBranchSnapshot,
    | "name"
    | "actions"
    | "ourMapSide"
    | "ourIsFirstPick"
    | "ourPicks"
    | "oppPicks"
    | "projectedProb"
    | "winPctSupported"
    | "netDraftEdgePct"
    | "ourAxesWon"
    | "oppAxesWon"
  >;
  branchB: Pick<
    DraftBranchSnapshot,
    | "name"
    | "actions"
    | "ourMapSide"
    | "ourIsFirstPick"
    | "ourPicks"
    | "oppPicks"
    | "projectedProb"
    | "winPctSupported"
    | "netDraftEdgePct"
    | "ourAxesWon"
    | "oppAxesWon"
  >;
  schedule: DraftTurnSlot[];
  locale?: Locale;
}): DraftBranchComparison {
  const { branchA, branchB, schedule } = params;

  const orderFlipped = branchA.ourIsFirstPick !== branchB.ourIsFirstPick;
  const sideOrderChanged =
    branchA.ourMapSide !== branchB.ourMapSide || orderFlipped;

  let sharedMoves = 0;
  let firstDivergence: DraftBranchComparison["firstDivergence"] = null;
  const maxLen = Math.max(branchA.actions.length, branchB.actions.length, 20);

  for (let i = 0; i < maxLen; i++) {
    const a = branchA.actions[i] ?? "";
    const b = branchB.actions[i] ?? "";
    if (a === b) {
      if (a) sharedMoves++;
    } else if (!firstDivergence) {
      const slot = schedule[i];
      firstDivergence = {
        index: i,
        seq: slot?.seq ?? i + 1,
        label: orderFlipped ? `#${i + 1}` : slot?.label ?? `#${i + 1}`,
        champA: a || "Empty",
        champB: b || "Empty",
      };
    }
  }

  const setOurA = new Set(branchA.ourPicks);
  const setOurB = new Set(branchB.ourPicks);
  const setOppA = new Set(branchA.oppPicks);
  const setOppB = new Set(branchB.oppPicks);

  const ourPicksOnlyA = branchA.ourPicks.filter((c) => !setOurB.has(c));
  const ourPicksOnlyB = branchB.ourPicks.filter((c) => !setOurA.has(c));
  const oppPicksOnlyA = branchA.oppPicks.filter((c) => !setOppB.has(c));
  const oppPicksOnlyB = branchB.oppPicks.filter((c) => !setOppA.has(c));

  const probDeltaPp = Number(((branchB.projectedProb - branchA.projectedProb) * 100).toFixed(1));
  const draftEdgeDeltaPp = Number((branchB.netDraftEdgePct - branchA.netDraftEdgePct).toFixed(1));
  const axisNetDelta =
    branchB.ourAxesWon - branchB.oppAxesWon - (branchA.ourAxesWon - branchA.oppAxesWon);

  const evalChanged =
    Math.abs(probDeltaPp) >= 0.05 ||
    Math.abs(draftEdgeDeltaPp) >= 0.05 ||
    axisNetDelta !== 0;

  const identical =
    !firstDivergence &&
    !sideOrderChanged &&
    !evalChanged &&
    ourPicksOnlyA.length === 0 &&
    ourPicksOnlyB.length === 0 &&
    oppPicksOnlyA.length === 0 &&
    oppPicksOnlyB.length === 0;

  const fmtPp = (v: number): string => {
    if (branchA.winPctSupported === false || branchB.winPctSupported === false) return "Win%: no data to compare";
    if (Math.abs(v) < 0.05) return "0.0pp";
    return `${v > 0 ? "+" : ""}${v.toFixed(1)}pp`;
  };

  let summaryLine = "";
  if (identical) {
    summaryLine = `${branchA.name} and ${branchB.name} are identical right now.`;
  } else if (orderFlipped) {
    const aOrder = branchA.ourIsFirstPick ? "FP" : "SP";
    const bOrder = branchB.ourIsFirstPick ? "FP" : "SP";
    summaryLine = `Pick order flipped (${aOrder} → ${bOrder})${firstDivergence ? ` · Turn ${firstDivergence.seq} differs: ${firstDivergence.champA} → ${firstDivergence.champB}` : ""} (${fmtPp(probDeltaPp)}).`;
  } else if (firstDivergence) {
    summaryLine = `Diverges at Turn ${firstDivergence.seq} (${firstDivergence.label}): ${firstDivergence.champA} → ${firstDivergence.champB} (${fmtPp(probDeltaPp)}).`;
  } else if (sideOrderChanged) {
    summaryLine = `Same champions under different map side (${fmtPp(probDeltaPp)}).`;
  } else {
    summaryLine = `Same moves, different Flex assignment or model weighting (${fmtPp(probDeltaPp)}).`;
  }

  return {
    identical,
    sharedMoves,
    firstDivergence,
    ourPicksOnlyA,
    ourPicksOnlyB,
    oppPicksOnlyA,
    oppPicksOnlyB,
    probDeltaPp,
    draftEdgeDeltaPp,
    axisNetDelta,
    sideOrderChanged,
    summaryLine,
  };
}


// ============================================================================
// 16. DEEP-SERIES HARD FEARLESS DECAY (G1–2 -> G3–5 REAL TELEMETRY READ)
// ============================================================================

export interface TeamDeepSeriesDecayRead {
  teamId: string;
  teamName: string;
  g12Games: number;
  g12Wins: number;
  g12WrPct: number | null;
  g12AvgGd14: number | null;
  g12TopArchetype: string | null;
  g35Games: number;
  g35Wins: number;
  g35WrPct: number | null;
  g35AvgGd14: number | null;
  g35TopArchetype: string | null;
  wrDeltaPp: number | null;
  gd14Delta: number | null;
  verdict: "surges" | "decays" | "steady" | "low_sample";
  verdictLabel: string;
  /** Separately scoped active-coaching-regime G3+ DNA (distinct denominator from full dossier!). */
  regimeDna: {
    games: number;
    comfortRetentionPct: number | null;
    archetypePivotPct: number | null;
  } | null;
}

export interface MatchupDeepSeriesComparison {
  ours: TeamDeepSeriesDecayRead;
  opp: TeamDeepSeriesDecayRead;
  edgeSide: "ours" | "opp" | "even";
  summaryLine: string;
}

function formatArchetypeLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return raw
    .split("_")
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * Computes exact game-weighted Games 1–2 vs Fearless Games 3–5 win-rate and GD@14m shift
 * from verified `explorer.game_number_splits`, while keeping active-regime `coach_dna.fearless_g3_plus`
 * explicitly scoped with its own denominator so sample sizes are never conflated.
 */
export function computeDeepSeriesDecayRead(
  team: TeamDossier,
  format: SeriesFormat = "bo5"
): TeamDeepSeriesDecayRead {
  const lateTag = format === "bo3" ? "G3" : "G3–5";
  const splits = team.explorer?.game_number_splits ?? [];
  const g1 = splits.find((s) => /^Game\s*1$/i.test(s.label.trim()));
  const g2 = splits.find((s) => /^Game\s*2$/i.test(s.label.trim()));
  const g35 = splits.find((s) => /G3|3[–-]5/i.test(s.label));

  const earlySlices = [g1, g2].filter((s): s is NonNullable<typeof s> => Boolean(s && s.games > 0));
  const g12Games = earlySlices.reduce((acc, s) => acc + s.games, 0);
  const g12Wins = earlySlices.reduce((acc, s) => acc + s.wins, 0);
  const g12WrPct = g12Games > 0 ? Math.round((g12Wins / g12Games) * 100) : null;

  let gdWeightedSum = 0;
  let gdWeightedGames = 0;
  for (const s of earlySlices) {
    if (s.avg_gd14 !== null && s.avg_gd14 !== undefined && Number.isFinite(s.avg_gd14)) {
      gdWeightedSum += s.avg_gd14 * s.games;
      gdWeightedGames += s.games;
    }
  }
  const g12AvgGd14 = gdWeightedGames > 0 ? Math.round(gdWeightedSum / gdWeightedGames) : null;

  const dominantEarly = [...earlySlices].sort((a, b) => b.games - a.games)[0];
  const g12TopArchetype = formatArchetypeLabel(dominantEarly?.top_archetype);

  const g35Games = g35?.games ?? 0;
  const g35Wins = g35?.wins ?? 0;
  const g35WrPct = g35Games > 0 ? Math.round((g35Wins / g35Games) * 100) : null;
  const g35AvgGd14 =
    g35 && g35.avg_gd14 !== null && g35.avg_gd14 !== undefined && Number.isFinite(g35.avg_gd14)
      ? Math.round(g35.avg_gd14)
      : null;
  const g35TopArchetype = formatArchetypeLabel(g35?.top_archetype);

  const hasReliableSample = g12Games >= 3 && g35Games >= 3;
  const wrDeltaPp =
    hasReliableSample && g12WrPct !== null && g35WrPct !== null
      ? g35WrPct - g12WrPct
      : null;
  const gd14Delta =
    hasReliableSample && g12AvgGd14 !== null && g35AvgGd14 !== null
      ? g35AvgGd14 - g12AvgGd14
      : null;

  let verdict: TeamDeepSeriesDecayRead["verdict"] = "low_sample";
  let verdictLabel = g35Games > 0 ? `Small ${lateTag} sample (n=${g35Games})` : `No ${lateTag} games`;
  if (hasReliableSample) {
    const wrDrop = (wrDeltaPp ?? 0) <= -8;
    const gdDrop = (gd14Delta ?? 0) <= -300;
    const wrSurge = (wrDeltaPp ?? 0) >= 6;
    const gdSurge = (gd14Delta ?? 0) >= 250;
    if ((wrDrop && (gd14Delta ?? 0) <= 0) || (gdDrop && (wrDeltaPp ?? 0) <= 2) || (wrDeltaPp ?? 0) <= -10) {
      verdict = "decays";
      verdictLabel =
        (wrDeltaPp ?? 0) <= -10 && (gd14Delta ?? 0) > 0
          ? `WR dips in ${lateTag}`
          : wrDrop || (wrDeltaPp ?? 0) <= -5
            ? `Decays in ${lateTag}`
            : "Early-game dips (WR steady)";
    } else if ((wrSurge && (gd14Delta ?? 0) >= 0) || (gdSurge && (wrDeltaPp ?? 0) >= -2)) {
      verdict = "surges";
      verdictLabel =
        wrSurge || (wrDeltaPp ?? 0) >= 5
          ? `Surges in ${lateTag}`
          : "Early-game surges (WR steady)";
    } else {
      verdict = "steady";
      verdictLabel = `Steady in ${lateTag}`;
    }
  }

  const rawDna = team.coach_dna?.fearless_g3_plus;
  const regimeDna =
    rawDna && rawDna.games >= 3
      ? {
          games: rawDna.games,
          comfortRetentionPct:
            rawDna.comfort_retention_rate !== null && rawDna.comfort_retention_rate !== undefined
              ? Math.round(rawDna.comfort_retention_rate * 100)
              : null,
          archetypePivotPct:
            rawDna.archetype_pivot_rate !== null && rawDna.archetype_pivot_rate !== undefined
              ? Math.round(rawDna.archetype_pivot_rate * 100)
              : null,
        }
      : null;

  return {
    teamId: team.team_id,
    teamName: team.team_name,
    g12Games,
    g12Wins,
    g12WrPct,
    g12AvgGd14,
    g12TopArchetype,
    g35Games,
    g35Wins,
    g35WrPct,
    g35AvgGd14,
    g35TopArchetype,
    wrDeltaPp,
    gd14Delta,
    verdict,
    verdictLabel,
    regimeDna,
  };
}

export function computeMatchupDeepSeriesComparison(
  ourTeam: TeamDossier,
  oppTeam: TeamDossier,
  format: SeriesFormat = "bo5"
): MatchupDeepSeriesComparison {
  const lateTag = format === "bo3" ? "G3" : "G3–5";
  const ours = computeDeepSeriesDecayRead(ourTeam, format);
  const opp = computeDeepSeriesDecayRead(oppTeam, format);

  const fmtGd = (v: number | null) =>
    v === null ? "—" : `${v >= 0 ? "+" : ""}${v}g`;
  const fmtDeltaPp = (v: number | null) =>
    v === null ? "" : `${v >= 0 ? "+" : ""}${v}pp WR`;

  const ourScore =
    ours.verdict === "low_sample"
      ? null
      : (ours.wrDeltaPp ?? 0) + (ours.gd14Delta ?? 0) / 45;
  const oppScore =
    opp.verdict === "low_sample"
      ? null
      : (opp.wrDeltaPp ?? 0) + (opp.gd14Delta ?? 0) / 45;

  let edgeSide: "ours" | "opp" | "even" = "even";
  if (ourScore !== null && oppScore !== null) {
    if (ourScore - oppScore >= 6) edgeSide = "ours";
    else if (oppScore - ourScore >= 6) edgeSide = "opp";
  }

  let summaryLine: string;
  if (ours.verdict === "low_sample" && opp.verdict === "low_sample") {
    summaryLine = `Limited Fearless ${lateTag} history (${ours.teamName} n=${ours.g35Games}, ${opp.teamName} n=${opp.g35Games}) — rely on Monte Carlo pool erosion.`;
  } else if (edgeSide === "ours") {
    const oppDropNote =
      opp.verdict === "decays"
        ? `${opp.teamName} fades in ${lateTag} (${fmtDeltaPp(opp.wrDeltaPp)}, ${fmtGd(opp.gd14Delta)} @14m)`
        : `${opp.teamName} posts ${opp.g35WrPct ?? "—"}% (${fmtGd(opp.g35AvgGd14)} @14m) in ${lateTag}`;
    const ourHoldNote =
      ours.verdict === "surges"
        ? `${ours.teamName} improves (${fmtDeltaPp(ours.wrDeltaPp)}, ${fmtGd(ours.gd14Delta)} @14m)`
        : `${ours.teamName} holds ${ours.g35WrPct ?? "—"}% (${fmtGd(ours.g35AvgGd14)} @14m)`;
    const wrEdgeClear =
      Math.abs(ours.wrDeltaPp ?? 0) >= 5 || Math.abs(opp.wrDeltaPp ?? 0) >= 5;
    summaryLine = wrEdgeClear
      ? `Deep-series history: ${oppDropNote}, while ${ourHoldNote} — historical ${lateTag} split favors ${ours.teamName}.`
      : `Early-game ${lateTag} trend: ${oppDropNote}, while ${ourHoldNote} — historical ${lateTag} gold trend favors ${ours.teamName} (weigh alongside deep-series pool depth above).`;
  } else if (edgeSide === "opp") {
    const ourDropNote =
      ours.verdict === "decays"
        ? `${ours.teamName} dips in ${lateTag} (${fmtDeltaPp(ours.wrDeltaPp)}, ${fmtGd(ours.gd14Delta)} @14m)`
        : `${ours.teamName} posts ${ours.g35WrPct ?? "—"}% (${fmtGd(ours.g35AvgGd14)} @14m) in ${lateTag}`;
    summaryLine = `Close early: ${ourDropNote} while ${opp.teamName} holds stronger ${lateTag} form (${opp.g35WrPct ?? "—"}%, ${fmtGd(opp.g35AvgGd14)} @14m).`;
  } else {
    summaryLine = `Balanced ${lateTag} resilience: ${ours.teamName} ${ours.g35WrPct ?? "—"}% (${fmtGd(ours.g35AvgGd14)} @14m, n=${ours.g35Games}) vs ${opp.teamName} ${opp.g35WrPct ?? "—"}% (${fmtGd(opp.g35AvgGd14)} @14m, n=${opp.g35Games}).`;
  }

  return { ours, opp, edgeSide, summaryLine };
}

/**
 * Detects cross-season mirror-player overlaps (e.g. Dhokla on 2026 LYON & 2025 100 Thieves,
 * Berserker on 2026 LYON & 2025 DN FREECS) so coaches receive an explicit warning banner.
 */
export function findMirrorPlayers(
  ourLineup: Record<Role, PlayerProfile> | undefined,
  oppLineup: Record<Role, PlayerProfile> | undefined
): Array<{ playerId: string; playerName: string; ourRole: Role; oppRole: Role }> {
  if (!ourLineup || !oppLineup) return [];
  const oppById = new Map<string, { role: Role; name: string }>();
  for (const r of ROLES) {
    const pl = oppLineup[r];
    if (pl?.player_id) oppById.set(pl.player_id, { role: r, name: pl.player_name });
  }
  const out: Array<{ playerId: string; playerName: string; ourRole: Role; oppRole: Role }> = [];
  for (const r of ROLES) {
    const pl = ourLineup[r];
    if (!pl?.player_id) continue;
    const hit = oppById.get(pl.player_id);
    if (hit) {
      out.push({
        playerId: pl.player_id,
        playerName: pl.player_name,
        ourRole: r,
        oppRole: hit.role,
      });
    }
  }
  return out;
}

// ============================================================================
// PER-GAME DEEP BLUEPRINT (Bo3 & Bo5): Predicted Phase-1 Bans (6), Live Win%,
// Comp Clash Story, Synergy Highlights, Enemy Threat Watch & 1-Click Backup Pivot
// ============================================================================

export interface SeriesPredictedBan {
  champion: string;
  role: Role;
  probabilityPct: number;
  /** 2-ply value of our own planned ban (pp). Absent on opponent forecasts. */
  evPp?: number;
  reason: string;
  /** Distinguishes calibrated V4.6 single-turn softmax probabilities from Hard Fearless rule overrides. */
  sourceTag?: "model" | "pinch" | "choke";
  threatensPlannedRole?: Role;
  threatensPlannedPlayer?: string;
}

export interface SeriesContingencyPivot {
  threatenedChamp: string;
  role: Role;
  playerName: string;
  reason: string;
  backupChamp: string;
  backupReason: string;
  /** Coupled cross-lane rebalance when the backup flips carry damage (e.g. BOT -> Ziggs AP + MID -> Yone AD). */
  pairedSwap?: {
    role: Role;
    playerName: string;
    fromChamp: string;
    toChamp: string;
    reason: string;
  };
}

export interface SeriesEnemyThreatRead {
  champion: string;
  role: Role;
  playerName: string;
  games: number;
  wrPct: number | null;
}

export interface SeriesGameBlueprint {
  gameNumber: number;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  priorBurnedCount: number;
  winProb: number;
  baselineProb: number;
  netDraftEdgePct: number;
  probBand: [number, number];
  pregameBreakdown: DraftEdgeBreakdown["pregameBreakdown"];
  factorsPct: DraftEdgeBreakdown["factorsPct"];
  structuralRisk: DraftEdgeBreakdown["structuralRisk"];
  coachRule: DraftEdgeBreakdown["coachRule"];
  ourPredictedBans: SeriesPredictedBan[];
  oppPredictedBans: SeriesPredictedBan[];
  ourIdentity: TeamCompIdentity;
  oppIdentity: TeamCompIdentity;
  winCondHeadline: string;
  clashPlan: string;
  clockOwner: "ours" | "opp" | "even";
  ourExecutionLabel: string;
  oppExecutionLabel: string;
  fiveAxis: FiveAxisCompAudit;
  contingencyPivot: SeriesContingencyPivot | null;
  enemyTopThreat: SeriesEnemyThreatRead | null;
}

export interface SeriesFullBlueprintReport {
  format: "bo3" | "bo5";
  outcomeProbs: SeriesOutcomeProbs;
  games: SeriesGameBlueprint[];
}

/**
 * Largest-remainder (Hamilton) integer rounding so displayed series scoreline percentages
 * (e.g. 2–0, 2–1, 1–2, 0–2) ALWAYS sum to exactly 100% instead of drifting to 99% or 101%.
 */
export function roundProbsTo100(probs: number[]): number[] {
  if (probs.length === 0) return [];
  const clean = probs.map((p) => (Number.isFinite(p) && p > 0 ? p : 0));
  const total = clean.reduce((a, b) => a + b, 0);
  if (total <= 0) return clean.map(() => 0);
  const scaled = clean.map((p) => (p / total) * 100);
  const floors = scaled.map((v) => Math.floor(v));
  let remainder = 100 - floors.reduce((a, b) => a + b, 0);
  const order = scaled
    .map((v, idx) => ({ idx, frac: v - floors[idx] }))
    .sort((a, b) => (Math.abs(b.frac - a.frac) > 1e-9 ? b.frac - a.frac : a.idx - b.idx));
  for (let i = 0; i < order.length && remainder > 0; i++, remainder--) {
    floors[order[i].idx] += 1;
  }
  return floors;
}

/**
 * Computes full coach-grade tactical intelligence for every game in a Fearless Bo3 (3 games)
 * or Fearless Bo5 (5 games) blueprint using our live V4.5 FISTA+GBDT ban predictor, symmetric
 * 15-feature Win% model, 5-Axis Comp Audit, 5v5 Synergy engine, and Hard Fearless prior burns.
 */
export function computeSeriesGameBlueprints(params: {
  plans: Bo5GamePlan[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  format?: "bo3" | "bo5";
  locale?: Locale;
}): SeriesFullBlueprintReport {
  const { plans, ourTeam, oppTeam, model, locale = "en" } = params;
  const ourLineup = params.ourLineup ?? ourTeam.active_lineup;
  const oppLineup = params.oppLineup ?? oppTeam.active_lineup;
  const format = params.format ?? (plans.length <= 3 ? "bo3" : "bo5");
  const maxGames = format === "bo3" ? 3 : 5;
  const scopedPlans = plans.slice(0, maxGames);

  const oppP1Bans = model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {};
  const ourProtectMap = buildTeamProtectBanRiskMap(ourTeam, ourLineup);
  const allPlannedChamps = new Set<string>();
  for (const gp of scopedPlans) {
    for (const r of ROLES) {
      if (gp.ourPicks[r]) allPlannedChamps.add(gp.ourPicks[r]!);
      if (gp.oppExpected[r]) allPlannedChamps.add(gp.oppExpected[r]!);
    }
  }

  const priorBurned = new Set<string>();
  const priorBansUs = new Set<string>();
  const priorBansOpp = new Set<string>();
  const games: SeriesGameBlueprint[] = [];

  for (let gi = 0; gi < scopedPlans.length; gi++) {
    const gp = scopedPlans[gi];
    const gameNum = gp.gameNumber;
    const sel = resolveBo5GameSelection(gp);
    const ourPicks = ROLES.map((r) => gp.ourPicks[r]).filter((x): x is string => Boolean(x));
    const oppPicks = ROLES.map((r) => gp.oppExpected[r]).filter((x): x is string => Boolean(x));

    const ourOverrides: Partial<Record<string, Role>> = {};
    const oppOverrides: Partial<Record<string, Role>> = {};
    for (const r of ROLES) {
      if (gp.ourPicks[r]) ourOverrides[gp.ourPicks[r]!] = r;
      if (gp.oppExpected[r]) oppOverrides[gp.oppExpected[r]!] = r;
    }

    // 1. Live Symmetric Game k Win Probability
    const edge = computeEloDeconfoundedDraftEdge({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide: sel.ourMapSide,
      ourIsFirstPick: sel.ourIsFirstPick,
      gameNumber: gameNum,
      ourPicks,
      oppPicks,
      ourRoleOverrides: ourOverrides,
      oppRoleOverrides: oppOverrides,
      burnedFearless: new Set(priorBurned),
      comfortSlider: 50,
      model,
      locale,
    });

    // 2. Predicted Phase-1 Bans (3 Our Target Bans + 3 Opponent Target Bans vs Us) respecting prior Hard Fearless burns!
    const sched = build20TurnSchedule(
      sel.ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id,
      sel.ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id
    );
    const oppBanSlot = sched.find((s) => s.type === "ban" && s.teamId === oppTeam.team_id) ?? sched[1];

    const ourPlannedSet = new Set(ourPicks);
    const oppPlannedSet = new Set(oppPicks);
    const banPlan = buildBanPlan({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      burned: priorBurned,
      gameNumber: gameNum,
      model,
    });

    const formatBlueprintBanReason = (
      champ: string,
      rawReason: string,
      actingTeamName: string,
      actingP1BansMap: Record<string, number>
    ): string => {
      const quotedPct = reasonWinPct(rawReason);
      const cm = model.champions[champ];
      if (quotedPct !== null && quotedPct < 45 && cm && cm.patch_ban_rate >= 0.15) {
        const habitRate = actingP1BansMap[champ] ?? 0;
        if (habitRate >= 0.12) {
          return `${actingTeamName} ${Math.round(habitRate * 100)}% P1 ban habit · ${Math.round(cm.patch_ban_rate * 100)}% patch ban`;
        }
        return `${Math.round(cm.patch_ban_rate * 100)}% patch ban · ${presenceLabel(cm.patch_presence, [ourTeam, oppTeam], "Tier-1 presence")}`;
      }
      return rawReason;
    };

    const banSourceTag = (tags: string[]): "model" | "pinch" | "choke" =>
      tags.includes("Fearless Pinch")
        ? "pinch"
        : tags.includes("Class Choke")
          ? "choke"
          : "model";

    const ourPredictedBans: SeriesPredictedBan[] = openPlanBans(banPlan, priorBurned, ourPlannedSet)
      .slice(0, 3)
      .map((b) => ({
        champion: b.champion,
        role: b.role,
        probabilityPct: Math.round(b.imitationPct),
        evPp: b.evPp,
        reason: b.why,
        sourceTag: banSourceTag(b.suggestion.tags),
      }));

    const oppBanUnavail = new Set<string>([
      ...priorBurned,
      ...oppPlannedSet,
      ...ourPredictedBans.map((b) => b.champion),
    ]);
    const oppBanRaw = recommendSlotActions({
      slot: oppBanSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: [],
      oppPicks: [],
      priorSeriesBansByActing: new Set(priorBansOpp),
      priorSeriesBansByOpp: new Set(priorBansUs),
      unavailable: oppBanUnavail,
      comfortSlider: 50,
      model,
      limit: 12,
      locale,
    });
    const oppBanGuarded = applyCoachBanDisplayGuard({
      suggestions: oppBanRaw,
      ourTeam: oppTeam,
      ourLineup: oppLineup,
      oppTeam: ourTeam,
      oppLineup: ourLineup,
      slotPhase: 1,
      unavailable: oppBanUnavail,
      burnedCount: priorBurned.size,
      model,
      limit: 8,
      locale,
    });
    // Never predict the opponent banning a champion they are simultaneously expected to pick in this same game
    const oppCleanBans = [
      ...oppBanGuarded.filter((b) => b.safeToBan !== false && !oppPlannedSet.has(b.champion)),
      ...oppBanGuarded.filter((b) => !oppPlannedSet.has(b.champion)),
      ...oppBanGuarded.filter((b) => oppPlannedSet.has(b.champion)),
    ]
      .filter((b, idx, arr) => arr.findIndex((x) => x.champion === b.champion) === idx)
      .slice(0, 3);
    const oppPredictedBans: SeriesPredictedBan[] = oppCleanBans.map((b) => {
      const hitRole = ROLES.find((r) => gp.ourPicks[r] === b.champion);
      return {
        champion: b.champion,
        role: b.role,
        probabilityPct: Math.round(b.probability * 100),
        reason: formatBlueprintBanReason(b.champion, b.reason, oppTeam.team_name, oppP1Bans),
        sourceTag: banSourceTag(b.tags),
        threatensPlannedRole: hitRole,
        threatensPlannedPlayer: hitRole ? ourLineup[hitRole]?.player_name : undefined,
      };
    });

    // 3. Full 5-Axis Comp Audit & Win Condition Story
    const ourRes = resolveTeamRolesAndFlex(ourPicks, model, ourTeam, ourLineup, locale, ourOverrides);
    const oppRes = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, locale, oppOverrides);
    const fiveAxis = computeFiveAxisCompAudit({
      ourPicks,
      oppPicks,
      ourResolved: ourRes.resolvedPicks,
      oppResolved: oppRes.resolvedPicks,
      ourRoleOverrides: ourOverrides,
      oppRoleOverrides: oppOverrides,
      ourTeam,
      oppTeam,
      model,
      locale,
    });
    const winCond = computeCompWinCondition({
      ourPicks,
      oppPicks,
      ourRoleOverrides: ourOverrides,
      oppRoleOverrides: oppOverrides,
      ourTeam,
      oppTeam,
      model,
      locale,
    });

    // 4. Contingency Backup Pivot for our most ban/steal-threatened planned pick in Game k
    let threatenedEntry: { role: Role; champ: string; reason: string; severity: number } | null = null;
    for (const r of ROLES) {
      const ch = gp.ourPicks[r];
      if (!ch) continue;
      const inOppTop3 = oppPredictedBans.find((b) => b.champion === ch);
      const p1Rate = oppP1Bans[ch] ?? 0;
      const againstUs = ourProtectMap.get(ch) ?? 0;
      const oppShared = oppLineup[r]?.pool.find((p) => p.champion === ch);
      let sev = 0;
      let why = "";
      if (inOppTop3) {
        sev = 3 + inOppTop3.probabilityPct / 100;
        why =
          inOppTop3.sourceTag === "pinch"
            ? `Flagged as ${possessive(oppTeam.team_name)} Game ${gameNum} Fearless Pinch ban`
            : inOppTop3.sourceTag === "choke"
              ? `Flagged as ${possessive(oppTeam.team_name)} Game ${gameNum} Class Choke ban`
              : `In ${possessive(oppTeam.team_name)} predicted Game ${gameNum} Phase-1 bans (${inOppTop3.probabilityPct}% B1)`;
      } else if (p1Rate >= 0.14 || againstUs >= 0.24) {
        sev = 2 + Math.max(p1Rate, againstUs);
        why =
          p1Rate >= 0.14
            ? `${oppTeam.team_name} Phase-1 bans ${ch} ${Math.round(p1Rate * 100)}% of games`
            : `Target-banned against ${ourTeam.team_name} in ${Math.round(againstUs * 100)}% of games`;
      } else if (oppShared && oppShared.games >= 3 && oppShared.raw_wr >= 0.5) {
        sev = 1.2 + oppShared.games / 20;
        why = `Contested priority — ${oppLineup[r]?.player_name} is ${oppShared.wins}W–${oppShared.games - oppShared.wins}L (${oppShared.games} games) on ${ch}`;
      }
      if (sev > (threatenedEntry?.severity ?? 0)) {
        threatenedEntry = { role: r, champ: ch, reason: why, severity: sev };
      }
    }

    let contingencyPivot: SeriesContingencyPivot | null = null;
    if (threatenedEntry) {
      const r = threatenedEntry.role;
      const blocked = new Set<string>([
        ...allPlannedChamps,
        ...priorBurned,
        ...ourPredictedBans.map((b) => b.champion),
        ...oppPredictedBans.map((b) => b.champion),
      ]);
      // Never pivot into a champion that immediately triggers a High Ban Risk Linter warning!
      for (const [ch, rate] of Object.entries(oppP1Bans)) {
        if (rate >= 0.14) blocked.add(ch);
      }
      for (const [ch, rate] of ourProtectMap.entries()) {
        if (rate >= 0.24) blocked.add(ch);
      }
      const starter = ourLineup[r];
      const origCm = model.champions[threatenedEntry.champ];
      const otherRolePicks: Partial<Record<Role, string>> = {};
      for (const rr of ROLES) {
        if (rr !== r && gp.ourPicks[rr]) otherRolePicks[rr] = gp.ourPicks[rr];
      }
      const otherChamps = Object.values(otherRolePicks).filter((x): x is string => Boolean(x));
      const otherHasTank = otherChamps.some((ch) => isTruePrimaryTank(model.champions[ch]));
      const needTankBackup = Boolean(origCm && isTruePrimaryTank(origCm) && !otherHasTank);
      const calcDmgWeights = (picksByRole: Partial<Record<Role, string>>) => {
        let adW = 0;
        let apW = 0;
        let mixW = 0;
        let frontSum = 0;
        let engSum = 0;
        let waveSum = 0;
        let trueCarries = 0;
        let trueTanks = 0;
        let maxFront = 0;
        for (const rr of ROLES) {
          const ch = picksByRole[rr];
          if (!ch) continue;
          const cm = model.champions[ch];
          if (!cm) continue;
          const w = rr === "support" ? 0.25 : 1.0;
          if (cm.damage === "AD") adW += w;
          else if (cm.damage === "AP") apW += w;
          else if (cm.damage === "MIX") {
            adW += 0.5 * w;
            apW += 0.5 * w;
            mixW += 1;
          }
          if (rr !== "support" && isTrueCarryThreat(cm)) trueCarries++;
          if (isTruePrimaryTank(cm)) trueTanks++;
          if (cm.frontline > maxFront) maxFront = cm.frontline;
          frontSum += cm.frontline;
          engSum += cm.engage;
          waveSum += cm.waveclear ?? cm.range_poke;
        }
        return { adW, apW, mixW, frontSum, engSum, waveSum, trueCarries, trueTanks, maxFront };
      };
      const origStats = calcDmgWeights(gp.ourPicks);
      const oppEngageSum = oppPicks.reduce((a, ch) => a + (model.champions[ch]?.engage ?? 0), 0);
      const isKalistaSupCompat = (sup: string | undefined): boolean =>
        Boolean(
          sup &&
            (ENGAGE_TANK_SUPS.has(sup) ||
              sup === "Renata Glasc" ||
              sup === "Neeko" ||
              sup === "Taric")
        );
      const isHypotheticalCompSafe = (
        hypothetical: Partial<Record<Role, string>>,
        requireTankCheck: boolean
      ): boolean => {
        const hypPicks = Object.values(hypothetical).filter((x): x is string => Boolean(x));
        const hyp = calcDmgWeights(hypothetical);
        const hypBotCm = hypothetical.bot ? model.champions[hypothetical.bot] : undefined;
        const hypMidCm = hypothetical.mid ? model.champions[hypothetical.mid] : undefined;
        // Zero-ADC Double-AP guard: never leave AP Bot paired with AP Mid or <= 1.0 AD weight!
        if (
          hypBotCm?.damage === "AP" &&
          (hypMidCm?.damage === "AP" || hyp.adW <= 1.0)
        ) {
          return false;
        }
        if (requireTankCheck && hyp.trueTanks === 0) return false;
        // Preserve mixed AD/AP & carry balance whenever original 5-man comp had balanced damage
        if (hypPicks.length >= 4) {
          if (origStats.trueCarries >= 1 && hyp.trueCarries === 0) return false;
          if (origStats.adW >= 0.5 && origStats.apW >= 0.5) {
            if ((hyp.adW < 0.5 && hyp.mixW === 0) || (hyp.apW < 0.5 && hyp.mixW === 0)) return false;
            if (hyp.adW >= 4.0 || hyp.apW >= 4.0) return false;
          }
          // Preserve frontline / tank floor whenever original comp had frontline (4-layer SSoT)
          const origHadFront =
            origStats.frontSum > 2 &&
            (origStats.trueTanks >= 1 || (origStats.frontSum >= 5 && origStats.maxFront >= 2));
          if (origHadFront) {
            if (hyp.frontSum <= 2 || (hyp.trueTanks === 0 && (hyp.frontSum < 5 || hyp.maxFront <= 1))) {
              return false;
            }
          }
          // Preserve hard engage & waveclear floors so Plan-B Swap NEVER triggers Linter warnings
          if (origStats.engSum >= 5 && hyp.engSum <= 4) return false;
          if (origStats.waveSum >= 5 && hyp.waveSum <= 4) return false;
        }
        // Preserve Kalista + engage/save support rule
        if (hypothetical.bot === "Kalista" && hypothetical.support && !isKalistaSupCompat(hypothetical.support)) {
          return false;
        }
        // Preserve Sejuani 2-melee ally threshold
        if (hypPicks.includes("Sejuani")) {
          const origMelees = ourPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
          const nextMelees = hypPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
          if ((ourPicks.includes("Sejuani") && origMelees >= 2 && nextMelees < 2) || (!ourPicks.includes("Sejuani") && nextMelees < 2)) {
            return false;
          }
        }
        // Reject explicit Bot-Sup anti-synergy warnings (e.g. Kalista + Karma, Ezreal + Lulu, Ziggs + Lulu)
        if (hypothetical.bot && hypothetical.support) {
          const duo = evaluateBotSupDuo(hypothetical.bot, hypothetical.support, oppEngageSum, hypPicks, model, locale);
          if (duo.warning) return false;
        }
        // F-15: Never introduce brand-new 5v5 Synergy warnings (e.g. losing Yasuo knockup, Baron burn, or objective zone control)
        if (hypPicks.length >= 5) {
          const hypSyn = evaluateCompSynergySide(hypPicks, oppPicks, model, locale, hypothetical);
          if (hypSyn.warnings.length > (fiveAxis.synergyAudit?.ours.warnings.length ?? 0)) {
            return false;
          }
        }
        return true;
      };

      const isCompSafeBackup = (candName: string): boolean => {
        const cm = model.champions[candName];
        if (!cm) return false;
        const hypothetical: Partial<Record<Role, string>> = { ...otherRolePicks, [r]: candName };
        // Extra guard when replacing an AD Bot with an AP Bot in a single slot
        const midDmg = otherRolePicks.mid ? model.champions[otherRolePicks.mid]?.damage : undefined;
        if (
          r === "bot" &&
          cm.damage === "AP" &&
          origCm?.damage !== "AP" &&
          midDmg === "AP"
        ) {
          return false;
        }
        return isHypotheticalCompSafe(hypothetical, needTankBackup);
      };

      const starterPoolEligible = (starter?.pool ?? []).filter((p) => {
        if (blocked.has(p.champion)) return false;
        const cm = model.champions[p.champion];
        if (!cm) return false;
        if (cm.patch_presence < 0.03 && p.games < 3) return false;
        const roleOk = (cm.active_role_probs[r] ?? 0) >= 0.35 || (isPlanPick(p, 3, 0.5));
        if (!roleOk) return false;
        return Boolean(p.coachReady) || (p.wins > 0 && p.raw_wr >= 0.48);
      });
      const scorePoolBackup = (p: (typeof starterPoolEligible)[number]): number => {
        const cm = model.champions[p.champion];
        const ebWr = p.eb_wr ?? (p.wins + 2.0) / (p.games + 4.0);
        const sampleScore = Math.log1p(p.games) * (0.55 + 1.65 * Math.max(0, ebWr - 0.35));
        const metaScore = (cm?.patch_presence ?? 0) * 1.15 + Math.min(0.65, (cm?.pro_picks ?? 0) / 110);
        const sameDmgBonus = origCm && cm && cm.damage === origCm.damage ? 0.35 : 0;
        const tinySamplePenalty = p.games === 1 && (cm?.pro_picks ?? 0) < 15 ? -0.9 : 0;
        // F-15: Incorporate live Win% & 5v5 Synergy delta so Plan-B prefers pivots without Win%/Syn drops!
        const hypMap: Partial<Record<Role, string>> = { ...otherRolePicks, [r]: p.champion };
        const hypPicks = ROLES.map((rr) => hypMap[rr]).filter((x): x is string => Boolean(x));
        const hypOv: Partial<Record<string, Role>> = {};
        for (const rr of ROLES) {
          if (hypMap[rr]) hypOv[hypMap[rr]!] = rr;
        }
        const hypEdge = computeEloDeconfoundedDraftEdge({
          ourTeam,
          oppTeam,
          ourLineup,
          oppLineup,
          ourMapSide: sel.ourMapSide,
          ourIsFirstPick: sel.ourIsFirstPick,
          gameNumber: gp.gameNumber,
          ourPicks: hypPicks,
          oppPicks,
          ourRoleOverrides: hypOv,
          oppRoleOverrides: oppOverrides,
          burnedFearless: priorBurned,
          comfortSlider: 50,
          model,
          locale,
        });
        const winDeltaPp = (hypEdge.coachRule.rankProb - edge.coachRule.rankProb) * 100;
        const winGuardAdj = winDeltaPp < -2.0 ? winDeltaPp * 0.45 : winDeltaPp * 0.18;
        return sampleScore + metaScore + sameDmgBonus + tinySamplePenalty + winGuardAdj;
      };
      const sortPoolBest = (list: typeof starterPoolEligible) =>
        [...list].sort((a, b) => scorePoolBackup(b) - scorePoolBackup(a))[0];

      const compSafePool = starterPoolEligible.filter((p) => isCompSafeBackup(p.champion));
      const multiGameSafePool = compSafePool.filter((p) => p.games >= 2);
      const provenCompSafePool = compSafePool.filter(
        (p) => p.games >= 2 || (model.champions[p.champion]?.pro_picks ?? 0) >= 15
      );
      const effectiveSafePool = provenCompSafePool.length > 0 ? provenCompSafePool : compSafePool;

      // Priority 1: Clean 1-slot proven (>=2g) comp-safe comfort pivot (least draft disruption).
      const bestMultiGame1Slot = needTankBackup
        ? sortPoolBest(multiGameSafePool.filter((p) => isTruePrimaryTank(model.champions[p.champion])))
        : sortPoolBest(multiGameSafePool);

      // Priority 2: Coupled 2-lane Cross-Role Rebalance (BOT AP <-> MID AD or MID AD <-> BOT/TOP AP)
      // when 1-slot proven (>=2g) comfort is exhausted, rescuing proven comfort without creating Zero-ADC or Full-AD!
      type PairedCandidate = {
        primary: (typeof starterPoolEligible)[number];
        partnerRole: Role;
        partnerEntry: (typeof starterPoolEligible)[number];
        partnerFrom: string;
        score: number;
      };
      let bestPairedPivot: PairedCandidate | null = null;
      if (!bestMultiGame1Slot && !needTankBackup && (r === "bot" || r === "mid")) {
        const flippedPrimaries = starterPoolEligible.filter((p) => {
          if (p.games < 2) return false;
          const cm = model.champions[p.champion];
          if (!cm) return false;
          if (r === "bot") return cm.damage === "AP" && origCm?.damage !== "AP";
          return cm.damage === "AD" && origCm?.damage === "AP";
        });
        const partnerSpecs: Array<{ partnerRole: Role; needDmg: "AD" | "AP" }> =
          r === "bot"
            ? [{ partnerRole: "mid", needDmg: "AD" }]
            : [
                { partnerRole: "bot", needDmg: "AP" },
                { partnerRole: "top", needDmg: "AP" },
              ];
        for (const prim of flippedPrimaries) {
          for (const { partnerRole, needDmg } of partnerSpecs) {
            const partnerFrom = gp.ourPicks[partnerRole];
            if (!partnerFrom) continue;
            const partnerStarter = ourLineup[partnerRole];
            const partnerOrigCm = model.champions[partnerFrom];
            const partnerWasSoleTank = Boolean(
              partnerOrigCm &&
                isTruePrimaryTank(partnerOrigCm) &&
                !ROLES.some(
                  (rr) =>
                    rr !== partnerRole &&
                    rr !== r &&
                    gp.ourPicks[rr] &&
                    isTruePrimaryTank(model.champions[gp.ourPicks[rr]!])
                )
            );
            const partnerPool = (partnerStarter?.pool ?? []).filter((pp) => {
              if (pp.champion === prim.champion || blocked.has(pp.champion)) return false;
              const pcm = model.champions[pp.champion];
              if (!pcm) return false;
              if (pcm.damage !== needDmg) return false;
              if (partnerRole !== "support" && !isTrueCarryThreat(pcm)) return false;
              if (partnerWasSoleTank && !isTruePrimaryTank(pcm)) return false;
              if (pcm.patch_presence < 0.03 && pp.games < 3) return false;
              const pRoleOk = (pcm.active_role_probs[partnerRole] ?? 0) >= 0.35 || (isPlanPick(pp, 3, 0.5));
              if (!pRoleOk) return false;
              if (pp.games >= 2) return pp.wins > 0 && pp.raw_wr >= 0.45;
              return pp.wins === 1 && pcm.pro_picks >= 15;
            });
            for (const pp of partnerPool) {
              const hyp: Partial<Record<Role, string>> = {
                ...otherRolePicks,
                [r]: prim.champion,
                [partnerRole]: pp.champion,
              };
              if (!isHypotheticalCompSafe(hyp, origStats.trueTanks >= 1)) continue;
              const pairScore =
                scorePoolBackup(prim) +
                Math.log1p(pp.games) * (0.55 + 1.45 * Math.max(0, (pp.eb_wr ?? pp.raw_wr) - 0.35)) +
                (pp.games >= 2 ? 0.5 : 0);
              if (!bestPairedPivot || pairScore > bestPairedPivot.score) {
                bestPairedPivot = {
                  primary: prim,
                  partnerRole,
                  partnerEntry: pp,
                  partnerFrom,
                  score: pairScore,
                };
              }
            }
          }
        }
      }

      // Priority 3: Clean 1-slot 1-game proven comp-safe comfort (when no 2g single or paired rebalance exists)
      const bestSingleGame1Slot = !bestMultiGame1Slot && !bestPairedPivot
        ? needTankBackup
          ? sortPoolBest(effectiveSafePool.filter((p) => isTruePrimaryTank(model.champions[p.champion])))
          : sortPoolBest(effectiveSafePool)
        : undefined;

      const bestBackup = bestMultiGame1Slot ?? bestSingleGame1Slot;

      if (bestBackup) {
        contingencyPivot = {
          threatenedChamp: threatenedEntry.champ,
          role: r,
          playerName: starter?.player_name ?? roleLabel(r, locale),
          reason: threatenedEntry.reason,
          backupChamp: bestBackup.champion,
          backupReason: `${starter?.player_name ?? roleLabel(r, locale)} ${pivotRecord(bestBackup)} · unburned`,
        };
      } else if (bestPairedPivot) {
        const { primary, partnerRole, partnerEntry, partnerFrom } = bestPairedPivot;
        const partnerStarter = ourLineup[partnerRole];
        const partnerName = partnerStarter?.player_name ?? roleLabel(partnerRole, locale);
        const primDmg = model.champions[primary.champion]?.damage ?? "AP";
        const partnerDmg = model.champions[partnerEntry.champion]?.damage ?? "AD";
        contingencyPivot = {
          threatenedChamp: threatenedEntry.champ,
          role: r,
          playerName: starter?.player_name ?? roleLabel(r, locale),
          reason: threatenedEntry.reason,
          backupChamp: primary.champion,
          backupReason: `${starter?.player_name ?? roleLabel(r, locale)} ${pivotRecord(primary, primDmg)} · unburned`,
          pairedSwap: {
            role: partnerRole,
            playerName: partnerName,
            fromChamp: partnerFrom,
            toChamp: partnerEntry.champion,
            reason: `Rebalances ${partnerDmg} ${roleLabel(partnerRole, locale)} alongside ${primDmg} ${roleLabel(r, locale)} (${partnerName} ${partnerEntry.coachReady ? poolRecordLabel(partnerEntry) : `${partnerEntry.wins}W–${partnerEntry.games - partnerEntry.wins}L, ${partnerEntry.games} ${partnerEntry.games === 1 ? "game" : "games"}`})`,
          },
        };
      } else {
        const metaCandidates = Object.values(model.champions).filter((cm) => {
          if (blocked.has(cm.name) || isVetoedBy(starter, cm.name)) return false;
          if ((cm.active_role_probs[r] ?? 0) < 0.45 || cm.pro_picks < 15 || cm.patch_presence < 0.04) return false;
          if (needTankBackup && !isTruePrimaryTank(cm)) return false;
          const stHit = starter?.pool?.find((p) => p.champion === cm.name);
          if (stHit && stHit.games >= 2 && stHit.wins === 0) return false;
          return true;
        });
        const safeMetaCandidates = metaCandidates.filter((cm) => isCompSafeBackup(cm.name));
        const rankedMeta = safeMetaCandidates.sort(
          (a, b) => b.patch_presence * (b.active_role_probs[r] ?? 0) - a.patch_presence * (a.active_role_probs[r] ?? 0)
        );
        const metaBackup = rankedMeta[0];
        if (metaBackup) {
          contingencyPivot = {
            threatenedChamp: threatenedEntry.champ,
            role: r,
            playerName: starter?.player_name ?? roleLabel(r, locale),
            reason: threatenedEntry.reason,
            backupChamp: metaBackup.name,
            backupReason: `${presenceLabel(metaBackup.patch_presence, [ourTeam, oppTeam], "active-patch presence")} · comp-safe & unburned`,
          };
        }
      }
    }

    // 5. Top Enemy Threat in Game k's expected opponent lineup
    let enemyTopThreat: SeriesEnemyThreatRead | null = null;
    let bestThreatScore = -1;
    for (const r of ROLES) {
      const ch = gp.oppExpected[r];
      if (!ch) continue;
      const oppPl = oppLineup[r];
      const hit = oppPl?.pool.find((p) => p.champion === ch);
      const gamesCnt = hit?.games ?? 0;
      const wr = hit ? hit.raw_wr : 0.5;
      const score = gamesCnt * (0.45 + wr) + (model.champions[ch]?.patch_presence ?? 0) * 4;
      if (score > bestThreatScore) {
        bestThreatScore = score;
        enemyTopThreat = {
          champion: ch,
          role: r,
          playerName: oppPl?.player_name ?? roleLabel(r, locale),
          games: gamesCnt,
          wrPct: hit ? Math.round(hit.raw_wr * 100) : null,
        };
      }
    }

    games.push({
      gameNumber: gameNum,
      ourMapSide: sel.ourMapSide,
      ourIsFirstPick: sel.ourIsFirstPick,
      priorBurnedCount: priorBurned.size,
      winProb: edge.projectedProb,
      baselineProb: edge.pregameBaseProb,
      netDraftEdgePct: edge.netDraftEdgePct,
      probBand: edge.probBand,
      pregameBreakdown: edge.pregameBreakdown,
      factorsPct: edge.factorsPct,
      structuralRisk: edge.structuralRisk,
      coachRule: edge.coachRule,
      ourPredictedBans,
      oppPredictedBans,
      ourIdentity: winCond.ourIdentity,
      oppIdentity: winCond.oppIdentity,
      winCondHeadline: winCond.headline,
      clashPlan: winCond.clashPlan,
      clockOwner: winCond.clockOwner,
      ourExecutionLabel: fiveAxis.executionDifficulty.oursLabel,
      oppExecutionLabel: fiveAxis.executionDifficulty.oppLabel,
      fiveAxis,
      contingencyPivot,
      enemyTopThreat,
    });

    for (const ch of [...ourPicks, ...oppPicks]) priorBurned.add(ch);
    for (const b of ourPredictedBans) priorBansUs.add(b.champion);
    for (const b of oppPredictedBans) priorBansOpp.add(b.champion);
  }

  const outcomeProbs = computeSeriesOutcomeProbs(
    format,
    games.map((g) => g.winProb)
  );

  return { format, outcomeProbs, games };
}


export interface OpponentTargetDumbbellRow {
  role: Role;
  playerName: string;
  provenComfort: number;
  remainingLate: number;
  normalRiskPct: number;
  targetedRiskPct: number;
  deltaPp: number;
  counterPlayRiskPct: number;
  targetChampions: string[];
  severity: "critical" | "warn" | "safe";
  /** False when the starter has no GRID games: the risk figures are then meaningless and must not be shown. */
  hasData: boolean;
}

export interface OpponentTargetDumbbellReport {
  format: SeriesFormat;
  lateGamesLabel: string;
  banBudget: number;
  rows: OpponentTargetDumbbellRow[];
  recommendedTargetRole: Role;
  pivotByRole: Record<Role, Role>;
}

/**
 * Computes real Monte Carlo Normal vs. Targeted Pinch late-series off-comfort risk (%)
 * across all 5 opponent starters plus counter-play sensitivity (when opponent shields that role with 1st-pick).
 */
export function computeOpponentTargetDumbbell(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  plans?: Bo5GamePlan[];
  format: SeriesFormat;
  model: DraftModelBundle;
  simulations?: number;
}): OpponentTargetDumbbellReport {
  const {
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    plans = [],
    format,
    model,
    simulations = 360,
  } = params;
  const isBo3 = format === "bo3";
  const banBudget = isBo3 ? 2 : 3;
  const lateGame = isBo3 ? 3 : 4;
  const lateGamesLabel = isBo3 ? "Game 3" : "Games 3–5";
  const seed = ((ourTeam.team_id.length * 131 + oppTeam.team_id.length * 977) ^ 0x5f3759df) >>> 0;

  const getOppRoleRisk = (sim: ReturnType<typeof simulateBo5PoolErosion>, r: Role): number => {
    if (isBo3) {
      return Number((sim.games[2]?.byRole[r]?.thinPickRiskPct ?? 0).toFixed(1));
    }
    const g3 = sim.games[2]?.byRole[r]?.thinPickRiskPct ?? 0;
    const g45 = sim.g45ByRoleThinPickRiskPct[r] ?? g3;
    return Number((g3 * 0.35 + g45 * 0.65).toFixed(1));
  };

  const baseSim = simulateBo5PoolErosion({
    ourTeam: oppTeam,
    oppTeam: ourTeam,
    ourLineupOverride: oppLineup,
    oppLineupOverride: ourLineup,
    model,
    simulations,
    seed,
    format,
  });

  const pinchMap = computeAllRolePinchSummary({
    team: oppTeam,
    lineup: oppLineup,
    plans,
    gameNumber: lateGame,
    banCount: banBudget,
    model,
    locale: "en",
  });

  const buildDepletedLineup = (role: Role, removeChamps: Set<string>): Record<Role, PlayerProfile> => {
    const basePl = oppLineup[role];
    if (!basePl || removeChamps.size === 0) return oppLineup;
    const filteredPool = basePl.pool.filter((p) => !removeChamps.has(p.champion));
    return {
      ...oppLineup,
      [role]: {
        ...basePl,
        pool: filteredPool,
        comfort_count_ge3: filteredPool.filter((p) => p.games >= 3).length,
        played_distinct: filteredPool.length,
      },
    };
  };

  const rows: OpponentTargetDumbbellRow[] = ROLES.map((r) => {
    const pl = oppLineup[r];
    const pinch = pinchMap[r];
    const normalRiskPct = Math.max(0, Math.min(100, Math.round(getOppRoleRisk(baseSim, r))));

    // Rank opponent's highest-priority comfort champions in this role to ban/deny
    const sortedChamps = [...(pl?.pool ?? [])]
      .filter((p) => p.games >= 2)
      .sort((a, b) => {
        const aScore = a.games * (0.65 + a.raw_wr * 0.7) + (model.champions[a.champion]?.patch_presence ?? 0) * 6;
        const bScore = b.games * (0.65 + b.raw_wr * 0.7) + (model.champions[b.champion]?.patch_presence ?? 0) * 6;
        return bScore - aScore;
      })
      .map((p) => p.champion);

    const targetChampions = sortedChamps.slice(0, 3);
    const targetedRemove = new Set(sortedChamps.slice(0, banBudget));
    const targetedSim = simulateBo5PoolErosion({
      ourTeam: oppTeam,
      oppTeam: ourTeam,
      ourLineupOverride: buildDepletedLineup(r, targetedRemove),
      oppLineupOverride: ourLineup,
      model,
      simulations,
      seed,
      format,
    });
    const rawTargeted = Math.round(getOppRoleRisk(targetedSim, r));
    const targetedRiskPct = Math.max(normalRiskPct, Math.min(100, rawTargeted));

    // Counter-play sensitivity: opponent anticipates the pinch and uses 1st-pick to shield their #1 champ
    const shieldedRemove = new Set(sortedChamps.slice(1, Math.max(2, banBudget)));
    const counterSim = simulateBo5PoolErosion({
      ourTeam: oppTeam,
      oppTeam: ourTeam,
      ourLineupOverride: buildDepletedLineup(r, shieldedRemove),
      oppLineupOverride: ourLineup,
      model,
      simulations,
      seed,
      format,
    });
    const rawCounter = Math.round(getOppRoleRisk(counterSim, r));
    const counterPlayRiskPct = Math.max(
      normalRiskPct,
      Math.min(targetedRiskPct, rawCounter)
    );

    // Unified >=3 stage games Comfort Pool SSoT for both total and post-pinch remaining count (0 Dumbbell paradoxes!)
    const provenComfort = (pl?.pool ?? []).filter((p) => p.games >= 3).length;
    const remainingStageAfterPinch = pinch
      ? pinch.survivingComfort.length +
        pinch.survivingFallback.filter((p) => p.games >= 3).length
      : Math.max(0, provenComfort - banBudget);
    const remainingLate = Math.min(provenComfort, remainingStageAfterPinch);
    const severity: "critical" | "warn" | "safe" =
      targetedRiskPct >= 65 || remainingLate <= 1
        ? "critical"
        : targetedRiskPct >= 40 || remainingLate <= 3
          ? "warn"
          : "safe";

    return {
      role: r,
      playerName: pl?.player_name ?? r.toUpperCase(),
      provenComfort,
      remainingLate,
      normalRiskPct,
      targetedRiskPct,
      deltaPp: Math.max(0, targetedRiskPct - normalRiskPct),
      counterPlayRiskPct,
      targetChampions,
      severity,
      hasData: hasPlayerData(pl),
    };
  });

  // Prioritize genuinely actionable pinch lanes (proven comfort > 0 with positive ban lift)
  // ahead of already-100% / 0-comfort low-sample lanes that have +0pp lift & no ban targets.
  const isActionable = (row: OpponentTargetDumbbellRow) =>
    row.provenComfort > 0 && row.targetChampions.length > 0 && row.deltaPp > 0;
  const hasPoolTargets = (row: OpponentTargetDumbbellRow) =>
    row.provenComfort > 0 && row.targetChampions.length > 0;

  rows.sort((a, b) => {
    const dataDiff = Number(b.hasData) - Number(a.hasData);
    if (dataDiff !== 0) return dataDiff;
    const actDiff = Number(isActionable(b)) - Number(isActionable(a));
    if (actDiff !== 0) return actDiff;
    const poolDiff = Number(hasPoolTargets(b)) - Number(hasPoolTargets(a));
    if (poolDiff !== 0) return poolDiff;
    return (
      b.targetedRiskPct - a.targetedRiskPct ||
      b.deltaPp - a.deltaPp ||
      a.provenComfort - b.provenComfort
    );
  });

  const recommendedTargetRole = rows[0]?.role ?? "top";
  const pivotByRole: Record<Role, Role> = {
    top: "mid",
    jungle: "mid",
    mid: "top",
    bot: "support",
    support: "bot",
  };
  for (const row of rows) {
    const alt = rows.find((other) => other.role !== row.role) ?? rows[0];
    pivotByRole[row.role] = alt.role;
  }

  return {
    format,
    lateGamesLabel,
    banBudget,
    rows,
    recommendedTargetRole,
    pivotByRole,
  };
}


export interface LeagueVulnerabilityRow {
  teamId: string;
  teamName: string;
  region: string;
  elo: number;
  eraLabel: string;
  isOurTeam: boolean;
  thinnestRole: Role;
  thinnestPlayer: string;
  thinnestComfort: number;
  thinnestDistinct: number;
  thinnestGames: number;
  thinnestTopChamps: string[];
  teamComfortTotal: number;
  thinRolesCount: number;
  /** Roles with nobody to rank: the starter left, is unknown to the match data, or changed role. */
  openRoles: Role[];
  /** Player ids counted for this team. */
  starters: string[];
  /** True when every number in the row comes from 2025 games. */
  is2025Data: boolean;
  exposurePct: number;
  lowSample: boolean;
}

export interface LeagueVulnerabilityRadarReport {
  rows: LeagueVulnerabilityRow[];
  regions: string[];
  ourRank: number | null;
  totalTeams: number;
  totalStarters: number;
}

/**
 * Starters to rank for one team. In the 2027 view each player counts only for their 2027 team:
 * a role is open when its starter left, has no games in that role, or is unknown to the match data.
 */
function radarStarters(
  teamId: string,
  directory: PlayerDirectoryEntry[],
  season: RosterSeason
): { starters: PlayerDirectoryEntry[]; openRoles: Role[] } {
  const own = directory.filter((p) => p.team_id === teamId && ROLES.includes(p.role));
  if (season === "data") return { starters: own, openRoles: [] };

  const reported = getSeasonTeam(teamId);
  const signedElsewhere = new Set(
    ROSTERS_2027.teams
      .filter((tm) => tm.team_id !== teamId)
      .flatMap((tm) => ROLES.map((r) => tm.lineup[r].player_id))
  );
  const starters: PlayerDirectoryEntry[] = [];
  const openRoles: Role[] = [];
  for (const role of ROLES) {
    const entry = reported?.lineup[role];
    const starter = entry
      ? entry.basis || !entry.player_id
        ? undefined
        : directory.find(
            (p) => p.player_id === entry.player_id && p.team_id === entry.data_team_id && p.role === role
          )
      : own.find((p) => p.role === role && !signedElsewhere.has(p.player_id));
    if (starter) starters.push(starter);
    else openRoles.push(role);
  }
  return { starters, openRoles };
}

/**
 * Ranks teams by which starter runs out of 3+ game comfort champions fastest under Hard Fearless.
 * Teams without 2026 games are left out unless `includeArchive` is set: their line-ups are from 2025,
 * so the same player would be listed for two teams.
 */
export function buildLeagueVulnerabilityRadar(params: {
  teamsIndex: TeamsIndexBundle;
  ourTeamId: string;
  regionFilter?: string;
  season?: RosterSeason;
  includeArchive?: boolean;
}): LeagueVulnerabilityRadarReport {
  const {
    teamsIndex,
    ourTeamId,
    regionFilter = "ALL",
    season = "data",
    includeArchive = false,
  } = params;
  const directory = teamsIndex.players_directory ?? [];
  const teams = teamsIndex.teams.filter((tm) => includeArchive || tm.has_2026 !== false);
  const regions = Array.from(new Set(teams.map((tm) => tm.region))).sort();
  const rows: LeagueVulnerabilityRow[] = [];
  let totalStarters = 0;

  for (const tm of teams) {
    if (regionFilter !== "ALL" && tm.region !== regionFilter) continue;
    const { starters, openRoles } = radarStarters(tm.team_id, directory, season);
    if (starters.length === 0) continue;
    totalStarters += starters.length;

    // Sort starters from shallowest 3+ game comfort pool to deepest
    const sortedStarters = [...starters].sort(
      (a, b) =>
        a.comfort_count_ge3 - b.comfort_count_ge3 ||
        a.played_distinct - b.played_distinct ||
        a.games - b.games
    );
    const thinnest = sortedStarters[0];
    const teamComfortTotal = starters.reduce((acc, s) => acc + s.comfort_count_ge3, 0);
    const thinRolesCount = starters.filter((s) => s.comfort_count_ge3 <= 4).length;
    const lowSample = thinnest.games < 15;

    // Monotonic Fearless exposure index (higher = thinner late-series comfort pool)
    const rawExposure =
      thinnest.comfort_count_ge3 === 0
        ? 98
        : Math.round(
            Math.max(
              14,
              Math.min(
                96,
                94 - thinnest.comfort_count_ge3 * 8.5 + thinRolesCount * 3.5 - Math.min(10, teamComfortTotal * 0.25)
              )
            )
          );

    rows.push({
      teamId: tm.team_id,
      teamName: tm.team_name,
      region: tm.region,
      elo: tm.elo,
      eraLabel: tm.active_era_label,
      isOurTeam: tm.team_id === ourTeamId,
      thinnestRole: thinnest.role,
      thinnestPlayer: thinnest.player_name,
      thinnestComfort: thinnest.comfort_count_ge3,
      thinnestDistinct: thinnest.played_distinct,
      thinnestGames: thinnest.games,
      thinnestTopChamps: thinnest.top_champs.slice(0, 3),
      teamComfortTotal,
      thinRolesCount,
      openRoles,
      starters: starters.map((p) => p.player_id),
      is2025Data: tm.has_2026 === false,
      exposurePct: rawExposure,
      lowSample,
    });
  }

  // Established starters first by descending exposure, then low-sample rosters transparently below
  rows.sort((a, b) => {
    if (a.lowSample !== b.lowSample) return a.lowSample ? 1 : -1;
    return (
      b.exposurePct - a.exposurePct ||
      a.thinnestComfort - b.thinnestComfort ||
      a.teamComfortTotal - b.teamComfortTotal
    );
  });

  const ourIdx = rows.findIndex((r) => r.isOurTeam);
  return {
    rows,
    regions,
    ourRank: ourIdx >= 0 ? ourIdx + 1 : null,
    totalTeams: rows.length,
    totalStarters,
  };
}









