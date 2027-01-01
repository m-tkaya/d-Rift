import {
  poolRecordLabel,
  toPlanWeight, stageRecordFromWr
} from "../player-data";
import type {
  CompactTreeNode,
  DraftModelBundle, Locale, PlayerProfile,
  Role
} from "../types";
import {
  ROLES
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
        label: `${player} ${stageRecordFromWr(games, rawWr)} (Low WR)`,
      };
    } else if (games >= 3 && patchPresence < 0.06) {
      badge = {
        status: "off_meta_comfort",
        label: `${player} ${games} ${games === 1 ? "game" : "games"} · Off-Meta (<6%)`,
      };
    } else if (games >= 3 && rawWr >= 0.5) {
      badge = {
        status: "proven_comfort",
        label: `${player} ${stageRecordFromWr(games, rawWr)}`,
      };
    } else if (games >= 2 && (roleProbs[targetRole] ?? 0) < 0.15 && rawWr >= 0.5) {
      badge = {
        status: "proven_comfort",
        label: `${player} ${stageRecordFromWr(games, rawWr)} · Pocket`,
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

export function buildLineupAffinityMaps(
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
export function computeOwnerRemainingPoolShare(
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
export function computeRoleAvailMetaShare(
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
export function evalCompactTree(node: CompactTreeNode, featRow: number[]): number {
  let cur: CompactTreeNode = node;
  while (Array.isArray(cur)) {
    cur = featRow[cur[0]] <= cur[1] ? cur[2] : cur[3];
  }
  return cur;
}

/** Bounded sublinear log transform in [0, 1]; identical to Python `log_sub`. */
export function logSub(x: number, k = 20.0): number {
  return Math.log1p(k * Math.max(0, x)) / Math.log1p(k);
}
