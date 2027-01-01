import { presenceLabel } from "../meta-window";
import { stageRecordFromWr } from "../player-data";
import { CANONICAL_DD_KEY_BY_LOWER } from "../champion-dd-keys";
import { isKnownProRole } from "../comp-synergy";
import { possessive,roleLabel } from "../i18n";
import type {
DraftModelBundle,
DraftTurnSlot,
FearlessBurnRecord,
LaneCounter,
Locale,
MapSide,
PlayerProfile,
Role,
SynergyPair,
TeamDossier
} from "../types";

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

/** Every distinct way to put 0–5 picks on five roles, in ROLE_PERMS order, with the roles left open. */
const ROLE_ORDERS_BY_COUNT = [0, 1, 2, 3, 4, 5].map((count) => {
  const seen = new Set<string>();
  const orders: Array<{ prefix: Role[]; open: Role[] }> = [];
  for (const perm of ROLE_PERMS) {
    const prefix = perm.slice(0, count);
    const key = prefix.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    orders.push({ prefix, open: ROLES.filter((r) => !prefix.includes(r)) });
  }
  return orders;
});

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
    const base = model.champions[cn]?.active_role_probs ?? {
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
            : isKnownProRole(model.champions[cn], r)
              ? Math.max(gp, 0.015) * 0.45
              : gp > 0
                ? gp * 0.08
                : 0.0002;
      } else {
        val =
          isKnownProRole(model.champions[cn], r) || rg > 0
            ? Math.max(gp, isKnownProRole(model.champions[cn], r) ? 0.015 : 0) + rg * 0.12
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

  for (const { prefix, open } of ROLE_ORDERS_BY_COUNT[Math.min(5, k)]) {
    let prod = 1;
    for (let i = 0; i < prefix.length; i++) {
      prod *= weightsPerPick[i][prefix[i]];
    }
    if (prod > bestProd) {
      bestProd = prod;
      bestPerm = prefix;
    }
    totalMass += prod;
    for (let i = 0; i < prefix.length; i++) {
      pickRoleMass[i][prefix[i]] += prod;
    }
    for (const r of open) openMass[r] += prod;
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
    const baseProbs = model.champions[cn]?.active_role_probs;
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
  locale: Locale = "en",
  teams: Array<TeamDossier | undefined> = []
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
    const fitsOpen = ROLES.some((r) => (cm?.active_role_probs[r] ?? 0) >= 0.25 && ourOpenRoles[r] >= 0.5);
    if (fitsOpen && bestTarget) {
      return {
        champion: bannedChamp,
        phase,
        category: "role_pinch",
        headline: `Phase-2 Pinch on ${bestTarget.player} (${bestTarget.role.toUpperCase()})`,
        detail: `${bestTarget.player} is ${stageRecordFromWr(bestTarget.games, bestTarget.wr)} on ${bannedChamp}; opponent is squeezing open ${bestTarget.role.toUpperCase()} pool.`,
      };
    }
  }

  if (bestTarget && bestTarget.hot) {
    return {
      champion: bannedChamp,
      phase,
      category: "target_hot",
      headline: `Hot-Form Target Ban: ${bannedChamp} → ${bestTarget.player}`,
      detail: `${bestTarget.player} is on a recent hot streak with ${bannedChamp} (${stageRecordFromWr(bestTarget.games, bestTarget.wr)} · ${Math.round(patchBan * 100)}% patch ban).`,
    };
  }

  if (bestTarget && (bestTarget.games >= 5 || patchBan < 0.22)) {
    const poolLabel = bestTarget.wr >= 0.45 ? "comfort pool" : "high-volume pick";
    return {
      champion: bannedChamp,
      phase,
      category: "target_comfort",
      headline: `Target Ban: ${bannedChamp} → ${bestTarget.player} (${bestTarget.games} games)`,
      detail: `Targets ${possessive(bestTarget.player)} ${poolLabel} (${stageRecordFromWr(bestTarget.games, bestTarget.wr)} · ${Math.round(patchBan * 100)}% global patch ban).`,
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
      headline: `${bannedChamp}: Off-Meta / Pocket Ban (${presenceLabel(patchPres, teams)})`,
      detail: `Off-meta or scrim-prep denial on ${bannedChamp} (${Math.round(patchBan * 100)}% ban rate, ${Math.round((cm?.patch_pick_rate ?? 0) * 100)}% pick rate in pro data).`,
    };
  }

  return {
    champion: bannedChamp,
    phase,
    category: "meta_op",
    headline: `${bannedChamp}: Patch Meta Denial (${presenceLabel(patchPres, teams)})`,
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
      if ((ca.active_role_probs[r1] ?? 0) < 0.22 || oppOpenRoles[r1] < 0.35) continue;
      for (const r2 of ROLES) {
        if (r1 === r2) continue;
        if ((cb.active_role_probs[r2] ?? 0) < 0.22 || oppOpenRoles[r2] < 0.35) continue;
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
              ...(ROLES.includes(b.role as Role) ? { role: b.role as Role } : {}),
              ...(b.planned === true ? { planned: true } : {}),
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
  return `/api/art?kind=portrait&key=${clean}&v=${DDRAGON_VERSION}&f=webp`;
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

export const HIGH_MOBILITY_THREATS_WEB = new Set([
  "Ahri", "Akali", "Ambessa", "Aurora", "Camille", "Ezreal", "Irelia",
  "K'Sante", "Kai'Sa", "Kalista", "Kindred", "LeBlanc", "Lee Sin",
  "Lucian", "Sylas", "Viego", "Yone", "Zeri",
]);

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

export function getCachedAiLookups(model: DraftModelBundle) {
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

