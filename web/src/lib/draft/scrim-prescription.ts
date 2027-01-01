import { presenceLabel } from "../meta-window";
import { possessive } from "../i18n";
import {
  hasPlayerData, planPool, stageRecordFromWr
} from "../player-data";
import type {
  DraftModelBundle, PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier
} from "../types";
import {
  ROLES
} from "./turn-rules";
import { type Bo5PoolErosionReport, hashSeedString, simulateBo5PoolErosion, getCachedSynByChamp } from "./pool-erosion";
import { SCRIM_MIN_PATCH_PRESENCE } from "./series-fill";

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
 * Identifies the 4 strictly role-legal (`active_role_probs[r] >= 0.25`), under-practiced (`< 5` pro games)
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
    for (const pe of planPool(ourLineup?.[r])) {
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
        const partnerRoleProb = model.champions[edge.partner]?.active_role_probs[tr] ?? 0;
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

  const anyPlayerData = ROLES.some((r) => hasPlayerData(ourLineup?.[r]));
  for (const r of ROLES) {
    const pl = ourLineup?.[r];
    // Without data we cannot know what this player already plays, so prescribe nothing.
    if (anyPlayerData && !hasPlayerData(pl)) continue;
    const oppPl = oppLineup?.[r];
    const poolMap = new Map((pl?.pool ?? []).map((p) => [p.champion, p]));
    const vetoedSet = new Set(pl?.vetoed_champions ?? []);
    const oppPoolMap = new Map((oppPl?.pool ?? []).map((p) => [p.champion, p]));
    const roleVuln = getRoleRisk(screenBase, r);

    const roleCands: ShortlistedCand[] = [];
    for (const cm of allChamps) {
      const rp = cm.active_role_probs[r] ?? 0;
      // HARD CONSTRAINT 1: 100% role-legal pro champion (NEVER off-role junk!)
      if (rp < 0.25) continue;
      if (vetoedSet.has(cm.name)) continue;
      if (
        excludedChampions &&
        (excludedChampions.has(`${r}:${cm.name}`) || excludedChampions.has(cm.name))
      ) {
        continue;
      }
      const pe = poolMap.get(cm.name);
      const curG = pe?.games ?? 0;
      // HARD CONSTRAINT 2: Under-practiced scrim target (< 3 pro stage games, aligned with >=3g Comfort Pool SSoT)
      if (curG >= 3 || pe?.coachReady) continue;
      // HARD CONSTRAINT 3: Live in the current patch window. Career picks never excuse a dead pick;
      // a coach who wants one anyway adds it by hand in Practice or the player pool drawer.
      if (cm.patch_presence < SCRIM_MIN_PATCH_PRESENCE) continue;

      const syn = findBestSynergyPartner(cm.name, r);
      const oppG = oppPoolMap.get(cm.name)?.games ?? 0;

      // Pro-coach priority score favoring primary lane staples, current patch meta, verified teammate synergy, and 1-4g ramp
      const primacyBonus = rp >= 0.7 ? 1.45 : rp >= 0.45 ? 1.15 : 0.75;
      const metaScore = cm.patch_presence * 4.2 + Math.log1p(cm.pro_picks) * 0.42 + Math.max(0, cm.elo_adj_edge) * 6.0;
      const synScore = syn
        ? 1.1 + Math.min(2.2, Math.log1p(syn.synergyGames) * 0.38 + Math.min(2.0, syn.synergyLift * 0.25))
        : 0;
      // Starting on a champion is a head start only when it has won at least once.
      const rampBonus = !pe?.wins ? 0 : curG >= 2 ? 0.85 : 0.45;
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
      : `${presenceLabel(c.patchPresencePct / 100, [ourTeam, oppTeam], "active-patch presence")} (${c.proPicks} pro picks).`;
    const repsAway = Math.max(1, 3 - c.currentGames);
    const expNote =
      c.currentGames >= 3
        ? `Currently ${stageRecordFromWr(c.currentGames, (c.currentWrPct ?? 50) / 100)} — already 3+ game comfort; extra scrim reps sharpen late-series priority.`
        : c.currentGames > 0
          ? `Currently ${stageRecordFromWr(c.currentGames, (c.currentWrPct ?? 50) / 100)} — ${repsAway} more stage ${repsAway === 1 ? "game" : "games"} needed for 3-game comfort. Scrims prepare it but do not count as stage games.${c.currentWrPct === 0 ? " No stage win on it yet." : ""}`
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
  // A champion that has only lost on stage never leads the list while another option lowers the risk too.
  const isWinless = (it: ScrimPrescriptionItem) => it.currentGames > 0 && it.currentWrPct === 0;
  const leadIdx = items.findIndex((it) => !isWinless(it) && it.riskReductionPp > 0);
  if (items[0] && isWinless(items[0]) && leadIdx > 0) items.unshift(...items.splice(leadIdx, 1));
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
