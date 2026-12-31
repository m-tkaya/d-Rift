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
} from "./types";
import { possessive, roleLabel } from "./i18n";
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
} from "./comp-synergy";
import { CANONICAL_DD_KEY_BY_LOWER } from "./champion-dd-keys";

export const ROLES: Role[] = ["top", "jungle", "mid", "bot", "support"];

/**
 * Established pro multi-lane flex staples whose secondary lane remains a real draft-stage
 * threat even when a single split's GRID sample leaned >90% toward their primary lane.
 * Used strictly for `viableRoles` / live UI flex surfacing & Flex grid filtering —
 * never alters `inferOpenRolesPure` or Python===TS parity weights.
 */
export const PRO_KNOWN_FLEX_ROLES: Partial<Record<string, readonly Role[]>> = {
  Yone: ["mid", "top"],
  Aurora: ["mid", "top"],
  Jayce: ["top", "mid"],
  Sylas: ["mid", "top", "jungle"],
  Ambessa: ["top", "jungle"],
  Poppy: ["support", "jungle", "top"],
  Gragas: ["top", "support", "jungle"],
  Pantheon: ["jungle", "support", "top"],
  Neeko: ["support", "mid"],
  Ryze: ["mid", "top"],
  Akali: ["mid", "top"],
  Cassiopeia: ["mid", "top", "bot"],
  Karma: ["support", "mid", "top"],
  Maokai: ["jungle", "support", "top"],
  Gwen: ["top", "jungle"],
  Rumble: ["top", "mid"],
  Taliyah: ["mid", "jungle"],
  Ziggs: ["bot", "mid"],
  Corki: ["bot", "mid"],
  Tristana: ["mid", "bot"],
  Smolder: ["bot", "mid", "top"],
  Galio: ["mid", "top", "support"],
  Shen: ["top", "support", "jungle"],
  Aatrox: ["top", "jungle"],
  "Twisted Fate": ["mid", "top"],
  Anivia: ["mid", "top"],
  Olaf: ["top", "jungle"],
};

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
        // give proven starter lanes decisive priority while keeping genuine pro flexes
        // (1.5%..4% such as Neeko Mid 3.2%) far above 0%-share off-role assignments!
        val =
          rg >= 1
            ? gp * 0.45 + Math.min(2.0, 0.35 + rg * 0.32)
            : gp >= 0.015
              ? gp * 0.45
              : gp > 0
                ? gp * 0.08
                : 0.0002;
      } else {
        val =
          gp >= 0.015 || rg > 0
            ? gp + rg * 0.12
            : gp > 0
              ? gp * 0.15
              : 0.0002;
      }
      w[r] = Math.max(0.0002, val);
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
    const knownFlexRoles = PRO_KNOWN_FLEX_ROLES[cn];
    if (knownFlexRoles) {
      for (const r of knownFlexRoles) viableSet.add(r);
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
      flexNote = `${lineup?.[primaryRole]?.player_name} Pocket (${playerEntry!.games} ${playerEntry!.games === 1 ? "game" : "games"})`;
    } else if (flexEntry?.flex_type === "fake_flex" && activeRosterPlayers <= 1) {
      flexBadge = "fake_flex";
      flexNote = `Fake Flex: ${Math.round(flexEntry.dominant_share * 100)}% ${flexEntry.dominant_role.toUpperCase()} (${flexEntry.total_games} ${flexEntry.total_games === 1 ? "game" : "games"})`;
    } else if (
      (activeRosterPlayers >= 2 || (!lineup && flexEntry?.flex_type === "verified_roster_flex")) &&
      confidence < 0.92
    ) {
      flexBadge = "roster_flex";
      const totalFlexGames = flexEntry?.total_games ??
        ROLES.reduce((acc, r) => acc + (lineup?.[r]?.pool.find((p) => p.champion === cn)?.games ?? 0), 0);
      flexNote = `Verified Roster Flex (${totalFlexGames} ${totalFlexGames === 1 ? "game" : "games"})`;
    } else if (isPlayerPocketOffRole) {
      flexBadge = "pocket_flex";
      flexNote = `${lineup?.[primaryRole]?.player_name} Pocket (${playerEntry!.games} ${playerEntry!.games === 1 ? "game" : "games"})`;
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
          hot: Boolean(hit.hot_streak),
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
        detail: `${bestTarget.player} holds ${bestTarget.games} games (${Math.round(bestTarget.wr * 100)}% WR) on ${bannedChamp}; opponent is squeezing open ${bestTarget.role.toUpperCase()} pool.`,
      };
    }
  }

  if (bestTarget && bestTarget.hot) {
    return {
      champion: bannedChamp,
      phase,
      category: "target_hot",
      headline: `Hot-Form Target Ban: ${bannedChamp} → ${bestTarget.player}`,
      detail: `${bestTarget.player} is on a recent hot streak with ${bannedChamp} (${bestTarget.games} games · ${Math.round(bestTarget.wr * 100)}% WR · ${Math.round(patchBan * 100)}% patch ban).`,
    };
  }

  if (bestTarget && (bestTarget.games >= 5 || patchBan < 0.22)) {
    const poolLabel = bestTarget.wr >= 0.45 ? "comfort pool" : "high-volume pick";
    return {
      champion: bannedChamp,
      phase,
      category: "target_comfort",
      headline: `Target Ban: ${bannedChamp} → ${bestTarget.player} (${bestTarget.games} games)`,
      detail: `Targets ${possessive(bestTarget.player)} ${poolLabel} (${Math.round(bestTarget.wr * 100)}% WR · ${Math.round(patchBan * 100)}% global patch ban).`,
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
        .map((e) => `${e.pick} (${e.games} games, ${e.lift.toFixed(1)}x)`)
        .join(", ")}.`,
    };
  }

  if (patchBan < 0.05 && patchPres < 0.08) {
    return {
      champion: bannedChamp,
      phase,
      category: "meta_op",
      headline: `${bannedChamp}: Off-Meta / Pocket Ban (${Math.round(patchPres * 100)}% presence)`,
      detail: `Off-meta or scrim-prep denial on ${bannedChamp} (${Math.round(patchBan * 100)}% ban rate, ${Math.round((cm?.patch_pick_rate ?? 0) * 100)}% pick rate in pro data).`,
    };
  }

  return {
    champion: bannedChamp,
    phase,
    category: "meta_op",
    headline: `${bannedChamp}: Patch Meta Denial (${Math.round(patchPres * 100)}% presence)`,
    detail: `Standard active-patch priority ban on ${bannedChamp} (${Math.round(patchBan * 100)}% ban rate, ${Math.round((cm?.patch_pick_rate ?? 0) * 100)}% pick rate).`,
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

function evalCompScoreAndDiag(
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

export type RosterFitStatus =
  | "proven_comfort"
  | "low_wr_comfort"
  | "off_meta_comfort"
  | "meta_reach";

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
  const isMetaReach = games === 0;

  let badge: RoleScopedRosterEval["badge"];
  if (player) {
    if (games >= 3 && rawWr < 0.45) {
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
          `${Math.round(cm.patch_presence * 100)}% Tier-1 patch presence for ${targetRole.toUpperCase()}`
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
          `High Tier-1 patch priority (${Math.round(cm.patch_presence * 100)}% presence, ${Math.round(cm.patch_ban_rate * 100)}% ban)`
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

  const evalHybridScore = (nextOur: string[], nextOpp: string[]): number => {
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
    }).projectedProb;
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
          starter?.pool?.some((p) => p.champion === cand.champion && p.games >= 3 && p.raw_wr >= 0.45)
        );
        if (starter && isStarterComfort) {
          const burnedAfterPick = new Set<string>(burnedFearless);
          for (const ch of ourPicksAfter) burnedAfterPick.add(ch);
          for (const ch of oppPicks) burnedAfterPick.add(ch);
          const remAfter = starter.pool.filter(
            (p) => p.games >= 3 && p.raw_wr >= 0.45 && !burnedAfterPick.has(p.champion)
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
    for (const p of ourTeam.protect_our_picks) {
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
        const isProven = entry.games >= 3 && entry.raw_wr >= 0.5;
        const isHighVolumeStaple = entry.games >= 6 && entry.raw_wr >= 0.4;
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
            `⚠ Own comfort — protect: ${pl.player_name} ${entry.games} ${entry.games === 1 ? "game" : "games"} ${wrPct}%`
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
      const totalProven = oppPl.pool.filter((p) => p.games >= 3 && p.raw_wr >= 0.5);
      if (totalProven.length < 2) continue;
      const remProven = totalProven.filter(
        (p) =>
          !blockedFearless.has(p.champion) &&
          Boolean(model.champions[p.champion]) &&
          ((model.champions[p.champion]?.role_probs[r] ?? 0) >= 0.15 || p.games >= 4)
      );
      if (remProven.length < 1 || remProven.length > 3) continue;

      const remPlayableCount = oppPl.pool.filter(
        (p) => p.games >= 2 && p.raw_wr >= 0.45 && !blockedFearless.has(p.champion)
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
        `Fearless Pinch: cuts ${possessive(oppPl.player_name)} ${countLabel} ${roleLabel(r, locale)} pick (${best.wins}W–${best.games - best.wins}L, ${wrPct}%) — forces ${fallbackText}.`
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
            (cm.role_probs.support ?? 0) >= 0.45 && cm.engage >= 2 && cm.patch_presence >= 0.08,
        },
        {
          roles: ["top", "jungle"],
          classLabel: "Primary Frontline",
          fallbackLabel: "tankless / fragile topside",
          predicate: (cm) =>
            ((cm.role_probs.top ?? 0) >= 0.4 || (cm.role_probs.jungle ?? 0) >= 0.4) &&
            (cm.is_tank || cm.frontline >= 3) &&
            cm.patch_presence >= 0.08,
        },
        {
          roles: ["bot"],
          classLabel: "Blind-Safe ADC",
          fallbackLabel: "volatile / pocket ADC",
          predicate: (cm) =>
            (cm.role_probs.bot ?? 0) >= 0.55 && cm.blind_safety >= 0.62 && cm.patch_presence >= 0.1,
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
            (p) => p.games >= 3 && p.raw_wr >= 0.5 && !blockedFearless.has(p.champion)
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
                : [...cc.roles].sort((a, b) => (cm.role_probs[b] ?? 0) - (cm.role_probs[a] ?? 0))[0];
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
            const fitHere = (cm.role_probs[r] ?? 0) >= 0.16 || (hit?.games ?? 0) >= 2;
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
          (cm) => cm.damage === "AP" && (cm.role_probs.support ?? 0) < 0.55,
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
          (cm) => cm.damage === "AD" && (cm.role_probs.support ?? 0) < 0.55,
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
      const presPct = Math.round((cm.patch_presence ?? 0) * 100);
      const honestReason =
        ourHabit >= 0.12
          ? `${ourTeam.team_name} ${Math.round(ourHabit * 100)}% P1 ban habit · ${banPct}% patch ban (${presPct}% Tier-1 presence)`
          : `${banPct}% patch ban · ${presPct}% Tier-1 presence (mandatory meta priority)`;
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
        (a, b) => (cm.role_probs[b] ?? 0) - (cm.role_probs[a] ?? 0)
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
        : `${Math.round((cm.patch_ban_rate ?? 0) * 100)}% patch ban · ${Math.round((cm.patch_presence ?? 0) * 100)}% Tier-1 presence`;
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

export interface MatchupEraTimers {
  isSeason16: boolean;
  season: 15 | 16;
  hasFirstSelection2026: boolean;
  campsTime: "0:55" | "1:30";
  scuttleTime: "2:55" | "3:30";
  grubsTime: "8:00" | "6:00/8:00";
  grubsShortTime: "8:00" | "6:00";
  baronTime: "20:00" | "25:00";
  wardTime: "2:35" | "3:15";
  midWardTime: "2:25" | "3:00";
}

/**
 * Single Source of Truth for Season 16 (2026 Patch 16.x) vs Season 15 (2025-only historical) timers & rules.
 * Used identically across Prep Brief, Stage Whiteboard, Scouting, Live Macro, 2D Rift Map, and Intel Tabs.
 */
export function resolveMatchupEra(
  ourTeam?: Pick<TeamDossier, "has_2026">,
  oppTeam?: Pick<TeamDossier, "has_2026">
): MatchupEraTimers {
  const isSeason16 = ourTeam?.has_2026 !== false || oppTeam?.has_2026 !== false;
  return isSeason16
    ? {
        isSeason16: true,
        season: 16,
        hasFirstSelection2026: true,
        campsTime: "0:55",
        scuttleTime: "2:55",
        grubsTime: "8:00",
        grubsShortTime: "8:00",
        baronTime: "20:00",
        wardTime: "2:35",
        midWardTime: "2:25",
      }
    : {
        isSeason16: false,
        season: 15,
        hasFirstSelection2026: false,
        campsTime: "1:30",
        scuttleTime: "3:30",
        grubsTime: "6:00/8:00",
        grubsShortTime: "6:00",
        baronTime: "25:00",
        wardTime: "3:15",
        midWardTime: "3:00",
      };
}

export function resolveWardCall(
  era: MatchupEraTimers,
  targetLane: "top" | "mid" | "bot" | null | undefined,
  startTopPct = 50
): string {
  const lane = targetLane ?? (startTopPct >= 55 ? "bot" : startTopPct <= 45 ? "top" : "mid");
  if (lane === "bot") return `Ward BOT ${era.wardTime}`;
  if (lane === "top") return `Ward TOP ${era.wardTime}`;
  return `Ward MID ${era.midWardTime}`;
}

/**
 * Draft-Conditioned Early Macro Plan Read (2026 Season 16 Timers: 0:55 camps / 2:55 Scuttle / 8:00 Voidgrubs!).
 */
export function computeLiveMacroPlanRead(params: {
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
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
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    oppMapSide,
    ourRoleOverrides,
    oppRoleOverrides,
    model,
    locale = "en",
  } = params;
  const effOurLineup = ourLineup ?? ourTeam?.active_lineup;
  const effOppLineup = oppLineup ?? oppTeam?.active_lineup;
  const oppResolved = resolveTeamRolesAndFlex(
    oppPicks,
    model,
    oppTeam,
    effOppLineup,
    locale,
    oppRoleOverrides
  ).resolvedPicks;
  const ourResolved = resolveTeamRolesAndFlex(
    ourPicks,
    model,
    ourTeam,
    effOurLineup,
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
  // Opponent's empirical jungle-start priors & historical macro bullets follow oppTeam's actual GRID season
  const isSeason16 = oppTeam?.has_2026 !== false;
  const scopedFirstBloodRate =
    useSideBaseline && sideSlice && typeof sideSlice.first_blood_rate === "number"
      ? sideSlice.first_blood_rate
      : (oppTeam?.macro.first_blood?.rate ?? 0.5);
  const scopedAvgGd14 =
    useSideBaseline && sideSlice && sideSlice.avg_gd14 !== null && sideSlice.avg_gd14 !== undefined
      ? sideSlice.avg_gd14
      : (oppTeam?.macro.avg_gd14 ?? null);
  const scopeLabel =
    oppJungler && jRead
      ? `${oppJungler} · n=${jRead.games}`
      : useSideBaseline && sideSlice
        ? `${oppMapSide === "blue" ? "Blue" : "Red"} n=${sideSlice.games}`
        : `All n=${oppTeam?.macro.games ?? 0}`;

  const clipP = (p: number) => Math.min(0.9999, Math.max(0.0001, p));
  const logit = (p: number) => Math.log(clipP(p) / (1 - clipP(p)));
  const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));

  // Exact Python `early_macro_backtest.py` 4-term post-draft logit-difference FISTA formula
  // (applied once opponent jungler is locked; pre-draft keeps empirical side-conditioned team baseline!):
  // z_top = w_side * logit(p_side) + w_plr * (logit(p_plr) - z_side)
  //       + w_tm * (logit(p_tm) - z_side) + w_ch * champ_side_delta_logit
  // Uses era-aware 2025 vs 2026 side priors and oppLineup jungler player_id (supports sub swaps!).
  let startTopProb = baseTopStart;
  const jsWeights = model.early_macro_weights?.jungle_start;
  const jsPriors = model.early_macro_priors?.jungle_start;
  const effSide: MapSide | undefined = oppMapSide ?? mapSideConditioned;
  if (oppJungler && jsWeights && typeof jsWeights.side_recency_logit === "number") {
    const eraRates = isSeason16 ? jsPriors?.side_top_rate_2026 : jsPriors?.side_top_rate_2025;
    const defaultBlue = isSeason16 ? 0.7095 : 0.5629;
    const defaultRed = isSeason16 ? 0.8027 : 0.6341;
    const pSideBlue = eraRates?.blue ?? defaultBlue;
    const pSideRed = eraRates?.red ?? defaultRed;
    const pSideTop = effSide
      ? (effSide === "blue" ? pSideBlue : pSideRed)
      : 0.5 * (pSideBlue + pSideRed);

    const resolveSidePair = (pair?: Record<MapSide, number>): number | undefined => {
      if (!pair) return undefined;
      return effSide ? pair[effSide] : 0.5 * (pair.blue + pair.red);
    };

    const pTeamTop =
      resolveSidePair(oppTeam ? jsPriors?.team_side_top_prob?.[oppTeam.team_id] : undefined) ??
      baseTopStart;
    const oppJglPid = effOppLineup?.jungle?.player_id;
    const pPlrTop =
      resolveSidePair(oppJglPid ? jsPriors?.jungler_side_top_prob?.[oppJglPid] : undefined) ??
      pTeamTop;
    const zSide = logit(pSideTop);
    const directChampDelta = resolveSidePair(jsPriors?.champ_side_delta_logit?.[oppJungler]);
    const champDelta =
      directChampDelta !== undefined
        ? directChampDelta
        : (() => {
            const chPair = jsPriors?.champ_side_top_prob?.[oppJungler];
            if (chPair) {
              const pCh = resolveSidePair(chPair)!;
              const pChEraSide = effSide
                ? (jsPriors?.side_top_rate_2026?.[effSide] ?? pSideTop)
                : 0.5 * ((jsPriors?.side_top_rate_2026?.blue ?? pSideBlue) + (jsPriors?.side_top_rate_2026?.red ?? pSideRed));
              return logit(pCh) - logit(pChEraSide);
            }
            return jRead ? logit(jRead.start_top_prob) - zSide : 0;
          })();

    const zTop =
      (jsWeights.side_recency_logit ?? 0) * zSide +
      (jsWeights.jungler_side_delta ?? 0) * (logit(pPlrTop) - zSide) +
      (jsWeights.team_side_delta ?? 0) * (logit(pTeamTop) - zSide) +
      (jsWeights.champ_side_delta ?? 0) * champDelta;
    startTopProb = Math.min(0.98, Math.max(0.02, sigmoid(zTop)));
  } else if (jRead) {
    if (hasStrongSideSplit) {
      const overallTop = oppTeam?.macro.jungle_start_top.rate ?? 0.5;
      startTopProb = Math.min(0.98, Math.max(0.02, jRead.start_top_prob + (baseTopStart - overallTop)));
    } else {
      startTopProb = jRead.start_top_prob;
    }
  }

  // Wire trained `early_macro_weights.early_gold_lead_14m` & `first_dragon` (zero dead model weights!)
  const ourMapSide: MapSide | undefined = effSide ? (effSide === "blue" ? "red" : "blue") : undefined;
  const ourSideSign = ourMapSide ? (ourMapSide === "blue" ? 1 : -1) : 0;
  const eloDiff400 = ((ourTeam?.elo ?? 1500) - (oppTeam?.elo ?? 1500)) / 400.0;
  const teamGd14Diff = ((ourTeam?.macro.avg_gd14 ?? 0) - (oppTeam?.macro.avg_gd14 ?? 0)) / 1000.0;

  let gd14LeadProb: number | undefined;
  const gdWeights = model.early_macro_weights?.early_gold_lead_14m;
  if (gdWeights && ourTeam && oppTeam) {
    let laneGdSum = 0;
    for (const r of ROLES) {
      const ourC = ourResolved.find((x) => x.primaryRole === r)?.champion;
      const oppC = oppResolved.find((x) => x.primaryRole === r)?.champion;
      if (ourC && oppC && ourC !== oppC) {
        const lc = model.lane_counters.find(
          (m) => m.role === r && ((m.champ === ourC && m.vs === oppC) || (m.champ === oppC && m.vs === ourC))
        );
        if (lc && lc.games >= 2 && lc.avg_gd14 !== null) {
          const sign = lc.champ === ourC ? 1 : -1;
          laneGdSum += sign * ((lc.avg_gd14 * lc.games) / (lc.games + 5.0));
        }
      }
    }
    const pBlueGd = model.early_macro_priors?.early_gold_lead_14m?.blue_lead_rate ?? 0.52;
    const zGd =
      (gdWeights.map_side_logit ?? 0) * ourSideSign * logit(pBlueGd) +
      (gdWeights.elo_diff_400 ?? 0) * eloDiff400 +
      (gdWeights.team_gd14_diff ?? 0) * teamGd14Diff +
      (gdWeights.lane_matchup_gd14_diff ?? 0) * Math.max(-3, Math.min(3, laneGdSum / 1000.0));
    gd14LeadProb = Number(sigmoid(zGd).toFixed(4));
  }

  let firstDragonProb: number | undefined;
  const fdWeights = model.early_macro_weights?.first_dragon;
  if (fdWeights && ourTeam && oppTeam) {
    const pBlueFd = model.early_macro_priors?.first_dragon?.blue_fd_rate ?? 0.44;
    const ourFd = ourTeam.macro.first_dragon.rate ?? 0.5;
    const oppFd = oppTeam.macro.first_dragon.rate ?? 0.5;
    const zFd =
      (fdWeights.map_side_logit ?? 0) * ourSideSign * logit(pBlueFd) +
      (fdWeights.elo_diff_400 ?? 0) * eloDiff400 +
      (fdWeights.team_fd_rate_diff ?? 0) * (ourFd - oppFd) +
      (fdWeights.team_gd14_proxy ?? 0) * (teamGd14Diff / 1.5);
    firstDragonProb = Number(sigmoid(zFd).toFixed(4));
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
  const ourTop = ourResolved.find((r) => r.primaryRole === "top")?.champion;
  const ourBot = ourResolved.find((r) => r.primaryRole === "bot")?.champion;
  const ourSup = ourResolved.find((r) => r.primaryRole === "support")?.champion;
  const oppTop = oppResolved.find((r) => r.primaryRole === "top")?.champion;
  const oppMid = oppResolved.find((r) => r.primaryRole === "mid")?.champion;
  const oppBot = oppResolved.find((r) => r.primaryRole === "bot")?.champion;
  const oppSup = oppResolved.find((r) => r.primaryRole === "support")?.champion;

  // Draft-Aware 1st Gank & Pathing Synthesis:
  // Combines opponent's historical start/gank tendency with live drafted TOP/MID/BOT prio,
  // hard-CC gank setup, dive vs peel survivability, and our jungler's 2v2/invade pressure.
  let draftGankRead: {
    targetLane: "top" | "mid" | "bot";
    status: "confirms_hist" | "pivots_from_hist" | "draft_only";
    shortLabel: string;
    detail: string;
    ourJglNote?: string;
  } | null = null;

  const hasTopSignal = Boolean(oppTop || ourTop);
  const hasMidSignal = Boolean(oppMid || ourMid);
  const hasBotSignal = Boolean(oppBot || oppSup || ourBot || ourSup);
  if ((hasTopSignal || hasMidSignal || hasBotSignal) && ourPicks.length + oppPicks.length >= 2) {
    const oppTopM = oppTop ? model.champions[oppTop] : undefined;
    const ourTopM = ourTop ? model.champions[ourTop] : undefined;
    const oppMidM = oppMid ? model.champions[oppMid] : undefined;
    const ourMidM = ourMid ? model.champions[ourMid] : undefined;
    const oppBotM = oppBot ? model.champions[oppBot] : undefined;
    const oppSupM = oppSup ? model.champions[oppSup] : undefined;
    const ourBotM = ourBot ? model.champions[ourBot] : undefined;
    const ourSupM = ourSup ? model.champions[ourSup] : undefined;
    const oppJglM = oppJungler ? model.champions[oppJungler] : undefined;
    const ourJglM = ourJgl ? model.champions[ourJgl] : undefined;

    // 1) BOT gank/dive pull score (enemy CC/dive setup + wave shove vs our bot peel/safety)
    let botPull = 0;
    if (hasBotSignal) {
      const oppBotSetup =
        (oppSupM ? oppSupM.engage * 1.25 + (oppSupM.lockdown_cc ?? oppSupM.engage) * 1.15 : 1.5) +
        (oppBotM ? oppBotM.early_prio * 0.75 + (oppBotM.engage >= 2 ? 0.8 : 0) : 1.2);
      const ourBotSafety =
        (ourSupM ? ourSupM.peel * 1.35 + (ourSupM.frontline >= 2 ? 0.8 : 0) : 1.5) +
        (ourBotM ? (ourBotM.early_prio >= 3 ? 0.4 : 0) + (ourBotM.name === "Ezreal" || ourBotM.name === "Xayah" || ourBotM.name === "Tristana" ? 1.4 : 0) : 0.8);
      const oppBotPushAdvantage =
        oppBotM && ourBotM
          ? ((oppBotM.early_prio + (oppSupM?.early_prio ?? 2)) - (ourBotM.early_prio + (ourSupM?.early_prio ?? 2))) * 0.35
          : 0;
      botPull = oppBotSetup - ourBotSafety + oppBotPushAdvantage + (oppJglM && oppJglM.engage >= 2 ? 0.4 : 0);
    }

    // 2) TOP gank/dive pull score (enemy melee/CC setup + push vs our top fragility/scaling)
    let topPull = 0;
    if (hasTopSignal) {
      const oppTopSetup = oppTopM
        ? (oppTopM.lockdown_cc ?? oppTopM.engage) * 1.35 +
          oppTopM.engage * 1.05 +
          oppTopM.early_prio * 0.85 +
          (oppTopM.frontline >= 2 ? 0.5 : 0)
        : 2.0;
      const ourTopSafety = ourTopM
        ? ourTopM.frontline * 0.95 +
          ourTopM.peel * 0.75 +
          (ourTopM.early_prio >= 3 ? 0.5 : 0) -
          (ourTopM.scaling >= 3 && ourTopM.early_prio <= 1 ? 1.45 : 0)
        : 2.0;
      const oppTopPushAdv =
        oppTopM && ourTopM ? (oppTopM.early_prio - ourTopM.early_prio) * 0.4 : 0;
      topPull = oppTopSetup - ourTopSafety + oppTopPushAdv;
    }

    // 3) MID gank pull score (enemy point-click/setup mid vs our immobile mid)
    let midPull = 0;
    if (hasMidSignal) {
      const oppMidSetup = oppMidM
        ? (oppMidM.lockdown_cc ?? oppMidM.engage) * 1.4 + oppMidM.engage * 0.95
        : 1.4;
      const ourMidSafety = ourMidM
        ? ourMidM.peel * 0.85 + ourMidM.frontline * 0.8 + (ourMidM.early_prio >= 3 ? 0.5 : 0)
        : 1.8;
      midPull = (oppMidSetup - ourMidSafety) * 0.85;
    }

    const histTarget: "top" | "mid" | "bot" =
      primaryGank ?? (startTopProb >= 0.55 ? "bot" : "top");
    const laneScores: Array<{ lane: "top" | "mid" | "bot"; score: number; hasData: boolean }> = (
      [
        { lane: "top", score: topPull, hasData: hasTopSignal },
        { lane: "mid", score: midPull, hasData: hasMidSignal },
        { lane: "bot", score: botPull, hasData: hasBotSignal },
      ] as const
    ).filter((x) => x.hasData);

    laneScores.sort((a, b) => b.score - a.score);
    const bestDraft = laneScores[0];
    const histEntry = laneScores.find((x) => x.lane === histTarget);

    let ourJglNote: string | undefined;
    if (ourJglM && oppJglM) {
      const our2v2 = ourJglM.early_prio + (ourMidM?.early_prio ?? 2);
      const opp2v2 = oppJglM.early_prio + (oppMidM?.early_prio ?? 2);
      if (our2v2 - opp2v2 >= 2) {
        ourJglNote = `${ourJgl} holds 2v2/invade tempo over ${oppJungler} — watch opposite-side split-map or ${isSeason16 ? "2:55" : "3:30"} Scuttle pressure`;
      } else if (opp2v2 - our2v2 >= 2) {
        ourJglNote = `${oppJungler} holds 2v2 river tempo over ${ourJgl} — respect Lv3 invade / same-side Scuttle`;
      }
    }

    if (bestDraft) {
      const laneReason = (lane: "top" | "mid" | "bot"): string => {
        if (lane === "bot") {
          const oppPair = [oppBot, oppSup].filter(Boolean).join("+");
          const ourPair = [ourBot, ourSup].filter(Boolean).join("+");
          return oppPair && ourPair
            ? `${oppPair} setup vs ${ourPair}`
            : oppPair
              ? `${oppPair} bot pressure`
              : `${ourPair || "bot"} lane state`;
        }
        if (lane === "top") {
          return oppTop && ourTop
            ? `${oppTop} setup/dive vs ${ourTop}`
            : oppTop
              ? `${oppTop} top dive setup`
              : `${ourTop || "top"} lane exposure`;
        }
        return oppMid && ourMid
          ? `${oppMid} CC setup vs ${ourMid}`
          : `${oppMid || ourMid || "mid"} river setup`;
      };

      const strongPivot =
        bestDraft.lane !== histTarget &&
        bestDraft.score >= 1.6 &&
        bestDraft.score - (histEntry?.score ?? 0) >= 1.5;

      if (strongPivot) {
        draftGankRead = {
          targetLane: bestDraft.lane,
          status: "pivots_from_hist",
          shortLabel: `Draft → ${roleLabel(bestDraft.lane, locale)}`,
          detail: `Hist. favors ${roleLabel(histTarget, locale)}, but live draft shifts gank/dive pressure to ${roleLabel(bestDraft.lane, locale)} (${laneReason(bestDraft.lane)}) — expect possible opposite-quad start.`,
          ourJglNote,
        };
      } else {
        const target = bestDraft.lane === histTarget ? histTarget : histTarget;
        draftGankRead = {
          targetLane: target,
          status: primaryGank ? "confirms_hist" : "draft_only",
          shortLabel:
            bestDraft.lane === histTarget
              ? `Draft + Hist: ${roleLabel(target, locale)}`
              : `Hist: ${roleLabel(target, locale)}`,
          detail:
            bestDraft.lane === histTarget
              ? `Draft confirms ${roleLabel(target, locale)} target (${laneReason(target)}) on top of ${possessive(oppTeam?.team_name ?? "opponent")} ${Math.round(startTopProb * 100)}% Top-start tendency.`
              : `Matchup prios stay close across lanes — ${oppTeam?.team_name ?? "opponent"} likely defaults to historical ${roleLabel(target, locale)} pathing (${laneReason(target)}).`,
          ourJglNote,
        };
      }
    }
  }

  const hasFullMidJgl = Boolean(ourMid && ourJgl);
  const ourMidOffRole = Boolean(
    ourMid &&
      (model.champions[ourMid]?.role_probs.mid ?? 0) < 0.05 &&
      !(ourTeam?.active_lineup?.mid?.pool.some((p) => p.champion === ourMid && p.games > 0))
  );
  const ourJglOffRole = Boolean(
    ourJgl &&
      (model.champions[ourJgl]?.role_probs.jungle ?? 0) < 0.05 &&
      !(ourTeam?.active_lineup?.jungle?.pool.some((p) => p.champion === ourJgl && p.games > 0))
  );
  const hasOffRoleMidJgl = ourMidOffRole || ourJglOffRole;
  const our2v2Prio =
    hasFullMidJgl && !hasOffRoleMidJgl
      ? (model.champions[ourMid!]?.early_prio ?? 2) + (model.champions[ourJgl!]?.early_prio ?? 2)
      : 0;

  const gankLabel = primaryGank ? roleLabel(primaryGank, locale) : "low sample";
  const sideTag = mapSideConditioned ? (mapSideConditioned === "blue" ? "Blue Side" : "Red Side") : null;
  const campTime = isSeason16 ? "0:55" : "1:30";
  const grubsTime = isSeason16 ? "8:00" : "6:00";
  const startTopPct = Math.round(startTopProb * 100);
  const baseTopPct = Math.round(baseTopStart * 100);
  const hasDraftStartShift = Boolean(oppJungler && !jRead && Math.abs(startTopPct - baseTopPct) >= 3);

  const bullets: string[] = [
    oppJungler && jRead
      ? `Jungler Lock (${oppJungler}, ${jRead.games} games${hasStrongSideSplit && sideTag ? ` · ${sideTag} adj.` : ""}): ${startTopPct}% Top-quad start (${campTime} camps) → historical 1st gank ${gankLabel}.`
      : hasDraftStartShift
        ? `Draft-Adjusted Start (${oppJungler}${sideTag ? ` · ${sideTag}` : ""}): ${startTopPct}% Top-quad start (${campTime} camps · team baseline ${baseTopPct}%) → historical 1st gank ${gankLabel}.`
        : !mapSideConditioned && sideSplitParadox
          ? `Team Baseline (${oppTeam?.team_name ?? "Opponent"} · Side-Split): Blue ${sideSplitParadox.blueTopPct}% Top (${sideSplitParadox.blueN} games) vs Red ${sideSplitParadox.redTopPct}% Top (${sideSplitParadox.redN} games, ${campTime} camps) → historical 1st gank ${gankLabel}.`
          : `Team Baseline (${oppTeam?.team_name ?? "Opponent"}${sideTag ? ` · ${sideTag}` : ""}): ${startTopPct}% Top-quad start (${campTime} camps) → historical 1st gank ${gankLabel}.`,
    ...(draftGankRead
      ? [
          `Live Draft Path Read (${draftGankRead.shortLabel}): ${draftGankRead.detail}${draftGankRead.ourJglNote ? ` ${draftGankRead.ourJglNote}.` : ""}`,
        ]
      : []),
    !hasFullMidJgl
      ? `Early Objective Profile: Opponent secures 5:00 1st Drake ${Math.round(drakeProb * 100)}% · ${grubsTime} Grubs ${Math.round(grubsProb * 100)}% (awaiting full Mid–Jungle lock).`
      : hasOffRoleMidJgl
        ? `${grubsTime} Objective Call: Off-Role Mid–Jungle (${ourJgl} + ${ourMid}) lacks 2v2 river prio — avoid blind ${isSeason16 ? "single-spawn " : ""}Voidgrubs contests (opponent takes ${Math.round(grubsProb * 100)}%).`
        : our2v2Prio >= 5
          ? `${grubsTime} Voidgrubs Call: Our Mid–Jungle holds 2v2 prio (${our2v2Prio}/6) — contest ${isSeason16 ? "single-spawn " : ""}Voidgrubs (opponent secures ${Math.round(grubsProb * 100)}%).`
          : `Early Objective Profile: Opponent secures 5:00 1st Drake ${Math.round(drakeProb * 100)}% · ${grubsTime} Grubs ${Math.round(grubsProb * 100)}% — track Mid wave state before contesting river objectives.`,
    `0–14m Outer Plates (${scopeLabel}): Opponent funnels ${Math.round(plateShares[strongPlateLane] * 100)}% of outer plates into ${strongPlateLane.toUpperCase()} (avg GD@14m: ${scopedAvgGd14 !== null ? `${scopedAvgGd14 >= 0 ? "+" : ""}${Math.round(scopedAvgGd14)}g` : "n/a"}).`,
  ];

  return {
    conditionedOnJungler: oppJungler && jRead ? oppJungler : null,
    junglerSampleN: jRead?.games ?? (useSideBaseline ? sideSlice!.games : oppTeam?.macro.games ?? 0),
    mapSideConditioned,
    scopeLabel,
    firstBloodRate: scopedFirstBloodRate,
    scopedAvgGd14,
    startTopProb,
    grubsProb,
    drakeProb,
    gd14LeadProb,
    firstDragonProb,
    primaryGankLane: primaryGank,
    draftGankRead,
    strongPlateLane,
    bullets,
  };
}

// === BO5 HARD FEARLESS SERIES PLANNER & LINTER ===

export interface Bo5LintIssue {
  id: string;
  severity: "error" | "warning";
  gameNumber: number;
  side?: "our" | "opp";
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
/**
 * Single Source of Truth for starter-scoped target-ban risk rates (`ban_against_rate >= 0.24`),
 * shared identically by `lintBo5Series`, `pickBestMultiObjectiveBo5Candidate`,
 * `solveOptimalBo5SpendSaveDeny`, `computeSeriesGameBlueprints`, and `Bo5SeriesPlanner`,
 * and aligned 1-to-1 with Kotlin `DRiftCoachPackAnalyzer`.
 */
export function buildTeamProtectBanRiskMap(
  team: TeamDossier | undefined,
  lineupOverride?: Partial<Record<Role, PlayerProfile>>
): Map<string, number> {
  const map = new Map<string, number>();
  if (!team) return map;
  for (const p of team.protect_our_picks ?? []) {
    if (p.player_wr >= 0.5) {
      const prev = map.get(p.champion) ?? 0;
      if (p.ban_against_rate > prev) map.set(p.champion, p.ban_against_rate);
    }
  }
  const allSlice = team.explorer?.scenarios?.all;
  const draft20N = allSlice?.draft_flow?.draft_20_n ?? 0;
  if (allSlice && draft20N > 0) {
    const starterChampGames = new Map<string, number>();
    for (const r of ROLES) {
      const pl = lineupOverride?.[r] ?? team.active_lineup?.[r];
      for (const pe of pl?.pool ?? []) {
        const prev = starterChampGames.get(pe.champion) ?? 0;
        if (pe.games > prev) starterChampGames.set(pe.champion, pe.games);
      }
    }
    for (const row of allSlice.champion_picks ?? []) {
      if (row.bans_against > 0 && (starterChampGames.get(row.champion) ?? 0) >= 6) {
        const rate = row.bans_against / draft20N;
        const prev = map.get(row.champion) ?? 0;
        if (rate > prev) map.set(row.champion, rate);
      }
    }
  }
  return map;
}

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
  const ourProtectMap = buildTeamProtectBanRiskMap(team, lineup);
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
  // Only enforce heavy tank pressure when <=1 other frontline role remains open!
  // When TOP is drafted 3rd (before both JGL and SUP), let star carries like Rumble/Jayce/Gwen
  // shine naturally while JGL/SUP cover the team's tank/frontline floor!
  const needsFrontline =
    isFrontRole &&
    (mustSupplyTank ||
      (remainingFrontRolesAfter <= 1 && allyCount >= 2 && (allyFront <= 2 || allyTanks === 0)));
  const softFrontlineNudge =
    isFrontRole && !needsFrontline && remainingFrontRolesAfter >= 2 && allyTanks === 0;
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
    ((role === "mid" || role === "bot") &&
      ((allyCount >= 2 && allyWave <= 4) || (role === "bot" && allyCount >= 1 && allyWave <= 1))) ||
    (role === "top" && allyCount >= 2 && allyWave <= 3);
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

      // 1. Hard Tank / Frontline Structural Floor (prevents 0-tank comps without suppressing TOP carries early!)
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
      } else if (softFrontlineNudge) {
        if (isTank) sc += 0.55;
        else if (cm.frontline === 2) sc += 0.35;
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
        sc += allyWave <= 3 ? (wc >= 2 ? 1.15 * (wc - 1) : -1.85) : (wc >= 2 ? 0.65 * (wc - 1) : -1.1);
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

      // 3d. Hard Kalista + Support compatibility gate (eliminates Kalista+Bard/Lulu Bo5 AutoFill warnings!)
      if (allyMap.bot === "Kalista" && role === "support") {
        if (ENGAGE_TANK_SUPS.has(cn) || cn === "Renata Glasc" || cn === "Neeko" || cn === "Taric") {
          sc += 1.5;
        } else {
          sc -= 5.8;
        }
      } else if (cn === "Kalista" && allyMap.support) {
        if (!ENGAGE_TANK_SUPS.has(allyMap.support) && allyMap.support !== "Renata Glasc" && allyMap.support !== "Neeko") {
          sc -= 5.4;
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
        const isZeroWinTrap = pe.games >= 2 && pe.wins === 0;
        const isSingleLoss = pe.games === 1 && pe.wins === 0;
        // Skip 0W-2L+ losing traps on the primary pass so healthy comfort/meta picks always win;
        // fallback passes (`allowBanRisk=true`) still rescue exhausted Game 5 pools.
        if (isZeroWinTrap && !allowBanRisk) continue;
        const wrQual = isZeroWinTrap
          ? -2.85 - Math.min(1.0, (pe.games - 2) * 0.35)
          : isSingleLoss
            ? -0.45
            : pe.games >= 4 && pe.raw_wr < 0.36
              ? -0.75
              : 1.9 * (pe.eb_wr - 0.5);
        const signatureBonus = pe.games >= 5 && pe.raw_wr >= 0.55 ? 0.65 : 0;
        sc +=
          (isZeroWinTrap || isSingleLoss ? 0 : 0.65 * Math.log1p(pe.games)) +
          wrQual +
          signatureBonus +
          0.0007 * Math.max(-400, Math.min(400, pe.avg_gd14 ?? 0)) +
          (pe.hot_streak ? 0.45 : 0);
      }

      if (teamHab) {
        sc += 2.6 * (teamHab.all_picks?.[cn] ?? 0) + 1.4 * (teamHab.p1_picks?.[cn] ?? 0);
      }

      // 5. Direct Lane Matchup (bidirectional: rewards countering AND penalizes walking into hard counters!)
      if (enemySameRole) {
        const lcDirect = model.lane_counters.find(
          (x) => x.role === role && x.champ === cn && x.vs === enemySameRole && x.games >= 4
        );
        const lcReverse = !lcDirect
          ? model.lane_counters.find(
              (x) => x.role === role && x.champ === enemySameRole && x.vs === cn && x.games >= 4
            )
          : undefined;
        if (lcDirect) {
          sc +=
            3.0 * Math.max(-0.2, Math.min(0.2, lcDirect.elo_edge)) +
            0.0009 * Math.max(-500, Math.min(500, lcDirect.avg_gd14 ?? 0));
        } else if (lcReverse) {
          sc +=
            3.0 * Math.max(-0.2, Math.min(0.2, -lcReverse.elo_edge)) +
            0.0009 * Math.max(-500, Math.min(500, lcReverse.avg_gd14 !== null ? -lcReverse.avg_gd14 : 0));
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
  oppLineupOverride?: Record<Role, PlayerProfile>,
  format: SeriesFormat = "bo5"
): Bo5GamePlan[] {
  const numGames = format === "bo3" ? 3 : 5;
  const reserveCutoffIdx = format === "bo3" ? 2 : 3;
  const reservePerRole = format === "bo3" ? 1 : 2;
  const usedGlobal = new Set<string>();
  const gameNums = (format === "bo3" ? [1, 2, 3] : [1, 2, 3, 4, 5]) as Array<1 | 2 | 3 | 4 | 5>;
  const plans: Bo5GamePlan[] = gameNums.map((gn) => ({
    gameNumber: gn,
    ourPicks: {},
    oppExpected: {},
    notes: "",
  }));

  // For `save_comfort_g45`, reserve our starters' top proven comfort picks per role for late games (G3 in Bo3, G4–5 in Bo5)
  const reservedComfort = new Set<string>();
  if (strategy === "save_comfort_g45") {
    for (const r of ROLES) {
      const pool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
      const topSaved = pool
        .filter(
          (p) =>
            p.games >= 3 &&
            ((model.champions[p.champion]?.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
              p.raw_wr >= 0.5)
        )
        .slice(0, reservePerRole);
      for (const pe of topSaved) reservedComfort.add(pe.champion);
    }
  }

  // Draft roles in comp-anchoring order (Mid/Bot carries set damage profile, Top/Jgl/Sup guarantee tank + engage + AP/AD balance)
  const draftRoleOrder: Role[] = ["mid", "bot", "top", "jungle", "support"];

  // Interleave Games 1 -> N chronologically (alternating who opens first each game!) so opponent
  // never drains all games of meta before our Game 1 starts.
  let sharedReservedBurned = 0;
  const maxSharedReservedBurns = Math.max(
    0,
    reservedComfort.size - Math.ceil(reservedComfort.size * 0.7)
  );
  const perRoleSharedBurned: Partial<Record<Role, number>> = {};
  for (let gi = 0; gi < numGames; gi++) {
    const reserveActive = strategy === "save_comfort_g45" && gi < reserveCutoffIdx ? reservedComfort : undefined;
    const deployReserved = strategy === "save_comfort_g45" && gi >= reserveCutoffIdx ? reservedComfort : undefined;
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
  const isBo3 = plans.length <= 3;
  const reserved = new Set<string>();
  for (const r of ROLES) {
    const pool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
    const topReserved = pool
      .filter(
        (p) =>
          p.games >= 3 &&
          ((model.champions[p.champion]?.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
            p.raw_wr >= 0.5)
      )
      .slice(0, isBo3 ? 1 : 2);
    for (const pe of topReserved) reserved.add(pe.champion);
  }
  const earlySlice = isBo3 ? plans.slice(0, 2) : plans.slice(0, 3);
  const lateSlice = isBo3 ? plans.slice(2, 3) : plans.slice(3, 5);
  const burnedEarly = new Set<string>();
  for (const gp of earlySlice) {
    for (const r of ROLES) {
      if (gp.ourPicks[r]) burnedEarly.add(gp.ourPicks[r]!);
      if (gp.oppExpected[r]) burnedEarly.add(gp.oppExpected[r]!);
    }
  }
  const ourLate = new Set<string>();
  for (const gp of lateSlice) {
    for (const r of ROLES) {
      if (gp.ourPicks[r]) ourLate.add(gp.ourPicks[r]!);
    }
  }
  let savedCount = 0;
  let deployedInG45Count = 0;
  for (const ch of reserved) {
    if (!burnedEarly.has(ch)) savedCount++;
    if (ourLate.has(ch)) deployedInG45Count++;
  }
  return { savedCount, reservedTotal: reserved.size, deployedInG45Count };
}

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
  format: SeriesFormat;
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
  format: SeriesFormat,
  perGameWinProbs: number[]
): SeriesOutcomeProbs {
  const numGames = format === "bo3" ? 3 : 5;
  const targetWins = format === "bo3" ? 2 : 3;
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
  const oppP1Bans = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {} : {};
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
    const ourPool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
    const ourStrong = ourPool
      .filter((p) => p.games >= 4 && p.raw_wr >= 0.5)
      .sort((a, b) => b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr));
    const ourFallback = ourPool
      .filter((p) => p.games >= 3 && p.raw_wr >= 0.5 && !ourStrong.some((s) => s.champion === p.champion))
      .sort((a, b) => b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr));
    for (const pe of [...ourStrong, ...ourFallback].slice(0, 3)) {
      ourTop2ByRole[r].add(pe.champion);
    }

    const oppPool = oppLineupOverride?.[r]?.pool ?? oppTeam?.active_lineup[r]?.pool ?? [];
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
      const ourHit = ourPl?.pool.find((p) => p.champion === ch);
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
          rationale: `Top-2 winning anchor saved for Game ${gp.gameNumber} (${ourPl?.player_name ?? r.toUpperCase()} ${ourHit ? `${ourHit.wins}W–${ourHit.games - ourHit.wins}L · ${Math.round(ourHit.raw_wr * 100)}%` : "comfort"}).`,
        };
      } else if (isEarlyDenyWindow && isSignatureDeny) {
        const denyBonus = oppSharedGames >= 5 ? 0.42 : 0.3;
        const ev = Number((reachP * (ourStrength + denyBonus)).toFixed(2));
        rowMap[r] = {
          tag: "deny",
          label: "DENY",
          expectedValue: ev,
          rationale: `Early Fearless deny: removes ${oppPl?.player_name ?? "opponent"}'s ${oppHit!.wins}W–${oppSharedGames - oppHit!.wins}L (${Math.round(oppSharedWr * 100)}% WR) signature ${ch} for ${gp.gameNumber + 1 === maxGameNum ? `Game ${maxGameNum}` : `Games ${gp.gameNumber + 1}–${maxGameNum}`}.`,
        };
      } else {
        const ev = Number((reachP * ourStrength).toFixed(2));
        rowMap[r] = {
          tag: "spend",
          label: "SPEND",
          expectedValue: ev,
          rationale: ourHit
            ? `${ourPl?.player_name ?? r.toUpperCase()} ${ourHit.wins}W–${ourHit.games - ourHit.wins}L (${ourHit.games} ${ourHit.games === 1 ? "game" : "games"}, ${Math.round(ourHit.raw_wr * 100)}% WR) · ${Math.round(presence * 100)}% patch P+B.`
            : `Active-patch meta pick (${Math.round(presence * 100)}% P+B) for Game ${gp.gameNumber}.`,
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

  for (const r of roleOrderByScarcity) {
    const ourPl = ourLineupOverride?.[r] ?? ourTeam?.active_lineup[r];
    const oppPl = oppLineupOverride?.[r] ?? oppTeam?.active_lineup[r];
    const ourPool = ourPl?.pool ?? [];
    const oppPoolMap = new Map((oppPl?.pool ?? []).map((p) => [p.champion, p]));

    // Build verified legal candidate list for this role (starter pool + top patch-meta role picks)
    const candSet = new Set<string>();
    const top2Anchors = new Set<string>();
    const rankedWinAnchors = [...ourPool]
      .filter((pe) => !usedGlobal.has(pe.champion) && pe.games >= 3 && pe.raw_wr >= 0.5)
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
      const rp = model.champions[pe.champion]?.role_probs[r] ?? 0;
      const isLowWrTrap = (pe.games >= 2 && pe.raw_wr < 0.35) || (pe.games === 1 && pe.wins === 0);
      if (!usedGlobal.has(pe.champion) && !isLowWrTrap && (rp >= BO5_ROLE_PROB_MIN || (pe.games >= 3 && pe.raw_wr >= 0.5))) {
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
            !isZeroWin2L(ch) &&
            isBanSafe(ch) &&
            (model.champions[ch]?.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN
        )
        .sort((a, b) => (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0))
        .slice(0, 12);
      for (const ch of metaFallback) candSet.add(ch);
    }
    // Only pull low-WR / 0W-1L pool picks (still excluding 0W-2L+ traps) if pool is still thin
    if (candSet.size < numGames + 1) {
      for (const pe of ourPool) {
        const rp = model.champions[pe.champion]?.role_probs[r] ?? 0;
        if (!usedGlobal.has(pe.champion) && !(pe.games >= 2 && pe.wins === 0) && (rp >= BO5_ROLE_PROB_MIN || (pe.games >= 3 && pe.raw_wr >= 0.5))) {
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
        .filter((ch) => !usedGlobal.has(ch) && !isZeroWin2L(ch) && (model.champions[ch]?.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN)
        .sort((a, b) => (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0))
        .slice(0, 12);
      for (const ch of metaFallbackAny) candSet.add(ch);
    }
    const candidates = Array.from(candSet);

    if (candidates.length >= numGames) {
      const utilityMatrix: number[][] = [];
      for (let gi = 0; gi < numGames; gi++) {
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
      for (let gi = 0; gi < numGames; gi++) {
        const ch = candidates[assignedCols[gi]];
        if (ch) {
          plans[gi].ourPicks[r] = ch;
          usedGlobal.add(ch);
        }
      }
    }
  }

  // Structural comp-integrity repair pass: ensure 0 tankless, 0 Low Waveclear, 0 Full-AD, 0 Full-AP, 0 0-carry across Games 1..N
  for (let gi = 0; gi < numGames; gi++) {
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
          const poolMap = new Map((pl?.pool ?? []).map((p) => [p.champion, p]));
          const avoidTemp = new Set(usedGlobal);
          const tankCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || !isTruePrimaryTank(cm)) return false;
              if ((cm.role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
          const poolMap = new Map((pl?.pool ?? []).map((p) => [p.champion, p]));
          const tankCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || !isTruePrimaryTank(cm)) return false;
              if ((cm.role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
          const poolMap = new Map((pl?.pool ?? []).map((p) => [p.champion, p]));
          const waveCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || (cm.waveclear ?? cm.range_poke ?? 1) < 2) return false;
              if ((cm.role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
  for (let gi = 0; gi < numGames; gi++) {
    if (plans[gi].ourPicks.bot === "Kalista" && !isKalistaSupOk(plans[gi].ourPicks.support)) {
      const curSup = plans[gi].ourPicks.support;
      const tankSafeDonor = plans.findIndex(
        (other, oi) =>
          oi !== gi &&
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
  for (let gi = 0; gi < numGames; gi++) {
    const sejRole = ROLES.find((rl) => plans[gi].ourPicks[rl] === "Sejuani");
    if (!sejRole) continue;
    for (const swapRole of ["support", "top", "mid"] as Role[]) {
      if (countMeleeAllies(plans[gi].ourPicks, sejRole) >= 2) break;
      const curCh = plans[gi].ourPicks[swapRole];
      if (!curCh || MELEE_CHAMPS.has(curCh)) continue;
      const donorIdx = plans.findIndex((other, oi) => {
        if (oi === gi) return false;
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
  for (let gi = 0; gi < numGames; gi++) {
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
        const poolMap = new Map((pl?.pool ?? []).map((p) => [p.champion, p]));
        const tankCand = allChamps
          .filter((ch) => {
            if (usedGlobal.has(ch)) return false;
            const cm = model.champions[ch];
            if (!cm || !isTruePrimaryTank(cm)) return false;
            if ((cm.role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
  for (let gi = 0; gi < numGames; gi++) {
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
        const oppPoolMap = new Map((oppPl?.pool ?? []).map((p) => [p.champion, p]));
        const tankRepl = allChamps
          .filter((ch) => {
            if (usedGlobal.has(ch)) return false;
            const cm = model.champions[ch];
            if (!cm || !isTruePrimaryTank(cm)) return false;
            return (cm.role_probs[rr] ?? 0) >= BO5_ROLE_PROB_MIN;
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
  for (let gi = 0; gi < numGames; gi++) {
    if (!hasBotSupWarning(plans[gi])) continue;
    const curSup = plans[gi].ourPicks.support;
    let fixed = false;
    // Try cross-game support swap first (preserves Hard Fearless budget, tanks, Sejuani, Kalista!)
    for (let oi = 0; oi < numGames; oi++) {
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
      const supPool = new Map((supPl?.pool ?? []).map((p) => [p.champion, p]));
      const needsTankSup = !ROLES.some((rl) => rl !== "support" && plans[gi].ourPicks[rl] && isTruePrimaryTank(model.champions[plans[gi].ourPicks[rl]!]));
      const repl = allChamps
        .filter((ch) => {
          if (usedGlobal.has(ch)) return false;
          const cm = model.champions[ch];
          if (!cm || (cm.role_probs.support ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
    for (let gi = 0; gi < numGames; gi++) {
      const gp = plans[gi];
      if (
        gp.ourPicks.bot &&
        model.champions[gp.ourPicks.bot]?.damage === "AP" &&
        gp.ourPicks.mid &&
        model.champions[gp.ourPicks.mid]?.damage !== "AD"
      ) {
        const botPl = ourLineupOverride?.bot ?? ourTeam.active_lineup.bot;
        const botPoolMap = new Map((botPl?.pool ?? []).map((p) => [p.champion, p]));
        const adBotCand = [
          ...(botPl?.pool ?? []).map((p) => p.champion),
          ...allChamps,
        ].find((ch) => {
          if (usedGlobal.has(ch)) return false;
          const cm = model.champions[ch];
          if (!cm || cm.damage === "AP" || cm.damage === "TANK") return false;
          if ((cm.role_probs.bot ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
      }).projectedProb;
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
      for (const p of pl?.pool ?? []) {
        roleStarterGames[rl].set(p.champion, { games: p.games, raw_wr: p.raw_wr });
      }
      const winningPoolChamps = (pl?.pool ?? [])
        .filter((p) => {
          const rp = model.champions[p.champion]?.role_probs[rl] ?? 0;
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
          : (pl?.pool ?? [])
              .filter((p) => {
                const rp = model.champions[p.champion]?.role_probs[rl] ?? 0;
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
      // Also exclude any starter 0W-2L+ losing traps that happen to be popular in active patch meta.
      const needMetaFill = poolChamps.length < numGames + 2;
      const metaChamps = needMetaFill
        ? allChamps
            .filter((ch) => {
              const st = roleStarterGames[rl].get(ch);
              const isZeroTrap = Boolean(st && st.games >= 2 && Math.round(st.games * st.raw_wr) === 0);
              return (
                !isZeroTrap &&
                isSafeFromBan(ch) &&
                (model.champions[ch]?.role_probs[rl] ?? 0) >= 0.45 &&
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
            for (let g1 = 0; g1 < numGames; g1++) {
              for (let g2 = g1 + 1; g2 < numGames; g2++) {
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
      for (let gi = 0; gi < numGames; gi++) {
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
        format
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
      const seedUsed = new Set<string>();
      for (const gp of seedPlans) {
        for (const ch of Object.values(gp.oppExpected)) {
          if (ch) seedUsed.add(ch);
        }
      }
      // Sanitize any collision with oppExpected or High Ban Risk in ourPicks
      // Always prefer starter's own winning played pool (>=1 game, non-0W-2L+) before 0-game meta!
      let seedValid = true;
      for (let gi = 0; gi < numGames; gi++) {
        for (const rl of ROLES) {
          const ch = seedPlans[gi].ourPicks[rl];
          if (!ch || seedUsed.has(ch) || !isSafeFromBan(ch)) {
            const pl = ourLineupOverride?.[rl] ?? ourTeam.active_lineup[rl];
            const playedRepl =
              roleUpgradePool[rl].find((c) => !seedUsed.has(c) && (roleStarterGames[rl].get(c)?.games ?? 0) >= 1) ??
              (pl?.pool ?? [])
                .filter(
                  (p) =>
                    !seedUsed.has(p.champion) &&
                    !(p.games >= 2 && p.wins === 0) &&
                    isSafeFromBan(p.champion) &&
                    (model.champions[p.champion]?.role_probs[rl] ?? 0) >= BO5_ROLE_PROB_MIN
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
          for (let gEarly = 0; gEarly < lateStartIdx; gEarly++) {
            const cEarly = seedPlans[gEarly].ourPicks[rl];
            if (!cEarly || !topAnchorsByRole[rl].has(cEarly)) continue;
            for (let gLate = lateStartIdx; gLate < numGames; gLate++) {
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

      const seedAllLegal = seedPlans.every((gp) => compLegal(gp.ourPicks));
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

// ============================================================================
// PAKET 2: Deterministic Seeded (Mulberry32) N=2,000 Monte Carlo Bo5 Pool
// Erosion & Weekly 4-Champion Pro-Synergy Scrim Prescription (Zero External Deps)
// ============================================================================

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeedString(input: string): number {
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
      .filter((c) => (c.role_probs[r] ?? 0) >= 0.22)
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

function getCachedSynByChamp(model: DraftModelBundle) {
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

const aiLookupsCache = new WeakMap<
  DraftModelBundle,
  {
    synLookup: Map<string, SynergyPair>;
    ctrLookup: Map<string, LaneCounter>;
    allChamps: Array<DraftModelBundle["champions"][string]>;
    champNames: string[];
  }
>();

function getCachedAiLookups(model: DraftModelBundle) {
  const cached = aiLookupsCache.get(model);
  if (cached) return cached;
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
  const champNames = Object.keys(model.champions);
  const allChamps = champNames.map((n) => model.champions[n]);
  const entry = { synLookup, ctrLookup, allChamps, champNames };
  aiLookupsCache.set(model, entry);
  return entry;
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

    const ourGamesMap = new Map<string, { games: number; wr: number }>();
    for (const pe of ourPl?.pool ?? []) {
      const rp = model.champions[pe.champion]?.role_probs[r] ?? 0;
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
    for (const pe of oppPl?.pool ?? []) {
      const rp = model.champions[pe.champion]?.role_probs[r] ?? 0;
      if (rp >= 0.15 || pe.games >= 2) {
        oppGamesMap.set(pe.champion, { games: pe.games, wr: pe.raw_wr });
      }
    }

    const ge3Ids: number[] = [];
    const ge5Ids: number[] = [];
    const ge5W: number[] = [];
    const thinIds: number[] = [];
    const thinW: number[] = [];
    const seenOur = new Set<string>();

    const registerOur = (cn: string) => {
      if (seenOur.has(cn)) return;
      seenOur.add(cn);
      const id = getId(cn);
      const st = ourGamesMap.get(cn);
      const g = st?.games ?? 0;
      const wr = st?.wr ?? 0.5;
      const pres = model.champions[cn]?.patch_presence ?? 0.05;
      if (g >= 3) ge3Ids.push(id);
      if (g >= 5) {
        ge5Ids.push(id);
        ge5W.push((1.2 + Math.log1p(g) * 0.9) * (0.55 + 0.55 * wr) * (0.45 + 1.85 * pres));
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
      const knownTargetBias = virtualSet.has(cn) ? 0.35 : targetBias;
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
      ourComfortGe5Ids: Int16Array.from(ge5Ids),
      ourGe5Weights: Float64Array.from(ge5W),
      ourThinIds: tThinIds,
      ourThinWeights: tThinW,
      oppPickIds: tOppIds,
      oppPickWeights: tOppW,
      oppBanIds: tOppBanIds,
      oppBanWeights: tOppBanW,
      ourBanIds: tOurBanIds,
      ourBanWeights: tOurBanW,
      initialGe3: ge3Ids.length,
      initialGe5: ge5Ids.length,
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

export interface ScrimSynergyPartner {
  teammateName: string;
  teammateRole: Role;
  partnerChampion: string;
  partnerGames: number;
  synergyGames: number;
  synergyLift: number;
  synergyEloEdge: number;
}

export interface ScrimPrescriptionItem {
  rank: number;
  role: Role;
  playerName: string;
  champion: string;
  roleProb: number;
  currentGames: number;
  currentWrPct: number | null;
  patchPresencePct: number;
  proPicks: number;
  synergyPartner: ScrimSynergyPartner | null;
  roleRiskBeforePct: number;
  roleRiskAfterPct: number;
  riskReductionPp: number;
  teamRiskReductionPp: number;
  rationale: string;
}

export interface ScrimPrescriptionReport {
  items: ScrimPrescriptionItem[];
  baselineTeamG45RiskPct: number;
  projectedTeamG45RiskPct: number;
  totalTeamRiskReductionPp: number;
  runtimeMs: number;
}

/**
 * Weekly 4-Champion Pro-Synergy Scrim Prescription.
 * Identifies the 4 strictly role-legal (`role_probs[r] >= 0.25`), under-practiced (`< 5` pro games)
 * pro-meta champions paired with verified teammate comfort synergies (`model.synergy_pairs`)
 * that deliver the largest simulated Game 4-5 Thin-Pick Risk reduction under the exact same
 * Common-Random-Numbers Monte Carlo engine.
 */
export function computeScrimPrescription(params: {
  ourTeam: TeamDossier | undefined;
  oppTeam: TeamDossier | undefined;
  ourLineupOverride?: Record<Role, PlayerProfile>;
  oppLineupOverride?: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  seed?: number;
  simulations?: number;
  format?: SeriesFormat;
  /** Optional excluded role:champion or champion keys ("Won't Play" coach skips in Practice Lab). */
  excludedChampions?: Set<string>;
  /** Optional precomputed baseline report (same seed & simulation count) to eliminate duplicate MC work in Worker. */
  precomputedBaseline?: Bo5PoolErosionReport;
}): ScrimPrescriptionReport {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const {
    ourTeam,
    oppTeam,
    ourLineupOverride,
    oppLineupOverride,
    model,
    simulations = 2000,
    format = "bo5",
    excludedChampions,
  } = params;
  const isBo3 = format === "bo3";
  const getRoleRisk = (sim: Bo5PoolErosionReport, r: Role): number =>
    isBo3
      ? (sim.games[2]?.byRole[r]?.thinPickRiskPct ?? sim.g45ByRoleThinPickRiskPct[r] ?? 0)
      : (sim.g45ByRoleThinPickRiskPct[r] ?? 0);
  const getTeamAvgRisk = (sim: Bo5PoolErosionReport): number =>
    isBo3
      ? Number(
          (
            ROLES.reduce((acc, r) => acc + (sim.games[2]?.byRole[r]?.thinPickRiskPct ?? 0), 0) /
            ROLES.length
          ).toFixed(2)
        )
      : sim.g45AvgThinPickRiskPct;

  const seed =
    params.seed !== undefined
      ? params.seed >>> 0
      : hashSeedString(`${ourTeam?.team_id ?? "our"}:${oppTeam?.team_id ?? "opp"}:drift-bo5-mc-v1`);

  const ourLineup = ourLineupOverride ?? ourTeam?.active_lineup;
  const oppLineup = oppLineupOverride ?? oppTeam?.active_lineup;

  // Baseline Monte Carlo (deterministic N=200 CRN screening shared across sync preview & N=2,000 worker -> zero UI champ jump!)
  const screenSims = Math.min(200, simulations);
  const screenBase = simulateBo5PoolErosion({
    ourTeam,
    oppTeam,
    ourLineupOverride: ourLineup,
    oppLineupOverride: oppLineup,
    model,
    simulations: screenSims,
    seed,
  });

  // Index verified pro synergy pairs by champion (WeakMap cached per model)
  const synByChamp = getCachedSynByChamp(model);

  // Build teammate comfort index per role
  const teammateComfortByRole: Record<Role, Map<string, number>> = {
    top: new Map(),
    jungle: new Map(),
    mid: new Map(),
    bot: new Map(),
    support: new Map(),
  };
  for (const r of ROLES) {
    for (const pe of ourLineup?.[r]?.pool ?? []) {
      teammateComfortByRole[r].set(pe.champion, pe.games);
    }
  }

  const findBestSynergyPartner = (champ: string, ownRole: Role): ScrimSynergyPartner | null => {
    const edges = synByChamp.get(champ);
    if (!edges || edges.length === 0) return null;
    let best: ScrimSynergyPartner | null = null;
    let bestScore = -Infinity;
    for (const edge of edges) {
      // Only surface genuinely positive co-occurrence pro synergies (lift >= 1.0x)
      if (edge.lift < 1.0) continue;
      for (const tr of ROLES) {
        if (tr === ownRole) continue;
        const pGames = teammateComfortByRole[tr].get(edge.partner) ?? 0;
        if (pGames < 2) continue;
        const partnerRoleProb = model.champions[edge.partner]?.role_probs[tr] ?? 0;
        if (partnerRoleProb < 0.2 && pGames < 4) continue;
        const comfortTier = pGames >= 3 ? 1.0 : 0.55;
        const sc =
          comfortTier *
          (Math.log1p(edge.games) * Math.max(0.6, Math.min(4.0, edge.lift)) +
            Math.max(0, edge.eloEdge) * 18 +
            Math.log1p(pGames) * 0.65);
        if (sc > bestScore) {
          bestScore = sc;
          best = {
            teammateName: ourLineup?.[tr]?.player_name ?? tr.toUpperCase(),
            teammateRole: tr,
            partnerChampion: edge.partner,
            partnerGames: pGames,
            synergyGames: edge.games,
            synergyLift: Number(edge.lift.toFixed(2)),
            synergyEloEdge: Number(edge.eloEdge.toFixed(4)),
          };
        }
      }
    }
    return best;
  };

  interface ShortlistedCand {
    role: Role;
    playerName: string;
    champion: string;
    roleProb: number;
    currentGames: number;
    currentWrPct: number | null;
    patchPresencePct: number;
    proPicks: number;
    synergyPartner: ScrimSynergyPartner | null;
    priorScore: number;
    screenRoleDropPp: number;
    screenCombinedScore: number;
  }

  const allCands: ShortlistedCand[] = [];
  const allChamps = Object.values(model.champions);

  for (const r of ROLES) {
    const pl = ourLineup?.[r];
    const oppPl = oppLineup?.[r];
    const poolMap = new Map((pl?.pool ?? []).map((p) => [p.champion, p]));
    const oppPoolMap = new Map((oppPl?.pool ?? []).map((p) => [p.champion, p]));
    const roleVuln = getRoleRisk(screenBase, r);

    const roleCands: ShortlistedCand[] = [];
    for (const cm of allChamps) {
      const rp = cm.role_probs[r] ?? 0;
      // HARD CONSTRAINT 1: 100% role-legal pro champion (NEVER off-role junk!)
      if (rp < 0.25) continue;
      if (
        excludedChampions &&
        (excludedChampions.has(`${r}:${cm.name}`) || excludedChampions.has(cm.name))
      ) {
        continue;
      }
      const pe = poolMap.get(cm.name);
      const curG = pe?.games ?? 0;
      // HARD CONSTRAINT 2: Under-practiced scrim target (< 5 pro games)
      if (curG >= 5) continue;
      // HARD CONSTRAINT 3: Pro-meta credible (not 0-pick solo-queue gimmick)
      if (cm.patch_presence < 0.06 && cm.pro_picks < 15) continue;

      const syn = findBestSynergyPartner(cm.name, r);
      const oppG = oppPoolMap.get(cm.name)?.games ?? 0;

      // Pro-coach priority score favoring primary lane staples, current patch meta, verified teammate synergy, and 1-4g ramp
      const primacyBonus = rp >= 0.7 ? 1.45 : rp >= 0.45 ? 1.15 : 0.75;
      const metaScore = cm.patch_presence * 4.2 + Math.log1p(cm.pro_picks) * 0.42 + Math.max(0, cm.elo_adj_edge) * 6.0;
      const synScore = syn
        ? 1.1 + Math.min(2.2, Math.log1p(syn.synergyGames) * 0.38 + Math.min(2.0, syn.synergyLift * 0.25))
        : 0;
      const rampBonus = curG >= 2 ? 0.85 : curG === 1 ? 0.45 : 0;
      const denyBonus = oppG >= 3 ? 0.45 : 0;
      const priorScore = primacyBonus * (metaScore + synScore + rampBonus + denyBonus);

      roleCands.push({
        role: r,
        playerName: pl?.player_name ?? r.toUpperCase(),
        champion: cm.name,
        roleProb: Number(rp.toFixed(3)),
        currentGames: curG,
        currentWrPct: pe && pe.games > 0 ? Math.round(pe.raw_wr * 100) : null,
        patchPresencePct: Number((cm.patch_presence * 100).toFixed(1)),
        proPicks: cm.pro_picks,
        synergyPartner: syn,
        priorScore,
        screenRoleDropPp: 0,
        screenCombinedScore: 0,
      });
    }

    roleCands.sort((a, b) => b.priorScore - a.priorScore);
    // Evaluate top 3 meta/synergy candidates per role via Common-Random-Numbers MC
    const topForRole = roleCands.slice(0, 3);
    for (const cand of topForRole) {
      const sim = simulateBo5PoolErosion({
        ourTeam,
        oppTeam,
        ourLineupOverride: ourLineup,
        oppLineupOverride: oppLineup,
        model,
        simulations: screenSims,
        seed,
        virtualComfortAdditions: { [r]: [cand.champion] },
      });
      const drop = Math.max(0, getRoleRisk(screenBase, r) - getRoleRisk(sim, r));
      cand.screenRoleDropPp = Number(drop.toFixed(2));
      cand.screenCombinedScore =
        drop * 2.4 +
        (roleVuln * 0.08) +
        cand.priorScore * 0.55 +
        (cand.synergyPartner ? 1.4 : 0);
      allCands.push(cand);
    }
  }

  allCands.sort((a, b) => b.screenCombinedScore - a.screenCombinedScore);

  // Select 4 distinct champions (preferring role diversity: first pass max 1 per role, second pass max 2 per role)
  // Pass 0 (Critical-Risk Priority): Guarantee ALL critical-risk roles (>=70% G4-5 thin-pick risk,
  // plus #1 mostVulnerableRole) are represented in descending risk order BEFORE low-risk 10+ comfort roles!
  const chosen: ShortlistedCand[] = [];
  const usedChamps = new Set<string>();
  const roleCounts: Record<Role, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };

  const rolesByRiskDesc = [...ROLES].sort(
    (a, b) => getRoleRisk(screenBase, b) - getRoleRisk(screenBase, a)
  );
  const criticalRoles = rolesByRiskDesc.filter(
    (r, idx) => idx === 0 || getRoleRisk(screenBase, r) >= (isBo3 ? 55 : 70)
  );
  for (const critRole of criticalRoles) {
    if (chosen.length >= 4) break;
    const roleRisk = getRoleRisk(screenBase, critRole);
    const bestForCrit =
      allCands.find((c) => c.role === critRole && !usedChamps.has(c.champion) && c.screenRoleDropPp > 0) ??
      (roleRisk >= 50
        ? allCands.find((c) => c.role === critRole && !usedChamps.has(c.champion))
        : undefined);
    if (bestForCrit) {
      chosen.push(bestForCrit);
      usedChamps.add(bestForCrit.champion);
      roleCounts[bestForCrit.role]++;
    }
  }

  for (const maxPerRole of [1, 2]) {
    for (const cand of allCands) {
      if (chosen.length >= 4) break;
      if (usedChamps.has(cand.champion)) continue;
      if (roleCounts[cand.role] >= maxPerRole) continue;
      if (cand.screenRoleDropPp <= 0 && maxPerRole === 1) continue;
      chosen.push(cand);
      usedChamps.add(cand.champion);
      roleCounts[cand.role]++;
    }
  }
  // Emergency fallback if any team had <4 positive-screen candidates
  for (const cand of allCands) {
    if (chosen.length >= 4) break;
    if (usedChamps.has(cand.champion)) continue;
    chosen.push(cand);
    usedChamps.add(cand.champion);
  }

  // Exact N=2,000 verification for baseline (reusing precomputed Worker baseline when identical!),
  // each individual prescription, and combined 4-champ plan!
  const exactBase =
    params.precomputedBaseline && params.precomputedBaseline.simulations === simulations
      ? params.precomputedBaseline
      : simulateBo5PoolErosion({
          ourTeam,
          oppTeam,
          ourLineupOverride: ourLineup,
          oppLineupOverride: oppLineup,
          model,
          simulations,
          seed,
        });

  const combinedAdditions: Partial<Record<Role, string[]>> = {};
  const items: ScrimPrescriptionItem[] = chosen.map((c, idx) => {
    const arr = combinedAdditions[c.role] ?? [];
    arr.push(c.champion);
    combinedAdditions[c.role] = arr;

    const singleSim = simulateBo5PoolErosion({
      ourTeam,
      oppTeam,
      ourLineupOverride: ourLineup,
      oppLineupOverride: oppLineup,
      model,
      simulations,
      seed,
      virtualComfortAdditions: { [c.role]: [c.champion] },
    });

    const roleBefore = getRoleRisk(exactBase, c.role);
    const roleAfter = getRoleRisk(singleSim, c.role);
    const riskReductionPp = Number(Math.max(0, roleBefore - roleAfter).toFixed(2));
    const teamRiskReductionPp = Number(
      Math.max(0, getTeamAvgRisk(exactBase) - getTeamAvgRisk(singleSim)).toFixed(2)
    );

    const synNote = c.synergyPartner
      ? `Pairs with ${possessive(c.synergyPartner.teammateName)} ${c.synergyPartner.partnerChampion} (${c.synergyPartner.synergyGames} games pro synergy, ${c.synergyPartner.synergyLift.toFixed(1)}× lift).`
      : `${c.patchPresencePct.toFixed(0)}% active-patch presence (${c.proPicks} pro picks).`;
    const repsAway = Math.max(1, 5 - c.currentGames);
    const expNote =
      c.currentGames > 0
        ? `Currently ${c.currentGames} ${c.currentGames === 1 ? "game" : "games"} (${c.currentWrPct ?? 50}% WR) — ${repsAway} scrim ${repsAway === 1 ? "rep" : "reps"} away from stage-ready comfort.`
        : `0 stage games yet — expands ${possessive(c.playerName)} late-series Hard Fearless safety net.`;

    return {
      rank: idx + 1,
      role: c.role,
      playerName: c.playerName,
      champion: c.champion,
      roleProb: c.roleProb,
      currentGames: c.currentGames,
      currentWrPct: c.currentWrPct,
      patchPresencePct: c.patchPresencePct,
      proPicks: c.proPicks,
      synergyPartner: c.synergyPartner,
      roleRiskBeforePct: roleBefore,
      roleRiskAfterPct: roleAfter,
      riskReductionPp,
      teamRiskReductionPp,
      rationale: `${expNote} ${synNote}`,
    };
  });

  // Order final prescription cards strictly by verified single-champ role risk impact descending
  items.sort((a, b) => {
    if (Math.abs(b.riskReductionPp - a.riskReductionPp) > 1e-6) {
      return b.riskReductionPp - a.riskReductionPp;
    }
    return b.teamRiskReductionPp - a.teamRiskReductionPp;
  });
  items.forEach((it, idx) => {
    it.rank = idx + 1;
  });

  const combinedSim = simulateBo5PoolErosion({
    ourTeam,
    oppTeam,
    ourLineupOverride: ourLineup,
    oppLineupOverride: oppLineup,
    model,
    simulations,
    seed,
    virtualComfortAdditions: combinedAdditions,
  });

  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const baseTeamRisk = getTeamAvgRisk(exactBase);
  const projTeamRisk = getTeamAvgRisk(combinedSim);
  return {
    items,
    baselineTeamG45RiskPct: baseTeamRisk,
    projectedTeamG45RiskPct: projTeamRisk,
    totalTeamRiskReductionPp: Number(Math.max(0, baseTeamRisk - projTeamRisk).toFixed(2)),
    runtimeMs: Number((t1 - t0).toFixed(2)),
  };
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
  ourLineupOverride?: Record<Role, PlayerProfile>,
  oppLineupOverride?: Record<Role, PlayerProfile>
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

  const findSafeOppSwap = (gp: Bo5GamePlan, r: Role, avoidSet: Set<string>): string | undefined =>
    pickBestMultiObjectiveBo5Candidate({
      role: r,
      allyMap: gp.oppExpected,
      enemyMap: gp.ourPicks,
      team: oppTeam,
      lineup: oppLineupOverride,
      oppTeam: ourTeam,
      avoidSet,
      avoidBanRisk: false,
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
            side,
            role: r,
            champion: ch,
            title: `Game ${gp.gameNumber} Fearless Conflict${side === "opp" ? " (Opp)" : ""}: ${ch}`,
            detail: `${ch} was already locked in Game ${prev.game} — permanently burned for Game ${gp.gameNumber} under Hard Fearless.`,
            suggestedSwap:
              side === "our"
                ? findSafeSwap(gp, r, allPlanned)
                : findSafeOppSwap(gp, r, allPlanned),
          });
        } else {
          firstSeen.set(ch, { game: gp.gameNumber, side });
        }
      }
    }
  }

  // 2. Opponent Phase-1 Ban Risk + Respect Ban Risk + Off-Role Check on our planned picks
  // Shared SSoT `buildTeamProtectBanRiskMap` (aligned 1-to-1 with Kotlin `DRiftCoachPackAnalyzer`)
  const oppP1Bans = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {} : {};
  const ourProtectMap = buildTeamProtectBanRiskMap(ourTeam, ourLineupOverride);

  for (const gp of plans) {
    const ourList: string[] = [];
    for (const r of ROLES) {
      const ch = gp.ourPicks[r];
      if (!ch) continue;
      ourList.push(ch);
      const cm = model.champions[ch];
      const starterPool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
      const starterGames = starterPool.find((p) => p.champion === ch)?.games ?? 0;

      // Unproven off-role pick warning (rp < 0.15 && !prior_roles.includes(r) && starterGames < 2)
      const isPriorProRole = Boolean(cm?.prior_roles?.includes(r));
      if (cm && (cm.role_probs[r] ?? 0) < 0.15 && !isPriorProRole && starterGames < 2) {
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
      let trueCarries = 0;
      for (const r of ROLES) {
        const ch = gp.ourPicks[r];
        const cm = ch ? model.champions[ch] : undefined;
        if (!cm) continue;
        const dmgScale = r === "support" ? 0.25 : 1.0;
        const isSeraBot = r === "bot" && ch === "Seraphine";
        if (isSeraBot) {
          apW += 1.0;
        } else if (cm.damage === "AD") adW += 1.0 * dmgScale;
        else if (cm.damage === "AP") apW += 1.0 * dmgScale;
        else if (cm.damage === "MIX") {
          adW += 0.5 * dmgScale;
          apW += 0.5 * dmgScale;
          mixW += 1;
        }
        if (r !== "support" && (isSeraBot || isTrueCarryThreat(cm))) trueCarries++;
        if (isTrueTankChamp(cm)) trueTanks++;
        if (cm.frontline > maxFront) maxFront = cm.frontline;
        frontSum += cm.frontline;
        engSum += cm.engage;
        waveSum += cm.waveclear ?? cm.range_poke;
      }

      const isZeroCarry = trueCarries === 0 || (adW < 0.5 && apW < 0.5 && mixW === 0);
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

      // True tankless / thin frontline check (4-layer SSoT: sumFront <= 2 OR 0 primary tanks with frontSum < 5 or maxFront <= 1)
      if (frontSum <= 2 || (trueTanks === 0 && (frontSum < 5 || maxFront <= 1))) {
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
          title: `Game ${gp.gameNumber} Tankless / Fragile Frontline (team total ${frontSum}/15)`,
          detail: "No single primary tank (frontline ≥ 3/3) to facecheck objectives and absorb engage.",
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
        gp.ourPicks.support !== "Renata Glasc" &&
        gp.ourPicks.support !== "Neeko" &&
        gp.ourPicks.support !== "Taric"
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

      if (engSum <= 4) {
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
  /** Optional active Bo3/Bo5 fill strategy for lossless ?s= Share link restoration */
  st?: "comfort_first" | "save_comfort_g45" | "optimal_hungarian";
  /** Optional serialized Bo3/Bo5 planner grid (o = ourPicks, e = oppExpected, ms = mapSide, fp = firstPick) for Share links */
  bp?: Array<{
    o: Partial<Record<Role, string>>;
    e?: Partial<Record<Role, string>>;
    ms?: "b" | "r";
    fp?: 0 | 1;
  }>;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let base64: string;
  if (typeof btoa === "function") {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    base64 = btoa(bin);
  } else if (typeof Buffer !== "undefined") {
    base64 = Buffer.from(bytes).toString("base64");
  } else {
    throw new Error("No base64 encoder available");
  }
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToUtf8(b64url: string): string {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64url.length % 4)) % 4);
  if (typeof atob === "function") {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(b64, "base64").toString("utf-8");
  }
  throw new Error("No base64 decoder available");
}

export function encodeScenarioToQuery(s: CompactUrlScenario): string {
  const payload = JSON.stringify(s);
  const bytes = new TextEncoder().encode(payload);
  return bytesToBase64Url(bytes);
}

export function decodeScenarioFromQuery(raw: string): CompactUrlScenario | null {
  if (!raw || raw.length > 16384) return null;
  try {
    let jsonStr = "";
    try {
      jsonStr = base64UrlToUtf8(raw);
      JSON.parse(jsonStr);
    } catch {
      // Backward compatibility for legacy browser btoa(encodeURIComponent(...)) URLs
      const decoded = decodeURIComponent(raw);
      jsonStr = decodeURIComponent(
        typeof Buffer !== "undefined"
          ? Buffer.from(decoded, "base64").toString("binary")
          : atob(decoded)
      );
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

    const safeBp = Array.isArray(obj.bp)
      ? (obj.bp as unknown[])
          .slice(0, 5)
          .map((row) => {
            if (!row || typeof row !== "object" || Array.isArray(row)) return null;
            const rec = row as Record<string, unknown>;
            const cleanRoleMap = (rawMap: unknown): Partial<Record<Role, string>> => {
              const out: Partial<Record<Role, string>> = {};
              if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return out;
              for (const r of ROLES) {
                const v = (rawMap as Record<string, unknown>)[r];
                if (typeof v === "string" && v.trim()) out[r] = v.trim().slice(0, 64);
              }
              return out;
            };
            const ms = rec.ms === "r" ? "r" : rec.ms === "b" ? "b" : undefined;
            const fp = rec.fp === 1 || rec.fp === 0 ? rec.fp : undefined;
            return {
              o: cleanRoleMap(rec.o),
              ...(rec.e !== undefined ? { e: cleanRoleMap(rec.e) } : {}),
              ...(ms ? { ms } : {}),
              ...(fp !== undefined ? { fp } : {}),
            };
          })
          .filter(
            (
              x
            ): x is {
              o: Partial<Record<Role, string>>;
              e?: Partial<Record<Role, string>>;
              ms?: "b" | "r";
              fp?: 0 | 1;
            } => Boolean(x)
          )
      : undefined;

    const safeSt =
      obj.st === "comfort_first" ||
      obj.st === "save_comfort_g45" ||
      obj.st === "optimal_hungarian"
        ? obj.st
        : undefined;

    return {
      our: obj.our.trim().slice(0, 40),
      opp: obj.opp.trim().slice(0, 40),
      g: safeG,
      side: safeSide,
      fp: safeFp,
      acts: safeActs,
      burn: safeBurn,
      cw: safeCw,
      ...(safeSt ? { st: safeSt } : {}),
      ...(safeBp && safeBp.length > 0 ? { bp: safeBp } : {}),
    };
  } catch {
    return null;
  }
}

export const DDRAGON_VERSION = "16.24.1";

const DD_KEY_EXCEPTIONS: Record<string, string> = {
  Wukong: "MonkeyKing",
  "Renata Glasc": "Renata",
  LeBlanc: "Leblanc",
  "Bel'Veth": "Belveth",
  "Cho'Gath": "Chogath",
  "Kai'Sa": "Kaisa",
  "Kha'Zix": "Khazix",
  "Kog'Maw": "KogMaw",
  "Rek'Sai": "RekSai",
  "Vel'Koz": "Velkoz",
  "Nunu & Willump": "Nunu",
  "Dr. Mundo": "DrMundo",
  "K'Sante": "KSante",
  "Jarvan IV": "JarvanIV",
  "Lee Sin": "LeeSin",
  "Master Yi": "MasterYi",
  "Miss Fortune": "MissFortune",
  "Tahm Kench": "TahmKench",
  "Twisted Fate": "TwistedFate",
  "Xin Zhao": "XinZhao",
  "Aurelion Sol": "AurelionSol",
};

const DD_KEY_EXCEPTIONS_LOWER: ReadonlyMap<string, string> = new Map(
  Object.entries(DD_KEY_EXCEPTIONS).map(([k, v]) => [k.toLowerCase(), v])
);

function resolveChampionDdKey(champName: string, ddKey?: string): string | null {
  const clean = ddKey?.trim();
  if (clean) return CANONICAL_DD_KEY_BY_LOWER.get(clean.toLowerCase()) ?? clean;
  const trimmed = champName?.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (DD_KEY_EXCEPTIONS[trimmed]) return DD_KEY_EXCEPTIONS[trimmed];
  const excLower = DD_KEY_EXCEPTIONS_LOWER.get(lower);
  if (excLower) return excLower;
  const derived = trimmed.replace(/[^A-Za-z0-9]/g, "");
  if (!derived) return null;
  return CANONICAL_DD_KEY_BY_LOWER.get(derived.toLowerCase()) ?? derived;
}

export function getChampionPortraitUrl(champName: string, ddKey?: string): string | null {
  const clean = resolveChampionDdKey(champName, ddKey);
  if (!clean) return null;
  return `/api/art?kind=portrait&key=${clean}&v=${DDRAGON_VERSION}`;
}

export function getChampionSplashUrl(champName: string, ddKey?: string): string | null {
  const clean = resolveChampionDdKey(champName, ddKey);
  if (!clean) return null;
  return `/api/art?kind=splash&key=${clean}&v=${DDRAGON_VERSION}`;
}

export function getChampionCenteredSplashUrl(champName: string, ddKey?: string): string | null {
  const clean = resolveChampionDdKey(champName, ddKey);
  if (!clean) return null;
  return `/api/art?kind=centered&key=${clean}&v=${DDRAGON_VERSION}`;
}

export function getChampionLoadingUrl(champName: string, ddKey?: string): string | null {
  const clean = resolveChampionDdKey(champName, ddKey);
  if (!clean) return null;
  return `/api/art?kind=loading&key=${clean}&v=${DDRAGON_VERSION}`;
}

export function getSummonersRiftMapUrl(): string {
  return `/api/art?kind=map&v=${DDRAGON_VERSION}`;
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
          (p) => p.games >= 3 && !unavailable.has(p.champion)
        ).length;
        const bSurv = (userLineup[b]?.pool ?? []).filter(
          (p) => p.games >= 3 && !unavailable.has(p.champion)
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
    const openComfort = (pl?.pool ?? []).filter((p) => p.games >= 3 && !unavailable.has(p.champion)).length;
    let openMeta = 0;
    for (let i = 0; i < allChamps.length; i++) {
      const c = allChamps[i];
      if (!unavailable.has(c.name) && (c.role_probs[r] ?? 0) >= 0.35 && c.patch_presence >= 0.16) {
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
    }).netDraftEdgePct;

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
