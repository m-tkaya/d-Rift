import type {
  Bo5GamePlan,
  ChampionModelEntry,
  DraftModelBundle,
  DraftTurnSlot,
  Empirical2026FirstSelection,
  FearlessBurnRecord,
  LaneCounter,
  Locale,
  MapSide,
  PlayerProfile,
  Role,
  ShowcaseGame,
  SynergyPair,
  TeamDossier,
} from "./types";
import { roleLabel } from "./i18n";
import {
  BALL_DELIVERY_PARTNERS,
  ENGAGE_TANK_SUPS,
  evaluateCompSynergySide,
  evaluateIncrementalPickSynergy,
  HIGH_ECON_CARRIES,
  isTruePrimaryTank,
  LUCIAN_ENABLERS,
  MELEE_CHAMPS,
  PASSIVE_ENCHANTERS,
} from "./comp-synergy";

export const ROLES: Role[] = ["top", "jungle", "mid", "bot", "support"];

const ROLE_PERMS: Role[][] = (() => {
  const out: Role[][] = [];
  const permute = (arr: Role[], m: Role[] = []) => {
    if (arr.length === 0) {
      out.push(m);
    } else {
      for (let i = 0; i < arr.length; i++) {
        const curr = arr.slice();
        const next = curr.splice(i, 1);
        permute(curr, m.concat(next));
      }
    }
  };
  permute(ROLES);
  return out;
})();

/**
 * Build exact 20-action tournament schedule under 2026 First Selection rules.
 * `fpTeamId` acts in FP slots; `spTeamId` acts in SP slots, completely decoupled from Blue/Red map side.
 */
export function build20TurnSchedule(fpTeamId: string, spTeamId: string): DraftTurnSlot[] {
  const spec: Array<[1 | 2, "ban" | "pick", "FP" | "SP", string]> = [
    [1, "ban", "FP", "FP B1"],
    [1, "ban", "SP", "SP B1"],
    [1, "ban", "FP", "FP B2"],
    [1, "ban", "SP", "SP B2"],
    [1, "ban", "FP", "FP B3"],
    [1, "ban", "SP", "SP B3"],
    [1, "pick", "FP", "FP P1"],
    [1, "pick", "SP", "SP P1"],
    [1, "pick", "SP", "SP P2"],
    [1, "pick", "FP", "FP P2"],
    [1, "pick", "FP", "FP P3"],
    [1, "pick", "SP", "SP P3"],
    [2, "ban", "SP", "SP B4"],
    [2, "ban", "FP", "FP B4"],
    [2, "ban", "SP", "SP B5"],
    [2, "ban", "FP", "FP B5"],
    [2, "pick", "SP", "SP P4"],
    [2, "pick", "FP", "FP P4"],
    [2, "pick", "FP", "FP P5"],
    [2, "pick", "SP", "SP P5"],
  ];

  return spec.map(([phase, type, orderSlot, label], idx) => ({
    seq: idx + 1,
    phase,
    type,
    orderSlot,
    label,
    teamId: orderSlot === "FP" ? fpTeamId : spTeamId,
  }));
}

export interface ResolvedPickRole {
  champion: string;
  primaryRole: Role;
  confidence: number;
  roleDistribution: Record<Role, number>;
  flexBadge: "locked" | "roster_flex" | "fake_flex" | "pocket_flex" | "meta_flex" | "manual_lock";
  flexNote: string;
  viableRoles: Role[];
  manualOverride?: boolean;
}

/**
 * Pure constraint-propagated open-role distribution matching Python `infer_open_roles_distribution`
 * bit-for-bit (used inside `recommendSlotActions` for exact Python === TypeScript parity!).
 */
export function inferOpenRolesPure(
  pickedChamps: string[],
  model: DraftModelBundle
): Record<Role, number> {
  const k = pickedChamps.length;
  if (k === 0) return { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
  if (k >= 5) return { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };

  const cWeights: Record<Role, number>[] = pickedChamps.map((cn) => {
    const rp = model.champions[cn]?.role_probs;
    const w: Record<Role, number> = { top: 0.001, jungle: 0.001, mid: 0.001, bot: 0.001, support: 0.001 };
    for (const r of ROLES) {
      const p = rp?.[r] ?? 0.2;
      w[r] = p < 0.04 ? 0.001 : p;
    }
    return w;
  });

  const openMass: Record<Role, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };
  let totalMass = 0;
  const seenPrefixes = new Set<string>();
  for (const perm of ROLE_PERMS) {
    const prefix = perm.slice(0, k);
    const key = prefix.join(",");
    if (seenPrefixes.has(key)) continue;
    seenPrefixes.add(key);

    let w = 1;
    for (let i = 0; i < k; i++) w *= cWeights[i][prefix[i]];
    totalMass += w;
    const used = new Set(prefix);
    for (const r of ROLES) {
      if (!used.has(r)) openMass[r] += w;
    }
  }
  if (totalMass <= 1e-12) return { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
  return {
    top: openMass.top / totalMass,
    jungle: openMass.jungle / totalMass,
    mid: openMass.mid / totalMass,
    bot: openMass.bot / totalMass,
    support: openMass.support / totalMass,
  };
}

/**
 * Constraint-propagated role solver + Meta-vs-Roster Flex classifier (for UI role badges).
 * Optional `roleOverrides` lets a coach manually lock/flip a flex champion (e.g. Rumble TOP <-> MID)
 * and re-propagate the remaining 4 slots automatically without touching backtest parity.
 */
export function resolveTeamRolesAndFlex(
  picks: string[],
  model: DraftModelBundle,
  teamDossier?: TeamDossier,
  lineupOverride?: Record<Role, PlayerProfile>,
  locale: Locale = "en",
  roleOverrides?: Partial<Record<string, Role>>
): {
  resolvedPicks: ResolvedPickRole[];
  openRoleProbs: Record<Role, number>;
} {
  const lineup = lineupOverride ?? teamDossier?.active_lineup;
  const k = picks.length;
  if (k === 0) {
    return {
      resolvedPicks: [],
      openRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
    };
  }

  const weightsPerPick: Record<Role, number>[] = picks.map((cn) => {
    const manualRole = roleOverrides?.[cn];
    if (manualRole) {
      const forced: Record<Role, number> = {
        top: 0.0001,
        jungle: 0.0001,
        mid: 0.0001,
        bot: 0.0001,
        support: 0.0001,
      };
      forced[manualRole] = 1000;
      return forced;
    }
    const base = model.champions[cn]?.role_probs ?? {
      top: 0.2,
      jungle: 0.2,
      mid: 0.2,
      bot: 0.2,
      support: 0.2,
    };
    const w: Record<Role, number> = { top: 0.001, jungle: 0.001, mid: 0.001, bot: 0.001, support: 0.001 };
    const rosterGamesByRole: Record<Role, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };
    let totalRosterGames = 0;
    for (const r of ROLES) {
      const g = lineup?.[r]?.pool.find((p) => p.champion === cn)?.games ?? 0;
      rosterGamesByRole[r] = g;
      totalRosterGames += g;
    }
    for (const r of ROLES) {
      const gp = base[r] ?? 0;
      const rg = rosterGamesByRole[r];
      let val: number;
      if (totalRosterGames >= 2) {
        // Active starter(s) on this team have real pro games on `cn`:
        // give proven starter lanes decisive priority over 0-game meta lanes while preserving meta ambiguity!
        val =
          rg >= 1
            ? gp * 0.45 + Math.min(2.0, 0.35 + rg * 0.32)
            : gp < 0.04
              ? 0.001
              : gp * 0.45;
      } else {
        val = gp < 0.04 && rg === 0 ? 0.001 : gp + rg * 0.12;
      }
      w[r] = Math.max(0.001, val);
    }
    return w;
  });

  const pickRoleMass: Record<Role, number>[] = picks.map(() => ({
    top: 0,
    jungle: 0,
    mid: 0,
    bot: 0,
    support: 0,
  }));
  const openMass: Record<Role, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };
  let totalMass = 0;
  let bestPerm: Role[] = ROLES.slice(0, Math.min(5, k));
  let bestProd = -1;

  const seenPrefixes = new Set<string>();
  for (const perm of ROLE_PERMS) {
    const prefix = perm.slice(0, Math.min(5, k));
    const key = prefix.join(",");
    if (seenPrefixes.has(key)) continue;
    seenPrefixes.add(key);

    let prod = 1;
    for (let i = 0; i < prefix.length; i++) {
      prod *= weightsPerPick[i][prefix[i]];
    }
    if (prod > bestProd) {
      bestProd = prod;
      bestPerm = prefix;
    }
    totalMass += prod;
    const usedSet = new Set(prefix);
    for (let i = 0; i < prefix.length; i++) {
      pickRoleMass[i][prefix[i]] += prod;
    }
    for (const r of ROLES) {
      if (!usedSet.has(r)) openMass[r] += prod;
    }
  }

  const safeTotal = totalMass > 1e-12 ? totalMass : 1;
  const openRoleProbs: Record<Role, number> = {
    top: k >= 5 ? 0 : Number((openMass.top / safeTotal).toFixed(3)),
    jungle: k >= 5 ? 0 : Number((openMass.jungle / safeTotal).toFixed(3)),
    mid: k >= 5 ? 0 : Number((openMass.mid / safeTotal).toFixed(3)),
    bot: k >= 5 ? 0 : Number((openMass.bot / safeTotal).toFixed(3)),
    support: k >= 5 ? 0 : Number((openMass.support / safeTotal).toFixed(3)),
  };

  const resolvedPicks: ResolvedPickRole[] = picks.map((cn, idx) => {
    const dist: Record<Role, number> = {
      top: Number((pickRoleMass[idx].top / safeTotal).toFixed(3)),
      jungle: Number((pickRoleMass[idx].jungle / safeTotal).toFixed(3)),
      mid: Number((pickRoleMass[idx].mid / safeTotal).toFixed(3)),
      bot: Number((pickRoleMass[idx].bot / safeTotal).toFixed(3)),
      support: Number((pickRoleMass[idx].support / safeTotal).toFixed(3)),
    };
    const sorted = [...ROLES].sort((a, b) => dist[b] - dist[a]);
    // Guarantee strict 1-to-1 role bijection via maximum-likelihood permutation (never assigns two champs to MID!)
    const primaryRole = bestPerm[idx] ?? sorted[0];
    const confidence = dist[primaryRole];

    const flexEntry = teamDossier?.flex_matrix.find((f) => f.champion === cn);
    const playerEntry = lineup?.[primaryRole]?.pool.find((p) => p.champion === cn);
    let flexBadge: ResolvedPickRole["flexBadge"] = confidence >= 0.86 ? "locked" : "meta_flex";
    let flexNote =
      confidence >= 0.86
        ? `${roleLabel(primaryRole, locale)} (${Math.round(confidence * 100)}%)`
        : `${roleLabel(sorted[0], locale)} ${Math.round(dist[sorted[0]] * 100)}% / ${roleLabel(sorted[1], locale)} ${Math.round(dist[sorted[1]] * 100)}%`;

    const manualRole = roleOverrides?.[cn];
    const baseProbs = model.champions[cn]?.role_probs;
    const viableSet = new Set<Role>([primaryRole]);
    for (const r of ROLES) {
      const gp = baseProbs?.[r] ?? 0;
      const rosterGames = lineup?.[r]?.pool.find((p) => p.champion === cn)?.games ?? 0;
      if (gp >= 0.08 || rosterGames >= 1) viableSet.add(r);
    }
    const viableRoles = Array.from(viableSet).sort(
      (a, b) => dist[b] - dist[a] || (baseProbs?.[b] ?? 0) - (baseProbs?.[a] ?? 0)
    );

    const activeRosterPlayers = lineup
      ? ROLES.filter((r) => (lineup[r]?.pool.find((p) => p.champion === cn)?.games ?? 0) >= 1).length
      : 0;
    const isPlayerPocketOffRole = Boolean(
      playerEntry &&
        (playerEntry.pocket_flex ||
          (playerEntry.games >= 2 && (baseProbs?.[primaryRole] ?? 0) < 0.15))
    );

    if (manualRole) {
      flexBadge = "manual_lock";
      flexNote = `Coach Lock: ${roleLabel(primaryRole, locale)} (Flex override)`;
    } else if (isPlayerPocketOffRole && activeRosterPlayers <= 1) {
      flexBadge = "pocket_flex";
      flexNote = `${lineup?.[primaryRole]?.player_name} Pocket (${playerEntry!.games}g)`;
    } else if (flexEntry?.flex_type === "fake_flex" && activeRosterPlayers <= 1) {
      flexBadge = "fake_flex";
      flexNote = `Fake Flex: ${Math.round(flexEntry.dominant_share * 100)}% ${flexEntry.dominant_role.toUpperCase()} (${flexEntry.total_games}g)`;
    } else if (
      (activeRosterPlayers >= 2 || (!lineup && flexEntry?.flex_type === "verified_roster_flex")) &&
      confidence < 0.92
    ) {
      flexBadge = "roster_flex";
      const totalFlexGames = flexEntry?.total_games ??
        ROLES.reduce((acc, r) => acc + (lineup?.[r]?.pool.find((p) => p.champion === cn)?.games ?? 0), 0);
      flexNote = `Verified Roster Flex (${totalFlexGames}g)`;
    } else if (isPlayerPocketOffRole) {
      flexBadge = "pocket_flex";
      flexNote = `${lineup?.[primaryRole]?.player_name} Pocket (${playerEntry!.games}g)`;
    }

    return {
      champion: cn,
      primaryRole,
      confidence,
      roleDistribution: dist,
      flexBadge,
      flexNote,
      viableRoles,
      manualOverride: Boolean(manualRole),
    };
  });

  return { resolvedPicks, openRoleProbs };
}

export interface BanDiagnosis {
  champion: string;
  phase: 1 | 2;
  category: "target_hot" | "target_comfort" | "setup_tell" | "meta_op" | "role_pinch";
  headline: string;
  detail: string;
  counterAction?: string;
}

/**
 * Diagnose why the opponent banned a specific champion (`FR-10` / `FR-12`) with empirical GRID setup tells.
 */
export function diagnoseOpponentBan(
  bannedChamp: string,
  phase: 1 | 2,
  ourLineup: Record<Role, PlayerProfile> | undefined,
  ourOpenRoles: Record<Role, number>,
  model: DraftModelBundle,
  locale: Locale = "en"
): BanDiagnosis {
  const cm = model.champions[bannedChamp];
  const patchBan = cm?.patch_ban_rate ?? 0;
  const patchPres = cm?.patch_presence ?? 0;

  let bestTarget: { player: string; role: Role; games: number; wr: number; hot: boolean } | null = null;
  if (ourLineup) {
    for (const r of ROLES) {
      const pl = ourLineup[r];
      const hit = pl?.pool.find((p) => p.champion === bannedChamp);
      if (hit && hit.games >= 3 && (!bestTarget || hit.games > bestTarget.games)) {
        bestTarget = {
          player: pl.player_name,
          role: r,
          games: hit.games,
          wr: hit.raw_wr,
          hot: hit.hot_streak,
        };
      }
    }
  }

  if (phase === 2) {
    const fitsOpen = ROLES.some((r) => (cm?.role_probs[r] ?? 0) >= 0.25 && ourOpenRoles[r] >= 0.5);
    if (fitsOpen && bestTarget) {
      return {
        champion: bannedChamp,
        phase,
        category: "role_pinch",
        headline: `Phase-2 Pinch on ${bestTarget.player} (${bestTarget.role.toUpperCase()})`,
        detail: `${bestTarget.player} holds ${bestTarget.games}g (${Math.round(bestTarget.wr * 100)}% WR) on ${bannedChamp}; opponent is squeezing open ${bestTarget.role.toUpperCase()} pool.`,
      };
    }
  }

  if (bestTarget && bestTarget.hot) {
    return {
      champion: bannedChamp,
      phase,
      category: "target_hot",
      headline: `Hot-Form Target Ban → ${bestTarget.player}`,
      detail: `${bestTarget.player} is on a recent hot streak with ${bannedChamp} (${bestTarget.games}g, ${Math.round(bestTarget.wr * 100)}% WR vs ${Math.round(patchBan * 100)}% patch ban).`,
    };
  }

  if (bestTarget && (bestTarget.games >= 5 || patchBan < 0.22)) {
    return {
      champion: bannedChamp,
      phase,
      category: "target_comfort",
      headline: `Target Ban → ${bestTarget.player} (${bestTarget.games}g)`,
      detail: `Targets ${bestTarget.player}'s comfort pool (${Math.round(bestTarget.wr * 100)}% WR vs ${Math.round(patchBan * 100)}% global patch ban).`,
    };
  }

  // Check empirical GRID setup tells + curated domain setup tells
  const empTells = model.empirical_setup_ban_tells?.[bannedChamp];
  const setup = model.setup_ban_tells[bannedChamp];
  if (setup && patchBan < 0.42) {
    const empStr =
      empTells && empTells.length > 0
        ? ` · GRID: ${empTells
            .slice(0, 2)
            .map((e) => `${e.pick} (${e.lift.toFixed(1)}x)`)
            .join(", ")}`
        : "";
    return {
      champion: bannedChamp,
      phase,
      category: "setup_tell",
      headline: `Draft Tell: Protects ${setup.protects}`,
      detail: `Removing ${bannedChamp} clears a primary counter to ${setup.watch_picks.slice(0, 3).join(", ")}${empStr}.`,
      counterAction: `Watch / Deny: ${setup.watch_picks.slice(0, 3).join(", ")} · Counter with ${setup.counter_response.slice(0, 2).join(" / ")}`,
    };
  }

  if (empTells && empTells.length > 0 && empTells[0].lift >= 1.85 && patchBan < 0.35) {
    return {
      champion: bannedChamp,
      phase,
      category: "setup_tell",
      headline: `Empirical Setup Tell → ${empTells[0].pick} (${empTells[0].lift.toFixed(1)}x)`,
      detail: `In official GRID drafts, banning ${bannedChamp} precedes ${empTells
        .slice(0, 3)
        .map((e) => `${e.pick} (${e.games}g, ${e.lift.toFixed(1)}x)`)
        .join(", ")}.`,
    };
  }

  return {
    champion: bannedChamp,
    phase,
    category: "meta_op",
    headline: `Patch Meta Denial (${Math.round(patchPres * 100)}% presence)`,
    detail: `Standard active-patch priority ban (${Math.round(patchBan * 100)}% ban rate, ${Math.round((cm?.patch_pick_rate ?? 0) * 100)}% pick rate).`,
  };
}

export interface DuoLockThreat {
  champA: string;
  champB: string;
  games: number;
  lift: number;
  turnWindow: string;
  note: string;
}

/**
 * Detect upcoming double-pick (`SP1+SP2`, `FP2+FP3`, `FP4+FP5`) Duo-Lock Traps!
 */
export function detectDuoLockThreats(
  schedule: DraftTurnSlot[],
  currentStepIdx: number,
  oppTeamId: string,
  oppLineup: Record<Role, PlayerProfile> | undefined,
  oppOpenRoles: Record<Role, number>,
  unavailable: Set<string>,
  model: DraftModelBundle,
  locale: Locale = "en"
): DuoLockThreat[] {
  if (currentStepIdx >= schedule.length) return [];
  const upcomingPicks = schedule.slice(currentStepIdx, currentStepIdx + 3).filter((s) => s.type === "pick");
  let doubleWindow = "";
  for (let i = 0; i + 1 < upcomingPicks.length; i++) {
    if (upcomingPicks[i].teamId === oppTeamId && upcomingPicks[i + 1].teamId === oppTeamId) {
      doubleWindow = `${upcomingPicks[i].label} + ${upcomingPicks[i + 1].label}`;
      break;
    }
  }
  if (!doubleWindow) return [];

  const oppPlayedSet = new Set<string>();
  if (oppLineup) {
    for (const r of ROLES) {
      for (const pe of oppLineup[r]?.pool ?? []) {
        if (pe.games >= 2) oppPlayedSet.add(pe.champion);
      }
    }
  }

  const threats: DuoLockThreat[] = [];
  for (const sp of model.synergy_pairs) {
    if (!sp.duo_lock_threat) continue;
    if (unavailable.has(sp.a) || unavailable.has(sp.b)) continue;
    const ca = model.champions[sp.a];
    const cb = model.champions[sp.b];
    if (!ca || !cb) continue;

    let validRolePair = false;
    for (const r1 of ROLES) {
      if ((ca.role_probs[r1] ?? 0) < 0.22 || oppOpenRoles[r1] < 0.35) continue;
      for (const r2 of ROLES) {
        if (r1 === r2) continue;
        if ((cb.role_probs[r2] ?? 0) < 0.22 || oppOpenRoles[r2] < 0.35) continue;
        validRolePair = true;
        break;
      }
      if (validRolePair) break;
    }
    if (!validRolePair) continue;

    const rosterFamiliar = oppPlayedSet.has(sp.a) || oppPlayedSet.has(sp.b);
    if (!rosterFamiliar && sp.lift < 2.1) continue;

    threats.push({
      champA: sp.a,
      champB: sp.b,
      games: sp.games,
      lift: sp.lift,
      turnWindow: doubleWindow,
      note: `Both halves open before opponent double-pick (${doubleWindow}) — ${sp.games} pro co-picks (${sp.lift.toFixed(1)}x lift).`,
    });
    if (threats.length >= 3) break;
  }
  return threats;
}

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
  netDraftEdgePct: number;
  pregameBreakdown: {
    ourElo: number;
    oppElo: number;
    eloDeltaPct: number;
    sideDeltaPct: number;
    orderDeltaPct: number;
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

function evalCompScoreAndDiag(picks: string[], model: DraftModelBundle, _locale: Locale = "en") {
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
  for (const c of picks) {
    const cm = model.champions[c];
    if (!cm) continue;
    if (cm.damage === "AD") ad++;
    else if (cm.damage === "AP") ap++;
    else if (cm.damage === "MIX") mix++;
    else if (cm.damage === "TANK") tank++;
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
  let score = 0;
  const warnings: string[] = [];
  if (picks.length >= 3) {
    if ((ad >= 1 || mix >= 1) && (ap >= 1 || mix >= 2)) score += 0.16;
    if (picks.length >= 4 && ad === 0 && ap === 0 && mix === 0) {
      score -= 0.28;
      warnings.push("Zero primary carries (0 AD/AP) — lacks sustained damage to close fights");
    } else if (
      ad >= 4 ||
      (picks.length >= 4 && ad >= 2 && ap === 0 && mix === 0) ||
      (picks.length >= 5 && ad >= 1 && ap === 0 && mix === 0)
    ) {
      score -= 0.22;
      warnings.push(
        ad >= 4
          ? "Heavy AD profile (4+ AD) — vulnerable to armor stacking"
          : "Full-AD profile (0 AP carries) — vulnerable to armor stacking"
      );
    } else if (
      ap >= 4 ||
      (picks.length >= 4 && ap >= 2 && ad === 0 && mix === 0) ||
      (picks.length >= 5 && ap >= 1 && ad === 0 && mix === 0)
    ) {
      score -= 0.2;
      warnings.push("Magic-heavy profile (0 AD carries) — needs physical DPS threat");
    }
  }
  if (picks.length >= 4) {
    if (front >= 4 && trueTanks >= 1) score += 0.12;
    else if (front <= 2 || (trueTanks === 0 && maxFront <= 2)) {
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
    if (scale >= 10 && ad + ap + mix >= 1) score += 0.06;
  }
  return {
    score,
    adRaw: ad,
    apRaw: ap,
    mixRaw: mix,
    ad: ad + mix * 0.5,
    ap: ap + mix * 0.5,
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
  locale: Locale
): { profile: TeamCompProfile; guardLogit: number; offRoleWarnings: string[] } {
  const n = resolved.length;
  const offRoleChamps: Array<{ champion: string; role: Role; roleProb: number }> = [];
  const offRoleWarnings: string[] = [];
  const champPhases: Array<{ champion: string; role: Role; early: number; mid: number; late: number }> = [];
  let offRoleLogit = 0;

  for (const rp of resolved) {
    const cm = model.champions[rp.champion];
    if (!cm) continue;
    const roleProb = cm.role_probs[rp.primaryRole] ?? 0;
    const pl = lineup?.[rp.primaryRole];
    const playerGames = pl?.pool.find((p) => p.champion === rp.champion)?.games ?? 0;

    // Normalize 0..3 traits to iTero-style 0..5.0 power bars
    const early = Number(Math.min(5, Math.max(0.6, cm.early_prio * 1.45 + 0.55)).toFixed(1));
    const late = Number(Math.min(5, Math.max(0.6, cm.scaling * 1.45 + 0.55)).toFixed(1));
    const mid = Number(
      Math.min(5, Math.max(0.8, (cm.early_prio * 0.45 + cm.scaling * 0.45 + cm.engage * 0.35) * 1.25 + 0.6)).toFixed(1)
    );
    champPhases.push({ champion: rp.champion, role: rp.primaryRole, early, mid, late });

    // Only penalize unproven off-role assignments (players with 2+ real pro games get pocket-pick immunity!)
    if (playerGames < 2 && roleProb < 0.05) {
      offRoleChamps.push({ champion: rp.champion, role: rp.primaryRole, roleProb });
      const isJungle = rp.primaryRole === "jungle";
      const pen =
        roleProb < 0.005
          ? isJungle
            ? -0.45
            : -0.32
          : roleProb < 0.015
            ? isJungle
              ? -0.34
              : -0.22
            : -0.1;
      offRoleLogit += pen;
      offRoleWarnings.push(
        `Off-Role Alert: ${rp.champion} in ${rp.primaryRole.toUpperCase()} (${(roleProb * 100).toFixed(1)}% pro role fit)`
      );
    }
  }
  offRoleLogit = Math.max(-1.25, offRoleLogit);

  // Extreme structural breakdown guard (ZERO trigger on normal pro drafts; catches 5-AD / 0-Carry / 0-Tank / 0-Engage troll comps!)
  let extremeCompLogit = 0;
  if (n >= 4) {
    if (comp.adRaw === 0 && comp.apRaw === 0 && comp.mixRaw === 0) extremeCompLogit -= 0.36;
    if ((comp.ad >= 4.0 && comp.apRaw === 0) || (n >= 5 && comp.adRaw >= 1 && comp.apRaw === 0 && comp.mixRaw === 0)) {
      extremeCompLogit -= comp.adRaw + comp.mixRaw >= 5 ? 0.34 : 0.24;
    }
    if ((comp.ap >= 4.0 && comp.adRaw === 0) || (n >= 5 && comp.apRaw >= 1 && comp.adRaw === 0 && comp.mixRaw === 0)) {
      extremeCompLogit -= comp.apRaw + comp.mixRaw >= 5 ? 0.34 : 0.24;
    }
    if (comp.front === 0) extremeCompLogit -= 0.32;
    else if (comp.front <= 2 && comp.trueTanks === 0) extremeCompLogit -= 0.16;
    if (comp.eng <= 1) extremeCompLogit -= 0.12;
  }

  const dmgTotal = comp.ad + comp.ap;
  const adPct = dmgTotal > 0 ? Math.round((comp.ad / dmgTotal) * 100) : 50;
  const apPct = dmgTotal > 0 ? 100 - adPct : 50;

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
  };
}

/**
 * STRICTLY SYMMETRIC, NON-NEGATIVE Elo-Deconfounded Live Draft Win-Impact
 * (`P(A, B) + P(B, A) === 1.0000` always, zero inverted weights, exact Python parity!).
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
  burnedFearless: Set<string>;
  comfortSlider: number; // 0..100 (50 = exact fitted weights!)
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
    burnedFearless,
    comfortSlider,
    model,
    locale = "en",
  } = params;

  const w = model.logistic_weights;
  const ourElo = ourTeam?.elo ?? 1500;
  const oppElo = oppTeam?.elo ?? 1500;
  const eloDiff400 = (ourElo - oppElo) / 400.0;
  const eloLogit = w.elo_diff_400 * eloDiff400;
  const sideTerm = (ourMapSide === "blue" ? 1 : -1) * w.map_side_blue;
  // Kim Jeong-soo (LCK) Fearless Game 3-5 attenuation: FP1 loses edge as S-tier OPs burn
  const fpGameFactor = gameNumber >= 3 ? 0.65 : 1.0;
  const fpTerm = (ourIsFirstPick ? 1 : -1) * w.first_pick_order * fpGameFactor;

  // Strictly zero-intercept base logit => baseLogit(A,B) === -baseLogit(B,A)
  const baseLogit = eloLogit + sideTerm + fpTerm;
  const pregameBaseProb = 1 / (1 + Math.exp(-baseLogit));
  const pregameDeltaPct = (pregameBaseProb - 0.5) * 100;
  const baseScale = Math.abs(baseLogit) > 1e-6 ? pregameDeltaPct / baseLogit : 0;
  const pregameBreakdown = {
    ourElo: Math.round(ourElo),
    oppElo: Math.round(oppElo),
    eloDeltaPct: Number((eloLogit * baseScale).toFixed(2)),
    sideDeltaPct: Number((sideTerm * baseScale).toFixed(2)),
    orderDeltaPct: Number((fpTerm * baseScale).toFixed(2)),
    fpDecayApplied: gameNumber >= 3,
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

  const ourComp = evalCompScoreAndDiag(ourPicks, model, locale);
  const oppComp = evalCompScoreAndDiag(oppPicks, model, locale);
  const ourGuardInfo = buildTeamCompProfileAndGuard(ourResolved, ourLineup, ourComp, model, locale);
  const oppGuardInfo = buildTeamCompProfileAndGuard(oppResolved, oppLineup, oppComp, model, locale);
  if (ourGuardInfo.offRoleWarnings.length > 0) {
    ourComp.warnings.unshift(...ourGuardInfo.offRoleWarnings);
  }

  const lComfort = w.comfort_form * (ourCS.cScore - oppCS.cScore);
  const lSyn = w.duo_synergy * (ourSyn - oppSyn);
  const lCtr = w.lane_counter * laneCtrDiff;
  const lGd14 = (w.lane_gd14 ?? 0) * laneGd14Diff;
  const lComp = w.comp_structure * (ourComp.score - oppComp.score);
  const lStress = w.fearless_pool_health * (ourCS.stress - oppCS.stress);
  const lGuard = ourGuardInfo.guardLogit - oppGuardInfo.guardLogit;

  const draftLogit = lComfort + lSyn + lCtr + lGd14 + lComp + lStress + lGuard;
  const totalLogit = Math.max(-3.0, Math.min(3.0, baseLogit + draftLogit));
  const projectedProb = 1 / (1 + Math.exp(-totalLogit));
  const rawNetDraftEdgePct = (projectedProb - pregameBaseProb) * 100;
  const netDraftEdgePct = Number(rawNetDraftEdgePct.toFixed(2));

  const sumAbsLogit =
    Math.abs(lComfort) +
    Math.abs(lSyn) +
    Math.abs(lCtr) +
    Math.abs(lGd14) +
    Math.abs(lComp) +
    Math.abs(lStress) +
    Math.abs(lGuard);
  const deriv = pregameBaseProb * (1 - pregameBaseProb) * 100;
  const scaleFactor =
    sumAbsLogit > 1e-6 && Math.abs(draftLogit) > 1e-4 && deriv > 1e-6
      ? Math.max(0.5, Math.min(1.5, rawNetDraftEdgePct / (draftLogit * deriv)))
      : 1;

  const toPct = (lVal: number) => Number((lVal * deriv * scaleFactor).toFixed(2));

  const ourJgl = ourResolved.find((x) => x.primaryRole === "jungle")?.champion;
  const ourMid = ourResolved.find((x) => x.primaryRole === "mid")?.champion;
  let midJungleLabel = "Awaiting Mid + Jungle lock";
  if (ourJgl && ourMid) {
    const jc = model.champions[ourJgl];
    const mc = model.champions[ourMid];
    const pairPrio = (jc?.early_prio ?? 1) + (mc?.early_prio ?? 1);
    if (pairPrio >= 5) {
      midJungleLabel = `${ourJgl} + ${ourMid}: High 2v2 River Priority (8:00 Voidgrubs ready)`;
    } else if ((jc?.early_prio ?? 1) >= 3 && (mc?.early_prio ?? 1) <= 1) {
      midJungleLabel = `${ourJgl} + ${ourMid}: Tempo Mismatch (Proactive jungler with low-prio mid)`;
      ourComp.warnings.push("Mid–Jungle Tempo Mismatch: proactive jungler lacks mid wave shove");
    } else {
      midJungleLabel = `${ourJgl} + ${ourMid}: Controlled / Scaling 2v2 Tempo`;
    }
  }

  const remainingSlots = Math.max(0, 10 - (ourPicks.length + oppPicks.length));
  const bandHalf = 0.035 + remainingSlots * 0.008;

  return {
    pregameBaseProb: Number(pregameBaseProb.toFixed(4)),
    projectedProb: Number(projectedProb.toFixed(4)),
    probBand: [
      Number(Math.max(0.05, projectedProb - bandHalf).toFixed(3)),
      Number(Math.min(0.95, projectedProb + bandHalf).toFixed(3)),
    ],
    netDraftEdgePct,
    pregameBreakdown,
    factorsPct: {
      comfortForm: toPct(lComfort),
      duoSynergy: toPct(lSyn),
      laneCounter: toPct(lCtr),
      laneGd14: toPct(lGd14),
      compStructure: toPct(lComp),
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

export type RosterFitStatus =
  | "proven_comfort"
  | "low_wr_comfort"
  | "off_meta_comfort"
  | "meta_reach";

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
    const pe = pl?.pool.find((p) => p.champion === champion);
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
    const liveAff =
      pl.affinity_live?.[champion] ?? (games > 0 ? Math.min(0.42, games / 18) : 0);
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

  // Stale-patch dampening (protects 2025 LCK teams from drafting dead 0% v16.17 meta picks unless coach maxed Comfort >=80)
  let stalePatchPenalty = 0;
  if (patchPresence < 0.05 && comfortSlider < 80) {
    if (qualityComfort > 0) qualityComfort *= 0.45;
    stalePatchPenalty = -0.55;
  }

  const games = targetPe?.games ?? 0;
  const rawWr = targetPe?.raw_wr ?? 0.5;
  const ebWr = targetPe?.eb_wr ?? 0.5;
  const gd14 = targetPe?.avg_gd14 ?? null;
  const player = targetPl?.player_name ?? null;
  const isMetaReach = games === 0;

  let badge: RoleScopedRosterEval["badge"];
  if (player) {
    if (games >= 3 && rawWr < 0.45) {
      badge = {
        status: "low_wr_comfort",
        label: `${player} ${games}g · ${Math.round(rawWr * 100)}% WR (Low WR)`,
      };
    } else if (games >= 3 && patchPresence < 0.06) {
      badge = {
        status: "off_meta_comfort",
        label: `${player} ${games}g · Off-Meta (<6%)`,
      };
    } else if (games >= 3 && rawWr >= 0.5) {
      badge = {
        status: "proven_comfort",
        label: `${player} ${games}g · ${Math.round(rawWr * 100)}% WR`,
      };
    } else if (games >= 2 && (roleProbs[targetRole] ?? 0) < 0.15 && rawWr >= 0.5) {
      badge = {
        status: "proven_comfort",
        label: `${player} ${games}g · Pocket (${Math.round(rawWr * 100)}%)`,
      };
    } else if (games === 0 && !isBanContext) {
      badge = {
        status: "meta_reach",
        label: `0g ${player} · Meta Reach`,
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
): { aff: Map<string, number>; hot: Map<string, number>; owner: Map<string, { player: string; role: Role; games: number; wr: number; hot: boolean }> } {
  const aff = new Map<string, number>();
  const hot = new Map<string, number>();
  const owner = new Map<string, { player: string; role: Role; games: number; wr: number; hot: boolean }>();
  if (!lineup) return { aff, hot, owner };

  for (const r of ROLES) {
    const pl = lineup[r];
    if (!pl) continue;

    // Exact Python parity: consume pre-decayed 72-day `affinity_live` & last-8 `hot_live` directly!
    if (pl.affinity_live && Object.keys(pl.affinity_live).length > 0) {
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
      for (const pe of pl.pool) {
        const wrMult = pe.raw_wr >= 0.5 ? 1.08 : 0.92;
        const val = (pe.games * wrMult) / denom;
        if (val > (aff.get(pe.champion) ?? 0)) aff.set(pe.champion, val);
        if (pe.hot_streak) {
          const hVal = 0.35 + 0.15 * Math.min(3, pe.recent_wins);
          if (hVal > (hot.get(pe.champion) ?? 0)) hot.set(pe.champion, hVal);
        }
      }
    }

    for (const pe of pl.pool) {
      const prevOwner = owner.get(pe.champion);
      if (!prevOwner || pe.games > prevOwner.games) {
        owner.set(pe.champion, {
          player: pl.player_name,
          role: r,
          games: pe.games,
          wr: pe.raw_wr,
          hot: pe.hot_streak,
        });
      }
    }
  }
  return { aff, hot, owner };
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
  actingBans?: string[];
  priorSeriesBansByActing?: Set<string>;
  priorSeriesBansByOpp?: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number; // 0..100 (50 = exact backtested weights!)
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
    actingBans = [],
    priorSeriesBansByActing,
    priorSeriesBansByOpp,
    unavailable,
    comfortSlider,
    model,
    limit = 5,
    locale = "en",
  } = params;

  const pw = model.policy_weights;
  const w = (key: string): number => pw[key] ?? 0;
  // Pure model-only open-role propagation matches Python `infer_open_roles_distribution` identically!
  const ourOpen = inferOpenRolesPure(actingPicks, model);
  const oppOpen = inferOpenRolesPure(oppPicks, model);
  const oppResolved = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, locale).resolvedPicks;

  // At slider=50 (default), comfortScale === 1.0 and metaScale === 1.0 (EXACT Python backtest parity!).
  // Away from 50, spans 0.15x .. 1.85x so sliding to Meta (0) or Comfort (100) produces a sharp, decisive shift!
  const comfortScale = 0.15 + (comfortSlider / 100) * 1.7;
  const metaScale = 1.85 - (comfortSlider / 100) * 1.7;
  const isCustomSlider = Math.abs(comfortSlider - 50) >= 1;

  const ourMaps = buildLineupAffinityMaps(actingLineup ?? actingTeam?.active_lineup);
  const oppMaps = buildLineupAffinityMaps(oppLineup ?? oppTeam?.active_lineup);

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
    tags: string[];
    reason: string;
    factors: Array<{ label: string; value: number }>;
    safeToBan?: boolean;
    volatileBlindWarning?: string;
    rosterFit?: ActionSuggestion["rosterFit"];
  }> = [];

  for (const cn of Object.keys(model.champions)) {
    if (unavailable.has(cn)) continue;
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

      const roleTerm = w("pick_role_log_w") * Math.log(Math.max(0.015, roleFit));
      const metaTerm =
        metaScale *
        (w("pick_meta_pick_lin_w") * mp +
          w("pick_meta_pick_log_w") * logSub(mp, 20) +
          w("pick_meta_pres_lin_w") * mpr +
          w("pick_meta_pres_log_w") * logSub(mpr, 15) +
          (isFp1 ? w("pick_fp1_meta_log_w") * logSub(mfp, 25) : 0) +
          (isEarlyPick && !isFp1 ? w("pick_early_fp1_log_w") * logSub(mfp, 25) : 0));
      const ourA = ourMaps.aff.get(cn) ?? 0;
      const ourH = ourMaps.hot.get(cn) ?? 0;
      const comfortTerm =
        comfortScale *
        (w("pick_comfort_lin_w") * ourA +
          w("pick_comfort_log_w") * logSub(ourA, 20) +
          w("pick_comfort_x_meta_w") * (logSub(ourA, 15) * logSub(mpr, 15)) +
          w("pick_hot_w") * ourH);

      const p1Hab = actHabits?.p1_picks?.[cn] ?? 0;
      const allHab = actHabits?.all_picks?.[cn] ?? 0;
      const respOur = actHabits?.bans_against?.[cn] ?? 0;
      const seriesOppBanned = priorSeriesBansByOpp?.has(cn) ? w("pick_series_opp_banned_w") : 0;
      const habitTerm =
        w("pick_team_p1_habit_w") * p1Hab +
        w("pick_team_all_habit_w") * allHab +
        w("pick_resp_our_w") * logSub(respOur, 20) +
        seriesOppBanned;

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
        tags.push(`${roleEval.player} ${roleEval.games}g (${wrPct}%)`);
        if (roleEval.rawWr < 0.45) {
          reasons.push(`${roleEval.player} volume pick, low WR (${roleEval.games}g, ${wrPct}% WR)`);
        } else {
          reasons.push(`${roleEval.player} proven comfort (${roleEval.games}g, ${wrPct}% WR)`);
        }
      } else if (roleEval.player && roleEval.games === 0) {
        tags.push(`0g ${roleEval.player} · Meta`);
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
          synTerm += pw.pick_syn_w * ll;
        }
        const sp = synLookup.get(`${cn}|${ally}`);
        if (sp && sp.lift >= 1.55) {
          tags.push(`+${ally}`);
          reasons.push(`pairs with ${ally} (${sp.games}g, ${sp.lift.toFixed(1)}x lift)`);
        }
      }

      // Exact signed Empirical Counter-Pick Response Log-Lift (matches Python `_counter_log_lift`!)
      let ctrTerm = 0;
      for (const enemy of oppPicks) {
        const ll = ctrLifts[`${enemy}|${cn}`] ?? 0;
        if (ll !== 0) {
          ctrTerm += pw.pick_ctr_w * ll;
        }
      }

      const oppSameRole = oppResolved.find(
        (x) => x.primaryRole === targetRole && x.confidence >= 0.72
      );
      if (oppSameRole) {
        const lc = ctrLookup.get(`${targetRole}|${cn}|${oppSameRole.champion}`);
        if (
          lc &&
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
              ? `, ${lc.avg_gd14 >= 0 ? "+" : ""}${lc.avg_gd14} GD@14`
              : "";
          reasons.push(
            isScalingCounter
              ? `Concedes early lane vs ${oppSameRole.champion} (${lc.avg_gd14} GD@14) but outscales (+${(lc.elo_edge * 100).toFixed(1)}% Elo edge, ${lc.games}g${lowNSuffix})`
              : `+${(lc.elo_edge * 100).toFixed(1)}% Elo edge vs ${oppSameRole.champion}${gdNote} (${lc.games}g${lowNSuffix})`
          );
        }
      }

      // Exact Patch-Stratified Setup Ban -> Pick Log-Lift (matches Python `_setup_ban_log_lift`!)
      let setupTerm = 0;
      for (const bCh of actingBans) {
        const ll = setupLifts[`${bCh}|${cn}`] ?? 0;
        if (ll > 0) {
          setupTerm += pw.pick_setup_tell_w * ll;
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
      if (actingPicks.length >= 3) {
        const needsAp = adPicked >= 3 || (adPicked >= 2 && apPicked === 0 && mixPicked === 0);
        const needsAd = apPicked >= 3 || (apPicked >= 2 && adPicked === 0 && mixPicked === 0);
        if (needsAp && cm.damage === "AP") {
          compTerm += w("pick_comp_dmg_w");
          tags.push("Fixes AP Gap");
        } else if (needsAd && cm.damage === "AD") {
          compTerm += w("pick_comp_dmg_w");
          tags.push("Fixes AD Gap");
        }
        if (frontPicked <= 2 && cm.frontline >= 2) {
          compTerm += w("pick_comp_front_w");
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
        w("pick_anti_tank_shred_w") * cAntiTankShred +
        w("pick_anti_dive_peel_w") * cAntiDivePeel +
        w("pick_anti_poke_engage_w") * cAntiPokeEngage +
        w("pick_true_tank_need_w") * cTrueTankNeed +
        w("pick_carry_dmg_balance_w") * cCarryDmgBal +
        w("pick_anti_sidelane_w") * cAntiSidelane;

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
          `${Math.round(cm.patch_presence * 100)}% Tier-1 patch presence for ${targetRole.toUpperCase()}`
        );
      }

      // Smooth linear tilt in [-1, +1] (zero kink at slider=50!) guarantees strictly monotonic
      // pairwise log-odds across 0 -> 50 -> 100 while preserving exact bit-for-bit parity at slider=50.
      let sliderQualityAdj = 0;
      if (isCustomSlider) {
        const tilt = (comfortSlider - 50) / 50; // -1 (Pure Meta) .. +1 (Pure Comfort)
        const linearQualitySignal =
          roleEval.qualityComfort * 0.95 +
          (roleEval.isMetaReach ? -0.45 : 0) -
          roleEval.stalePatchPenalty * 0.55;
        sliderQualityAdj = tilt * linearQualitySignal;
      }

      const totalLogit =
        roleTerm +
        metaTerm +
        comfortTerm +
        habitTerm +
        synTerm +
        ctrTerm +
        setupTerm +
        burnTerm +
        compTerm +
        sliderQualityAdj;

      // Keep `totalLogit` 100% bit-for-bit identical for Python===TS===MCP parity,
      // while NEVER displaying leaked cross-role comfort on a 0g Meta Reach player card!
      const displayedComfortVal = roleEval.isMetaReach ? sliderQualityAdj : comfortTerm + sliderQualityAdj;
      const pickFactors = [
        { label: "Meta", value: metaTerm },
        { label: "Comfort", value: displayedComfortVal },
        { label: "Team Habit", value: habitTerm },
        { label: "2v2 Synergy", value: synTerm },
        { label: "Counter", value: ctrTerm },
        { label: "Setup Tell", value: setupTerm },
        { label: "Burn Opp", value: burnTerm },
        { label: "Comp Fix", value: compTerm },
      ]
        .filter((f) => Math.abs(f.value) >= 0.08)
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
        .slice(0, 4)
        .map((f) => ({ label: f.label, value: Number(f.value.toFixed(2)) }));

      rawItems.push({
        champion: cn,
        role: targetRole,
        rawLogit: totalLogit,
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
      const actStarterNames = new Set(
        actRoster ? Object.values(actRoster).map((p) => p.player_name) : []
      );
      const isOurProvenComfort = actRoster
        ? Object.values(actRoster).some((pl) =>
            (pl?.pool ?? []).some((p) => p.champion === cn && p.games >= 3 && p.raw_wr >= 0.5)
          )
        : false;
      const isOurProtectedPick = (actingTeam?.protect_our_picks ?? []).some(
        (p) => p.champion === cn && actStarterNames.has(p.player_name)
      );
      const safeToBan =
        !isOurProvenComfort &&
        !isOurProtectedPick &&
        (!ourOwner || ourOwner.games <= 2 || oppA > ourA * 1.15);

      const repeatBonus =
        priorSeriesBansByActing?.has(cn)
          ? slot.phase === 1
            ? w("ban1_series_repeat_w")
            : w("ban2_series_repeat_w")
          : 0;
      if (repeatBonus > 0) {
        tags.push("Series Repeat Ban");
      }

      const mp = cm.patch_pick_rate ?? 0;
      const mb = cm.patch_ban_rate ?? 0;
      const mpr = cm.patch_presence ?? 0;
      const mfp = cm.patch_fp1_rate ?? 0;

      let totalLogit = 0;
      let banFactors: Array<{ label: string; value: number }> = [];
      if (slot.phase === 1) {
        const metaTerm =
          metaScale *
          (w("ban1_meta_ban_lin_w") * mb +
            w("ban1_meta_ban_log_w") * logSub(mb, 20) +
            w("ban1_meta_pres_lin_w") * mpr +
            w("ban1_meta_pres_log_w") * logSub(mpr, 15) +
            (actingIsFpBan
              ? 0
              : w("ban1_sp_fp1_op_w") * mfp + w("ban1_sp_fp1_log_w") * logSub(mfp, 25)));
        const targetTerm =
          comfortScale *
          (w("ban1_target_lin_w") * oppA +
            w("ban1_target_log_w") * logSub(oppA, 20) +
            w("ban1_target_x_meta_w") * (logSub(oppA, 15) * logSub(mpr, 15)) +
            w("ban1_target_hot_w") * oppH);
        const coachHab = actHabits?.p1_bans?.[cn] ?? 0;
        const respOpp = oppHabits?.bans_against?.[cn] ?? 0;
        const oppP1Pick = oppHabits?.p1_picks?.[cn] ?? 0;
        const oppAllPick = oppHabits?.all_picks?.[cn] ?? 0;

        let selfPen = 0;
        if (actingIsFpBan && ourA >= 0.05 && ourA >= oppA * 0.85) {
          selfPen = -w("ban1_fp_self_protect_w") * ourA;
        }

        const coachTerm = w("ban1_coach_hab_lin_w") * coachHab + w("ban1_coach_hab_log_w") * logSub(coachHab, 20);
        const respTerm =
          w("ban1_respect_opp_lin_w") * respOpp +
          w("ban1_respect_opp_log_w") * logSub(respOpp, 20) +
          w("ban1_opp_p1_pick_w") * oppP1Pick +
          w("ban1_opp_all_pick_w") * oppAllPick;
        totalLogit =
          metaTerm +
          targetTerm +
          coachTerm +
          respTerm +
          selfPen +
          repeatBonus;

        banFactors = [
          { label: "Meta OP", value: metaTerm },
          { label: "Target Pool", value: targetTerm },
          { label: "Coach Habit", value: coachTerm },
          { label: "Respect Opp", value: respTerm },
          { label: "FP1 Protect", value: selfPen },
          { label: "Series Repeat", value: repeatBonus },
        ]
          .filter((f) => Math.abs(f.value) >= 0.08)
          .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
          .slice(0, 4)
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
            w("ban2_meta_pres_log_w") * logSub(mpr, 15));
        const targetTerm =
          comfortScale *
          (w("ban2_target_lin_w") * oppA +
            w("ban2_target_log_w") * logSub(oppA, 20) +
            w("ban2_target_x_meta_w") * (logSub(oppA, 15) * logSub(mpr, 15)) +
            w("ban2_target_hot_w") * oppH);
        const coachP2Hab = actHabits?.p2_bans?.[cn] ?? 0;
        const respOpp = oppHabits?.bans_against?.[cn] ?? 0;
        const oppAllPick = oppHabits?.all_picks?.[cn] ?? 0;

        let duoBlock = 0;
        for (const enLocked of oppPicks) {
          const key = cn < enLocked ? `${cn}|${enLocked}` : `${enLocked}|${cn}`;
          const ll = synLifts[key] ?? 0;
          if (ll > 0) {
            duoBlock += w("ban2_duo_block_w") * Math.min(1.6, ll);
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
          w("ban2_opp_all_pick_w") * oppAllPick;
        totalLogit =
          roleTerm +
          metaTerm +
          targetTerm +
          coachP2Term +
          duoBlock +
          repeatBonus;

        banFactors = [
          { label: "Meta OP", value: metaTerm },
          { label: "P2 Target", value: targetTerm },
          { label: "Duo Block", value: duoBlock },
          { label: "Coach P2", value: coachP2Term },
          { label: "Series Repeat", value: repeatBonus },
        ]
          .filter((f) => Math.abs(f.value) >= 0.08)
          .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
          .slice(0, 4)
          .map((f) => ({ label: f.label, value: Number(f.value.toFixed(2)) }));

        const oppPl = (oppLineup ?? oppTeam?.active_lineup)?.[targetOppRole];
        if (oppPl && oppOpen[targetOppRole] >= 0.55) {
          const remComfort = oppPl.pool.filter((p) => p.games >= 3 && !unavailable.has(p.champion)).length;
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
        tags.push(`${oppRoleEval.player} ${oppRoleEval.games}g (${wrPct}%)`);
        reasons.push(
          `denies ${oppRoleEval.player}'s ${targetOppRole.toUpperCase()} (${oppRoleEval.games}g, ${wrPct}% WR)`
        );
      }
      if (oppRoleEval.hot) {
        tags.push("Hot-Form Deny");
      }
      if (reasons.length === 0) {
        reasons.push(
          `High Tier-1 patch priority (${Math.round(cm.patch_presence * 100)}% presence, ${Math.round(cm.patch_ban_rate * 100)}% ban)`
        );
        tags.push("Patch OP");
      }

      rawItems.push({
        champion: cn,
        role: targetOppRole,
        rawLogit: totalLogit,
        tags: tags.slice(0, 3),
        reason: reasons.slice(0, 2).join(" · "),
        factors: banFactors,
        safeToBan,
        rosterFit: oppRoleEval.badge,
      });
    }
  }

  // Secondary alphabetical tie-break matches Python `sorted(champs_map.keys())` stable sort order!
  rawItems.sort((a, b) => b.rawLogit - a.rawLogit || a.champion.localeCompare(b.champion));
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

export interface CoachGuardedSuggestion extends ActionSuggestion {
  ownComfortWarning?: string;
  lockedRoleBanWarning?: boolean;
}

/**
 * Live-UI display protection layer for the user's own ban turns (keeps `recommendSlotActions`
 * 100% bit-for-bit identical for Python===TS parity & walk-forward backtests!).
 * Demotes our own active starters' protected picks (`protect_our_picks`) and proven comfort picks
 * (`>=3g` and `>=50% WR`) below clean opponent-threat bans and labels them with an explicit warning.
 * In Phase 2 (`slotPhase === 2`), also demotes bans targeting roles the opponent has already locked
 * (`sum_r role_probs[r] * oppOpenRoleProbs[r] < 0.24`) below open-role bans.
 */
export function applyCoachBanDisplayGuard(params: {
  suggestions: ActionSuggestion[];
  ourTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppOpenRoleProbs?: Record<Role, number>;
  slotPhase?: 1 | 2;
  model?: DraftModelBundle;
  locale?: Locale;
  limit?: number;
}): CoachGuardedSuggestion[] {
  const {
    suggestions,
    ourTeam,
    ourLineup,
    oppOpenRoleProbs,
    slotPhase,
    model,
    limit = 6,
  } = params;
  const starterNames = new Set(Object.values(ourLineup).map((p) => p.player_name));

  const ownWarningByChamp = new Map<string, string>();

  // 1. Protect Our Picks (matches Prep Brief "PROTECT" item!)
  for (const p of ourTeam.protect_our_picks) {
    if (!starterNames.has(p.player_name)) continue;
    const pct = Math.round(p.ban_against_rate * 100);
    ownWarningByChamp.set(
      p.champion,
      `⚠ Own pool — protect: ${p.player_name} ${p.champion} (${pct}% banned vs us)`
    );
  }

  // 2. Proven starter comfort picks (>=3g & >=50% WR) + high-volume staples (>=6g & >=40% WR)
  for (const pl of Object.values(ourLineup)) {
    for (const entry of pl?.pool ?? []) {
      const isProven = entry.games >= 3 && entry.raw_wr >= 0.5;
      const isHighVolumeStaple = entry.games >= 6 && entry.raw_wr >= 0.4;
      if ((isProven || isHighVolumeStaple) && !ownWarningByChamp.has(entry.champion)) {
        const wrPct = Math.round(entry.raw_wr * 100);
        ownWarningByChamp.set(
          entry.champion,
          `⚠ Own comfort — protect: ${pl.player_name} ${entry.games}g ${wrPct}%`
        );
      }
    }
  }

  const checkPhase2LockedRole = Boolean(slotPhase === 2 && oppOpenRoleProbs && model);
  const cleanCalls: CoachGuardedSuggestion[] = [];
  const demotedLockedRoleCalls: CoachGuardedSuggestion[] = [];
  const demotedOwnCalls: CoachGuardedSuggestion[] = [];

  for (const rec of suggestions) {
    const ownWarning = ownWarningByChamp.get(rec.champion);
    let isLockedRoleBan = false;
    if (checkPhase2LockedRole && oppOpenRoleProbs && model) {
      const cm = model.champions[rec.champion];
      if (cm) {
        const openRoleFit = ROLES.reduce(
          (acc, r) => acc + (cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0),
          0
        );
        if (openRoleFit < 0.24) {
          isLockedRoleBan = true;
        }
      }
    }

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
    } else {
      cleanCalls.push(rec);
    }
  }

  const ordered = [...cleanCalls, ...demotedLockedRoleCalls, ...demotedOwnCalls].slice(0, limit);
  // Keep displayed probabilities monotonically non-increasing when own-comfort or Phase-2
  // locked-role bans are demoted below clean bans (prevents `#1 8% · #2 6% · #3 16%`).
  let prevProb = 1.0;
  return ordered.map((item) => {
    const p =
      item.safeToBan === false
        ? Math.min(item.probability, Number(Math.max(0.005, prevProb * 0.92).toFixed(5)))
        : Math.min(item.probability, prevProb);
    prevProb = p;
    return p === item.probability ? item : { ...item, probability: p };
  });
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
  const eloDiff400 = (ourTeam.elo - oppTeam.elo) / 400.0;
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
      w.elo_diff_400 * eloDiff400 +
      (side === "blue" ? 1 : -1) * w.map_side_blue +
      (fp ? 1 : -1) * w.first_pick_order * fpGameFactor +
      (fp ? -1 : 1) * fearlessSpLeverage +
      fearlessPoolLogit;

    const ourCell = ourTeam.explorer.side_order_matrix[key] ?? { games: 0, wins: 0, wr: 0.5 };
    const oppCell = oppTeam.explorer.side_order_matrix[oppKey] ?? { games: 0, wins: 0, wr: 0.5 };

    const ourOverallWr = ourTeam.macro.games > 0 ? ourTeam.macro.wins / ourTeam.macro.games : 0.5;
    const oppOverallWr = oppTeam.macro.games > 0 ? oppTeam.macro.wins / oppTeam.macro.games : 0.5;

    const ourShrunkDelta =
      ourCell.games > 0
        ? (ourCell.wins - ourCell.games * ourOverallWr) / (ourCell.games + priorStrength)
        : 0;
    const oppShrunkDelta =
      oppCell.games > 0
        ? (oppCell.wins - oppCell.games * oppOverallWr) / (oppCell.games + priorStrength)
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

export interface JungleSideSplitParadox {
  blueTopRate: number;
  redTopRate: number;
  blueTopPct: number;
  blueBotPct: number;
  redTopPct: number;
  blueN: number;
  redN: number;
  diffPp: number;
}

/**
 * Single source of truth for Simpson's Paradox jungle start divergence across Prep Brief,
 * Stage Whiteboard, Live Macro Read, and Printable Stage Sheet (|Blue - Red| >= 20pp, n >= 4/side).
 */
export function detectJungleSideSplitParadox(
  oppTeam: TeamDossier | undefined
): JungleSideSplitParadox | null {
  const blueSum = oppTeam?.explorer?.scenarios?.blue?.summary;
  const redSum = oppTeam?.explorer?.scenarios?.red?.summary;
  const blueTop = blueSum?.jungle_start_top_rate;
  const redTop = redSum?.jungle_start_top_rate;
  if (
    blueTop === null ||
    blueTop === undefined ||
    redTop === null ||
    redTop === undefined
  ) {
    return null;
  }
  const blueN = blueSum?.jungle_start_n ?? blueSum?.games ?? 0;
  const redN = redSum?.jungle_start_n ?? redSum?.games ?? 0;
  if (blueN < 4 || redN < 4) return null;
  const diffPp = Math.round(Math.abs(blueTop - redTop) * 100);
  if (diffPp < 20) return null;
  return {
    blueTopRate: blueTop,
    redTopRate: redTop,
    blueTopPct: Math.round(blueTop * 100),
    blueBotPct: Math.round((1 - blueTop) * 100),
    redTopPct: Math.round(redTop * 100),
    blueN,
    redN,
    diffPp,
  };
}

/**
 * Draft-Conditioned Early Macro Plan Read (2026 Season 16 Timers: 0:55 camps / 2:55 Scuttle / 8:00 Voidgrubs!).
 */
export function computeLiveMacroPlanRead(params: {
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourPicks: string[];
  oppPicks: string[];
  oppMapSide?: MapSide;
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  model: DraftModelBundle;
  locale?: Locale;
}) {
  const {
    ourTeam,
    oppTeam,
    ourPicks,
    oppPicks,
    oppMapSide,
    ourRoleOverrides,
    oppRoleOverrides,
    model,
    locale = "en",
  } = params;
  const oppResolved = resolveTeamRolesAndFlex(
    oppPicks,
    model,
    oppTeam,
    undefined,
    locale,
    oppRoleOverrides
  ).resolvedPicks;
  const ourResolved = resolveTeamRolesAndFlex(
    ourPicks,
    model,
    ourTeam,
    undefined,
    locale,
    ourRoleOverrides
  ).resolvedPicks;

  const sideSplitParadox = detectJungleSideSplitParadox(oppTeam);
  const sideSlice = oppMapSide ? oppTeam?.explorer?.scenarios?.[oppMapSide]?.summary : undefined;
  const minSideSample = sideSplitParadox ? 4 : 6;
  const useSideBaseline = Boolean(
    oppMapSide &&
      sideSlice &&
      (sideSlice.jungle_start_n >= minSideSample || sideSlice.games >= minSideSample)
  );
  const mapSideConditioned: MapSide | undefined = useSideBaseline ? oppMapSide : undefined;

  const oppJungler = oppResolved.find((r) => r.primaryRole === "jungle" && r.confidence >= 0.55)?.champion;
  const baseTopStart =
    useSideBaseline &&
    sideSlice!.jungle_start_n >= minSideSample &&
    sideSlice!.jungle_start_top_rate !== null
      ? sideSlice!.jungle_start_top_rate
      : (oppTeam?.macro.jungle_start_top.rate ?? 0.5);
  const baseGrubs = useSideBaseline
    ? sideSlice!.first_grubs_rate
    : (oppTeam?.macro.first_grubs.rate ?? 0.5);
  const baseDrake = useSideBaseline
    ? sideSlice!.first_dragon_rate
    : (oppTeam?.macro.first_dragon.rate ?? 0.5);
  const gankShares =
    useSideBaseline && sideSlice!.first_gank_n >= 4
      ? sideSlice!.first_gank_shares
      : (oppTeam?.macro.first_gank_shares ?? { top: 0.33, mid: 0.33, bot: 0.34 });
  const plateShares =
    useSideBaseline && sideSlice!.plates_total_n >= 6
      ? sideSlice!.plate_shares
      : (oppTeam?.macro.plate_shares_0_14m ?? { top: 0.33, mid: 0.33, bot: 0.34 });

  const rawJRead = oppJungler ? oppTeam?.macro.jungler_plan_reads?.[oppJungler] : undefined;
  const jRead = rawJRead && rawJRead.games >= 2 ? rawJRead : undefined;

  const hasStrongSideSplit = Boolean(useSideBaseline && sideSplitParadox);

  let startTopProb = baseTopStart;
  if (jRead) {
    if (hasStrongSideSplit) {
      const overallTop = oppTeam?.macro.jungle_start_top.rate ?? 0.5;
      const sideShift = baseTopStart - overallTop;
      startTopProb = Math.min(0.98, Math.max(0.02, jRead.start_top_prob + sideShift));
    } else {
      startTopProb = jRead.start_top_prob;
    }
  }
  const grubsProb = jRead ? jRead.first_grubs_prob : baseGrubs;
  const drakeProb = jRead ? jRead.first_dragon_prob : baseDrake;
  const fallbackGank = ([...(["top", "mid", "bot"] as const)]).sort((a, b) => gankShares[b] - gankShares[a])[0];
  const effectiveGankN = useSideBaseline ? sideSlice!.first_gank_n : (oppTeam?.macro.first_gank_n ?? 0);
  const primaryGank = jRead?.primary_gank_lane ?? (oppTeam && effectiveGankN >= 2 ? fallbackGank : null);

  const strongPlateLane = ([...(["top", "mid", "bot"] as const)]).sort(
    (a, b) => plateShares[b] - plateShares[a]
  )[0];

  const ourMid = ourResolved.find((r) => r.primaryRole === "mid")?.champion;
  const ourJgl = ourResolved.find((r) => r.primaryRole === "jungle")?.champion;
  const hasFullMidJgl = Boolean(ourMid && ourJgl);
  const our2v2Prio = hasFullMidJgl
    ? (model.champions[ourMid!]?.early_prio ?? 2) + (model.champions[ourJgl!]?.early_prio ?? 2)
    : 0;

  const gankLabel = primaryGank ? roleLabel(primaryGank, locale) : "low sample";
  const sideTag = mapSideConditioned ? (mapSideConditioned === "blue" ? "Blue Side" : "Red Side") : null;
  const isSeason16 = oppTeam?.has_2026 !== false;
  const campTime = isSeason16 ? "0:55" : "1:30";
  const grubsTime = isSeason16 ? "8:00" : "6:00";

  const bullets: string[] = [
    oppJungler && jRead
      ? `Jungler Lock (${oppJungler}, n=${jRead.games}${hasStrongSideSplit && sideTag ? ` · ${sideTag} adj.` : ""}): ${Math.round(startTopProb * 100)}% Top-quad start (${campTime} camps) → primary first gank ${gankLabel}.`
      : !mapSideConditioned && sideSplitParadox
        ? `Team Baseline (${oppTeam?.team_name ?? "Opponent"} · Side-Split): Blue ${sideSplitParadox.blueTopPct}% Top (n=${sideSplitParadox.blueN}) vs Red ${sideSplitParadox.redTopPct}% Top (n=${sideSplitParadox.redN}, ${campTime} camps) → primary first gank ${gankLabel}.`
        : `Team Baseline (${oppTeam?.team_name ?? "Opponent"}${sideTag ? ` · ${sideTag}` : ""}): ${Math.round(startTopProb * 100)}% Top-quad start (${campTime} camps) → primary first gank ${gankLabel}.`,
    !hasFullMidJgl
      ? `${grubsTime} Objective Call: Awaiting full Mid–Jungle lock — opponent takes Voidgrubs ${Math.round(grubsProb * 100)}% vs First Dragon ${Math.round(drakeProb * 100)}%.`
      : our2v2Prio >= 5
        ? `${grubsTime} Voidgrubs Call: Our Mid–Jungle holds 2v2 prio (${our2v2Prio}/6) — contest ${isSeason16 ? "single-spawn " : ""}Voidgrubs (opponent takes ${Math.round(grubsProb * 100)}%).`
        : `${grubsTime} Objective Call: Opponent takes Voidgrubs ${Math.round(grubsProb * 100)}% vs First Dragon ${Math.round(drakeProb * 100)}% — trade cross-map Dragon if mid pushes late.`,
    `0–14m Outer Plates: Opponent funnels ${Math.round(plateShares[strongPlateLane] * 100)}% of outer plates into ${strongPlateLane.toUpperCase()} (avg GD@14: ${oppTeam?.macro.avg_gd14 !== null && oppTeam?.macro.avg_gd14 !== undefined ? `${oppTeam.macro.avg_gd14 >= 0 ? "+" : ""}${oppTeam.macro.avg_gd14}g` : "n/a"}).`,
  ];

  return {
    conditionedOnJungler: oppJungler && jRead ? oppJungler : null,
    junglerSampleN: jRead?.games ?? (useSideBaseline ? sideSlice!.games : oppTeam?.macro.games ?? 0),
    mapSideConditioned,
    startTopProb,
    grubsProb,
    drakeProb,
    primaryGankLane: primaryGank,
    strongPlateLane,
    bullets,
  };
}

// === BO5 HARD FEARLESS SERIES PLANNER & LINTER ===

export interface Bo5LintIssue {
  id: string;
  severity: "error" | "warning";
  gameNumber: number;
  role?: Role;
  champion?: string;
  title: string;
  detail: string;
  suggestedSwap?: string;
}

export const BO5_ROLE_PROB_MIN = 0.35;

const HIGH_MOBILITY_THREATS_WEB = new Set([
  "Ahri", "Akali", "Ambessa", "Aurora", "Camille", "Ezreal", "Irelia",
  "K'Sante", "Kai'Sa", "Kalista", "Kindred", "LeBlanc", "Lee Sin",
  "Lucian", "Sylas", "Viego", "Yone", "Zeri",
]);

function isTrueTankChamp(cm: ChampionModelEntry | undefined): boolean {
  return isTruePrimaryTank(cm);
}

/**
 * Multi-Objective Pro Swap Scorer shared by `lintBo5Series` and `autoFillBo5Series`
 * (aligned 1-to-1 with Kotlin `DRiftCoachPackAnalyzer.findSafeSwaps`).
 * Guarantees a swap NEVER solves one defect while creating a tankless, Full-AD, 0-carry, or zero-waveclear comp!
 */
function pickBestMultiObjectiveBo5Candidate(params: {
  role: Role;
  allyMap: Partial<Record<Role, string>>;
  enemyMap: Partial<Record<Role, string>>;
  team: TeamDossier | undefined;
  lineup: Record<Role, PlayerProfile> | undefined;
  oppTeam: TeamDossier | undefined;
  avoidSet: Set<string>;
  avoidBanRisk: boolean;
  reservedForLater?: Set<string>;
  prioritizeReserved?: Set<string>;
  model: DraftModelBundle;
}): string | undefined {
  const {
    role,
    allyMap,
    enemyMap,
    team,
    lineup,
    oppTeam,
    avoidSet,
    avoidBanRisk,
    reservedForLater,
    prioritizeReserved,
    model,
  } = params;

  const oppP1Bans = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {} : {};
  const oppP2Bans = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p2_bans ?? {} : {};
  const ourProtectMap = new Map(
    (team?.protect_our_picks ?? []).map((p) => [p.champion, p.ban_against_rate])
  );
  const teamHab = team ? model.team_habits?.[team.team_id] : undefined;
  const player = lineup?.[role] ?? team?.active_lineup[role];
  const poolByChamp = new Map((player?.pool ?? []).map((p) => [p.champion, p]));

  // Compute remaining allies' structural state
  let allyAd = 0;
  let allyAp = 0;
  let allyFront = 0;
  let allyTanks = 0;
  let allyEng = 0;
  let allyWave = 0;
  let allyShred = 0;
  let allyScale = 0;
  let allyCount = 0;
  let allyEarlyOnly = 0;
  let allyLateOnly = 0;
  const allyChamps: string[] = [];
  for (const r of ROLES) {
    if (r === role) continue;
    const ch = allyMap[r];
    if (!ch) continue;
    const cm = model.champions[ch];
    if (!cm) continue;
    allyCount++;
    allyChamps.push(ch);
    const dmgScale = r === "support" ? 0.25 : 1.0;
    if (cm.damage === "AD") allyAd += 1.0 * dmgScale;
    else if (cm.damage === "AP") allyAp += 1.0 * dmgScale;
    else if (cm.damage === "MIX") {
      allyAd += 0.5 * dmgScale;
      allyAp += 0.5 * dmgScale;
    }
    if (isTrueTankChamp(cm)) allyTanks++;
    allyFront += cm.frontline;
    allyEng += cm.engage;
    allyWave += cm.waveclear ?? cm.range_poke;
    allyShred += cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    allyScale += cm.scaling;
    if (cm.early_prio >= 3 && cm.scaling <= 1) allyEarlyOnly++;
    if (cm.scaling >= 3 && cm.early_prio <= 1) allyLateOnly++;
  }

  // Compute enemy state
  let enemyTanks = 0;
  let enemyEngage = 0;
  let enemyMobility = 0;
  const enemyChamps: string[] = [];
  const enemySameRole = enemyMap[role];
  for (const r of ROLES) {
    const ch = enemyMap[r];
    if (!ch) continue;
    const cm = model.champions[ch];
    if (!cm) continue;
    enemyChamps.push(ch);
    if (isTrueTankChamp(cm)) enemyTanks++;
    enemyEngage += cm.engage;
    if (HIGH_MOBILITY_THREATS_WEB.has(ch)) enemyMobility++;
  }

  const remainingFrontRolesAfter = ROLES.filter(
    (r) => r !== role && !allyMap[r] && (r === "top" || r === "jungle" || r === "support")
  ).length;
  const remainingCarryRolesAfter = ROLES.filter(
    (r) => r !== role && !allyMap[r] && r !== "support"
  ).length;

  const isCarryRole = role !== "support";
  const isFrontRole = role === "top" || role === "jungle" || role === "support";
  const mustSupplyTank =
    isFrontRole && allyTanks === 0 && remainingFrontRolesAfter === 0;
  const needsFrontline =
    isFrontRole && (mustSupplyTank || (allyCount >= 2 && (allyFront <= 2 || allyTanks === 0)));
  const needsAp =
    isCarryRole &&
    allyAp < 0.5 &&
    (allyAd >= 1.0 || remainingCarryRolesAfter === 0) &&
    (allyCount >= 2 || role === "mid");
  const needsAd =
    isCarryRole &&
    allyAd < 0.5 &&
    (allyAp >= 1.0 || remainingCarryRolesAfter === 0) &&
    (allyCount >= 2 || role === "bot");
  const needsCarry =
    isCarryRole && allyCount >= 3 && allyAd < 0.5 && allyAp < 0.5;
  const needsEngage =
    (isFrontRole || role === "mid") && allyCount >= 2 && allyEng <= 4;
  const needsWaveclear =
    (role === "mid" || role === "bot") &&
    ((allyCount >= 2 && allyWave <= 4) || (role === "bot" && allyCount >= 1 && allyWave <= 1));
  const needsTankShred =
    isCarryRole && enemyTanks >= 2 && allyShred <= 4;
  const needsLockdown = enemyMobility >= 3;
  const enemyHeavyDive = enemyEngage >= 9;

  const synLifts = model.synergy_lifts ?? {};
  const ctrLifts = model.counter_lifts ?? {};

  const scorePass = (allowBanRisk: boolean, allowReserved: boolean): string | undefined => {
    let bestChamp: string | undefined;
    let bestScore = -Infinity;

    for (const cm of Object.values(model.champions)) {
      const cn = cm.name;
      if (avoidSet.has(cn)) continue;
      if (!allowReserved && reservedForLater?.has(cn)) continue;

      const pe = poolByChamp.get(cn);
      const rp = cm.role_probs[role] ?? 0;
      const isLegal = rp >= BO5_ROLE_PROB_MIN || Boolean(pe && pe.games >= 3 && pe.raw_wr >= 0.5);
      if (!isLegal) continue;
      if (cm.patch_presence < 0.015 && (!pe || pe.games < 2) && cm.pro_picks < 5) continue;

      const highRisk =
        (oppP1Bans[cn] ?? 0) >= 0.14 || (ourProtectMap.get(cn) ?? 0) >= 0.24;
      if (!allowBanRisk && avoidBanRisk && highRisk) continue;

      let sc = 0;

      // 1. Hard Tank / Frontline Structural Floor (prevents 0-tank comps!)
      const isTank = isTrueTankChamp(cm);
      if (mustSupplyTank) {
        if (isTank) sc += 4.6;
        else if (cm.frontline === 2) sc += 1.4;
        else if (cm.frontline === 1) sc -= 3.2;
        else sc -= 6.0;
      } else if (needsFrontline) {
        if (isTank) sc += 2.6;
        else if (cm.frontline === 2) sc += 1.25;
        else if (cm.frontline === 1) sc -= 1.2;
        else sc -= 3.2;
      }

      // 2. Hard Damage Balance & 0-Carry Protection (including 3-tank + 1-AD!)
      if (needsCarry) {
        if (cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX") sc += 3.2;
        else sc -= 4.5;
      } else if (needsAp) {
        if (cm.damage === "AP") sc += 2.8 + (enemyTanks >= 2 ? 0.7 : 0);
        else if (cm.damage === "MIX") sc += 1.3;
        else if (cm.damage === "AD") sc -= 4.2 + (enemyTanks >= 2 ? 1.4 : 0);
        else sc -= 1.6;
      } else if (needsAd) {
        if (cm.damage === "AD") sc += 2.8 + (enemyTanks >= 2 ? 0.7 : 0);
        else if (cm.damage === "MIX") sc += 1.3;
        else if (cm.damage === "AP") sc -= 4.2 + (enemyTanks >= 2 ? 1.4 : 0);
        else sc -= 1.6;
      }
      if (allyAd >= 3.0 && cm.damage === "AD") sc -= 3.5;
      if (allyAp >= 3.0 && cm.damage === "AP") sc -= 3.5;

      // 3. Waveclear, Engage, Tank-Shred, Peel, Lockdown & Tempo Sync
      const wc = cm.waveclear ?? cm.range_poke;
      const ts = cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
      const cc = cm.lockdown_cc ?? cm.engage;

      if (needsWaveclear) {
        sc += wc >= 2 ? 0.65 * (wc - 1) : -1.1;
      }
      if (needsEngage) {
        sc += cm.engage >= 2 ? 0.55 * cm.engage : -0.9;
      }
      if (needsTankShred) {
        sc += ts >= 2 ? 0.55 * ts : -0.6;
      }
      if (enemyHeavyDive && cm.peel >= 2) {
        sc += 0.3 * cm.peel;
      }
      if (needsLockdown && cc >= 3) {
        sc += 0.5;
      }
      if (allyScale <= 7 && allyCount >= 3 && cm.scaling >= 3) {
        sc += 0.55;
      }
      if (allyEarlyOnly >= 2 && cm.scaling >= 3 && cm.early_prio <= 1) sc -= 0.55;
      if (allyLateOnly >= 2 && cm.early_prio >= 3 && cm.scaling <= 1) sc -= 0.55;

      // 3b. Unified Bot-Sup 2v2, Team-Sup, Sejuani/Yone/Nidalee, 5v5 Combos, Economy, River Prio & Objective Burn/Zone
      const bo5Syn = evaluateIncrementalPickSynergy({
        candidate: cn,
        role,
        lockedByRole: allyMap,
        allyPicks: allyChamps,
        oppPicks: enemyChamps,
        starterGames: pe?.games ?? 0,
        model,
        locale: "en",
      });
      sc += bo5Syn.delta * 1.25;

      // 3c. Hard Sejuani >=2 melee allies gate (comfort / Xayah+Rakan must NEVER override Sejuani E requirement!)
      const remainingMeleeCapableAfter = ROLES.filter(
        (r) => r !== role && r !== "bot" && !allyMap[r]
      ).length;
      if (cn === "Sejuani") {
        const allyMelees = allyChamps.filter((c) => MELEE_CHAMPS.has(c)).length;
        if (allyMelees + remainingMeleeCapableAfter < 2) {
          sc -= 6.5;
        }
      } else if (allyChamps.includes("Sejuani") && role !== "bot") {
        const curSejMelees = allyChamps.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
        if (!MELEE_CHAMPS.has(cn) && curSejMelees + remainingMeleeCapableAfter < 2) {
          sc -= 6.5;
        } else if (MELEE_CHAMPS.has(cn) && curSejMelees < 2) {
          sc += 1.4;
        }
      }

      // 4. Pro Sample Reliability + Patch Meta + Starter Comfort + Team DNA
      const isFringe = cm.pro_picks < 20 && cm.patch_presence < 0.05 && (!pe || pe.games < 2);
      if (isFringe) sc -= 1.95;
      if (cm.patch_presence < 0.06 && cm.pro_picks < 55 && (!pe || pe.games < 2)) sc -= 0.75;
      sc +=
        2.1 * cm.patch_presence +
        1.25 * cm.patch_pick_rate +
        1.2 * Math.max(-0.1, Math.min(0.1, cm.elo_adj_edge)) +
        0.4 * (cm.blind_safety - 0.5);

      if (pe && pe.games > 0) {
        const wrQual = pe.games >= 4 && pe.raw_wr < 0.36 ? -0.45 : 1.9 * (pe.eb_wr - 0.5);
        sc +=
          0.65 * Math.log1p(pe.games) +
          wrQual +
          0.0007 * Math.max(-400, Math.min(400, pe.avg_gd14 ?? 0)) +
          (pe.hot_streak ? 0.45 : 0);
      }

      if (teamHab) {
        sc += 2.6 * (teamHab.all_picks?.[cn] ?? 0) + 1.4 * (teamHab.p1_picks?.[cn] ?? 0);
      }

      // 5. Direct Lane Matchup + 5v5 Counter Lifts + Ally 2v2 Synergies
      if (enemySameRole) {
        const lc = model.lane_counters.find(
          (x) => x.role === role && x.champ === cn && x.vs === enemySameRole && x.games >= 4
        );
        if (lc) {
          sc +=
            3.0 * Math.max(-0.2, Math.min(0.2, lc.elo_edge)) +
            0.0009 * Math.max(-500, Math.min(500, lc.avg_gd14 ?? 0));
        }
      }
      let synSum = 0;
      for (const ally of allyChamps) {
        const k = cn < ally ? `${cn}|${ally}` : `${ally}|${cn}`;
        synSum += synLifts[k] ?? 0;
      }
      sc += Math.max(-0.7, Math.min(1.1, synSum * 0.6));

      let ctrSum = 0;
      for (const en of enemyChamps) {
        ctrSum += ctrLifts[`${en}|${cn}`] ?? 0;
      }
      sc += Math.max(-0.7, Math.min(0.9, ctrSum * 0.4));

      if (avoidBanRisk) {
        sc -= 1.6 * (oppP2Bans[cn] ?? 0);
      }

      if (prioritizeReserved?.has(cn)) {
        sc += 1.85;
      }

      if (sc > bestScore) {
        bestScore = sc;
        bestChamp = cn;
      }
    }
    return bestChamp;
  };

  return (
    scorePass(false, false) ??
    scorePass(true, false) ??
    scorePass(false, true) ??
    scorePass(true, true)
  );
}

/**
 * Auto-fill a legal, ban-risk-aware, role-verified, multi-objective comp-balanced 5-Game Hard Fearless series blueprint!
 * Guarantees every planned 5-man comp maintains true tank frontline, AD/AP balance, engage, and waveclear,
 * interleaves games chronologically so neither side pre-steals all 5 games' meta before Game 1,
 * and never assigns unproven off-role picks (`role_probs[role] < 0.35`).
 */
export function autoFillBo5Series(
  strategy: "comfort_first" | "save_comfort_g45",
  ourTeam: TeamDossier | undefined,
  oppTeam: TeamDossier | undefined,
  model: DraftModelBundle,
  ourLineupOverride?: Record<Role, PlayerProfile>,
  oppLineupOverride?: Record<Role, PlayerProfile>
): Bo5GamePlan[] {
  const usedGlobal = new Set<string>();
  const plans: Bo5GamePlan[] = ([1, 2, 3, 4, 5] as const).map((gn) => ({
    gameNumber: gn,
    ourPicks: {},
    oppExpected: {},
    notes: "",
  }));

  // For `save_comfort_g45`, reserve our starters' top-2 proven comfort picks per role for Games 4–5
  const reservedComfort = new Set<string>();
  if (strategy === "save_comfort_g45") {
    for (const r of ROLES) {
      const pool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
      const top2 = pool
        .filter(
          (p) =>
            p.games >= 3 &&
            ((model.champions[p.champion]?.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
              p.raw_wr >= 0.5)
        )
        .slice(0, 2);
      for (const pe of top2) reservedComfort.add(pe.champion);
    }
  }

  // Draft roles in comp-anchoring order (Mid/Bot carries set damage profile, Top/Jgl/Sup guarantee tank + engage + AP/AD balance)
  const draftRoleOrder: Role[] = ["mid", "bot", "top", "jungle", "support"];

  // Interleave Games 1 -> 5 chronologically (alternating who opens first each game!) so opponent
  // never drains all 5 games of meta before our Game 1 starts.
  let sharedReservedBurned = 0;
  const maxSharedReservedBurns = Math.max(
    0,
    reservedComfort.size - Math.ceil(reservedComfort.size * 0.7)
  );
  const perRoleSharedBurned: Partial<Record<Role, number>> = {};
  for (let gi = 0; gi < 5; gi++) {
    const reserveActive = strategy === "save_comfort_g45" && gi < 3 ? reservedComfort : undefined;
    const deployReserved = strategy === "save_comfort_g45" && gi >= 3 ? reservedComfort : undefined;
    const ourOpens = gi % 2 === 0;
    for (const r of draftRoleOrder) {
      // In Games 1–3 of `save_comfort_g45`, guarantee >=70% of our reserved comfort stays saved
      // (<=1 shared burn per role, <=30% total) while letting opponent starters play their own 3+g comfort!
      let oppAvoidOurReserved: Set<string> | undefined;
      if (reserveActive && reserveActive.size > 0) {
        const oppPool = oppLineupOverride?.[r]?.pool ?? oppTeam?.active_lineup[r]?.pool ?? [];
        const canShareRole =
          sharedReservedBurned < maxSharedReservedBurns && (perRoleSharedBurned[r] ?? 0) < 2;
        const oppOwnComfort = canShareRole
          ? new Set(
              oppPool
                .filter(
                  (p, idx) =>
                    p.games >= 3 &&
                    (idx < 2 || (p.games >= 6 && p.raw_wr >= 0.5)) &&
                    ((model.champions[p.champion]?.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
                      p.raw_wr >= 0.5)
                )
                .slice(0, 5)
                .map((p) => p.champion)
            )
          : new Set<string>();
        oppAvoidOurReserved = new Set(
          Array.from(reserveActive).filter((ch) => !oppOwnComfort.has(ch))
        );
      }

      const sides: Array<"our" | "opp"> = ourOpens ? ["our", "opp"] : ["opp", "our"];
      for (const side of sides) {
        if (side === "our") {
          const chosen = pickBestMultiObjectiveBo5Candidate({
            role: r,
            allyMap: plans[gi].ourPicks,
            enemyMap: plans[gi].oppExpected,
            team: ourTeam,
            lineup: ourLineupOverride,
            oppTeam,
            avoidSet: usedGlobal,
            avoidBanRisk: true,
            reservedForLater: reserveActive,
            prioritizeReserved: deployReserved,
            model,
          });
          if (chosen) {
            plans[gi].ourPicks[r] = chosen;
            usedGlobal.add(chosen);
          }
        } else {
          const chosenOpp = pickBestMultiObjectiveBo5Candidate({
            role: r,
            allyMap: plans[gi].oppExpected,
            enemyMap: plans[gi].ourPicks,
            team: oppTeam,
            lineup: oppLineupOverride,
            oppTeam: ourTeam,
            avoidSet: usedGlobal,
            avoidBanRisk: false,
            reservedForLater: oppAvoidOurReserved,
            model,
          });
          if (chosenOpp) {
            plans[gi].oppExpected[r] = chosenOpp;
            usedGlobal.add(chosenOpp);
            if (reserveActive?.has(chosenOpp)) {
              sharedReservedBurned++;
              perRoleSharedBurned[r] = (perRoleSharedBurned[r] ?? 0) + 1;
            }
          }
        }
      }
    }
  }

  return plans;
}

/**
 * Accurately measures how many of our starters' top-2 proven comfort picks were successfully
 * reserved for Games 4–5 (not burned in Games 1–3 by either side).
 */
export function countSavedComfortForG45(
  plans: Bo5GamePlan[],
  ourTeam: TeamDossier | undefined,
  model: DraftModelBundle,
  ourLineupOverride?: Record<Role, PlayerProfile>
): { savedCount: number; reservedTotal: number; deployedInG45Count: number } {
  const reserved = new Set<string>();
  for (const r of ROLES) {
    const pool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
    const top2 = pool
      .filter(
        (p) =>
          p.games >= 3 &&
          ((model.champions[p.champion]?.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
            p.raw_wr >= 0.5)
      )
      .slice(0, 2);
    for (const pe of top2) reserved.add(pe.champion);
  }
  const burnedG13 = new Set<string>();
  for (const gp of plans.slice(0, 3)) {
    for (const r of ROLES) {
      if (gp.ourPicks[r]) burnedG13.add(gp.ourPicks[r]!);
      if (gp.oppExpected[r]) burnedG13.add(gp.oppExpected[r]!);
    }
  }
  const ourG45 = new Set<string>();
  for (const gp of plans.slice(3, 5)) {
    for (const r of ROLES) {
      if (gp.ourPicks[r]) ourG45.add(gp.ourPicks[r]!);
    }
  }
  let savedCount = 0;
  let deployedInG45Count = 0;
  for (const ch of reserved) {
    if (!burnedG13.has(ch)) savedCount++;
    if (ourG45.has(ch)) deployedInG45Count++;
  }
  return { savedCount, reservedTotal: reserved.size, deployedInG45Count };
}

/**
 * Assigns each of a team's 5 pick slots a unique Role (`TOP → JGL → MID → BOT → SUP`):
 * filled slots claim their resolved primary role first; empty slots deterministically
 * receive only the remaining unassigned roles so starters are never duplicated or hidden.
 */
export function assignPickSlotRoles(
  pickSlots: Array<{ i: number }>,
  actions: string[],
  resolvedPicks: ResolvedPickRole[]
): Role[] {
  const claimed = new Set<Role>();
  const assigned: Array<Role | null> = pickSlots.map(({ i }) => {
    const ch = actions[i];
    if (!ch) return null;
    const res = resolvedPicks.find((r) => r.champion === ch);
    if (res && !claimed.has(res.primaryRole)) {
      claimed.add(res.primaryRole);
      return res.primaryRole;
    }
    const viableFree = res?.viableRoles.find((vr) => !claimed.has(vr));
    if (viableFree) {
      claimed.add(viableFree);
      return viableFree;
    }
    return null;
  });

  const remaining = ROLES.filter((r) => !claimed.has(r));
  let remIdx = 0;
  return assigned.map((role, idx) => {
    if (role) return role;
    const next = remaining[remIdx++];
    return next ?? ROLES[idx % 5];
  });
}

/**
 * Lint a 5-game Bo5 Series Blueprint for Hard Fearless duplicates, Opponent P1 Ban Risks,
 * unproven off-role picks, damage skew (including 3-tank+1-AD & 0-carry), tankless frontline,
 * low engage, and weak waveclear — offering 1-click multi-objective comp-aware unburned swaps!
 */
export function lintBo5Series(
  plans: Bo5GamePlan[],
  ourTeam: TeamDossier | undefined,
  oppTeam: TeamDossier | undefined,
  model: DraftModelBundle,
  _locale: Locale = "en",
  ourLineupOverride?: Record<Role, PlayerProfile>
): Bo5LintIssue[] {
  const issues: Bo5LintIssue[] = [];
  const allPlanned = new Set<string>();
  for (const gp of plans) {
    for (const r of ROLES) {
      if (gp.ourPicks[r]) allPlanned.add(gp.ourPicks[r]!);
      if (gp.oppExpected[r]) allPlanned.add(gp.oppExpected[r]!);
    }
  }

  const findSafeSwap = (gp: Bo5GamePlan, r: Role, avoidSet: Set<string>): string | undefined =>
    pickBestMultiObjectiveBo5Candidate({
      role: r,
      allyMap: gp.ourPicks,
      enemyMap: gp.oppExpected,
      team: ourTeam,
      lineup: ourLineupOverride,
      oppTeam,
      avoidSet,
      avoidBanRisk: true,
      model,
    });

  // 1. Hard Fearless Duplicate Burn detection (across both teams!)
  const firstSeen = new Map<string, { game: number; side: string }>();
  for (const gp of plans) {
    for (const r of ROLES) {
      const checks: Array<{ ch?: string; side: "our" | "opp" }> = [
        { ch: gp.ourPicks[r], side: "our" },
        { ch: gp.oppExpected[r], side: "opp" },
      ];
      for (const { ch, side } of checks) {
        if (!ch) continue;
        const prev = firstSeen.get(ch);
        if (prev) {
          issues.push({
            id: `dup-${gp.gameNumber}-${side}-${r}-${ch}`,
            severity: "error",
            gameNumber: gp.gameNumber,
            role: side === "our" ? r : undefined,
            champion: ch,
            title: `Game ${gp.gameNumber} Fearless Conflict: ${ch}`,
            detail: `${ch} was already locked in Game ${prev.game} — permanently burned for Game ${gp.gameNumber} under Hard Fearless.`,
            suggestedSwap: side === "our" ? findSafeSwap(gp, r, allPlanned) : undefined,
          });
        } else {
          firstSeen.set(ch, { game: gp.gameNumber, side });
        }
      }
    }
  }

  // 2. Opponent Phase-1 Ban Risk + Respect Ban Risk + Off-Role Check on our planned picks
  const oppP1Bans = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {} : {};
  const ourProtectMap = new Map(
    (ourTeam?.protect_our_picks ?? []).map((p) => [p.champion, p.ban_against_rate])
  );

  for (const gp of plans) {
    const ourList: string[] = [];
    for (const r of ROLES) {
      const ch = gp.ourPicks[r];
      if (!ch) continue;
      ourList.push(ch);
      const cm = model.champions[ch];
      const starterPool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
      const starterGames = starterPool.find((p) => p.champion === ch)?.games ?? 0;

      // Unproven off-role pick warning (rp < 0.15 && starterGames < 2)
      if (cm && (cm.role_probs[r] ?? 0) < 0.15 && starterGames < 2) {
        issues.push({
          id: `offrole-${gp.gameNumber}-${r}-${ch}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: r,
          champion: ch,
          title: `Game ${gp.gameNumber} Off-Role Pick: ${ch} (${r.toUpperCase()})`,
          detail: `${ch} has only ${Math.round((cm.role_probs[r] ?? 0) * 100)}% pro ${r.toUpperCase()} share and <2 starter games.`,
          suggestedSwap: findSafeSwap(gp, r, allPlanned),
        });
      }

      const oppBanRate = oppP1Bans[ch] ?? 0;
      const againstUs = ourProtectMap.get(ch) ?? 0;
      if (oppBanRate >= 0.14 || againstUs >= 0.24) {
        const swap = findSafeSwap(gp, r, allPlanned);
        issues.push({
          id: `banrisk-${gp.gameNumber}-${r}-${ch}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: r,
          champion: ch,
          title: `Game ${gp.gameNumber} High Ban Risk: ${ch} (${r.toUpperCase()})`,
          detail: `${oppTeam?.team_name ?? "Opponent"} P1 ban rate ${Math.round(oppBanRate * 100)}% / banned vs us ${Math.round(againstUs * 100)}%.`,
          suggestedSwap: swap,
        });
      }
    }

    // 3. Unfilled / Pool-Exhausted Slot Check (when game is partially filled)
    if (ourList.length > 0 && ourList.length < 5) {
      for (const r of ROLES) {
        if (!gp.ourPicks[r]) {
          issues.push({
            id: `empty-${gp.gameNumber}-${r}`,
            severity: "warning",
            gameNumber: gp.gameNumber,
            role: r,
            title: `Game ${gp.gameNumber} Pool Exhausted / Open Slot (${r.toUpperCase()})`,
            detail: `No role-verified champion assigned for this lane — pick a manual pocket option.`,
          });
        }
      }
    }

    // 4. Full 5-Man Multi-Objective Structural & Synergy Comp Checks
    if (ourList.length === 5) {
      let adW = 0;
      let apW = 0;
      let mixW = 0;
      let trueTanks = 0;
      let maxFront = 0;
      let frontSum = 0;
      let engSum = 0;
      let waveSum = 0;
      for (const r of ROLES) {
        const ch = gp.ourPicks[r];
        const cm = ch ? model.champions[ch] : undefined;
        if (!cm) continue;
        const dmgScale = r === "support" ? 0.25 : 1.0;
        if (cm.damage === "AD") adW += 1.0 * dmgScale;
        else if (cm.damage === "AP") apW += 1.0 * dmgScale;
        else if (cm.damage === "MIX") {
          adW += 0.5 * dmgScale;
          apW += 0.5 * dmgScale;
          mixW += 1;
        }
        if (isTrueTankChamp(cm)) trueTanks++;
        if (cm.frontline > maxFront) maxFront = cm.frontline;
        frontSum += cm.frontline;
        engSum += cm.engage;
        waveSum += cm.waveclear ?? cm.range_poke;
      }

      const isZeroCarry = adW < 0.5 && apW < 0.5 && mixW === 0;
      const isFullAd = !isZeroCarry && (adW >= 4.0 || (adW >= 1.0 && apW < 0.5 && mixW === 0));
      const isFullAp = !isZeroCarry && (apW >= 4.0 || (apW >= 1.0 && adW < 0.5 && mixW === 0));

      if (isZeroCarry) {
        const pivotRole: Role = "bot";
        issues.push({
          id: `zerocarry-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Zero Primary Carries (0 AD/AP)`,
          detail: "A 5-tank/utility draft lacks sustained DPS to close teamfights.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      } else if (isFullAd || isFullAp) {
        const pivotRole: Role = isFullAd
          ? ((["mid", "jungle", "top"] as Role[]).find(
              (r) => gp.ourPicks[r] && model.champions[gp.ourPicks[r]!]?.damage === "AD"
            ) ?? "mid")
          : ((["bot", "top", "jungle", "mid"] as Role[]).find(
              (r) => gp.ourPicks[r] && model.champions[gp.ourPicks[r]!]?.damage === "AP"
            ) ?? "bot");
        issues.push({
          id: `dmg-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Skewed Damage Profile (${isFullAd ? "Full AD · 0 AP" : "Full AP · 0 AD"})`,
          detail: "Opponent can punish this planned lineup with single-resistance itemization.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      }

      // True tankless check (maxFront <= 2 catches 2-bruiser comps with 0 primary tank!)
      if (trueTanks === 0 && maxFront <= 2) {
        const pivotRole: Role =
          (["support", "top", "jungle"] as Role[]).find(
            (r) => (model.champions[gp.ourPicks[r] ?? ""]?.frontline ?? 0) <= 1
          ) ?? "support";
        issues.push({
          id: `frontline-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Tankless / Fragile Frontline (${frontSum}/15)`,
          detail: "Lacks a true primary frontline tank (frontline ≥ 3) to facecheck objectives and absorb engage.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      }

      // Sejuani < 2 melee teammates synergy lint
      if (ourList.includes("Sejuani")) {
        const meleeAllies = ourList.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
        if (meleeAllies < 2) {
          const pivotRole: Role =
            (["support", "top", "mid"] as Role[]).find(
              (r) => gp.ourPicks[r] && gp.ourPicks[r] !== "Sejuani" && !MELEE_CHAMPS.has(gp.ourPicks[r]!)
            ) ?? "support";
          issues.push({
            id: `sej-melee-${gp.gameNumber}`,
            severity: "warning",
            gameNumber: gp.gameNumber,
            role: pivotRole,
            champion: gp.ourPicks[pivotRole],
            title: `Game ${gp.gameNumber} Sejuani Low Melee Support (${meleeAllies} melee)`,
            detail: `Sejuani needs ≥2 melee teammates to reliably stack E Permafrost (currently ${meleeAllies}).`,
            suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
          });
        }
      }

      // Kalista + non-engage support synergy lint
      if (
        gp.ourPicks.bot === "Kalista" &&
        gp.ourPicks.support &&
        !ENGAGE_TANK_SUPS.has(gp.ourPicks.support) &&
        gp.ourPicks.support !== "Renata Glasc"
      ) {
        issues.push({
          id: `kalista-sup-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: "support",
          champion: gp.ourPicks.support,
          title: `Game ${gp.gameNumber} Kalista Bot–Sup Mismatch (${gp.ourPicks.support})`,
          detail: `Kalista R Fate's Call requires an engage/frontline support rather than ${gp.ourPicks.support}.`,
          suggestedSwap: findSafeSwap(gp, "support", allPlanned),
        });
      }

      if (engSum <= 3) {
        const pivotRole: Role =
          (["support", "jungle", "top"] as Role[]).find(
            (r) => (model.champions[gp.ourPicks[r] ?? ""]?.engage ?? 0) <= 1
          ) ?? "support";
        issues.push({
          id: `engage-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Low Hard Engage (${engSum}/15)`,
          detail: "Struggles to force objective fights or punish enemy flashes.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      }

      if (waveSum <= 4) {
        const pivotRole: Role =
          (["mid", "bot"] as Role[]).find(
            (r) => (model.champions[gp.ourPicks[r] ?? ""]?.waveclear ?? 1) <= 1
          ) ?? "mid";
        issues.push({
          id: `waveclear-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Low Waveclear (${waveSum}/15)`,
          detail: "Vulnerable to siege push and Baron defense without reliable waveclear.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      }
    }
  }

  return issues;
}

export interface CompactUrlScenario {
  our: string;
  opp: string;
  g: number;
  side: MapSide;
  fp: 0 | 1;
  acts: string[];
  burn: FearlessBurnRecord[];
  cw: number;
}

export function encodeScenarioToQuery(s: CompactUrlScenario): string {
  const payload = JSON.stringify(s);
  if (typeof window !== "undefined" && typeof window.btoa === "function") {
    return encodeURIComponent(window.btoa(encodeURIComponent(payload)));
  }
  return Buffer.from(payload, "utf-8").toString("base64url");
}

export function decodeScenarioFromQuery(raw: string): CompactUrlScenario | null {
  if (!raw || raw.length > 16384) return null;
  try {
    let jsonStr = "";
    if (typeof window !== "undefined" && typeof window.atob === "function") {
      jsonStr = decodeURIComponent(window.atob(decodeURIComponent(raw)));
    } else {
      jsonStr = Buffer.from(raw, "base64url").toString("utf-8");
    }
    const obj = JSON.parse(jsonStr);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    if (typeof obj.our !== "string" || !obj.our.trim() || typeof obj.opp !== "string" || !obj.opp.trim()) {
      return null;
    }
    if (!Array.isArray(obj.acts)) return null;

    const rawG = Number(obj.g);
    const safeG = Number.isInteger(rawG) && rawG >= 1 && rawG <= 5 ? rawG : 1;
    const safeSide: MapSide = obj.side === "red" ? "red" : "blue";
    const safeFp: 0 | 1 = obj.fp === 1 || obj.fp === true ? 1 : 0;
    const rawCw = Number(obj.cw);
    const safeCw = Number.isFinite(rawCw) ? Math.max(0, Math.min(100, Math.round(rawCw))) : 50;

    const seenBurn = new Set<string>();
    const safeBurn: FearlessBurnRecord[] = Array.isArray(obj.burn)
      ? (obj.burn as unknown[])
          .filter(
            (b: unknown): b is Record<string, unknown> =>
              Boolean(b && typeof b === "object" && !Array.isArray(b)) &&
              typeof (b as Record<string, unknown>).champion === "string" &&
              (b as Record<string, unknown>).champion !== ""
          )
          .slice(0, 50)
          .map((b: Record<string, unknown>) => {
            const gn = Number(b.gameNumber);
            return {
              champion: String(b.champion).trim().slice(0, 64),
              gameNumber: Number.isInteger(gn) && gn >= 1 && gn <= 5 ? gn : 1,
              teamId: typeof b.teamId === "string" ? b.teamId.slice(0, 40) : "",
            };
          })
          .filter((b) => {
            if (!b.champion || seenBurn.has(b.champion)) return false;
            seenBurn.add(b.champion);
            return true;
          })
      : [];

    // Deduplicate acts and strip any champion already burned in prior Hard Fearless games
    const seenAct = new Set<string>();
    const safeActs = obj.acts
      .slice(0, 20)
      .map((a: unknown) => {
        const clean = typeof a === "string" ? a.trim().slice(0, 64) : "";
        if (!clean || seenBurn.has(clean) || seenAct.has(clean)) return "";
        seenAct.add(clean);
        return clean;
      });

    return {
      our: obj.our.trim().slice(0, 40),
      opp: obj.opp.trim().slice(0, 40),
      g: safeG,
      side: safeSide,
      fp: safeFp,
      acts: safeActs,
      burn: safeBurn,
      cw: safeCw,
    };
  } catch {
    return null;
  }
}

export const DDRAGON_VERSION = "16.24.1";

export function getChampionPortraitUrl(champName: string, ddKey?: string): string | null {
  const clean = ddKey?.trim();
  if (!clean) return null;
  return `https://ddragon.leagueoflegends.com/cdn/${DDRAGON_VERSION}/img/champion/${clean}.png`;
}

export function getChampionSplashUrl(champName: string, ddKey?: string): string | null {
  const clean = ddKey?.trim();
  if (!clean) return null;
  return `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${clean}_0.jpg`;
}

export function getChampionCenteredSplashUrl(champName: string, ddKey?: string): string | null {
  const clean = ddKey?.trim();
  if (!clean) return null;
  return `https://ddragon.leagueoflegends.com/cdn/img/champion/centered/${clean}_0.jpg`;
}

export function getChampionLoadingUrl(champName: string, ddKey?: string): string | null {
  const clean = ddKey?.trim();
  if (!clean) return null;
  return `https://ddragon.leagueoflegends.com/cdn/img/champion/loading/${clean}_0.jpg`;
}

export function getSummonersRiftMapUrl(): string {
  return `https://ddragon.leagueoflegends.com/cdn/${DDRAGON_VERSION}/img/map/map11.png`;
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
  aiBans: string[];
  userBans: string[];
  burnedFearless: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  aiStrategy?: AiOpponentStrategy;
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
    userBans,
    burnedFearless,
    unavailable,
    comfortSlider,
    aiStrategy = "team_dna",
    model,
    locale = "en",
  } = params;

  // Roster-aware role resolution (respects team-specific pocket/off-role picks, not meta-only!)
  const aiRoleState = resolveTeamRolesAndFlex(aiPicks, model, aiTeam, aiLineup, locale);
  const userRoleState = resolveTeamRolesAndFlex(userPicks, model, userTeam, userLineup, locale);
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
          (p) => p.games >= 3 && !unavailable.has(p.champion)
        ).length;
        const bSurv = (userLineup[b]?.pool ?? []).filter(
          (p) => p.games >= 3 && !unavailable.has(p.champion)
        ).length;
        return aSurv - bSurv;
      })[0];
    }
  }

  const synLookup = new Map<string, SynergyPair>();
  for (const sp of model.synergy_pairs) {
    synLookup.set(`${sp.a}|${sp.b}`, sp);
    synLookup.set(`${sp.b}|${sp.a}`, sp);
  }
  const ctrLookup = new Map<string, LaneCounter>();
  for (const lc of model.lane_counters) {
    ctrLookup.set(`${lc.role}|${lc.champ}|${lc.vs}`, lc);
  }
  const setupLifts = model.setup_lifts ?? {};

  // Live composition profiles for both teams
  const aiComp = evalCompScoreAndDiag(aiPicks, model, locale);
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
    const openComfort = (pl?.pool ?? []).filter((p) => p.games >= 3 && !unavailable.has(p.champion)).length;
    const openMeta = Object.values(model.champions).filter(
      (c) => !unavailable.has(c.name) && (c.role_probs[r] ?? 0) >= 0.35 && c.patch_presence >= 0.16
    ).length;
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
      if (lc && (lc.elo_edge >= 0.025 || (lc.avg_gd14 ?? 0) >= 220)) {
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
    lineup: Record<Role, PlayerProfile>
  ): CachedSideState => {
    const key = picks.join("|");
    const hit = cache.get(key);
    if (hit) return hit;
    const comp = evalCompScoreAndDiag(picks, model, locale);
    const res = resolveTeamRolesAndFlex(picks, model, team, lineup, locale).resolvedPicks;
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
      burnedFearless,
      comfortSlider,
      model,
      locale,
    }).netDraftEdgePct;

    const aiSide = getCachedSide(aiSideCache, curAiPicks, aiTeam, aiLineup);
    const usSide = getCachedSide(userSideCache, curUserPicks, userTeam, userLineup);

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
    const aiStarterNames = new Set(Object.values(aiLineup).map((p) => p?.player_name).filter(Boolean));
    const aiProtectedOpen = new Set<string>(
      (aiTeam.protect_our_picks ?? [])
        .filter((p) => aiStarterNames.has(p.player_name) && (aiOpen[p.role] ?? 0) >= 0.4)
        .map((p) => p.champion)
    );
    const aiTopComfortOpen = new Set<string>();
    const aiProvenComfortOpen = new Set<string>();
    for (const r of ROLES) {
      if ((aiOpen[r] ?? 0) < 0.4) continue;
      const goodPool = (aiLineup[r]?.pool ?? []).filter(
        (p) => p.games >= 2 && p.raw_wr >= 0.45 && !unavailable.has(p.champion)
      );
      goodPool.slice(0, 3).forEach((p) => aiTopComfortOpen.add(p.champion));
      for (const p of aiLineup[r]?.pool ?? []) {
        if ((p.games >= 3 && p.raw_wr >= 0.48) || (p.games >= 2 && p.hot_streak && p.raw_wr >= 0.5)) {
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

    const prelim: BanCand[] = [];
    for (const cn of Object.keys(model.champions)) {
      if (unavailable.has(cn)) continue;
      const cm = model.champions[cn];

      const userRoleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * userOpen[r], 0);
      // HARD OPEN-ROLE GATE: Never waste a Phase-2 ban on a lane the user already locked!
      if (slot.phase === 2 && userRoleFit < 0.24) continue;
      if (userRoleFit < 0.08) continue;

      const targetRole = [...ROLES].sort(
        (a, b) => (cm.role_probs[b] ?? 0) * userOpen[b] - (cm.role_probs[a] ?? 0) * userOpen[a]
      )[0];

      // A. Live 2v2 & 5v5 Combo Breaker
      let comboScore = 0;
      let comboPartner = "";
      let comboLift = 0;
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
      if (userPicks.includes("Xayah") && cn === "Rakan" && userOpen.support >= 0.45) {
        comboScore = Math.max(comboScore, 2.35);
        comboPartner = "Xayah";
        comboLift = Math.max(comboLift, 2.2);
      } else if (userPicks.includes("Orianna") && BALL_DELIVERY_PARTNERS.has(cn) && userRoleFit >= 0.45) {
        comboScore = Math.max(comboScore, 1.55);
        comboPartner = comboPartner || "Orianna";
        comboLift = Math.max(comboLift, 1.7);
      } else if (userPicks.includes("Lucian") && LUCIAN_ENABLERS.has(cn) && userOpen.support >= 0.45) {
        comboScore = Math.max(comboScore, 1.65);
        comboPartner = comboPartner || "Lucian";
        comboLift = Math.max(comboLift, 1.8);
      } else if (userPicks.includes("Kalista") && ENGAGE_TANK_SUPS.has(cn) && userOpen.support >= 0.45) {
        comboScore = Math.max(comboScore, 1.5);
        comboPartner = comboPartner || "Kalista";
        comboLift = Math.max(comboLift, 1.7);
      }

      // B. Protect AI's Own Locked Picks (cuts hard Δ₂ lane counters in User's STILL-OPEN lanes!)
      let protectScore = 0;
      let protectedAlly = "";
      let protectEdge = 0;
      let protectGd14: number | null = null;
      for (const aRes of aiResolved) {
        if (userOpen[aRes.primaryRole] < 0.42) continue;
        if ((cm.role_probs[aRes.primaryRole] ?? 0) < 0.2) continue;
        const lc = ctrLookup.get(`${aRes.primaryRole}|${cn}|${aRes.champion}`);
        if (lc && lc.games >= 4 && (lc.elo_edge >= 0.015 || (lc.avg_gd14 ?? 0) >= 180)) {
          const val = Math.max(0, lc.elo_edge * 34) + Math.max(0, (lc.avg_gd14 ?? 0) / 220);
          if (val > protectScore) {
            protectScore = val;
            protectedAlly = aRes.champion;
            protectEdge = lc.elo_edge;
            protectGd14 = lc.avg_gd14;
          }
        }
      }

      // C. Comp-Archetype Defense (Phase 2: protect AI's live win condition!)
      let compDefScore = 0;
      let compDefNote = "";
      if (slot.phase === 2 && aiPicks.length >= 3) {
        if ((aiArchCounts.poke_siege ?? 0) >= 1 && aiComp.front <= 2 && cm.engage >= 2) {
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
          ((cm.role_probs[scenarioTargetRole] ?? 0) >= 0.25 ||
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
      let reason = `${targetRole.toUpperCase()} open — high patch priority (${Math.round(cm.patch_presence * 100)}% presence)`;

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
          `Protects ${aiTeam.team_name}'s locked ${protectedAlly} (+${(protectEdge * 100).toFixed(1)}% Δ₂${protectGd14 && protectGd14 >= 150 ? `, +${protectGd14} GD@14` : ""})`,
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
          `Pinches your open ${targetRole.toUpperCase()} pool${userEval.player && userEval.games > 0 ? ` (${userEval.player} ${userEval.games}g)` : ""}`,
        ],
        [
          rosterThreat,
          "target_denial",
          userEval.player && userEval.games > 0
            ? `Denies ${userEval.player}'s open ${targetRole.toUpperCase()} threat (${userEval.games}g, ${Math.round(userEval.rawWr * 100)}% WR)`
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
    let bestBan = topK[0];
    let bestFinal = -Infinity;
    for (const c of topK) {
      let edgeDropIfAllowed = 0;
      if (userPicks.length < 5) {
        const edgeIfUserGets = evaluateTacticalBoardDelta(aiPicks, [...userPicks, c.champion]).tactical;
        edgeDropIfAllowed = Math.max(0, baseTacticalNow - edgeIfUserGets);
      }
      const total = c.score + Math.min(2.6, edgeDropIfAllowed * 0.35);
      if (total > bestFinal) {
        bestFinal = total;
        bestBan = c;
      }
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

  const userCompNow = evalCompScoreAndDiag(userPicks, model, locale);
  const userMobilityCount = userPicks.filter((c) => HIGH_MOBILITY_THREATS_WEB.has(c)).length;
  const aiLockedByRole: Partial<Record<Role, string>> = {};
  for (const r of aiResolved) aiLockedByRole[r.primaryRole] = r.champion;
  const openFrontRolesAi = ROLES.filter(
    (r) => (aiOpen[r] ?? 0) >= 0.35 && (r === "top" || r === "jungle" || r === "support")
  );
  const aiHighEconCount = aiPicks.filter((c) => HIGH_ECON_CARRIES.has(c)).length;

  const pickCands: PickCand[] = [];
  for (const cn of Object.keys(model.champions)) {
    if (unavailable.has(cn)) continue;
    const cm = model.champions[cn];
    const aiRoleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * aiOpen[r], 0);
    // Allow genuine 3+g >=50% WR starter pocket picks in an open role
    const openPocketRole = ROLES.find((r) => {
      if (aiOpen[r] < 0.45) return false;
      const pe = aiLineup?.[r]?.pool?.find((p) => p.champion === cn);
      return Boolean(pe && pe.games >= 3 && pe.raw_wr >= 0.5);
    });
    // Strict open-role filter: AI never drafts unproven off-role picks!
    if (aiRoleFit < 0.3 && !openPocketRole) continue;

    const targetRole =
      aiRoleFit < 0.3 && openPocketRole
        ? openPocketRole
        : [...ROLES].sort(
            (a, b) => (cm.role_probs[b] ?? 0) * aiOpen[b] - (cm.role_probs[a] ?? 0) * aiOpen[a]
          )[0];

    // Closed-role hard gate: NEVER pick into a role with open probability < 0.20!
    if ((aiOpen[targetRole] ?? 0) < 0.2) continue;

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
    let synScore = 0;
    let bestAlly = "";
    let bestLift = 0;
    let bestSynEdge = 0;
    for (const ally of aiPicks) {
      const sp = synLookup.get(`${cn}|${ally}`);
      if (sp && sp.games >= 4 && (sp.lift >= 1.35 || sp.elo_edge >= 0.02)) {
        const val = Math.max(0, (sp.lift - 1.0) * 1.7) + Math.max(0, sp.elo_edge * 16);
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
        if (lc.elo_edge >= 0.015 || (lc.avg_gd14 ?? 0) >= 180) {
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
          hardCompScore += aiPicks.length >= 4 ? 3.8 : lastFrontChance ? 3.0 : aiPicks.length >= 3 ? 2.1 : 1.05;
          compNote = compNote
            ? `${compNote} + adds true tank frontline`
            : "adds needed tank frontline & engage";
        } else if (cm.frontline === 2) {
          hardCompScore += lastFrontChance ? -0.65 : 0.45;
        } else if (cm.frontline === 1) {
          hardCompScore -= aiPicks.length >= 4 ? 2.6 : lastFrontChance ? 1.8 : aiPicks.length >= 3 ? 1.1 : 0.45;
        } else {
          hardCompScore -= aiPicks.length >= 4 ? 4.2 : lastFrontChance ? 2.8 : aiPicks.length >= 3 ? 1.4 : 0.4;
        }
      } else if (isFrontRoleAi && aiPicks.length >= 3 && aiComp.trueTanks === 0 && isTankCand) {
        softCompScore += 1.2;
        compNote = compNote ? `${compNote} + reinforces frontline` : "reinforces frontline for 5v5";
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
      if (ENGAGE_TANK_SUPS.has(cn) || cn === "Renata Glasc") {
        hardCompScore += 1.15;
      } else if (PASSIVE_ENCHANTERS.has(cn)) {
        hardCompScore -= 4.0;
      } else {
        hardCompScore -= 2.6;
      }
    } else if (cn === "Kalista" && aiLockedByRole.support) {
      if (!ENGAGE_TANK_SUPS.has(aiLockedByRole.support) && aiLockedByRole.support !== "Renata Glasc") {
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
        ? `${aiEval.player} (${aiEval.games}g, ${Math.round(aiEval.rawWr * 100)}% WR)`
        : aiEval.player && aiEval.games === 0
          ? `0g ${aiEval.player} · Meta Reach`
          : "";
    let category: ContextualAiCategory = "meta_contest";
    let reason =
      aiEval.player && aiEval.games >= 2
        ? `${aiEval.player}'s ${targetRole.toUpperCase()} pool (${aiEval.games}g, ${Math.round(aiEval.rawWr * 100)}% WR)`
        : `Strong patch pick for ${targetRole.toUpperCase()} (${Math.round(cm.patch_presence * 100)}% presence)${playerTag ? ` · ${playerTag}` : ""}`;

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
      reason = `Counters your ${counterTarget} (+${(counterEdge * 100).toFixed(1)}% Δ₂${counterGd14 && counterGd14 >= 150 ? `, +${counterGd14} GD@14` : ""})${playerTag ? ` · ${playerTag}` : ""}`;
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

  // Stage 2: Deduplicated Fast 2-Ply Minimax Lookahead (Top-8 AI picks × Top-3 user replies + hard counter!)
  const topAiPicks = pickCands.slice(0, 8);
  const userReplyPool: string[] =
    userPicks.length < 5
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

  for (const cand of topAiPicks) {
    const aiPicksAfter = [...aiPicks, cand.champion];
    const baseEval = evaluateTacticalBoardDelta(aiPicksAfter, userPicks);
    let worstCaseTactical = baseEval.tactical;
    let worstCaseOutcomeEdge = baseEval.outcomeEdge;

    if (userPicks.length < 5) {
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

      for (const reply of replies) {
        const afterReply = evaluateTacticalBoardDelta(aiPicksAfter, [...userPicks, reply]);
        if (afterReply.tactical < worstCaseTactical) {
          worstCaseTactical = afterReply.tactical;
          worstCaseOutcomeEdge = afterReply.outcomeEdge;
        }
      }
    }

    const total = cand.baseScore + worstCaseTactical * 0.42;
    if (total > bestTwoPlyScore) {
      bestTwoPlyScore = total;
      bestPick = cand;
      bestTwoPlyEdge = Number(worstCaseOutcomeEdge.toFixed(1));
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
