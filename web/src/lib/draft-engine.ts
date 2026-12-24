import type {
  Bo5GamePlan,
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
    const primaryRole = sorted[0];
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
      flexNote =
        locale === "tr"
          ? `Koç Kilidi: ${roleLabel(primaryRole, locale)} (Flex testi)`
          : `Coach Lock: ${roleLabel(primaryRole, locale)} (Flex override)`;
    } else if (isPlayerPocketOffRole && activeRosterPlayers <= 1) {
      flexBadge = "pocket_flex";
      flexNote =
        locale === "tr"
          ? `${lineup?.[primaryRole]?.player_name} Cep (${playerEntry!.games}m)`
          : `${lineup?.[primaryRole]?.player_name} Pocket (${playerEntry!.games}g)`;
    } else if (flexEntry?.flex_type === "fake_flex" && activeRosterPlayers <= 1) {
      flexBadge = "fake_flex";
      flexNote =
        locale === "tr"
          ? `Sahte Flex: %${Math.round(flexEntry.dominant_share * 100)} ${roleLabel(flexEntry.dominant_role, locale)} (${flexEntry.total_games}m)`
          : `Fake Flex: ${Math.round(flexEntry.dominant_share * 100)}% ${flexEntry.dominant_role.toUpperCase()} (${flexEntry.total_games}g)`;
    } else if (
      (activeRosterPlayers >= 2 || (!lineup && flexEntry?.flex_type === "verified_roster_flex")) &&
      confidence < 0.92
    ) {
      flexBadge = "roster_flex";
      const totalFlexGames = flexEntry?.total_games ??
        ROLES.reduce((acc, r) => acc + (lineup?.[r]?.pool.find((p) => p.champion === cn)?.games ?? 0), 0);
      flexNote =
        locale === "tr"
          ? `Doğrulanmış Kadro Flex (${totalFlexGames}m)`
          : `Verified Roster Flex (${totalFlexGames}g)`;
    } else if (isPlayerPocketOffRole) {
      flexBadge = "pocket_flex";
      flexNote =
        locale === "tr"
          ? `${lineup?.[primaryRole]?.player_name} Cep (${playerEntry!.games}m)`
          : `${lineup?.[primaryRole]?.player_name} Pocket (${playerEntry!.games}g)`;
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
        headline:
          locale === "tr"
            ? `2. Faz Sıkıştırma → ${bestTarget.player} (${roleLabel(bestTarget.role, locale)})`
            : `Phase-2 Pinch on ${bestTarget.player} (${bestTarget.role.toUpperCase()})`,
        detail:
          locale === "tr"
            ? `${bestTarget.player} ${bannedChamp} ile ${bestTarget.games}m (%${Math.round(bestTarget.wr * 100)} WR); rakip açık ${roleLabel(bestTarget.role, locale)} havuzunu daraltıyor.`
            : `${bestTarget.player} holds ${bestTarget.games}g (${Math.round(bestTarget.wr * 100)}% WR) on ${bannedChamp}; opponent is squeezing open ${bestTarget.role.toUpperCase()} pool.`,
      };
    }
  }

  if (bestTarget && bestTarget.hot) {
    return {
      champion: bannedChamp,
      phase,
      category: "target_hot",
      headline:
        locale === "tr"
          ? `Sıcak Form Hedef Banı → ${bestTarget.player}`
          : `Hot-Form Target Ban → ${bestTarget.player}`,
      detail:
        locale === "tr"
          ? `${bestTarget.player} son maçlarda ${bannedChamp} ile formda (${bestTarget.games}m, %${Math.round(bestTarget.wr * 100)} WR vs %${Math.round(patchBan * 100)} yama banı).`
          : `${bestTarget.player} is on a recent hot streak with ${bannedChamp} (${bestTarget.games}g, ${Math.round(bestTarget.wr * 100)}% WR vs ${Math.round(patchBan * 100)}% patch ban).`,
    };
  }

  if (bestTarget && (bestTarget.games >= 5 || patchBan < 0.22)) {
    return {
      champion: bannedChamp,
      phase,
      category: "target_comfort",
      headline:
        locale === "tr"
          ? `Hedef Ban → ${bestTarget.player} (${bestTarget.games}m)`
          : `Target Ban → ${bestTarget.player} (${bestTarget.games}g)`,
      detail:
        locale === "tr"
          ? `${bestTarget.player} konfor havuzunu hedefler (%${Math.round(bestTarget.wr * 100)} WR vs %${Math.round(patchBan * 100)} yama banı).`
          : `Targets ${bestTarget.player}'s comfort pool (${Math.round(bestTarget.wr * 100)}% WR vs ${Math.round(patchBan * 100)}% global patch ban).`,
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
      headline:
        locale === "tr"
          ? `Draft İpucu: ${setup.protects} Koruması`
          : `Draft Tell: Protects ${setup.protects}`,
      detail:
        locale === "tr"
          ? `${bannedChamp} banı şu seçimlerin önünü açar: ${setup.watch_picks.slice(0, 3).join(", ")}${empStr}.`
          : `Removing ${bannedChamp} clears a primary counter to ${setup.watch_picks.slice(0, 3).join(", ")}${empStr}.`,
      counterAction:
        locale === "tr"
          ? `İzle / Kapat: ${setup.watch_picks.slice(0, 3).join(", ")} · Karşılık: ${setup.counter_response.slice(0, 2).join(" / ")}`
          : `Watch / Deny: ${setup.watch_picks.slice(0, 3).join(", ")} · Counter with ${setup.counter_response.slice(0, 2).join(" / ")}`,
    };
  }

  if (empTells && empTells.length > 0 && empTells[0].lift >= 1.85 && patchBan < 0.35) {
    return {
      champion: bannedChamp,
      phase,
      category: "setup_tell",
      headline:
        locale === "tr"
          ? `Ampirik Ban İpucu → ${empTells[0].pick} (${empTells[0].lift.toFixed(1)}x)`
          : `Empirical Setup Tell → ${empTells[0].pick} (${empTells[0].lift.toFixed(1)}x)`,
      detail:
        locale === "tr"
          ? `GRID verisinde ${bannedChamp} banı sonrası en sık açılan seçimler: ${empTells
              .slice(0, 3)
              .map((e) => `${e.pick} (${e.games}m)`)
              .join(", ")}.`
          : `In official GRID drafts, banning ${bannedChamp} precedes ${empTells
              .slice(0, 3)
              .map((e) => `${e.pick} (${e.games}g, ${e.lift.toFixed(1)}x)`)
              .join(", ")}.`,
    };
  }

  return {
    champion: bannedChamp,
    phase,
    category: "meta_op",
    headline:
      locale === "tr"
        ? `Yama Metası Banı (%${Math.round(patchPres * 100)} varlık)`
        : `Patch Meta Denial (${Math.round(patchPres * 100)}% presence)`,
    detail:
      locale === "tr"
        ? `Standart aktif yama öncelik banı (%${Math.round(patchBan * 100)} ban, %${Math.round((cm?.patch_pick_rate ?? 0) * 100)} seçim).`
        : `Standard active-patch priority ban (${Math.round(patchBan * 100)}% ban rate, ${Math.round((cm?.patch_pick_rate ?? 0) * 100)}% pick rate).`,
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
      note:
        locale === "tr"
          ? `Rakip çift seçimi (${doubleWindow}) öncesi her iki parça da açık — ${sp.games} pro maç (${sp.lift.toFixed(1)}x sinerji).`
          : `Both halves open before opponent double-pick (${doubleWindow}) — ${sp.games} pro co-picks (${sp.lift.toFixed(1)}x lift).`,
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

function evalCompScoreAndDiag(picks: string[], model: DraftModelBundle, locale: Locale = "en") {
  let ad = 0,
    ap = 0,
    mix = 0,
    tank = 0,
    eng = 0,
    front = 0,
    peel = 0,
    range = 0,
    prio = 0,
    scale = 0;
  for (const c of picks) {
    const cm = model.champions[c];
    if (!cm) continue;
    if (cm.damage === "AD") ad++;
    else if (cm.damage === "AP") ap++;
    else if (cm.damage === "MIX") mix++;
    else tank++;
    eng += cm.engage;
    front += cm.frontline;
    peel += cm.peel;
    range += cm.range_poke;
    prio += cm.early_prio;
    scale += cm.scaling;
  }
  let score = 0;
  const warnings: string[] = [];
  if (picks.length >= 3) {
    if ((ad >= 1 || mix >= 1) && (ap >= 1 || mix >= 2)) score += 0.16;
    if (ad >= 4) {
      score -= 0.22;
      warnings.push(
        locale === "tr"
          ? "Ağır AD profili (4+ AD) — zırh yığmaya karşı kırılgan"
          : "Heavy AD profile (4+ AD) — vulnerable to armor stacking"
      );
    } else if (ap >= 3 && ad === 0 && mix === 0) {
      score -= 0.2;
      warnings.push(
        locale === "tr"
          ? "Ağır AP profili — fiziksel hasar tehdidi eksik"
          : "Magic-heavy profile — needs physical DPS threat"
      );
    }
  }
  if (picks.length >= 4) {
    if (front >= 4) score += 0.12;
    else if (front <= 1) {
      score -= 0.16;
      warnings.push(
        locale === "tr"
          ? "Kırılgan ön cephe — hasar tanklayacak şampiyon eksik"
          : "Fragile frontline — lacks reliable damage soak"
      );
    }
    if (eng >= 5) score += 0.1;
    else if (eng <= 2) {
      score -= 0.12;
      warnings.push(
        locale === "tr"
          ? "Düşük savaş başlatma — objektif savaşlarını açmak zor"
          : "Low primary initiation — hard to force objective fights"
      );
    }
    if (prio <= 5) {
      score -= 0.12;
      warnings.push(
        locale === "tr"
          ? "Düşük erken koridor önceliği — 8:00 Voidgrubs ve nehir kontrolü riskli"
          : "Low early lane priority — 8:00 Voidgrubs & river contest at risk"
      );
    } else if (prio >= 9) {
      score += 0.08;
    }
    if (scale >= 10) score += 0.06;
  }
  return {
    score,
    adRaw: ad,
    apRaw: ap,
    mixRaw: mix,
    ad: ad + mix * 0.5,
    ap: ap + mix * 0.5,
    tank,
    eng,
    front,
    peel,
    range,
    prio,
    scale,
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
        locale === "tr"
          ? `Rol Dışı Uyarı: ${rp.champion} (${rp.primaryRole.toUpperCase()} rol uyumu %${(roleProb * 100).toFixed(1)})`
          : `Off-Role Alert: ${rp.champion} in ${rp.primaryRole.toUpperCase()} (${(roleProb * 100).toFixed(1)}% pro role fit)`
      );
    }
  }
  offRoleLogit = Math.max(-1.25, offRoleLogit);

  // Extreme structural breakdown guard (ZERO trigger on normal pro drafts; catches 5-AD / 0-Tank / 0-Engage troll comps!)
  let extremeCompLogit = 0;
  if (n >= 4) {
    if (comp.ad >= 4.0 && comp.apRaw === 0) extremeCompLogit -= comp.adRaw + comp.mixRaw >= 5 ? 0.34 : 0.24;
    if (comp.ap >= 4.0 && comp.adRaw === 0) extremeCompLogit -= comp.apRaw + comp.mixRaw >= 5 ? 0.34 : 0.24;
    if (comp.front === 0) extremeCompLogit -= 0.28;
    else if (comp.front === 1) extremeCompLogit -= 0.1;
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
  let midJungleLabel =
    locale === "tr" ? "Orta + Orman kilidi bekleniyor" : "Awaiting Mid + Jungle lock";
  if (ourJgl && ourMid) {
    const jc = model.champions[ourJgl];
    const mc = model.champions[ourMid];
    const pairPrio = (jc?.early_prio ?? 1) + (mc?.early_prio ?? 1);
    if (pairPrio >= 5) {
      midJungleLabel =
        locale === "tr"
          ? `${ourJgl} + ${ourMid}: Yüksek 2v2 Nehir Önceliği (8:00 Voidgrubs hazır)`
          : `${ourJgl} + ${ourMid}: High 2v2 River Priority (8:00 Voidgrubs ready)`;
    } else if ((jc?.early_prio ?? 1) >= 3 && (mc?.early_prio ?? 1) <= 1) {
      midJungleLabel =
        locale === "tr"
          ? `${ourJgl} + ${ourMid}: Tempo Uyumsuzluğu (Agresif ormancı, düşük öncelikli orta)`
          : `${ourJgl} + ${ourMid}: Tempo Mismatch (Proactive jungler with low-prio mid)`;
      ourComp.warnings.push(
        locale === "tr"
          ? "Orta–Orman Tempo Uyumsuzluğu: agresif ormancıya orta koridor itme desteği eksik"
          : "Mid–Jungle Tempo Mismatch: proactive jungler lacks mid wave shove"
      );
    } else {
      midJungleLabel =
        locale === "tr"
          ? `${ourJgl} + ${ourMid}: Kontrollü / Ölçeklenen 2v2 Tempo`
          : `${ourJgl} + ${ourMid}: Controlled / Scaling 2v2 Tempo`;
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
    locale,
    isBanContext = false,
  } = params;

  const isTr = locale === "tr";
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
        label: isTr
          ? `${player} ${games}m · %${Math.round(rawWr * 100)} WR (Düşük WR)`
          : `${player} ${games}g · ${Math.round(rawWr * 100)}% WR (Low WR)`,
      };
    } else if (games >= 3 && patchPresence < 0.06) {
      badge = {
        status: "off_meta_comfort",
        label: isTr
          ? `${player} ${games}m · Eski Yama (<%6)`
          : `${player} ${games}g · Off-Meta (<6%)`,
      };
    } else if (games >= 3 && rawWr >= 0.5) {
      badge = {
        status: "proven_comfort",
        label: isTr
          ? `${player} ${games}m · %${Math.round(rawWr * 100)} WR`
          : `${player} ${games}g · ${Math.round(rawWr * 100)}% WR`,
      };
    } else if (games >= 2 && (roleProbs[targetRole] ?? 0) < 0.15 && rawWr >= 0.5) {
      badge = {
        status: "proven_comfort",
        label: isTr
          ? `${player} ${games}m · Cep (%${Math.round(rawWr * 100)})`
          : `${player} ${games}g · Pocket (${Math.round(rawWr * 100)}%)`,
      };
    } else if (games === 0 && !isBanContext) {
      badge = {
        status: "meta_reach",
        label: isTr ? `${player} 0m · Meta Riski` : `0g ${player} · Meta Reach`,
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

/**
 * EXACT BIT-FOR-BIT BACKTEST-PARITY Slot Recommender (51.98% 2026 Holdout / 55.09% 2025-H2 Top-5!).
 * Executes the exact same mathematical log-linear scoring & full-pool softmax as Python
 * `OnlineDraftHistory.score_candidates_raw` (`max_abs_diff < 1e-3` verified in vitest!).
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
    unavailable,
    comfortSlider,
    model,
    limit = 5,
    locale = "en",
  } = params;

  const pw = model.policy_weights;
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
  const frontPicked = actingPicks.reduce((acc, c) => acc + (model.champions[c]?.frontline ?? 0), 0);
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

      const roleTerm = pw.pick_role_log_w * Math.log(Math.max(0.015, roleFit));
      const metaTerm =
        metaScale *
        (pw.pick_meta_pick_w * cm.patch_pick_rate + pw.pick_meta_pres_w * cm.patch_presence);
      const ourA = ourMaps.aff.get(cn) ?? 0;
      const ourH = ourMaps.hot.get(cn) ?? 0;
      const comfortTerm =
        comfortScale * (pw.pick_comfort_w * ourA + pw.pick_hot_w * ourH);

      const p1Hab = actHabits?.p1_picks?.[cn] ?? 0;
      const allHab = actHabits?.all_picks?.[cn] ?? 0;
      const habitTerm = pw.pick_team_p1_habit_w * p1Hab + pw.pick_team_all_habit_w * allHab;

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
          reasons.push(
            locale === "tr"
              ? `${roleEval.player} sık oynadı ama düşük WR (${roleEval.games}m, %${wrPct} WR)`
              : `${roleEval.player} volume pick, low WR (${roleEval.games}g, ${wrPct}% WR)`
          );
        } else {
          reasons.push(
            locale === "tr"
              ? `${roleEval.player} kanıtlı konfor (${roleEval.games}m, %${wrPct} WR)`
              : `${roleEval.player} proven comfort (${roleEval.games}g, ${wrPct}% WR)`
          );
        }
      } else if (roleEval.player && roleEval.games === 0) {
        tags.push(locale === "tr" ? `${roleEval.player} 0m · Meta` : `0g ${roleEval.player} · Meta`);
      }
      if (roleEval.hot) {
        tags.push(locale === "tr" ? "Sıcak Form" : "Hot Form");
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
          reasons.push(
            locale === "tr"
              ? `${ally} ile 2v2 sinerji (${sp.games}m, ${sp.lift.toFixed(1)}x)`
              : `pairs with ${ally} (${sp.games}g, ${sp.lift.toFixed(1)}x lift)`
          );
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
        if (lc && (lc.elo_edge > 0.02 || (lc.avg_gd14 ?? 0) >= 250)) {
          tags.push(
            locale === "tr"
              ? `${oppSameRole.champion} Counter`
              : `Counters ${oppSameRole.champion}`
          );
          const gdNote =
            lc.avg_gd14 !== null
              ? `, ${lc.avg_gd14 >= 0 ? "+" : ""}${lc.avg_gd14} GD@14`
              : "";
          reasons.push(
            locale === "tr"
              ? `${oppSameRole.champion} karşısında +${(lc.elo_edge * 100).toFixed(1)}% Elo farkı${gdNote} (${lc.games}m)`
              : `+${(lc.elo_edge * 100).toFixed(1)}% Elo edge vs ${oppSameRole.champion}${gdNote} (${lc.games}g)`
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

      // Fearless Burn / Deny Value
      const oppFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * oppOpen[r], 0);
      const oppA = oppMaps.aff.get(cn) ?? 0;
      const burnTerm = pw.pick_burn_w * oppA * oppFit;
      const oppOwner = oppMaps.owner.get(cn);
      if (oppOwner && oppOwner.games >= 4 && oppOwner.wr >= 0.58 && (oppOpen[oppOwner.role] ?? 0) >= 0.5) {
        tags.push(
          locale === "tr" ? `${oppOwner.player} Havuzunu Yakar` : `Burns ${oppOwner.player}`
        );
      }

      // Phase-2 Composition Structural Repair
      let compTerm = 0;
      if (actingPicks.length >= 3) {
        if (adPicked >= 3 && cm.damage === "AP") {
          compTerm += pw.pick_comp_dmg_w;
          tags.push(locale === "tr" ? "AP Dengesi" : "Fixes AP Gap");
        } else if (apPicked >= 3 && cm.damage === "AD") {
          compTerm += pw.pick_comp_dmg_w;
          tags.push(locale === "tr" ? "AD Dengesi" : "Fixes AD Gap");
        }
        if (frontPicked <= 2 && cm.frontline >= 2) {
          compTerm += pw.pick_comp_front_w;
          tags.push(locale === "tr" ? "Ön Cephe" : "Adds Frontline");
        }
      }

      // Honest Blind-Pick Safety Tag / Warning (Phase 1 when lane opponent not shown)
      let volatileWarning: string | undefined;
      if (slot.phase === 1 && !oppSameRole) {
        if (cm.blind_safety >= 0.72) {
          tags.push(locale === "tr" ? "Güvenli Kör" : "Safe Blind");
        } else if (cm.blind_safety < 0.48) {
          volatileWarning =
            locale === "tr"
              ? `${slot.label} için riskli kör seçim (Güvenlik ${Math.round(cm.blind_safety * 100)}%) — counter riski`
              : `Volatile blind in ${slot.label} (Safety ${Math.round(cm.blind_safety * 100)}%) — vulnerable to counter`;
        }
      }

      if (reasons.length === 0) {
        reasons.push(
          locale === "tr"
            ? `${roleLabel(targetRole, locale)} için %${Math.round(cm.patch_presence * 100)} Tier-1 yama varlığı`
            : `${Math.round(cm.patch_presence * 100)}% Tier-1 patch presence for ${targetRole.toUpperCase()}`
        );
      }

      // When coach actively moves Meta<->Comfort slider away from 50, also modulate by WR-quality & role-scoped fit
      // (while keeping slider=50 100% bit-for-bit identical to Python walk-forward backtest!).
      let sliderQualityAdj = 0;
      if (isCustomSlider) {
        const tilt = (comfortSlider - 50) / 50; // -1 (Pure Meta) .. +1 (Pure Comfort)
        if (tilt > 0) {
          // Leaning Comfort: boost winning role-scoped comfort, penalize 0g Meta Reach & losing comfort traps!
          sliderQualityAdj =
            tilt * (roleEval.qualityComfort * 1.45 + (roleEval.isMetaReach ? -0.65 : 0));
        } else {
          // Leaning Meta: dampen dead-patch off-meta comfort (<5% presence)
          sliderQualityAdj = Math.abs(tilt) * roleEval.stalePatchPenalty;
        }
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

      const pickFactors = [
        { label: locale === "tr" ? "Meta" : "Meta", value: metaTerm },
        { label: locale === "tr" ? "Konfor" : "Comfort", value: comfortTerm + sliderQualityAdj },
        { label: locale === "tr" ? "Takım Alışk." : "Team Habit", value: habitTerm },
        { label: locale === "tr" ? "2v2 Sinerji" : "2v2 Synergy", value: synTerm },
        { label: locale === "tr" ? "Counter" : "Counter", value: ctrTerm },
        { label: locale === "tr" ? "Setup Ban" : "Setup Tell", value: setupTerm },
        { label: locale === "tr" ? "Fearless Yak" : "Burn Opp", value: burnTerm },
        { label: locale === "tr" ? "Komp Denge" : "Comp Fix", value: compTerm },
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
            ? pw.ban1_series_repeat_w
            : pw.ban2_series_repeat_w
          : 0;
      if (repeatBonus > 0) {
        tags.push(locale === "tr" ? "Seri Ban Devamı" : "Series Repeat Ban");
      }

      let totalLogit = 0;
      let banFactors: Array<{ label: string; value: number }> = [];
      if (slot.phase === 1) {
        const roleTerm = pw.ban1_role_log_w * Math.log(Math.max(0.15, oppFit));
        const metaTerm =
          metaScale *
          (pw.ban1_meta_ban_w * cm.patch_ban_rate +
            pw.ban1_meta_pres_w * cm.patch_presence +
            (actingIsFpBan ? 0 : (pw.ban1_sp_fp1_op_w ?? 0) * (cm.patch_fp1_rate ?? 0)));
        const targetTerm =
          comfortScale * (pw.ban1_target_w * oppA + pw.ban1_target_hot_w * oppH);
        const coachHab = actHabits?.p1_bans?.[cn] ?? 0;
        const respOpp = oppHabits?.bans_against?.[cn] ?? 0;

        let selfPen = 0;
        if (actingIsFpBan && ourA >= 0.05 && ourA >= oppA * 0.85) {
          selfPen = -pw.ban1_fp_self_protect_w * ourA;
        }

        const coachTerm = pw.ban1_coach_hab_w * coachHab;
        const respTerm = pw.ban1_respect_opp_w * respOpp;
        totalLogit =
          roleTerm +
          metaTerm +
          targetTerm +
          coachTerm +
          respTerm +
          selfPen +
          repeatBonus;

        banFactors = [
          { label: locale === "tr" ? "Meta OP" : "Meta OP", value: metaTerm },
          { label: locale === "tr" ? "Hedef Havuz" : "Target Pool", value: targetTerm },
          { label: locale === "tr" ? "Koç Alışk." : "Coach Habit", value: coachTerm },
          { label: locale === "tr" ? "Rakip Saygı" : "Respect Opp", value: respTerm },
          { label: locale === "tr" ? "FP1 Koruma" : "FP1 Protect", value: selfPen },
          { label: locale === "tr" ? "Seri Tekrar" : "Series Repeat", value: repeatBonus },
        ]
          .filter((f) => Math.abs(f.value) >= 0.08)
          .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
          .slice(0, 4)
          .map((f) => ({ label: f.label, value: Number(f.value.toFixed(2)) }));

        if (!actingIsFpBan && (cm.patch_fp1_rate ?? 0) >= 0.08) {
          tags.push(locale === "tr" ? "FP1 OP Engeli" : "Denies FP1 OP");
        }
      } else {
        const roleTerm = pw.ban2_role_log_w * Math.log(Math.max(0.015, oppFit));
        const metaTerm =
          metaScale * (pw.ban2_meta_pick_w * cm.patch_pick_rate + pw.ban2_meta_ban_w * cm.patch_ban_rate);
        const targetTerm =
          comfortScale * (pw.ban2_target_w * oppA + pw.ban2_target_hot_w * oppH);
        const coachP2Hab = actHabits?.p2_bans?.[cn] ?? 0;

        let duoBlock = 0;
        for (const enLocked of oppPicks) {
          const key = cn < enLocked ? `${cn}|${enLocked}` : `${enLocked}|${cn}`;
          const ll = synLifts[key] ?? 0;
          if (ll > 0) {
            duoBlock += pw.ban2_duo_block_w * Math.min(1.6, ll);
          }
          const sp = synLookup.get(`${cn}|${enLocked}`);
          if (sp && sp.lift >= 1.5) {
            tags.push(locale === "tr" ? `${enLocked} İkilisini Bozar` : `Breaks ${enLocked} Duo`);
            reasons.push(
              locale === "tr"
                ? `${enLocked}+${cn} kombosunu kapatır (${sp.lift.toFixed(1)}x)`
                : `blocks ${enLocked}+${cn} duo (${sp.lift.toFixed(1)}x lift)`
            );
          }
        }

        const coachP2Term = pw.ban2_coach_hab_w * coachP2Hab;
        totalLogit =
          roleTerm +
          metaTerm +
          targetTerm +
          coachP2Term +
          duoBlock +
          repeatBonus;

        banFactors = [
          { label: locale === "tr" ? "Meta OP" : "Meta OP", value: metaTerm },
          { label: locale === "tr" ? "P2 Sıkıştır" : "P2 Target", value: targetTerm },
          { label: locale === "tr" ? "İkili Engel" : "Duo Block", value: duoBlock },
          { label: locale === "tr" ? "Koç P2" : "Coach P2", value: coachP2Term },
          { label: locale === "tr" ? "Seri Tekrar" : "Series Repeat", value: repeatBonus },
        ]
          .filter((f) => Math.abs(f.value) >= 0.08)
          .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
          .slice(0, 4)
          .map((f) => ({ label: f.label, value: Number(f.value.toFixed(2)) }));

        const oppPl = (oppLineup ?? oppTeam?.active_lineup)?.[targetOppRole];
        if (oppPl && oppOpen[targetOppRole] >= 0.55) {
          const remComfort = oppPl.pool.filter((p) => p.games >= 3 && !unavailable.has(p.champion)).length;
          if (remComfort <= 3 && oppOwner && oppOwner.games >= 2) {
            tags.push(
              locale === "tr"
                ? `${oppPl.player_name} Sıkıştırma (${remComfort} kaldı)`
                : `Pinches ${oppPl.player_name} (${remComfort} left)`
            );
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
          locale === "tr"
            ? `${oppRoleEval.player} (${roleLabel(targetOppRole, locale)}) havuzunu kapatır (${oppRoleEval.games}m, %${wrPct} WR)`
            : `denies ${oppRoleEval.player}'s ${targetOppRole.toUpperCase()} (${oppRoleEval.games}g, ${wrPct}% WR)`
        );
      }
      if (oppRoleEval.hot) {
        tags.push(locale === "tr" ? "Sıcak Form Engeli" : "Hot-Form Deny");
      }
      if (reasons.length === 0) {
        reasons.push(
          locale === "tr"
            ? `Yüksek Tier-1 yama önceliği (%${Math.round(cm.patch_presence * 100)} varlık, %${Math.round(cm.patch_ban_rate * 100)} ban)`
            : `High Tier-1 patch priority (${Math.round(cm.patch_presence * 100)}% presence, ${Math.round(cm.patch_ban_rate * 100)}% ban)`
        );
        tags.push(locale === "tr" ? "Yama OP" : "Patch OP");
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

  rawItems.sort((a, b) => b.rawLogit - a.rawLogit);
  const maxL = rawItems[0]?.rawLogit ?? 0;
  const exps = rawItems.map((x) => Math.exp(Math.max(-30, x.rawLogit - maxL)));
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
}

/**
 * Live-UI display protection layer for the user's own ban turns (keeps `recommendSlotActions`
 * 100% bit-for-bit identical for Python===TS parity & walk-forward backtests!).
 * Demotes our own active starters' protected picks (`protect_our_picks`) and proven comfort picks
 * (`>=3g` and `>=50% WR`) below clean opponent-threat bans and labels them with an explicit warning.
 */
export function applyCoachBanDisplayGuard(params: {
  suggestions: ActionSuggestion[];
  ourTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  locale: Locale;
  limit?: number;
}): CoachGuardedSuggestion[] {
  const { suggestions, ourTeam, ourLineup, locale, limit = 6 } = params;
  const isTr = locale === "tr";
  const starterNames = new Set(Object.values(ourLineup).map((p) => p.player_name));

  const ownWarningByChamp = new Map<string, string>();

  // 1. Protect Our Picks (matches Prep Brief "PROTECT" item!)
  for (const p of ourTeam.protect_our_picks) {
    if (!starterNames.has(p.player_name)) continue;
    const pct = Math.round(p.ban_against_rate * 100);
    ownWarningByChamp.set(
      p.champion,
      isTr
        ? `⚠ Kendi havuzun — koru: ${p.player_name} ${p.champion} (%${pct} hedef ban)`
        : `⚠ Own pool — protect: ${p.player_name} ${p.champion} (${pct}% banned vs us)`
    );
  }

  // 2. Proven starter comfort picks (>=3g & >=50% WR)
  for (const pl of Object.values(ourLineup)) {
    for (const entry of pl?.pool ?? []) {
      if (entry.games >= 3 && entry.raw_wr >= 0.5 && !ownWarningByChamp.has(entry.champion)) {
        const wrPct = Math.round(entry.raw_wr * 100);
        ownWarningByChamp.set(
          entry.champion,
          isTr
            ? `⚠ Kendi konforun — koru: ${pl.player_name} ${entry.games}m %${wrPct}`
            : `⚠ Own comfort — protect: ${pl.player_name} ${entry.games}g ${wrPct}%`
        );
      }
    }
  }

  const cleanCalls: CoachGuardedSuggestion[] = [];
  const demotedOwnCalls: CoachGuardedSuggestion[] = [];

  for (const rec of suggestions) {
    const ownWarning = ownWarningByChamp.get(rec.champion);
    if (ownWarning) {
      demotedOwnCalls.push({
        ...rec,
        safeToBan: false,
        ownComfortWarning: ownWarning,
      });
    } else {
      cleanCalls.push(rec);
    }
  }

  return [...cleanCalls, ...demotedOwnCalls].slice(0, limit);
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
 * HONEST Empirical 2026 First Selection Brief (ZERO fabricated `+4.82%` math!).
 * Surfaces real 2026 GRID side/order win rates, team splits, open S-tier OPs, and Fearless pinches.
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
    oppLineup,
    burnedFearless,
    model,
    empirical2026,
    locale = "en",
  } = params;

  const blueWr2026 = empirical2026?.blue.wr ?? 0.5473;
  const redWr2026 = empirical2026?.red.wr ?? 0.4527;
  const fpWr2026 = empirical2026?.fp.wr ?? 0.5135;
  const spWr2026 = empirical2026?.sp.wr ?? 0.4865;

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
        pinchedEnemyNote =
          locale === "tr"
            ? `${pl.player_name} (${roleLabel(r, locale)}) sadece ${remComfort} açık konfor şampiyonuna düştü`
            : `${pl.player_name} (${r.toUpperCase()}) is down to ${remComfort} unburned comfort pick(s)`;
      }
    }
  }

  const oppRetainRate = oppTeam?.coach_dna.first_selection_2026.retained_first_pick_rate;
  const oppRetainStr =
    oppRetainRate !== null && oppRetainRate !== undefined
      ? locale === "tr"
        ? `${oppTeam?.team_name} mağlubiyet sonrası %${Math.round(oppRetainRate * 100)} 1. Seçim alıyor`
        : `${oppTeam?.team_name} takes FP1 ${Math.round(oppRetainRate * 100)}% post-loss`
      : locale === "tr"
        ? `2026 genelinde 1. Seçim WR: %${(fpWr2026 * 100).toFixed(1)}`
        : `2026 league-wide FP1 WR: ${(fpWr2026 * 100).toFixed(1)}%`;

  // Transparent decision rule rooted directly in 2026 GRID evidence:
  // Blue map holds +9.5pp empirical edge in 2026; prefer SP5 counter in G3-5 when enemy solo lane is pinched,
  // or FP1 when 5+ S-tier OPs are still open and our FP WR clearly exceeds our SP WR.
  let recommendedChoice: FirstSelectionRecommendation["recommendedChoice"] = "blue_map";
  if (gameNumber >= 3 && pinchedCount >= 1) {
    recommendedChoice = "second_pick_counter";
  } else if (openPatchOps >= 5 && (ourFp?.wr ?? 0.5) - (ourSp?.wr ?? 0.5) >= 0.08) {
    recommendedChoice = "first_pick";
  }

  const options: FirstSelectionRecommendation["options"] = [
    {
      id: "blue_map",
      label: locale === "tr" ? "Mavi Taraf Harita Geometrisi" : "Claim Blue Map Side",
      empiricalStat:
        locale === "tr"
          ? `2026: %${(blueWr2026 * 100).toFixed(1)} Mavi (${ourBlue ? `Takım: ${ourBlue.wins}-${ourBlue.games - ourBlue.wins}` : "n=444"})`
          : `2026: ${(blueWr2026 * 100).toFixed(1)}% Blue (${ourBlue ? `Team: ${ourBlue.wins}-${ourBlue.games - ourBlue.wins}` : "n=444"})`,
      note:
        locale === "tr"
          ? `2026'da Mavi taraf +${((blueWr2026 - redWr2026) * 100).toFixed(1)} puan harita avantajına sahip (${ourRed ? `Kırmızı kaydımız: ${ourRed.wins}-${ourRed.games - ourRed.wins}` : ""}).`
          : `Blue side carries a +${((blueWr2026 - redWr2026) * 100).toFixed(1)}pp empirical 2026 edge (${ourRed ? `our Red record: ${ourRed.wins}-${ourRed.games - ourRed.wins}` : ""}).`,
    },
    {
      id: "first_pick",
      label: locale === "tr" ? "1. Seçim Önceliği (FP1)" : "Claim 1st Pick Priority (FP1)",
      empiricalStat:
        locale === "tr"
          ? `2026: %${(fpWr2026 * 100).toFixed(1)} FP · ${openPatchOps} OP açık`
          : `2026: ${(fpWr2026 * 100).toFixed(1)}% FP · ${openPatchOps} OPs open`,
      note: `${openPatchOps} ${locale === "tr" ? "S-tier yama OP'u hâlâ açık" : "S-tier patch OPs still unburned"} · ${oppRetainStr}.`,
    },
    {
      id: "second_pick_counter",
      label: locale === "tr" ? "2. Seçim (SP5 Son Counter)" : "Claim 2nd Pick (SP5 Final Counter)",
      empiricalStat:
        locale === "tr"
          ? `2026: %${(spWr2026 * 100).toFixed(1)} SP (${ourSp ? `Takım: ${ourSp.wins}-${ourSp.games - ourSp.wins}` : ""})`
          : `2026: ${(spWr2026 * 100).toFixed(1)}% SP (${ourSp ? `Team: ${ourSp.wins}-${ourSp.games - ourSp.wins}` : ""})`,
      note:
        pinchedEnemyNote ??
        (locale === "tr"
          ? "2. Faz açılış banı + SP5 son koridor counter'ı verir (Fearless Maç 3–5'te en değerli)."
          : "Grants Phase-2 opening ban + SP5 final counter-pick (highest leverage in Fearless Games 3–5)."),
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

/**
 * Draft-Conditioned Early Macro Plan Read (2026 Season 16 Timers: 0:55 camps / 2:55 Scuttle / 8:00 Voidgrubs!).
 */
export function computeLiveMacroPlanRead(params: {
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourPicks: string[];
  oppPicks: string[];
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

  const oppJungler = oppResolved.find((r) => r.primaryRole === "jungle" && r.confidence >= 0.55)?.champion;
  const baseTopStart = oppTeam?.macro.jungle_start_top.rate ?? 0.5;
  const baseGrubs = oppTeam?.macro.first_grubs.rate ?? 0.5;
  const baseDrake = oppTeam?.macro.first_dragon.rate ?? 0.5;
  const gankShares = oppTeam?.macro.first_gank_shares ?? { top: 0.33, mid: 0.33, bot: 0.34 };
  const plateShares = oppTeam?.macro.plate_shares_0_14m ?? { top: 0.33, mid: 0.33, bot: 0.34 };

  const jRead = oppJungler ? oppTeam?.macro.jungler_plan_reads?.[oppJungler] : undefined;
  const startTopProb = jRead ? jRead.start_top_prob : baseTopStart;
  const grubsProb = jRead ? jRead.first_grubs_prob : baseGrubs;
  const drakeProb = jRead ? jRead.first_dragon_prob : baseDrake;
  const fallbackGank = ([...(["top", "mid", "bot"] as const)]).sort((a, b) => gankShares[b] - gankShares[a])[0];
  const primaryGank = jRead?.primary_gank_lane ?? (oppTeam && oppTeam.macro.first_gank_n >= 2 ? fallbackGank : null);

  const strongPlateLane = ([...(["top", "mid", "bot"] as const)]).sort(
    (a, b) => plateShares[b] - plateShares[a]
  )[0];

  const ourMid = ourResolved.find((r) => r.primaryRole === "mid")?.champion;
  const ourJgl = ourResolved.find((r) => r.primaryRole === "jungle")?.champion;
  const hasFullMidJgl = Boolean(ourMid && ourJgl);
  const our2v2Prio = hasFullMidJgl
    ? (model.champions[ourMid!]?.early_prio ?? 2) + (model.champions[ourJgl!]?.early_prio ?? 2)
    : 0;

  const gankLabel = primaryGank
    ? roleLabel(primaryGank, locale)
    : locale === "tr"
      ? "yetersiz örneklem"
      : "low sample";

  const bullets: string[] =
    locale === "tr"
      ? [
          oppJungler && jRead
            ? `Ormancı Kilidi (${oppJungler}, n=${jRead.games}): %${Math.round(startTopProb * 100)} üst başlangıç (0:55 kamp) → ilk gank hedefi ${gankLabel}.`
            : `Takım Tabanı (${oppTeam?.team_name ?? "Rakip"}): %${Math.round(startTopProb * 100)} üst orman başlangıcı → en sık ilk gank ${gankLabel}.`,
          !hasFullMidJgl
            ? `8:00 Hedef Planı: Orta–Orman 2v2 kilidi bekleniyor — rakip Voidgrubs %${Math.round(grubsProb * 100)} vs İlk Ejder %${Math.round(drakeProb * 100)}.`
            : our2v2Prio >= 5
              ? `8:00 Voidgrubs Planı: Orta–Orman 2v2 önceliğimiz güçlü (${our2v2Prio}/6) — ilk Voidgrubs'a baskı kur (rakip %${Math.round(grubsProb * 100)}).`
              : `8:00 Hedef Planı: Rakip Voidgrubs %${Math.round(grubsProb * 100)} vs İlk Ejder %${Math.round(drakeProb * 100)} — orta dalga geç kalırsa çapraz İlk Ejder takasla.`,
          `0–14dk Dış Kule Plakaları: Rakip dış plakaların %${Math.round(plateShares[strongPlateLane] * 100)} kadarını ${roleLabel(strongPlateLane, locale)} koridorunda topluyor.`,
        ]
      : [
          oppJungler && jRead
            ? `Jungler Lock (${oppJungler}, n=${jRead.games}): ${Math.round(startTopProb * 100)}% Top-quad start (0:55 camps) → primary first gank ${gankLabel}.`
            : `Team Baseline (${oppTeam?.team_name ?? "Opponent"}): ${Math.round(startTopProb * 100)}% Top-quad start → primary first gank ${gankLabel}.`,
          !hasFullMidJgl
            ? `8:00 Objective Call: Awaiting full Mid–Jungle lock — opponent takes Voidgrubs ${Math.round(grubsProb * 100)}% vs First Dragon ${Math.round(drakeProb * 100)}%.`
            : our2v2Prio >= 5
              ? `8:00 Voidgrubs Call: Our Mid–Jungle holds 2v2 prio (${our2v2Prio}/6) — contest single-spawn Voidgrubs (opponent takes ${Math.round(grubsProb * 100)}%).`
              : `8:00 Objective Call: Opponent takes Voidgrubs ${Math.round(grubsProb * 100)}% vs First Dragon ${Math.round(drakeProb * 100)}% — trade cross-map Dragon if mid pushes late.`,
          `0–14m Outer Plates: Opponent funnels ${Math.round(plateShares[strongPlateLane] * 100)}% of outer plates into ${strongPlateLane.toUpperCase()} (avg GD@14: ${oppTeam?.macro.avg_gd14 !== null && oppTeam?.macro.avg_gd14 !== undefined ? `${oppTeam.macro.avg_gd14 >= 0 ? "+" : ""}${oppTeam.macro.avg_gd14}g` : "n/a"}).`,
        ];

  return {
    conditionedOnJungler: oppJungler && jRead ? oppJungler : null,
    junglerSampleN: jRead?.games ?? oppTeam?.macro.games ?? 0,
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

/**
 * Auto-fill a legal, ban-risk-aware, role-verified, damage-balanced 5-Game Hard Fearless series blueprint!
 * Never assigns off-role filler picks (`role_probs[role] < 0.35`); leaves the cell open for the linter if exhausted.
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
  const oppP1Bans = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {} : {};
  const ourProtectMap = new Map(
    (ourTeam?.protect_our_picks ?? []).map((p) => [p.champion, p.ban_against_rate])
  );
  const isHighBanRisk = (ch: string) =>
    (oppP1Bans[ch] ?? 0) >= 0.14 || (ourProtectMap.get(ch) ?? 0) >= 0.24;

  const allByRole: Record<Role, string[]> = { top: [], jungle: [], mid: [], bot: [], support: [] };
  for (const r of ROLES) {
    const activeMeta = Object.values(model.champions)
      .filter((c) => (c.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN && c.patch_presence >= 0.04)
      .sort((a, b) => b.patch_presence + b.patch_pick_rate - (a.patch_presence + a.patch_pick_rate))
      .map((c) => c.name);
    const deepFallback = Object.values(model.champions)
      .filter((c) => (c.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN && c.patch_presence < 0.04)
      .sort((a, b) => b.patch_presence + b.patch_pick_rate - (a.patch_presence + a.patch_pick_rate))
      .map((c) => c.name);
    allByRole[r] = [...activeMeta, ...deepFallback];
  }

  const pickOrderedCandidates = (
    team: TeamDossier | undefined,
    lineup: Record<Role, PlayerProfile> | undefined,
    r: Role,
    avoidRisk: boolean
  ): string[] => {
    const pool = (lineup?.[r]?.pool ?? team?.active_lineup[r]?.pool ?? [])
      .filter(
        (p) =>
          (model.champions[p.champion]?.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
          (p.games >= 3 && p.raw_wr >= 0.5)
      )
      .map((p) => p.champion);
    const merged = [...pool];
    for (const c of allByRole[r]) {
      if (!merged.includes(c)) merged.push(c);
    }
    if (!avoidRisk) return merged;
    // Prefer low-ban-risk comfort/meta picks first, keep high-risk as fallback
    const safe = merged.filter((c) => !isHighBanRisk(c));
    const risky = merged.filter((c) => isHighBanRisk(c));
    return [...safe, ...risky];
  };

  const plans: Bo5GamePlan[] = ([1, 2, 3, 4, 5] as const).map((gn) => ({
    gameNumber: gn,
    ourPicks: {},
    oppExpected: {},
    notes: "",
  }));

  const ourGameOrder = strategy === "comfort_first" ? [0, 1, 2, 3, 4] : [3, 4, 0, 1, 2];
  const oppGameOrder = [0, 1, 2, 3, 4];

  // Fill opponent expected picks chronologically (pro opponents spend comfort early in G1–G3!)
  for (const gi of oppGameOrder) {
    for (const r of ROLES) {
      const oppCands = pickOrderedCandidates(oppTeam, oppLineupOverride, r, false);
      const chosenOpp = oppCands.find((c) => !usedGlobal.has(c));
      if (chosenOpp) {
        plans[gi].oppExpected[r] = chosenOpp;
        usedGlobal.add(chosenOpp);
      }
    }
  }

  // Fill our blueprint respecting chosen strategy (Comfort First vs Save Comfort for G4–5)
  for (const gi of ourGameOrder) {
    let adCount = 0;
    let apCount = 0;
    for (const r of ROLES) {
      const ourCands = pickOrderedCandidates(ourTeam, ourLineupOverride, r, true);
      const chosenOur =
        ourCands.find((c) => {
          if (usedGlobal.has(c)) return false;
          const dmg = model.champions[c]?.damage;
          if (adCount >= 3 && dmg === "AD") return false;
          if (apCount >= 3 && dmg === "AP") return false;
          return true;
        }) ?? ourCands.find((c) => !usedGlobal.has(c));
      if (chosenOur) {
        plans[gi].ourPicks[r] = chosenOur;
        usedGlobal.add(chosenOur);
        const dmg = model.champions[chosenOur]?.damage;
        if (dmg === "AD") adCount++;
        else if (dmg === "AP") apCount++;
      }
    }
  }

  return plans;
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
 * damage skew, and shallow pool warnings, offering 1-click safe unburned swaps!
 */
export function lintBo5Series(
  plans: Bo5GamePlan[],
  ourTeam: TeamDossier | undefined,
  oppTeam: TeamDossier | undefined,
  model: DraftModelBundle,
  locale: Locale = "en",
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

  const oppP1BansAll = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {} : {};
  const ourProtectAll = new Map(
    (ourTeam?.protect_our_picks ?? []).map((p) => [p.champion, p.ban_against_rate])
  );

  const findSafeSwap = (r: Role, avoidSet: Set<string>): string | undefined => {
    const isSafe = (ch: string) =>
      !avoidSet.has(ch) && (oppP1BansAll[ch] ?? 0) < 0.14 && (ourProtectAll.get(ch) ?? 0) < 0.24;
    const pool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
    for (const pe of pool) {
      if (isSafe(pe.champion)) return pe.champion;
    }
    const metaFallback = Object.values(model.champions)
      .filter((c) => (c.role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN && isSafe(c.name))
      .sort((a, b) => b.patch_pick_rate - a.patch_pick_rate)[0];
    return metaFallback?.name;
  };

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
            title:
              locale === "tr"
                ? `M${gp.gameNumber} Fearless Çakışması: ${ch}`
                : `G${gp.gameNumber} Fearless Conflict: ${ch}`,
            detail:
              locale === "tr"
                ? `${ch} zaten Maç ${prev.game} içinde kullanılmış — Hard Fearless kurallarına göre Maç ${gp.gameNumber}'te kilitli.`
                : `${ch} was already locked in Game ${prev.game} — permanently burned for Game ${gp.gameNumber} under Hard Fearless.`,
            suggestedSwap: side === "our" ? findSafeSwap(r, allPlanned) : undefined,
          });
        } else {
          firstSeen.set(ch, { game: gp.gameNumber, side });
        }
      }
    }
  }

  // 2. Opponent Phase-1 Ban Risk + Respect Ban Risk on our planned picks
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
      const oppBanRate = oppP1Bans[ch] ?? 0;
      const againstUs = ourProtectMap.get(ch) ?? 0;
      if (oppBanRate >= 0.14 || againstUs >= 0.24) {
        const swap = findSafeSwap(r, allPlanned);
        issues.push({
          id: `banrisk-${gp.gameNumber}-${r}-${ch}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: r,
          champion: ch,
          title:
            locale === "tr"
              ? `M${gp.gameNumber} Yüksek Ban Riski: ${ch} (${roleLabel(r, locale)})`
              : `G${gp.gameNumber} High Ban Risk: ${ch} (${r.toUpperCase()})`,
          detail:
            locale === "tr"
              ? `${oppTeam?.team_name ?? "Rakip"} 1. Faz ban oranı %${Math.round(oppBanRate * 100)} / bize karşı hedef ban %${Math.round(againstUs * 100)}.`
              : `${oppTeam?.team_name ?? "Opponent"} P1 ban rate ${Math.round(oppBanRate * 100)}% / banned vs us ${Math.round(againstUs * 100)}%.`,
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
            title:
              locale === "tr"
                ? `M${gp.gameNumber} Havuz Tükendi / Boş Slot (${roleLabel(r, locale)})`
                : `G${gp.gameNumber} Pool Exhausted / Open Slot (${r.toUpperCase()})`,
            detail:
              locale === "tr"
                ? `Bu koridor için rol uyumlu kalan meta/konfor şampiyonu atanmadı — manuel pocket seçim ekleyin.`
                : `No role-verified champion assigned for this lane — pick a manual pocket option.`,
          });
        }
      }
    }

    // 4. Damage Balance Check for full 5-champ planned games
    if (ourList.length === 5) {
      const adN = ourList.filter((c) => model.champions[c]?.damage === "AD").length;
      const apN = ourList.filter((c) => model.champions[c]?.damage === "AP").length;
      if (adN >= 4 || (apN >= 4 && adN === 0)) {
        issues.push({
          id: `dmg-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          title:
            locale === "tr"
              ? `M${gp.gameNumber} Tek Tip Hasar Profili (${adN >= 4 ? "4+ AD" : "4+ AP"})`
              : `G${gp.gameNumber} Skewed Damage Profile (${adN >= 4 ? "4+ AD" : "4+ AP"})`,
          detail:
            locale === "tr"
              ? "Rakip tek direnç (zırh/büyü direnci) yığarak bu kompozisyonu cezalandırabilir."
              : "Opponent can punish this planned lineup with single-resistance itemization.",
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

    const safeActs = obj.acts
      .slice(0, 20)
      .map((a: unknown) => (typeof a === "string" ? a.trim().slice(0, 64) : ""));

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
      : [];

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
  locale: Locale;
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
    locale,
  } = params;

  const isTr = locale === "tr";
  // Roster-aware role resolution (respects team-specific pocket/off-role picks, not meta-only!)
  const aiRoleState = resolveTeamRolesAndFlex(aiPicks, model, aiTeam, aiLineup, locale);
  const userRoleState = resolveTeamRolesAndFlex(userPicks, model, userTeam, userLineup, locale);
  const aiOpen = aiRoleState.openRoleProbs;
  const userOpen = userRoleState.openRoleProbs;
  const aiResolved = aiRoleState.resolvedPicks;
  const userResolved = userRoleState.resolvedPicks;

  // Real historical team habits & Coach DNA lean from the GRID corpus
  const aiHabits = model.team_habits?.[aiTeam.team_id];
  const userHabits = model.team_habits?.[userTeam.team_id];
  const coachComfortRate = aiTeam.coach_dna?.player_comfort_pick_rate ?? 0.5;
  const coachMetaRate = aiTeam.coach_dna?.patch_meta_pick_rate ?? 0.5;
  const coachComfortLean = Math.max(
    -0.25,
    Math.min(0.25, (coachComfortRate - coachMetaRate) * 0.55)
  );
  const dnaTilt = aiStrategy === "team_dna" ? coachComfortLean : 0;

  // Full 0.15x .. 1.85x Meta <-> Comfort scaling + Strategy calibration
  let aiComfortMul = Math.max(0.15, 0.15 + (comfortSlider / 100) * 1.7 + dnaTilt);
  let aiMetaMul = Math.max(0.15, 1.85 - (comfortSlider / 100) * 1.7 - dnaTilt);
  if (aiStrategy === "heavy_meta") {
    aiMetaMul *= 1.45;
    aiComfortMul *= 0.72;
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
          (p) => p.games >= 2 && !unavailable.has(p.champion)
        ).length;
        const bSurv = (userLineup[b]?.pool ?? []).filter(
          (p) => p.games >= 2 && !unavailable.has(p.champion)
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

  // Per-role Fearless pinch urgency on user's open roles (how few playable comfort/meta champs remain!)
  const userPinchUrgency: Record<Role, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 };
  for (const r of ROLES) {
    if (userOpen[r] < 0.45) continue;
    const pl = userLineup[r];
    const openComfort = (pl?.pool ?? []).filter((p) => p.games >= 2 && !unavailable.has(p.champion)).length;
    const openMeta = Object.values(model.champions).filter(
      (c) => !unavailable.has(c.name) && (c.role_probs[r] ?? 0) >= 0.35 && c.patch_presence >= 0.16
    ).length;
    if (openComfort <= 2 && openMeta <= 6) userPinchUrgency[r] = 1.0;
    else if (openComfort <= 3 || openMeta <= 5) userPinchUrgency[r] = 0.55;
  }

  // Helper: detect what champion `cand` is telegraphed by `userBans` (either empirical setup lift OR user banned `cand`'s counter!)
  const getSetupSignal = (cand: string, targetRole: Role): { score: number; byBan: string | null } => {
    let best = 0;
    let byBan: string | null = null;
    for (const ub of userBans) {
      let s = 0;
      const lift = setupLifts[`${ub}|${cand}`] ?? 0;
      if (lift > 0.15) s += lift * 1.15;
      // If user banned `ub` and `ub` historically counters `cand` in `targetRole`, user may be clearing the lane for `cand`!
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
    const labels: Record<ContextualAiCategory, [string, string]> = {
      combo_breaker: ["Combo Breaker", "Kombo Bozucu"],
      protect_pick: ["Protect Pick", "Seçim Koruması"],
      comp_defense: ["Comp Defense", "Komp Savunması"],
      setup_read: ["Ban Read", "Ban Okuma"],
      role_pinch: ["Role Pinch", "Rol Sıkıştırma"],
      target_denial: ["Roster Denial", "Kadro Hedefi"],
      scenario_focus: ["Scenario Focus", "Senaryo Hedefi"],
      team_habit: ["Team DNA", "Takım DNA'sı"],
      lane_counter: ["Lane Counter", "Koridor Counter"],
      duo_synergy: ["2v2 Synergy", "2v2 Sinerji"],
      comp_balance: ["Comp Fit", "Komp Dengesi"],
      safe_blind: ["Safe Blind", "Güvenli Kör"],
      meta_contest: ["Meta Priority", "Meta Önceliği"],
    };
    return isTr ? labels[cat][1] : labels[cat][0];
  };

  // ==================== 1. CONTEXT-DRIVEN AI BAN TURN ====================
  if (slot.type === "ban") {
    const aiActsNextPick = slot.seq === 5 || slot.seq === 6 || slot.seq === 15 || slot.seq === 16;
    const baseEdgeNow = computeEloDeconfoundedDraftEdge({
      ourTeam: aiTeam,
      oppTeam: userTeam,
      ourLineup: aiLineup,
      oppLineup: userLineup,
      ourMapSide: aiMapSide,
      ourIsFirstPick: aiIsFirstPick,
      gameNumber,
      ourPicks: aiPicks,
      oppPicks: userPicks,
      burnedFearless,
      comfortSlider,
      model,
      locale,
    }).netDraftEdgePct;

    type BanCand = {
      champion: string;
      role: Role;
      score: number;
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

      // A. Live 2v2 Combo Breaker (cuts missing half of a duo User ALREADY started!)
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
          compDefNote = isTr
            ? "kompumuzu bozan sert engage tehdidini keser"
            : "cuts hard-engage threat against our poke/backline";
        } else if (((aiArchCounts.dive ?? 0) >= 2 || aiComp.eng >= 5) && cm.peel >= 2) {
          compDefScore = 1.15 * cm.peel * 0.5;
          compDefNote = isTr
            ? "dive planımızı bozan anti-dive korumasını siler"
            : "removes anti-dive peel threatening our engage plan";
        } else if (aiComp.front >= 4 && (cm.scaling >= 2 || cm.damage === "MIX") && cm.patch_presence >= 0.15) {
          compDefScore = 0.85;
          compDefNote = isTr
            ? "ön cephemizi eriten geç oyun tehdidini kapatır"
            : "denies late-game front-to-back shredder";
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

      // F. Live Patch Meta Pressure (scaled by open-role relevance & Meta<->Comfort slider!)
      const metaThreat =
        aiMetaMul *
        (cm.patch_presence * 2.0 + cm.patch_ban_rate * 1.1 + Math.max(0, cm.elo_adj_edge) * 3.0) *
        (0.3 + 0.7 * userRoleFit);

      // F2. Team-Specific Historical Ban Habits (gives LYON, Gen.G, FlyQuest distinct real identities!)
      const rawAiBanHabit =
        slot.phase === 1
          ? (aiHabits?.p1_bans?.[cn] ?? 0) * 1.85 + (userHabits?.bans_against?.[cn] ?? 0) * 0.95
          : (aiHabits?.p2_bans?.[cn] ?? 0) * 1.4;
      const habitScale = aiStrategy === "team_dna" ? 1.0 : aiStrategy === "heavy_meta" ? 0.35 : 0.65;
      const teamHabitBanScore = Math.min(2.1, rawAiBanHabit * habitScale) * (0.4 + 0.6 * userRoleFit);

      // F3. Structured Scenario Target Focus (e.g. Coach testing "AI Pinches Our BOT / Weakest Role")
      let scenarioBanScore = 0;
      if (scenarioTargetRole) {
        const roleProb = cm.role_probs[scenarioTargetRole] ?? 0;
        const targetStarter = userLineup[scenarioTargetRole];
        const targetPoolHit = targetStarter?.pool?.find((p) => p.champion === cn);
        const fitsScenarioRole = roleProb >= 0.25 || (targetPoolHit?.games ?? 0) >= 2;
        if (fitsScenarioRole) {
          const poolWeight = targetPoolHit
            ? Math.min(1.6, 0.55 + targetPoolHit.games * 0.14 + (targetPoolHit.raw_wr >= 0.55 ? 0.35 : 0))
            : Math.min(1.0, cm.patch_presence * 1.15);
          scenarioBanScore = 1.65 + poolWeight * 1.15;
        }
      }

      // G. Self-Ban Protection: don't ban a champ AI's own open roster wins on right now when AI picks immediately!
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
      let selfProtectPenalty = 0;
      if (aiRoleFit >= 0.45 && aiSelfEval.qualityComfort > userEval.qualityComfort * 1.05 && aiSelfEval.qualityComfort > 0.15) {
        selfProtectPenalty = aiActsNextPick ? 1.85 : 0.75;
      }
      if (aiIsFirstPick && slot.phase === 1 && aiRoleFit >= 0.5 && cm.patch_presence >= 0.55 && aiSelfEval.qualityComfort >= 0.25) {
        selfProtectPenalty += 1.4;
      }

      const rawScore =
        comboScore +
        protectScore +
        compDefScore +
        setupScore +
        rosterThreat +
        metaThreat +
        teamHabitBanScore +
        scenarioBanScore +
        userEval.stalePatchPenalty * 0.5 -
        selfProtectPenalty;

      // Determine the single clearest live-context explanation
      let category: ContextualAiCategory = "meta_contest";
      let reason = isTr
        ? `${roleLabel(targetRole, locale)} açık — yüksek yama önceliği (%${Math.round(cm.patch_presence * 100)} varlık)`
        : `${targetRole.toUpperCase()} open — high patch priority (${Math.round(cm.patch_presence * 100)}% presence)`;

      const drivers: Array<[number, ContextualAiCategory, string]> = [
        [
          scenarioBanScore * 1.08,
          "scenario_focus",
          scenarioTargetRole
            ? isTr
              ? `Senaryo testi: ${userLineup[scenarioTargetRole]?.player_name ?? roleLabel(scenarioTargetRole, locale)} (${roleLabel(scenarioTargetRole, locale)}) havuzunu sıkıştırır`
              : `Scenario focus: pinching ${userLineup[scenarioTargetRole]?.player_name ?? scenarioTargetRole.toUpperCase()}'s ${scenarioTargetRole.toUpperCase()} pool`
            : reason,
        ],
        [
          comboScore,
          "combo_breaker",
          isTr
            ? `Canlı ${comboPartner} + ${cn} ikili kombosunu keser (${comboLift.toFixed(1)}× sinerji, ${roleLabel(targetRole, locale)} açık)`
            : `Breaks your live ${comboPartner} + ${cn} combo (${comboLift.toFixed(1)}× synergy, ${targetRole.toUpperCase()} open)`,
        ],
        [
          protectScore,
          "protect_pick",
          isTr
            ? `${aiTeam.team_name}'in ${protectedAlly} seçimini korur (+${(protectEdge * 100).toFixed(1)}% Δ₂${protectGd14 && protectGd14 >= 150 ? `, +${protectGd14} GD@14` : ""})`
            : `Protects ${aiTeam.team_name}'s locked ${protectedAlly} (+${(protectEdge * 100).toFixed(1)}% Δ₂${protectGd14 && protectGd14 >= 150 ? `, +${protectGd14} GD@14` : ""})`,
        ],
        [
          compDefScore,
          "comp_defense",
          isTr
            ? `${roleLabel(targetRole, locale)} açık — ${compDefNote}`
            : `${targetRole.toUpperCase()} open — ${compDefNote}`,
        ],
        [
          setupScore,
          "setup_read",
          isTr
            ? `${setupSig.byBan} banından okunan kurulumu bozar (${roleLabel(targetRole, locale)} açık)`
            : `Reacts to your ${setupSig.byBan} ban setup (${targetRole.toUpperCase()} open)`,
        ],
        [
          userPinchUrgency[targetRole] >= 0.55 ? rosterThreat * 1.05 : 0,
          "role_pinch",
          isTr
            ? `${roleLabel(targetRole, locale)} havuzunu sıkıştırır${userEval.player && userEval.games > 0 ? ` (${userEval.player} ${userEval.games}m)` : ""}`
            : `Pinches your open ${targetRole.toUpperCase()} pool${userEval.player && userEval.games > 0 ? ` (${userEval.player} ${userEval.games}g)` : ""}`,
        ],
        [
          rosterThreat,
          "target_denial",
          userEval.player && userEval.games > 0
            ? isTr
              ? `${userEval.player} (${roleLabel(targetRole, locale)}) tehdidini kapatır (${userEval.games}m, %${Math.round(userEval.rawWr * 100)} WR)`
              : `Denies ${userEval.player}'s open ${targetRole.toUpperCase()} threat (${userEval.games}g, ${Math.round(userEval.rawWr * 100)}% WR)`
            : reason,
        ],
        [
          teamHabitBanScore >= 0.85 ? teamHabitBanScore * 1.1 : 0,
          "team_habit",
          isTr
            ? `${aiTeam.team_name} sık hedef ban alışkanlığı (${roleLabel(targetRole, locale)} açık)`
            : `${aiTeam.team_name} recurring draft ban habit (${targetRole.toUpperCase()} open)`,
        ],
      ];

      drivers.sort((a, b) => b[0] - a[0]);
      if (drivers[0][0] >= 0.9) {
        category = drivers[0][1];
        reason = drivers[0][2];
      }

      prelim.push({ champion: cn, role: targetRole, score: rawScore, category, reason });
    }

    if (prelim.length === 0) return null;
    prelim.sort((a, b) => b.score - a.score);

    // Counterfactual refinement on Top-10 ban candidates: measure how much User's Draft Edge would jump if User picked it!
    const topK = prelim.slice(0, 10);
    let bestBan = topK[0];
    let bestFinal = -Infinity;
    for (const c of topK) {
      let edgeDropIfAllowed = 0;
      if (userPicks.length < 5) {
        const edgeIfUserGets = computeEloDeconfoundedDraftEdge({
          ourTeam: aiTeam,
          oppTeam: userTeam,
          ourLineup: aiLineup,
          oppLineup: userLineup,
          ourMapSide: aiMapSide,
          ourIsFirstPick: aiIsFirstPick,
          gameNumber,
          ourPicks: aiPicks,
          oppPicks: [...userPicks, c.champion],
          burnedFearless,
          comfortSlider,
          model,
          locale,
        }).netDraftEdgePct;
        // Positive threat = AI loses edge when User gets this champion!
        edgeDropIfAllowed = Math.max(0, baseEdgeNow - edgeIfUserGets);
      }
      const total = c.score + edgeDropIfAllowed * 0.45;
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

  const pickCands: PickCand[] = [];
  for (const cn of Object.keys(model.champions)) {
    if (unavailable.has(cn)) continue;
    const cm = model.champions[cn];
    const aiRoleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * aiOpen[r], 0);
    // Allow genuine 3+g >=50% WR starter pocket picks in an open role (e.g. Lyncas Aatrox JGL, Blaber Ambessa JGL)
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
    const effectiveAiRoleFit = openPocketRole ? Math.max(aiRoleFit, 0.55) : aiRoleFit;

    // A. Strictly Role-Scoped, WR-Calibrated, Stale-Patch-Gated AI Roster Comfort!
    // Never leaks a locked role's flex games into an open role, discounts Low-WR comfort (<45% WR),
    // dampens dead-patch 2025 picks (<5% v16.17 presence), and gently penalizes 0-game Meta Reaches!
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
    const reachPenalty = aiEval.isMetaReach
      ? (aiStrategy === "heavy_meta" ? -0.35 : -1.15) * aiComfortMul
      : 0;
    const rosterScore =
      aiComfortMul * (aiEval.qualityComfort * 2.55 + (aiEval.hot ? 0.6 : 0)) +
      aiEval.stalePatchPenalty +
      reachPenalty;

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
        // Sample-confidence damped & bounded counter score so noisy small samples never steamroll 0g rosters!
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
      // Blind pick in Phase 1: reward safe blinds & penalize fragile counter-bait!
      if (cm.blind_safety >= 0.7) blindScore = 0.75;
      else if (cm.blind_safety < 0.48) blindScore = -0.85;
    }

    // D. Live Comp Balance & Structure Repair (AD/AP, Frontline/Engage, Archetype cohesion)
    let compScore = 0;
    let compNote = "";
    if (aiPicks.length >= 2) {
      if (aiComp.ad >= 3 && cm.damage === "AP") {
        compScore += 1.65;
        compNote = isTr ? "AP hasar açığını kapatır" : "fixes AP damage balance";
      } else if (aiComp.ad >= 3 && cm.damage === "AD") {
        compScore -= 1.5;
      } else if (aiComp.ap >= 3 && cm.damage === "AD") {
        compScore += 1.5;
        compNote = isTr ? "AD hasar dengesini tamamlar" : "fixes AD damage balance";
      } else if (aiComp.ap >= 3 && cm.damage === "AP") {
        compScore -= 1.1;
      }
      if (aiComp.front <= 1 && cm.frontline >= 2) {
        compScore += 1.35;
        compNote = compNote
          ? `${compNote} + ${isTr ? "ön cephe ekler" : "adds frontline"}`
          : isTr
            ? "eksik ön cephe & başlatma ekler"
            : "adds needed frontline & engage";
      } else if (aiPicks.length >= 3 && aiComp.front <= 3 && cm.frontline >= 2) {
        compScore += 1.1;
        compNote = compNote
          ? `${compNote} + ${isTr ? "ön cephe sağlamlaştırır" : "reinforces frontline"}`
          : isTr
            ? "5v5 için ön cephe sağlamlaştırır"
            : "reinforces frontline for 5v5";
      } else if (
        aiPicks.length >= 3 &&
        aiComp.front <= 2 &&
        cm.frontline === 0 &&
        (targetRole === "top" || targetRole === "jungle" || targetRole === "support")
      ) {
        compScore -= 0.45;
      }
    }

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
          (scenarioTargetRole === targetRole ? 1.45 : 0)
        : 0;

    // F. Patch Meta Strength + Team-Specific Historical Draft DNA (`p1_picks` / `all_picks`)
    const metaScore =
      aiMetaMul *
      (cm.patch_pick_rate * 2.1 + cm.patch_presence * 1.4 + Math.max(0, cm.elo_adj_edge) * 3.0);
    const rawPickHabit =
      slot.phase === 1
        ? (aiHabits?.p1_picks?.[cn] ?? 0) * 2.3 + (aiHabits?.all_picks?.[cn] ?? 0) * 0.65
        : (aiHabits?.all_picks?.[cn] ?? 0) * 1.45;
    const teamHabitPickScore =
      Math.min(2.2, rawPickHabit * (aiStrategy === "heavy_meta" ? 0.35 : 1.0)) *
      (aiEval.isMetaReach ? 0.35 : 1.0);

    const baseScore =
      Math.log(Math.max(0.1, effectiveAiRoleFit)) * 1.4 +
      rosterScore +
      synScore +
      counterScore +
      blindScore +
      compScore +
      stealBonus +
      metaScore +
      teamHabitPickScore;

    // Choose clearest contextual explanation (strictly attributed to the actual starter in `targetRole`!)
    const playerTag =
      aiEval.player && aiEval.games >= 2
        ? `${aiEval.player} (${aiEval.games}g, ${Math.round(aiEval.rawWr * 100)}% WR)`
        : aiEval.player && aiEval.games === 0
          ? isTr
            ? `${aiEval.player} 0m · Meta Riski`
            : `0g ${aiEval.player} · Meta Reach`
          : "";
    let category: ContextualAiCategory = "meta_contest";
    let reason =
      aiEval.player && aiEval.games >= 2
        ? isTr
          ? `${aiEval.player} (${roleLabel(targetRole, locale)}) havuzu (${aiEval.games}m, %${Math.round(aiEval.rawWr * 100)} WR)`
          : `${aiEval.player}'s ${targetRole.toUpperCase()} pool (${aiEval.games}g, ${Math.round(aiEval.rawWr * 100)}% WR)`
        : isTr
          ? `${roleLabel(targetRole, locale)} güçlü yama seçimi (%${Math.round(cm.patch_presence * 100)} varlık)${playerTag ? ` · ${playerTag}` : ""}`
          : `Strong patch pick for ${targetRole.toUpperCase()} (${Math.round(cm.patch_presence * 100)}% presence)${playerTag ? ` · ${playerTag}` : ""}`;

    if (scenarioTargetRole === targetRole && stealBonus >= 1.75) {
      category = "scenario_focus";
      reason = isTr
        ? `Senaryo çalma: ${userLineup[targetRole]?.player_name ?? roleLabel(targetRole, locale)} havuzundan çalar${playerTag ? ` · ${playerTag}` : ""}`
        : `Scenario steal: denies ${userLineup[targetRole]?.player_name ?? targetRole.toUpperCase()}'s pool${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (counterTarget && counterScore >= 0.9) {
      category = "lane_counter";
      reason = isTr
        ? `${counterTarget} karşısına koridor counter'ı (+${(counterEdge * 100).toFixed(1)}% Δ₂${counterGd14 && counterGd14 >= 150 ? `, +${counterGd14} GD@14` : ""})${playerTag ? ` · ${playerTag}` : ""}`
        : `Counters your ${counterTarget} (+${(counterEdge * 100).toFixed(1)}% Δ₂${counterGd14 && counterGd14 >= 150 ? `, +${counterGd14} GD@14` : ""})${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (bestAlly && synScore >= 0.95) {
      category = "duo_synergy";
      const synDetail =
        bestLift >= 1.25
          ? isTr
            ? `${bestLift.toFixed(1)}× sinerji`
            : `${bestLift.toFixed(1)}× lift`
          : `+${(bestSynEdge * 100).toFixed(1)}% Δ₂`;
      reason = isTr
        ? `Canlı ${bestAlly} + ${cn} ikilisini tamamlar (${synDetail})${playerTag ? ` · ${playerTag}` : ""}`
        : `Completes live ${bestAlly} + ${cn} 2v2 (${synDetail})${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (compNote && compScore >= 1.1) {
      category = "comp_balance";
      reason = isTr
        ? `${roleLabel(targetRole, locale)} — ${compNote}${playerTag ? ` · ${playerTag}` : ""}`
        : `${targetRole.toUpperCase()} — ${compNote}${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (blindScore >= 0.7 && !userSameRole) {
      category = "safe_blind";
      reason = isTr
        ? `Güvenli 1. Faz kör seçim (%${Math.round(cm.blind_safety * 100)})${playerTag ? ` · ${playerTag}` : ""}`
        : `Safe Phase-1 blind (${Math.round(cm.blind_safety * 100)}% safety)${playerTag ? ` · ${playerTag}` : ""}`;
    }

    pickCands.push({ champion: cn, role: targetRole, baseScore, category, reason });
  }

  if (pickCands.length === 0) {
    // Deep Game 4–5 Fearless exhaustion fallback: pick the highest open-role-fit legal unburned champion
    // so AI Opponent never freezes permanently when narrow role pools (e.g. Bot) are depleted.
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
      reason: isTr
        ? `Derin Fearless acil havuz seçimi (${roleLabel(openRoleFallback, locale)} havuzu tükendi)`
        : `Deep Fearless emergency fallback (${openRoleFallback.toUpperCase()} pool exhausted)`,
    };
  }
  pickCands.sort((a, b) => b.baseScore - a.baseScore);

  // Stage 2: 2-Ply Minimax Lookahead across AI's Top-10 candidates vs User's Top-4 strongest legal replies!
  const topAiPicks = pickCands.slice(0, 10);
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
          .slice(0, 6)
          .map((x) => x.name)
      : [];

  let bestPick = topAiPicks[0];
  let bestTwoPlyScore = -Infinity;
  let bestTwoPlyEdge = 0;

  for (const cand of topAiPicks) {
    const aiPicksAfter = [...aiPicks, cand.champion];
    let worstCaseEdge = computeEloDeconfoundedDraftEdge({
      ourTeam: aiTeam,
      oppTeam: userTeam,
      ourLineup: aiLineup,
      oppLineup: userLineup,
      ourMapSide: aiMapSide,
      ourIsFirstPick: aiIsFirstPick,
      gameNumber,
      ourPicks: aiPicksAfter,
      oppPicks: userPicks,
      burnedFearless,
      comfortSlider,
      model,
      locale,
    }).netDraftEdgePct;

    // Simulate User's strongest reply (including direct lane counter to `cand.champion` if User's lane is still open!)
    if (userPicks.length < 5) {
      const replies = new Set<string>(userReplyPool.filter((r) => r !== cand.champion).slice(0, 4));
      if (userOpen[cand.role] >= 0.45) {
        // Also inject the strongest available lane counter to `cand.champion` in `cand.role`!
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
        const edgeAfterReply = computeEloDeconfoundedDraftEdge({
          ourTeam: aiTeam,
          oppTeam: userTeam,
          ourLineup: aiLineup,
          oppLineup: userLineup,
          ourMapSide: aiMapSide,
          ourIsFirstPick: aiIsFirstPick,
          gameNumber,
          ourPicks: aiPicksAfter,
          oppPicks: [...userPicks, reply],
          burnedFearless,
          comfortSlider,
          model,
          locale,
        }).netDraftEdgePct;
        if (edgeAfterReply < worstCaseEdge) {
          worstCaseEdge = edgeAfterReply;
        }
      }
    }

    const total = cand.baseScore + worstCaseEdge * 0.42;
    if (total > bestTwoPlyScore) {
      bestTwoPlyScore = total;
      bestPick = cand;
      bestTwoPlyEdge = Number(worstCaseEdge.toFixed(1));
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
