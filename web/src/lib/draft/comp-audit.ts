import type {
  Bo5GamePlan,
  ChampionModelEntry,
  CompactTreeNode,
  DraftModelBundle,
  DraftTurnSlot,
  Empirical2026FirstSelection,
  FearlessBurnRecord,
  LaneCounter,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  SeriesFormat,
  ShowcaseGame,
  SynergyPair,
  TeamDossier,
} from "../types";
import { possessive, roleLabel } from "../i18n";
import {
  analyzeCompStructure,
  BALL_DELIVERY_PARTNERS,
  ENGAGE_TANK_SUPS,
  evaluateBotSupDuo,
  evaluateCompSynergySide,
  evaluateIncrementalPickSynergy,
  HIGH_ECON_CARRIES,
  HYPER_CARRY_BOTS,
  isLegalProRole,
  isTrueCarryThreat,
  isTruePrimaryTank,
  KNOCKUP_ENABLERS,
  LUCIAN_ENABLERS,
  MELEE_CHAMPS,
  PASSIVE_ENCHANTERS,
  PEEL_WARDEN_SUPS,
} from "../comp-synergy";
import { CANONICAL_DD_KEY_BY_LOWER } from "../champion-dd-keys";

import { ROLES, resolveTeamRolesAndFlex, type ResolvedPickRole } from "./turn-rules";

export interface TeamCompProfile {
  adPct: number;
  apPct: number;
  tankCount: number;
  earlyPower: number;
  midPower: number;
  latePower: number;
  tankiness: number;
  engage: number;
  rangePoke: number;
  offRoleChamps: Array<{ champion: string; role: Role; roleProb: number }>;
  champPhases: Array<{ champion: string; role: Role; early: number; mid: number; late: number }>;
}

export interface DraftEdgeBreakdown {
  pregameBaseProb: number;
  projectedProb: number;
  probBand: [number, number];
  probBandSource?: "block_bootstrap_b24" | "heuristic_fallback";
  bootstrapProbs?: number[];
  netDraftEdgePct: number;
  pregameBreakdown: {
    ourElo: number;
    oppElo: number;
    ourPlayerElo?: number;
    oppPlayerElo?: number;
    ourWhr?: number;
    oppWhr?: number;
    ourSrs?: number;
    oppSrs?: number;
    ourStrengthRating?: number;
    oppStrengthRating?: number;
    eloDeltaPct: number;
    sideDeltaPct: number;
    orderDeltaPct: number;
    formDeltaPct?: number;
    fpDecayApplied: boolean;
  };
  factorsPct: {
    comfortForm: number;
    duoSynergy: number;
    laneCounter: number;
    laneGd14: number;
    compStructure: number;
    fearlessPoolHealth: number;
    structuralGuard: number;
  };
  compDiagnostics: {
    ourDamageSplit: { ad: number; ap: number; tank: number };
    oppDamageSplit: { ad: number; ap: number; tank: number };
    ourEngage: number;
    ourFrontline: number;
    ourPrio: number;
    ourScaling: number;
    ourProfile: TeamCompProfile;
    oppProfile: TeamCompProfile;
    midJungleSynergyLabel: string;
    warnings: string[];
  };
}

export function evalCompScoreAndDiag(
  picks: string[],
  model: DraftModelBundle,
  _locale: Locale = "en",
  roleMap?: Partial<Record<Role, string>>
) {
  let ad = 0,
    ap = 0,
    mix = 0,
    tank = 0,
    trueTanks = 0,
    maxFront = 0,
    eng = 0,
    front = 0,
    peel = 0,
    range = 0,
    prio = 0,
    scale = 0,
    waveclear = 0,
    tankShred = 0,
    lockdownCc = 0,
    sidelane = 0,
    earlyOnly = 0,
    lateOnly = 0;
  const effRoleMap: Partial<Record<Role, string>> = roleMap ?? {};
  const champToRole = new Map<string, Role>();
  for (const r of ROLES) {
    if (effRoleMap[r]) champToRole.set(effRoleMap[r]!, r);
  }
  const struct = analyzeCompStructure({ picks, roleMap: effRoleMap, model });
  for (const c of picks) {
    const cm = model.champions[c];
    if (!cm) continue;
    const role = champToRole.get(c);
    const effDmg = c === "Seraphine" && role === "bot" ? "AP" : cm.damage;
    if (effDmg === "AD") ad++;
    else if (effDmg === "AP") ap++;
    else if (effDmg === "MIX") mix++;
    else if (effDmg === "TANK") tank++;
    if (isTruePrimaryTank(cm)) trueTanks++;
    if (cm.frontline > maxFront) maxFront = cm.frontline;
    eng += cm.engage;
    front += cm.frontline;
    peel += cm.peel;
    range += cm.range_poke;
    prio += cm.early_prio;
    scale += cm.scaling;
    waveclear += cm.waveclear ?? cm.range_poke;
    tankShred += cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    lockdownCc += cm.lockdown_cc ?? cm.engage;
    sidelane += cm.sidelane ?? (cm.archetype === "split_131" ? 3 : 0);
    if (cm.early_prio >= 3 && cm.scaling <= 1) earlyOnly++;
    if (cm.scaling >= 3 && cm.early_prio <= 1) lateOnly++;
  }
  const adW = struct.adW;
  const apW = struct.apW;
  const trueCarries = struct.trueCarries;
  let score = 0;
  const warnings: string[] = [];
  if (picks.length >= 3) {
    if ((adW >= 0.75 || mix >= 1) && (apW >= 0.75 || mix >= 2)) score += 0.16;
    if (picks.length >= 4 && trueCarries === 0) {
      score -= 0.28;
      warnings.push("Zero primary carries (0 AD/AP) — lacks sustained damage to close fights");
    } else if (
      adW >= 4.0 ||
      (picks.length >= 4 && adW >= 1.5 && apW < 0.5 && mix === 0) ||
      (picks.length >= 5 && adW >= 1.0 && apW < 0.5 && mix === 0)
    ) {
      score -= 0.22;
      warnings.push(
        adW >= 4.0
          ? "Heavy AD profile (4+ AD) — vulnerable to armor stacking"
          : "Full-AD profile (0 AP carries) — vulnerable to armor stacking"
      );
    } else if (
      apW >= 4.0 ||
      (picks.length >= 4 && apW >= 1.5 && adW < 0.5 && mix === 0) ||
      (picks.length >= 5 && apW >= 1.0 && adW < 0.5 && mix === 0)
    ) {
      score -= 0.2;
      warnings.push("Magic-heavy profile (0 AD carries) — needs physical DPS threat");
    }
  }
  if (picks.length >= 4) {
    if (front >= 4 && (trueTanks >= 1 || (front >= 5 && maxFront >= 2))) score += 0.12;
    else if (front <= 2 || (trueTanks === 0 && (front < 5 || maxFront <= 1))) {
      score -= 0.18;
      warnings.push("Fragile / tankless frontline — lacks reliable damage soak & facecheck");
    }
    if (eng >= 5) score += 0.1;
    else if (eng <= 2) {
      score -= 0.12;
      warnings.push("Low primary initiation — hard to force objective fights");
    }
    if (waveclear <= 4) {
      score -= 0.1;
      warnings.push("Low waveclear — vulnerable to siege and Baron stalls");
    }
    if (earlyOnly >= 2 && lateOnly >= 2) {
      score -= 0.08;
      warnings.push("Tempo identity conflict — early-cliff picks paired with late-scaling stackers");
    }
    if (prio <= 5) {
      score -= 0.12;
      warnings.push("Low early lane priority — 8:00 Voidgrubs & river contest at risk");
    } else if (prio >= 9) {
      score += 0.08;
    }
    if (scale >= 10 && trueCarries >= 1) score += 0.06;
  }
  return {
    score,
    adRaw: ad,
    apRaw: ap,
    mixRaw: mix,
    ad: adW,
    ap: apW,
    trueCarries,
    tank,
    trueTanks,
    maxFront,
    eng,
    front,
    peel,
    range,
    prio,
    scale,
    waveclear,
    tankShred,
    lockdownCc,
    sidelane,
    earlyOnly,
    lateOnly,
    warnings,
  };
}

function buildTeamCompProfileAndGuard(
  resolved: ResolvedPickRole[],
  lineup: Record<Role, PlayerProfile> | undefined,
  comp: ReturnType<typeof evalCompScoreAndDiag>,
  model: DraftModelBundle,
  _locale: Locale,
  oppPicks: string[] = []
): { profile: TeamCompProfile; guardLogit: number; offRoleWarnings: string[]; hasExtremeBreakdown: boolean } {
  const n = resolved.length;
  const offRoleChamps: Array<{ champion: string; role: Role; roleProb: number }> = [];
  const offRoleWarnings: string[] = [];
  const champPhases: Array<{ champion: string; role: Role; early: number; mid: number; late: number }> = [];
  let offRoleLogit = 0;

  for (const rp of resolved) {
    const cm = model.champions[rp.champion];
    if (!cm) continue;
    const roleProb = cm.role_probs[rp.primaryRole] ?? 0;

    // Normalize 0..3 traits to iTero-style 0..5.0 power bars
    const early = Number(Math.min(5, Math.max(0.6, cm.early_prio * 1.45 + 0.55)).toFixed(1));
    const late = Number(Math.min(5, Math.max(0.6, cm.scaling * 1.45 + 0.55)).toFixed(1));
    const mid = Number(
      Math.min(5, Math.max(0.8, (cm.early_prio * 0.45 + cm.scaling * 0.45 + cm.engage * 0.35) * 1.25 + 0.6)).toFixed(1)
    );
    champPhases.push({ champion: rp.champion, role: rp.primaryRole, early, mid, late });

    // Unified SSoT role-legality check (`isLegalProRole`): exempts >=1.5% empirical pro roles,
    // canonical ontology `prior_roles` (e.g. Karma MID, Gragas JGL, Taliyah JGL, Seraphine BOT),
    // and active starters with >=1 official stage game.
    if (!isLegalProRole(rp.champion, rp.primaryRole, model, lineup)) {
      offRoleChamps.push({ champion: rp.champion, role: rp.primaryRole, roleProb });
      const isJungle = rp.primaryRole === "jungle";
      const pen =
        roleProb < 0.005
          ? isJungle
            ? -0.45
            : -0.32
          : isJungle
            ? -0.34
            : -0.22;
      offRoleLogit += pen;
      offRoleWarnings.push(
        `Off-Role Alert: ${rp.champion} in ${rp.primaryRole.toUpperCase()} (${(roleProb * 100).toFixed(1)}% pro role fit)`
      );
    }
  }
  offRoleLogit = Math.max(-1.25, offRoleLogit);

  // Extreme structural breakdown guard (ZERO trigger on normal pro drafts — incl. balanced Worlds Poke/Siege;
  // cleanly catches 5-Support / 0-Carry / Full-AD Tankless / 5-OffRole troll comps!).
  let extremeCompLogit = 0;
  if (n >= 4) {
    const enemyTanks = oppPicks.filter((ec) => isTruePrimaryTank(model.champions[ec])).length;
    const isProPoke =
      comp.ad >= 0.75 &&
      comp.ap >= 0.75 &&
      comp.trueCarries >= 2 &&
      comp.range >= 10 &&
      (comp.peel >= 3 || comp.waveclear >= 10) &&
      offRoleLogit === 0;
    const isMonotypeAd =
      comp.trueCarries > 0 &&
      ((comp.ad >= 4.0 && comp.ap < 0.5) || (n >= 5 && comp.ad >= 1.0 && comp.ap < 0.5 && comp.mixRaw === 0));
    const isMonotypeAp =
      comp.trueCarries > 0 &&
      ((comp.ap >= 4.0 && comp.ad < 0.5) || (n >= 5 && comp.ap >= 1.0 && comp.ad < 0.5 && comp.mixRaw === 0));
    if (comp.trueCarries === 0) {
      extremeCompLogit -= 0.42;
    } else if (isMonotypeAd) {
      extremeCompLogit -= 0.34 + (enemyTanks >= 2 ? 0.12 : 0);
    } else if (isMonotypeAp) {
      extremeCompLogit -= 0.34 + (enemyTanks >= 2 ? 0.08 : 0);
    }
    if (comp.front === 0 && !isProPoke) {
      extremeCompLogit -= 0.32;
    } else if (
      n >= 5 &&
      (isMonotypeAd || isMonotypeAp) &&
      comp.trueTanks === 0 &&
      comp.front <= 2 &&
      comp.maxFront <= 1
    ) {
      extremeCompLogit -= 0.24;
    }
    if (comp.eng <= 1 && !isProPoke) extremeCompLogit -= 0.12;
  }

  const dmgTotal = comp.ad + comp.ap;
  const adPct = dmgTotal > 0 ? Math.round((comp.ad / dmgTotal) * 100) : 0;
  const apPct = dmgTotal > 0 ? 100 - adPct : 0;

  const avgOf = (vals: number[]) =>
    vals.length > 0 ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)) : 0;

  const tankiness = n > 0 ? Number(Math.min(5, ((comp.front + comp.peel * 0.28) / Math.max(1, n)) * 2.15).toFixed(1)) : 0;
  const engage = n > 0 ? Number(Math.min(5, (comp.eng / Math.max(1, n)) * 2.35).toFixed(1)) : 0;
  const rangePoke = n > 0 ? Number(Math.min(5, (comp.range / Math.max(1, n)) * 2.15).toFixed(1)) : 0;

  return {
    profile: {
      adPct,
      apPct,
      tankCount: comp.tank,
      earlyPower: avgOf(champPhases.map((p) => p.early)),
      midPower: avgOf(champPhases.map((p) => p.mid)),
      latePower: avgOf(champPhases.map((p) => p.late)),
      tankiness,
      engage,
      rangePoke,
      offRoleChamps,
      champPhases,
    },
    guardLogit: offRoleLogit + extremeCompLogit,
    offRoleWarnings,
    hasExtremeBreakdown: extremeCompLogit <= -0.34 || offRoleLogit <= -0.64,
  };
}

function computeRecentFormWr(team: TeamDossier | undefined): number {
  if (typeof team?.recent_form_wr === "number" && Number.isFinite(team.recent_form_wr)) {
    return team.recent_form_wr;
  }
  const log = team?.game_log;
  if (!log || log.length === 0) return 0;
  const tail = log.slice(-10);
  let wins = 0;
  for (const row of tail) {
    if (row[5] === 1) wins++;
  }
  return (wins + 3.0) / (tail.length + 6.0) - 0.5;
}

// Exact empirical mean of (early_prio * 0.25 + scaling * 0.25) across all 173 champions
// so partial drafts (e.g. 1 pick vs 0 picks) stay zero-centered with zero odd-turn oscillation.
const NEUTRAL_TEMPO_HARMONY = 1.0621;

function computeCompTempoHarmony(picks: string[], model: DraftModelBundle): number {
  if (picks.length === 0) return 0;
  let earlySum = 0;
  let scaleSum = 0;
  let earlyOnly = 0;
  let lateOnly = 0;
  let count = 0;
  for (const ch of picks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    count++;
    earlySum += cm.early_prio;
    scaleSum += cm.scaling;
    if (cm.early_prio >= 3 && cm.scaling <= 1) earlyOnly++;
    if (cm.scaling >= 3 && cm.early_prio <= 1) lateOnly++;
  }
  if (count === 0) return 0;
  const earlyAvg = earlySum / count;
  const scaleAvg = scaleSum / count;
  // Smooth continuous tempo clash penalty matching Python ETL & MCP (`0.08 * min(earlyOnly, lateOnly)`)
  const clashPen = 0.08 * Math.min(earlyOnly, lateOnly);
  const raw = earlyAvg * 0.25 + scaleAvg * 0.25 - NEUTRAL_TEMPO_HARMONY - clashPen;
  return raw * Math.min(1, count / 5);
}

function computeChampEloResid(picks: string[], model: DraftModelBundle): number {
  let sum = 0;
  for (const ch of picks) {
    sum += model.champions[ch]?.elo_adj_edge ?? 0;
  }
  return sum;
}

function computePregameStrengthComponents(
  ourTeam: TeamDossier | undefined,
  oppTeam: TeamDossier | undefined,
  ourLineup: Record<Role, PlayerProfile> | undefined,
  oppLineup: Record<Role, PlayerProfile> | undefined,
  model: DraftModelBundle
): {
  ourElo: number;
  oppElo: number;
  ourPlayerElo: number;
  oppPlayerElo: number;
  ourWhr: number;
  oppWhr: number;
  ourSrs: number;
  oppSrs: number;
  eloDiff400: number;
  playerEloDiff400: number;
  whrDiff: number;
  srsDiff: number;
  strengthLogit: number;
} {
  const w = model.logistic_weights;
  const priors = model.outcome_priors;
  const ourElo = ourTeam?.elo ?? 1500;
  const oppElo = oppTeam?.elo ?? 1500;
  const eloDiff400 = (ourElo - oppElo) / 400.0;

  const avgStarterPlayerElo = (
    team: TeamDossier | undefined,
    lineup: Record<Role, PlayerProfile> | undefined
  ): number => {
    const defElo = team?.tier === "tier2" ? 1380.0 : 1500.0;
    const eff = lineup ?? team?.active_lineup;
    if (!eff || !priors?.player_elo) return defElo;
    let sum = 0;
    let cnt = 0;
    for (const r of ROLES) {
      const pl = eff[r];
      if (!pl) continue;
      sum += priors.player_elo[pl.player_id] ?? defElo;
      cnt++;
    }
    return cnt > 0 ? sum / cnt : defElo;
  };

  const ourPlayerElo = avgStarterPlayerElo(ourTeam, ourLineup);
  const oppPlayerElo = avgStarterPlayerElo(oppTeam, oppLineup);
  const playerEloDiff400 = (ourPlayerElo - oppPlayerElo) / 400.0;

  const ourWhrDef = ourTeam?.tier === "tier2" ? -0.6 : 0.0;
  const oppWhrDef = oppTeam?.tier === "tier2" ? -0.6 : 0.0;
  const ourWhr = ourTeam && priors?.whr_team ? (priors.whr_team[ourTeam.team_id] ?? ourWhrDef) : 0;
  const oppWhr = oppTeam && priors?.whr_team ? (priors.whr_team[oppTeam.team_id] ?? oppWhrDef) : 0;
  const whrDiff = ourWhr - oppWhr;

  const ourSrs = ourTeam && priors?.srs_gd14 ? (priors.srs_gd14[ourTeam.team_id] ?? 0) : 0;
  const oppSrs = oppTeam && priors?.srs_gd14 ? (priors.srs_gd14[oppTeam.team_id] ?? 0) : 0;
  const srsDiff = ourSrs - oppSrs;

  const strengthLogit =
    w.elo_diff_400 * eloDiff400 +
    (w.player_elo_diff ?? 0) * playerEloDiff400 +
    (w.whr_team_diff ?? 0) * whrDiff +
    (w.srs_gd14_diff ?? 0) * srsDiff;

  return {
    ourElo,
    oppElo,
    ourPlayerElo,
    oppPlayerElo,
    ourWhr,
    oppWhr,
    ourSrs,
    oppSrs,
    eloDiff400,
    playerEloDiff400,
    whrDiff,
    srsDiff,
    strengthLogit,
  };
}

/**
 * STRICTLY SYMMETRIC, NON-NEGATIVE Elo-Deconfounded Live Draft Win-Impact
 * (`P(A, B) + P(B, A) === 1.0000` always, zero inverted weights, exact Python parity,
 * with real B=24 series-block bootstrap 90% confidence intervals!).
 */
export function computeEloDeconfoundedDraftEdge(params: {
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  gameNumber?: number;
  ourPicks: string[];
  oppPicks: string[];
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  burnedFearless?: Set<string>;
  comfortSlider?: number; // 0..100 (50 = exact fitted weights!)
  model: DraftModelBundle;
  locale?: Locale;
}): DraftEdgeBreakdown {
  const {
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourMapSide,
    ourIsFirstPick,
    gameNumber = 1,
    ourPicks,
    oppPicks,
    ourRoleOverrides,
    oppRoleOverrides,
    burnedFearless = new Set<string>(),
    comfortSlider = 50,
    model,
    locale = "en",
  } = params;

  const w = model.logistic_weights;
  const strength = computePregameStrengthComponents(ourTeam, oppTeam, ourLineup, oppLineup, model);
  const {
    ourElo,
    oppElo,
    ourPlayerElo,
    oppPlayerElo,
    ourWhr,
    oppWhr,
    ourSrs,
    oppSrs,
    eloDiff400,
    playerEloDiff400,
    whrDiff,
    srsDiff,
    strengthLogit,
  } = strength;
  const eloLogit = strengthLogit;
  const sideSign = ourMapSide === "blue" ? 1 : -1;
  const sideTerm = sideSign * w.map_side_blue;
  // Kim Jeong-soo (LCK) Fearless Game 3-5 attenuation: FP1 loses edge as S-tier OPs burn
  const fpGameFactor = gameNumber >= 3 ? 0.65 : 1.0;
  const fpSign = (ourIsFirstPick ? 1 : -1) * fpGameFactor;
  const fpTerm = fpSign * w.first_pick_order;
  const recentFormDiff = computeRecentFormWr(ourTeam) - computeRecentFormWr(oppTeam);
  const formLogit = (w.recent_form_wr ?? 0) * recentFormDiff;

  // Strictly zero-intercept base logit clamped symmetrically to [-3, +3] (identical to totalLogit & MCP)
  // so empty drafts ([] vs []) ALWAYS yield exact 0.00pp Draft Impact and P(A,B)+P(B,A) === 1.0000!
  const baseLogitRaw = eloLogit + sideTerm + fpTerm + formLogit;
  const baseLogit = Math.max(-3.0, Math.min(3.0, baseLogitRaw));
  const pregameBaseProb = 1 / (1 + Math.exp(-baseLogit));
  const pregameDeltaPct = (pregameBaseProb - 0.5) * 100;
  const baseScale = Math.abs(baseLogitRaw) > 1e-6 ? pregameDeltaPct / baseLogitRaw : 0;
  const avgStarterBase = (ourPlayerElo + oppPlayerElo) / 2;
  // 400 / ln(10) = 173.7178 is the FULL Elo difference (E_our - E_opp), so each side takes half!
  const halfSpread = strengthLogit * (400 / Math.LN10) * 0.5;
  const pregameBreakdown = {
    ourElo: Math.round(ourElo),
    oppElo: Math.round(oppElo),
    ourPlayerElo: Math.round(ourPlayerElo),
    oppPlayerElo: Math.round(oppPlayerElo),
    ourWhr: Number(ourWhr.toFixed(2)),
    oppWhr: Number(oppWhr.toFixed(2)),
    ourSrs: Math.round(ourSrs * 1000),
    oppSrs: Math.round(oppSrs * 1000),
    ourStrengthRating: Math.round(avgStarterBase + halfSpread),
    oppStrengthRating: Math.round(avgStarterBase - halfSpread),
    eloDeltaPct: Number((eloLogit * baseScale).toFixed(2)),
    sideDeltaPct: Number((sideTerm * baseScale).toFixed(2)),
    orderDeltaPct: Number((fpTerm * baseScale).toFixed(2)),
    formDeltaPct: Number((formLogit * baseScale).toFixed(2)),
    fpDecayApplied: gameNumber >= 3 && Math.abs(w.first_pick_order) > 1e-6,
  };

  // At slider=50 (default), comfortMul === 1.0 (EXACT Python training formula!).
  // Away from 50, spans 0.25x .. 1.75x so Meta/Comfort slider shifts carry real weight!
  const comfortMul = 0.25 + (comfortSlider / 100) * 1.5;

  const ourResolved = resolveTeamRolesAndFlex(
    ourPicks,
    model,
    ourTeam,
    ourLineup,
    locale,
    ourRoleOverrides
  ).resolvedPicks;
  const oppResolved = resolveTeamRolesAndFlex(
    oppPicks,
    model,
    oppTeam,
    oppLineup,
    locale,
    oppRoleOverrides
  ).resolvedPicks;

  const calcComfortAndStress = (
    resolved: ResolvedPickRole[],
    lineup: Record<Role, PlayerProfile> | undefined
  ) => {
    let cScore = 0;
    let stress = 0;
    for (const rp of resolved) {
      const pl = lineup?.[rp.primaryRole];
      const pe = pl?.pool.find((p) => p.champion === rp.champion);
      const games = pe?.games ?? 0;
      const ebWr = pe?.eb_wr ?? 0.5;
      // Exact Python formula: c_wr + min(1, cg/5)*0.12 (ZERO uncalibrated metaEdge/hotBonus injection!)
      const playerComfort = (ebWr - 0.5) + Math.min(1, games / 5) * 0.12;
      cScore += comfortMul * playerComfort;

      if (pl && games === 0 && burnedFearless.size > 0) {
        const top3Burned = pl.pool.slice(0, 3).filter((x) => burnedFearless.has(x.champion)).length;
        if (top3Burned >= 2) stress -= 0.12 * top3Burned;
      }
    }
    return { cScore, stress };
  };

  const ourCS = calcComfortAndStress(ourResolved, ourLineup);
  const oppCS = calcComfortAndStress(oppResolved, oppLineup);

  const synMap = new Map<string, number>();
  for (const sp of model.synergy_pairs) {
    synMap.set(`${sp.a}|${sp.b}`, sp.elo_edge);
  }
  const calcSyn = (picks: string[]) => {
    let s = 0;
    const sorted = [...picks].sort();
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        s += synMap.get(`${sorted[i]}|${sorted[j]}`) ?? 0;
      }
    }
    return s;
  };
  const ourSyn = calcSyn(ourPicks);
  const oppSyn = calcSyn(oppPicks);

  const ctrMap = new Map<string, { elo: number; gd14: number }>();
  for (const lc of model.lane_counters) {
    // Shrink GD@14 identically to Python: (sum / (gn + 6)) / 1000 = avg_gd14 * (gn / (gn + 6)) / 1000
    const shrink = lc.games / (lc.games + 6.0);
    const gd = ((lc.avg_gd14 ?? 0) * shrink) / 1000.0;
    ctrMap.set(`${lc.role}|${lc.champ}|${lc.vs}`, { elo: lc.elo_edge, gd14: gd });
    ctrMap.set(`${lc.role}|${lc.vs}|${lc.champ}`, { elo: -lc.elo_edge, gd14: -gd });
  }

  let laneCtrDiff = 0;
  let laneGd14Diff = 0;
  for (const r of ROLES) {
    const ourC = ourResolved.find((x) => x.primaryRole === r)?.champion;
    const oppC = oppResolved.find((x) => x.primaryRole === r)?.champion;
    if (ourC && oppC) {
      const mEntry = ctrMap.get(`${r}|${ourC}|${oppC}`);
      if (mEntry) {
        laneCtrDiff += mEntry.elo;
        laneGd14Diff += mEntry.gd14;
      }
    }
  }

  const ourRoleMapObj: Partial<Record<Role, string>> = {};
  for (const rp of ourResolved) {
    if (!ourRoleMapObj[rp.primaryRole]) ourRoleMapObj[rp.primaryRole] = rp.champion;
  }
  const oppRoleMapObj: Partial<Record<Role, string>> = {};
  for (const rp of oppResolved) {
    if (!oppRoleMapObj[rp.primaryRole]) oppRoleMapObj[rp.primaryRole] = rp.champion;
  }
  const ourComp = evalCompScoreAndDiag(ourPicks, model, locale, ourRoleMapObj);
  const oppComp = evalCompScoreAndDiag(oppPicks, model, locale, oppRoleMapObj);
  const ourGuardInfo = buildTeamCompProfileAndGuard(ourResolved, ourLineup, ourComp, model, locale, oppPicks);
  const oppGuardInfo = buildTeamCompProfileAndGuard(oppResolved, oppLineup, oppComp, model, locale, ourPicks);
  if (ourGuardInfo.offRoleWarnings.length > 0) {
    ourComp.warnings.unshift(...ourGuardInfo.offRoleWarnings);
  }

  const rawOurTempo = computeCompTempoHarmony(ourPicks, model);
  const rawOppTempo = computeCompTempoHarmony(oppPicks, model);
  // Symmetric troll-comp sanity: never credit positive tempo harmony to a 0-carry / 5-support / Full-AD tankless breakdown
  const effOurTempo = ourGuardInfo.hasExtremeBreakdown ? Math.min(0, rawOurTempo) : rawOurTempo;
  const effOppTempo = oppGuardInfo.hasExtremeBreakdown ? Math.min(0, rawOppTempo) : rawOppTempo;
  let compTempoDiff = effOurTempo - effOppTempo;
  if (ourGuardInfo.hasExtremeBreakdown && !oppGuardInfo.hasExtremeBreakdown) {
    compTempoDiff = Math.min(0, compTempoDiff);
  } else if (!ourGuardInfo.hasExtremeBreakdown && oppGuardInfo.hasExtremeBreakdown) {
    compTempoDiff = Math.max(0, compTempoDiff);
  }
  const champResidDiff =
    computeChampEloResid(ourPicks, model) - computeChampEloResid(oppPicks, model);

  const lComfort = w.comfort_form * (ourCS.cScore - oppCS.cScore);
  const lChampResid = (w.champ_elo_resid ?? 0) * champResidDiff;
  const lSyn = w.duo_synergy * (ourSyn - oppSyn);
  const lCtr = w.lane_counter * laneCtrDiff;
  const lGd14 = (w.lane_gd14 ?? 0) * laneGd14Diff;
  const lComp = w.comp_structure * (ourComp.score - oppComp.score);
  const lCompTempo = (w.comp_tempo_harmony ?? 0) * compTempoDiff;
  const lStress = w.fearless_pool_health * (ourCS.stress - oppCS.stress);
  const lGuard = ourGuardInfo.guardLogit - oppGuardInfo.guardLogit;

  const draftLogit =
    lComfort + lChampResid + lSyn + lCtr + lGd14 + lComp + lCompTempo + lStress + lGuard;
  const totalLogit = Math.max(-3.0, Math.min(3.0, baseLogitRaw + draftLogit));
  const projectedProb = 1 / (1 + Math.exp(-totalLogit));
  const rawNetDraftEdgePct = (projectedProb - pregameBaseProb) * 100;
  const netDraftEdgePct = Number(rawNetDraftEdgePct.toFixed(2));

  const sumAbsLogit =
    Math.abs(lComfort + lChampResid) +
    Math.abs(lSyn) +
    Math.abs(lCtr) +
    Math.abs(lGd14) +
    Math.abs(lComp + lCompTempo) +
    Math.abs(lStress) +
    Math.abs(lGuard);
  const deriv = pregameBaseProb * (1 - pregameBaseProb) * 100;
  // Exact secant scaling without artificial [0.5, 1.5] clamp so factor rows ALWAYS sum to netDraftEdgePct
  const scaleFactor =
    sumAbsLogit > 1e-6 && Math.abs(draftLogit) > 1e-4 && deriv > 1e-6
      ? rawNetDraftEdgePct / (draftLogit * deriv)
      : 1;

  const toPct = (lVal: number) => Number((lVal * deriv * scaleFactor).toFixed(2));

  const ourJgl = ourResolved.find((x) => x.primaryRole === "jungle")?.champion;
  const ourMid = ourResolved.find((x) => x.primaryRole === "mid")?.champion;
  const isSeason16Edge = ourTeam?.has_2026 !== false || oppTeam?.has_2026 !== false;
  const midJglHasOffRole = ourGuardInfo.profile.offRoleChamps.some(
    (o) => o.role === "jungle" || o.role === "mid"
  );
  let midJungleLabel =
    ourJgl && !ourMid
      ? `${ourJgl} locked — awaiting Mid lock`
      : !ourJgl && ourMid
        ? `${ourMid} locked — awaiting Jungle lock`
        : "Awaiting Mid + Jungle lock";
  if (ourJgl && ourMid) {
    const jc = model.champions[ourJgl];
    const mc = model.champions[ourMid];
    const pairPrio = (jc?.early_prio ?? 1) + (mc?.early_prio ?? 1);
    const pairEngage = (jc?.engage ?? 0) + (mc?.engage ?? 0);
    const pairScale = (jc?.scaling ?? 2) + (mc?.scaling ?? 2);
    if (midJglHasOffRole) {
      midJungleLabel = `${ourJgl} + ${ourMid}: Off-Role Mid–Jungle — No 2v2 River Priority`;
    } else if (pairPrio >= 5) {
      midJungleLabel = `${ourJgl} + ${ourMid}: High 2v2 River Priority (${isSeason16Edge ? "8:00" : "6:00"} Voidgrubs ready)`;
    } else if ((jc?.early_prio ?? 1) >= 3 && (mc?.early_prio ?? 1) <= 1) {
      midJungleLabel = `${ourJgl} + ${ourMid}: Tempo Mismatch (Proactive jungler with low-prio mid)`;
      ourComp.warnings.push("Mid–Jungle Tempo Mismatch: proactive jungler lacks mid wave shove");
    } else if (pairEngage >= 4) {
      midJungleLabel = `${ourJgl} + ${ourMid}: Lv6 Engage & Skirmish 2v2 (play around ultimate spike)`;
    } else if (pairScale >= 5) {
      midJungleLabel = `${ourJgl} + ${ourMid}: Controlled Scaling 2v2 (concede early river, spike at 2 items)`;
    } else {
      midJungleLabel = `${ourJgl} + ${ourMid}: Balanced 2v2 Skirmish (wave-state dependent)`;
    }
  }

  // Real B=24 series-block bootstrap 90% confidence interval (P5..P95), strictly symmetric:
  // P_b(A, B) + P_b(B, A) === 1.0 for every replicate b = 1..24!
  let probBand: [number, number];
  let probBandSource: "block_bootstrap_b24" | "heuristic_fallback" = "heuristic_fallback";
  let bootstrapProbs: number[] | undefined;

  const boot = model.outcome_bootstrap;
  if (boot && Array.isArray(boot.weights) && boot.weights.length >= 4 && boot.feature_order.length > 0) {
    const featMap: Record<string, number> = {
      elo_diff_400: eloDiff400,
      map_side_blue: sideSign,
      first_pick_order: fpSign,
      comfort_form: ourCS.cScore - oppCS.cScore,
      duo_synergy: ourSyn - oppSyn,
      lane_counter: laneCtrDiff,
      lane_gd14: laneGd14Diff,
      comp_structure: ourComp.score - oppComp.score,
      fearless_pool_health: ourCS.stress - oppCS.stress,
      recent_form_wr: recentFormDiff,
      comp_tempo_harmony: compTempoDiff,
      champ_elo_resid: champResidDiff,
      player_elo_diff: playerEloDiff400,
      whr_team_diff: whrDiff,
      srs_gd14_diff: srsDiff,
    };
    const xVec = boot.feature_order.map((fn) => featMap[fn] ?? 0);
    const probsB = boot.weights.map((wRow) => {
      let zB = lGuard;
      for (let idx = 0; idx < xVec.length; idx++) {
        zB += (wRow[idx] ?? 0) * xVec[idx];
      }
      const zClamped = Math.max(-3.0, Math.min(3.0, zB));
      return 1 / (1 + Math.exp(-zClamped));
    });
    bootstrapProbs = probsB;
    const sortedB = [...probsB].sort((a, b) => a - b);
    const pctAt = (q: number) => {
      const pos = q * (sortedB.length - 1);
      const loI = Math.floor(pos);
      const hiI = Math.ceil(pos);
      const frac = pos - loI;
      return sortedB[loI] * (1 - frac) + sortedB[hiI] * frac;
    };
    let loB = Math.min(pctAt(0.05), projectedProb);
    let hiB = Math.max(pctAt(0.95), projectedProb);
    if (hiB - loB < 0.004) {
      loB = Math.max(0.02, projectedProb - 0.01);
      hiB = Math.min(0.98, projectedProb + 0.01);
    }
    probBand = [
      Number(Math.max(0.02, loB).toFixed(4)),
      Number(Math.min(0.98, hiB).toFixed(4)),
    ];
    probBandSource = "block_bootstrap_b24";
  } else {
    const remainingSlots = Math.max(0, 10 - (ourPicks.length + oppPicks.length));
    const bandHalf = 0.035 + remainingSlots * 0.008;
    probBand = [
      Number(Math.max(0.05, projectedProb - bandHalf).toFixed(4)),
      Number(Math.min(0.95, projectedProb + bandHalf).toFixed(4)),
    ];
  }

  return {
    pregameBaseProb: Number(pregameBaseProb.toFixed(4)),
    projectedProb: Number(projectedProb.toFixed(4)),
    probBand,
    probBandSource,
    bootstrapProbs,
    netDraftEdgePct,
    pregameBreakdown,
    factorsPct: {
      comfortForm: toPct(lComfort + lChampResid),
      duoSynergy: toPct(lSyn),
      laneCounter: toPct(lCtr),
      laneGd14: toPct(lGd14),
      compStructure: toPct(lComp + lCompTempo),
      fearlessPoolHealth: toPct(lStress),
      structuralGuard: toPct(lGuard),
    },
    compDiagnostics: {
      ourDamageSplit: { ad: ourComp.ad, ap: ourComp.ap, tank: ourComp.tank },
      oppDamageSplit: { ad: oppComp.ad, ap: oppComp.ap, tank: oppComp.tank },
      ourEngage: ourComp.eng,
      ourFrontline: ourComp.front,
      ourPrio: ourComp.prio,
      ourScaling: ourComp.scale,
      ourProfile: ourGuardInfo.profile,
      oppProfile: oppGuardInfo.profile,
      midJungleSynergyLabel: midJungleLabel,
      warnings: ourComp.warnings,
    },
  };
}


export type RoFsCellKey = "blue_fp" | "blue_sp" | "red_fp" | "red_sp";
export type RoFsCoreChoiceId = "blue_map" | "red_map" | "first_pick" | "second_pick";

export interface RoFsCoreTerminalCell {
  ourWinProb: number;
  ourWins: number;
  ourGames: number;
  oppWins: number;
  oppGames: number;
}

export interface RoFsCoreSolution {
  terminalMatrix: Record<RoFsCellKey, RoFsCoreTerminalCell>;
  recommendedChoiceId: RoFsCoreChoiceId;
  branchFloors: Record<RoFsCoreChoiceId, { floorProb: number; bestProb: number; chosenCell: RoFsCellKey }>;
}

/**
 * Shared strictly symmetric 2026 Riot First Selection 2-Stage Minimax core (`priorStrength = 6`).
 * Used by BOTH `solve2026RoFsMinimax` and `advise2026FirstSelection` so Stage Whiteboard,
 * Scouting, Prep Brief, Live Draft, and Printable Stage Sheet NEVER contradict each other.
 * Guarantees exact symmetry `P_us(side, fp) + P_opp(!side, !fp) === 1.0000` across Games 1–5,
 * and differentiates Fearless Games 3–5 via symmetric per-role pool-depth & SP5 counter leverage
 * even when logistic `w.first_pick_order === 0.0`.
 */
export function compute2026RoFsMinimaxCore(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  gameNumber: number;
  selector: "us" | "opp";
  burnedFearless?: Set<string>;
  model: DraftModelBundle;
}): RoFsCoreSolution {
  const { ourTeam, oppTeam, ourLineup, oppLineup, gameNumber, selector, burnedFearless, model } = params;
  const w = model.logistic_weights;
  const strength = computePregameStrengthComponents(ourTeam, oppTeam, ourLineup, oppLineup, model);
  const fpGameFactor = gameNumber >= 3 ? 0.65 : 1.0;

  // Game 3–5 Hard Fearless depth & SP5 counter-pick leverage (strictly symmetric under Us <-> Opp swap!)
  const depthScale = gameNumber >= 5 ? 1.0 : gameNumber === 4 ? 0.85 : gameNumber === 3 ? 0.5 : 0.0;
  const effOurLineup = ourLineup ?? ourTeam.active_lineup;
  const effOppLineup = oppLineup ?? oppTeam.active_lineup;
  const remainingComfortFor = (lineup: Record<Role, PlayerProfile>, r: Role): number => {
    const pl = lineup[r];
    if (!pl) return 5;
    if (!burnedFearless || burnedFearless.size === 0) return pl.comfort_count_ge3 ?? 5;
    return pl.pool.filter((p) => p.games >= 3 && !burnedFearless.has(p.champion)).length;
  };
  const soloRoles: Role[] = ["top", "mid", "support"];
  const ourShallow = soloRoles.filter((r) => remainingComfortFor(effOurLineup, r) <= 4).length;
  const oppShallow = soloRoles.filter((r) => remainingComfortFor(effOppLineup, r) <= 4).length;
  const ourAvgComfort =
    ROLES.reduce((acc, r) => acc + remainingComfortFor(effOurLineup, r), 0) / 5;
  const oppAvgComfort =
    ROLES.reduce((acc, r) => acc + remainingComfortFor(effOppLineup, r), 0) / 5;
  const fearlessPoolLogit = Math.max(
    -0.1,
    Math.min(0.1, (ourAvgComfort - oppAvgComfort) * 0.025 * depthScale)
  );
  const fearlessSpLeverage = (0.045 + 0.015 * (ourShallow + oppShallow)) * depthScale;

  const oppositeCell = (k: RoFsCellKey): RoFsCellKey => {
    if (k === "blue_fp") return "red_sp";
    if (k === "blue_sp") return "red_fp";
    if (k === "red_fp") return "blue_sp";
    return "blue_fp";
  };

  const cellConfig: Record<RoFsCellKey, { side: MapSide; fp: boolean }> = {
    blue_fp: { side: "blue", fp: true },
    blue_sp: { side: "blue", fp: false },
    red_fp: { side: "red", fp: true },
    red_sp: { side: "red", fp: false },
  };

  const priorStrength = 6;
  const maxTeamAdjLogit = 0.44;
  const terminalMatrix = {} as Record<RoFsCellKey, RoFsCoreTerminalCell>;

  (["blue_fp", "blue_sp", "red_fp", "red_sp"] as const).forEach((key) => {
    const { side, fp } = cellConfig[key];
    const oppKey = oppositeCell(key);

    const baseLogit =
      strength.strengthLogit +
      (side === "blue" ? 1 : -1) * w.map_side_blue +
      (fp ? 1 : -1) * w.first_pick_order * fpGameFactor +
      (fp ? -1 : 1) * fearlessSpLeverage +
      fearlessPoolLogit;

    const ourCell = ourTeam.explorer.side_order_matrix[key] ?? { games: 0, wins: 0, wr: 0.5 };
    const oppCell = oppTeam.explorer.side_order_matrix[oppKey] ?? { games: 0, wins: 0, wr: 0.5 };

    const ourOverallWr = ourTeam.macro.games > 0 ? ourTeam.macro.wins / ourTeam.macro.games : 0.5;
    const oppOverallWr = oppTeam.macro.games > 0 ? oppTeam.macro.wins / oppTeam.macro.games : 0.5;

    // Center side-specific shrinkage on league-side-expected WR so global Blue advantage
    // (`w.map_side_blue`) is NEVER double-counted while preserving exact Us<->Opp symmetry!
    const clipWr = (p: number) => Math.min(0.95, Math.max(0.05, p));
    const logitWr = (p: number) => Math.log(clipWr(p) / (1 - clipWr(p)));
    const sigWr = (z: number) => 1 / (1 + Math.exp(-z));
    const sideSign = side === "blue" ? 1 : -1;
    const ourExpCellWr = sigWr(logitWr(ourOverallWr) + sideSign * w.map_side_blue);
    const oppExpCellWr = sigWr(logitWr(oppOverallWr) - sideSign * w.map_side_blue);

    const ourShrunkDelta =
      ourCell.games > 0
        ? (ourCell.wins - ourCell.games * ourExpCellWr) / (ourCell.games + priorStrength)
        : 0;
    const oppShrunkDelta =
      oppCell.games > 0
        ? (oppCell.wins - oppCell.games * oppExpCellWr) / (oppCell.games + priorStrength)
        : 0;

    const rawAdj = (ourShrunkDelta - oppShrunkDelta) * 2.6;
    const adjLogit = Math.max(-maxTeamAdjLogit, Math.min(maxTeamAdjLogit, rawAdj));
    const prob = 1 / (1 + Math.exp(-(baseLogit + adjLogit)));

    terminalMatrix[key] = {
      ourWinProb: Number(prob.toFixed(4)),
      ourWins: ourCell.wins,
      ourGames: ourCell.games,
      oppWins: oppCell.wins,
      oppGames: oppCell.games,
    };
  });

  const branchPairs: Record<RoFsCoreChoiceId, [RoFsCellKey, RoFsCellKey]> =
    selector === "us"
      ? {
          blue_map: ["blue_sp", "blue_fp"],
          first_pick: ["red_fp", "blue_fp"],
          second_pick: ["red_sp", "blue_sp"],
          red_map: ["red_sp", "red_fp"],
        }
      : {
          blue_map: ["red_fp", "red_sp"],
          first_pick: ["blue_sp", "red_sp"],
          second_pick: ["blue_fp", "red_fp"],
          red_map: ["blue_fp", "blue_sp"],
        };

  const branchFloors = {} as RoFsCoreSolution["branchFloors"];
  const choices: RoFsCoreChoiceId[] = ["blue_map", "first_pick", "second_pick", "red_map"];
  for (const cid of choices) {
    const [cellA, cellB] = branchPairs[cid];
    const pA = terminalMatrix[cellA].ourWinProb;
    const pB = terminalMatrix[cellB].ourWinProb;
    const chosenCell =
      selector === "us" ? (pA <= pB ? cellA : cellB) : pA >= pB ? cellA : cellB;
    const floorProb = terminalMatrix[chosenCell].ourWinProb;
    const bestProb = selector === "us" ? Math.max(pA, pB) : floorProb;
    branchFloors[cid] = { floorProb, bestProb, chosenCell };
  }

  const sorted = [...choices].sort((a, b) =>
    selector === "us"
      ? branchFloors[b].floorProb - branchFloors[a].floorProb
      : branchFloors[a].floorProb - branchFloors[b].floorProb
  );

  return {
    terminalMatrix,
    recommendedChoiceId: sorted[0],
    branchFloors,
  };
}

export interface FirstSelectionRecommendation {
  recommendedChoice: "blue_map" | "first_pick" | "second_pick_counter";
  headline: string;
  rationale: string;
  empiricalSummary: {
    blueWr2026: number;
    redWr2026: number;
    fpWr2026: number;
    spWr2026: number;
    openPatchOps: number;
    pinchedEnemyNote: string | null;
  };
  options: Array<{
    id: "blue_map" | "first_pick" | "second_pick_counter";
    label: string;
    empiricalStat: string;
    note: string;
  }>;
}

/**
 * HONEST Empirical 2026 First Selection Brief unified with `solve2026RoFsMinimax`!
 * Surfaces real 2026 GRID side/order win rates, team splits, open S-tier OPs, and Fearless pinches,
 * and delegates its primary recommendation to `compute2026RoFsMinimaxCore` when both teams are provided.
 */
export function advise2026FirstSelection(params: {
  gameNumber: number;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  burnedFearless: Set<string>;
  model: DraftModelBundle;
  empirical2026?: Empirical2026FirstSelection;
  locale?: Locale;
}): FirstSelectionRecommendation {
  const {
    gameNumber,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    burnedFearless,
    model,
    empirical2026,
  } = params;

  const total2026Games = empirical2026?.total_2026_games ?? 400;
  const blueWr2026 = empirical2026?.blue.wr ?? 0.5425;
  const redWr2026 = empirical2026?.red.wr ?? 0.4575;
  const fpWr2026 = empirical2026?.fp.wr ?? 0.5225;
  const spWr2026 = empirical2026?.sp.wr ?? 0.4775;

  const ourBlue = ourTeam?.macro.blue_side;
  const ourRed = ourTeam?.macro.red_side;
  const ourFp = ourTeam?.macro.first_pick_order;
  const ourSp = ourTeam?.macro.second_pick_order;

  const openPatchOps = Object.values(model.champions).filter(
    (c) => !burnedFearless.has(c.name) && c.patch_presence >= 0.5
  ).length;

  let pinchedEnemyNote: string | null = null;
  let pinchedCount = 0;
  if (oppLineup && gameNumber >= 3) {
    for (const r of ["top", "mid", "support"] as Role[]) {
      const pl = oppLineup[r];
      if (!pl) continue;
      const remComfort = pl.pool.filter(
        (p) => p.games >= 3 && !burnedFearless.has(p.champion)
      ).length;
      if (remComfort <= 2) {
        pinchedCount++;
        pinchedEnemyNote = `${pl.player_name} (${r.toUpperCase()}) is down to ${remComfort} unburned comfort pick(s)`;
      }
    }
  }

  const oppRetainRate = oppTeam?.coach_dna.first_selection_2026.retained_first_pick_rate;
  const oppRetainStr =
    oppRetainRate !== null && oppRetainRate !== undefined
      ? `${oppTeam?.team_name} takes FP1 ${Math.round(oppRetainRate * 100)}% post-loss`
      : `2026 league-wide FP1 WR: ${(fpWr2026 * 100).toFixed(1)}%`;

  // Unify primary recommendation directly with `compute2026RoFsMinimaxCore` when both teams are available
  let recommendedChoice: FirstSelectionRecommendation["recommendedChoice"] = "blue_map";
  let minimaxCore: RoFsCoreSolution | null = null;
  if (ourTeam && oppTeam) {
    minimaxCore = compute2026RoFsMinimaxCore({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      gameNumber,
      selector: "us",
      burnedFearless,
      model,
    });
    if (minimaxCore.recommendedChoiceId === "blue_map") {
      recommendedChoice = "blue_map";
    } else if (minimaxCore.recommendedChoiceId === "first_pick") {
      recommendedChoice = "first_pick";
    } else if (minimaxCore.recommendedChoiceId === "second_pick") {
      recommendedChoice = "second_pick_counter";
    } else {
      // If `red_map` topped 4-branch minimax, align with highest-floor choice among the 3 standard options
      const three: Array<[FirstSelectionRecommendation["recommendedChoice"], number]> = [
        ["blue_map", minimaxCore.branchFloors.blue_map.floorProb],
        ["first_pick", minimaxCore.branchFloors.first_pick.floorProb],
        ["second_pick_counter", minimaxCore.branchFloors.second_pick.floorProb],
      ];
      three.sort((a, b) => b[1] - a[1]);
      recommendedChoice = three[0][0];
    }
  } else if (gameNumber >= 3 && pinchedCount >= 1) {
    recommendedChoice = "second_pick_counter";
  } else if (openPatchOps >= 5 && (ourFp?.wr ?? 0.5) - (ourSp?.wr ?? 0.5) >= 0.08) {
    recommendedChoice = "first_pick";
  }

  const floorNote = (cid: RoFsCoreChoiceId) =>
    minimaxCore
      ? ` · Minimax floor ${(minimaxCore.branchFloors[cid].floorProb * 100).toFixed(1)}%`
      : "";

  const options: FirstSelectionRecommendation["options"] = [
    {
      id: "blue_map",
      label: "Claim Blue Map Side",
      empiricalStat: `2026: ${(blueWr2026 * 100).toFixed(1)}% Blue (${ourBlue ? `Team: ${ourBlue.wins}-${ourBlue.games - ourBlue.wins}` : `n=${total2026Games}`})${floorNote("blue_map")}`,
      note: `Blue side carries a +${((blueWr2026 - redWr2026) * 100).toFixed(1)}pp empirical 2026 edge (${ourRed ? `our Red record: ${ourRed.wins}-${ourRed.games - ourRed.wins}` : `n=${total2026Games} 2026 games`}).`,
    },
    {
      id: "first_pick",
      label: "Claim 1st Pick Priority (FP1)",
      empiricalStat: `2026: ${(fpWr2026 * 100).toFixed(1)}% FP · ${openPatchOps} OPs open${floorNote("first_pick")}`,
      note: `${openPatchOps} S-tier patch OPs still unburned · ${oppRetainStr}.`,
    },
    {
      id: "second_pick_counter",
      label: "Claim 2nd Pick (SP5 Final Counter)",
      empiricalStat: `2026: ${(spWr2026 * 100).toFixed(1)}% SP (${ourSp ? `Team: ${ourSp.wins}-${ourSp.games - ourSp.wins}` : `n=${total2026Games}`})${floorNote("second_pick")}`,
      note:
        pinchedEnemyNote ??
        "Grants Phase-2 opening ban + SP5 final counter-pick (highest leverage in Fearless Games 3–5).",
    },
  ];

  // Move recommended choice to front for clear hierarchy
  options.sort((a, b) => (a.id === recommendedChoice ? -1 : b.id === recommendedChoice ? 1 : 0));
  const best = options[0];

  return {
    recommendedChoice,
    headline: best.label,
    rationale: best.note,
    empiricalSummary: {
      blueWr2026,
      redWr2026,
      fpWr2026,
      spWr2026,
      openPatchOps,
      pinchedEnemyNote,
    },
    options,
  };
}

