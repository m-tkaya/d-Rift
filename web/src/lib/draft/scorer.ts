import { presenceLabel } from "../meta-window";
import {
BALL_DELIVERY_PARTNERS,
ENGAGE_TANK_SUPS,
evaluateCompSynergySide,
evaluateIncrementalPickSynergy,
HIGH_ECON_CARRIES,
HYPER_CARRY_BOTS,
isTruePrimaryTank,
KNOCKUP_ENABLERS,
LUCIAN_ENABLERS,
MELEE_CHAMPS,
PASSIVE_ENCHANTERS,
PEEL_WARDEN_SUPS
} from "../comp-synergy";
import { possessive,roleLabel } from "../i18n";
import {
  getActiveProtects,
  isPlanPick,
  isPlanReadyEntry,
  poolRecordLabel,
  toPlanWeight,
} from "../player-data";
import type {
ChampionModelEntry,
CompactTreeNode,
DraftModelBundle,
DraftTurnSlot,
LaneCounter,
Locale,
MapSide,
PlayerProfile,
Role,
ShowcaseGame,
SynergyPair,
TeamDossier
} from "../types";

import { computeEloDeconfoundedDraftEdge,evalCompScoreAndDiag } from "./comp-audit";
import {
build20TurnSchedule,
getCachedAiLookups,
HIGH_MOBILITY_THREATS_WEB,
inferOpenRolesPure,
mulberry32,
resolveTeamRolesAndFlex,
ROLES,
type ResolvedPickRole,
} from "./turn-rules";

export type RosterFitStatus =
  | "proven_comfort"
  | "low_wr_comfort"
  | "off_meta_comfort"
  | "meta_reach"
  | "coach_ready";

export interface TwoPlyExpectimaxMetrics {
  /** Expected win-probability delta (pp) across opponent's Top-3 V4.2 replies. */
  expectedDeltaPp: number;
  /** Most punishing enemy reply among their Top-3 V4.2 responses. */
  worstReplyChamp: string;
  worstReplySlotLabel: string;
  worstReplyProbPct: number;
  worstReplyDeltaPp: number;
  /** Bo5 Fearless G1-2 comfort burn alert when locking leaves <=2 >=3g backups for G3-5. */
  fearlessBurnRisk?: "save_alert" | "safe_spend";
  fearlessRemainingComfort?: number;
  fearlessBurnNote?: string;
}

export interface ActionSuggestion {
  champion: string;
  role: Role;
  score: number;
  probability: number;
  tags: string[];
  reason: string;
  factors?: Array<{ label: string; value: number }>;
  safeToBan?: boolean;
  volatileBlindWarning?: string;
  rosterFit?: {
    status: RosterFitStatus;
    label: string;
  };
  twoPly?: TwoPlyExpectimaxMetrics;
}

export interface RoleScopedRosterEval {
  player: string | null;
  games: number;
  rawWr: number;
  ebWr: number;
  gd14: number | null;
  hot: boolean;
  rawAff: number;
  /** WR- & GD@14-calibrated open-role comfort score (penalizes losing volume traps & dead-patch stale comfort!) */
  qualityComfort: number;
  /** Extra drag if champion is effectively dead in current patch (<5% presence) unless coach maxed Comfort */
  stalePatchPenalty: number;
  isMetaReach: boolean;
  badge?: {
    status: RosterFitStatus;
    label: string;
  };
}

/**
 * Strictly Role-Scoped, WR-Calibrated, Stale-Patch-Aware Roster Fit Evaluator.
 * Eliminates cross-role flex comfort leakage (e.g. locked Mid's Jayce games NEVER leak into open Top!),
 * distinguishes Proven Winning Comfort (>=50% WR / +GD@14) from Low-WR Comfort Traps (<45% WR),
 * dampens dead-patch 2025 comfort (<5% v16.17 presence), and flags 0-game Meta Reaches transparently!
 */
export function evalRoleScopedRosterFit(params: {
  champion: string;
  targetRole: Role;
  roleProbs: Record<Role, number>;
  openRoleProbs: Record<Role, number>;
  lineup: Record<Role, PlayerProfile> | undefined;
  patchPresence: number;
  comfortSlider: number;
  locale: Locale;
  isBanContext?: boolean;
}): RoleScopedRosterEval {
  const {
    champion,
    targetRole,
    roleProbs,
    openRoleProbs,
    lineup,
    patchPresence,
    comfortSlider,
    isBanContext = false,
  } = params;

  const targetPl = lineup?.[targetRole];
  const targetPe = targetPl?.pool.find((p) => p.champion === champion);

  // Weighted comfort strictly across OPEN roles so locked players NEVER bleed comfort into open lanes!
  let openFitSum = 0;
  let weightedQuality = 0;
  let weightedRawAff = 0;
  let anyOpenHot = false;

  for (const r of ROLES) {
    const rp = roleProbs[r] ?? 0;
    const op = openRoleProbs[r] ?? 0;
    const pl = lineup?.[r];
    const pe = toPlanWeight(pl?.pool.find((p) => p.champion === champion));
    const games = pe?.games ?? 0;
    // Never skip a starter's proven 2+g pocket pick in an open role when global role_prob < 4%!
    const effRp = games >= 2 ? Math.max(rp, 0.25) : rp;
    const w = effRp * op;
    if (w < 0.04) continue;
    openFitSum += w;
    if (!pl) continue;
    const rawWr = pe?.raw_wr ?? 0.5;
    const ebWr = pe?.eb_wr ?? 0.5;
    const gd14 = pe?.avg_gd14 ?? null;
    const poolAff = games > 0 ? Math.min(0.42, games / 18) : 0;
    const recordedAff = pl.affinity_live?.[champion] ?? poolAff;
    const liveAff = pe?.coachReady ? Math.max(recordedAff, poolAff) : recordedAff;
    const hotVal = pl.hot_live?.[champion] ?? (pe?.hot_streak ? 0.55 : 0);
    if (pe?.hot_streak || hotVal >= 0.35) anyOpenHot = true;

    let qScore = 0;
    if (games > 0) {
      if (games >= 4 && rawWr < 0.36) {
        // Negative-WR comfort trap: penalize instead of rewarding volume!
        qScore = -0.3;
      } else if (games >= 3 && rawWr < 0.45) {
        // Low-WR volume comfort (e.g., 9g 44% WR): steep discount!
        qScore = liveAff * 0.35;
      } else {
        const wrMult = ebWr >= 0.54 ? 1.35 : ebWr >= 0.5 ? 1.08 : 0.85;
        const gdAdj =
          gd14 !== null && gd14 >= 200
            ? 0.22
            : gd14 !== null && gd14 <= -250
              ? -0.16
              : 0;
        const provenBonus = games >= 3 && rawWr >= 0.55 ? 0.38 : 0;
        qScore = liveAff * wrMult + gdAdj + provenBonus + hotVal * 0.45;
      }
    }

    weightedRawAff += w * liveAff;
    weightedQuality += w * qScore;
  }

  const normAff = openFitSum > 0.01 ? weightedRawAff / openFitSum : 0;
  let qualityComfort = openFitSum > 0.01 ? weightedQuality / openFitSum : 0;

  // Smooth, kink-free stale-patch dampening (no discontinuous cliff at slider=80!)
  // At Balanced/Meta (slider <= 50), dampens <5% presence comfort to 0.45x with -0.55 stalePatchPenalty;
  // smoothly relaxes to 1.0x and 0 penalty at Pure Comfort (100).
  const comfortRelax = Math.max(0, Math.min(1, (comfortSlider - 50) / 50));
  let stalePatchPenalty = 0;
  if (patchPresence < 0.05) {
    if (qualityComfort > 0) qualityComfort *= 0.45 + 0.55 * comfortRelax;
    stalePatchPenalty = -0.55 * (1 - comfortRelax);
  }

  const games = targetPe?.games ?? 0;
  const rawWr = targetPe?.raw_wr ?? 0.5;
  const ebWr = targetPe?.eb_wr ?? 0.5;
  const gd14 = targetPe?.avg_gd14 ?? null;
  const player = targetPl?.player_name ?? null;
  const isMetaReach = games === 0 && !targetPe?.coachReady;

  let badge: RoleScopedRosterEval["badge"];
  if (player) {
    if (targetPe?.coachReady && games < 3) {
      badge = { status: "coach_ready", label: `${player} ${poolRecordLabel(targetPe)}` };
    } else if (games >= 3 && rawWr < 0.45) {
      badge = {
        status: "low_wr_comfort",
        label: `${player} ${games} ${games === 1 ? "game" : "games"} · ${Math.round(rawWr * 100)}% WR (Low WR)`,
      };
    } else if (games >= 3 && patchPresence < 0.06) {
      badge = {
        status: "off_meta_comfort",
        label: `${player} ${games} ${games === 1 ? "game" : "games"} · Off-Meta (<6%)`,
      };
    } else if (games >= 3 && rawWr >= 0.5) {
      badge = {
        status: "proven_comfort",
        label: `${player} ${games} ${games === 1 ? "game" : "games"} · ${Math.round(rawWr * 100)}% WR`,
      };
    } else if (games >= 2 && (roleProbs[targetRole] ?? 0) < 0.15 && rawWr >= 0.5) {
      badge = {
        status: "proven_comfort",
        label: `${player} ${games} ${games === 1 ? "game" : "games"} · Pocket (${Math.round(rawWr * 100)}%)`,
      };
    } else if (games === 0 && !isBanContext) {
      badge = {
        status: "meta_reach",
        label: `0 games ${player} · Meta Reach`,
      };
    }
  }

  return {
    player,
    games,
    rawWr,
    ebWr,
    gd14,
    hot: anyOpenHot || Boolean(targetPe?.hot_streak),
    rawAff: normAff,
    qualityComfort,
    stalePatchPenalty,
    isMetaReach,
    badge,
  };
}

function buildLineupAffinityMaps(
  lineup: Record<Role, PlayerProfile> | undefined
): {
  aff: Map<string, number>;
  hot: Map<string, number>;
  perPlayerAffs: Array<Record<string, number>>;
  owner: Map<string, { player: string; role: Role; games: number; wr: number; hot: boolean }>;
} {
  const aff = new Map<string, number>();
  const hot = new Map<string, number>();
  const perPlayerAffs: Array<Record<string, number>> = [];
  const owner = new Map<string, { player: string; role: Role; games: number; wr: number; hot: boolean }>();
  if (!lineup) return { aff, hot, perPlayerAffs, owner };

  for (const r of ROLES) {
    const pl = lineup[r];
    if (!pl) continue;

    // Exact Python parity: consume pre-decayed 72-day `affinity_live` & last-8 `hot_live` directly!
    if (pl.affinity_live && Object.keys(pl.affinity_live).length > 0) {
      perPlayerAffs.push(pl.affinity_live);
      for (const [ch, val] of Object.entries(pl.affinity_live)) {
        if (val > (aff.get(ch) ?? 0)) aff.set(ch, val);
      }
      if (pl.hot_live) {
        for (const [ch, hVal] of Object.entries(pl.hot_live)) {
          if (hVal > (hot.get(ch) ?? 0)) hot.set(ch, hVal);
        }
      }
    } else {
      const denom = pl.games + 4.0;
      const synthAff: Record<string, number> = {};
      for (const pe of pl.pool) {
        const wrMult = pe.raw_wr >= 0.5 ? 1.08 : 0.92;
        const val = (pe.games * wrMult) / denom;
        synthAff[pe.champion] = val;
        if (val > (aff.get(pe.champion) ?? 0)) aff.set(pe.champion, val);
        if (pe.hot_streak) {
          const hVal = 0.35 + 0.15 * Math.min(3, pe.recent_wins ?? 0);
          if (hVal > (hot.get(pe.champion) ?? 0)) hot.set(pe.champion, hVal);
        }
      }
      perPlayerAffs.push(synthAff);
    }

    for (const pe of pl.pool) {
      const prevOwner = owner.get(pe.champion);
      if (!prevOwner || pe.games > prevOwner.games) {
        owner.set(pe.champion, {
          player: pl.player_name,
          role: r,
          games: pe.games,
          wr: pe.raw_wr,
          hot: Boolean(pe.hot_streak),
        });
      }
    }
  }
  return { aff, hot, perPlayerAffs, owner };
}

/**
 * Fearless Pool Concentration signal: max over active roster of
 * `aff(p, c) / (sum_{u in avail} aff(p, u) + 0.12)` for players with `availSum >= 0.08`.
 * Bit-for-bit identical to Python `compute_owner_remaining_pool_share`.
 */
function computeOwnerRemainingPoolShare(
  perPlayerAffs: Array<Record<string, number>>,
  availSet: Set<string>
): Map<string, number> {
  const out = new Map<string, number>();
  for (const pAff of perPlayerAffs) {
    let availSum = 0;
    for (const [ch, val] of Object.entries(pAff)) {
      if (val > 0 && availSet.has(ch)) availSum += val;
    }
    if (availSum < 0.08) continue;
    const denom = availSum + 0.12;
    for (const [ch, val] of Object.entries(pAff)) {
      if (val > 0 && availSet.has(ch)) {
        const sh = val / denom;
        if (sh > (out.get(ch) ?? 0)) out.set(ch, sh);
      }
    }
  }
  return out;
}

/**
 * V4.5 Zero-Byte Fearless Meta-Depletion signal:
 * For each available champion, computes its weighted share of SURVIVING Tier-1 meta presence
 * inside currently open roles. Bit-for-bit identical to Python `compute_role_avail_meta_share`.
 */
function computeRoleAvailMetaShare(
  availChamps: string[],
  openRoles: Record<Role, number>,
  model: DraftModelBundle
): Map<string, number> {
  const availRoleMeta: Record<Role, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };
  for (let i = 0; i < availChamps.length; i++) {
    const cm = model.champions[availChamps[i]];
    const mpr = cm?.patch_presence ?? 0;
    if (mpr > 0 && cm?.role_probs) {
      for (const r of ROLES) {
        availRoleMeta[r] += mpr * (cm.role_probs[r] ?? 0);
      }
    }
  }
  const out = new Map<string, number>();
  for (let i = 0; i < availChamps.length; i++) {
    const cn = availChamps[i];
    const cm = model.champions[cn];
    const mpr = cm?.patch_presence ?? 0;
    if (mpr <= 0 || !cm?.role_probs) {
      out.set(cn, 0);
      continue;
    }
    let rmShare = 0;
    for (const r of ROLES) {
      const orv = openRoles[r] ?? 0;
      if (orv > 0.01) {
        const denom = availRoleMeta[r] > 0.15 ? availRoleMeta[r] : 0.15;
        rmShare += (orv * (mpr * (cm.role_probs[r] ?? 0))) / denom;
      }
    }
    out.set(cn, logSub(rmShare > 1 ? 1 : rmShare, 10));
  }
  return out;
}

/** Evaluate a compact list-encoded decision tree (`leaf = number`, `split = [f, thr, l, r]`). */
function evalCompactTree(node: CompactTreeNode, featRow: number[]): number {
  let cur: CompactTreeNode = node;
  while (Array.isArray(cur)) {
    cur = featRow[cur[0]] <= cur[1] ? cur[2] : cur[3];
  }
  return cur;
}

/** Bounded sublinear log transform in [0, 1]; identical to Python `log_sub`. */
function logSub(x: number, k = 20.0): number {
  return Math.log1p(k * Math.max(0, x)) / Math.log1p(k);
}

/**
 * EXACT BIT-FOR-BIT BACKTEST-PARITY V4 Slot Recommender (FISTA Non-Negative Sublinear Softmax).
 * Executes the exact same mathematical feature transform & full-pool softmax as Python
 * `OnlineDraftHistory.score_candidates_raw` (`40/40` exact rank match verified in vitest & pytest!).
 */
export function recommendSlotActions(params: {
  slot: DraftTurnSlot;
  actingTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  actingLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  actingPicks: string[];
  oppPicks: string[];
  actingRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  actingBans?: string[];
  priorSeriesBansByActing?: Set<string>;
  priorSeriesBansByOpp?: Set<string>;
  priorSeriesBanRecencyByActing?: Record<string, number>;
  unavailable: Set<string>;
  comfortSlider: number; // 0..100 (50 = exact backtested weights!)
  gameNumber?: number; // 1..5 for V4.5 Hard Fearless scaling (default 1)
  model: DraftModelBundle;
  limit?: number;
  locale?: Locale;
}): ActionSuggestion[] {
  const {
    slot,
    actingTeam,
    oppTeam,
    actingLineup,
    oppLineup,
    actingPicks,
    oppPicks,
    actingRoleOverrides,
    oppRoleOverrides,
    actingBans = [],
    priorSeriesBansByActing,
    priorSeriesBansByOpp,
    priorSeriesBanRecencyByActing,
    unavailable,
    comfortSlider,
    gameNumber = 1,
    model,
    limit = 5,
    locale = "en",
  } = params;

  const pw = model.policy_weights;
  const w = (key: string): number => pw[key] ?? 0;
  const hasActingOverride = Boolean(actingRoleOverrides && Object.keys(actingRoleOverrides).length > 0);
  const hasOppOverride = Boolean(oppRoleOverrides && Object.keys(oppRoleOverrides).length > 0);
  // Pure model-only open-role propagation matches Python `infer_open_roles_distribution` identically!
  // Only incorporate manual UI flex overrides when the coach explicitly locks a flex lane.
  const ourOpen = hasActingOverride
    ? resolveTeamRolesAndFlex(actingPicks, model, actingTeam, actingLineup, locale, actingRoleOverrides).openRoleProbs
    : inferOpenRolesPure(actingPicks, model);
  const oppOpen = hasOppOverride
    ? resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, locale, oppRoleOverrides).openRoleProbs
    : inferOpenRolesPure(oppPicks, model);
  const oppResolved = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, locale, oppRoleOverrides).resolvedPicks;

  // At slider=50 (default), comfortScale === 1.0 and metaScale === 1.0 (EXACT Python backtest parity!).
  // Away from 50, spans 0.15x .. 1.85x so sliding to Meta (0) or Comfort (100) produces a sharp, decisive shift!
  const comfortScale = 0.15 + (comfortSlider / 100) * 1.7;
  const metaScale = 1.85 - (comfortSlider / 100) * 1.7;
  const isCustomSlider = Math.abs(comfortSlider - 50) >= 1;

  const ourMaps = buildLineupAffinityMaps(actingLineup ?? actingTeam?.active_lineup);
  const oppMaps = buildLineupAffinityMaps(oppLineup ?? oppTeam?.active_lineup);
  const availChamps = Object.keys(model.champions).filter((cn) => !unavailable.has(cn));
  const availSet = new Set(availChamps);
  const ourOwnerShare = computeOwnerRemainingPoolShare(ourMaps.perPlayerAffs, availSet);
  const oppOwnerShare = computeOwnerRemainingPoolShare(oppMaps.perPlayerAffs, availSet);
  const roleMetaShareMap = computeRoleAvailMetaShare(
    availChamps,
    slot.type === "pick" ? ourOpen : oppOpen,
    model
  );
  const gNorm = Math.min(1, Math.max(0, (gameNumber - 1) / 4));

  const actHabits = actingTeam ? model.team_habits?.[actingTeam.team_id] : undefined;
  const oppHabits = oppTeam ? model.team_habits?.[oppTeam.team_id] : undefined;

  const synLifts = model.synergy_lifts ?? {};
  const ctrLifts = model.counter_lifts ?? {};
  const setupLifts = model.setup_lifts ?? {};

  const synLookup = new Map<string, SynergyPair>();
  for (const sp of model.synergy_pairs) {
    synLookup.set(`${sp.a}|${sp.b}`, sp);
    synLookup.set(`${sp.b}|${sp.a}`, sp);
  }
  const ctrLookup = new Map<string, LaneCounter>();
  for (const lc of model.lane_counters) {
    ctrLookup.set(`${lc.role}|${lc.champ}|${lc.vs}`, lc);
    // Bidirectional counter index: penalizes AI/Minimax from walking blindly into known hard counters!
    const revKey = `${lc.role}|${lc.vs}|${lc.champ}`;
    if (!ctrLookup.has(revKey)) {
      ctrLookup.set(revKey, {
        role: lc.role,
        champ: lc.vs,
        vs: lc.champ,
        games: lc.games,
        elo_edge: -lc.elo_edge,
        avg_gd14: lc.avg_gd14 !== null ? -lc.avg_gd14 : null,
      });
    }
  }

  const adPicked = actingPicks.filter((c) => model.champions[c]?.damage === "AD").length;
  const apPicked = actingPicks.filter((c) => model.champions[c]?.damage === "AP").length;
  const mixPicked = actingPicks.filter((c) => model.champions[c]?.damage === "MIX").length;
  const frontPicked = actingPicks.reduce((acc, c) => acc + (model.champions[c]?.frontline ?? 0), 0);

  // V4.1 Learned Factorized Trait-Cross Board Summaries (bit-for-bit parity with Python & MCP!)
  const oppTanksV41 = oppPicks.filter((c) => (model.champions[c]?.frontline ?? 0) >= 3).length;
  const ourShredSumV41 = actingPicks.reduce((acc, c) => acc + (model.champions[c]?.tank_shred ?? 1), 0);
  const oppEngageSumV41 = oppPicks.reduce((acc, c) => acc + (model.champions[c]?.engage ?? 0), 0);
  const oppDiveCntV41 = oppPicks.filter((c) => model.champions[c]?.archetype === "dive").length;
  const oppPokeSumV41 = oppPicks.reduce((acc, c) => acc + (model.champions[c]?.range_poke ?? 0), 0);
  const oppPokeCntV41 = oppPicks.filter((c) => model.champions[c]?.archetype === "poke_siege").length;
  const ourTrueTanksV41 = actingPicks.filter((c) => (model.champions[c]?.frontline ?? 0) >= 3).length;
  const hasFragileJglV41 = actingPicks.some((c) => {
    const m = model.champions[c];
    return Boolean(m && m.frontline <= 1 && (m.role_probs.jungle ?? 0) >= 0.45);
  });
  let ourAdCarryV41 = 0;
  let ourApCarryV41 = 0;
  for (const c of actingPicks) {
    const m = model.champions[c];
    if (!m) continue;
    const supSc = (m.role_probs.support ?? 0) >= 0.55 ? 0.25 : 1.0;
    if (m.damage === "AD") ourAdCarryV41 += 1.0 * supSc;
    else if (m.damage === "AP") ourApCarryV41 += 1.0 * supSc;
    else if (m.damage === "MIX") {
      ourAdCarryV41 += 0.5 * supSc;
      ourApCarryV41 += 0.5 * supSc;
    }
  }
  const oppHasSidelaneV41 = oppPicks.some((c) => (model.champions[c]?.sidelane ?? 0) >= 3);
  const ourHasSidelaneV41 = actingPicks.some((c) => (model.champions[c]?.sidelane ?? 0) >= 2);
  const needTankShredV41 = oppTanksV41 >= 2 && ourShredSumV41 <= 4;
  const needAntiDiveV41 = oppEngageSumV41 >= 7 || oppDiveCntV41 >= 2;
  const needAntiPokeV41 = oppPokeSumV41 >= 5 || oppPokeCntV41 >= 2;
  const needTrueTankV41 =
    actingPicks.length >= 2 &&
    ourTrueTanksV41 === 0 &&
    (actingPicks.length >= 3 || hasFragileJglV41);
  const needApCarryV41 = ourAdCarryV41 >= 1.0 && ourApCarryV41 < 0.5;
  const needAdCarryV41 = ourApCarryV41 >= 1.0 && ourAdCarryV41 < 0.5;
  const needSidelaneV41 = oppHasSidelaneV41 && !ourHasSidelaneV41;

  const actingIsFpBan = slot.seq === 1 || slot.seq === 3 || slot.seq === 5;

  const rawItems: Array<{
    champion: string;
    role: Role;
    rawLogit: number;
    baseFistaLogit: number;
    featRow: number[];
    tags: string[];
    reason: string;
    factors: Array<{ label: string; value: number }>;
    safeToBan?: boolean;
    volatileBlindWarning?: string;
    rosterFit?: ActionSuggestion["rosterFit"];
  }> = [];

  for (const cn of availChamps) {
    const cm = model.champions[cn];
    const tags: string[] = [];
    const reasons: string[] = [];

    if (slot.type === "pick") {
      const roleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * ourOpen[r], 0);
      const targetRole = [...ROLES].sort(
        (a, b) => (cm.role_probs[b] ?? 0) * ourOpen[b] - (cm.role_probs[a] ?? 0) * ourOpen[a]
      )[0];

      const mp = cm.patch_pick_rate ?? 0;
      const mpr = cm.patch_presence ?? 0;
      const mfp = cm.patch_fp1_rate ?? 0;
      const isFp1 = slot.seq === 7;
      const isEarlyPick = slot.seq <= 12;
      const pickPref = isEarlyPick ? "pick1_" : "pick2_";
      const wp = (suf: string): number => {
        const phased = pw[`${pickPref}${suf}`];
        return typeof phased === "number" ? phased : w(`pick_${suf}`);
      };

      const roleTerm = wp("role_log_w") * Math.log(Math.max(0.015, roleFit));
      const metaTerm =
        metaScale *
        (wp("meta_pick_lin_w") * mp +
          wp("meta_pick_log_w") * logSub(mp, 20) +
          wp("meta_pres_lin_w") * mpr +
          wp("meta_pres_log_w") * logSub(mpr, 15) +
          (isFp1 ? wp("fp1_meta_log_w") * logSub(mfp, 25) : 0) +
          (isEarlyPick && !isFp1 ? wp("early_fp1_log_w") * logSub(mfp, 25) : 0));
      const ourA = ourMaps.aff.get(cn) ?? 0;
      const ourH = ourMaps.hot.get(cn) ?? 0;
      const comfortTerm =
        comfortScale *
        (wp("comfort_lin_w") * ourA +
          wp("comfort_log_w") * logSub(ourA, 20) +
          wp("comfort_x_meta_w") * (logSub(ourA, 15) * logSub(mpr, 15)) +
          wp("hot_w") * ourH);

      const p1Hab = actHabits?.p1_picks?.[cn] ?? 0;
      const allHab = actHabits?.all_picks?.[cn] ?? 0;
      const openHab = actHabits?.open_picks?.[cn] ?? 0;
      const respOur = actHabits?.bans_against?.[cn] ?? 0;
      const ourShare = ourOwnerShare.get(cn) ?? 0;
      const seriesOppBanned = priorSeriesBansByOpp?.has(cn) ? wp("series_opp_banned_w") : 0;
      const openRateTerm = wp("team_open_rate_w") * logSub(openHab, 15);
      const ownerShareTerm = comfortScale * wp("owner_pool_share_w") * logSub(ourShare, 10);
      const habitTerm =
        wp("team_p1_habit_w") * p1Hab +
        wp("team_all_habit_w") * allHab +
        wp("resp_our_w") * logSub(respOur, 20) +
        seriesOppBanned +
        openRateTerm;

      // Strictly role-scoped player evaluation (never leaks locked Mid's games into open Top!)
      const roleEval = evalRoleScopedRosterFit({
        champion: cn,
        targetRole,
        roleProbs: cm.role_probs,
        openRoleProbs: ourOpen,
        lineup: actingLineup ?? actingTeam?.active_lineup,
        patchPresence: cm.patch_presence,
        comfortSlider,
        locale,
        isBanContext: false,
      });
      if (roleEval.player && roleEval.games >= 3) {
        const wrPct = Math.round(roleEval.rawWr * 100);
        tags.push(`${roleEval.player} ${roleEval.games} ${roleEval.games === 1 ? "game" : "games"} (${wrPct}%)`);
        if (roleEval.rawWr < 0.45) {
          reasons.push(`${roleEval.player} volume pick, low WR (${roleEval.games} ${roleEval.games === 1 ? "game" : "games"}, ${wrPct}% WR)`);
        } else {
          reasons.push(`${roleEval.player} proven comfort (${roleEval.games} ${roleEval.games === 1 ? "game" : "games"}, ${wrPct}% WR)`);
        }
      } else if (roleEval.player && roleEval.games === 0) {
        tags.push(`0 games ${roleEval.player} · Meta`);
      }
      if (roleEval.hot) {
        tags.push("Hot Form");
      }

      // Exact signed 2v2 Co-Pick Synergy Log-Lift (matches Python `_synergy_log_lift`!)
      let synTerm = 0;
      for (const ally of actingPicks) {
        const key = cn < ally ? `${cn}|${ally}` : `${ally}|${cn}`;
        const ll = synLifts[key] ?? 0;
        if (ll !== 0) {
          synTerm += wp("syn_w") * ll;
        }
        const sp = synLookup.get(`${cn}|${ally}`);
        if (sp && sp.lift >= 1.55) {
          tags.push(`+${ally}`);
          reasons.push(`pairs with ${ally} (${sp.games} ${sp.games === 1 ? "game" : "games"}, ${sp.lift.toFixed(1)}x lift)`);
        }
      }

      // Exact signed Empirical Counter-Pick Response Log-Lift (matches Python `_counter_log_lift`!)
      let ctrTerm = 0;
      for (const enemy of oppPicks) {
        const ll = ctrLifts[`${enemy}|${cn}`] ?? 0;
        if (ll !== 0) {
          ctrTerm += wp("ctr_w") * ll;
        }
      }

      const oppSameRole = oppResolved.find(
        (x) => x.primaryRole === targetRole && x.confidence >= 0.72
      );
      if (oppSameRole) {
        const lc = ctrLookup.get(`${targetRole}|${cn}|${oppSameRole.champion}`);
        if (
          lc &&
          lc.elo_edge >= 0 &&
          (lc.elo_edge > 0.02 || (lc.avg_gd14 ?? 0) >= 250) &&
          (lc.games >= 6 || lc.elo_edge >= 0.08 || (lc.avg_gd14 ?? 0) >= 350)
        ) {
          const isScalingCounter =
            lc.avg_gd14 !== null && lc.avg_gd14 <= -120 && lc.elo_edge > 0.02;
          const lowNSuffix = lc.games < 8 ? " · Low n" : "";
          tags.push(
            isScalingCounter
              ? `Outscales ${oppSameRole.champion}`
              : `Counters ${oppSameRole.champion}`
          );
          const gdNote =
            lc.avg_gd14 !== null
              ? `, ${lc.avg_gd14 >= 0 ? "+" : ""}${lc.avg_gd14}g @14m`
              : "";
          reasons.push(
            isScalingCounter
              ? `Concedes early lane vs ${oppSameRole.champion} (${lc.avg_gd14}g @14m) but outscales (+${(lc.elo_edge * 100).toFixed(1)}% Elo edge, ${lc.games} ${lc.games === 1 ? "game" : "games"}${lowNSuffix})`
              : `+${(lc.elo_edge * 100).toFixed(1)}% Elo edge vs ${oppSameRole.champion}${gdNote} (${lc.games} ${lc.games === 1 ? "game" : "games"}${lowNSuffix})`
          );
        }
      }

      // Exact Patch-Stratified Setup Ban -> Pick Log-Lift (matches Python `_setup_ban_log_lift`!)
      let setupTerm = 0;
      for (const bCh of actingBans) {
        const ll = setupLifts[`${bCh}|${cn}`] ?? 0;
        if (ll > 0) {
          setupTerm += wp("setup_tell_w") * ll;
        }
      }

      // Fearless Burn / Deny Tag (informational badge; fitted V4 pick_burn_w = 0.0)
      const burnTerm = 0;
      const oppOwner = oppMaps.owner.get(cn);
      if (oppOwner && oppOwner.games >= 4 && oppOwner.wr >= 0.58 && (oppOpen[oppOwner.role] ?? 0) >= 0.5) {
        tags.push(`Burns ${oppOwner.player}`);
      }

      // Phase-2 Composition Structural Repair + V4.1 Learned Factorized Trait-Cross Terms
      let compTerm = 0;
      let cDmgFlag = 0;
      let cFrtFlag = 0;
      if (actingPicks.length >= 3) {
        const needsAp = adPicked >= 3 || (adPicked >= 2 && apPicked === 0 && mixPicked === 0);
        const needsAd = apPicked >= 3 || (apPicked >= 2 && adPicked === 0 && mixPicked === 0);
        if (needsAp && cm.damage === "AP") {
          compTerm += wp("comp_dmg_w");
          cDmgFlag = 1;
          tags.push("Fixes AP Gap");
        } else if (needsAd && cm.damage === "AD") {
          compTerm += wp("comp_dmg_w");
          cDmgFlag = 1;
          tags.push("Fixes AD Gap");
        }
        if (frontPicked <= 2 && cm.frontline >= 2) {
          compTerm += wp("comp_front_w");
          cFrtFlag = 1;
          tags.push("Adds Frontline");
        }
      }
      const candShred = cm.tank_shred ?? 1;
      const candSidelane = cm.sidelane ?? 0;
      const cAntiTankShred =
        needTankShredV41 && candShred >= 2
          ? Math.min(1.0, oppTanksV41 / 2.0) * (candShred / 3.0)
          : 0.0;
      const cAntiDivePeel = needAntiDiveV41 && cm.peel >= 2 ? cm.peel / 3.0 : 0.0;
      const cAntiPokeEngage = needAntiPokeV41 && cm.engage >= 2 ? cm.engage / 3.0 : 0.0;
      const cTrueTankNeed = needTrueTankV41 && cm.frontline >= 3 ? 1.0 : 0.0;
      const candSupSc = (cm.role_probs.support ?? 0) >= 0.55 ? 0.25 : 1.0;
      const cCarryDmgBal = needApCarryV41
        ? (cm.damage === "AP" ? 1.0 : cm.damage === "MIX" ? 0.4 : 0.0) * candSupSc
        : needAdCarryV41
          ? (cm.damage === "AD" ? 1.0 : cm.damage === "MIX" ? 0.4 : 0.0) * candSupSc
          : 0.0;
      const cAntiSidelane = needSidelaneV41 && candSidelane >= 2 ? candSidelane / 3.0 : 0.0;
      compTerm +=
        wp("anti_tank_shred_w") * cAntiTankShred +
        wp("anti_dive_peel_w") * cAntiDivePeel +
        wp("anti_poke_engage_w") * cAntiPokeEngage +
        wp("true_tank_need_w") * cTrueTankNeed +
        wp("carry_dmg_balance_w") * cCarryDmgBal +
        wp("anti_sidelane_w") * cAntiSidelane;

      // Honest Blind-Pick Safety Tag / Warning (Phase 1 when lane opponent not shown)
      let volatileWarning: string | undefined;
      if (slot.phase === 1 && !oppSameRole) {
        if (cm.blind_safety >= 0.72) {
          tags.push("Safe Blind");
        } else if (cm.blind_safety < 0.48) {
          volatileWarning = `Volatile blind in ${slot.label} (Safety ${Math.round(cm.blind_safety * 100)}%) — vulnerable to counter`;
        }
      }

      if (reasons.length === 0) {
        reasons.push(
          `${presenceLabel(cm.patch_presence, [actingTeam, oppTeam], "Tier-1 patch presence")} for ${targetRole.toUpperCase()}`
        );
      }

      // Smooth monotonic tilt in [-1, +1] (zero kink at slider=50, zero cliff at 80!) guarantees
      // monotonic pairwise log-odds across 0 -> 50 -> 100 while preserving exact parity at slider=50.
      let sliderQualityAdj = 0;
      if (isCustomSlider) {
        const tilt = (comfortSlider - 50) / 50; // -1 (Pure Meta) .. +1 (Pure Comfort)
        const linearQualitySignal =
          roleEval.qualityComfort * 0.95 + (roleEval.isMetaReach ? -0.45 : 0);
        // Apply stalePatchPenalty (< 0) strictly on the Meta side (slider < 50) with smooth ramp;
        // never reward dead-meta picks on the Comfort side and preserve exact 0 at slider = 50.
        const staleMetaAdj = tilt < 0 ? Math.abs(tilt) * roleEval.stalePatchPenalty * 0.55 : 0;
        sliderQualityAdj = tilt * linearQualitySignal + staleMetaAdj;
      }

      const roleMetaShareVal = roleMetaShareMap.get(cn) ?? 0;
      const fearlessComfortVal = gNorm * logSub(ourA, 20);
      const roleMetaShareTerm = metaScale * wp("role_meta_share_w") * roleMetaShareVal;
      const fearlessComfortTerm = comfortScale * wp("fearless_comfort_w") * fearlessComfortVal;

      const totalLogit =
        roleTerm +
        metaTerm +
        comfortTerm +
        ownerShareTerm +
        roleMetaShareTerm +
        fearlessComfortTerm +
        habitTerm +
        synTerm +
        ctrTerm +
        setupTerm +
        burnTerm +
        compTerm +
        sliderQualityAdj;

      const lsMpr15 = logSub(mpr, 15);
      const lsMfp25 = isEarlyPick ? logSub(mfp, 25) : 0;
      const synRaw = actingPicks.reduce((acc, ally) => {
        const key = cn < ally ? `${cn}|${ally}` : `${ally}|${cn}`;
        return acc + (synLifts[key] ?? 0);
      }, 0);
      const ctrRaw = oppPicks.reduce((acc, enemy) => acc + (ctrLifts[`${enemy}|${cn}`] ?? 0), 0);
      const setupRaw = actingBans.reduce((acc, bCh) => {
        const ll = setupLifts[`${bCh}|${cn}`] ?? 0;
        return acc + (ll > 0 ? ll : 0);
      }, 0);
      const pickFeatRow = [
        Math.log(Math.max(0.015, roleFit)),
        mp,
        logSub(mp, 20),
        mpr,
        lsMpr15,
        isFp1 ? lsMfp25 : 0,
        isEarlyPick && !isFp1 ? lsMfp25 : 0,
        ourA,
        logSub(ourA, 20),
        logSub(ourA, 15) * lsMpr15,
        ourH,
        p1Hab,
        allHab,
        logSub(respOur, 20),
        synRaw,
        ctrRaw,
        setupRaw,
        cDmgFlag,
        cFrtFlag,
        priorSeriesBansByOpp?.has(cn) ? 1 : 0,
        cAntiTankShred,
        cAntiDivePeel,
        cAntiPokeEngage,
        cTrueTankNeed,
        cCarryDmgBal,
        cAntiSidelane,
        logSub(openHab, 15),
        logSub(ourShare, 10),
        roleMetaShareVal,
        fearlessComfortVal,
      ];
      const baseFistaLogit = isCustomSlider
        ? roleTerm +
          (metaTerm + roleMetaShareTerm) / metaScale +
          (comfortTerm + ownerShareTerm + fearlessComfortTerm) / comfortScale +
          habitTerm +
          synTerm +
          ctrTerm +
          setupTerm +
          compTerm
        : totalLogit;

      // Keep `totalLogit` 100% bit-for-bit identical for Python===TS===MCP parity,
      // while NEVER displaying leaked cross-role comfort on a 0g Meta Reach player card!
      const displayedComfortVal = roleEval.isMetaReach
        ? sliderQualityAdj
        : comfortTerm + sliderQualityAdj;
      const displayedPoolShareVal = roleEval.isMetaReach ? 0 : ownerShareTerm;
      const baseHabitDisplayVal = habitTerm - openRateTerm;
      const pickFactors = [
        { label: "Meta", value: metaTerm },
        { label: "Comfort", value: displayedComfortVal },
        { label: "Pool Share", value: displayedPoolShareVal },
        { label: "Open-Pick", value: openRateTerm },
        { label: "Team Habit", value: baseHabitDisplayVal },
        { label: "2v2 Synergy", value: synTerm },
        { label: "Counter", value: ctrTerm },
        { label: "Setup Tell", value: setupTerm },
        { label: "Burn Opp", value: burnTerm },
        { label: "Comp Fix", value: compTerm },
      ]
        .filter((f) => Math.abs(f.value) >= 0.08)
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
        .slice(0, 5)
        .map((f) => ({ label: f.label, value: Number(f.value.toFixed(2)) }));

      rawItems.push({
        champion: cn,
        role: targetRole,
        rawLogit: totalLogit,
        baseFistaLogit,
        featRow: pickFeatRow,
        tags: tags.slice(0, 3),
        reason: reasons.slice(0, 2).join(" · "),
        factors: pickFactors,
        volatileBlindWarning: volatileWarning,
        rosterFit: roleEval.badge,
      });
    } else {
      // === BAN SCORING (EXACT Bit-for-Bit Backtest Parity + FP1 Self-Ban Protection!) ===
      const oppFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * oppOpen[r], 0);
      const targetOppRole = [...ROLES].sort(
        (a, b) => (cm.role_probs[b] ?? 0) * oppOpen[b] - (cm.role_probs[a] ?? 0) * oppOpen[a]
      )[0];

      const oppA = oppMaps.aff.get(cn) ?? 0;
      const oppH = oppMaps.hot.get(cn) ?? 0;
      const ourA = ourMaps.aff.get(cn) ?? 0;
      const oppOwner = oppMaps.owner.get(cn);
      const ourOwner = ourMaps.owner.get(cn);

      // Never claim a champion is "safe to ban" if our active starter plays it >=3g with >=50% WR
      // or if it is one of our active starters' target-ban protected picks.
      const actRoster = actingLineup ?? actingTeam?.active_lineup;
      const isOurProvenComfort = actRoster
        ? Object.values(actRoster).some((pl) =>
            (pl?.pool ?? []).some((p) => p.champion === cn && isPlanPick(p, 3, 0.5))
          )
        : false;
      const isOurProtectedPick = getActiveProtects(actingTeam, actRoster).some((p) => p.champion === cn);
      const safeToBan =
        !isOurProvenComfort &&
        !isOurProtectedPick &&
        (!ourOwner || ourOwner.games <= 2 || oppA > ourA * 1.15);

      const seriesRecencyVal =
        priorSeriesBanRecencyByActing !== undefined
          ? (priorSeriesBanRecencyByActing[cn] ?? 0)
          : priorSeriesBansByActing?.has(cn)
            ? 1
            : 0;
      const oppShare = oppOwnerShare.get(cn) ?? 0;
      const oppOpenPick = oppHabits?.open_picks?.[cn] ?? 0;
      const isRep = priorSeriesBansByActing?.has(cn) ? 1 : 0;

      const repeatBonus =
        isRep *
          (slot.phase === 1 ? w("ban1_series_repeat_w") : w("ban2_series_repeat_w")) +
        seriesRecencyVal *
          (slot.phase === 1
            ? w("ban1_series_ban_recency_w")
            : w("ban2_series_ban_recency_w"));
      if (repeatBonus > 0) {
        tags.push("Series Repeat Ban");
      }

      const mp = cm.patch_pick_rate ?? 0;
      const mb = cm.patch_ban_rate ?? 0;
      const mpr = cm.patch_presence ?? 0;
      const mfp = cm.patch_fp1_rate ?? 0;
      const lsMpr15 = logSub(mpr, 15);

      let totalLogit = 0;
      let baseFistaLogit = 0;
      let banFeatRow: number[] = [];
      let banFactors: Array<{ label: string; value: number }> = [];
      if (slot.phase === 1) {
        const metaTerm =
          metaScale *
          (w("ban1_meta_ban_lin_w") * mb +
            w("ban1_meta_ban_log_w") * logSub(mb, 20) +
            w("ban1_meta_pres_lin_w") * mpr +
            w("ban1_meta_pres_log_w") * lsMpr15 +
            (actingIsFpBan
              ? 0
              : w("ban1_sp_fp1_op_w") * mfp + w("ban1_sp_fp1_log_w") * logSub(mfp, 25)));
        const targetTerm =
          comfortScale *
          (w("ban1_target_lin_w") * oppA +
            w("ban1_target_log_w") * logSub(oppA, 20) +
            w("ban1_target_x_meta_w") * (logSub(oppA, 15) * lsMpr15) +
            w("ban1_target_hot_w") * oppH +
            w("ban1_owner_pool_share_w") * logSub(oppShare, 10));
        const coachHab = actHabits?.p1_bans?.[cn] ?? 0;
        const respOpp = oppHabits?.bans_against?.[cn] ?? 0;
        const oppP1Pick = oppHabits?.p1_picks?.[cn] ?? 0;
        const oppAllPick = oppHabits?.all_picks?.[cn] ?? 0;

        let selfPen = 0;
        let selfPenRaw = 0;
        if (actingIsFpBan && ourA >= 0.05 && ourA >= oppA * 0.85) {
          selfPenRaw = -ourA;
          selfPen = w("ban1_fp_self_protect_w") * selfPenRaw;
        }

        const coachTerm = w("ban1_coach_hab_lin_w") * coachHab + w("ban1_coach_hab_log_w") * logSub(coachHab, 20);
        const respTerm =
          w("ban1_respect_opp_lin_w") * respOpp +
          w("ban1_respect_opp_log_w") * logSub(respOpp, 20) +
          w("ban1_opp_p1_pick_w") * oppP1Pick +
          w("ban1_opp_all_pick_w") * oppAllPick +
          w("ban1_opp_open_rate_w") * logSub(oppOpenPick, 15);
        const roleMetaShareVal = roleMetaShareMap.get(cn) ?? 0;
        const fearlessComfortVal = gNorm * logSub(oppA, 20);
        const ban1MetaShareTerm = metaScale * w("ban1_role_meta_share_w") * roleMetaShareVal;
        const ban1FearlessTerm = comfortScale * w("ban1_fearless_comfort_w") * fearlessComfortVal;
        totalLogit =
          metaTerm +
          targetTerm +
          ban1MetaShareTerm +
          ban1FearlessTerm +
          coachTerm +
          respTerm +
          selfPen +
          repeatBonus;
        baseFistaLogit = isCustomSlider
          ? (metaTerm + ban1MetaShareTerm) / metaScale +
            (targetTerm + ban1FearlessTerm) / comfortScale +
            coachTerm +
            respTerm +
            selfPen +
            repeatBonus
          : totalLogit;
        banFeatRow = [
          mb,
          logSub(mb, 20),
          mpr,
          lsMpr15,
          actingIsFpBan ? 0 : mfp,
          actingIsFpBan ? 0 : logSub(mfp, 25),
          oppA,
          logSub(oppA, 20),
          logSub(oppA, 15) * lsMpr15,
          oppH,
          coachHab,
          logSub(coachHab, 20),
          respOpp,
          logSub(respOpp, 20),
          oppP1Pick,
          oppAllPick,
          selfPenRaw,
          isRep,
          logSub(oppOpenPick, 15),
          logSub(oppShare, 10),
          seriesRecencyVal,
          roleMetaShareVal,
          fearlessComfortVal,
        ];

        const ban1ShareTerm = comfortScale * w("ban1_owner_pool_share_w") * logSub(oppShare, 10);
        banFactors = [
          { label: "Meta OP", value: metaTerm },
          { label: "Target Pool", value: targetTerm - ban1ShareTerm },
          { label: "Pool Share", value: ban1ShareTerm },
          { label: "Coach Habit", value: coachTerm },
          { label: "Respect Opp", value: respTerm },
          { label: "FP1 Protect", value: selfPen },
          { label: "Series Repeat", value: repeatBonus },
        ]
          .filter((f) => Math.abs(f.value) >= 0.08)
          .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
          .slice(0, 5)
          .map((f) => ({ label: f.label, value: Number(f.value.toFixed(2)) }));

        if (!actingIsFpBan && mfp >= 0.08) {
          tags.push("Denies FP1 OP");
        }
      } else {
        const roleTerm = w("ban2_role_log_w") * Math.log(Math.max(0.015, oppFit));
        const metaTerm =
          metaScale *
          (w("ban2_meta_pick_lin_w") * mp +
            w("ban2_meta_pick_log_w") * logSub(mp, 20) +
            w("ban2_meta_ban_lin_w") * mb +
            w("ban2_meta_ban_log_w") * logSub(mb, 20) +
            w("ban2_meta_pres_log_w") * lsMpr15);
        const targetTerm =
          comfortScale *
          (w("ban2_target_lin_w") * oppA +
            w("ban2_target_log_w") * logSub(oppA, 20) +
            w("ban2_target_x_meta_w") * (logSub(oppA, 15) * lsMpr15) +
            w("ban2_target_hot_w") * oppH +
            w("ban2_owner_pool_share_w") * logSub(oppShare, 10));
        const coachP2Hab = actHabits?.p2_bans?.[cn] ?? 0;
        const respOpp = oppHabits?.bans_against?.[cn] ?? 0;
        const oppAllPick = oppHabits?.all_picks?.[cn] ?? 0;

        let duoBlock = 0;
        let duoBlockRaw = 0;
        for (const enLocked of oppPicks) {
          const key = cn < enLocked ? `${cn}|${enLocked}` : `${enLocked}|${cn}`;
          const ll = synLifts[key] ?? 0;
          if (ll > 0) {
            const capped = Math.min(1.6, ll);
            duoBlockRaw += capped;
            duoBlock += w("ban2_duo_block_w") * capped;
          }
          const sp = synLookup.get(`${cn}|${enLocked}`);
          if (sp && sp.lift >= 1.5) {
            tags.push(`Breaks ${enLocked} Duo`);
            reasons.push(`blocks ${enLocked}+${cn} duo (${sp.lift.toFixed(1)}x lift)`);
          }
        }

        const coachP2Term =
          w("ban2_coach_hab_lin_w") * coachP2Hab +
          w("ban2_coach_hab_log_w") * logSub(coachP2Hab, 20) +
          w("ban2_respect_opp_log_w") * logSub(respOpp, 20) +
          w("ban2_opp_all_pick_w") * oppAllPick +
          w("ban2_opp_open_rate_w") * logSub(oppOpenPick, 15);
        const roleMetaShareVal = roleMetaShareMap.get(cn) ?? 0;
        const fearlessComfortVal = gNorm * logSub(oppA, 20);
        const ban2MetaShareTerm = metaScale * w("ban2_role_meta_share_w") * roleMetaShareVal;
        const ban2FearlessTerm = comfortScale * w("ban2_fearless_comfort_w") * fearlessComfortVal;
        totalLogit =
          roleTerm +
          metaTerm +
          targetTerm +
          ban2MetaShareTerm +
          ban2FearlessTerm +
          coachP2Term +
          duoBlock +
          repeatBonus;
        baseFistaLogit = isCustomSlider
          ? roleTerm +
            (metaTerm + ban2MetaShareTerm) / metaScale +
            (targetTerm + ban2FearlessTerm) / comfortScale +
            coachP2Term +
            duoBlock +
            repeatBonus
          : totalLogit;
        banFeatRow = [
          Math.log(Math.max(0.015, oppFit)),
          mp,
          logSub(mp, 20),
          mb,
          logSub(mb, 20),
          lsMpr15,
          oppA,
          logSub(oppA, 20),
          logSub(oppA, 15) * lsMpr15,
          oppH,
          coachP2Hab,
          logSub(coachP2Hab, 20),
          logSub(respOpp, 20),
          oppAllPick,
          duoBlockRaw,
          isRep,
          logSub(oppOpenPick, 15),
          logSub(oppShare, 10),
          seriesRecencyVal,
          roleMetaShareVal,
          fearlessComfortVal,
        ];

        const ban2ShareTerm = comfortScale * w("ban2_owner_pool_share_w") * logSub(oppShare, 10);
        banFactors = [
          { label: "Meta OP", value: metaTerm },
          { label: "P2 Target", value: targetTerm - ban2ShareTerm },
          { label: "Pool Share", value: ban2ShareTerm },
          { label: "Duo Block", value: duoBlock },
          { label: "Coach P2", value: coachP2Term },
          { label: "Series Repeat", value: repeatBonus },
        ]
          .filter((f) => Math.abs(f.value) >= 0.08)
          .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
          .slice(0, 5)
          .map((f) => ({ label: f.label, value: Number(f.value.toFixed(2)) }));

        const oppPl = (oppLineup ?? oppTeam?.active_lineup)?.[targetOppRole];
        if (oppPl && oppOpen[targetOppRole] >= 0.55) {
          const remComfort = oppPl.pool.filter((p) => isPlanReadyEntry(p) && !unavailable.has(p.champion)).length;
          if (remComfort <= 3 && oppOwner && oppOwner.games >= 2) {
            tags.push(`Pinches ${oppPl.player_name} (${remComfort} left)`);
          }
        }
      }

      const oppRoleEval = evalRoleScopedRosterFit({
        champion: cn,
        targetRole: targetOppRole,
        roleProbs: cm.role_probs,
        openRoleProbs: oppOpen,
        lineup: oppLineup ?? oppTeam?.active_lineup,
        patchPresence: cm.patch_presence,
        comfortSlider,
        locale,
        isBanContext: true,
      });

      if (oppRoleEval.player && oppRoleEval.games >= 3) {
        const wrPct = Math.round(oppRoleEval.rawWr * 100);
        tags.push(`${oppRoleEval.player} ${oppRoleEval.games} ${oppRoleEval.games === 1 ? "game" : "games"} (${wrPct}%)`);
        reasons.push(
          `denies ${possessive(oppRoleEval.player)} ${targetOppRole.toUpperCase()} (${oppRoleEval.games} ${oppRoleEval.games === 1 ? "game" : "games"}, ${wrPct}% WR)`
        );
      }
      if (oppRoleEval.hot) {
        tags.push("Hot-Form Deny");
      }
      if (reasons.length === 0) {
        reasons.push(
          `High Tier-1 patch priority (${presenceLabel(cm.patch_presence, [actingTeam, oppTeam])}, ${Math.round(cm.patch_ban_rate * 100)}% ban)`
        );
        tags.push("Patch OP");
      }

      rawItems.push({
        champion: cn,
        role: targetOppRole,
        rawLogit: totalLogit,
        baseFistaLogit,
        featRow: banFeatRow,
        tags: tags.slice(0, 3),
        reason: reasons.slice(0, 2).join(" · "),
        factors: banFactors,
        safeToBan,
        rosterFit: oppRoleEval.badge,
      });
    }
  }

  // Stage-2 Top-K Residual GBDT Rerank (BIT-FOR-BIT parity with Python ETL & Zero-NumPy MCP!)
  const gbdt = model.policy_residual_gbdt;
  if (gbdt && gbdt.lr > 0) {
    const bkey =
      slot.type === "pick"
        ? slot.seq <= 12
          ? "pick1"
          : "pick2"
        : slot.phase === 1
          ? "ban1"
          : "ban2";
    const trees = gbdt[bkey] ?? (slot.type === "pick" ? gbdt.pick : undefined) ?? [];
    if (trees.length > 0 && rawItems.length > 0) {
      const topK = gbdt.top_k > 0 ? Math.min(gbdt.top_k, rawItems.length) : rawItems.length;
      const topIdxs = rawItems
        .map((_, idx) => idx)
        .sort(
          (a, b) =>
            rawItems[b].baseFistaLogit - rawItems[a].baseFistaLogit ||
            (rawItems[a].champion < rawItems[b].champion
              ? -1
              : rawItems[a].champion > rawItems[b].champion
                ? 1
                : 0)
        )
        .slice(0, topK);
      for (const idx of topIdxs) {
        const item = rawItems[idx];
        let delta = 0;
        for (const tr of trees) {
          delta += evalCompactTree(tr, item.featRow);
        }
        const scaled = gbdt.lr * delta;
        item.rawLogit += scaled;
        if (Math.abs(scaled) >= 0.14) {
          item.factors = [
            ...item.factors,
            { label: "GBDT Rerank", value: Number(scaled.toFixed(2)) },
          ]
            .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
            .slice(0, 5);
        }
      }
    }
  }

  // Secondary ASCII tie-break matches Python `sorted(champs_map.keys())` stable sort order!
  rawItems.sort(
    (a, b) =>
      b.rawLogit - a.rawLogit ||
      (a.champion < b.champion ? -1 : a.champion > b.champion ? 1 : 0)
  );
  const maxL = rawItems[0]?.rawLogit ?? 0;
  const policyTemp = Math.max(0.1, pw.policy_temperature ?? 1.0);
  const exps = rawItems.map((x) => Math.exp(Math.max(-30, (x.rawLogit - maxL) / policyTemp)));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;

  return rawItems.slice(0, limit).map((item, i) => ({
    champion: item.champion,
    role: item.role,
    score: Number(item.rawLogit.toFixed(5)),
    probability: Number((exps[i] / sumExp).toFixed(5)),
    tags: item.tags,
    reason: item.reason,
    factors: item.factors,
    safeToBan: item.safeToBan,
    volatileBlindWarning: item.volatileBlindWarning,
    rosterFit: item.rosterFit,
  }));
}

/**
 * 2-Ply Expectimax + Worst-Case Enemy Reply + Bo5 Fearless Spend/Save Evaluator.
 * Strictly layered AFTER `recommendSlotActions` so 40/40 Golden Parity remains bit-for-bit untouched.
 * For each Top-K candidate `a`, simulates locking/banning `a`, predicts opponent's Top-3 V4.2 replies
 * `b_1..b_3`, evaluates `computeEloDeconfoundedDraftEdge` on each `(s ∘ a ∘ b_j)` branch, and reports:
 *   - Pick turn: `E[ΔWin(s ∘ a ∘ b)]` and worst-case enemy reply `min_b ΔWin(a, b)`
 *   - Ban turn:  counterfactual win% saved `E[P_win(s ∘ b_pivot)] - P_win(s ∘ opp_gets_a)`
 *   - Bo5 G1–2:  whether spending `a` leaves our starter with `<= 2` comfort picks (`>=3g`) for G3–5.
 */
export function enrichSuggestionsWithTwoPlyExpectimax<T extends ActionSuggestion>(params: {
  suggestions: T[];
  slot: DraftTurnSlot;
  nextOppSlot?: DraftTurnSlot;
  nextOppPickSlot?: DraftTurnSlot;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  ourPicks: string[];
  oppPicks: string[];
  oppBans?: string[];
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  priorSeriesBansByOpp?: Set<string>;
  burnedFearless: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  gameNumber: number;
  seriesFormat?: "bo3" | "bo5";
  model: DraftModelBundle;
  locale?: Locale;
  maxCandidates?: number;
}): Array<T & { twoPly?: TwoPlyExpectimaxMetrics }> {
  const {
    suggestions,
    slot,
    nextOppSlot,
    nextOppPickSlot,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourMapSide,
    ourIsFirstPick,
    ourPicks,
    oppPicks,
    oppBans = [],
    ourRoleOverrides,
    oppRoleOverrides,
    priorSeriesBansByOpp,
    burnedFearless,
    unavailable,
    comfortSlider,
    gameNumber,
    seriesFormat = "bo5",
    model,
    locale = "en",
    maxCandidates = 6,
  } = params;

  if (suggestions.length === 0) return suggestions;

  // Candidates share most replies, so each board is valued once.
  const boardValues = new Map<string, number>();
  const evalHybridScore = (nextOur: string[], nextOpp: string[]): number => {
    const key = `${nextOur.join(",")}|${nextOpp.join(",")}`;
    const known = boardValues.get(key);
    if (known !== undefined) return known;
    const value = valueBoard(nextOur, nextOpp);
    boardValues.set(key, value);
    return value;
  };
  const valueBoard = (nextOur: string[], nextOpp: string[]): number => {
    const baseEdge = computeEloDeconfoundedDraftEdge({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide,
      ourIsFirstPick,
      ourPicks: nextOur,
      oppPicks: nextOpp,
      ourRoleOverrides,
      oppRoleOverrides,
      burnedFearless,
      comfortSlider,
      model,
      gameNumber,
      locale,
    }).coachRule.rankProb;
    // Hybrid Tactical Leaf: blends calibrated Outcome Win% with bounded 5v5 synergy & bidirectional
    // lane-counter signal (closes the blind spot where L2-zeroed outcome weights ignored counters & 2v2!)
    const { ctrLookup } = getCachedAiLookups(model);
    const ourRes = resolveTeamRolesAndFlex(nextOur, model, ourTeam, ourLineup, locale, ourRoleOverrides).resolvedPicks;
    const oppRes = resolveTeamRolesAndFlex(nextOpp, model, oppTeam, oppLineup, locale, oppRoleOverrides).resolvedPicks;
    const ourRoles: Partial<Record<Role, string>> = {};
    const oppRoles: Partial<Record<Role, string>> = {};
    for (const r of ourRes) ourRoles[r.primaryRole] = r.champion;
    for (const r of oppRes) oppRoles[r.primaryRole] = r.champion;
    const ourSyn = evaluateCompSynergySide(nextOur, nextOpp, model, locale, ourRoles).score;
    const oppSyn = evaluateCompSynergySide(nextOpp, nextOur, model, locale, oppRoles).score;
    let laneCtr = 0;
    for (const r of ROLES) {
      const aPick = ourRoles[r];
      const uPick = oppRoles[r];
      if (!aPick || !uPick) continue;
      const lc = ctrLookup.get(`${r}|${aPick}|${uPick}`);
      if (lc && lc.games >= 4) {
        const conf = Math.min(1, lc.games / 10);
        laneCtr += (lc.elo_edge * 0.12 + (lc.avg_gd14 ?? 0) / 8500) * conf;
      }
    }
    const tacticalPp = Math.tanh((ourSyn - oppSyn) * 0.14 + laneCtr * 3.2) * 0.045;
    return Math.min(0.98, Math.max(0.02, baseEdge + tacticalPp));
  };

  const baseProb = evalHybridScore(ourPicks, oppPicks);
  // Always compare a PICK against the opponent's next actual PICK slot (apples-to-apples pick counts,
  // e.g. on FP P3 right before Phase-2 bans, evaluate against SP P4 pick rather than SP B4 ban!)
  const replySlotForPick =
    nextOppSlot?.type === "pick" ? nextOppSlot : (nextOppPickSlot ?? nextOppSlot);
  const replySlotForBan = nextOppPickSlot ?? nextOppSlot;

  return suggestions.map((cand, idx) => {
    if (idx >= maxCandidates) return cand;

    const unavailAfter = new Set<string>(unavailable);
    unavailAfter.add(cand.champion);

    if (slot.type === "pick") {
      const ourPicksAfter = [...ourPicks, cand.champion];
      let expectedDeltaPp = 0;
      let worstReplyChamp = "";
      let worstReplySlotLabel = "";
      let worstReplyProbPct = 0;
      let worstReplyDeltaPp = 0;

      if (replySlotForPick) {
        const replies = recommendSlotActions({
          slot: replySlotForPick,
          actingTeam: oppTeam,
          oppTeam: ourTeam,
          actingLineup: oppLineup,
          oppLineup: ourLineup,
          actingPicks: oppPicks,
          oppPicks: ourPicksAfter,
          actingRoleOverrides: oppRoleOverrides,
          oppRoleOverrides: ourRoleOverrides,
          actingBans: oppBans,
          priorSeriesBansByActing: priorSeriesBansByOpp,
          unavailable: unavailAfter,
          comfortSlider,
          gameNumber,
          model,
          limit: 3,
          locale,
        });
        const sumP = replies.reduce((acc, r) => acc + Math.max(0, r.probability), 0) || 1;
        let evSum = 0;
        let worstVal = Infinity;
        for (const rep of replies) {
          const oppPicksAfter =
            replySlotForPick.type === "pick" ? [...oppPicks, rep.champion] : oppPicks;
          const pReply = evalHybridScore(ourPicksAfter, oppPicksAfter);
          const deltaPp = (pReply - baseProb) * 100;
          const normW = Math.max(0, rep.probability) / sumP;
          evSum += normW * deltaPp;
          if (deltaPp < worstVal - 1e-6) {
            worstVal = deltaPp;
            worstReplyChamp = rep.champion;
            worstReplySlotLabel = replySlotForPick.label;
            worstReplyProbPct = Math.round(rep.probability * 100);
            worstReplyDeltaPp = deltaPp;
          }
        }
        expectedDeltaPp = replies.length > 0 ? evSum : (evalHybridScore(ourPicksAfter, oppPicks) - baseProb) * 100;
      } else {
        expectedDeltaPp = (evalHybridScore(ourPicksAfter, oppPicks) - baseProb) * 100;
      }

      // Hard Fearless Spend/Save Comfort Check (G1 in Bo3, G1–2 in Bo5).
      // Strictly excludes current-game BANS AND requires proven winning comfort (>=3g & >=45% WR)!
      let fearlessBurnRisk: TwoPlyExpectimaxMetrics["fearlessBurnRisk"];
      let fearlessRemainingComfort: number | undefined;
      let fearlessBurnNote: string | undefined;
      const maxEarlySaveGame = seriesFormat === "bo3" ? 1 : 2;
      const lateGamesLabel = seriesFormat === "bo3" ? "G2–3" : "G3–5";
      if (gameNumber <= maxEarlySaveGame) {
        const starter = ourLineup[cand.role];
        const isStarterComfort = Boolean(
          starter?.pool?.some((p) => p.champion === cand.champion && isPlanPick(p, 3, 0.45))
        );
        if (starter && isStarterComfort) {
          const burnedAfterPick = new Set<string>(burnedFearless);
          for (const ch of ourPicksAfter) burnedAfterPick.add(ch);
          for (const ch of oppPicks) burnedAfterPick.add(ch);
          const remAfter = starter.pool.filter(
            (p) => isPlanReadyEntry(p) && !burnedAfterPick.has(p.champion)
          ).length;
          fearlessRemainingComfort = remAfter;
          if (remAfter <= 2) {
            fearlessBurnRisk = "save_alert";
            fearlessBurnNote = `Burns ${possessive(starter.player_name)} comfort (leaves ${remAfter} for ${lateGamesLabel})`;
          } else if (remAfter >= 4) {
            fearlessBurnRisk = "safe_spend";
          }
        }
      }

      return {
        ...cand,
        twoPly: {
          expectedDeltaPp: Number(expectedDeltaPp.toFixed(2)),
          worstReplyChamp,
          worstReplySlotLabel,
          worstReplyProbPct,
          worstReplyDeltaPp: Number(worstReplyDeltaPp.toFixed(2)),
          fearlessBurnRisk,
          fearlessRemainingComfort,
          fearlessBurnNote,
        },
      };
    }

    // BAN turn: counterfactual 2-Ply Denial EV = E[V_hybrid(opp pivots to b_j)] - V_hybrid(opp gets a)
    const pOppGetsCand = evalHybridScore(ourPicks, [...oppPicks, cand.champion]);
    let expectedDeltaPp = (baseProb - pOppGetsCand) * 100;
    let worstReplyChamp = "";
    let worstReplySlotLabel = "";
    let worstReplyProbPct = 0;
    let worstReplyDeltaPp = 0;

    if (replySlotForBan) {
      const pivots = recommendSlotActions({
        slot: replySlotForBan,
        actingTeam: oppTeam,
        oppTeam: ourTeam,
        actingLineup: oppLineup,
        oppLineup: ourLineup,
        actingPicks: oppPicks,
        oppPicks: ourPicks,
        actingRoleOverrides: oppRoleOverrides,
        oppRoleOverrides: ourRoleOverrides,
        actingBans: oppBans,
        priorSeriesBansByActing: priorSeriesBansByOpp,
        unavailable: unavailAfter,
        comfortSlider,
        gameNumber,
        model,
        limit: 18,
        locale,
      });
      // Compare apples-to-apples within the banned champion's role when that role is open:
      // banning an enemy Support forces them onto their next-best Support (not onto a Top pick!).
      const sameRolePivots = pivots.filter((r) => r.role === cand.role).slice(0, 3);
      const evalPivots = sameRolePivots.length > 0 ? sameRolePivots : pivots.slice(0, 3);
      const sumP = evalPivots.reduce((acc, r) => acc + Math.max(0, r.probability), 0) || 1;
      let evSaved = 0;
      let worstPivotProb = Infinity;
      for (const piv of evalPivots) {
        const pPivot = evalHybridScore(ourPicks, [...oppPicks, piv.champion]);
        const savedPp = (pPivot - pOppGetsCand) * 100;
        const normW = Math.max(0, piv.probability) / sumP;
        evSaved += normW * savedPp;
        if (pPivot < worstPivotProb - 1e-6) {
          worstPivotProb = pPivot;
          worstReplyChamp = piv.champion;
          worstReplySlotLabel = replySlotForBan.label;
          worstReplyProbPct = Math.round(piv.probability * 100);
          // Apples-to-apples (k, m+1) vs (k, m+1): net Win% saved vs leaving the banned champion open!
          worstReplyDeltaPp = savedPp;
        }
      }
      if (evalPivots.length > 0) {
        expectedDeltaPp = evSaved;
      }
    }

    return {
      ...cand,
      twoPly: {
        expectedDeltaPp: Number(expectedDeltaPp.toFixed(2)),
        worstReplyChamp,
        worstReplySlotLabel,
        worstReplyProbPct,
        worstReplyDeltaPp: Number(worstReplyDeltaPp.toFixed(2)),
      },
    };
  });
}

export interface CoachGuardedSuggestion extends ActionSuggestion {
  ownComfortWarning?: string;
  lockedRoleBanWarning?: boolean;
  lowWrTrapWarning?: string;
  fearlessBanNote?: string;
}

/**
 * Live-UI display protection layer for the user's own ban turns (keeps `recommendSlotActions`
 * 100% bit-for-bit identical for Python===TS parity & walk-forward backtests!).
 * Demotes our own active starters' protected picks (`protect_our_picks`) and proven comfort picks
 * (`>=3g` and `>=50% WR`) below clean opponent-threat bans and labels them with an explicit warning.
 * In Phase 2 (`slotPhase === 2`), also demotes bans targeting roles the opponent has already locked
 * (`sum_r role_probs[r] * oppOpenRoleProbs[r] < 0.24`) below open-role bans.
 * Also applies three pro Hard Fearless coaching overlays:
 *  - Leave Low-WR Trap Open: demotes enemy losing volume traps (`>=3g, <=38% WR`) unless mandatory patch OP.
 *  - Automatic Fearless Pinch (Games 2–5, `burnedCount >= 8`): elevates bans cutting an open enemy role down to 0 proven picks.
 *  - Fearless Class Starvation (`Class Choke`, `burnedCount >= 10`): elevates bans when `<=2` meta Engage Supports, Primary Frontline, or Blind-Safe ADCs remain unburned.
 */
export function applyCoachBanDisplayGuard(params: {
  suggestions: ActionSuggestion[];
  ourTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppTeam?: TeamDossier;
  oppLineup?: Record<Role, PlayerProfile>;
  oppOpenRoleProbs?: Record<Role, number>;
  ourPicks?: string[];
  oppPicks?: string[];
  ourResolved?: ResolvedPickRole[];
  unavailable?: Set<string>;
  burnedCount?: number;
  slotPhase?: 1 | 2;
  skipOwnPoolProtect?: boolean;
  model?: DraftModelBundle;
  locale?: Locale;
  limit?: number;
}): CoachGuardedSuggestion[] {
  const {
    suggestions,
    ourTeam,
    ourLineup,
    oppTeam,
    oppLineup,
    oppOpenRoleProbs,
    ourPicks = [],
    oppPicks = [],
    ourResolved,
    unavailable,
    burnedCount = 0,
    slotPhase,
    skipOwnPoolProtect = false,
    model,
    locale = "en",
    limit = 6,
  } = params;
  const checkPhase2LockedRole = Boolean(slotPhase === 2 && oppOpenRoleProbs && model);
  const effectiveOurResolved =
    ourResolved ??
    (model && ourPicks.length > 0
      ? resolveTeamRolesAndFlex(ourPicks, model, ourTeam, ourLineup, "en").resolvedPicks
      : []);
  // In Phase 2, roles we have ALREADY locked in Phase 1 can no longer be picked by us —
  // never block Phase-2 combo-breaker bans (e.g. Rakan into Xayah, J4/Vi into Orianna) to "protect" a locked role!
  const ourLockedRoles = new Set<Role>();
  if (slotPhase === 2) {
    for (const rr of effectiveOurResolved) {
      if (rr.confidence >= 0.65) ourLockedRoles.add(rr.primaryRole);
    }
  }
  const openStarterNames = new Set(
    (Object.entries(ourLineup) as Array<[Role, PlayerProfile]>)
      .filter(([r]) => !ourLockedRoles.has(r))
      .map(([, pl]) => pl?.player_name)
      .filter(Boolean)
  );

  const ownWarningByChamp = new Map<string, string>();

  if (!skipOwnPoolProtect) {
    // 1. Protect Our Picks (matches Prep Brief "PROTECT" item, scoped to STILL-OPEN roles in Phase 2 & >=50% WR!)
    for (const p of getActiveProtects(ourTeam, ourLineup)) {
      if (!openStarterNames.has(p.player_name)) continue;
      if (p.player_wr < 0.5) continue;
      const pct = Math.round(p.ban_against_rate * 100);
      ownWarningByChamp.set(
        p.champion,
        `⚠ Own pool — protect: ${p.player_name} ${p.champion} (${pct}% banned vs us)`
      );
    }

    // 2. Proven starter comfort picks (>=3g & >=50% WR) + high-volume staples (>=6g & >=40% WR) in STILL-OPEN roles.
    // Asymmetric Opponent Monster Override: if the opponent's starter in the SAME open role dominates
    // this champion (>=8 games, >=78% WR, >=25pp higher WR than our starter's <=55% WR — e.g. Canyon 13W-2L 87% Vi
    // vs Oner 3W-3L 50% Vi), do NOT suppress banning it just to protect our borderline 50% staple!
    const effectiveOppForGuard = oppLineup ?? oppTeam?.active_lineup;
    for (const [roleKey, pl] of Object.entries(ourLineup) as Array<[Role, PlayerProfile]>) {
      if (ourLockedRoles.has(roleKey)) continue;
      const oppRoleStarter = effectiveOppForGuard?.[roleKey];
      for (const entry of pl?.pool ?? []) {
        const isProven = isPlanPick(entry, 3, 0.5);
        const isHighVolumeStaple = isPlanPick(entry, 6, 0.4);
        if ((isProven || isHighVolumeStaple) && !ownWarningByChamp.has(entry.champion)) {
          const oppSameHit = oppRoleStarter?.pool?.find((p) => p.champion === entry.champion);
          const oppOverwhelmingEdge = Boolean(
            oppSameHit &&
              oppSameHit.games >= 8 &&
              oppSameHit.raw_wr >= 0.78 &&
              entry.raw_wr <= 0.55 &&
              oppSameHit.raw_wr - entry.raw_wr >= 0.25
          );
          if (oppOverwhelmingEdge) continue;
          const wrPct = Math.round(entry.raw_wr * 100);
          ownWarningByChamp.set(
            entry.champion,
            entry.coachReady && entry.games < 3
              ? `⚠ Coach pick — protect: ${pl.player_name} ${poolRecordLabel(entry)}`
              : `⚠ Own comfort — protect: ${pl.player_name} ${entry.games} ${entry.games === 1 ? "game" : "games"} ${wrPct}%`
          );
        }
      }
    }
  }

  // In Phase 2, track opponent roles already locked with >=60% confidence (e.g., Varus locked BOT)
  // so dominant single-role champions (>=70% meta share like Jinx BOT) are never suggested as P2 bans
  // unless an opponent starter in another genuinely open role plays them >=2 games.
  const oppLockedPrimaryRoles = new Set<Role>();
  if (checkPhase2LockedRole && oppPicks.length > 0 && model) {
    const oppRes = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, "en").resolvedPicks;
    for (const rr of oppRes) {
      if (rr.confidence >= 0.65 && (oppOpenRoleProbs?.[rr.primaryRole] ?? 1) < 0.35) {
        oppLockedPrimaryRoles.add(rr.primaryRole);
      }
    }
  }
  const isClosedOppRoleBan = (champ: string): boolean => {
    if (!checkPhase2LockedRole || !oppOpenRoleProbs || !model) return false;
    const cm = model.champions[champ];
    if (!cm) return false;
    const openRoleFit = ROLES.reduce(
      (acc, r) => acc + (cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0),
      0
    );
    if (openRoleFit < 0.24) return true;
    if (oppLockedPrimaryRoles.size > 0) {
      const dominantInLocked = ROLES.some(
        (r) => oppLockedPrimaryRoles.has(r) && (cm.role_probs[r] ?? 0) >= 0.7
      );
      if (dominantInLocked) {
        const effectiveOpp = oppLineup ?? oppTeam?.active_lineup;
        const playedInOpenRole = ROLES.some((r) => {
          if (oppLockedPrimaryRoles.has(r) || (oppOpenRoleProbs[r] ?? 0) < 0.35) return false;
          const hit = effectiveOpp?.[r]?.pool?.find((p) => p.champion === champ);
          return (hit?.games ?? 0) >= 2;
        });
        if (!playedInOpenRole) return true;
      }
    }
    return false;
  };

  const poolByChamp = new Map<string, CoachGuardedSuggestion>();
  for (const rec of suggestions) {
    poolByChamp.set(rec.champion, {
      ...rec,
      tags: [...rec.tags],
      factors: rec.factors ? rec.factors.map((f) => ({ ...f })) : undefined,
    });
  }

  // E. Hard Fearless Pro-Coach Ban Intelligence (Games 2–5: Auto Lane Pinch + Class Starvation)
  // Fires strictly when prior Fearless games have burned >= 8 champions (never perturbs Game 1!).
  const effectiveOppForFearless = oppLineup ?? oppTeam?.active_lineup;
  if (burnedCount >= 8 && model && effectiveOppForFearless && !skipOwnPoolProtect) {
    const blockedFearless = new Set<string>([
      ...ourPicks,
      ...oppPicks,
      ...(unavailable ? Array.from(unavailable) : []),
    ]);
    const baseScoreF = suggestions[0]?.score ?? 3.5;
    const baseProbF = suggestions[0]?.probability ?? 0.08;

    const boostOrInjectFearless = (
      champ: string,
      role: Role,
      delta: number,
      tag: "Fearless Pinch" | "Class Choke",
      reason: string
    ) => {
      if (blockedFearless.has(champ) || ownWarningByChamp.has(champ) || isClosedOppRoleBan(champ)) {
        return;
      }
      const cm = model.champions[champ];
      if (!cm) return;
      const existing = poolByChamp.get(champ);
      if (existing) {
        existing.score = Number((existing.score + delta).toFixed(5));
        existing.tags = [tag, ...existing.tags.filter((x) => x !== tag)].slice(0, 3);
        existing.reason = reason;
        existing.fearlessBanNote = reason;
        if (existing.factors) {
          existing.factors = [
            { label: tag, value: Number(delta.toFixed(2)) },
            ...existing.factors.filter((f) => f.label !== tag),
          ].slice(0, 4);
        }
      } else {
        poolByChamp.set(champ, {
          champion: champ,
          role,
          score: Number((baseScoreF - 0.35 + delta).toFixed(5)),
          probability: Number(Math.min(0.55, Math.max(0.06, baseProbF + (delta - 0.4) * 0.04)).toFixed(5)),
          tags: [tag],
          reason,
          fearlessBanNote: reason,
          factors: [{ label: tag, value: Number(delta.toFixed(2)) }],
        });
      }
    };

    // E1. Automatic Fearless Role Pinch: opponent starter has only 1..3 proven (>=3g, >=50% WR) picks left open
    for (const r of ROLES) {
      if (oppOpenRoleProbs && (oppOpenRoleProbs[r] ?? 0) < 0.45) continue;
      const oppPl = effectiveOppForFearless[r];
      if (!oppPl) continue;
      const totalProven = oppPl.pool.filter((p) => isPlanPick(p, 3, 0.5));
      if (totalProven.length < 2) continue;
      const remProven = totalProven.filter(
        (p) =>
          !blockedFearless.has(p.champion) &&
          Boolean(model.champions[p.champion]) &&
          ((model.champions[p.champion]?.active_role_probs[r] ?? 0) >= 0.15 || p.games >= 4)
      );
      if (remProven.length < 1 || remProven.length > 3) continue;

      const remPlayableCount = oppPl.pool.filter(
        (p) => isPlanPick(p, 2, 0.45) && !blockedFearless.has(p.champion)
      ).length;
      const candidates = remProven
        .filter((p) => !ownWarningByChamp.has(p.champion))
        .sort((a, b) => {
          const sa = a.games * (0.5 + a.raw_wr) + (model.champions[a.champion]?.patch_presence ?? 0) * 2.5;
          const sb = b.games * (0.5 + b.raw_wr) + (model.champions[b.champion]?.patch_presence ?? 0) * 2.5;
          return sb - sa;
        });
      const best = candidates[0];
      if (!best) continue;
      const delta = remProven.length === 1 ? 1.35 : remProven.length === 2 ? 0.95 : 0.55;
      const wrPct = Math.round(best.raw_wr * 100);
      const countLabel =
        remProven.length === 1
          ? "last proven"
          : `top remaining (${remProven.length} left)`;
      const fallbackText =
        remPlayableCount <= 2 ? "off-meta / unproven pivot" : "thin backup pool";
      boostOrInjectFearless(
        best.champion,
        r,
        delta,
        "Fearless Pinch",
        `Fearless Pinch: cuts ${possessive(oppPl.player_name)} ${countLabel} ${roleLabel(r, locale)} pick (${best.coachReady ? poolRecordLabel(best) : `${best.wins}W–${best.games - best.wins}L, ${wrPct}%`}) — forces ${fallbackText}.`
      );
    }

    // E2. Fearless Class Starvation (`Class Choke`): <= 2 unburned meta anchors remain across a critical pro class
    if (burnedCount >= 10) {
      const classChecks: Array<{
        roles: Role[];
        classLabel: string;
        fallbackLabel: string;
        predicate: (cm: ChampionModelEntry) => boolean;
      }> = [
        {
          roles: ["support"],
          classLabel: "Engage Support",
          fallbackLabel: "enchanter or off-meta support",
          predicate: (cm) =>
            (cm.active_role_probs.support ?? 0) >= 0.45 && cm.engage >= 2 && cm.patch_presence >= 0.08,
        },
        {
          roles: ["top", "jungle"],
          classLabel: "Primary Frontline",
          fallbackLabel: "tankless / fragile topside",
          predicate: (cm) =>
            ((cm.active_role_probs.top ?? 0) >= 0.4 || (cm.active_role_probs.jungle ?? 0) >= 0.4) &&
            (cm.is_tank || cm.frontline >= 3) &&
            cm.patch_presence >= 0.08,
        },
        {
          roles: ["bot"],
          classLabel: "Blind-Safe ADC",
          fallbackLabel: "volatile / pocket ADC",
          predicate: (cm) =>
            (cm.active_role_probs.bot ?? 0) >= 0.55 && cm.blind_safety >= 0.62 && cm.patch_presence >= 0.1,
        },
      ];

      for (const cc of classChecks) {
        const oppNeedsRole = cc.roles.some((r) => !oppOpenRoleProbs || (oppOpenRoleProbs[r] ?? 0) >= 0.45);
        if (!oppNeedsRole) continue;
        // Skip if our own team still needs this role AND is critically thin (<= 2 comfort left)
        const ourThinSameRole = cc.roles.some((r) => {
          if (ourLockedRoles.has(r)) return false;
          const ourPl = ourLineup[r];
          if (!ourPl) return false;
          const remOurs = ourPl.pool.filter(
            (p) => isPlanPick(p, 3, 0.5) && !blockedFearless.has(p.champion)
          ).length;
          return remOurs > 0 && remOurs <= 2;
        });
        if (ourThinSameRole) continue;

        const openClass = Object.values(model.champions).filter(
          (cm) => !blockedFearless.has(cm.name) && cc.predicate(cm)
        );
        if (openClass.length < 1 || openClass.length > 2) continue;

        const rankedClass = openClass
          .filter((cm) => !ownWarningByChamp.has(cm.name))
          .map((cm) => {
            const targetRole =
              cc.roles.length === 1
                ? cc.roles[0]
                : [...cc.roles].sort((a, b) => (cm.active_role_probs[b] ?? 0) - (cm.active_role_probs[a] ?? 0))[0];
            const oppHit = effectiveOppForFearless[targetRole]?.pool.find((p) => p.champion === cm.name);
            const score =
              cm.patch_presence * 3.0 +
              (oppHit ? Math.min(2.0, oppHit.games * 0.25 * (0.5 + oppHit.raw_wr)) : 0);
            return { cm, targetRole, score };
          })
          .sort((a, b) => b.score - a.score);

        const topClass = rankedClass[0];
        if (!topClass) continue;
        // Never overwrite an already-assigned Fearless Pinch on the exact same champion
        if (poolByChamp.get(topClass.cm.name)?.tags.includes("Fearless Pinch")) continue;
        const delta = openClass.length === 1 ? 1.15 : 0.75;
        boostOrInjectFearless(
          topClass.cm.name,
          topClass.targetRole,
          delta,
          "Class Choke",
          `Class Choke: only ${openClass.length} meta ${cc.classLabel}${openClass.length === 1 ? "" : "s"} left unburned — banning forces ${cc.fallbackLabel}.`
        );
      }
    }
  }

  // Phase-2 Pro-Coach Tactical Ban Layer (Combo Breaker + Protect Pick):
  // Mirrors AI opponent's live board intelligence so our own #1 Ban Call breaks Xayah+Rakan,
  // Lucian+Milio/Nami, Kalista+Engage Sup, Orianna+Ball Delivery, Yasuo+Knockups, and cuts Δ₂ counters!
  if (checkPhase2LockedRole && oppOpenRoleProbs && model && (oppPicks.length > 0 || ourPicks.length > 0)) {
    const blockedSet = new Set<string>([...ourPicks, ...oppPicks, ...(unavailable ? Array.from(unavailable) : [])]);
    const baseScore = suggestions[0]?.score ?? 3.5;
    const baseProb = suggestions[0]?.probability ?? 0.08;

    const synLookup = new Map<string, SynergyPair>();
    for (const sp of model.synergy_pairs) {
      synLookup.set(`${sp.a}|${sp.b}`, sp);
      synLookup.set(`${sp.b}|${sp.a}`, sp);
    }

    const boostOrInjectBan = (
      champ: string,
      role: Role,
      delta: number,
      tag: string,
      reason: string,
      overrideOwnWarn = false
    ) => {
      if (blockedSet.has(champ)) return;
      if (!overrideOwnWarn && ownWarningByChamp.has(champ)) return;
      if (overrideOwnWarn) ownWarningByChamp.delete(champ);
      const cm = model.champions[champ];
      if (!cm) return;
      if (isClosedOppRoleBan(champ)) return;
      const existing = poolByChamp.get(champ);
      if (existing) {
        existing.score = Number((existing.score + delta).toFixed(5));
        existing.probability = Number(Math.min(0.68, Math.max(existing.probability, baseProb + delta * 0.045)).toFixed(5));
        existing.tags = [tag, ...existing.tags.filter((x) => x !== tag)].slice(0, 3);
        existing.reason = reason;
        if (existing.factors) {
          existing.factors = [
            { label: tag, value: Number(delta.toFixed(2)) },
            ...existing.factors.filter((f) => f.label !== tag),
          ].slice(0, 4);
        }
      } else {
        poolByChamp.set(champ, {
          champion: champ,
          role,
          score: Number((baseScore - 0.55 + delta).toFixed(5)),
          probability: Number(Math.min(0.55, Math.max(0.06, baseProb + (delta - 0.5) * 0.04)).toFixed(5)),
          tags: [tag],
          reason,
          factors: [{ label: tag, value: Number(delta.toFixed(2)) }],
        });
      }
    };

    // A. Iconic Pro Combos on opponent's open roles
    if (oppPicks.includes("Xayah") && (oppOpenRoleProbs.support ?? 0) >= 0.4) {
      boostOrInjectBan("Rakan", "support", 2.85, "Combo Breaker", "Breaks opponent's live Xayah + Rakan bot duo", true);
    }
    if (oppPicks.includes("Lucian") && (oppOpenRoleProbs.support ?? 0) >= 0.4) {
      for (const sup of ["Milio", "Nami", "Braum"]) {
        if (LUCIAN_ENABLERS.has(sup) || sup === "Braum") {
          const boost = sup === "Milio" || sup === "Nami" ? 2.15 : 1.15;
          boostOrInjectBan(sup, "support", boost, "Combo Breaker", `Breaks opponent's Lucian + ${sup} bot synergy`);
        }
      }
    }
    if (oppPicks.includes("Kalista") && (oppOpenRoleProbs.support ?? 0) >= 0.4) {
      for (const sup of ["Renata Glasc", "Nautilus", "Rell", "Alistar", "Braum", "Leona"]) {
        boostOrInjectBan(sup, "support", 1.85, "Combo Breaker", `Denies Kalista R engage/save partner (${sup})`);
      }
      // Demote passive enchanters (e.g. Lulu) when enemy already locked Kalista!
      for (const [cn, rec] of poolByChamp.entries()) {
        if (PASSIVE_ENCHANTERS.has(cn) && rec.role === "support") {
          rec.score = Number((rec.score - 2.1).toFixed(5));
          rec.probability = Number(Math.max(0.01, rec.probability * 0.45).toFixed(5));
        }
      }
    }
    if (oppPicks.includes("Orianna") && (oppOpenRoleProbs.jungle ?? 0) >= 0.4) {
      for (const jgl of ["Vi", "Nocturne", "Jarvan IV", "Wukong", "Xin Zhao", "Maokai"]) {
        if (BALL_DELIVERY_PARTNERS.has(jgl)) {
          boostOrInjectBan(jgl, "jungle", 1.75, "Combo Breaker", `Cuts Orianna ball-delivery engage (${jgl})`);
        }
      }
    }
    if (oppPicks.includes("Yasuo")) {
      const knockupCands: Array<[string, Role]> = [
        ["Malphite", "top"],
        ["Diana", "jungle"],
        ["Wukong", "jungle"],
        ["Vi", "jungle"],
        ["Gragas", "top"],
        ["Alistar", "support"],
        ["Rell", "support"],
        ["Nautilus", "support"],
      ];
      for (const [kn, r] of knockupCands) {
        if (KNOCKUP_ENABLERS.has(kn) && (oppOpenRoleProbs[r] ?? 0) >= 0.35) {
          boostOrInjectBan(kn, r, 1.7, "Combo Breaker", `Cuts Yasuo R knockup enabler (${kn})`);
        }
      }
    }

    // B. Empirical GRID 2v2 synergy pairs (>= 1.55x lift & >= 5g) on open enemy roles
    // Gate on active meta (patch_presence >= 0.05) OR opponent starter history (>= 2g) so dead 0% 2025 pairs never hijack Phase-2 bans!
    const effOppLineupB = oppLineup ?? oppTeam?.active_lineup;
    const oppStarterGamesFor = (champ: string, role: Role): number =>
      effOppLineupB?.[role]?.pool?.find((p) => p.champion === champ)?.games ?? 0;

    for (const up of oppPicks) {
      for (const cm of Object.values(model.champions)) {
        if (blockedSet.has(cm.name) || ownWarningByChamp.has(cm.name)) continue;
        const sp = synLookup.get(`${cm.name}|${up}`);
        if (!sp || sp.games < 5 || sp.lift < 1.55) continue;
        const bestRole = [...ROLES].sort(
          (a, b) => (cm.role_probs[b] ?? 0) * (oppOpenRoleProbs[b] ?? 0) - (cm.role_probs[a] ?? 0) * (oppOpenRoleProbs[a] ?? 0)
        )[0];
        if ((cm.role_probs[bestRole] ?? 0) * (oppOpenRoleProbs[bestRole] ?? 0) < 0.28) continue;
        const oppG = oppStarterGamesFor(cm.name, bestRole);
        if (cm.patch_presence < 0.05 && oppG < 2) continue;
        const nicheScale = cm.patch_presence < 0.1 && oppG < 2 ? 0.55 : 1.0;
        const delta = Math.min(1.45, ((sp.lift - 1.2) * 0.75 + Math.max(0, sp.elo_edge * 8)) * nicheScale);
        if (delta >= 0.65) {
          boostOrInjectBan(
            cm.name,
            bestRole,
            delta,
            "Combo Breaker",
            `Breaks opponent's ${up} + ${cm.name} (${sp.lift.toFixed(1)}× pro synergy)`
          );
        }
      }
    }

    // C. Protect Our Locked Picks: deny strong open-lane Δ₂ counters to our Phase-1 picks
    // Gate on active meta (patch_presence >= 0.05) OR opponent starter games >= 2, and skip severe lane-bleeding noise (gd14 <= -250)!
    for (const ourR of effectiveOurResolved) {
      if ((oppOpenRoleProbs[ourR.primaryRole] ?? 0) < 0.42) continue;
      for (const lc of model.lane_counters) {
        if (
          lc.role !== ourR.primaryRole ||
          lc.vs !== ourR.champion ||
          lc.games < 4 ||
          (lc.elo_edge < 0.045 && (lc.avg_gd14 ?? 0) < 280)
        ) {
          continue;
        }
        if ((lc.avg_gd14 ?? 0) <= -250) continue;
        const cmCtr = model.champions[lc.champ];
        if (!cmCtr) continue;
        const oppG = oppStarterGamesFor(lc.champ, lc.role);
        if (cmCtr.patch_presence < 0.05 && oppG < 2) continue;
        // Avoid double-stacking Combo Breaker + Protect Pick on low-presence (<=10%) 1g niche picks ahead of opponent signature picks
        const alreadyBoosted = poolByChamp.get(lc.champ)?.tags.includes("Combo Breaker") ?? false;
        const nicheScale = cmCtr.patch_presence < 0.1 && oppG < 2 ? (alreadyBoosted ? 0.25 : 0.55) : 1.0;
        const delta = Math.min(
          1.65,
          (Math.max(0, lc.elo_edge * 16) + Math.max(0, (lc.avg_gd14 ?? 0) / 380)) * nicheScale
        );
        if (delta >= 0.65) {
          boostOrInjectBan(
            lc.champ,
            lc.role,
            delta,
            "Protect Pick",
            `Protects ${ourR.champion} (+${(lc.elo_edge * 100).toFixed(1)}% Δ₂${lc.avg_gd14 && lc.avg_gd14 >= 150 ? `, +${lc.avg_gd14}g @14m` : ""})`
          );
        }
      }
    }

    // D. 5-Man Comp-Intent Phase-2 Ban Advisor (`Comp Deny`):
    // Inspects opponent's locked Phase-1 core + 5! flex-propagated open roles (`>= 0.35`)
    // and cuts the missing structural keystone piece (AP damage outlet, frontline/peel anchor,
    // or dive/wombo follow-up) without touching `recommendSlotActions` golden parity.
    if (oppPicks.length >= 2) {
      const effectiveOppLineup = oppLineup ?? oppTeam?.active_lineup;
      const oppAllPickHabits = oppTeam ? model.team_habits?.[oppTeam.team_id]?.all_picks ?? {} : {};
      const oppBansAgainst = oppTeam ? model.team_habits?.[oppTeam.team_id]?.bans_against ?? {} : {};

      let oppAdCount = 0;
      let oppApCount = 0;
      let oppMixCount = 0;
      let oppFrontlineSum = 0;
      let oppTrueTanks = 0;
      let oppEngageSum = 0;
      let oppDiveCount = 0;
      let oppPokeSum = 0;
      let oppPokeCount = 0;
      let oppFragileCarryCount = 0;

      for (const op of oppPicks) {
        const cm = model.champions[op];
        if (!cm) continue;
        if (cm.damage === "AD") oppAdCount++;
        else if (cm.damage === "AP") oppApCount++;
        else if (cm.damage === "MIX") oppMixCount++;
        oppFrontlineSum += cm.frontline;
        if (cm.is_tank || cm.frontline >= 3) oppTrueTanks++;
        oppEngageSum += cm.engage;
        if (cm.archetype === "dive") oppDiveCount++;
        oppPokeSum += cm.range_poke;
        if (cm.archetype === "poke_siege") oppPokeCount++;
        if (cm.frontline <= 1 && (cm.scaling >= 2 || cm.range_poke >= 2)) {
          oppFragileCarryCount++;
        }
      }

      const rankCompDenyCandidates = (
        targetRoles: Role[],
        predicate: (cm: ChampionModelEntry) => boolean,
        maxCount: number
      ): Array<{
        champ: string;
        role: Role;
        score: number;
        playerName: string | null;
        playerGames: number;
      }> => {
        const openTargets = targetRoles.filter((r) => (oppOpenRoleProbs[r] ?? 0) >= 0.35);
        if (openTargets.length === 0) return [];
        const scored: Array<{
          champ: string;
          role: Role;
          score: number;
          playerName: string | null;
          playerGames: number;
        }> = [];
        for (const cm of Object.values(model.champions)) {
          if (blockedSet.has(cm.name) || ownWarningByChamp.has(cm.name)) continue;
          const existing = poolByChamp.get(cm.name);
          if (
            existing &&
            (existing.tags.includes("Combo Breaker") ||
              existing.tags.includes("Protect Pick") ||
              existing.tags.includes("Comp Deny"))
          ) {
            continue;
          }
          if (!predicate(cm)) continue;

          const openFit = ROLES.reduce(
            (acc, r) => acc + (cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0),
            0
          );
          if (openFit < 0.24) continue;

          let bestRole: Role = openTargets[0];
          let bestRoleWeight = -1;
          for (const r of openTargets) {
            const w = (cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0);
            if (w > bestRoleWeight) {
              bestRoleWeight = w;
              bestRole = r;
            }
          }
          if (bestRoleWeight < 0.22) continue;

          let playerGames = 0;
          let playerWr = 0.5;
          let playerAff = 0;
          let playerName: string | null = null;
          for (const r of openTargets) {
            const pl = effectiveOppLineup?.[r];
            if (!pl) continue;
            const hit = pl.pool.find((p) => p.champion === cm.name);
            const aff = pl.affinity_live?.[cm.name] ?? 0;
            const fitHere = (cm.active_role_probs[r] ?? 0) >= 0.16 || (hit?.games ?? 0) >= 2;
            if (!fitHere) continue;
            if ((hit?.games ?? 0) > playerGames || (playerGames === 0 && aff > playerAff)) {
              playerGames = hit?.games ?? 0;
              playerWr = hit?.raw_wr ?? 0.5;
              playerAff = aff;
              playerName = pl.player_name;
              if ((cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0) >= 0.22) {
                bestRole = r;
              }
            }
          }

          const habitScore = (oppAllPickHabits[cm.name] ?? 0) * 1.4 + (oppBansAgainst[cm.name] ?? 0) * 1.1;
          const hasOppSignal = playerGames >= 1 || playerAff >= 0.03 || habitScore >= 0.06;
          if (!hasOppSignal && cm.patch_presence < 0.12 && !existing) continue;

          const threatScore =
            playerAff * 4.5 +
            (playerGames >= 2
              ? 0.55 + Math.min(1.0, playerGames / 8) * (0.45 + 0.55 * playerWr)
              : playerGames === 1
                ? 0.22
                : 0) +
            habitScore +
            cm.patch_presence * 2.2 +
            (existing ? 0.35 : 0) +
            bestRoleWeight * 0.45;

          scored.push({
            champ: cm.name,
            role: bestRole,
            score: threatScore,
            playerName,
            playerGames,
          });
        }
        return scored.sort((a, b) => b.score - a.score).slice(0, maxCount);
      };

      // D1. 3-AD / 0-AP Phase-1 Core (or 2+ AD + 0 AP across 3 picks) -> cut open AP carry outlet
      if (oppApCount === 0 && oppMixCount === 0 && (oppAdCount >= 3 || (oppAdCount >= 2 && oppPicks.length >= 3))) {
        const apCands = rankCompDenyCandidates(
          ["mid", "top", "jungle"],
          (cm) => cm.damage === "AP" && (cm.active_role_probs.support ?? 0) < 0.55,
          2
        );
        apCands.forEach((cand, idx) => {
          const who = cand.playerName && cand.playerGames >= 1 ? ` (${cand.playerName} ${cand.playerGames} ${cand.playerGames === 1 ? "game" : "games"})` : "";
          boostOrInjectBan(
            cand.champ,
            cand.role,
            idx === 0 ? 1.55 : 1.15,
            "Comp Deny",
            `Cuts opponent's top AP threat${who} in open ${roleLabel(cand.role, locale)} after ${oppAdCount}-AD Phase 1 — forces full-AD comp`
          );
        });
      } else if (
        // D1b. 3-AP / 0-AD Phase-1 Core -> cut open AD carry outlet
        oppAdCount === 0 &&
        oppMixCount === 0 &&
        (oppApCount >= 3 || (oppApCount >= 2 && oppPicks.length >= 3))
      ) {
        const adCands = rankCompDenyCandidates(
          ["bot", "top", "jungle", "mid"],
          (cm) => cm.damage === "AD" && (cm.active_role_probs.support ?? 0) < 0.55,
          2
        );
        adCands.forEach((cand, idx) => {
          const who = cand.playerName && cand.playerGames >= 1 ? ` (${cand.playerName} ${cand.playerGames} ${cand.playerGames === 1 ? "game" : "games"})` : "";
          boostOrInjectBan(
            cand.champ,
            cand.role,
            idx === 0 ? 1.45 : 1.05,
            "Comp Deny",
            `Cuts opponent's AD threat${who} in open ${roleLabel(cand.role, locale)} after ${oppApCount}-AP Phase 1 — locks heavy AP`
          );
        });
      }

      // D2. Tankless / Fragile Hyper-Carry or Poke Phase-1 Core -> deny open frontline/peel anchor
      if (
        oppPicks.length >= 3 &&
        oppTrueTanks === 0 &&
        oppFrontlineSum <= 3 &&
        (oppFragileCarryCount >= 2 || oppPokeSum >= 4 || oppPokeCount >= 1)
      ) {
        const coreLabel = oppPokeSum >= 4 || oppPokeCount >= 1 ? "poke" : "hyper-carry";
        const frontCands = rankCompDenyCandidates(
          ["support", "jungle", "top"],
          (cm) => cm.is_tank || cm.frontline >= 3 || (cm.frontline >= 2 && cm.peel >= 2),
          2
        );
        frontCands.forEach((cand, idx) => {
          const who = cand.playerName && cand.playerGames >= 1 ? ` (${cand.playerName} ${cand.playerGames} ${cand.playerGames === 1 ? "game" : "games"})` : "";
          boostOrInjectBan(
            cand.champ,
            cand.role,
            idx === 0 ? 1.35 : 0.95,
            "Comp Deny",
            `Denies frontline/peel anchor${who} in open ${roleLabel(cand.role, locale)} — leaves opponent's fragile ${coreLabel} core tankless`
          );
        });
      }

      // D3. Dive / Hard-Engage Phase-1 Core -> deny open follow-up / wombo piece
      if (oppPicks.length >= 3 && (oppEngageSum >= 6 || oppDiveCount >= 2)) {
        const diveCands = rankCompDenyCandidates(
          ["mid", "top", "jungle", "support", "bot"],
          (cm) =>
            cm.engage >= 2 ||
            cm.archetype === "dive" ||
            cm.archetype === "pick_catch" ||
            (cm.lockdown_cc ?? 0) >= 2,
          1
        );
        if (diveCands[0]) {
          const cand = diveCands[0];
          const who = cand.playerName && cand.playerGames >= 1 ? ` (${cand.playerName} ${cand.playerGames} ${cand.playerGames === 1 ? "game" : "games"})` : "";
          boostOrInjectBan(
            cand.champ,
            cand.role,
            1.2,
            "Comp Deny",
            `Cuts follow-up dive/wombo threat${who} in open ${roleLabel(cand.role, locale)} against opponent's engage core`
          );
        }
      }
    }
  }

  const cleanCalls: CoachGuardedSuggestion[] = [];
  const demotedTrapCalls: CoachGuardedSuggestion[] = [];
  const demotedLockedRoleCalls: CoachGuardedSuggestion[] = [];
  const demotedOwnCalls: CoachGuardedSuggestion[] = [];

  const effectiveOppForTrap = oppLineup ?? oppTeam?.active_lineup;
  const oppP1HabitsForDisplay = oppTeam && model ? (model.team_habits?.[ourTeam.team_id]?.p1_bans ?? {}) : {};
  const isMandatoryPatchOp = (cm: ChampionModelEntry | undefined): boolean =>
    Boolean(cm && ((cm.patch_ban_rate ?? 0) >= 0.35 || (cm.patch_presence ?? 0) >= 0.5));

  const detectLowWrTrap = (rec: CoachGuardedSuggestion): string | null => {
    if (!model || !effectiveOppForTrap) return null;
    // Never demote tactical Phase-2 overrides or Fearless Pinch / Class Choke calls
    if (
      rec.tags.includes("Combo Breaker") ||
      rec.tags.includes("Protect Pick") ||
      rec.tags.includes("Comp Deny") ||
      rec.tags.includes("Fearless Pinch") ||
      rec.tags.includes("Class Choke")
    ) {
      return null;
    }
    const cm = model.champions[rec.champion];
    if (!cm) return null;
    // Keep mandatory Tier-1 patch OPs ban-eligible regardless of one player's small-sample WR
    if (isMandatoryPatchOp(cm)) return null;
    // Flex-aware rescue: if ANY open opponent starter wins on this champion (>=2g & >=50% WR or hot streak),
    // do NOT demote it as a trap (e.g. Pain Corki Roamer Mid 67% vs TitaN Bot 14%, NS Nidalee Kingen Top 67% vs GIDEON Jgl 33%)!
    for (const r of ROLES) {
      if (oppOpenRoleProbs && (oppOpenRoleProbs[r] ?? 1) < 0.25) continue;
      const flexHit = effectiveOppForTrap[r]?.pool?.find((p) => p.champion === rec.champion);
      if (flexHit && ((flexHit.games >= 2 && flexHit.raw_wr >= 0.5) || flexHit.hot_streak)) {
        return null;
      }
    }
    const oppPl = effectiveOppForTrap[rec.role];
    const hit = oppPl?.pool?.find((p) => p.champion === rec.champion);
    if (!hit || hit.hot_streak) return null;
    const isTrap = (hit.games >= 2 && hit.wins === 0) || (hit.games >= 3 && hit.raw_wr <= 0.4);
    if (!isTrap) return null;
    const wrPct = Math.round(hit.raw_wr * 100);
    return `Leave open (trap): ${oppPl.player_name} ${hit.wins}W–${hit.games - hit.wins}L (${wrPct}% WR)`;
  };

  const rewriteMisleadingPatchOpReason = (rec: CoachGuardedSuggestion): CoachGuardedSuggestion => {
    if (!model) return rec;
    const cm = model.champions[rec.champion];
    const lowWrMatch = rec.reason.match(/(\d+)% WR/);
    if (!cm || !lowWrMatch || Number(lowWrMatch[1]) >= 45) return rec;
    // Flex-rescued winning starter attribution (e.g. Mid 67% WR rescued a Bot 14% WR champ)
    if (effectiveOppForTrap) {
      let bestWin: { r: Role; name: string; wins: number; games: number; wr: number } | null = null;
      for (const r of ROLES) {
        if (oppOpenRoleProbs && (oppOpenRoleProbs[r] ?? 1) < 0.25) continue;
        const pl = effectiveOppForTrap[r];
        const hit = pl?.pool?.find((p) => p.champion === rec.champion);
        if (hit && hit.games >= 2 && hit.raw_wr >= 0.5) {
          if (!bestWin || hit.games * hit.raw_wr > bestWin.games * bestWin.wr) {
            bestWin = { r, name: pl.player_name, wins: hit.wins, games: hit.games, wr: hit.raw_wr };
          }
        }
      }
      if (bestWin) {
        const banPct = Math.round((cm.patch_ban_rate ?? 0) * 100);
        return {
          ...rec,
          role: bestWin.r,
          reason: `${bestWin.name} (${roleLabel(bestWin.r, locale)}) ${bestWin.wins}W–${bestWin.games - bestWin.wins}L (${Math.round(bestWin.wr * 100)}% WR) · ${banPct}% patch ban`,
        };
      }
    }
    if (isMandatoryPatchOp(cm) || (cm.patch_ban_rate ?? 0) >= 0.18) {
      const ourHabit = oppP1HabitsForDisplay[rec.champion] ?? 0;
      const banPct = Math.round((cm.patch_ban_rate ?? 0) * 100);
      const presence = presenceLabel(cm.patch_presence ?? 0, [ourTeam, oppTeam], "Tier-1 presence");
      const honestReason =
        ourHabit >= 0.12
          ? `${ourTeam.team_name} ${Math.round(ourHabit * 100)}% P1 ban habit · ${banPct}% patch ban (${presence})`
          : `${banPct}% patch ban · ${presence} (mandatory meta priority)`;
      return { ...rec, reason: honestReason };
    }
    return rec;
  };

  for (const rec of poolByChamp.values()) {
    const ownWarning = ownWarningByChamp.get(rec.champion);
    const isLockedRoleBan = isClosedOppRoleBan(rec.champion);
    const trapWarn = detectLowWrTrap(rec);

    if (ownWarning) {
      demotedOwnCalls.push({
        ...rec,
        safeToBan: false,
        ownComfortWarning: ownWarning,
        ...(isLockedRoleBan ? { lockedRoleBanWarning: true } : {}),
      });
    } else if (isLockedRoleBan) {
      demotedLockedRoleCalls.push({
        ...rec,
        safeToBan: false,
        lockedRoleBanWarning: true,
      });
    } else if (trapWarn) {
      demotedTrapCalls.push({
        ...rec,
        safeToBan: false,
        lowWrTrapWarning: trapWarn,
        tags: ["Trap — Leave Open", ...rec.tags.filter((x) => x !== "Trap — Leave Open")].slice(0, 3),
        reason: `${trapWarn} · save ban for winning threats`,
      });
    } else {
      // Clear any stale `safeToBan === false` carried over from Phase-1/role-agnostic `recommendSlotActions`
      // and ensure mandatory patch-OP bans never print misleading low-WR player records!
      cleanCalls.push(
        rewriteMisleadingPatchOpReason({
          ...rec,
          safeToBan: true,
        })
      );
    }
  }

  cleanCalls.sort((a, b) => b.score - a.score);
  // If cleanCalls fell below Top-3 because traps/own-comfort were demoted in a real matchup call,
  // backfill genuine clean opponent-threat / Tier-1 patch-ban candidates BEFORE a trap can enter Top-3.
  const backfillTarget = Math.min(3, limit);
  if (
    model &&
    (oppTeam || oppLineup) &&
    cleanCalls.length < backfillTarget &&
    (demotedTrapCalls.length > 0 || demotedOwnCalls.length > 0)
  ) {
    const seenChamps = new Set<string>([
      ...cleanCalls.map((c) => c.champion),
      ...demotedTrapCalls.map((c) => c.champion),
      ...demotedLockedRoleCalls.map((c) => c.champion),
      ...demotedOwnCalls.map((c) => c.champion),
    ]);
    const minCleanScore =
      cleanCalls.length > 0 ? cleanCalls[cleanCalls.length - 1].score - 0.15 : 4.2;
    const backfillCands: Array<{ champ: string; role: Role; prio: number; reason: string }> = [];
    for (const cm of Object.values(model.champions)) {
      if (seenChamps.has(cm.name) || unavailable?.has(cm.name)) continue;
      if (ownWarningByChamp.has(cm.name) || isClosedOppRoleBan(cm.name)) continue;
      const bestRole = ([...ROLES].sort(
        (a, b) => (cm.active_role_probs[b] ?? 0) - (cm.active_role_probs[a] ?? 0)
      )[0] ?? "mid") as Role;
      const oppWinHit = effectiveOppForTrap
        ? ROLES.map((r) => ({ r, pl: effectiveOppForTrap[r], pe: effectiveOppForTrap[r]?.pool?.find((p) => p.champion === cm.name) }))
            .filter((x) => x.pe && x.pe.games >= 2 && x.pe.raw_wr >= 0.5 && (!oppOpenRoleProbs || (oppOpenRoleProbs[x.r] ?? 1) >= 0.25))
            .sort((a, b) => (b.pe!.games * b.pe!.raw_wr) - (a.pe!.games * a.pe!.raw_wr))[0]
        : undefined;
      const oppTrapHit = effectiveOppForTrap?.[bestRole]?.pool?.find((p) => p.champion === cm.name);
      if (
        !isMandatoryPatchOp(cm) &&
        !oppWinHit &&
        oppTrapHit &&
        ((oppTrapHit.games >= 2 && oppTrapHit.wins === 0) || (oppTrapHit.games >= 3 && oppTrapHit.raw_wr <= 0.4))
      ) {
        continue;
      }
      const prio =
        (oppWinHit ? 1.8 + Math.min(1.2, oppWinHit.pe!.games * 0.18) * oppWinHit.pe!.raw_wr : 0) +
        (cm.patch_ban_rate ?? 0) * 3.0 +
        (cm.patch_presence ?? 0) * 1.4;
      if (prio < 0.6) continue;
      const reason = oppWinHit
        ? `${oppWinHit.pl!.player_name} ${oppWinHit.pe!.wins}W–${oppWinHit.pe!.games - oppWinHit.pe!.wins}L (${Math.round(oppWinHit.pe!.raw_wr * 100)}% WR) · ${Math.round((cm.patch_ban_rate ?? 0) * 100)}% patch ban`
        : `${Math.round((cm.patch_ban_rate ?? 0) * 100)}% patch ban · ${presenceLabel(cm.patch_presence ?? 0, [ourTeam, oppTeam], "Tier-1 presence")}`;
      backfillCands.push({ champ: cm.name, role: oppWinHit?.r ?? bestRole, prio, reason });
    }
    backfillCands.sort((a, b) => b.prio - a.prio);
    for (let bi = 0; bi < backfillCands.length && cleanCalls.length < backfillTarget; bi++) {
      const bc = backfillCands[bi];
      cleanCalls.push({
        champion: bc.champ,
        role: bc.role,
        probability: 0.02,
        score: minCleanScore - bi * 0.08,
        tags: ["Clean Ban"],
        reason: bc.reason,
        safeToBan: true,
      });
    }
  }
  demotedTrapCalls.sort((a, b) => b.score - a.score);
  demotedLockedRoleCalls.sort((a, b) => b.score - a.score);
  demotedOwnCalls.sort((a, b) => b.score - a.score);
  const ordered = [
    ...cleanCalls,
    ...demotedTrapCalls,
    ...demotedLockedRoleCalls,
    ...demotedOwnCalls,
  ].slice(0, limit);
  if (ordered.length === 0) return [];

  // Calibrated softmax renormalization with policy_temperature (replaces linear unnormalized hacks!)
  const policyTemp = Math.max(0.5, model?.policy_weights?.policy_temperature ?? 1.0);
  const origChamps = new Set(suggestions.map((s) => s.champion));
  const injectedCount = ordered.filter((x) => !origChamps.has(x.champion)).length;
  const sumOrigProb = suggestions.reduce((acc, s) => acc + Math.max(0, s.probability), 0);
  const logZEst = suggestions
    .filter((s) => s.probability > 1e-5 && s.probability < 0.99 && Number.isFinite(s.score))
    .map((s) => s.score / policyTemp - Math.log(s.probability))
    .sort((a, b) => a - b);
  const logZOrig = logZEst.length > 0 ? logZEst[Math.floor(logZEst.length / 2)] : null;
  const minClean =
    cleanCalls.length > 0
      ? Math.min(...cleanCalls.map((c) => c.score))
      : ordered[ordered.length - 1].score;
  const effScores = ordered.map((item) =>
    item.safeToBan === false ? Math.min(item.score, minClean - 0.45) : item.score
  );
  for (let i = 1; i < effScores.length; i++) {
    if (effScores[i] > effScores[i - 1]) effScores[i] = effScores[i - 1];
  }
  const maxScaled = effScores[0] / policyTemp;
  const exps = effScores.map((s) => Math.exp(Math.max(-20, s / policyTemp - maxScaled)));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;
  const totalChamps = model ? Object.keys(model.champions).length : 156;
  const availCount = Math.max(ordered.length, totalChamps - (unavailable?.size ?? 0));
  let tailExp = 0;
  if (availCount > ordered.length) {
    if (logZOrig !== null) {
      const pTailOrig = Math.max(0.12, Math.min(0.95, 1 - Math.min(0.95, sumOrigProb)));
      const tailAdj = Math.max(
        0.5,
        1 - injectedCount / Math.max(10, availCount - suggestions.length)
      );
      tailExp = pTailOrig * tailAdj * Math.exp(Math.max(-20, Math.min(20, logZOrig - maxScaled)));
      if (tailExp < sumExp * 0.35) tailExp = sumExp * 0.35;
    } else {
      tailExp = sumExp * Math.min(3.0, Math.max(1, availCount - ordered.length) / Math.max(8, ordered.length));
    }
  }
  const totalZ = sumExp + tailExp;
  return ordered.map((item, idx) => ({
    ...item,
    probability: Number(Math.min(0.85, Math.max(0.005, exps[idx] / totalZ)).toFixed(5)),
  }));
}


export interface DraftAuditTurn {
  seq: number;
  label: string;
  type: "ban" | "pick";
  actingTeamId: string;
  actingTeamName: string;
  isOurTurn: boolean;
  actualChampion: string;
  aiTop1: string;
  aiTop3: string[];
  aiTop5: Array<{ champion: string; probability: number }>;
  aiRank: number | null;
  verdict: "exact" | "top3" | "top5" | "pivot";
  ourDraftEdgeAfterPct: number;
  ourWinProbAfterPct: number;
  edgeDeltaPct: number;
}

export interface ProDraftAuditResult {
  totalTurns: number;
  top1Hits: number;
  top3Hits: number;
  top5Hits: number;
  banTop5Hits: number;
  banTurns: number;
  pickTop5Hits: number;
  pickTurns: number;
  hitRateTop5Pct: number;
  finalDraftEdgePct: number;
  finalWinProbPct: number;
  isCausalTrace: boolean;
  historicalRosterLabel: string;
  turns: DraftAuditTurn[];
  turningPoints: DraftAuditTurn[];
}

function resolveHistoricalLineupForTeam(
  game: ShowcaseGame,
  team: TeamDossier,
  fallbackLineup: Record<Role, PlayerProfile>
): Record<Role, PlayerProfile> {
  const candidates: PlayerProfile[] = [
    ...Object.values(team.active_lineup ?? {}),
    ...(team.substitutes ?? []),
    ...(team.former_players ?? []),
  ];
  const out: Record<Role, PlayerProfile> = { ...fallbackLineup };
  for (const entry of game.lineups ?? []) {
    if (entry.team_id !== team.team_id) continue;
    const rl = entry.role as Role;
    if (!ROLES.includes(rl)) continue;
    const matched = candidates.find(
      (p) =>
        (entry.player_id && p.player_id === entry.player_id) ||
        p.player_name.toLowerCase() === entry.player_name.toLowerCase()
    );
    if (matched) {
      out[rl] = matched;
    } else if (out[rl]) {
      out[rl] = {
        ...out[rl],
        player_id: entry.player_id ?? out[rl].player_id,
        player_name: entry.player_name,
      };
    }
  }
  return out;
}

/**
 * Pure causal 20-turn audit of an official pro game against d-Rift's walk-forward engine.
 * When precomputed strictly causal ETL traces (`game.causal_replay`) are present, uses the exact
 * zero-leakage predictions from `OnlineDraftHistory` (strictly `t_train < t_game` with the match's
 * historical 5-player rosters); otherwise falls back to live model replay with historical rosters.
 */
export function auditProDraftReplay(params: {
  game: ShowcaseGame;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  burnedFearless: Set<string>;
  priorSeriesBans: Record<string, string[]>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale: Locale;
}): ProDraftAuditResult {
  const {
    game,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourMapSide,
    ourIsFirstPick,
    burnedFearless,
    priorSeriesBans,
    comfortSlider,
    model,
    locale,
  } = params;

  const histOurLineup = resolveHistoricalLineupForTeam(game, ourTeam, ourLineup);
  const histOppLineup = resolveHistoricalLineupForTeam(game, oppTeam, oppLineup);
  const causalBySeq = new Map<number, { rank: number; prob: number; top5: Array<[string, number]> }>();
  for (const row of game.causal_replay ?? []) {
    if (Array.isArray(row) && row.length >= 4) {
      causalBySeq.set(row[0], { rank: row[1], prob: row[2], top5: row[3] });
    }
  }
  const isCausalTrace = causalBySeq.size >= Math.min(20, game.draft_actions.length) && causalBySeq.size > 0;
  const historicalRosterLabel = ROLES.map((r) => histOurLineup[r]?.player_name).filter(Boolean).join(" · ");

  const fpTeamId = ourIsFirstPick ? ourTeam.team_id : oppTeam.team_id;
  const spTeamId = ourIsFirstPick ? oppTeam.team_id : ourTeam.team_id;
  const schedule = build20TurnSchedule(fpTeamId, spTeamId);

  const ourPicks: string[] = [];
  const oppPicks: string[] = [];
  const ourBans: string[] = [];
  const oppBans: string[] = [];
  const unavailable = new Set<string>(burnedFearless);

  const baselineEdge = computeEloDeconfoundedDraftEdge({
    ourTeam,
    oppTeam,
    ourLineup: histOurLineup,
    oppLineup: histOppLineup,
    ourMapSide,
    ourIsFirstPick,
    ourPicks: [],
    oppPicks: [],
    burnedFearless,
    comfortSlider,
    model,
    locale,
    gameNumber: game.game_number,
  });

  let prevEdgePct = baselineEdge.netDraftEdgePct;
  let prevWinProbPct = Number((baselineEdge.projectedProb * 100).toFixed(1));

  const turns: DraftAuditTurn[] = [];
  let top1Hits = 0;
  let top3Hits = 0;
  let top5Hits = 0;
  let banTop5Hits = 0;
  let banTurns = 0;
  let pickTop5Hits = 0;
  let pickTurns = 0;

  const totalActions = Math.min(20, game.draft_actions.length);
  for (let i = 0; i < totalActions; i++) {
    const da = game.draft_actions[i];
    const schedSlot = schedule[i];
    const isOurTurn = da.team_id === ourTeam.team_id;
    const slot: DraftTurnSlot = {
      ...schedSlot,
      type: da.type,
      teamId: da.team_id,
    };

    const actingTeam = isOurTurn ? ourTeam : oppTeam;
    const waitingTeam = isOurTurn ? oppTeam : ourTeam;
    const actingLineup = isOurTurn ? histOurLineup : histOppLineup;
    const waitingLineup = isOurTurn ? histOppLineup : histOurLineup;
    const actingPicks = isOurTurn ? ourPicks : oppPicks;
    const waitingPicks = isOurTurn ? oppPicks : ourPicks;
    const actingBans = isOurTurn ? ourBans : oppBans;
    const priorBansSet = new Set<string>(priorSeriesBans[actingTeam.team_id] ?? []);

    const causalTurn = causalBySeq.get(da.seq);
    let aiTop1 = "—";
    let aiTop3: string[] = [];
    let aiTop5: Array<{ champion: string; probability: number }> = [];
    let aiRank: number | null = null;

    if (causalTurn && causalTurn.top5.length > 0) {
      aiTop5 = causalTurn.top5.slice(0, 5).map(([champion, probability]) => ({ champion, probability }));
      aiTop1 = aiTop5[0]?.champion ?? "—";
      aiTop3 = aiTop5.slice(0, 3).map((x) => x.champion);
      aiRank = causalTurn.rank > 0 ? causalTurn.rank : null;
    } else {
      const recs = recommendSlotActions({
        slot,
        actingTeam,
        oppTeam: waitingTeam,
        actingLineup,
        oppLineup: waitingLineup,
        actingPicks,
        oppPicks: waitingPicks,
        actingBans,
        priorSeriesBansByActing: priorBansSet,
        priorSeriesBansByOpp: new Set<string>(priorSeriesBans[waitingTeam.team_id] ?? []),
        unavailable,
        comfortSlider,
        model,
        limit: 10,
        locale,
      });
      const matchIdx = recs.findIndex((r) => r.champion === da.champion);
      aiRank = matchIdx >= 0 ? matchIdx + 1 : null;
      aiTop1 = recs[0]?.champion ?? "—";
      aiTop3 = recs.slice(0, 3).map((r) => r.champion);
      aiTop5 = recs.slice(0, 5).map((r) => ({ champion: r.champion, probability: r.probability }));
    }

    const verdict: DraftAuditTurn["verdict"] =
      aiRank === 1
        ? "exact"
        : aiRank !== null && aiRank <= 3
          ? "top3"
          : aiRank !== null && aiRank <= 5
            ? "top5"
            : "pivot";

    if (aiRank === 1) top1Hits++;
    if (aiRank !== null && aiRank <= 3) top3Hits++;
    if (aiRank !== null && aiRank <= 5) top5Hits++;

    if (da.type === "ban") {
      banTurns++;
      if (aiRank !== null && aiRank <= 5) banTop5Hits++;
      if (isOurTurn) ourBans.push(da.champion);
      else oppBans.push(da.champion);
    } else {
      pickTurns++;
      if (aiRank !== null && aiRank <= 5) pickTop5Hits++;
      if (isOurTurn) ourPicks.push(da.champion);
      else oppPicks.push(da.champion);
    }
    unavailable.add(da.champion);

    let nextEdgePct = prevEdgePct;
    let nextWinProbPct = prevWinProbPct;
    let edgeDeltaPct = 0;

    if (da.type === "pick") {
      const edgeAfter = computeEloDeconfoundedDraftEdge({
        ourTeam,
        oppTeam,
        ourLineup: histOurLineup,
        oppLineup: histOppLineup,
        ourMapSide,
        ourIsFirstPick,
        ourPicks,
        oppPicks,
        burnedFearless,
        comfortSlider,
        model,
        locale,
        gameNumber: game.game_number,
      });
      nextEdgePct = edgeAfter.netDraftEdgePct;
      nextWinProbPct = Number((edgeAfter.projectedProb * 100).toFixed(1));
      edgeDeltaPct = Number((nextEdgePct - prevEdgePct).toFixed(2));
      prevEdgePct = nextEdgePct;
      prevWinProbPct = nextWinProbPct;
    }

    turns.push({
      seq: i + 1,
      label: slot.label,
      type: da.type,
      actingTeamId: da.team_id,
      actingTeamName: actingTeam.team_name,
      isOurTurn,
      actualChampion: da.champion,
      aiTop1,
      aiTop3,
      aiTop5,
      aiRank,
      verdict,
      ourDraftEdgeAfterPct: nextEdgePct,
      ourWinProbAfterPct: nextWinProbPct,
      edgeDeltaPct,
    });
  }

  // Pick top 3 highest-impact pick turns (ordered chronologically so the draft story reads cleanly)
  const turningPoints = [...turns]
    .filter((tr) => tr.type === "pick")
    .sort((a, b) => {
      const diff = Math.abs(b.edgeDeltaPct) - Math.abs(a.edgeDeltaPct);
      if (Math.abs(diff) > 0.05) return diff;
      const aPivot = a.verdict === "pivot" ? 1 : 0;
      const bPivot = b.verdict === "pivot" ? 1 : 0;
      return bPivot - aPivot || a.seq - b.seq;
    })
    .slice(0, 3)
    .sort((a, b) => a.seq - b.seq);

  return {
    totalTurns: turns.length,
    top1Hits,
    top3Hits,
    top5Hits,
    banTop5Hits,
    banTurns,
    pickTop5Hits,
    pickTurns,
    hitRateTop5Pct: turns.length > 0 ? Number(((top5Hits / turns.length) * 100).toFixed(1)) : 0,
    finalDraftEdgePct: prevEdgePct,
    finalWinProbPct: prevWinProbPct,
    isCausalTrace,
    historicalRosterLabel,
    turns,
    turningPoints,
  };
}

export type AiOpponentStrategy =
  | "team_dna"
  | "pinch_weakest"
  | "heavy_meta"
  | "target_top"
  | "target_jungle"
  | "target_mid"
  | "target_bot"
  | "target_support";

export type ContextualAiCategory =
  | "combo_breaker"
  | "protect_pick"
  | "comp_defense"
  | "setup_read"
  | "role_pinch"
  | "target_denial"
  | "scenario_focus"
  | "team_habit"
  | "lane_counter"
  | "bot_sup_synergy"
  | "teamfight_combo"
  | "duo_synergy"
  | "comp_balance"
  | "safe_blind"
  | "meta_contest";

export interface ContextualAiMove {
  champion: string;
  role: Role;
  category: ContextualAiCategory;
  categoryLabel: string;
  reason: string;
  twoPlyEdgePct?: number;
}

/**
 * Context-Driven 2-Ply AI Opponent Engine calibrated to Team DNA + Roster Pools + Active Patch Meta:
 *  - Roster-aware open-role inference (`resolveTeamRolesAndFlex`) catches off-role / pocket-flex picks accurately
 *  - Strictly gates Phase-2 bans by `userOpen` roles (never wastes bans on already-locked lanes!)
 *  - Blends real `team_habits` & `coach_dna` so LYON, Gen.G, FlyQuest, etc. draft with distinct team identities
 *  - Confidence-damps small-sample lane counters so 0-game Meta Reaches never steamroll proven starter pools
 *  - Supports structured Coach Sparring Scenarios (`team_dna`, `pinch_weakest`, `heavy_meta`, `target_<role>`)
 *  - Uses 2-ply minimax lookahead via `computeEloDeconfoundedDraftEdge` on picks so AI anticipates user's strongest reply!
 */
export function chooseContextualAiMove(params: {
  slot: DraftTurnSlot;
  aiTeam: TeamDossier;
  userTeam: TeamDossier;
  aiLineup: Record<Role, PlayerProfile>;
  userLineup: Record<Role, PlayerProfile>;
  aiMapSide: MapSide;
  aiIsFirstPick: boolean;
  gameNumber: number;
  aiPicks: string[];
  userPicks: string[];
  aiRoleOverrides?: Partial<Record<string, Role>>;
  userRoleOverrides?: Partial<Record<string, Role>>;
  aiBans: string[];
  userBans: string[];
  burnedFearless: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  aiStrategy?: AiOpponentStrategy;
  variationSeed?: number;
  model: DraftModelBundle;
  locale?: Locale;
}): ContextualAiMove | null {
  const {
    slot,
    aiTeam,
    userTeam,
    aiLineup,
    userLineup,
    aiMapSide,
    aiIsFirstPick,
    gameNumber,
    aiPicks,
    userPicks,
    aiRoleOverrides,
    userRoleOverrides,
    userBans,
    burnedFearless,
    unavailable,
    comfortSlider,
    aiStrategy = "team_dna",
    variationSeed = 0,
    model,
    locale = "en",
  } = params;

  // Roster-aware role resolution (respects team-specific pocket/off-role picks and manual Flex overrides!)
  const aiRoleState = resolveTeamRolesAndFlex(aiPicks, model, aiTeam, aiLineup, locale, aiRoleOverrides);
  const userRoleState = resolveTeamRolesAndFlex(userPicks, model, userTeam, userLineup, locale, userRoleOverrides);
  const aiOpen = aiRoleState.openRoleProbs;
  const userOpen = userRoleState.openRoleProbs;
  const aiResolved = aiRoleState.resolvedPicks;
  const userResolved = userRoleState.resolvedPicks;

  // Real historical team habits & Coach DNA lean from the GRID corpus.
  const aiHabits = model.team_habits?.[aiTeam.team_id];
  const userHabits = model.team_habits?.[userTeam.team_id];
  const coachComfortRate = aiTeam.coach_dna?.player_comfort_pick_rate ?? 0.72;
  const coachMetaRate = aiTeam.coach_dna?.patch_meta_pick_rate ?? 0.31;
  const coachComfortLean = Math.max(
    -0.25,
    Math.min(0.25, ((coachComfortRate - 0.72) - (coachMetaRate - 0.31)) * 1.6)
  );
  const dnaTilt = aiStrategy === "team_dna" ? coachComfortLean : 0;

  // Full 0.15x .. 1.85x Meta <-> Comfort scaling + Strategy calibration
  let aiComfortMul = Math.max(0.15, 0.15 + (comfortSlider / 100) * 1.7 + dnaTilt);
  let aiMetaMul = Math.max(0.15, 1.85 - (comfortSlider / 100) * 1.7 - dnaTilt);
  if (aiStrategy === "heavy_meta") {
    aiMetaMul *= 2.35;
    aiComfortMul *= 0.35;
  }

  // Resolve explicit scenario target role (either direct `target_<role>` or dynamic `pinch_weakest`)
  let scenarioTargetRole: Role | null = null;
  if (aiStrategy.startsWith("target_")) {
    const r = aiStrategy.replace("target_", "") as Role;
    if (ROLES.includes(r) && userOpen[r] >= 0.35) {
      scenarioTargetRole = r;
    }
  } else if (aiStrategy === "pinch_weakest") {
    const openRoles = ROLES.filter((r) => userOpen[r] >= 0.45);
    if (openRoles.length > 0) {
      scenarioTargetRole = openRoles.sort((a, b) => {
        const aSurv = (userLineup[a]?.pool ?? []).filter(
          (p) => isPlanReadyEntry(p) && !unavailable.has(p.champion)
        ).length;
        const bSurv = (userLineup[b]?.pool ?? []).filter(
          (p) => isPlanReadyEntry(p) && !unavailable.has(p.champion)
        ).length;
        return aSurv - bSurv;
      })[0];
    }
  }

  const { synLookup, ctrLookup, allChamps, champNames } = getCachedAiLookups(model);
  const setupLifts = model.setup_lifts ?? {};

  // Live composition profiles for both teams
  const aiComp = evalCompScoreAndDiag(aiPicks, model, locale);
  const userCompNow = evalCompScoreAndDiag(userPicks, model, locale);
  const aiArchCounts: Record<string, number> = {};
  for (const c of aiPicks) {
    const a = model.champions[c]?.archetype;
    if (a) aiArchCounts[a] = (aiArchCounts[a] ?? 0) + 1;
  }

  // Per-role Fearless pinch urgency on user's open roles (standardized >=3g comfort threshold)
  const userPinchUrgency: Record<Role, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };
  for (const r of ROLES) {
    if (userOpen[r] < 0.45) continue;
    const pl = userLineup[r];
    const openComfort = (pl?.pool ?? []).filter((p) => isPlanReadyEntry(p) && !unavailable.has(p.champion)).length;
    let openMeta = 0;
    for (let i = 0; i < allChamps.length; i++) {
      const c = allChamps[i];
      if (!unavailable.has(c.name) && (c.active_role_probs[r] ?? 0) >= 0.35 && c.patch_presence >= 0.16) {
        openMeta++;
      }
    }
    if (openComfort <= 2 && openMeta <= 6) userPinchUrgency[r] = 1.0;
    else if (openComfort <= 3 || openMeta <= 5) userPinchUrgency[r] = 0.55;
  }

  // Helper: detect what champion `cand` is telegraphed by `userBans`
  const getSetupSignal = (cand: string, targetRole: Role): { score: number; byBan: string | null } => {
    let best = 0;
    let byBan: string | null = null;
    for (const ub of userBans) {
      let s = 0;
      const lift = setupLifts[`${ub}|${cand}`] ?? 0;
      if (lift > 0.15) s += lift * 1.15;
      const lc = ctrLookup.get(`${targetRole}|${ub}|${cand}`);
      if (lc && lc.elo_edge >= 0 && (lc.elo_edge >= 0.025 || (lc.avg_gd14 ?? 0) >= 220)) {
        s += 0.95 + Math.max(0, lc.elo_edge * 8);
      }
      if (s > best) {
        best = s;
        byBan = ub;
      }
    }
    return { score: best, byBan };
  };

  const catLabel = (cat: ContextualAiCategory): string => {
    const labels: Record<ContextualAiCategory, string> = {
      combo_breaker: "Combo Breaker",
      protect_pick: "Protect Pick",
      comp_defense: "Comp Defense",
      setup_read: "Ban Read",
      role_pinch: "Role Pinch",
      target_denial: "Roster Denial",
      scenario_focus: "Scenario Focus",
      team_habit: "Team DNA",
      lane_counter: "Lane Counter",
      bot_sup_synergy: "Bot–Sup 2v2",
      teamfight_combo: "5v5 Combo",
      duo_synergy: "2v2 Synergy",
      comp_balance: "Comp Fit",
      safe_blind: "Safe Blind",
      meta_contest: "Meta Priority",
    };
    return labels[cat];
  };

  // Deduplicated & memoized Tactical 2-Ply Board Evaluator (returns both `tactical` & `outcomeEdge`
  // in a single pass, eliminating redundant `computeEloDeconfoundedDraftEdge` + role resolution calls!)
  const synLiftsAi = model.synergy_lifts ?? {};
  type CachedSideState = {
    comp: ReturnType<typeof evalCompScoreAndDiag>;
    roleMap: Partial<Record<Role, string>>;
    pairSynVal: number;
  };
  const aiSideCache = new Map<string, CachedSideState>();
  const userSideCache = new Map<string, CachedSideState>();

  const pairSynOf = (picks: string[]): number => {
    let s = 0;
    for (let i = 0; i < picks.length; i++) {
      for (let j = i + 1; j < picks.length; j++) {
        const a = picks[i];
        const b = picks[j];
        s += synLiftsAi[a < b ? `${a}|${b}` : `${b}|${a}`] ?? 0;
      }
    }
    return Math.max(-2.5, Math.min(3.5, s * 1.1));
  };

  const getCachedSide = (
    cache: Map<string, CachedSideState>,
    picks: string[],
    team: TeamDossier,
    lineup: Record<Role, PlayerProfile>,
    overrides?: Partial<Record<string, Role>>
  ): CachedSideState => {
    const ovKey = overrides
      ? Object.entries(overrides)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}:${v}`)
          .join(",")
      : "";
    const key = `${picks.join("|")}#${ovKey}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const comp = evalCompScoreAndDiag(picks, model, locale);
    const res = resolveTeamRolesAndFlex(picks, model, team, lineup, locale, overrides).resolvedPicks;
    const roleMap: Partial<Record<Role, string>> = {};
    for (const x of res) roleMap[x.primaryRole] = x.champion;
    const val: CachedSideState = { comp, roleMap, pairSynVal: pairSynOf(picks) };
    cache.set(key, val);
    return val;
  };

  const compIntegrity = (
    c: ReturnType<typeof evalCompScoreAndDiag>,
    oppC: ReturnType<typeof evalCompScoreAndDiag>,
    n: number
  ): number => {
    let val = c.score * 6.0;
    if (n >= 4) {
      if (c.adRaw === 0 && c.apRaw === 0 && c.mixRaw === 0) val -= 5.5;
      if (c.trueTanks === 0 && c.maxFront <= 2) val -= n >= 5 ? 6.5 : 3.4;
      if (c.apRaw === 0 && c.mixRaw === 0 && c.adRaw >= (n >= 5 ? 1 : 2)) {
        val -= 3.8 + (oppC.trueTanks >= 2 ? 1.5 : 0);
      }
      if (c.adRaw === 0 && c.mixRaw === 0 && c.apRaw >= (n >= 5 ? 1 : 2)) {
        val -= 3.8 + (oppC.trueTanks >= 2 ? 1.5 : 0);
      }
      if (c.waveclear <= 4) val -= 1.4;
      if (oppC.trueTanks >= 2 && c.tankShred <= 4) val -= 1.2;
    }
    return val;
  };

  const evaluateTacticalBoardDelta = (
    curAiPicks: string[],
    curUserPicks: string[]
  ): { tactical: number; outcomeEdge: number } => {
    const outcomeEdge = computeEloDeconfoundedDraftEdge({
      ourTeam: aiTeam,
      oppTeam: userTeam,
      ourLineup: aiLineup,
      oppLineup: userLineup,
      ourMapSide: aiMapSide,
      ourIsFirstPick: aiIsFirstPick,
      gameNumber,
      ourPicks: curAiPicks,
      oppPicks: curUserPicks,
      ourRoleOverrides: aiRoleOverrides,
      oppRoleOverrides: userRoleOverrides,
      burnedFearless,
      comfortSlider,
      model,
      locale,
    }).coachRule.netEdgePct;

    const aiSide = getCachedSide(aiSideCache, curAiPicks, aiTeam, aiLineup, aiRoleOverrides);
    const usSide = getCachedSide(userSideCache, curUserPicks, userTeam, userLineup, userRoleOverrides);

    const structDelta =
      compIntegrity(aiSide.comp, usSide.comp, curAiPicks.length) -
      compIntegrity(usSide.comp, aiSide.comp, curUserPicks.length);

    const synDelta = aiSide.pairSynVal - usSide.pairSynVal;

    const aiSynNow = evaluateCompSynergySide(curAiPicks, curUserPicks, model, locale, aiSide.roleMap);
    const usSynNow = evaluateCompSynergySide(curUserPicks, curAiPicks, model, locale, usSide.roleMap);
    const deepSynDelta = (aiSynNow.score - usSynNow.score) * 0.55;

    let laneCtrDelta = 0;
    for (const r of ROLES) {
      const aPick = aiSide.roleMap[r];
      const uPick = usSide.roleMap[r];
      if (!aPick || !uPick) continue;
      const lc = ctrLookup.get(`${r}|${aPick}|${uPick}`);
      if (lc && lc.games >= 4) {
        const conf = Math.min(1, lc.games / 10);
        laneCtrDelta += (lc.elo_edge * 18 + (lc.avg_gd14 ?? 0) / 350) * conf;
      }
    }

    return {
      tactical:
        outcomeEdge +
        structDelta +
        synDelta +
        deepSynDelta +
        Math.max(-4.5, Math.min(4.5, laneCtrDelta)),
      outcomeEdge,
    };
  };

  // ==================== 1. CONTEXT-DRIVEN AI BAN TURN ====================
  if (slot.type === "ban") {
    const aiActsNextPick = slot.seq === 5 || slot.seq === 6 || slot.seq === 15 || slot.seq === 16;

    // Precompute AI's own open-role proven/top-comfort & protected champions to prevent self-bans!
    const aiProtectedOpen = new Set<string>(
      getActiveProtects(aiTeam, aiLineup)
        .filter((p) => (aiOpen[p.role] ?? 0) >= 0.4)
        .map((p) => p.champion)
    );
    const aiTopComfortOpen = new Set<string>();
    const aiProvenComfortOpen = new Set<string>();
    for (const r of ROLES) {
      if ((aiOpen[r] ?? 0) < 0.4) continue;
      const goodPool = (aiLineup[r]?.pool ?? []).filter(
        (p) => isPlanPick(p, 2, 0.45) && !unavailable.has(p.champion)
      );
      goodPool.slice(0, 3).forEach((p) => aiTopComfortOpen.add(p.champion));
      for (const p of aiLineup[r]?.pool ?? []) {
        if ((isPlanPick(p, 3, 0.48)) || (p.games >= 2 && p.hot_streak && p.raw_wr >= 0.5)) {
          aiProvenComfortOpen.add(p.champion);
        }
      }
    }

    type BanCand = {
      champion: string;
      role: Role;
      score: number;
      isSelfBanRisk: boolean;
      category: ContextualAiCategory;
      reason: string;
    };

    const userLockedPrimaryRoles = new Set<Role>(
      userResolved
        .filter((r) => r.confidence >= 0.6)
        .map((r) => r.primaryRole)
    );
    const prelim: BanCand[] = [];
    for (const cn of Object.keys(model.champions)) {
      if (unavailable.has(cn)) continue;
      const cm = model.champions[cn];

      // HARD OPEN-ROLE GATE: Never waste a Phase-2 ban on a single-role champion whose dominant role
      // (>=70% global pro share, e.g. Orianna MID) is ALREADY locked by the user!
      if (slot.phase === 2) {
        const domRole = [...ROLES].sort(
          (a, b) => (cm.role_probs[b] ?? 0) - (cm.role_probs[a] ?? 0)
        )[0];
        if ((cm.role_probs[domRole] ?? 0) >= 0.7 && userLockedPrimaryRoles.has(domRole)) {
          continue;
        }
      }

      const userRoleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * userOpen[r], 0);
      // HARD OPEN-ROLE GATE: Never waste a Phase-2 ban on a lane the user already locked!
      if (slot.phase === 2 && userRoleFit < 0.24) continue;
      if (userRoleFit < 0.08) continue;

      const targetRole = [...ROLES].sort(
        (a, b) => (cm.role_probs[b] ?? 0) * userOpen[b] - (cm.role_probs[a] ?? 0) * userOpen[a]
      )[0];

      // A. Live 2v2 & 5v5 Combo Breaker (gated on active meta >=5% OR user starter games >=2!)
      const userStarterGamesHere = userLineup?.[targetRole]?.pool?.find((p) => p.champion === cn)?.games ?? 0;
      const isActiveOrUserChamp = cm.patch_presence >= 0.05 || userStarterGamesHere >= 2;
      let comboScore = 0;
      let comboPartner = "";
      let comboLift = 0;
      if (isActiveOrUserChamp) {
        for (const up of userPicks) {
          const sp = synLookup.get(`${cn}|${up}`);
          if (sp && sp.games >= 4 && (sp.lift >= 1.45 || sp.elo_edge >= 0.03)) {
            const val = (sp.lift - 1.0) * 2.1 + Math.max(0, sp.elo_edge * 18);
            if (val > comboScore) {
              comboScore = val;
              comboPartner = up;
              comboLift = sp.lift;
            }
          }
        }
      }
      if (userPicks.includes("Xayah") && cn === "Rakan" && userOpen.support >= 0.45) {
        comboScore = Math.max(comboScore, 2.35);
        comboPartner = "Xayah";
        comboLift = Math.max(comboLift, 2.2);
      } else if (userPicks.includes("Orianna") && BALL_DELIVERY_PARTNERS.has(cn) && userRoleFit >= 0.45 && isActiveOrUserChamp) {
        comboScore = Math.max(comboScore, 1.55);
        comboPartner = comboPartner || "Orianna";
        comboLift = Math.max(comboLift, 1.7);
      } else if (userPicks.includes("Lucian") && LUCIAN_ENABLERS.has(cn) && userOpen.support >= 0.45 && isActiveOrUserChamp) {
        comboScore = Math.max(comboScore, 1.65);
        comboPartner = comboPartner || "Lucian";
        comboLift = Math.max(comboLift, 1.8);
      } else if (userPicks.includes("Kalista") && ENGAGE_TANK_SUPS.has(cn) && userOpen.support >= 0.45 && isActiveOrUserChamp) {
        comboScore = Math.max(comboScore, 1.5);
        comboPartner = comboPartner || "Kalista";
        comboLift = Math.max(comboLift, 1.7);
      }

      // B. Protect AI's Own Locked Picks (cuts hard Δ₂ lane counters in User's STILL-OPEN lanes!)
      let protectScore = 0;
      let protectedAlly = "";
      let protectEdge = 0;
      let protectGd14: number | null = null;
      if (isActiveOrUserChamp) {
        for (const aRes of aiResolved) {
          if (userOpen[aRes.primaryRole] < 0.42) continue;
          if ((cm.role_probs[aRes.primaryRole] ?? 0) < 0.2) continue;
          const lc = ctrLookup.get(`${aRes.primaryRole}|${cn}|${aRes.champion}`);
          if (lc && lc.games >= 4 && lc.elo_edge >= 0 && (lc.avg_gd14 ?? 0) > -250 && (lc.elo_edge >= 0.015 || (lc.avg_gd14 ?? 0) >= 180)) {
            const val = Math.max(0, lc.elo_edge * 34) + Math.max(0, (lc.avg_gd14 ?? 0) / 220);
            if (val > protectScore) {
              protectScore = val;
              protectedAlly = aRes.champion;
              protectEdge = lc.elo_edge;
              protectGd14 = lc.avg_gd14;
            }
          }
        }
      }

      // C. Comp-Archetype Defense & Phase-2 Comp Deny (cut enemy's missing AP/AD/Tank glue!)
      let compDefScore = 0;
      let compDefNote = "";
      if (slot.phase === 2 && aiPicks.length >= 3) {
        const userNeedsApCarry =
          userPicks.length >= 3 &&
          userCompNow.adRaw >= 2 &&
          userCompNow.apRaw === 0 &&
          userCompNow.mixRaw === 0;
        const userNeedsAdCarry =
          userPicks.length >= 3 &&
          userCompNow.apRaw >= 2 &&
          userCompNow.adRaw === 0 &&
          userCompNow.mixRaw === 0;
        const userNeedsTank =
          userPicks.length >= 3 &&
          userCompNow.trueTanks === 0 &&
          userCompNow.maxFront <= 2;

        if (userNeedsApCarry && cm.damage === "AP" && targetRole !== "support" && isActiveOrUserChamp) {
          compDefScore = 1.65;
          compDefNote = "Phase-2 Comp Deny — traps your 3-AD core without AP threat";
        } else if (userNeedsAdCarry && cm.damage === "AD" && targetRole !== "support" && isActiveOrUserChamp) {
          compDefScore = 1.55;
          compDefNote = "Phase-2 Comp Deny — traps your AP-heavy core without AD carry DPS";
        } else if (userNeedsTank && isTruePrimaryTank(cm) && isActiveOrUserChamp) {
          compDefScore = 1.45;
          compDefNote = "Phase-2 Comp Deny — pinches remaining primary tank frontline";
        } else if ((aiArchCounts.poke_siege ?? 0) >= 1 && aiComp.front <= 2 && cm.engage >= 2) {
          compDefScore = 1.15 * cm.engage * 0.5;
          compDefNote = "cuts hard-engage threat against our poke/backline";
        } else if (((aiArchCounts.dive ?? 0) >= 2 || aiComp.eng >= 5) && cm.peel >= 2) {
          compDefScore = 1.15 * cm.peel * 0.5;
          compDefNote = "removes anti-dive peel threatening our engage plan";
        } else if (aiComp.front >= 4 && (cm.scaling >= 2 || cm.damage === "MIX") && cm.patch_presence >= 0.15) {
          compDefScore = 0.85;
          compDefNote = "denies late-game front-to-back shredder";
        }
      }

      // D. React to User's Live Bans (Setup-Ban Read!)
      const setupSig = getSetupSignal(cn, targetRole);
      const setupScore = Math.min(2.4, setupSig.score * 0.95) * (0.4 + 0.6 * userRoleFit);

      // E. Strictly Role-Scoped, WR-Calibrated User Roster Threat + Fearless Role Pinch
      const userEval = evalRoleScopedRosterFit({
        champion: cn,
        targetRole,
        roleProbs: cm.role_probs,
        openRoleProbs: userOpen,
        lineup: userLineup,
        patchPresence: cm.patch_presence,
        comfortSlider,
        locale,
        isBanContext: true,
      });
      const pinchMult = 1.0 + userPinchUrgency[targetRole] * 0.65;
      const rosterThreat =
        aiComfortMul *
        Math.max(0, userEval.qualityComfort * 2.35 + (userEval.hot ? 0.65 : 0)) *
        pinchMult *
        (0.35 + 0.65 * userRoleFit);

      // F. Live Patch Meta Pressure
      const metaThreat =
        aiMetaMul *
        (cm.patch_presence * 2.0 + cm.patch_ban_rate * 1.1 + Math.max(0, cm.elo_adj_edge) * 3.0) *
        (0.3 + 0.7 * userRoleFit);

      // F2. Team-Specific Historical Ban Habits
      const rawAiBanHabit =
        slot.phase === 1
          ? (aiHabits?.p1_bans?.[cn] ?? 0) * 1.85 + (userHabits?.bans_against?.[cn] ?? 0) * 0.95
          : (aiHabits?.p2_bans?.[cn] ?? 0) * 1.4;
      const habitScale = aiStrategy === "team_dna" ? 1.0 : aiStrategy === "heavy_meta" ? 0.15 : 0.65;
      const teamHabitBanScore = Math.min(2.1, rawAiBanHabit * habitScale) * (0.4 + 0.6 * userRoleFit);

      // F3. Structured Scenario Target Focus
      let scenarioBanScore = 0;
      let scenarioOffRoleDamp = 1.0;
      const isScenarioMatch = Boolean(
        scenarioTargetRole &&
          ((cm.active_role_probs[scenarioTargetRole] ?? 0) >= 0.25 ||
            (userLineup[scenarioTargetRole]?.pool?.find((p) => p.champion === cn)?.games ?? 0) >= 2)
      );
      if (scenarioTargetRole) {
        const targetStarter = userLineup[scenarioTargetRole];
        const targetPoolHit = targetStarter?.pool?.find((p) => p.champion === cn);
        if (isScenarioMatch) {
          const poolWeight = targetPoolHit
            ? Math.min(1.6, 0.55 + targetPoolHit.games * 0.14 + (targetPoolHit.raw_wr >= 0.55 ? 0.35 : 0))
            : Math.min(1.0, cm.patch_presence * 1.15);
          scenarioBanScore = 2.85 + poolWeight * 1.45;
        } else {
          scenarioOffRoleDamp = 0.58;
        }
      }

      // G. Strict Own-Comfort Self-Ban Protection (FP B1–B3, SP B1–B3 & P2 B4–B5!)
      const aiRoleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * aiOpen[r], 0);
      const aiBestRole = [...ROLES].sort(
        (a, b) => (cm.role_probs[b] ?? 0) * aiOpen[b] - (cm.role_probs[a] ?? 0) * aiOpen[a]
      )[0];
      const aiSelfEval = evalRoleScopedRosterFit({
        champion: cn,
        targetRole: aiBestRole,
        roleProbs: cm.role_probs,
        openRoleProbs: aiOpen,
        lineup: aiLineup,
        patchPresence: cm.patch_presence,
        comfortSlider,
        locale,
        isBanContext: false,
      });

      const isExplicitOwnOpenComfort =
        aiProtectedOpen.has(cn) || aiTopComfortOpen.has(cn) || aiProvenComfortOpen.has(cn);
      const isOwnTopOrProtected =
        isExplicitOwnOpenComfort ||
        (aiRoleFit >= 0.35 && aiSelfEval.games >= 3 && aiSelfEval.rawWr >= 0.48) ||
        (aiRoleFit >= 0.4 && aiSelfEval.qualityComfort >= 0.3);

      let selfProtectPenalty = 0;
      let isSelfBanRisk = false;
      const oppWayStronger =
        userEval.games >= 5 &&
        userEval.rawWr >= 0.62 &&
        userEval.qualityComfort > aiSelfEval.qualityComfort + 0.7;

      if (isOwnTopOrProtected && (isExplicitOwnOpenComfort || aiRoleFit >= 0.2)) {
        if (slot.phase === 1 && aiIsFirstPick) {
          // AI holds FP1: NEVER casually ban our own open comfort/protected picks!
          if (!oppWayStronger) {
            selfProtectPenalty = aiProtectedOpen.has(cn) || aiTopComfortOpen.has(cn) ? 5.8 : 4.8;
            isSelfBanRisk = true;
          } else {
            selfProtectPenalty = 2.6;
          }
        } else if (slot.phase === 1 && !aiIsFirstPick) {
          // AI is SP (user gets FP1): still protect AI's own comfort unless User is decisively stronger on a true FP1 OP!
          const userFp1Danger =
            oppWayStronger ||
            (!aiTopComfortOpen.has(cn) &&
              !aiProtectedOpen.has(cn) &&
              cm.patch_fp1_rate >= 0.16 &&
              userEval.games >= 4 &&
              userEval.rawWr >= 0.6);
          if (!userFp1Danger) {
            selfProtectPenalty = aiProtectedOpen.has(cn) || aiTopComfortOpen.has(cn) ? 5.2 : 4.4;
            isSelfBanRisk = true;
          } else {
            selfProtectPenalty = 2.2;
          }
        } else if (slot.phase === 2) {
          // Phase-2 B4–B5: heavily protect AI's own STILL-OPEN comfort picks unless user's threat is decisively stronger!
          if (!oppWayStronger) {
            selfProtectPenalty = aiActsNextPick ? 5.8 : 4.8;
            isSelfBanRisk = true;
          } else {
            selfProtectPenalty = 2.6;
          }
        }
        // Keep explicit coach role-pinch sparring scenarios functional when targeting a specific lane
        if (isScenarioMatch) {
          selfProtectPenalty *= 0.35;
          isSelfBanRisk = false;
        }
      }

      const rawScore =
        (comboScore +
          protectScore +
          compDefScore +
          setupScore +
          rosterThreat +
          metaThreat +
          teamHabitBanScore) *
          scenarioOffRoleDamp +
        scenarioBanScore +
        userEval.stalePatchPenalty * 0.5 -
        selfProtectPenalty;

      // Determine the single clearest live-context explanation
      let category: ContextualAiCategory = "meta_contest";
      let reason = `${targetRole.toUpperCase()} open — high patch priority (${presenceLabel(cm.patch_presence, [aiTeam, userTeam])})`;

      const drivers: Array<[number, ContextualAiCategory, string]> = [
        [
          scenarioBanScore * 1.08,
          "scenario_focus",
          scenarioTargetRole
            ? `Scenario focus: pinching ${userLineup[scenarioTargetRole]?.player_name ?? scenarioTargetRole.toUpperCase()}'s ${scenarioTargetRole.toUpperCase()} pool`
            : reason,
        ],
        [
          comboScore,
          "combo_breaker",
          `Breaks your live ${comboPartner} + ${cn} combo (${comboLift.toFixed(1)}× synergy, ${targetRole.toUpperCase()} open)`,
        ],
        [
          protectScore,
          "protect_pick",
          `Protects ${possessive(aiTeam.team_name)} locked ${protectedAlly} (+${(protectEdge * 100).toFixed(1)}% Δ₂${protectGd14 && protectGd14 >= 150 ? `, +${protectGd14}g @14m` : ""})`,
        ],
        [compDefScore, "comp_defense", `${targetRole.toUpperCase()} open — ${compDefNote}`],
        [
          setupScore,
          "setup_read",
          `Reacts to your ${setupSig.byBan} ban setup (${targetRole.toUpperCase()} open)`,
        ],
        [
          userPinchUrgency[targetRole] >= 0.55 ? rosterThreat * 1.05 : 0,
          "role_pinch",
          `Pinches your open ${targetRole.toUpperCase()} pool${userEval.player && userEval.games > 0 ? ` (${userEval.player} ${userEval.games} ${userEval.games === 1 ? "game" : "games"})` : ""}`,
        ],
        [
          rosterThreat,
          "target_denial",
          userEval.player && userEval.games > 0
            ? `Denies ${possessive(userEval.player)} open ${targetRole.toUpperCase()} threat (${userEval.games} ${userEval.games === 1 ? "game" : "games"}, ${Math.round(userEval.rawWr * 100)}% WR)`
            : reason,
        ],
        [
          teamHabitBanScore >= 0.85 ? teamHabitBanScore * 1.1 : 0,
          "team_habit",
          `${aiTeam.team_name} recurring draft ban habit (${targetRole.toUpperCase()} open)`,
        ],
      ];

      drivers.sort((a, b) => b[0] - a[0]);
      if (drivers[0][0] >= 0.9) {
        category = drivers[0][1];
        reason = drivers[0][2];
      }

      prelim.push({
        champion: cn,
        role: targetRole,
        score: rawScore,
        isSelfBanRisk,
        category,
        reason,
      });
    }

    if (prelim.length === 0) return null;
    prelim.sort((a, b) => b.score - a.score);

    // Counterfactual refinement on Top-8 ban candidates (prefer non-self-ban candidates when available!)
    const nonSelf = prelim.filter((c) => !c.isSelfBanRisk);
    const topK = (nonSelf.length >= 3 ? nonSelf : prelim).slice(0, 8);
    const baseTacticalNow = evaluateTacticalBoardDelta(aiPicks, userPicks).tactical;
    const scoredBans = topK.map((c) => {
      let edgeDropIfAllowed = 0;
      if (userPicks.length < 5) {
        const edgeIfUserGets = evaluateTacticalBoardDelta(aiPicks, [...userPicks, c.champion]).tactical;
        edgeDropIfAllowed = Math.max(0, baseTacticalNow - edgeIfUserGets);
      }
      return { c, total: c.score + Math.min(2.6, edgeDropIfAllowed * 0.35) };
    });
    scoredBans.sort((a, b) => b.total - a.total);
    let bestBan = scoredBans[0].c;
    if (
      variationSeed > 0 &&
      slot.phase === 1 &&
      scoredBans.length >= 2 &&
      scoredBans[0].total - scoredBans[1].total <= 0.65 &&
      mulberry32((variationSeed * 2654435761 + slot.seq * 1013904223) >>> 0)() < 0.5
    ) {
      bestBan = scoredBans[1].c;
    }

    return {
      champion: bestBan.champion,
      role: bestBan.role,
      category: bestBan.category,
      categoryLabel: catLabel(bestBan.category),
      reason: bestBan.reason,
    };
  }

  // ==================== 2. CONTEXT-DRIVEN 2-PLY MINIMAX AI PICK TURN ====================
  type PickCand = {
    champion: string;
    role: Role;
    baseScore: number;
    category: ContextualAiCategory;
    reason: string;
  };

  const userMobilityCount = userPicks.filter((c) => HIGH_MOBILITY_THREATS_WEB.has(c)).length;
  const aiLockedByRole: Partial<Record<Role, string>> = {};
  for (const r of aiResolved) aiLockedByRole[r.primaryRole] = r.champion;
  const openFrontRolesAi = ROLES.filter(
    (r) => (aiOpen[r] ?? 0) >= 0.35 && (r === "top" || r === "jungle" || r === "support")
  );
  const aiHighEconCount = aiPicks.filter((c) => HIGH_ECON_CARRIES.has(c)).length;

  const pickCands: PickCand[] = [];
  for (const cn of champNames) {
    if (unavailable.has(cn)) continue;
    const cm = model.champions[cn];
    const aiRoleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * aiOpen[r], 0);
    // Allow genuine 3+g >=50% WR starter pocket picks in an open role
    const openPocketRole = ROLES.find((r) => {
      if (aiOpen[r] < 0.45) return false;
      const pe = aiLineup?.[r]?.pool?.find((p) => p.champion === cn);
      return Boolean(pe && isPlanPick(pe, 3, 0.5));
    });
    // Strict open-role filter: AI never drafts unproven off-role picks!
    if (aiRoleFit < 0.3 && !openPocketRole) continue;

    const targetRole =
      aiRoleFit < 0.3 && openPocketRole
        ? openPocketRole
        : [...ROLES].sort(
            (a, b) => (cm.role_probs[b] ?? 0) * aiOpen[b] - (cm.role_probs[a] ?? 0) * aiOpen[a]
          )[0];

    // Closed-role hard gate: NEVER pick into a role with open probability < 0.20, AND on late picks (aiPicks >= 3)
    // never pick a champion that displaces an already-locked ally into an off-role (<12% global share, e.g. SP5 Rumble forcing SP4 Ornn into Jungle!)
    if ((aiOpen[targetRole] ?? 0) < 0.2) continue;
    if (aiPicks.length >= 3) {
      const nextResolvedCheck = resolveTeamRolesAndFlex(
        [...aiPicks, cn],
        model,
        aiTeam,
        aiLineup,
        locale,
        aiRoleOverrides
      ).resolvedPicks;
      const causesOffRoleDisplacement = nextResolvedCheck.some((rp) => {
        const rpCm = model.champions[rp.champion];
        const rpProb = rpCm?.role_probs[rp.primaryRole] ?? 0;
        const rpGames = aiLineup[rp.primaryRole]?.pool?.find((p) => p.champion === rp.champion)?.games ?? 0;
        return rpProb < 0.12 && rpGames < 3;
      });
      if (causesOffRoleDisplacement) continue;
    }

    const effectiveAiRoleFit = openPocketRole ? Math.max(aiRoleFit, 0.55) : aiRoleFit;

    // A. Strictly Role-Scoped, WR-Calibrated, Stale-Patch-Gated AI Roster Comfort!
    const aiEval = evalRoleScopedRosterFit({
      champion: cn,
      targetRole,
      roleProbs: cm.role_probs,
      openRoleProbs: aiOpen,
      lineup: aiLineup,
      patchPresence: cm.patch_presence,
      comfortSlider,
      locale,
      isBanContext: false,
    });

    // 0-pro-game floor: never draft unplayed pro champions (e.g. Nunu & Willump) when starter has 0 games!
    if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && aiEval.games === 0) continue;

    const fringeReachPenalty =
      cm.patch_presence < 0.025 && cm.pro_picks < 40 && aiEval.games === 0 ? -1.8 : 0;
    const reachPenalty = aiEval.isMetaReach
      ? (aiStrategy === "heavy_meta" ? -0.35 : -1.15) * aiComfortMul
      : 0;
    const rosterScore =
      aiComfortMul * (aiEval.qualityComfort * 2.55 + (aiEval.hot ? 0.6 : 0)) +
      aiEval.stalePatchPenalty +
      reachPenalty +
      fringeReachPenalty;

    // B. Live 2v2 Synergy with AI's ALREADY-PICKED Champions
    // Sample-size damped & log-bounded so tiny 5g 10x pairs never override proven starter pools!
    let synScore = 0;
    let bestAlly = "";
    let bestLift = 0;
    let bestSynEdge = 0;
    for (const ally of aiPicks) {
      const sp = synLookup.get(`${cn}|${ally}`);
      if (sp && sp.games >= 4 && (sp.lift >= 1.35 || sp.elo_edge >= 0.02)) {
        const sampleConf = Math.min(1, sp.games / 12);
        const liftTerm = Math.min(2.1, Math.log(Math.max(1, sp.lift)) * 1.35);
        const edgeTerm = Math.min(1.8, Math.max(0, sp.elo_edge * 16));
        const rawSyn = (liftTerm + edgeTerm) * sampleConf;
        const val = aiEval.isMetaReach ? rawSyn * 0.45 : rawSyn;
        if (val > synScore) {
          synScore = val;
          bestAlly = ally;
          bestLift = sp.lift;
          bestSynEdge = sp.elo_edge;
        }
      }
    }

    // C. Live Lane Counter vs User's Shown Same-Role Laner (or Blind Safety when hidden!)
    const userSameRole = userResolved.find(
      (x) => x.primaryRole === targetRole && x.confidence >= 0.68
    );
    let counterScore = 0;
    let counterTarget = "";
    let counterEdge = 0;
    let counterGd14: number | null = null;
    let blindScore = 0;

    if (userSameRole) {
      const lc = ctrLookup.get(`${targetRole}|${cn}|${userSameRole.champion}`);
      if (lc && lc.games >= 4) {
        const sampleConf = Math.min(1, lc.games / 10);
        const rawCtr = (lc.elo_edge * 22 + (lc.avg_gd14 ?? 0) / 300) * sampleConf;
        const boundedCtr = Math.max(-2.4, Math.min(3.2, rawCtr));
        counterScore = aiEval.isMetaReach ? boundedCtr * 0.45 : boundedCtr;
        if (lc.elo_edge >= 0 && (lc.elo_edge >= 0.015 || (lc.avg_gd14 ?? 0) >= 180)) {
          counterTarget = userSameRole.champion;
          counterEdge = lc.elo_edge;
          counterGd14 = lc.avg_gd14;
        }
      }
    } else if (slot.phase === 1) {
      if (cm.blind_safety >= 0.7) blindScore = 0.75;
      else if (cm.blind_safety < 0.48) blindScore = -0.85;
      const flexRolesCount = ROLES.filter((r) => (cm.role_probs[r] ?? 0) >= 0.22).length;
      if (flexRolesCount >= 2) blindScore += 0.28;
    }

    // D. Multi-Objective Comp Integrity Guard (true primary tank >=3, tightened tanklessCritical, AD/AP, 0-carry!)
    let hardCompScore = 0;
    let softCompScore = 0;
    let compNote = "";
    const isFrontRoleAi = targetRole === "top" || targetRole === "jungle" || targetRole === "support";
    const isCarryRoleAi = targetRole !== "support";
    const isTankCand = isTruePrimaryTank(cm);
    const wcCand = cm.waveclear ?? cm.range_poke;
    const shredCand = cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    const ccCand = cm.lockdown_cc ?? cm.engage;

    if (aiPicks.length >= 2) {
      const zeroCarryDanger =
        aiPicks.length >= 3 && aiComp.adRaw === 0 && aiComp.apRaw === 0 && aiComp.mixRaw === 0;
      const needsApAi =
        isCarryRoleAi &&
        (aiComp.ad >= 3 || (aiPicks.length >= 3 && aiComp.apRaw === 0 && aiComp.mixRaw === 0 && aiComp.adRaw >= 1));
      const needsAdAi =
        isCarryRoleAi &&
        (aiComp.ap >= 3 || (aiPicks.length >= 3 && aiComp.adRaw === 0 && aiComp.mixRaw === 0 && aiComp.apRaw >= 1));

      if (zeroCarryDanger && isCarryRoleAi) {
        if (cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX") {
          hardCompScore += 2.6;
          compNote = "adds needed primary carry DPS";
        } else {
          hardCompScore -= 3.2;
        }
      } else if (needsApAi) {
        if (cm.damage === "AP") {
          hardCompScore += 2.3 + (userCompNow.trueTanks >= 2 ? 0.7 : 0);
          compNote = "fixes AP damage balance";
        } else if (cm.damage === "AD") {
          hardCompScore -= 3.0 + (userCompNow.trueTanks >= 2 ? 0.8 : 0);
        }
      } else if (needsAdAi) {
        if (cm.damage === "AD") {
          hardCompScore += 2.3 + (userCompNow.trueTanks >= 2 ? 0.7 : 0);
          compNote = "fixes AD damage balance";
        } else if (cm.damage === "AP") {
          hardCompScore -= 2.8;
        }
      }

      // Zero-ADC Double-AP Bot Guard: prevent AI from drafting mage bot (e.g. Ziggs) alongside an AP Mid
      // with 0 AD carries into a frontline unless team already holds a primary AD carry in Top/Jungle!
      if (
        targetRole === "bot" &&
        cm.damage === "AP" &&
        aiComp.apRaw >= 1 &&
        aiComp.adRaw === 0 &&
        (userCompNow.trueTanks >= 1 || aiPicks.length >= 2)
      ) {
        hardCompScore -= 1.85;
      }

      // Tightened tanklessCritical: triggers whenever 0 true primary tanks (frontline >= 3) & maxFront <= 2!
      // Closes the 2-bruiser bypass (e.g. Rumble+Wukong or Renekton+Nocturne) and excludes Rakan (frontline=1)!
      const tanklessCritical =
        aiComp.trueTanks === 0 &&
        aiComp.maxFront <= 2 &&
        openFrontRolesAi.length > 0 &&
        (aiPicks.length >= 3 || (aiPicks.length >= 2 && aiComp.maxFront <= 1));
      if (isFrontRoleAi && tanklessCritical) {
        const lastFrontChance = aiPicks.length >= 4 || openFrontRolesAi.length === 1;
        if (isTankCand) {
          hardCompScore += aiPicks.length >= 4 ? 5.2 : lastFrontChance ? 4.2 : aiPicks.length >= 3 ? 2.4 : 1.15;
          compNote = compNote
            ? `${compNote} + adds true tank frontline`
            : "adds needed tank frontline & engage";
        } else if (cm.frontline === 2) {
          hardCompScore += lastFrontChance ? -1.4 : 0.35;
        } else if (cm.frontline === 1) {
          hardCompScore -= aiPicks.length >= 4 ? 3.8 : lastFrontChance ? 2.6 : aiPicks.length >= 3 ? 1.3 : 0.5;
        } else {
          hardCompScore -= aiPicks.length >= 4 ? 5.5 : lastFrontChance ? 3.8 : aiPicks.length >= 3 ? 1.6 : 0.45;
        }
      } else if (isFrontRoleAi && aiPicks.length >= 3 && aiComp.trueTanks === 0 && isTankCand) {
        softCompScore += 1.2;
        compNote = compNote ? `${compNote} + reinforces frontline` : "reinforces frontline for 5v5";
      }

      // Enemy Damage-Skew Armor/MR Countering (punish Full-AD with armor tanks/scaling, Full-AP with MR frontlines!)
      const userHeavyAd = userCompNow.adRaw >= 3 && userCompNow.apRaw === 0 && userCompNow.mixRaw === 0;
      const userHeavyAp = userCompNow.apRaw >= 3 && userCompNow.adRaw === 0 && userCompNow.mixRaw === 0;
      const reactReachScale = aiEval.isMetaReach ? 0.55 : 1.0;
      if (userHeavyAd && isFrontRoleAi) {
        if (cn === "Malphite" || cn === "Rammus") {
          hardCompScore += 2.6 * reactReachScale;
          compNote = compNote ? `${compNote} + armor punisher vs Full-AD` : "punishes Full-AD comp with armor scaling";
        } else if (cn === "K'Sante" || cn === "Ornn" || cn === "Poppy" || cn === "Braum") {
          hardCompScore += 2.15 * reactReachScale;
          compNote = compNote ? `${compNote} + armor tank vs Full-AD` : "punishes Full-AD comp with armor-scaling tank";
        } else if (isTankCand) {
          hardCompScore += 1.45 * reactReachScale;
          compNote = compNote ? `${compNote} + armor tank vs Full-AD` : "punishes Full-AD comp with armor frontline";
        } else if (cm.frontline <= 1 && aiPicks.length >= 3) {
          hardCompScore -= 1.25;
        }
      } else if (userHeavyAp && (isFrontRoleAi || targetRole === "mid")) {
        if (cn === "Galio") {
          hardCompScore += 2.6 * reactReachScale;
          compNote = compNote ? `${compNote} + anti-AP MR shield` : "punishes Full-AP comp with anti-magic Galio";
        } else if (cn === "Dr. Mundo" || cn === "Mordekaiser" || cn === "Maokai" || cn === "K'Sante" || cn === "Cho'Gath") {
          hardCompScore += 1.95 * reactReachScale;
          compNote = compNote ? `${compNote} + MR frontline vs Full-AP` : "punishes Full-AP comp with MR/sustain frontline";
        } else if (isTankCand) {
          hardCompScore += 1.2 * reactReachScale;
          compNote = compNote ? `${compNote} + MR frontline vs Full-AP` : "punishes Full-AP comp with MR frontline";
        }
      }

      // Anti-Dive Peel Reaction for AI Opponent (protect immobile carries vs heavy engage!)
      const aiHasImmobileCarry = aiPicks.some(
        (c) => HYPER_CARRY_BOTS.has(c) || c === "Varus" || c === "Viktor" || c === "Orianna" || c === "Syndra" || c === "Ryze"
      );
      if (aiHasImmobileCarry && userCompNow.eng >= 8 && targetRole === "support") {
        if (PEEL_WARDEN_SUPS.has(cn)) {
          hardCompScore += 1.85 * reactReachScale;
          compNote = compNote ? `${compNote} + anti-dive peel` : "adds anti-dive peel for immobile carry";
        }
      }

      // Waveclear, Tank-Shred, Anti-Mobility Lockdown & Tempo Sync
      if (aiPicks.length >= 3 && aiComp.waveclear <= 3 && (targetRole === "mid" || targetRole === "bot")) {
        softCompScore += wcCand >= 2 ? 0.8 : -0.8;
      }
      if (isCarryRoleAi && userCompNow.trueTanks >= 2 && aiComp.tankShred <= 3) {
        softCompScore += shredCand >= 2 ? 0.85 : -0.4;
      }
      if (userMobilityCount >= 3 && ccCand >= 3) {
        softCompScore += 0.65;
      }
      if (aiComp.earlyOnly >= 2 && cm.scaling >= 3 && cm.early_prio <= 1) softCompScore -= 0.55;
      if (aiComp.lateOnly >= 2 && cm.early_prio >= 3 && cm.scaling <= 1) softCompScore -= 0.55;
      // Only damp soft non-critical bonuses for 0g Meta Reaches — NEVER damp hard tank/damage repair!
      if (aiEval.isMetaReach && softCompScore > 0) {
        softCompScore *= 0.52;
      }
    }

    // D1b. Hard Synergy & Weakside Integrity Guards (Sejuani >=2 melees, Kalista + engage sup, 4-carry weakside!)
    const openMeleeCapableSlotsAfter = ROLES.filter(
      (r) => r !== "bot" && r !== targetRole && (aiOpen[r] ?? 0) >= 0.35
    ).length;
    if (aiPicks.includes("Sejuani")) {
      const curMelees = aiPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
      if (MELEE_CHAMPS.has(cn) && curMelees < 2) {
        hardCompScore += curMelees + openMeleeCapableSlotsAfter < 2 ? 2.6 : 1.5;
      } else if (!MELEE_CHAMPS.has(cn) && targetRole !== "bot" && curMelees + openMeleeCapableSlotsAfter < 2) {
        hardCompScore -= 5.2;
      } else if (!MELEE_CHAMPS.has(cn) && curMelees < 2 && openMeleeCapableSlotsAfter < 2) {
        hardCompScore -= 2.4;
      }
    } else if (cn === "Sejuani") {
      const curMelees = aiPicks.filter((c) => MELEE_CHAMPS.has(c)).length;
      // Mid is predominantly ranged AP in pro play; count reliable melee roles (top/support) when judging Sejuani lock-in!
      const openReliableMeleeSlotsAfter = ROLES.filter(
        (r) => (r === "top" || r === "support") && r !== targetRole && (aiOpen[r] ?? 0) >= 0.35
      ).length;
      if (curMelees + openReliableMeleeSlotsAfter < 2) {
        hardCompScore -= 5.2;
      } else if (aiPicks.length >= 2 && curMelees === 0 && openMeleeCapableSlotsAfter <= 2) {
        hardCompScore -= 2.6;
      }
    }
    if (aiLockedByRole.bot === "Kalista" && targetRole === "support") {
      if (ENGAGE_TANK_SUPS.has(cn) || cn === "Renata Glasc" || cn === "Neeko" || cn === "Taric") {
        hardCompScore += 1.15;
      } else if (PASSIVE_ENCHANTERS.has(cn)) {
        hardCompScore -= 4.0;
      } else {
        hardCompScore -= 2.6;
      }
    } else if (cn === "Kalista" && aiLockedByRole.support) {
      if (
        !ENGAGE_TANK_SUPS.has(aiLockedByRole.support) &&
        aiLockedByRole.support !== "Renata Glasc" &&
        aiLockedByRole.support !== "Neeko" &&
        aiLockedByRole.support !== "Taric"
      ) {
        hardCompScore -= 3.4;
      }
    }
    if (aiHighEconCount >= 3 && HIGH_ECON_CARRIES.has(cn)) {
      hardCompScore -= 1.25;
    }

    const compScore = hardCompScore + softCompScore;

    // D2. Full 5v5 Teamfight Combos, Bot-Sup 2v2, Team-Sup, Sejuani/Yone/Nidalee, Cross-Role & Map-Economy
    const synArch = evaluateIncrementalPickSynergy({
      candidate: cn,
      role: targetRole,
      lockedByRole: aiLockedByRole,
      allyPicks: aiPicks,
      oppPicks: userPicks,
      starterGames: aiEval.games,
      model,
      locale,
    });
    const synArchScore = synArch.delta * (aiEval.isMetaReach && synArch.delta > 0 ? 0.65 : 1.15);

    // E. Deny/Steal Value against User's Open Roles (strictly role-scoped!)
    const userRoleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * userOpen[r], 0);
    const userStealEval =
      userRoleFit >= 0.45
        ? evalRoleScopedRosterFit({
            champion: cn,
            targetRole,
            roleProbs: cm.role_probs,
            openRoleProbs: userOpen,
            lineup: userLineup,
            patchPresence: cm.patch_presence,
            comfortSlider,
            locale,
            isBanContext: true,
          })
        : null;
    const stealBonus =
      userRoleFit >= 0.45
        ? Math.max(0, userStealEval?.qualityComfort ?? 0) * 0.85 +
          userPinchUrgency[targetRole] * 0.75 +
          (scenarioTargetRole === targetRole ? 2.15 : 0)
        : 0;

    // F. Patch Meta Strength + Team-Specific Historical Draft DNA
    const metaRateScale =
      aiStrategy === "team_dna" ? 0.78 : aiStrategy === "heavy_meta" ? 1.55 : 1.0;
    const metaScore =
      aiMetaMul *
      metaRateScale *
      (cm.patch_pick_rate * 2.1 + cm.patch_presence * 1.4 + Math.max(0, cm.elo_adj_edge) * 3.0);
    const rawPickHabit =
      slot.phase === 1
        ? (aiHabits?.p1_picks?.[cn] ?? 0) * 2.85 + (aiHabits?.all_picks?.[cn] ?? 0) * 0.95
        : (aiHabits?.all_picks?.[cn] ?? 0) * 1.95;
    const pickHabitScale =
      aiStrategy === "team_dna" ? 1.18 : aiStrategy === "heavy_meta" ? 0.15 : 0.65;
    const teamHabitPickScore =
      Math.min(2.85, rawPickHabit * pickHabitScale) * (aiEval.isMetaReach ? 0.35 : 1.0);
    const signatureStarterBonus =
      aiStrategy === "team_dna" && aiEval.games >= 3 && aiEval.rawWr >= 0.45
        ? Math.min(0.65, 0.22 + (aiEval.rawWr - 0.42) * 1.1)
        : 0;

    const baseScore =
      Math.log(Math.max(0.1, effectiveAiRoleFit)) * 1.4 +
      rosterScore +
      signatureStarterBonus +
      synScore +
      synArchScore +
      counterScore +
      blindScore +
      compScore +
      stealBonus +
      metaScore +
      teamHabitPickScore;

    // Choose clearest contextual explanation
    const playerTag =
      aiEval.player && aiEval.games >= 2
        ? `${aiEval.player} (${aiEval.games} ${aiEval.games === 1 ? "game" : "games"}, ${Math.round(aiEval.rawWr * 100)}% WR)`
        : aiEval.player && aiEval.games === 0
          ? `0 games ${aiEval.player} · Meta Reach`
          : "";
    let category: ContextualAiCategory = "meta_contest";
    let reason =
      aiEval.player && aiEval.games >= 2
        ? `${possessive(aiEval.player)} ${targetRole.toUpperCase()} pool (${aiEval.games} ${aiEval.games === 1 ? "game" : "games"}, ${Math.round(aiEval.rawWr * 100)}% WR)`
        : `Strong patch pick for ${targetRole.toUpperCase()} (${presenceLabel(cm.patch_presence, [aiTeam, userTeam])})${playerTag ? ` · ${playerTag}` : ""}`;

    if (scenarioTargetRole === targetRole && stealBonus >= 1.75) {
      category = "scenario_focus";
      reason = `Scenario steal: denies ${userLineup[targetRole]?.player_name ?? targetRole.toUpperCase()}'s pool${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (compNote && compScore >= 2.0) {
      category = "comp_balance";
      reason = `${targetRole.toUpperCase()} — ${compNote}${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (synArch.badges.length > 0 && synArchScore >= 0.55) {
      category = synArch.driver === "bot_sup" ? "bot_sup_synergy" : "teamfight_combo";
      reason = `${synArch.badges[0]}${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (counterTarget && counterScore >= 0.9) {
      category = "lane_counter";
      reason = `Counters your ${counterTarget} (+${(counterEdge * 100).toFixed(1)}% Δ₂${counterGd14 && counterGd14 >= 150 ? `, +${counterGd14}g @14m` : ""})${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (bestAlly && synScore >= 0.95) {
      category = "duo_synergy";
      const synDetail =
        bestLift >= 1.25 ? `${bestLift.toFixed(1)}× lift` : `+${(bestSynEdge * 100).toFixed(1)}% Δ₂`;
      reason = `Completes live ${bestAlly} + ${cn} 2v2 (${synDetail})${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (compNote && compScore >= 1.1) {
      category = "comp_balance";
      reason = `${targetRole.toUpperCase()} — ${compNote}${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (blindScore >= 0.7 && !userSameRole) {
      category = "safe_blind";
      reason = `Safe Phase-1 blind (${Math.round(cm.blind_safety * 100)}% safety)${playerTag ? ` · ${playerTag}` : ""}`;
    }

    pickCands.push({ champion: cn, role: targetRole, baseScore, category, reason });
  }

  if (pickCands.length === 0) {
    const openRoleFallback = [...ROLES].sort((a, b) => aiOpen[b] - aiOpen[a])[0];
    const emergency = Object.values(model.champions)
      .filter((cm) => !unavailable.has(cm.name))
      .sort(
        (a, b) =>
          (b.role_probs[openRoleFallback] ?? 0) * 3 +
          b.patch_presence -
          ((a.role_probs[openRoleFallback] ?? 0) * 3 + a.patch_presence)
      )[0];
    if (!emergency) return null;
    return {
      champion: emergency.name,
      role: openRoleFallback,
      category: "meta_contest",
      categoryLabel: catLabel("meta_contest"),
      reason: `Deep Fearless emergency fallback (${openRoleFallback.toUpperCase()} pool exhausted)`,
    };
  }
  pickCands.sort((a, b) => b.baseScore - a.baseScore);

  // Stage 2: Joint Double-Pick Coordination (`SP1+SP2`, `FP2+FP3`, `FP4+FP5`) OR 2-Ply Minimax Enemy Reply!
  const isFirstOfDoublePick =
    (slot.seq === 8 || slot.seq === 10 || slot.seq === 18) && aiPicks.length < 4;
  const topAiPicks = pickCands.slice(0, 8);
  const userReplyPool: string[] =
    !isFirstOfDoublePick && userPicks.length < 5
      ? Object.values(model.champions)
          .filter((cm) => {
            if (unavailable.has(cm.name)) return false;
            const uFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * userOpen[r], 0);
            return uFit >= 0.32;
          })
          .map((cm) => {
            const bestUserRole = [...ROLES].sort(
              (a, b) => (cm.role_probs[b] ?? 0) * userOpen[b] - (cm.role_probs[a] ?? 0) * userOpen[a]
            )[0];
            const ue = evalRoleScopedRosterFit({
              champion: cm.name,
              targetRole: bestUserRole,
              roleProbs: cm.role_probs,
              openRoleProbs: userOpen,
              lineup: userLineup,
              patchPresence: cm.patch_presence,
              comfortSlider,
              locale,
              isBanContext: false,
            });
            return {
              name: cm.name,
              sc: Math.max(0, ue.qualityComfort) * 2.2 * aiComfortMul + cm.patch_presence * 1.6 * aiMetaMul,
            };
          })
          .sort((a, b) => b.sc - a.sc)
          .slice(0, 5)
          .map((x) => x.name)
      : [];

  let bestPick = topAiPicks[0];
  let bestTwoPlyScore = -Infinity;
  let bestTwoPlyEdge = 0;
  const scoredTopPicks: Array<{ cand: PickCand; total: number; edge: number }> = [];

  for (const cand of topAiPicks) {
    const aiPicksAfter = [...aiPicks, cand.champion];
    const baseEval = evaluateTacticalBoardDelta(aiPicksAfter, userPicks);
    let evalTactical = baseEval.tactical;
    let evalOutcomeEdge = baseEval.outcomeEdge;

    if (isFirstOfDoublePick) {
      // AI owns the NEXT consecutive pick too (`SP1->SP2`, `FP2->FP3`, `FP4->FP5`):
      // evaluate the strongest complementary joint pair `(cand, partner)` across distinct open roles!
      const partnerCands = pickCands
        .filter((p) => p.champion !== cand.champion && p.role !== cand.role)
        .slice(0, 4);
      if (partnerCands.length > 0) {
        let bestPairTactical = -Infinity;
        let bestPairEdge = baseEval.outcomeEdge;
        for (const partner of partnerCands) {
          const pairBoard = evaluateTacticalBoardDelta(
            [...aiPicksAfter, partner.champion],
            userPicks
          );
          const pairSyn = evaluateIncrementalPickSynergy({
            candidate: partner.champion,
            role: partner.role,
            lockedByRole: { ...aiLockedByRole, [cand.role]: cand.champion },
            allyPicks: aiPicksAfter,
            oppPicks: userPicks,
            model,
            locale,
          });
          const jointVal = pairBoard.tactical + pairSyn.delta * 0.45 + partner.baseScore * 0.12;
          if (jointVal > bestPairTactical) {
            bestPairTactical = jointVal;
            bestPairEdge = pairBoard.outcomeEdge;
          }
        }
        evalTactical = bestPairTactical;
        evalOutcomeEdge = bestPairEdge;
      }
    } else if (userPicks.length < 5) {
      const replies = new Set<string>(userReplyPool.filter((r) => r !== cand.champion).slice(0, 3));
      if (userOpen[cand.role] >= 0.45) {
        const hardCounter = model.lane_counters
          .filter(
            (lc) =>
              lc.role === cand.role &&
              lc.vs === cand.champion &&
              lc.games >= 4 &&
              !unavailable.has(lc.champ) &&
              lc.champ !== cand.champion
          )
          .sort((a, b) => b.elo_edge - a.elo_edge)[0];
        if (hardCounter) replies.add(hardCounter.champ);
      }

      if (replies.size > 0) {
        evalTactical = Infinity;
        for (const reply of replies) {
          const afterReply = evaluateTacticalBoardDelta(aiPicksAfter, [...userPicks, reply]);
          if (afterReply.tactical < evalTactical) {
            evalTactical = afterReply.tactical;
            evalOutcomeEdge = afterReply.outcomeEdge;
          }
        }
      }
    }

    const total = cand.baseScore + evalTactical * 0.42;
    scoredTopPicks.push({ cand, total, edge: Number(evalOutcomeEdge.toFixed(1)) });
    if (total > bestTwoPlyScore) {
      bestTwoPlyScore = total;
      bestPick = cand;
      bestTwoPlyEdge = Number(evalOutcomeEdge.toFixed(1));
    }
  }

  // Optional near-tie variety when coach enables Realistic Sparring Variety (`variationSeed > 0`)
  if (variationSeed > 0 && scoredTopPicks.length >= 2) {
    scoredTopPicks.sort((a, b) => b.total - a.total);
    if (
      scoredTopPicks[0].total - scoredTopPicks[1].total <= 0.55 &&
      mulberry32((variationSeed * 2246822519 + slot.seq * 3266489917) >>> 0)() < 0.5
    ) {
      bestPick = scoredTopPicks[1].cand;
      bestTwoPlyEdge = scoredTopPicks[1].edge;
    }
  }

  return {
    champion: bestPick.champion,
    role: bestPick.role,
    category: bestPick.category,
    categoryLabel: catLabel(bestPick.category),
    reason: bestPick.reason,
    twoPlyEdgePct: bestTwoPlyEdge,
  };
}

