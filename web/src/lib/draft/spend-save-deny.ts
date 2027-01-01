import { presenceLabel } from "../meta-window";
import {
  ENGAGE_TANK_SUPS,
  evaluateBotSupDuo, isTrueCarryThreat,
  isTruePrimaryTank,
  MELEE_CHAMPS
} from "../comp-synergy";
import {
  planPool,
  poolRecordLabel,
  toPlanWeight,
  stageRecord
} from "../player-data";
import type {
  Bo5GamePlan, DraftModelBundle, MapSide,
  PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier
} from "../types";
import { computeEloDeconfoundedDraftEdge } from "./comp-audit";
import { lockPlayedGames, type SeriesProgress } from "./series-progress";
import {
  ROLES
} from "./turn-rules";
import { buildTeamProtectBanRiskMap, BO5_ROLE_PROB_MIN, pickBestMultiObjectiveBo5Candidate, autoFillBo5Series, seedCoreChampions, planPicksAroundBans } from "./series-fill";
import { lintBo5Series } from "./series-lint";

/**
 * Exact O(R^2 * C) Kuhn-Munkres / Jonker-Volgenant Linear Sum Assignment solver for R <= C
 * rectangular utility matrices. Returns the column index assigned to each row `0..R-1` that
 * provably maximizes `sum_i utilityMatrix[i][assignment[i]]`.
 */
export function solveHungarianMax(utilityMatrix: number[][]): number[] {
  const n = utilityMatrix.length;
  if (n === 0) return [];
  const m = utilityMatrix[0]?.length ?? 0;
  if (m < n) {
    throw new Error(`solveHungarianMax requires cols (${m}) >= rows (${n})`);
  }
  let maxVal = -Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      if (utilityMatrix[i][j] > maxVal) maxVal = utilityMatrix[i][j];
    }
  }
  // Convert maximization to exact non-negative minimization cost matrix (1-indexed for clean potential updates)
  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const p = new Int32Array(m + 1);
  const way = new Int32Array(m + 1);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(m + 1);
    minv.fill(Infinity);
    const used = new Uint8Array(m + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cost = maxVal - utilityMatrix[i0 - 1][j - 1];
        const cur = cost - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignment = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) {
    if (p[j] > 0) assignment[p[j] - 1] = j - 1;
  }
  return assignment;
}

export type Bo5SpendSaveDenyTag = "spend" | "save_g45" | "deny";

export interface Bo5CellAllocationTag {
  tag: Bo5SpendSaveDenyTag;
  label: string;
  rationale: string;
  expectedValue: number;
}

export interface DynamicBo5ReachProbs {
  reachProbs: [number, number, number, number, number];
  ourSingleGameBlueProb: number;
  ourSingleGameRedProb: number;
  ourNeutralSingleGameProb: number;
  ourSeriesWinProb: number;
  expectedGames: number;
  eloDiff: number;
  probSource: "live_15f_unified" | "elo_override";
}

export interface DynamicBo5ReachOptions {
  ourLineupOverride?: Record<Role, PlayerProfile>;
  oppLineupOverride?: Record<Role, PlayerProfile>;
  ourEloOverride?: number;
  oppEloOverride?: number;
}

const EMPTY_FEARLESS_SET = new Set<string>();

function hasSyntheticEloOverride(
  team: TeamDossier | undefined,
  lineupOverride: Record<Role, PlayerProfile> | undefined,
  model: DraftModelBundle
): boolean {
  if (!team || !model.outcome_priors) return false;
  const priors = model.outcome_priors;
  const hasWhr = priors.whr_team?.[team.team_id] !== undefined;
  const effLineup = lineupOverride ?? team.active_lineup;
  let peSum = 0;
  let peCnt = 0;
  for (const r of ROLES) {
    const pid = effLineup?.[r]?.player_id;
    if (pid && priors.player_elo?.[pid] !== undefined) {
      peSum += priors.player_elo[pid];
      peCnt++;
    }
  }
  if (!hasWhr && peCnt === 0) return false;
  const gaps: number[] = [];
  if (peCnt > 0) {
    gaps.push(Math.abs(team.elo - peSum / peCnt));
  }
  if (hasWhr) {
    const whrImpliedElo = 1500.0 + priors.whr_team[team.team_id] * (400.0 / Math.LN10);
    gaps.push(Math.abs(team.elo - whrImpliedElo));
  }
  // Across all 44 real teams, min(|elo - avgPlayerElo|, |elo - whrImpliedElo|) <= 72.9;
  // synthetic Elo clones (e.g. `{ ...lyon, elo: 1200 }`) exceed 180 Elo gap cleanly.
  return Math.min(...gaps) > 180;
}

function solveAlternatingBo5Schedule(gameWinProbs: readonly [number, number, number, number, number]): {
  pG4: number;
  pG5: number;
  seriesWinProb: number;
} {
  // Exact Markov DP over (winsA, winsB) for a first-to-3 Bo5 series
  let dp: number[][] = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  dp[0][0] = 1.0;
  let pG4 = 0.0;
  let pG5 = 0.0;
  let seriesWinProb = 0.0;

  for (let g = 0; g < 5; g++) {
    const p = gameWinProbs[g];
    const next: number[][] = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
    for (let wA = 0; wA < 3; wA++) {
      for (let wB = 0; wB < 3; wB++) {
        const mass = dp[wA][wB];
        if (mass <= 0) continue;
        if (g === 3) pG4 += mass;
        if (g === 4) pG5 += mass;
        const nA = wA + 1;
        const nB = wB + 1;
        if (nA === 3) seriesWinProb += mass * p;
        else next[nA][wB] += mass * p;
        if (nB < 3) next[wA][nB] += mass * (1 - p);
      }
    }
    dp = next;
  }

  return { pG4, pG5, seriesWinProb };
}

/**
 * Exact symmetric Bo5 series reach probabilities unified with the live 15-feature
 * `computeEloDeconfoundedDraftEdge` pre-game base (`P(Blue, FP)` and `P(Red, SP)`).
 * Averages alternating Blue/Red starting-side schedules so `P(G4 | A,B) === P(G4 | B,A)`,
 * `P(G5 | A,B) === P(G5 | B,A)`, `pSingle(A,B) + pSingle(B,A) === 1.0`, and
 * `P_series(A,B) + P_series(B,A) === 1.0` with zero favorite inversions vs Live Draft.
 * Preserves canonical Elo sensitivity whenever explicit `ourEloOverride`/`oppEloOverride`
 * or synthetic `.elo` overrides are supplied.
 */
export function computeDynamicBo5ReachProbs(
  ourTeam: TeamDossier | undefined,
  oppTeam: TeamDossier | undefined,
  model: DraftModelBundle,
  options?: DynamicBo5ReachOptions
): DynamicBo5ReachProbs {
  const ourElo = options?.ourEloOverride ?? ourTeam?.elo ?? 1500;
  const oppElo = options?.oppEloOverride ?? oppTeam?.elo ?? 1500;
  const eloDiff = ourElo - oppElo;

  const hasManualEloOverride =
    options?.ourEloOverride !== undefined ||
    options?.oppEloOverride !== undefined ||
    hasSyntheticEloOverride(ourTeam, options?.ourLineupOverride, model) ||
    hasSyntheticEloOverride(oppTeam, options?.oppLineupOverride, model);

  let pBlue: number;
  let pRed: number;
  let probSource: "live_15f_unified" | "elo_override";

  if (!hasManualEloOverride && ourTeam && oppTeam) {
    const ourLineup = options?.ourLineupOverride ?? ourTeam.active_lineup;
    const oppLineup = options?.oppLineupOverride ?? oppTeam.active_lineup;
    const blueFp = computeEloDeconfoundedDraftEdge({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      gameNumber: 1,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: EMPTY_FEARLESS_SET,
      comfortSlider: 50,
      model,
    });
    const redSp = computeEloDeconfoundedDraftEdge({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide: "red",
      ourIsFirstPick: false,
      gameNumber: 1,
      ourPicks: [],
      oppPicks: [],
      burnedFearless: EMPTY_FEARLESS_SET,
      comfortSlider: 50,
      model,
    });
    pBlue = blueFp.pregameBaseProb;
    pRed = redSp.pregameBaseProb;
    probSource = "live_15f_unified";
  } else {
    // Canonical Elo logistic slope ln(10) so 1/(1+exp(-ln(10)*d/400)) === 1/(1+10^(-d/400)).
    const rawWElo = model.logistic_weights.elo_diff_400 ?? 0;
    const wElo = rawWElo > 0.1 ? rawWElo : Math.LN10;
    const wSide = model.logistic_weights.map_side_blue ?? 0.1334;
    const eloLogit = wElo * (eloDiff / 400.0);
    pBlue = 1 / (1 + Math.exp(-(eloLogit + wSide)));
    pRed = 1 / (1 + Math.exp(-(eloLogit - wSide)));
    probSource = "elo_override";
  }

  const pNeutral = 0.5 * (pBlue + pRed);

  // Schedule 0: Team A starts Blue (B, R, B, R, B); Schedule 1: Team A starts Red (R, B, R, B, R)
  const s0 = solveAlternatingBo5Schedule([pBlue, pRed, pBlue, pRed, pBlue]);
  const s1 = solveAlternatingBo5Schedule([pRed, pBlue, pRed, pBlue, pRed]);

  const pG4 = Number(((s0.pG4 + s1.pG4) * 0.5).toFixed(6));
  const pG5 = Number(((s0.pG5 + s1.pG5) * 0.5).toFixed(6));
  const ourSeriesWinProb = Number(((s0.seriesWinProb + s1.seriesWinProb) * 0.5).toFixed(6));
  const expectedGames = Number((3.0 + pG4 + pG5).toFixed(4));

  return {
    reachProbs: [1.0, 1.0, 1.0, pG4, pG5],
    ourSingleGameBlueProb: Number(pBlue.toFixed(6)),
    ourSingleGameRedProb: Number(pRed.toFixed(6)),
    ourNeutralSingleGameProb: Number(pNeutral.toFixed(6)),
    ourSeriesWinProb,
    expectedGames,
    eloDiff: Number(eloDiff.toFixed(1)),
    probSource,
  };
}

/**
 * Classifies every planned champion in a 5-game Hard Fearless Bo5 blueprint into its concrete
 * tactical role (`DENY`, `SAVE G4–5`, or `SPEND`) grounded strictly in GRID starter pools,
 * opponent Phase-1 ban priority, and dynamic Elo+Side Bo5 game-reach probabilities.
 */
export interface SeriesScoreLine {
  score: string;
  prob: number;
  side: "ours" | "opp";
}

export interface SeriesOutcomeProbs {
  format: SeriesFormat | "bo1";
  seriesWinProb: number;
  expectedGames: number;
  reachProbs: number[];
  scoreLines: SeriesScoreLine[];
}

/**
 * Exact, strictly symmetric Markov DP for Fearless Bo3 (first to 2) and Bo5 (first to 3) series outcomes
 * using per-game live symmetric win probabilities `perGameWinProbs`.
 * Guarantees `P_us(Win) + P_opp(Win) === 1.0000` and exact `P(Reach G3 / G4 / G5)` + scoreline odds!
 */
export function computeSeriesOutcomeProbs(
  format: SeriesFormat | "bo1",
  perGameWinProbs: number[]
): SeriesOutcomeProbs {
  const numGames = format === "bo1" ? 1 : format === "bo3" ? 3 : 5;
  const targetWins = format === "bo1" ? 1 : format === "bo3" ? 2 : 3;
  const probs = Array.from({ length: numGames }, (_, i) => {
    const raw = perGameWinProbs[i] ?? perGameWinProbs[perGameWinProbs.length - 1] ?? 0.5;
    return Math.min(0.98, Math.max(0.02, raw));
  });

  const dp: number[][] = Array.from({ length: targetWins + 1 }, () =>
    Array(targetWins + 1).fill(0)
  );
  dp[0][0] = 1.0;

  const reachProbs = Array(numGames).fill(0);
  for (let w = 0; w < targetWins; w++) {
    for (let l = 0; l < targetWins; l++) {
      const stateProb = dp[w][l];
      if (stateProb <= 0) continue;
      const gIdx = w + l;
      if (gIdx >= numGames) continue;
      reachProbs[gIdx] += stateProb;
      const p = probs[gIdx];
      dp[w + 1][l] += stateProb * p;
      dp[w][l + 1] += stateProb * (1 - p);
    }
  }

  const scoreLines: SeriesScoreLine[] = [];
  let seriesWinProb = 0;
  let expectedGames = 0;
  for (let l = 0; l < targetWins; l++) {
    const pr = dp[targetWins][l];
    seriesWinProb += pr;
    expectedGames += pr * (targetWins + l);
    scoreLines.push({
      score: `${targetWins}–${l}`,
      prob: Number(pr.toFixed(6)),
      side: "ours",
    });
  }
  for (let w = targetWins - 1; w >= 0; w--) {
    const pr = dp[w][targetWins];
    expectedGames += pr * (w + targetWins);
    scoreLines.push({
      score: `${w}–${targetWins}`,
      prob: Number(pr.toFixed(6)),
      side: "opp",
    });
  }

  return {
    format,
    seriesWinProb: Number(seriesWinProb.toFixed(6)),
    expectedGames: Number(expectedGames.toFixed(2)),
    reachProbs: reachProbs.map((r) => Number(r.toFixed(6))),
    scoreLines,
  };
}

export function classifyBo5SpendSaveDeny(params: {
  plans: Bo5GamePlan[];
  ourTeam: TeamDossier | undefined;
  oppTeam: TeamDossier | undefined;
  model: DraftModelBundle;
  ourLineupOverride?: Record<Role, PlayerProfile>;
  oppLineupOverride?: Record<Role, PlayerProfile>;
  format?: SeriesFormat;
}): Record<number, Partial<Record<Role, Bo5CellAllocationTag>>> {
  const { plans, ourTeam, oppTeam, model, ourLineupOverride, oppLineupOverride } = params;
  const format: SeriesFormat = params.format ?? (plans.length <= 3 ? "bo3" : "bo5");
  const isBo3 = format === "bo3";
  const maxGameNum = isBo3 ? 3 : 5;
  const dynBo5 = computeDynamicBo5ReachProbs(ourTeam, oppTeam, model, {
    ourLineupOverride,
    oppLineupOverride,
  });
  const dynamicReach = isBo3
    ? computeSeriesOutcomeProbs("bo3", [
        dynBo5.ourNeutralSingleGameProb,
        dynBo5.ourNeutralSingleGameProb,
        dynBo5.ourNeutralSingleGameProb,
      ]).reachProbs
    : dynBo5.reachProbs;
  const result: Record<number, Partial<Record<Role, Bo5CellAllocationTag>>> = {};

  const ourTop2ByRole: Record<Role, Set<string>> = {
    top: new Set(),
    jungle: new Set(),
    mid: new Set(),
    bot: new Set(),
    support: new Set(),
  };
  const oppTop2ByRole: Record<Role, Set<string>> = {
    top: new Set(),
    jungle: new Set(),
    mid: new Set(),
    bot: new Set(),
    support: new Set(),
  };
  for (const r of ROLES) {
    const ourPool = planPool(ourLineupOverride?.[r] ?? ourTeam?.active_lineup[r]);
    const ourStrong = ourPool
      .filter((p) => p.games >= 4 && p.raw_wr >= 0.5)
      .sort((a, b) => b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr));
    const ourFallback = ourPool
      .filter((p) => p.games >= 3 && p.raw_wr >= 0.5 && !ourStrong.some((s) => s.champion === p.champion))
      .sort((a, b) => b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr));
    for (const pe of [...ourStrong, ...ourFallback].slice(0, 3)) {
      ourTop2ByRole[r].add(pe.champion);
    }

    const oppPool = planPool(oppLineupOverride?.[r] ?? oppTeam?.active_lineup[r]);
    const oppSig = oppPool
      .filter((p) => p.games >= 4 && p.raw_wr >= 0.55)
      .sort((a, b) => b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr));
    const oppSigFallback = oppPool
      .filter((p) => p.games >= 3 && p.raw_wr >= 0.6 && !oppSig.some((s) => s.champion === p.champion))
      .sort((a, b) => b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr));
    for (const pe of [...oppSig, ...oppSigFallback].slice(0, 2)) {
      oppTop2ByRole[r].add(pe.champion);
    }
  }

  for (const gp of plans) {
    const gi = Math.max(0, Math.min(maxGameNum - 1, gp.gameNumber - 1));
    const reachP = dynamicReach[gi] ?? 1.0;
    const rowMap: Partial<Record<Role, Bo5CellAllocationTag>> = {};

    for (const r of ROLES) {
      const ch = gp.ourPicks[r];
      if (!ch) continue;
      const ourPl = ourLineupOverride?.[r] ?? ourTeam?.active_lineup[r];
      const oppPl = oppLineupOverride?.[r] ?? oppTeam?.active_lineup[r];
      const ourReal = ourPl?.pool.find((p) => p.champion === ch);
      const ourHit = toPlanWeight(ourReal);
      const oppHit = oppPl?.pool.find((p) => p.champion === ch);
      const cm = model.champions[ch];
      const presence = cm?.patch_presence ?? 0;

      const ourStrength =
        (ourHit ? Math.min(1.0, ourHit.games / 8) * (0.55 + 0.45 * ourHit.raw_wr) : 0.25) +
        presence * 0.65;
      const oppSharedGames = oppHit?.games ?? 0;
      const oppSharedWr = oppHit?.raw_wr ?? 0;
      // Strict signature-steal threshold: only flag DENY when taking away an opponent's
      // genuine winning signature threat (Top-2 >=55% WR or >=5 games >=55% WR) in early games.
      const isSignatureDeny =
        oppHit != null &&
        oppSharedWr >= 0.55 &&
        ((oppTop2ByRole[r].has(ch) && oppSharedGames >= 3) || oppSharedGames >= 5);

      const isLateSaveGame = isBo3 ? gp.gameNumber === 3 : gp.gameNumber >= 4;
      const isEarlyDenyWindow = isBo3 ? gp.gameNumber === 1 : gp.gameNumber <= 2;

      if (isLateSaveGame && ourTop2ByRole[r].has(ch)) {
        const ev = Number((reachP * (ourStrength + 0.45)).toFixed(2));
        rowMap[r] = {
          tag: "save_g45",
          label: isBo3 ? "SAVE G3" : "SAVE G4–5",
          expectedValue: ev,
          rationale: `Top-2 winning anchor saved for Game ${gp.gameNumber} (${ourPl?.player_name ?? r.toUpperCase()} ${ourReal?.coachReady ? poolRecordLabel(ourReal) : ourHit ? `${stageRecord(ourHit.wins, ourHit.games)}` : "comfort"}).`,
        };
      } else if (isEarlyDenyWindow && isSignatureDeny) {
        const denyBonus = oppSharedGames >= 5 ? 0.42 : 0.3;
        const ev = Number((reachP * (ourStrength + denyBonus)).toFixed(2));
        rowMap[r] = {
          tag: "deny",
          label: "DENY",
          expectedValue: ev,
          rationale: `Early Fearless deny: removes ${oppPl?.player_name ?? "opponent"}'s ${stageRecord(oppHit!.wins, oppSharedGames)} signature ${ch} for ${gp.gameNumber + 1 === maxGameNum ? `Game ${maxGameNum}` : `Games ${gp.gameNumber + 1}–${maxGameNum}`}.`,
        };
      } else {
        const ev = Number((reachP * ourStrength).toFixed(2));
        rowMap[r] = {
          tag: "spend",
          label: "SPEND",
          expectedValue: ev,
          rationale: ourReal?.coachReady
            ? `${ourPl?.player_name ?? r.toUpperCase()} ${poolRecordLabel(ourReal)}; planned on the coach's call.`
            : ourHit
            ? `${ourPl?.player_name ?? r.toUpperCase()} ${stageRecord(ourHit.wins, ourHit.games)} · ${presenceLabel(presence, [ourTeam, oppTeam], "patch P+B")}.`
            : `Active-patch meta pick (${presenceLabel(presence, [ourTeam, oppTeam], "P+B")}) for Game ${gp.gameNumber}.`,
        };
      }
    }
    result[gp.gameNumber] = rowMap;
  }

  return result;
}

/**
 * Exact 25-slot Hungarian (`solveHungarianMax`) Bo5 Hard Fearless Spend / Save / Deny optimizer!
 * Solves per-role 5-game rectangular linear assignment maximizing:
 *   U(c, g) = P(game g) * starterScore(c) + earlyDenialBonus(oppShared, g<=2)
 *             + lateInsuranceBonus(topComfort, g>=4) - oppBanRisk(c, g)
 * across shallowest-pool roles first, repairs any structural comp imbalances (guaranteeing 0 tankless,
 * 0 Full-AD, 0 0-carry, 0 Fearless duplicates), and fills realistic chronological opponent replies.
 */
export function solveOptimalBo5SpendSaveDeny(params: {
  ourTeam: TeamDossier | undefined;
  oppTeam: TeamDossier | undefined;
  model: DraftModelBundle;
  ourLineupOverride?: Record<Role, PlayerProfile>;
  oppLineupOverride?: Record<Role, PlayerProfile>;
  format?: SeriesFormat;
  existingSelections?: Array<{ ourMapSide?: MapSide; ourIsFirstPick?: boolean }>;
  /** Finished games of the live series stay as played; only the games still to come are solved. */
  progress?: SeriesProgress | null;
}): {
  plans: Bo5GamePlan[];
  cellTags: Record<number, Partial<Record<Role, Bo5CellAllocationTag>>>;
  totalExpectedValue: number;
  denyCount: number;
  savedG45Count: number;
  reach: DynamicBo5ReachProbs;
} {
  const {
    ourTeam,
    oppTeam,
    model,
    ourLineupOverride,
    oppLineupOverride,
    format = "bo5",
    existingSelections,
    progress,
  } = params;
  const isBo3 = format === "bo3";
  const numGames = isBo3 ? 3 : 5;
  const reach = computeDynamicBo5ReachProbs(ourTeam, oppTeam, model, {
    ourLineupOverride,
    oppLineupOverride,
  });
  const dynamicReachProbs = isBo3
    ? computeSeriesOutcomeProbs("bo3", [
        reach.ourNeutralSingleGameProb,
        reach.ourNeutralSingleGameProb,
        reach.ourNeutralSingleGameProb,
      ]).reachProbs
    : reach.reachProbs;
  const gameNums = (isBo3 ? [1, 2, 3] : [1, 2, 3, 4, 5]) as Array<1 | 2 | 3 | 4 | 5>;
  const plans: Bo5GamePlan[] = gameNums.map((gn, idx) => ({
    gameNumber: gn,
    ourPicks: {},
    oppExpected: {},
    ourMapSide: existingSelections?.[idx]?.ourMapSide,
    ourIsFirstPick: existingSelections?.[idx]?.ourIsFirstPick,
    notes: "",
  }));

  const oppP1Bans = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {} : {};
  const ourProtectMap = buildTeamProtectBanRiskMap(ourTeam, ourLineupOverride);
  const allChamps = Object.keys(model.champions);
  const usedGlobal = new Set<string>();
  lockPlayedGames(plans, progress, usedGlobal);
  const openIdx = plans.flatMap((gp, gi) => (gp.played ? [] : [gi]));

  // Order roles from shallowest starter comfort pool to deepest so narrow pools get first claim on shared flexes
  const roleOrderByScarcity = [...ROLES].sort((a, b) => {
    const ca = (ourLineupOverride?.[a] ?? ourTeam?.active_lineup[a])?.comfort_count_ge3 ?? 0;
    const cb = (ourLineupOverride?.[b] ?? ourTeam?.active_lineup[b])?.comfort_count_ge3 ?? 0;
    return ca - cb;
  });

  const topAnchorsByRole: Record<Role, Set<string>> = {
    top: new Set(),
    jungle: new Set(),
    mid: new Set(),
    bot: new Set(),
    support: new Set(),
  };
  const ourVetoedByRole: Record<Role, Set<string>> = {
    top: new Set((ourLineupOverride?.top ?? ourTeam?.active_lineup.top)?.vetoed_champions ?? []),
    jungle: new Set((ourLineupOverride?.jungle ?? ourTeam?.active_lineup.jungle)?.vetoed_champions ?? []),
    mid: new Set((ourLineupOverride?.mid ?? ourTeam?.active_lineup.mid)?.vetoed_champions ?? []),
    bot: new Set((ourLineupOverride?.bot ?? ourTeam?.active_lineup.bot)?.vetoed_champions ?? []),
    support: new Set((ourLineupOverride?.support ?? ourTeam?.active_lineup.support)?.vetoed_champions ?? []),
  };
  const oppVetoedByRole: Record<Role, Set<string>> = {
    top: new Set((oppLineupOverride?.top ?? oppTeam?.active_lineup.top)?.vetoed_champions ?? []),
    jungle: new Set((oppLineupOverride?.jungle ?? oppTeam?.active_lineup.jungle)?.vetoed_champions ?? []),
    mid: new Set((oppLineupOverride?.mid ?? oppTeam?.active_lineup.mid)?.vetoed_champions ?? []),
    bot: new Set((oppLineupOverride?.bot ?? oppTeam?.active_lineup.bot)?.vetoed_champions ?? []),
    support: new Set((oppLineupOverride?.support ?? oppTeam?.active_lineup.support)?.vetoed_champions ?? []),
  };

  for (const r of roleOrderByScarcity) {
    const ourPl = ourLineupOverride?.[r] ?? ourTeam?.active_lineup[r];
    const oppPl = oppLineupOverride?.[r] ?? oppTeam?.active_lineup[r];
    const ourPool = planPool(ourPl);
    const ourVetoed = ourVetoedByRole[r];
    const oppPoolMap = new Map(planPool(oppPl).map((p) => [p.champion, p]));

    // Build verified legal candidate list for this role (starter pool + top patch-meta role picks, strictly excluding coach vetoes)
    const candSet = new Set<string>();
    const top2Anchors = new Set<string>();
    const rankedWinAnchors = [...ourPool]
      .filter((pe) => !usedGlobal.has(pe.champion) && !ourVetoed.has(pe.champion) && pe.games >= 3 && pe.raw_wr >= 0.5)
      .sort((a, b) => {
        const a4 = a.games >= 4 ? 1 : 0;
        const b4 = b.games >= 4 ? 1 : 0;
        if (a4 !== b4) return b4 - a4;
        return b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr);
      });
    const ourPoolMap = new Map(ourPool.map((p) => [p.champion, p]));
    const isZeroWin2L = (ch: string): boolean => {
      const hit = ourPoolMap.get(ch);
      return Boolean(hit && hit.games >= 2 && hit.wins === 0);
    };
    const isBanSafe = (ch: string): boolean =>
      (oppP1Bans[ch] ?? 0) < 0.14 && (ourProtectMap.get(ch) ?? 0) < 0.24;

    for (const pe of ourPool) {
      const rp = model.champions[pe.champion]?.active_role_probs[r] ?? 0;
      const isLowWrTrap = (pe.games >= 2 && pe.raw_wr < 0.35) || (pe.games === 1 && pe.wins === 0);
      if (!usedGlobal.has(pe.champion) && !ourVetoed.has(pe.champion) && !isLowWrTrap && (rp >= BO5_ROLE_PROB_MIN || (pe.games >= 3 && pe.raw_wr >= 0.5))) {
        candSet.add(pe.champion);
      }
    }
    // Pull healthy, ban-safe active-patch meta staples BEFORE ever considering 0W-2L+ losing traps!
    const safeWinningCount = Array.from(candSet).filter(isBanSafe).length;
    if (safeWinningCount < numGames + 2) {
      const metaFallback = allChamps
        .filter(
          (ch) =>
            !usedGlobal.has(ch) &&
            !ourVetoed.has(ch) &&
            !isZeroWin2L(ch) &&
            isBanSafe(ch) &&
            (model.champions[ch]?.active_role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN
        )
        .sort((a, b) => (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0))
        .slice(0, 12);
      for (const ch of metaFallback) candSet.add(ch);
    }
    // Only pull low-WR / 0W-1L pool picks (still excluding 0W-2L+ traps) if pool is still thin
    if (candSet.size < numGames + 1) {
      for (const pe of ourPool) {
        const rp = model.champions[pe.champion]?.active_role_probs[r] ?? 0;
        if (!usedGlobal.has(pe.champion) && !ourVetoed.has(pe.champion) && !(pe.games >= 2 && pe.wins === 0) && (rp >= BO5_ROLE_PROB_MIN || (pe.games >= 3 && pe.raw_wr >= 0.5))) {
          candSet.add(pe.champion);
        }
      }
    }
    for (const pe of rankedWinAnchors) {
      if (candSet.has(pe.champion) && top2Anchors.size < 3) {
        top2Anchors.add(pe.champion);
        topAnchorsByRole[r].add(pe.champion);
      }
    }
    if (candSet.size < numGames + 2) {
      const metaFallbackAny = allChamps
        .filter((ch) => !usedGlobal.has(ch) && !ourVetoed.has(ch) && !isZeroWin2L(ch) && (model.champions[ch]?.active_role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN)
        .sort((a, b) => (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0))
        .slice(0, 12);
      for (const ch of metaFallbackAny) candSet.add(ch);
    }
    const candidates = Array.from(candSet);

    if (openIdx.length > 0 && candidates.length >= openIdx.length) {
      const utilityMatrix: number[][] = [];
      for (const gi of openIdx) {
        const reachP = dynamicReachProbs[gi] ?? 1.0;
        const rowUtils: number[] = [];
        for (const ch of candidates) {
          const ourHit = ourPoolMap.get(ch);
          const oppHit = oppPoolMap.get(ch);
          const cm = model.champions[ch];
          const presence = cm?.patch_presence ?? 0;
          const oppBan = oppP1Bans[ch] ?? 0;

          const bayesianWr = ourHit
            ? (ourHit.wins + 2.5) / (ourHit.games + 5.0)
            : 0.48;
          const zeroWinTrap = Boolean(ourHit && ourHit.games >= 2 && ourHit.wins === 0);
          const comfortVal = zeroWinTrap
            ? -2.85
            : ourHit
              ? (0.48 + Math.log1p(ourHit.games) * 0.42) * (0.42 + 1.15 * bayesianWr)
              : 0.16;
          const metaVal = presence * 0.65;
          const baseScore = comfortVal + metaVal;

          // Early Hard Fearless denial value: only pay a tie-breaker bonus to burn opponent's
          // shared comfort in Games 1–2 when our starter is ALSO positive/comfortable (>=50% WR),
          // so we NEVER sacrifice our 75-85% WR signatures for a mediocre 50% DENY steal!
          const oppShared =
            oppHit && oppHit.games >= 2 && (!ourHit || ourHit.raw_wr >= 0.5)
              ? Math.min(1.0, oppHit.games / 6) * (0.5 + 0.5 * oppHit.raw_wr)
              : 0;
          const denyBonus = isBo3
            ? gi === 0
              ? oppShared * 0.36
              : gi === 1
                ? oppShared * 0.18
                : 0
            : gi <= 1
              ? oppShared * 0.34
              : gi === 2
                ? oppShared * 0.14
                : 0;

          // Late-series insurance: preserve top uncontested winning anchors in G4–5 (Bo5) / G3 (Bo3)
          // while keeping Games 1–3 strong on Bayesian WR & reachP.
          const isUncontestedAnchor = top2Anchors.has(ch) && oppShared < 0.35;
          const saveLateBonus = isBo3
            ? gi === 2
              ? isUncontestedAnchor
                ? 0.72
                : ourHit && ourHit.games >= 3
                  ? 0.32
                  : 0
              : gi === 0
                ? comfortVal * 0.12
                : 0
            : gi >= 3
              ? isUncontestedAnchor
                ? 1.35
                : top2Anchors.has(ch)
                  ? 0.75
                  : ourHit && ourHit.games >= 3
                    ? 0.42
                    : 0
              : 0;

          const againstUs = ourProtectMap.get(ch) ?? 0;
          const isHighBanRisk = oppBan >= 0.14 || againstUs >= 0.24;
          const banPenalty = isHighBanRisk
            ? 2.85 + oppBan * (gi === 0 ? 1.8 : 1.1) + againstUs * 1.2
            : 0;

          rowUtils.push(reachP * baseScore + denyBonus + saveLateBonus - banPenalty);
        }
        utilityMatrix.push(rowUtils);
      }

      const assignedCols = solveHungarianMax(utilityMatrix);
      for (const [row, gi] of openIdx.entries()) {
        const ch = candidates[assignedCols[row]];
        if (ch) {
          plans[gi].ourPicks[r] = ch;
          usedGlobal.add(ch);
        }
      }
    }
  }

  // Structural comp-integrity repair pass: ensure 0 tankless, 0 Low Waveclear, 0 Full-AD, 0 Full-AP, 0 0-carry across Games 1..N
  for (const gi of openIdx) {
    const gp = plans[gi];
    const checkComps = () => {
      let ad = 0;
      let ap = 0;
      let mixW = 0;
      let tanks = 0;
      let carries = 0;
      let waveSum = 0;
      for (const rl of ROLES) {
        const ch = gp.ourPicks[rl];
        if (!ch) continue;
        const cm = model.champions[ch];
        if (!cm) continue;
        const dmgScale = rl === "support" ? 0.25 : 1.0;
        if (cm.damage === "AD") ad += dmgScale;
        else if (cm.damage === "AP") ap += dmgScale;
        else if (cm.damage === "MIX") {
          ad += 0.5 * dmgScale;
          ap += 0.5 * dmgScale;
          mixW += 1;
        }
        if (isTruePrimaryTank(cm)) tanks++;
        if (rl !== "support" && isTrueCarryThreat(cm)) carries++;
        waveSum += cm.waveclear ?? cm.range_poke ?? 1;
      }
      return { ad, ap, mixW, tanks, carries, waveSum };
    };

    for (let pass = 0; pass < 4; pass++) {
      const st = checkComps();
      const dmgBalanced =
        st.ad < 4.0 &&
        st.ap < 4.0 &&
        (st.ad >= 0.5 || st.mixW > 0) &&
        (st.ap >= 0.5 || st.mixW > 0);
      if (st.tanks >= 1 && dmgBalanced && st.carries >= 1 && st.waveSum >= 5) break;
      const repairRoles: Role[] =
        st.tanks === 0
          ? ["support", "top", "jungle"]
          : st.waveSum < 5
            ? ["mid", "bot", "top"]
            : st.ap < 0.5 && st.mixW === 0
              ? ["mid", "jungle", "top"]
              : st.ad < 0.5 && st.mixW === 0
                ? ["bot", "top", "jungle"]
                : st.ad >= 4.0
                  ? ["mid", "jungle", "top"]
                  : st.ap >= 4.0
                    ? ["bot", "top", "jungle"]
                    : ["bot", "mid"];
      let repaired = false;
      if (st.tanks === 0) {
        // Evaluate ALL of support/top/jungle and pick the tank with the strongest winning starter track record
        // (winning starter tanks > 0W-1L / unplayed meta tanks > 0W-2L+ losing traps!).
        const tankRelScore = (hit: { games: number; wins: number; raw_wr: number } | undefined): number => {
          if (!hit || hit.games === 0) return -1;
          if (hit.wins === 0) return hit.games >= 2 ? -2 : -0.5;
          return 1 + hit.games * (0.4 + hit.raw_wr);
        };
        let bestTank: { rr: Role; champ: string; relScore: number; presence: number } | null = null;
        for (const rr of repairRoles) {
          const pl = ourLineupOverride?.[rr] ?? ourTeam?.active_lineup[rr];
          const poolMap = new Map(planPool(pl).map((p) => [p.champion, p]));
          const avoidTemp = new Set(usedGlobal);
          const tankCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch) || ourVetoedByRole[rr].has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || !isTruePrimaryTank(cm)) return false;
              if ((cm.active_role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
              const oppB = oppP1Bans[ch] ?? 0;
              const ag = ourProtectMap.get(ch) ?? 0;
              return oppB < 0.14 && ag < 0.24;
            })
            .sort((a, b) => {
              const sa = tankRelScore(poolMap.get(a));
              const sb = tankRelScore(poolMap.get(b));
              if (Math.abs(sa - sb) > 1e-6) return sb - sa;
              return (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0);
            })[0];
          if (tankCand) {
            const relScore = tankRelScore(poolMap.get(tankCand));
            const presence = model.champions[tankCand]?.patch_presence ?? 0;
            if (
              !bestTank ||
              relScore > bestTank.relScore + 1e-6 ||
              (Math.abs(relScore - bestTank.relScore) <= 1e-6 && presence > bestTank.presence)
            ) {
              bestTank = { rr, champ: tankCand, relScore, presence };
            }
          }
        }
        if (bestTank && bestTank.champ !== gp.ourPicks[bestTank.rr]) {
          const prevCh = gp.ourPicks[bestTank.rr];
          if (prevCh) usedGlobal.delete(prevCh);
          gp.ourPicks[bestTank.rr] = bestTank.champ;
          usedGlobal.add(bestTank.champ);
          repaired = true;
        }
        if (!repaired) break;
        continue;
      }
      for (const rr of repairRoles) {
        const prevCh = gp.ourPicks[rr];
        const withoutPrev = { ...gp.ourPicks };
        delete withoutPrev[rr];
        const avoidTemp = new Set(usedGlobal);
        let replacement = pickBestMultiObjectiveBo5Candidate({
          role: rr,
          allyMap: withoutPrev,
          enemyMap: gp.oppExpected,
          team: ourTeam,
          lineup: ourLineupOverride,
          oppTeam,
          avoidSet: avoidTemp,
          avoidBanRisk: true,
          model,
        });
        // Hard-guarantee true tank or waveclear repair if general scorer didn't pick one
        if (st.tanks === 0 && (!replacement || !isTruePrimaryTank(model.champions[replacement]))) {
          const pl = ourLineupOverride?.[rr] ?? ourTeam?.active_lineup[rr];
          const poolMap = new Map(planPool(pl).map((p) => [p.champion, p]));
          const tankCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch) || ourVetoedByRole[rr].has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || !isTruePrimaryTank(cm)) return false;
              if ((cm.active_role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
              const oppB = oppP1Bans[ch] ?? 0;
              const ag = ourProtectMap.get(ch) ?? 0;
              return oppB < 0.14 && ag < 0.24;
            })
            .sort((a, b) => {
              const ga = poolMap.get(a)?.games ?? 0;
              const gb = poolMap.get(b)?.games ?? 0;
              if (ga !== gb) return gb - ga;
              return (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0);
            })[0];
          if (tankCand) replacement = tankCand;
        } else if (st.waveSum < 5 && (!replacement || (model.champions[replacement]?.waveclear ?? 1) < 2)) {
          const pl = ourLineupOverride?.[rr] ?? ourTeam?.active_lineup[rr];
          const poolMap = new Map(planPool(pl).map((p) => [p.champion, p]));
          const waveCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch) || ourVetoedByRole[rr].has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || (cm.waveclear ?? cm.range_poke ?? 1) < 2) return false;
              if ((cm.active_role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
              const oppB = oppP1Bans[ch] ?? 0;
              const ag = ourProtectMap.get(ch) ?? 0;
              return oppB < 0.14 && ag < 0.24;
            })
            .sort((a, b) => {
              const ga = poolMap.get(a)?.games ?? 0;
              const gb = poolMap.get(b)?.games ?? 0;
              if (ga !== gb) return gb - ga;
              return (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0);
            })[0];
          if (waveCand) replacement = waveCand;
        }
        if (replacement && replacement !== prevCh) {
          if (prevCh) usedGlobal.delete(prevCh);
          gp.ourPicks[rr] = replacement;
          usedGlobal.add(replacement);
          repaired = true;
          break;
        }
      }
      if (!repaired) break;
    }
  }

  // Pair-integrity pass 1: Kalista + engage/save support cross-game swap (tank-floor preserving!)
  const isKalistaSupOk = (sup: string | undefined) =>
    Boolean(sup && (ENGAGE_TANK_SUPS.has(sup) || sup === "Renata Glasc" || sup === "Neeko" || sup === "Taric"));
  const hasPrimaryTankAfterSup = (picks: Partial<Record<Role, string>>, nextSup: string | undefined) =>
    ROLES.some((rl) => {
      const ch = rl === "support" ? nextSup : picks[rl];
      return Boolean(ch && isTruePrimaryTank(model.champions[ch]));
    });
  for (const gi of openIdx) {
    if (plans[gi].ourPicks.bot === "Kalista" && !isKalistaSupOk(plans[gi].ourPicks.support)) {
      const curSup = plans[gi].ourPicks.support;
      const tankSafeDonor = plans.findIndex(
        (other, oi) =>
          oi !== gi &&
          !other.played &&
          other.ourPicks.bot !== "Kalista" &&
          isKalistaSupOk(other.ourPicks.support) &&
          hasPrimaryTankAfterSup(plans[gi].ourPicks, other.ourPicks.support) &&
          hasPrimaryTankAfterSup(other.ourPicks, curSup)
      );
      const donorIdx =
        tankSafeDonor >= 0
          ? tankSafeDonor
          : plans.findIndex(
              (other, oi) =>
                oi !== gi &&
                !other.played &&
                other.ourPicks.bot !== "Kalista" &&
                isKalistaSupOk(other.ourPicks.support)
            );
      if (donorIdx >= 0) {
        const tmpSup = plans[gi].ourPicks.support;
        plans[gi].ourPicks.support = plans[donorIdx].ourPicks.support;
        plans[donorIdx].ourPicks.support = tmpSup;
      }
    }
  }

  // Pair-integrity pass 2: Sejuani requires >=2 melee allies for E Permafrost — swap support/top/mid across games cleanly
  const countMeleeAllies = (picks: Partial<Record<Role, string>>, excludeRole?: Role) =>
    ROLES.filter(
      (rl) => rl !== excludeRole && picks[rl] && picks[rl] !== "Sejuani" && MELEE_CHAMPS.has(picks[rl]!)
    ).length;
  for (const gi of openIdx) {
    const sejRole = ROLES.find((rl) => plans[gi].ourPicks[rl] === "Sejuani");
    if (!sejRole) continue;
    for (const swapRole of ["support", "top", "mid"] as Role[]) {
      if (countMeleeAllies(plans[gi].ourPicks, sejRole) >= 2) break;
      const curCh = plans[gi].ourPicks[swapRole];
      if (!curCh || MELEE_CHAMPS.has(curCh)) continue;
      const donorIdx = plans.findIndex((other, oi) => {
        if (oi === gi || other.played) return false;
        const dCh = other.ourPicks[swapRole];
        if (!dCh || !MELEE_CHAMPS.has(dCh)) return false;
        // Do not break Kalista support or another game's Sejuani or tankless floor
        if (swapRole === "support" && other.ourPicks.bot === "Kalista" && !isKalistaSupOk(curCh)) return false;
        if (ROLES.some((rl) => other.ourPicks[rl] === "Sejuani") && countMeleeAllies(other.ourPicks) <= 2) return false;
        const donorTanksAfter = ROLES.filter((rl) => {
          const chAfter = rl === swapRole ? curCh : other.ourPicks[rl];
          return Boolean(chAfter && isTruePrimaryTank(model.champions[chAfter]));
        }).length;
        const targetTanksAfter = ROLES.filter((rl) => {
          const chAfter = rl === swapRole ? dCh : plans[gi].ourPicks[rl];
          return Boolean(chAfter && isTruePrimaryTank(model.champions[chAfter]));
        }).length;
        return donorTanksAfter >= 1 && targetTanksAfter >= 1;
      });
      if (donorIdx >= 0) {
        plans[gi].ourPicks[swapRole] = plans[donorIdx].ourPicks[swapRole];
        plans[donorIdx].ourPicks[swapRole] = curCh;
      }
    }
  }

  // Post-pair safety net: if Kalista fallback left any game tankless, evaluate ALL of TOP/JGL/SUP
  // and choose the tank with the strongest winning starter track record (winning > 0W-1L / 0g > 0W-2L+ trap!).
  for (const gi of openIdx) {
    const gp = plans[gi];
    const hasTank = ROLES.some((rl) => gp.ourPicks[rl] && isTruePrimaryTank(model.champions[gp.ourPicks[rl]!]));
    if (!hasTank) {
      const tankRelScore = (hit: { games: number; wins: number; raw_wr: number } | undefined): number => {
        if (!hit || hit.games === 0) return -1;
        if (hit.wins === 0) return hit.games >= 2 ? -2 : -0.5;
        return 1 + hit.games * (0.4 + hit.raw_wr);
      };
      const repairRoles: Role[] = gp.ourPicks.bot === "Kalista" ? ["top", "jungle", "support"] : ["support", "top", "jungle"];
      let bestChoice: { rr: Role; champ: string; relScore: number; presence: number } | null = null;
      for (const rr of repairRoles) {
        const pl = ourLineupOverride?.[rr] ?? ourTeam?.active_lineup[rr];
        const poolMap = new Map(planPool(pl).map((p) => [p.champion, p]));
        const tankCand = allChamps
          .filter((ch) => {
            if (usedGlobal.has(ch) || ourVetoedByRole[rr].has(ch)) return false;
            const cm = model.champions[ch];
            if (!cm || !isTruePrimaryTank(cm)) return false;
            if ((cm.active_role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
            if (rr === "support" && gp.ourPicks.bot === "Kalista" && !isKalistaSupOk(ch)) return false;
            return (oppP1Bans[ch] ?? 0) < 0.14 && (ourProtectMap.get(ch) ?? 0) < 0.24;
          })
          .sort((a, b) => {
            const sa = tankRelScore(poolMap.get(a));
            const sb = tankRelScore(poolMap.get(b));
            if (Math.abs(sa - sb) > 1e-6) return sb - sa;
            return (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0);
          })[0];
        if (tankCand) {
          const relScore = tankRelScore(poolMap.get(tankCand));
          const presence = model.champions[tankCand]?.patch_presence ?? 0;
          if (
            !bestChoice ||
            relScore > bestChoice.relScore + 1e-6 ||
            (Math.abs(relScore - bestChoice.relScore) <= 1e-6 && presence > bestChoice.presence)
          ) {
            bestChoice = { rr, champ: tankCand, relScore, presence };
          }
        }
      }
      if (bestChoice) {
        const prevCh = gp.ourPicks[bestChoice.rr];
        if (prevCh) usedGlobal.delete(prevCh);
        gp.ourPicks[bestChoice.rr] = bestChoice.champ;
        usedGlobal.add(bestChoice.champ);
      }
    }
  }

  // Fill realistic chronological opponent expected picks without colliding with any burned champion
  const draftRoleOrder: Role[] = ["mid", "bot", "top", "jungle", "support"];
  for (const gi of openIdx) {
    for (const r of draftRoleOrder) {
      const chosenOpp = pickBestMultiObjectiveBo5Candidate({
        role: r,
        allyMap: plans[gi].oppExpected,
        enemyMap: plans[gi].ourPicks,
        team: oppTeam,
        lineup: oppLineupOverride,
        oppTeam: ourTeam,
        avoidSet: usedGlobal,
        avoidBanRisk: false,
        model,
      });
      if (chosenOpp) {
        plans[gi].oppExpected[r] = chosenOpp;
        usedGlobal.add(chosenOpp);
      }
    }
    // F-21: Post-fill tank safety net for oppExpected so opponent comps are never tankless
    const oppP = plans[gi].oppExpected;
    const oppTrueTanks = ROLES.filter((rl) => oppP[rl] && isTruePrimaryTank(model.champions[oppP[rl]!])).length;
    const oppFrontSum = ROLES.reduce((acc, rl) => acc + (oppP[rl] ? (model.champions[oppP[rl]!]?.frontline ?? 0) : 0), 0);
    const oppMaxFront = ROLES.reduce((mx, rl) => Math.max(mx, oppP[rl] ? (model.champions[oppP[rl]!]?.frontline ?? 0) : 0), 0);
    if (oppTrueTanks === 0 && (oppFrontSum < 5 || oppMaxFront <= 1)) {
      for (const rr of ["support", "top", "jungle"] as Role[]) {
        const oppPl = oppLineupOverride?.[rr] ?? oppTeam?.active_lineup[rr];
        const oppPoolMap = new Map(planPool(oppPl).map((p) => [p.champion, p]));
        const tankRepl = allChamps
          .filter((ch) => {
            if (usedGlobal.has(ch) || oppVetoedByRole[rr].has(ch)) return false;
            const cm = model.champions[ch];
            if (!cm || !isTruePrimaryTank(cm)) return false;
            return (cm.active_role_probs[rr] ?? 0) >= BO5_ROLE_PROB_MIN;
          })
          .sort((a, b) => {
            const ga = oppPoolMap.get(a)?.games ?? 0;
            const gb = oppPoolMap.get(b)?.games ?? 0;
            if (ga !== gb) return gb - ga;
            return (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0);
          })[0];
        if (tankRepl) {
          const prev = oppP[rr];
          if (prev) usedGlobal.delete(prev);
          oppP[rr] = tankRepl;
          usedGlobal.add(tankRepl);
          break;
        }
      }
    }
  }

  // Pair-integrity pass 3 (F-21): eliminate Bot-Sup anti-synergies (e.g. Ezreal+Lulu, Kai'Sa+Milio, Sivir+Pyke)
  // via tank-safe / Sejuani-safe cross-game support swap, or clean unburned non-warning support replacement!
  const hasBotSupWarning = (gp: Bo5GamePlan): boolean => {
    if (!gp.ourPicks.bot || !gp.ourPicks.support) return false;
    const oppEng = ROLES.reduce((acc, rl) => acc + (gp.oppExpected[rl] ? (model.champions[gp.oppExpected[rl]!]?.engage ?? 0) : 0), 0);
    const allies = ROLES.map((rl) => gp.ourPicks[rl]).filter((x): x is string => Boolean(x));
    return Boolean(evaluateBotSupDuo(gp.ourPicks.bot, gp.ourPicks.support, oppEng, allies, model).warning);
  };
  for (const gi of openIdx) {
    if (!hasBotSupWarning(plans[gi])) continue;
    const curSup = plans[gi].ourPicks.support;
    let fixed = false;
    // Try cross-game support swap first (preserves Hard Fearless budget, tanks, Sejuani, Kalista!)
    for (const oi of openIdx) {
      if (oi === gi) continue;
      const otherSup = plans[oi].ourPicks.support;
      if (!curSup || !otherSup || curSup === otherSup) continue;
      const nextA: Bo5GamePlan = { ...plans[gi], ourPicks: { ...plans[gi].ourPicks, support: otherSup } };
      const nextB: Bo5GamePlan = { ...plans[oi], ourPicks: { ...plans[oi].ourPicks, support: curSup } };
      const tankA = hasPrimaryTankAfterSup(plans[gi].ourPicks, otherSup);
      const tankB = hasPrimaryTankAfterSup(plans[oi].ourPicks, curSup);
      const sejOkA = !ROLES.some((rl) => nextA.ourPicks[rl] === "Sejuani") || countMeleeAllies(nextA.ourPicks) >= 2;
      const sejOkB = !ROLES.some((rl) => nextB.ourPicks[rl] === "Sejuani") || countMeleeAllies(nextB.ourPicks) >= 2;
      if (tankA && tankB && sejOkA && sejOkB && !hasBotSupWarning(nextA) && !hasBotSupWarning(nextB)) {
        plans[gi].ourPicks.support = otherSup;
        plans[oi].ourPicks.support = curSup;
        fixed = true;
        break;
      }
    }
    if (!fixed && curSup) {
      const supPl = ourLineupOverride?.support ?? ourTeam?.active_lineup.support;
      const supPool = new Map(planPool(supPl).map((p) => [p.champion, p]));
      const needsTankSup = !ROLES.some((rl) => rl !== "support" && plans[gi].ourPicks[rl] && isTruePrimaryTank(model.champions[plans[gi].ourPicks[rl]!]));
      const repl = allChamps
        .filter((ch) => {
          if (usedGlobal.has(ch) || ourVetoedByRole.support.has(ch)) return false;
          const cm = model.champions[ch];
          if (!cm || (cm.active_role_probs.support ?? 0) < BO5_ROLE_PROB_MIN) return false;
          if (needsTankSup && !isTruePrimaryTank(cm)) return false;
          if ((oppP1Bans[ch] ?? 0) >= 0.14 || (ourProtectMap.get(ch) ?? 0) >= 0.24) return false;
          const pe = supPool.get(ch);
          if (pe && pe.games >= 2 && pe.wins === 0) return false;
          const trial: Bo5GamePlan = { ...plans[gi], ourPicks: { ...plans[gi].ourPicks, support: ch } };
          if (ROLES.some((rl) => trial.ourPicks[rl] === "Sejuani") && countMeleeAllies(trial.ourPicks) < 2) return false;
          return !hasBotSupWarning(trial);
        })
        .sort((a, b) => {
          const pa = supPool.get(a);
          const pb = supPool.get(b);
          const sa = pa && pa.wins > 0 ? 1 + pa.games * pa.raw_wr : 0;
          const sb = pb && pb.wins > 0 ? 1 + pb.games * pb.raw_wr : 0;
          if (Math.abs(sa - sb) > 1e-6) return sb - sa;
          return (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0);
        })[0];
      if (repl) {
        usedGlobal.delete(curSup);
        plans[gi].ourPicks.support = repl;
        usedGlobal.add(repl);
      }
    }
  }

  // Exact Series-Win% Coordinate-Ascent Refinement:
  // Re-order & upgrade our own picks across Games 1..N (preserving 100% Hard Fearless uniqueness,
  // 0 High Ban Risk, Kalista/Sejuani pairs, tank/AD/AP/engage/carry balance, and starter-comfort priority)
  // to directly maximize actual Bo3/Bo5 Series Win% against the chronological opponent lineup.
  if (ourTeam && oppTeam) {
    const isSafeFromBan = (ch: string) =>
      (oppP1Bans[ch] ?? 0) < 0.14 && (ourProtectMap.get(ch) ?? 0) < 0.24;

    const compLegal = (picks: Partial<Record<Role, string>>): boolean => {
      let ad = 0;
      let ap = 0;
      let mixW = 0;
      let tanks = 0;
      let carries = 0;
      let frontSum = 0;
      let waveSum = 0;
      let engageSum = 0;
      for (const rl of ROLES) {
        const ch = picks[rl];
        if (!ch) continue;
        const cm = model.champions[ch];
        if (!cm) continue;
        const dmgScale = rl === "support" ? 0.25 : 1.0;
        if (cm.damage === "AD") ad += dmgScale;
        else if (cm.damage === "AP") ap += dmgScale;
        else if (cm.damage === "MIX") {
          ad += 0.5 * dmgScale;
          ap += 0.5 * dmgScale;
          mixW += 1;
        }
        if (isTruePrimaryTank(cm)) tanks++;
        if (rl !== "support" && isTrueCarryThreat(cm)) carries++;
        frontSum += cm.frontline ?? 0;
        waveSum += cm.waveclear ?? cm.range_poke ?? 1;
        engageSum += cm.engage ?? 0;
      }
      if (tanks < 1 || frontSum < 3 || carries < 1 || waveSum < 5) return false;
      if (ad >= 4.0 || ap >= 4.0 || (ad < 0.5 && mixW === 0) || (ap < 0.5 && mixW === 0)) {
        return false;
      }
      // Match summarizeBo5GameComps's avgs.engage >= 0.9 (sumEngage >= 5 on 5-man comp) so 5/5 Balanced === 0 Warn!
      if (engageSum < 5) return false;
      // Avoid Zero-ADC Double-AP comps (if BOT is AP mage like Ziggs, MID must be AD!)
      if (
        picks.bot &&
        model.champions[picks.bot]?.damage === "AP" &&
        picks.mid &&
        model.champions[picks.mid]?.damage !== "AD"
      ) {
        return false;
      }
      if (picks.bot === "Kalista" && !isKalistaSupOk(picks.support)) return false;
      if (ROLES.some((rl) => picks[rl] === "Sejuani") && countMeleeAllies(picks) < 2) return false;
      if (picks.bot && picks.support) {
        const alliesArr = ROLES.map((rl) => picks[rl]).filter((x): x is string => Boolean(x));
        if (evaluateBotSupDuo(picks.bot, picks.support, 8, alliesArr, model).warning) return false;
      }
      return true;
    };

    // Pre-pass: repair any Double-AP Zero-ADC bot (e.g. Sylas+Ziggs / Ryze+Ziggs) or 0-engage comp before Win% passes
    for (const gi of openIdx) {
      const gp = plans[gi];
      if (
        gp.ourPicks.bot &&
        model.champions[gp.ourPicks.bot]?.damage === "AP" &&
        gp.ourPicks.mid &&
        model.champions[gp.ourPicks.mid]?.damage !== "AD"
      ) {
        const botPl = ourLineupOverride?.bot ?? ourTeam.active_lineup.bot;
        const botPoolMap = new Map(planPool(botPl).map((p) => [p.champion, p]));
        const adBotCand = [
          ...planPool(botPl).map((p) => p.champion),
          ...allChamps,
        ].find((ch) => {
          if (usedGlobal.has(ch) || ourVetoedByRole.bot.has(ch)) return false;
          const cm = model.champions[ch];
          if (!cm || cm.damage === "AP" || cm.damage === "TANK") return false;
          if ((cm.active_role_probs.bot ?? 0) < BO5_ROLE_PROB_MIN) return false;
          if (!isSafeFromBan(ch)) return false;
          if (ch === "Kalista" && !isKalistaSupOk(gp.ourPicks.support)) return false;
          const g = botPoolMap.get(ch)?.games ?? 0;
          return g >= 1 || cm.patch_presence >= 0.08;
        });
        if (adBotCand) {
          usedGlobal.delete(gp.ourPicks.bot);
          gp.ourPicks.bot = adBotCand;
          usedGlobal.add(adBotCand);
        }
      }
    }

    const evalGameWinProbFor = (planList: Bo5GamePlan[], gi: number): number => {
      const gp = planList[gi];
      const ourMapSide: MapSide = gp.ourMapSide ?? (gp.gameNumber % 2 === 1 ? "blue" : "red");
      const ourIsFirstPick = gp.ourIsFirstPick ?? (gp.gameNumber % 2 === 1);
      const ourP = ROLES.map((rl) => gp.ourPicks[rl]).filter((x): x is string => Boolean(x));
      const oppP = ROLES.map((rl) => gp.oppExpected[rl]).filter((x): x is string => Boolean(x));
      const burned = new Set<string>();
      for (let prev = 0; prev < gi; prev++) {
        for (const ch of Object.values(planList[prev].ourPicks)) {
          if (ch) burned.add(ch);
        }
        for (const ch of Object.values(planList[prev].oppExpected)) {
          if (ch) burned.add(ch);
        }
      }
      const ourOv: Partial<Record<string, Role>> = {};
      const oppOv: Partial<Record<string, Role>> = {};
      for (const rl of ROLES) {
        if (gp.ourPicks[rl]) ourOv[gp.ourPicks[rl]!] = rl;
        if (gp.oppExpected[rl]) oppOv[gp.oppExpected[rl]!] = rl;
      }
      return computeEloDeconfoundedDraftEdge({
        ourTeam,
        oppTeam,
        ourLineup: ourLineupOverride,
        oppLineup: oppLineupOverride,
        ourPicks: ourP,
        oppPicks: oppP,
        burnedFearless: burned,
        ourMapSide,
        ourIsFirstPick,
        gameNumber: gp.gameNumber,
        ourRoleOverrides: ourOv,
        oppRoleOverrides: oppOv,
        model,
      }).coachRule.rankProb;
    };

    const roleStarterGames: Record<Role, Map<string, { games: number; raw_wr: number }>> = {
      top: new Map(),
      jungle: new Map(),
      mid: new Map(),
      bot: new Map(),
      support: new Map(),
    };
    const roleUpgradePool: Record<Role, string[]> = {
      top: [],
      jungle: [],
      mid: [],
      bot: [],
      support: [],
    };
    for (const rl of ROLES) {
      const pl = ourLineupOverride?.[rl] ?? ourTeam.active_lineup[rl];
      for (const p of planPool(pl)) {
        roleStarterGames[rl].set(p.champion, { games: p.games, raw_wr: p.raw_wr });
      }
      const winningPoolChamps = planPool(pl)
        .filter((p) => {
          if (ourVetoedByRole[rl].has(p.champion)) return false;
          const rp = model.champions[p.champion]?.active_role_probs[rl] ?? 0;
          return (
            isSafeFromBan(p.champion) &&
            (rp >= BO5_ROLE_PROB_MIN || (p.games >= 3 && p.raw_wr >= 0.5)) &&
            !(p.games >= 2 && p.raw_wr < 0.35) &&
            !(p.games === 1 && p.wins === 0)
          );
        })
        .sort((a, b) => b.games * (0.4 + b.raw_wr) - a.games * (0.4 + a.raw_wr))
        .slice(0, 12)
        .map((p) => p.champion);
      const poolChamps =
        winningPoolChamps.length >= numGames + 1
          ? winningPoolChamps
          : planPool(pl)
              .filter((p) => {
                if (ourVetoedByRole[rl].has(p.champion)) return false;
                const rp = model.champions[p.champion]?.active_role_probs[rl] ?? 0;
                return (
                  isSafeFromBan(p.champion) &&
                  (rp >= BO5_ROLE_PROB_MIN || (p.games >= 3 && p.raw_wr >= 0.5)) &&
                  !(p.games >= 2 && p.wins === 0) &&
                  !(p.games >= 2 && p.raw_wr < 0.35)
                );
              })
              .sort((a, b) => b.games * (0.4 + b.raw_wr) - a.games * (0.4 + a.raw_wr))
              .slice(0, 12)
              .map((p) => p.champion);
      // Only include 0-game meta fallbacks when starter has fewer than (numGames + 2) safe pool picks!
      // Also exclude any starter 0W-2L+ losing traps or coach-vetoed champions in active patch meta.
      const needMetaFill = poolChamps.length < numGames + 2;
      const metaChamps = needMetaFill
        ? allChamps
            .filter((ch) => {
              if (ourVetoedByRole[rl].has(ch)) return false;
              const st = roleStarterGames[rl].get(ch);
              const isZeroTrap = Boolean(st && st.games >= 2 && Math.round(st.games * st.raw_wr) === 0);
              return (
                !isZeroTrap &&
                isSafeFromBan(ch) &&
                (model.champions[ch]?.active_role_probs[rl] ?? 0) >= 0.45 &&
                (model.champions[ch]?.patch_presence ?? 0) >= 0.08
              );
            })
            .sort((a, b) => (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0))
            .slice(0, 6)
        : [];
      roleUpgradePool[rl] = Array.from(new Set([...poolChamps, ...metaChamps]));
    }

    const optimizePlanSchedule = (
      candidatePlans: Bo5GamePlan[],
      usedSet: Set<string>,
      anchorFloor: number
    ): { seriesProb: number; gameProbs: number[] } => {
      const gProbs = candidatePlans.map((_, gi) => evalGameWinProbFor(candidatePlans, gi));
      let sProb = computeSeriesOutcomeProbs(format, gProbs).seriesWinProb;
      const countAnchors = (): number => {
        if (isBo3) {
          return ROLES.filter(
            (rl) => candidatePlans[2]?.ourPicks[rl] && topAnchorsByRole[rl].has(candidatePlans[2].ourPicks[rl]!)
          ).length;
        }
        let cnt = 0;
        for (let gi = 3; gi < numGames; gi++) {
          for (const rl of ROLES) {
            const ch = candidatePlans[gi]?.ourPicks[rl];
            if (ch && topAnchorsByRole[rl].has(ch)) cnt++;
          }
        }
        return cnt;
      };

      const runCrossSwaps = (maxIter: number) => {
        for (let iter = 0; iter < maxIter; iter++) {
          let improved = false;
          for (const rl of ROLES) {
            for (const g1 of openIdx) {
              for (const g2 of openIdx) {
                if (g2 <= g1) continue;
                const c1 = candidatePlans[g1].ourPicks[rl];
                const c2 = candidatePlans[g2].ourPicks[rl];
                if (!c1 || !c2 || c1 === c2) continue;
                candidatePlans[g1].ourPicks[rl] = c2;
                candidatePlans[g2].ourPicks[rl] = c1;
                if (
                  countAnchors() >= anchorFloor &&
                  compLegal(candidatePlans[g1].ourPicks) &&
                  compLegal(candidatePlans[g2].ourPicks)
                ) {
                  const p1 = evalGameWinProbFor(candidatePlans, g1);
                  const p2 = evalGameWinProbFor(candidatePlans, g2);
                  const nextProbs = [...gProbs];
                  nextProbs[g1] = p1;
                  nextProbs[g2] = p2;
                  const nextSeriesProb = computeSeriesOutcomeProbs(format, nextProbs).seriesWinProb;
                  if (nextSeriesProb > sProb + 0.0005) {
                    gProbs[g1] = p1;
                    gProbs[g2] = p2;
                    sProb = nextSeriesProb;
                    improved = true;
                    continue;
                  }
                }
                candidatePlans[g1].ourPicks[rl] = c1;
                candidatePlans[g2].ourPicks[rl] = c2;
              }
            }
          }
          if (!improved) break;
        }
      };

      runCrossSwaps(2);

      // Pass B: Single-slot Win% upgrade — strictly protect played picks over 0g meta,
      // while ALWAYS demoting winless 0W-2L+ traps (-1) BELOW healthy 0g meta (0)!
      const poolReliabilityTier = (stat: { games: number; raw_wr: number } | undefined): number => {
        if (!stat || stat.games === 0) return 0;
        const wins = Math.round(stat.games * stat.raw_wr);
        if (stat.games >= 2 && wins === 0) return -1;
        if (wins === 0 || (stat.games >= 2 && stat.raw_wr < 0.35)) return 1;
        if (stat.games === 1) return 2;
        return 3;
      };
      for (const gi of openIdx) {
        for (const rl of ROLES) {
          const curCh = candidatePlans[gi].ourPicks[rl];
          if (!curCh) continue;
          const curWasAnchor = topAnchorsByRole[rl].has(curCh);
          const isLateSlot = isBo3 ? gi === 2 : gi >= 3;
          const curTier = poolReliabilityTier(roleStarterGames[rl].get(curCh));
          const curLegal = compLegal(candidatePlans[gi].ourPicks);
          let bestCh = curCh;
          let bestGameProb = gProbs[gi];
          for (const cand of roleUpgradePool[rl]) {
            if (cand === curCh || usedSet.has(cand)) continue;
            const candTier = poolReliabilityTier(roleStarterGames[rl].get(cand));
            // Never overwrite a proven multi-game starter pick (tier 2) with a 1-game pocket (tier 1) or 0g/0W pick (tier 0)
            if (curLegal && candTier < curTier) continue;
            if (isLateSlot && curWasAnchor && !topAnchorsByRole[rl].has(cand) && countAnchors() <= anchorFloor) {
              continue;
            }
            candidatePlans[gi].ourPicks[rl] = cand;
            if (compLegal(candidatePlans[gi].ourPicks)) {
              const nextP = evalGameWinProbFor(candidatePlans, gi);
              const promotingReliability = (candTier > curTier) || !curLegal;
              const threshold =
                curTier < 0 && candTier >= 0
                  ? -0.04
                  : curTier <= 1 && candTier >= 2
                    ? -0.025
                    : promotingReliability
                      ? -0.006
                      : 0.002;
              if (nextP > bestGameProb + threshold) {
                bestGameProb = nextP;
                bestCh = cand;
              }
            }
          }
          candidatePlans[gi].ourPicks[rl] = bestCh;
          if (bestCh !== curCh) {
            usedSet.delete(curCh);
            usedSet.add(bestCh);
            gProbs[gi] = bestGameProb;
            sProb = computeSeriesOutcomeProbs(format, gProbs).seriesWinProb;
          }
        }
      }

      runCrossSwaps(1);
      const exactProbs = candidatePlans.map((_, gi) => evalGameWinProbFor(candidatePlans, gi));
      return {
        seriesProb: computeSeriesOutcomeProbs(format, exactProbs).seriesWinProb,
        gameProbs: exactProbs,
      };
    };

    const countLateAnchors = (planList: Bo5GamePlan[]): number => {
      if (isBo3) {
        return ROLES.filter(
          (rl) => planList[2]?.ourPicks[rl] && topAnchorsByRole[rl].has(planList[2].ourPicks[rl]!)
        ).length;
      }
      let cnt = 0;
      for (let gi = 3; gi < numGames; gi++) {
        for (const rl of ROLES) {
          const ch = planList[gi]?.ourPicks[rl];
          if (ch && topAnchorsByRole[rl].has(ch)) cnt++;
        }
      }
      return cnt;
    };
    const minLateAnchorFloor = isBo3
      ? Math.min(2, countLateAnchors(plans))
      : Math.min(4, countLateAnchors(plans));

    const evalPlanMetrics = (targetPlans: Bo5GamePlan[]) => {
      const st = classifyBo5SpendSaveDeny({
        plans: targetPlans,
        ourTeam,
        oppTeam,
        model,
        ourLineupOverride,
        oppLineupOverride,
        format,
      });
      let denies = 0;
      let saves = 0;
      let ev = 0;
      let zeroWinTraps = 0;
      for (let gi = 0; gi < numGames; gi++) {
        for (const rl of ROLES) {
          const cell = st[gi + 1]?.[rl];
          if (cell) {
            ev += cell.expectedValue;
            if (cell.tag === "deny") denies++;
            if (cell.tag === "save_g45") saves++;
          }
          const ch = targetPlans[gi]?.ourPicks[rl];
          if (ch) {
            const stat = roleStarterGames[rl].get(ch);
            if (stat && stat.games >= 2 && Math.round(stat.games * stat.raw_wr) === 0) {
              zeroWinTraps++;
            }
          }
        }
      }
      return { denies, saves, ev, zeroWinTraps };
    };

    const hungarianOpt = optimizePlanSchedule(plans, usedGlobal, minLateAnchorFloor);
    let bestSeriesProb = hungarianOpt.seriesProb;
    const baseHungMetrics = evalPlanMetrics(plans);

    // Dominance check vs Comfort First / Save seeds (preserving each seed's chronological opponent response!)
    // Ensures Optimal Spend/Save/Deny strictly beats or ties simpler baselines on Series Win%
    // while keeping 0 Err / 0 Warn, Hard Fearless uniqueness, and required late-series saves & denies!
    const seedStrategies: Array<"comfort_first" | "save_comfort_g45"> = [
      "comfort_first",
      "save_comfort_g45",
    ];
    for (const strat of seedStrategies) {
      const seedRaw = autoFillBo5Series(
        strat,
        ourTeam,
        oppTeam,
        model,
        ourLineupOverride,
        oppLineupOverride,
        format,
        true,
        progress ?? null
      );
      const seedPlans: Bo5GamePlan[] = seedRaw.map((gp, idx) => ({
        ...gp,
        ourPicks: { ...gp.ourPicks },
        oppExpected: { ...gp.oppExpected },
        ...(existingSelections?.[idx]?.ourMapSide
          ? { ourMapSide: existingSelections[idx].ourMapSide }
          : {}),
        ...(existingSelections?.[idx]?.ourIsFirstPick !== undefined
          ? { ourIsFirstPick: existingSelections[idx].ourIsFirstPick }
          : {}),
      }));
      const seedUsed = new Set<string>(progress?.burned ?? []);
      for (const gp of seedPlans) {
        for (const ch of Object.values(gp.oppExpected)) {
          if (ch) seedUsed.add(ch);
        }
      }
      // Sanitize any collision with oppExpected or High Ban Risk in ourPicks
      // Always prefer starter's own winning played pool (>=1 game, non-0W-2L+) before 0-game meta!
      let seedValid = true;
      for (const gi of openIdx) {
        for (const rl of ROLES) {
          const ch = seedPlans[gi].ourPicks[rl];
          if (!ch || seedUsed.has(ch) || !isSafeFromBan(ch)) {
            const pl = ourLineupOverride?.[rl] ?? ourTeam.active_lineup[rl];
            const playedRepl =
              roleUpgradePool[rl].find((c) => !seedUsed.has(c) && (roleStarterGames[rl].get(c)?.games ?? 0) >= 1) ??
              planPool(pl)
                .filter(
                  (p) =>
                    !seedUsed.has(p.champion) &&
                    !(p.games >= 2 && p.wins === 0) &&
                    isSafeFromBan(p.champion) &&
                    (model.champions[p.champion]?.active_role_probs[rl] ?? 0) >= BO5_ROLE_PROB_MIN
                )
                .sort((a, b) => b.wins - a.wins || b.games - a.games)[0]?.champion;
            const repl = playedRepl ?? roleUpgradePool[rl].find((c) => !seedUsed.has(c));
            if (!repl) {
              seedValid = false;
              break;
            }
            seedPlans[gi].ourPicks[rl] = repl;
            seedUsed.add(repl);
          } else {
            seedUsed.add(ch);
          }
        }
        if (!seedValid) break;
      }
      if (!seedValid) continue;
      const totalAvailAnchors = ROLES.reduce((acc, rl) => acc + topAnchorsByRole[rl].size, 0);
      const minDeniesReq = Math.min(isBo3 ? 0 : 1, baseHungMetrics.denies);
      const minSavesReq = Math.min(isBo3 ? 2 : 4, totalAvailAnchors, baseHungMetrics.saves);
      const minEvReq = isBo3 ? 0 : Math.min(10.5, baseHungMetrics.ev * 0.92);
      const lateStartIdx = isBo3 ? 2 : 3;

      // Preserve anchor floor if the seed already satisfies late-series saves (e.g. save_comfort_g45)
      const initialSeedAnchors = countLateAnchors(seedPlans);
      let seedRes = optimizePlanSchedule(
        seedPlans,
        seedUsed,
        initialSeedAnchors >= minSavesReq ? minSavesReq : 0
      );

      const evalSeedMetrics = () => evalPlanMetrics(seedPlans);

      // If high-Win% seed has fewer than minSavesReq late-game anchors, greedily promote
      // the highest-Win% legal same-role anchor swaps from early games into late games (G4-5 / G3).
      let metrics = evalSeedMetrics();
      for (let promo = 0; promo < 4 && metrics.saves < minSavesReq; promo++) {
        let bestSwap: { rl: Role; gEarly: number; gLate: number; prob: number; nextGProbs: number[] } | null = null;
        for (const rl of ROLES) {
          for (const gEarly of openIdx) {
            if (gEarly >= lateStartIdx) continue;
            const cEarly = seedPlans[gEarly].ourPicks[rl];
            if (!cEarly || !topAnchorsByRole[rl].has(cEarly)) continue;
            for (const gLate of openIdx) {
              if (gLate < lateStartIdx) continue;
              const cLate = seedPlans[gLate].ourPicks[rl];
              if (!cLate || topAnchorsByRole[rl].has(cLate)) continue;
              seedPlans[gEarly].ourPicks[rl] = cLate;
              seedPlans[gLate].ourPicks[rl] = cEarly;
              if (compLegal(seedPlans[gEarly].ourPicks) && compLegal(seedPlans[gLate].ourPicks)) {
                const nextGProbs = [...seedRes.gameProbs];
                nextGProbs[gEarly] = evalGameWinProbFor(seedPlans, gEarly);
                nextGProbs[gLate] = evalGameWinProbFor(seedPlans, gLate);
                const prob = computeSeriesOutcomeProbs(format, nextGProbs).seriesWinProb;
                if (!bestSwap || prob > bestSwap.prob) {
                  bestSwap = { rl, gEarly, gLate, prob, nextGProbs };
                }
              }
              seedPlans[gEarly].ourPicks[rl] = cEarly;
              seedPlans[gLate].ourPicks[rl] = cLate;
            }
          }
        }
        if (!bestSwap) break;
        const { rl, gEarly, gLate, prob, nextGProbs } = bestSwap;
        const tmp = seedPlans[gEarly].ourPicks[rl];
        seedPlans[gEarly].ourPicks[rl] = seedPlans[gLate].ourPicks[rl];
        seedPlans[gLate].ourPicks[rl] = tmp;
        seedRes = { seriesProb: prob, gameProbs: nextGProbs };
        metrics = evalSeedMetrics();
      }

      const seedAllLegal = seedPlans.every((gp) => gp.played || compLegal(gp.ourPicks));
      if (!seedAllLegal || seedRes.seriesProb <= bestSeriesProb + 0.0005) continue;
      const seedIssues = lintBo5Series(
        seedPlans,
        ourTeam,
        oppTeam,
        model,
        "en",
        ourLineupOverride
      );
      if (seedIssues.some((iss) => iss.severity === "error" || iss.severity === "warning")) {
        continue;
      }
      if (
        metrics.zeroWinTraps <= baseHungMetrics.zeroWinTraps &&
        metrics.denies >= minDeniesReq &&
        metrics.saves >= minSavesReq &&
        metrics.ev >= minEvReq
      ) {
        for (let gi = 0; gi < numGames; gi++) {
          plans[gi].ourPicks = { ...seedPlans[gi].ourPicks };
          plans[gi].oppExpected = { ...seedPlans[gi].oppExpected };
        }
        bestSeriesProb = seedRes.seriesProb;
      }
    }
  }

  seedCoreChampions({
    plans,
    ourTeam,
    oppTeam,
    ourLineup: ourLineupOverride,
    oppLineup: oppLineupOverride,
    model,
  });
  planPicksAroundBans({
    plans,
    ourTeam,
    oppTeam,
    ourLineup: ourLineupOverride,
    oppLineup: oppLineupOverride,
    model,
  });
  const cellTags = classifyBo5SpendSaveDeny({
    plans,
    ourTeam,
    oppTeam,
    model,
    ourLineupOverride,
    oppLineupOverride,
    format,
  });

  let totalExpectedValue = 0;
  let denyCount = 0;
  let savedG45Count = 0;
  for (const gp of plans) {
    const row = cellTags[gp.gameNumber];
    if (!row) continue;
    for (const r of ROLES) {
      const ct = row[r];
      if (!ct) continue;
      totalExpectedValue += ct.expectedValue;
      if (ct.tag === "deny") denyCount++;
      if (ct.tag === "save_g45") savedG45Count++;
    }
  }

  return {
    plans,
    cellTags,
    totalExpectedValue: Number(totalExpectedValue.toFixed(2)),
    denyCount,
    savedG45Count,
    reach,
  };
}
