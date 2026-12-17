import type {
  ChampionModelEntry,
  DraftModelBundle,
  DraftTurnSlot,
  FearlessBurnRecord,
  LaneCounter,
  MapSide,
  PlayerProfile,
  Role,
  SynergyPair,
  TeamDossier,
} from "./types";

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
    // Ban Phase 1 (1-1-1-1-1-1)
    [1, "ban", "FP", "FP B1"],
    [1, "ban", "SP", "SP B1"],
    [1, "ban", "FP", "FP B2"],
    [1, "ban", "SP", "SP B2"],
    [1, "ban", "FP", "FP B3"],
    [1, "ban", "SP", "SP B3"],
    // Pick Phase 1 (1-2-2-1)
    [1, "pick", "FP", "FP P1"],
    [1, "pick", "SP", "SP P1"],
    [1, "pick", "SP", "SP P2"],
    [1, "pick", "FP", "FP P2"],
    [1, "pick", "FP", "FP P3"],
    [1, "pick", "SP", "SP P3"],
    // Ban Phase 2 (SP leads: SP-FP-SP-FP)
    [2, "ban", "SP", "SP B4"],
    [2, "ban", "FP", "FP B4"],
    [2, "ban", "SP", "SP B5"],
    [2, "ban", "FP", "FP B5"],
    // Pick Phase 2 (SP-FP-FP-SP -> SP5 final counter-pick)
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
  flexBadge: "locked" | "roster_flex" | "fake_flex" | "pocket_flex" | "meta_flex";
  flexNote: string;
}

/**
 * Constraint-propagated role solver + Meta-vs-Roster Flex classifier.
 */
export function resolveTeamRolesAndFlex(
  picks: string[],
  model: DraftModelBundle,
  teamDossier?: TeamDossier,
  lineupOverride?: Record<Role, PlayerProfile>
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

  // Build effective role weights blending global empirical distribution with active roster history
  const weightsPerPick: Record<Role, number>[] = picks.map((cn) => {
    const base = model.champions[cn]?.role_probs ?? {
      top: 0.2,
      jungle: 0.2,
      mid: 0.2,
      bot: 0.2,
      support: 0.2,
    };
    const w: Record<Role, number> = { top: 0.001, jungle: 0.001, mid: 0.001, bot: 0.001, support: 0.001 };
    for (const r of ROLES) {
      const gp = base[r] ?? 0;
      const rosterGames = lineup?.[r]?.pool.find((p) => p.champion === cn)?.games ?? 0;
      const val = gp < 0.04 && rosterGames === 0 ? 0.001 : gp + rosterGames * 0.12;
      w[r] = Math.max(0.001, val);
    }
    return w;
  });

  // Enumerate all 120 5-role permutations, projecting onto first k slots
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
        ? `${primaryRole.toUpperCase()} (${Math.round(confidence * 100)}%)`
        : `${sorted[0].toUpperCase()} ${Math.round(dist[sorted[0]] * 100)}% / ${sorted[1].toUpperCase()} ${Math.round(dist[sorted[1]] * 100)}%`;

    if (flexEntry?.flex_type === "fake_flex") {
      flexBadge = "fake_flex";
      flexNote = `Fake Flex: ${Math.round(flexEntry.dominant_share * 100)}% ${flexEntry.dominant_role.toUpperCase()} (${flexEntry.total_games}g)`;
    } else if (flexEntry?.flex_type === "verified_roster_flex" && confidence < 0.92) {
      flexBadge = "roster_flex";
      flexNote = `Verified Roster Flex (${flexEntry.total_games}g)`;
    } else if (playerEntry?.pocket_flex) {
      flexBadge = "pocket_flex";
      flexNote = `${lineup?.[primaryRole]?.player_name} Pocket (${playerEntry.games}g)`;
    }

    return {
      champion: cn,
      primaryRole,
      confidence,
      roleDistribution: dist,
      flexBadge,
      flexNote,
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
 * Diagnose why the opponent banned a specific champion (`FR-10` / `FR-12`).
 */
export function diagnoseOpponentBan(
  bannedChamp: string,
  phase: 1 | 2,
  ourLineup: Record<Role, PlayerProfile> | undefined,
  ourOpenRoles: Record<Role, number>,
  model: DraftModelBundle
): BanDiagnosis {
  const cm = model.champions[bannedChamp];
  const patchBan = cm?.patch_ban_rate ?? 0;
  const patchPres = cm?.patch_presence ?? 0;

  // Check if it targets one of our active starters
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
      detail: `Targets ${bestTarget.player}'s comfort pool (${Math.round(bestTarget.wr * 100)}% WR) rather than generic patch meta (${Math.round(patchBan * 100)}% ban rate).`,
    };
  }

  const setup = model.setup_ban_tells[bannedChamp];
  if (setup && patchBan < 0.38) {
    return {
      champion: bannedChamp,
      phase,
      category: "setup_tell",
      headline: `Draft Tell: Protects ${setup.protects}`,
      detail: `Removing ${bannedChamp} clears a primary counter to ${setup.watch_picks.slice(0, 3).join(", ")}.`,
      counterAction: `Watch / Deny: ${setup.watch_picks.slice(0, 3).join(", ")} · Counter with ${setup.counter_response.slice(0, 2).join(" / ")}`,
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
  currentStepIdx: number, // 0-based
  oppTeamId: string,
  oppLineup: Record<Role, PlayerProfile> | undefined,
  oppOpenRoles: Record<Role, number>,
  unavailable: Set<string>,
  model: DraftModelBundle
): DuoLockThreat[] {
  if (currentStepIdx >= schedule.length) return [];
  // Check next 2 pick turns after current slot to see if opponent has consecutive double-picks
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

    // Both champions must map to distinct currently-open opponent roles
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

export interface DraftEdgeBreakdown {
  pregameBaseProb: number; // Elo + MapSide + PickOrder baseline for Our Team [0..1]
  projectedProb: number; // Total win probability [0..1]
  probBand: [number, number]; // Honest uncertainty range
  netDraftEdgePct: number; // Signed percentage points (-15..+15)
  factorsPct: {
    comfortForm: number;
    duoSynergy: number;
    laneCounter: number;
    compStructure: number;
    fearlessPoolHealth: number;
  };
  compDiagnostics: {
    ourDamageSplit: { ad: number; ap: number; tank: number };
    oppDamageSplit: { ad: number; ap: number; tank: number };
    ourEngage: number;
    ourFrontline: number;
    ourPrio: number;
    ourScaling: number;
    midJungleSynergyLabel: string;
    warnings: string[];
  };
}

function evalCompScoreAndDiag(picks: string[], model: DraftModelBundle) {
  let ad = 0,
    ap = 0,
    mix = 0,
    tank = 0,
    eng = 0,
    front = 0,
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
    prio += cm.early_prio;
    scale += cm.scaling;
  }
  let score = 0;
  const warnings: string[] = [];
  if (picks.length >= 3) {
    if ((ad >= 1 || mix >= 1) && (ap >= 1 || mix >= 2)) score += 0.16;
    if (ad >= 4) {
      score -= 0.22;
      warnings.push("Heavy AD profile (4+ AD) — vulnerable to armor stacking");
    } else if (ap >= 3 && ad === 0 && mix === 0) {
      score -= 0.2;
      warnings.push("Magic-heavy profile — needs physical DPS threat");
    }
  }
  if (picks.length >= 4) {
    if (front >= 4) score += 0.12;
    else if (front <= 1) {
      score -= 0.16;
      warnings.push("Fragile frontline — lacks reliable damage soak");
    }
    if (eng >= 5) score += 0.1;
    else if (eng <= 2) {
      score -= 0.12;
      warnings.push("Low primary initiation — hard to force objective fights");
    }
    if (prio <= 5) {
      score -= 0.12;
      warnings.push("Low early lane priority — 5:00 Voidgrub/River contest at risk");
    } else if (prio >= 9) {
      score += 0.08;
    }
    if (scale >= 10) score += 0.06;
  }
  return {
    score,
    ad: ad + mix * 0.5,
    ap: ap + mix * 0.5,
    tank,
    eng,
    front,
    prio,
    scale,
    warnings,
  };
}

/**
 * Compute Elo-Deconfounded Live Draft Edge (`FR-08` & `FR-12`).
 * `comfortWeight` in [0..100]: 0 = Pure Patch Meta emphasis, 50 = Balanced, 100 = Player Comfort emphasis.
 */
export function computeEloDeconfoundedDraftEdge(params: {
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  ourPicks: string[];
  oppPicks: string[];
  burnedFearless: Set<string>;
  comfortSlider: number; // 0..100
  model: DraftModelBundle;
}): DraftEdgeBreakdown {
  const {
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourMapSide,
    ourIsFirstPick,
    ourPicks,
    oppPicks,
    burnedFearless,
    comfortSlider,
    model,
  } = params;

  const w = model.logistic_weights;
  const ourElo = ourTeam?.elo ?? 1550;
  const oppElo = oppTeam?.elo ?? 1550;
  const eloDiff400 = (ourElo - oppElo) / 400.0;
  const sideTerm = (ourMapSide === "blue" ? 1 : -1) * w.map_side_blue;
  const fpTerm = (ourIsFirstPick ? 1 : -1) * w.first_pick_order;

  const baseLogit = w.intercept + w.elo_diff_400 * eloDiff400 + sideTerm + fpTerm;
  const pregameBaseProb = 1 / (1 + Math.exp(-baseLogit));

  const comfortMul = 0.55 + (comfortSlider / 100) * 0.9; // 0.55x .. 1.45x
  const metaMul = 1.45 - (comfortSlider / 100) * 0.9; // 1.45x .. 0.55x

  const ourResolved = resolveTeamRolesAndFlex(ourPicks, model, ourTeam, ourLineup).resolvedPicks;
  const oppResolved = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup).resolvedPicks;

  const calcComfortAndStress = (
    resolved: ResolvedPickRole[],
    lineup: Record<Role, PlayerProfile> | undefined
  ) => {
    let cScore = 0;
    let stress = 0;
    for (const rp of resolved) {
      const cm = model.champions[rp.champion];
      const metaEdge = ((cm?.patch_presence ?? 0.15) - 0.18) * 0.25 + (cm?.elo_adj_edge ?? 0) * 0.8;
      const pl = lineup?.[rp.primaryRole];
      const pe = pl?.pool.find((p) => p.champion === rp.champion);
      const games = pe?.games ?? 0;
      const ebWr = pe?.eb_wr ?? 0.48;
      const hotBonus = pe?.hot_streak ? 0.06 : 0;
      const playerComfort = (ebWr - 0.5) * 0.85 + Math.min(1, games / 5) * 0.09 + hotBonus;
      cScore += comfortMul * playerComfort + metaMul * metaEdge;

      if (pl && games === 0 && burnedFearless.size > 0) {
        const top3Burned = pl.pool.slice(0, 3).filter((x) => burnedFearless.has(x.champion)).length;
        if (top3Burned >= 2) stress -= 0.07 * top3Burned;
      }
    }
    return { cScore, stress };
  };

  const ourCS = calcComfortAndStress(ourResolved, ourLineup);
  const oppCS = calcComfortAndStress(oppResolved, oppLineup);

  const synMap = new Map<string, number>();
  for (const sp of model.synergy_pairs) {
    synMap.set(`${sp.a}|${sp.b}`, sp.elo_edge + Math.max(0, Math.log(Math.max(1, sp.lift))) * 0.03);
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

  const ctrMap = new Map<string, number>();
  for (const lc of model.lane_counters) {
    ctrMap.set(`${lc.role}|${lc.champ}|${lc.vs}`, lc.elo_edge);
    ctrMap.set(`${lc.role}|${lc.vs}|${lc.champ}`, -lc.elo_edge);
  }

  let laneCtrDiff = 0;
  for (const r of ROLES) {
    const ourC = ourResolved.find((x) => x.primaryRole === r)?.champion;
    const oppC = oppResolved.find((x) => x.primaryRole === r)?.champion;
    if (ourC && oppC) {
      laneCtrDiff += ctrMap.get(`${r}|${ourC}|${oppC}`) ?? 0;
    }
  }

  const ourComp = evalCompScoreAndDiag(ourPicks, model);
  const oppComp = evalCompScoreAndDiag(oppPicks, model);

  const lComfort = w.comfort_form * (ourCS.cScore - oppCS.cScore);
  const lSyn = w.duo_synergy * (ourSyn - oppSyn);
  const lCtr = w.lane_counter * laneCtrDiff;
  const lComp = w.comp_structure * (ourComp.score - oppComp.score);
  const lStress = w.fearless_pool_health * (ourCS.stress - oppCS.stress);

  const draftLogit = lComfort + lSyn + lCtr + lComp + lStress;
  const totalLogit = Math.max(-3.0, Math.min(3.0, baseLogit + draftLogit));
  const projectedProb = 1 / (1 + Math.exp(-totalLogit));
  const netDraftEdgePct = Number(((projectedProb - pregameBaseProb) * 100).toFixed(2));

  // Linearized attribution so the 5 components sum cleanly to netDraftEdgePct
  const sumAbsLogit =
    Math.abs(lComfort) + Math.abs(lSyn) + Math.abs(lCtr) + Math.abs(lComp) + Math.abs(lStress);
  const deriv = pregameBaseProb * (1 - pregameBaseProb) * 100;
  const scaleFactor =
    sumAbsLogit > 1e-6 && Math.abs(draftLogit) > 1e-6
      ? netDraftEdgePct / (draftLogit * deriv)
      : 1;

  const toPct = (lVal: number) => Number((lVal * deriv * scaleFactor).toFixed(2));

  // Mid-Jungle 2v2 Prio Axis evaluation
  const ourJgl = ourResolved.find((x) => x.primaryRole === "jungle")?.champion;
  const ourMid = ourResolved.find((x) => x.primaryRole === "mid")?.champion;
  let midJungleLabel = "Awaiting Mid + Jungle lock";
  if (ourJgl && ourMid) {
    const jc = model.champions[ourJgl];
    const mc = model.champions[ourMid];
    const pairPrio = (jc?.early_prio ?? 1) + (mc?.early_prio ?? 1);
    if (pairPrio >= 5) {
      midJungleLabel = `${ourJgl} + ${ourMid}: High 2v2 River Priority (5:00 Voidgrub ready)`;
    } else if ((jc?.early_prio ?? 1) >= 3 && (mc?.early_prio ?? 1) <= 1) {
      midJungleLabel = `${ourJgl} + ${ourMid}: Tempo Mismatch (Proactive jungler with low-prio mid)`;
      ourComp.warnings.push("Mid–Jungle Tempo Mismatch: proactive jungler lacks mid wave shove");
    } else {
      midJungleLabel = `${ourJgl} + ${ourMid}: Scaling / Controlled 2v2 Tempo`;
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
    factorsPct: {
      comfortForm: toPct(lComfort),
      duoSynergy: toPct(lSyn),
      laneCounter: toPct(lCtr),
      compStructure: toPct(lComp),
      fearlessPoolHealth: toPct(lStress),
    },
    compDiagnostics: {
      ourDamageSplit: { ad: ourComp.ad, ap: ourComp.ap, tank: ourComp.tank },
      oppDamageSplit: { ad: oppComp.ad, ap: oppComp.ap, tank: oppComp.tank },
      ourEngage: ourComp.eng,
      ourFrontline: ourComp.front,
      ourPrio: ourComp.prio,
      ourScaling: ourComp.scale,
      midJungleSynergyLabel: midJungleLabel,
      warnings: ourComp.warnings,
    },
  };
}

export interface ActionSuggestion {
  champion: string;
  role: Role;
  score: number;
  probability: number;
  tags: string[];
  reason: string;
  volatileBlindWarning?: string;
}

/**
 * Rank candidate picks or bans for any slot (`FR-07`, `FR-12`, `FR-13`).
 */
export function recommendSlotActions(params: {
  slot: DraftTurnSlot;
  actingTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  actingLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  actingPicks: string[];
  oppPicks: string[];
  unavailable: Set<string>;
  comfortSlider: number; // 0..100
  model: DraftModelBundle;
  limit?: number;
}): ActionSuggestion[] {
  const {
    slot,
    actingTeam,
    oppTeam,
    actingLineup,
    oppLineup,
    actingPicks,
    oppPicks,
    unavailable,
    comfortSlider,
    model,
    limit = 5,
  } = params;

  const ourOpen = resolveTeamRolesAndFlex(actingPicks, model, actingTeam, actingLineup).openRoleProbs;
  const oppOpen = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup).openRoleProbs;
  const oppResolved = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup).resolvedPicks;

  const comfortW = 0.55 + (comfortSlider / 100) * 0.9;
  const metaW = 1.45 - (comfortSlider / 100) * 0.9;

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

  const rawItems: Array<{
    champion: string;
    role: Role;
    rawLogit: number;
    tags: string[];
    reason: string;
    volatileBlindWarning?: string;
  }> = [];

  for (const cn of Object.keys(model.champions)) {
    if (unavailable.has(cn)) continue;
    const cm = model.champions[cn];
    const bestRole = [...ROLES].sort((a, b) => (cm.role_probs[b] ?? 0) - (cm.role_probs[a] ?? 0))[0];

    if (slot.type === "pick") {
      const roleFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * ourOpen[r], 0);
      if (roleFit < 0.08) continue;

      const targetRole = [...ROLES].sort(
        (a, b) => (cm.role_probs[b] ?? 0) * ourOpen[b] - (cm.role_probs[a] ?? 0) * ourOpen[a]
      )[0];
      const pl = actingLineup?.[targetRole];
      const pe = pl?.pool.find((p) => p.champion === cn);
      const oppPl = oppLineup?.[targetRole];
      const oppPe = oppPl?.pool.find((p) => p.champion === cn);

      let logit = 2.6 * Math.log(Math.max(0.05, roleFit));
      const tags: string[] = [];
      const reasons: string[] = [];

      // Meta & Comfort
      logit += metaW * (2.6 * cm.patch_pick_rate + 1.1 * cm.patch_presence + 2.0 * cm.elo_adj_edge);
      if (pe) {
        const pScore = (pe.games / Math.max(8, pl?.games ?? 12)) * 4.5 + (pe.eb_wr - 0.5) * 2.2;
        logit += comfortW * pScore;
        if (pe.games >= 3) {
          tags.push(`${pl?.player_name} ${pe.games}g (${Math.round(pe.raw_wr * 100)}%)`);
          reasons.push(`${pl?.player_name} comfort (${pe.games}g, ${Math.round(pe.raw_wr * 100)}% WR)`);
        }
        if (pe.hot_streak) {
          logit += 0.65;
          tags.push("Hot Form");
        }
      }

      // Early Blind Anchor vs Late Counter
      const oppAlreadyLockedSameRole = oppResolved.find(
        (x) => x.primaryRole === targetRole && x.confidence >= 0.72
      );
      let volatileWarning: string | undefined;
      if (slot.phase === 1 && !oppAlreadyLockedSameRole) {
        if (cm.blind_safety >= 0.66) {
          logit += 0.42;
          tags.push("Safe Blind");
        } else if (cm.blind_safety < 0.46) {
          logit -= 0.35;
          volatileWarning = `Volatile blind in ${slot.label} — vulnerable to opponent counter-pick`;
        }
        const viableRolesCount = ROLES.filter((r) => (cm.role_probs[r] ?? 0) >= 0.14).length;
        if (viableRolesCount >= 2) {
          logit += 0.35;
          tags.push("Flex Disguise");
        }
      }

      // 2v2 Synergy with locked teammates
      for (const ally of actingPicks) {
        const sp = synLookup.get(`${cn}|${ally}`);
        if (sp && sp.lift >= 1.5) {
          logit += 0.38 * Math.min(1.6, Math.log(sp.lift)) + sp.elo_edge * 1.6;
          tags.push(`+${ally} Duo`);
          reasons.push(`pairs with ${ally} (${sp.games}g, ${sp.lift.toFixed(1)}x pro lift)`);
        }
      }

      // Direct Lane Counter against locked enemy
      if (oppAlreadyLockedSameRole) {
        const lc = ctrLookup.get(`${targetRole}|${cn}|${oppAlreadyLockedSameRole.champion}`);
        if (lc && lc.elo_edge > 0.02) {
          logit += lc.elo_edge * 5.2;
          tags.push(`Counters ${oppAlreadyLockedSameRole.champion}`);
          reasons.push(
            `+${(lc.elo_edge * 100).toFixed(1)}% Elo-adj edge vs ${oppAlreadyLockedSameRole.champion} (${lc.games}g)`
          );
        }
      }

      // Fearless Burn Value (stealing opponent star pick in an open enemy role!)
      if (oppPe && oppPe.games >= 4 && oppPe.raw_wr >= 0.6 && oppOpen[targetRole] >= 0.5) {
        logit += 0.48;
        tags.push(`Burns ${oppPl?.player_name}`);
        reasons.push(`permanently burns ${oppPl?.player_name}'s ${oppPe.games}g threat for series`);
      }

      // Phase-2 Composition Gap Repair
      if (actingPicks.length >= 3) {
        if (adPicked >= 3 && cm.damage === "AP") {
          logit += 0.48;
          tags.push("Fixes AP Gap");
        } else if (apPicked >= 3 && cm.damage === "AD") {
          logit += 0.48;
          tags.push("Fixes AD Gap");
        }
        if (frontPicked <= 2 && cm.frontline >= 2) {
          logit += 0.35;
          tags.push("Adds Frontline");
        }
      }

      if (reasons.length === 0) {
        reasons.push(
          `${Math.round(cm.patch_presence * 100)}% active-patch presence for ${targetRole.toUpperCase()}`
        );
      }

      rawItems.push({
        champion: cn,
        role: targetRole,
        rawLogit: logit,
        tags: tags.slice(0, 3),
        reason: reasons.slice(0, 2).join(" · "),
        volatileBlindWarning: volatileWarning,
      });
    } else {
      // BAN RECOMMENDATION (Phase 1 Target/OP vs Phase 2 Open-Role Pinch!)
      const oppFit = ROLES.reduce((acc, r) => acc + (cm.role_probs[r] ?? 0) * oppOpen[r], 0);
      if (slot.phase === 2 && oppFit < 0.12) continue;

      const targetOppRole = [...ROLES].sort(
        (a, b) => (cm.role_probs[b] ?? 0) * oppOpen[b] - (cm.role_probs[a] ?? 0) * oppOpen[a]
      )[0];
      const oppPl = oppLineup?.[targetOppRole];
      const oppPe = oppPl?.pool.find((p) => p.champion === cn);

      let logit =
        slot.phase === 2
          ? 3.2 * Math.log(Math.max(0.04, oppFit))
          : 0.7 * Math.log(Math.max(0.15, oppFit));
      const tags: string[] = [];
      const reasons: string[] = [];

      // Coach DNA target vs meta ban preference
      const targetBias = actingTeam?.coach_dna.phase1_target_ban_rate ?? 0.55;
      logit += (1.3 - targetBias * 0.4) * (2.5 * cm.patch_ban_rate + 1.6 * cm.patch_presence);

      if (oppPe) {
        const share = oppPe.games / Math.max(8, oppPl?.games ?? 12);
        logit += (0.8 + targetBias * 0.7) * (share * 5.2 + (oppPe.eb_wr - 0.48) * 2.8);
        if (oppPe.games >= 3) {
          tags.push(`${oppPl?.player_name} ${oppPe.games}g (${Math.round(oppPe.raw_wr * 100)}%)`);
          reasons.push(
            `denies ${oppPl?.player_name} (${oppPe.games}g, ${Math.round(oppPe.raw_wr * 100)}% WR)`
          );
        }
        if (oppPe.hot_streak) {
          logit += 0.85;
          tags.push("Hot-Form Deny");
        }
      }

      if (slot.phase === 2 && oppOpen[targetOppRole] >= 0.55 && oppPl) {
        const remainingComfort = oppPl.pool.filter(
          (p) => p.games >= 3 && !unavailable.has(p.champion)
        ).length;
        if (remainingComfort <= 3 && oppPe && oppPe.games >= 2) {
          logit += 0.85;
          tags.push(`Pinches ${oppPl.player_name} (${remainingComfort} left)`);
          reasons.push(`squeezes ${oppPl.player_name}'s remaining comfort pool (${remainingComfort} left)`);
        }
      }

      // Block strong 2v2 duo with opponent's already locked picks
      for (const enLocked of oppPicks) {
        const sp = synLookup.get(`${cn}|${enLocked}`);
        if (sp && sp.lift >= 1.65) {
          logit += 0.55;
          tags.push(`Breaks ${enLocked} Duo`);
          reasons.push(`blocks ${enLocked}+${cn} combo (${sp.lift.toFixed(1)}x lift)`);
        }
      }

      if (reasons.length === 0) {
        reasons.push(
          `High active-patch priority (${Math.round(cm.patch_presence * 100)}% presence, ${Math.round(cm.patch_ban_rate * 100)}% ban)`
        );
        tags.push("Patch OP");
      }

      rawItems.push({
        champion: cn,
        role: targetOppRole,
        rawLogit: logit,
        tags: tags.slice(0, 3),
        reason: reasons.slice(0, 2).join(" · "),
      });
    }
  }

  rawItems.sort((a, b) => b.rawLogit - a.rawLogit);
  const topSlice = rawItems.slice(0, 28);
  const maxL = topSlice[0]?.rawLogit ?? 0;
  const exps = topSlice.map((x) => Math.exp((x.rawLogit - maxL) / 1.15));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;

  return topSlice.slice(0, limit).map((item, i) => ({
    champion: item.champion,
    role: item.role,
    score: Number(item.rawLogit.toFixed(3)),
    probability: Number((exps[i] / sumExp).toFixed(3)),
    tags: item.tags,
    reason: item.reason,
    volatileBlindWarning: item.volatileBlindWarning,
  }));
}

export interface FirstSelectionRecommendation {
  recommendedChoice: "blue_map" | "first_pick" | "second_pick_counter";
  headline: string;
  rationale: string;
  options: Array<{
    id: "blue_map" | "first_pick" | "second_pick_counter";
    label: string;
    expectedEdgePct: number;
    note: string;
  }>;
}

/**
 * 2026 First Selection Advisor: recommends whether to claim Map Side (Blue)
 * or Draft Priority (1st Pick FP1 vs 2nd Pick SP5 Counter) for the next game!
 */
export function advise2026FirstSelection(params: {
  gameNumber: number;
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  burnedFearless: Set<string>;
  model: DraftModelBundle;
}): FirstSelectionRecommendation {
  const { gameNumber, ourTeam, oppTeam, oppLineup, burnedFearless, model } = params;

  const ourBlueDelta =
    ((ourTeam?.macro.blue_side.wr ?? 0.53) - (ourTeam?.macro.red_side.wr ?? 0.47)) * 100;
  const ourFpDelta =
    ((ourTeam?.macro.first_pick_order.wr ?? 0.51) -
      (ourTeam?.macro.second_pick_order.wr ?? 0.49)) *
    100;

  // Count contested S-tier patch OPs still unburned
  const openPatchOps = Object.values(model.champions).filter(
    (c) => !burnedFearless.has(c.name) && c.patch_presence >= 0.55
  ).length;

  // Check opponent shallowest solo-lane pool for SP5 lethal counter-pick value in Game 3-5
  let pinchedRoleNote = "";
  let sp5Bonus = 0;
  if (oppLineup && gameNumber >= 3) {
    for (const r of ["top", "mid", "support"] as Role[]) {
      const pl = oppLineup[r];
      if (!pl) continue;
      const remComfort = pl.pool.filter(
        (p) => p.games >= 3 && !burnedFearless.has(p.champion)
      ).length;
      if (remComfort <= 2) {
        sp5Bonus += 2.2;
        pinchedRoleNote = `${pl.player_name} (${r.toUpperCase()}) is down to ${remComfort} unburned comfort pick(s)`;
      }
    }
  }

  const blueScore = Number((0.45 * ourBlueDelta + 1.2).toFixed(2));
  const fp1Score = Number(
    (0.35 * ourFpDelta + (openPatchOps >= 4 ? 2.1 : 0.7) - (gameNumber >= 4 ? 0.6 : 0)).toFixed(2)
  );
  const sp5Score = Number(
    (sp5Bonus + (gameNumber >= 3 ? 1.5 : 0.4) - 0.25 * ourFpDelta).toFixed(2)
  );

  const options: FirstSelectionRecommendation["options"] = [
    {
      id: "first_pick",
      label: "Claim 1st Pick Priority (FP1)",
      expectedEdgePct: fp1Score,
      note: `${openPatchOps} S-tier patch OPs remain unburned; ${oppTeam?.team_name ?? "Opponent"} retains FP1 ${Math.round((oppTeam?.coach_dna.first_selection_2026.retained_first_pick_rate ?? 0.5) * 100)}% post-loss.`,
    },
    {
      id: "second_pick_counter",
      label: "Claim 2nd Pick (SP5 Final Counter)",
      expectedEdgePct: sp5Score,
      note:
        pinchedRoleNote ||
        `Grants Phase-2 opening ban + SP5 final counter-pick (strongest in Fearless Games 3–5).`,
    },
    {
      id: "blue_map",
      label: "Claim Blue Map Geometry",
      expectedEdgePct: blueScore,
      note: `Our historical Blue vs Red differential is ${ourBlueDelta >= 0 ? "+" : ""}${ourBlueDelta.toFixed(1)}% (opponent chooses FP/SP).`,
    },
  ];
  options.sort((a, b) => b.expectedEdgePct - a.expectedEdgePct);
  const best = options[0];

  return {
    recommendedChoice: best.id,
    headline: best.label,
    rationale: best.note,
    options,
  };
}

/**
 * Draft-Conditioned Early Macro Plan Read (`FR-06` & `FR-12`).
 */
export function computeLiveMacroPlanRead(params: {
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  ourPicks: string[];
  oppPicks: string[];
  model: DraftModelBundle;
}) {
  const { oppTeam, ourPicks, oppPicks, model } = params;
  const oppResolved = resolveTeamRolesAndFlex(oppPicks, model, oppTeam).resolvedPicks;
  const ourResolved = resolveTeamRolesAndFlex(ourPicks, model).resolvedPicks;

  const oppJungler = oppResolved.find((r) => r.primaryRole === "jungle" && r.confidence >= 0.55)?.champion;
  const baseTopStart = oppTeam?.macro.jungle_start_top.rate ?? 0.5;
  const baseGrubs = oppTeam?.macro.first_grubs.rate ?? 0.5;
  const baseDrake = oppTeam?.macro.first_dragon.rate ?? 0.5;
  const gankShares = oppTeam?.macro.first_gank_shares ?? { top: 0.35, mid: 0.25, bot: 0.4 };
  const plateShares = oppTeam?.macro.plate_shares_0_14m ?? { top: 0.33, mid: 0.33, bot: 0.34 };

  const jRead = oppJungler ? oppTeam?.macro.jungler_plan_reads?.[oppJungler] : undefined;
  const startTopProb = jRead ? jRead.start_top_prob : baseTopStart;
  const grubsProb = jRead ? jRead.first_grubs_prob : baseGrubs;
  const drakeProb = jRead ? jRead.first_dragon_prob : baseDrake;
  const primaryGank =
    jRead?.primary_gank_lane ??
    ([...(["top", "mid", "bot"] as const)]).sort((a, b) => gankShares[b] - gankShares[a])[0];

  const strongPlateLane = ([...(["top", "mid", "bot"] as const)]).sort(
    (a, b) => plateShares[b] - plateShares[a]
  )[0];

  const ourMid = ourResolved.find((r) => r.primaryRole === "mid")?.champion;
  const ourJgl = ourResolved.find((r) => r.primaryRole === "jungle")?.champion;
  const our2v2Prio =
    (ourMid ? model.champions[ourMid]?.early_prio ?? 2 : 2) +
    (ourJgl ? model.champions[ourJgl]?.early_prio ?? 2 : 2);

  const bullets: string[] = [
    oppJungler && jRead
      ? `Jungler Lock (${oppJungler}, n=${jRead.games}): ${Math.round(startTopProb * 100)}% Top-side start → primary first gank ${primaryGank.toUpperCase()} (2:30–7:00).`
      : `Team Baseline (${oppTeam?.team_name ?? "Opponent"}): ${Math.round(startTopProb * 100)}% Top-side jungle start → highest first-gank share ${primaryGank.toUpperCase()} (${Math.round(gankShares[primaryGank] * 100)}%).`,
    our2v2Prio >= 5
      ? `5:00 Objective Call: Our Mid–Jungle holds river prio (${our2v2Prio}/6) — contest First Voidgrubs (opponent takes ${Math.round(grubsProb * 100)}%).`
      : `5:00 Objective Call: Opponent contests Voidgrubs ${Math.round(grubsProb * 100)}% vs Dragon ${Math.round(drakeProb * 100)}% — trade cross-map First Dragon if mid wave pushes late.`,
    `0–14m Strong-Side Allocation: Opponent funnels ${Math.round(plateShares[strongPlateLane] * 100)}% of turret plates into ${strongPlateLane.toUpperCase()} (early lane-swap rate ${Math.round((oppTeam?.macro.lane_swap_rate ?? 0) * 100)}%).`,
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

export interface CompactUrlScenario {
  our: string;
  opp: string;
  g: number;
  side: MapSide;
  fp: 0 | 1;
  acts: string[]; // length <= 20, "" for empty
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
  if (!raw) return null;
  try {
    let jsonStr = "";
    if (typeof window !== "undefined" && typeof window.atob === "function") {
      jsonStr = decodeURIComponent(window.atob(decodeURIComponent(raw)));
    } else {
      jsonStr = Buffer.from(raw, "base64url").toString("utf-8");
    }
    const obj = JSON.parse(jsonStr);
    if (obj && typeof obj.our === "string" && typeof obj.opp === "string" && Array.isArray(obj.acts)) {
      return obj as CompactUrlScenario;
    }
    return null;
  } catch {
    return null;
  }
}

export const DDRAGON_VERSION = "16.24.1";

export function getChampionPortraitUrl(champName: string, ddKey?: string): string | null {
  if (!ddKey) return null;
  return `https://ddragon.leagueoflegends.com/cdn/${DDRAGON_VERSION}/img/champion/${ddKey}.png`;
}

export function getChampionSplashUrl(champName: string, ddKey?: string): string | null {
  if (!ddKey) return null;
  return `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${ddKey}_0.jpg`;
}

export function getSummonersRiftMapUrl(): string {
  return `https://ddragon.leagueoflegends.com/cdn/${DDRAGON_VERSION}/img/map/map11.png`;
}
