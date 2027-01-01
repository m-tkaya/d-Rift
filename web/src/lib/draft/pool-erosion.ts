import {
  planPool
} from "../player-data";
import type {
  DraftModelBundle, PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier
} from "../types";
import {
  mulberry32,
  ROLES
} from "./turn-rules";
import { type DynamicBo5ReachProbs, computeDynamicBo5ReachProbs } from "./spend-save-deny";

// ============================================================================
// PAKET 2: Deterministic Seeded (Mulberry32) N=2,000 Monte Carlo Bo5 Pool
// Erosion & Weekly 4-Champion Pro-Synergy Scrim Prescription (Zero External Deps)
// ============================================================================

export function hashSeedString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export interface Bo5RoleErosionPoint {
  role: Role;
  playerName: string;
  initialComfortGe3: number;
  initialComfortGe5: number;
  median: number;
  p10: number;
  p90: number;
  mean: number;
  thinPickRiskPct: number;
}

export interface Bo5GameErosionPoint {
  gameNumber: 1 | 2 | 3 | 4 | 5;
  reachProb: number;
  totalComfortMedian: number;
  totalComfortP10: number;
  totalComfortP90: number;
  totalComfortMean: number;
  anyRoleThinPickRiskPct: number;
  byRole: Record<Role, Bo5RoleErosionPoint>;
}

export interface Bo5PoolErosionReport {
  seed: number;
  simulations: number;
  runtimeMs: number;
  reach: DynamicBo5ReachProbs;
  games: Bo5GameErosionPoint[];
  g45AvgThinPickRiskPct: number;
  g45ByRoleThinPickRiskPct: Record<Role, number>;
  mostVulnerableRole: Role;
}

function quantileFromHistogram(hist: Uint32Array, total: number, q: number): number {
  if (total <= 0) return 0;
  const target = Math.max(1, Math.ceil(q * total));
  let cum = 0;
  for (let v = 0; v < hist.length; v++) {
    cum += hist[v];
    if (cum >= target) return v;
  }
  return hist.length - 1;
}

const topMetaByRoleCache = new WeakMap<DraftModelBundle, Record<Role, string[]>>();

function getCachedTopMetaByRole(model: DraftModelBundle): Record<Role, string[]> {
  const cached = topMetaByRoleCache.get(model);
  if (cached) return cached;
  const allChamps = Object.values(model.champions);
  const out: Record<Role, string[]> = {
    top: [],
    jungle: [],
    mid: [],
    bot: [],
    support: [],
  };
  for (const r of ROLES) {
    out[r] = allChamps
      .filter((c) => (c.active_role_probs[r] ?? 0) >= 0.22)
      .sort((a, b) => b.patch_presence - a.patch_presence || b.pro_picks - a.pro_picks)
      .slice(0, 14)
      .map((c) => c.name);
  }
  topMetaByRoleCache.set(model, out);
  return out;
}

const synByChampCache = new WeakMap<
  DraftModelBundle,
  Map<string, Array<{ partner: string; games: number; lift: number; eloEdge: number }>>
>();

export function getCachedSynByChamp(model: DraftModelBundle) {
  const cached = synByChampCache.get(model);
  if (cached) return cached;
  const synByChamp = new Map<
    string,
    Array<{ partner: string; games: number; lift: number; eloEdge: number }>
  >();
  for (const sp of model.synergy_pairs ?? []) {
    const pushSyn = (src: string, dst: string) => {
      let arr = synByChamp.get(src);
      if (!arr) {
        arr = [];
        synByChamp.set(src, arr);
      }
      arr.push({ partner: dst, games: sp.games, lift: sp.lift, eloEdge: sp.elo_edge });
    };
    pushSyn(sp.a, sp.b);
    pushSyn(sp.b, sp.a);
  }
  synByChampCache.set(model, synByChamp);
  return synByChamp;
}

/**
 * Zero-dependency deterministic Mulberry32 Monte Carlo simulator (`N=2,000`, `< 25 ms`)
 * tracking Hard Fearless comfort pool erosion (G1 -> G5) and Thin-Pick Risk
 * (`P(starter forced onto a champion with <5 pro games)`).
 *
 * Uses Common Random Numbers (CRN: fixed PRNG draws per role/game) so comparing
 * baseline vs Scrim-boosted pools exhibits zero PRNG-desynchronization noise.
 */
export function simulateBo5PoolErosion(params: {
  ourTeam: TeamDossier | undefined;
  oppTeam: TeamDossier | undefined;
  ourLineupOverride?: Record<Role, PlayerProfile>;
  oppLineupOverride?: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  simulations?: number;
  seed?: number;
  format?: SeriesFormat;
  virtualComfortAdditions?: Partial<Record<Role, string[]>>;
}): Bo5PoolErosionReport {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const {
    ourTeam,
    oppTeam,
    ourLineupOverride,
    oppLineupOverride,
    model,
    simulations = 2000,
    format = "bo5",
    virtualComfortAdditions,
  } = params;

  const seed =
    params.seed !== undefined
      ? params.seed >>> 0
      : hashSeedString(`${ourTeam?.team_id ?? "our"}:${oppTeam?.team_id ?? "opp"}:drift-bo5-mc-v1`);
  const rng = mulberry32(seed);
  const reach = computeDynamicBo5ReachProbs(ourTeam, oppTeam, model, {
    ourLineupOverride,
    oppLineupOverride,
  });
  const ourLineup = ourLineupOverride ?? ourTeam?.active_lineup;
  const oppLineup = oppLineupOverride ?? oppTeam?.active_lineup;
  const oppHabits = oppTeam ? model.team_habits?.[oppTeam.team_id] : undefined;
  const ourHabits = ourTeam ? model.team_habits?.[ourTeam.team_id] : undefined;

  // Compact integer indexing for zero-allocation hot loop
  const champToId = new Map<string, number>();
  const getId = (name: string): number => {
    const existing = champToId.get(name);
    if (existing !== undefined) return existing;
    const id = champToId.size;
    champToId.set(name, id);
    return id;
  };

  const topMetaByRole = getCachedTopMetaByRole(model);

  interface RoleSimData {
    role: Role;
    playerName: string;
    ourComfortGe3Ids: Int16Array;
    ourComfortGe5Ids: Int16Array;
    ourGe5Weights: Float64Array;
    ourThinIds: Int16Array;
    ourThinWeights: Float64Array;
    oppPickIds: Int16Array;
    oppPickWeights: Float64Array;
    oppBanIds: Int16Array;
    oppBanWeights: Float64Array;
    ourBanIds: Int16Array;
    ourBanWeights: Float64Array;
    initialGe3: number;
    initialGe5: number;
  }

  const roleData: RoleSimData[] = ROLES.map((r) => {
    const ourPl = ourLineup?.[r];
    const oppPl = oppLineup?.[r];
    const virtualSet = new Set(virtualComfortAdditions?.[r] ?? []);

    // Coach-marked picks without 3+ stage games: the opponent cannot know about them.
    const coachOnly = new Set((ourPl?.pool ?? []).filter((p) => p.coachReady && p.games < 3).map((p) => p.champion));
    const ourGamesMap = new Map<string, { games: number; wr: number }>();
    for (const pe of planPool(ourPl)) {
      const rp = model.champions[pe.champion]?.active_role_probs[r] ?? 0;
      if (rp >= 0.15 || pe.games >= 2) {
        ourGamesMap.set(pe.champion, { games: pe.games, wr: pe.raw_wr });
      }
    }
    for (const vc of virtualSet) {
      const cur = ourGamesMap.get(vc);
      ourGamesMap.set(vc, {
        games: Math.max(5, (cur?.games ?? 0) + 5),
        wr: Math.max(0.55, cur?.wr ?? 0.56),
      });
    }

    const oppGamesMap = new Map<string, { games: number; wr: number }>();
    for (const pe of planPool(oppPl)) {
      const rp = model.champions[pe.champion]?.active_role_probs[r] ?? 0;
      if (rp >= 0.15 || pe.games >= 2) {
        oppGamesMap.set(pe.champion, { games: pe.games, wr: pe.raw_wr });
      }
    }

    const ge3Ids: number[] = [];
    const ge3W: number[] = [];
    let ge5Count = 0;
    const thinIds: number[] = [];
    const thinW: number[] = [];
    const seenOur = new Set<string>();
    const ourVetoedSet = new Set(ourPl?.vetoed_champions ?? []);

    const registerOur = (cn: string) => {
      if (seenOur.has(cn) || ourVetoedSet.has(cn)) return;
      seenOur.add(cn);
      const id = getId(cn);
      const st = ourGamesMap.get(cn);
      const g = st?.games ?? 0;
      const wr = st?.wr ?? 0.5;
      const pres = model.champions[cn]?.patch_presence ?? 0.05;
      if (g >= 3) {
        ge3Ids.push(id);
        // Unified >=3 stage games Comfort Pool SSoT (both erosion curve AND off-comfort risk share >=3g!)
        ge3W.push((0.95 + Math.log1p(g) * 0.9) * (0.55 + 0.55 * wr) * (0.45 + 1.85 * pres));
        if (g >= 5) ge5Count++;
      } else {
        thinIds.push(id);
        const expBoost = g > 0 ? 1.0 + g * 0.35 : 0.65;
        thinW.push(expBoost * (0.35 + 2.2 * pres));
      }
    };
    for (const cn of ourGamesMap.keys()) registerOur(cn);
    for (const cn of topMetaByRole[r]) registerOur(cn);

    const oppIds: number[] = [];
    const oppW: number[] = [];
    const seenOpp = new Set<string>();
    const registerOpp = (cn: string) => {
      if (seenOpp.has(cn)) return;
      seenOpp.add(cn);
      const id = getId(cn);
      const st = oppGamesMap.get(cn);
      const g = st?.games ?? 0;
      const wr = st?.wr ?? 0.5;
      const pres = model.champions[cn]?.patch_presence ?? 0.05;
      oppIds.push(id);
      oppW.push((0.35 + (g > 0 ? Math.log1p(g) * 0.95 * (0.5 + 0.5 * wr) : 0)) * (0.45 + 1.9 * pres));
    };
    for (const cn of oppGamesMap.keys()) registerOpp(cn);
    for (const cn of topMetaByRole[r]) registerOpp(cn);

    // Target ban distribution against our starter (Phase-1/2 enemy habits + our highest-priority comfort!)
    const oppBanIdList: number[] = [];
    const oppBanWList: number[] = [];
    const ourBanIdList: number[] = [];
    const ourBanWList: number[] = [];
    for (const cn of seenOur) {
      const id = getId(cn);
      const pres = model.champions[cn]?.patch_presence ?? 0.04;
      const habitBan = (oppHabits?.p1_bans?.[cn] ?? 0) * 3.0 + (oppHabits?.p2_bans?.[cn] ?? 0) * 2.0;
      const ourG = ourGamesMap.get(cn)?.games ?? 0;
      const targetBias = ourG >= 5 ? 1.45 + Math.min(1.6, ourG * 0.14) : ourG >= 3 ? 0.55 : 0.15;
      // Exclude virtual Scrim practice additions from enemy's *known* historical ban priority
      // (a newly scrimmed pocket pick isn't target-banned on sight before opponent scouts it!)
      const knownTargetBias = virtualSet.has(cn) || coachOnly.has(cn) ? 0.35 : targetBias;
      const w = habitBan + knownTargetBias * (0.4 + 1.8 * pres) + pres * 1.1;
      if (w > 0.08) {
        oppBanIdList.push(id);
        oppBanWList.push(w);
      }
    }
    for (const cn of seenOpp) {
      const id = getId(cn);
      const pres = model.champions[cn]?.patch_presence ?? 0.04;
      const habitBan = (ourHabits?.p1_bans?.[cn] ?? 0) * 2.5 + (ourHabits?.p2_bans?.[cn] ?? 0) * 1.5;
      const oppG = oppGamesMap.get(cn)?.games ?? 0;
      const w = habitBan + (oppG >= 4 ? 1.2 : 0.25) * (0.4 + 1.6 * pres) + pres * 0.9;
      if (w > 0.08) {
        ourBanIdList.push(id);
        ourBanWList.push(w);
      }
    }

    // Always sort descending by weight & cap at k so hot-loop top-weight lookup is O(1)
    const topK = (ids: number[], weights: number[], k: number): [Int16Array, Float64Array] => {
      const order = ids.map((_, i) => i).sort((a, b) => weights[b] - weights[a]).slice(0, k);
      return [
        Int16Array.from(order.map((i) => ids[i])),
        Float64Array.from(order.map((i) => weights[i])),
      ];
    };
    const [tOppIds, tOppW] = topK(oppIds, oppW, 14);
    const [tOppBanIds, tOppBanW] = topK(oppBanIdList, oppBanWList, 12);
    const [tOurBanIds, tOurBanW] = topK(ourBanIdList, ourBanWList, 12);
    const [tThinIds, tThinW] = topK(thinIds, thinW, 12);

    return {
      role: r,
      playerName: ourPl?.player_name ?? r.toUpperCase(),
      ourComfortGe3Ids: Int16Array.from(ge3Ids),
      ourComfortGe5Ids: Int16Array.from(ge3Ids),
      ourGe5Weights: Float64Array.from(ge3W),
      ourThinIds: tThinIds,
      ourThinWeights: tThinW,
      oppPickIds: tOppIds,
      oppPickWeights: tOppW,
      oppBanIds: tOppBanIds,
      oppBanWeights: tOppBanW,
      ourBanIds: tOurBanIds,
      ourBanWeights: tOurBanW,
      initialGe3: ge3Ids.length,
      initialGe5: ge5Count,
    };
  });

  const numChamps = Math.max(1, champToId.size);
  const burned = new Uint8Array(numChamps);
  const gameBanned = new Uint8Array(numChamps);
  const scratchIds = new Int16Array(64);
  const scratchCdf = new Float64Array(64);

  // Small exact histograms for O(1) quantile computation (max comfort per role <= 31, total <= 127)
  const MAX_ROLE_BUCKET = 32;
  const MAX_TOTAL_BUCKET = 128;
  const roleRemHist: Uint32Array[][] = Array.from({ length: 5 }, () =>
    Array.from({ length: 5 }, () => new Uint32Array(MAX_ROLE_BUCKET))
  );
  const roleRemSum: Float64Array[] = Array.from({ length: 5 }, () => new Float64Array(5));
  const totalRemHist: Uint32Array[] = Array.from({ length: 5 }, () => new Uint32Array(MAX_TOTAL_BUCKET));
  const totalRemSum = new Float64Array(5);
  const roleThinHits: Uint32Array[] = Array.from({ length: 5 }, () => new Uint32Array(5));
  const anyThinHits = new Uint32Array(5);

  const sampleAvailable = (
    ids: Int16Array,
    weights: Float64Array,
    u: number
  ): number => {
    let totalW = 0;
    let count = 0;
    const len = ids.length;
    for (let i = 0; i < len; i++) {
      const id = ids[i];
      if ((burned[id] | gameBanned[id]) !== 0) continue;
      totalW += weights[i];
      scratchIds[count] = id;
      scratchCdf[count] = totalW;
      count++;
    }
    if (count === 0 || totalW <= 0) return -1;
    const target = u * totalW;
    for (let j = 0; j < count; j++) {
      if (target <= scratchCdf[j]) return scratchIds[j];
    }
    return scratchIds[count - 1];
  };

  // Hoisted outside the 50,000-iteration (N=2,000 × 5g × 5r) loop to avoid 100k closure allocations
  const pickOppForRole = (rd: RoleSimData, uOpp: number): void => {
    const id = sampleAvailable(rd.oppPickIds, rd.oppPickWeights, uOpp);
    if (id >= 0) burned[id] = 1;
  };

  const pickOurForRole = (
    rd: RoleSimData,
    g: number,
    ri: number,
    uGate: number,
    uOur: number
  ): boolean => {
    // Single-pass scan for surviving >=5g comfort options
    let ge5TotalW = 0;
    let ge5Count = 0;
    const ge5Ids = rd.ourComfortGe5Ids;
    const ge5W = rd.ourGe5Weights;
    for (let i = 0; i < ge5Ids.length; i++) {
      const id = ge5Ids[i];
      if ((burned[id] | gameBanned[id]) !== 0) continue;
      ge5TotalW += ge5W[i];
      scratchIds[ge5Count] = id;
      scratchCdf[ge5Count] = ge5TotalW;
      ge5Count++;
    }
    // Thin-pick max weight (arrays are sorted descending by weight, so first available is max!)
    let thinTopW = 0;
    const tIds = rd.ourThinIds;
    const tW = rd.ourThinWeights;
    for (let i = 0; i < tIds.length; i++) {
      const id = tIds[i];
      if ((burned[id] | gameBanned[id]) === 0) {
        thinTopW = tW[i];
        break;
      }
    }
    const metaPull = thinTopW * (g >= 3 ? 0.55 : 0.32);
    const chooseGe5 =
      ge5Count > 0 && uGate < ge5TotalW / Math.max(1e-9, ge5TotalW + metaPull);

    if (chooseGe5) {
      const target = uOur * ge5TotalW;
      let chosen = scratchIds[ge5Count - 1];
      for (let j = 0; j < ge5Count; j++) {
        if (target <= scratchCdf[j]) {
          chosen = scratchIds[j];
          break;
        }
      }
      burned[chosen] = 1;
      return false;
    }
    roleThinHits[g][ri]++;
    const id = sampleAvailable(tIds, tW, uOur);
    if (id >= 0) burned[id] = 1;
    return true;
  };

  for (let s = 0; s < simulations; s++) {
    burned.fill(0);

    for (let g = 0; g < 5; g++) {
      // 1. Measure unburned comfort entering Game g+1 (strictly monotonic G1 >= G2 >= G3 >= G4 >= G5!)
      let totalRem = 0;
      const gRoleHist = roleRemHist[g];
      const gRoleSum = roleRemSum[g];
      for (let ri = 0; ri < 5; ri++) {
        const ge3 = roleData[ri].ourComfortGe3Ids;
        let rem = 0;
        for (let k = 0; k < ge3.length; k++) {
          if (burned[ge3[k]] === 0) rem++;
        }
        totalRem += rem;
        const b = rem < MAX_ROLE_BUCKET ? rem : MAX_ROLE_BUCKET - 1;
        gRoleHist[ri][b]++;
        gRoleSum[ri] += rem;
      }
      const tb = totalRem < MAX_TOTAL_BUCKET ? totalRem : MAX_TOTAL_BUCKET - 1;
      totalRemHist[g][tb]++;
      totalRemSum[g] += totalRem;

      // 2. Temporary Game g+1 Bans (5 enemy bans + 5 our bans; fixed 10 PRNG draws for CRN!)
      gameBanned.fill(0);
      for (let ri = 0; ri < 5; ri++) {
        const rd = roleData[ri];
        const bOpp = sampleAvailable(rd.oppBanIds, rd.oppBanWeights, rng());
        if (bOpp >= 0) gameBanned[bOpp] = 1;
        const bOur = sampleAvailable(rd.ourBanIds, rd.ourBanWeights, rng());
        if (bOur >= 0) gameBanned[bOur] = 1;
      }

      // 3. Game g+1 Picks (both sides lock 5 champs -> Hard Fearless burned for g+1..4; fixed 20 PRNG draws!)
      let anyThinThisGame = false;
      for (let ri = 0; ri < 5; ri++) {
        const rd = roleData[ri];
        const uOrder = rng();
        const uOpp = rng();
        const uGate = rng();
        const uOur = rng();

        if (uOrder < 0.5) {
          pickOppForRole(rd, uOpp);
          if (pickOurForRole(rd, g, ri, uGate, uOur)) anyThinThisGame = true;
        } else {
          if (pickOurForRole(rd, g, ri, uGate, uOur)) anyThinThisGame = true;
          pickOppForRole(rd, uOpp);
        }
      }
      if (anyThinThisGame) anyThinHits[g]++;
    }
  }

  const games: Bo5GameErosionPoint[] = [];
  for (let g = 0; g < 5; g++) {
    const byRole = {} as Record<Role, Bo5RoleErosionPoint>;
    for (let ri = 0; ri < 5; ri++) {
      const rd = roleData[ri];
      byRole[rd.role] = {
        role: rd.role,
        playerName: rd.playerName,
        initialComfortGe3: rd.initialGe3,
        initialComfortGe5: rd.initialGe5,
        median: quantileFromHistogram(roleRemHist[g][ri], simulations, 0.5),
        p10: quantileFromHistogram(roleRemHist[g][ri], simulations, 0.1),
        p90: quantileFromHistogram(roleRemHist[g][ri], simulations, 0.9),
        mean: Number((roleRemSum[g][ri] / simulations).toFixed(2)),
        thinPickRiskPct: Number(((roleThinHits[g][ri] / simulations) * 100).toFixed(2)),
      };
    }
    games.push({
      gameNumber: (g + 1) as 1 | 2 | 3 | 4 | 5,
      reachProb: reach.reachProbs[g],
      totalComfortMedian: quantileFromHistogram(totalRemHist[g], simulations, 0.5),
      totalComfortP10: quantileFromHistogram(totalRemHist[g], simulations, 0.1),
      totalComfortP90: quantileFromHistogram(totalRemHist[g], simulations, 0.9),
      totalComfortMean: Number((totalRemSum[g] / simulations).toFixed(2)),
      anyRoleThinPickRiskPct: Number(((anyThinHits[g] / simulations) * 100).toFixed(2)),
      byRole,
    });
  }

  // Reach-weighted Game 4-5 Thin-Pick Risk (or Game 3 Thin-Pick Risk in Bo3) per role & overall
  const g45ByRoleThinPickRiskPct = {} as Record<Role, number>;
  let sumRoleG45 = 0;
  if (format === "bo3") {
    for (const r of ROLES) {
      const rRisk = games[2].byRole[r].thinPickRiskPct;
      g45ByRoleThinPickRiskPct[r] = Number(rRisk.toFixed(2));
      sumRoleG45 += rRisk;
    }
  } else {
    const wG4 = reach.reachProbs[3];
    const wG5 = reach.reachProbs[4];
    const wDenom = Math.max(1e-6, wG4 + wG5);
    for (const r of ROLES) {
      const rRisk =
        (wG4 * games[3].byRole[r].thinPickRiskPct + wG5 * games[4].byRole[r].thinPickRiskPct) / wDenom;
      g45ByRoleThinPickRiskPct[r] = Number(rRisk.toFixed(2));
      sumRoleG45 += rRisk;
    }
  }
  const g45AvgThinPickRiskPct = Number((sumRoleG45 / 5).toFixed(2));
  const mostVulnerableRole = [...ROLES].sort(
    (a, b) => g45ByRoleThinPickRiskPct[b] - g45ByRoleThinPickRiskPct[a]
  )[0];

  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    seed,
    simulations,
    runtimeMs: Number((t1 - t0).toFixed(2)),
    reach,
    games,
    g45AvgThinPickRiskPct,
    g45ByRoleThinPickRiskPct,
    mostVulnerableRole,
  };
}
