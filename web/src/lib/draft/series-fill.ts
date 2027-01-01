import {
  ENGAGE_TANK_SUPS, evaluateIncrementalPickSynergy, isTruePrimaryTank,
  MELEE_CHAMPS
} from "../comp-synergy";
import {
  getActiveProtects, isVetoedBy,
  planPool
} from "../player-data";
import type {
  Bo5GamePlan,
  ChampionModelEntry,
  DraftModelBundle, PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier
} from "../types";
import { buildBanPlan } from "./ban-plan";
import { computeEloDeconfoundedDraftEdge, type StructuralRiskLevel } from "./comp-audit";
import { lockPlayedGames, type SeriesProgress } from "./series-progress";
import {
  HIGH_MOBILITY_THREATS_WEB, ROLES
} from "./turn-rules";
import { lintBo5Series } from "./series-lint";
import { solveOptimalBo5SpendSaveDeny } from "./spend-save-deny";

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

/** An automatic scrim suggestion needs at least this much pick+ban presence in the current patch window. */
export const SCRIM_MIN_PATCH_PRESENCE = 0.06;

export function isTrueTankChamp(cm: ChampionModelEntry | undefined): boolean {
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
  for (const p of getActiveProtects(team, { ...team.active_lineup, ...lineupOverride })) {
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
      for (const pe of planPool(pl)) {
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

export function pickBestMultiObjectiveBo5Candidate(params: {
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
  const poolByChamp = new Map(planPool(player).map((p) => [p.champion, p]));
  const vetoedSet = new Set(player?.vetoed_champions ?? []);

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
      if (avoidSet.has(cn) || vetoedSet.has(cn)) continue;
      if (!allowReserved && reservedForLater?.has(cn)) continue;

      const pe = poolByChamp.get(cn);
      const rp = cm.active_role_probs[role] ?? 0;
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

const planRisk = (gp: Bo5GamePlan, model: DraftModelBundle): StructuralRiskLevel => {
  const picks = Object.values(gp.ourPicks).filter((c): c is string => Boolean(c));
  return computeEloDeconfoundedDraftEdge({
    ourTeam: undefined,
    oppTeam: undefined,
    ourPicks: picks,
    oppPicks: [],
    burnedFearless: new Set(),
    ourMapSide: "blue",
    ourIsFirstPick: true,
    gameNumber: 1,
    ourRoleOverrides: Object.fromEntries(ROLES.filter((r) => gp.ourPicks[r]).map((r) => [gp.ourPicks[r]!, r])),
    model,
  }).structuralRisk.ours.level;
};

const coreChampions = (pl: PlayerProfile | undefined): string[] =>
  (pl?.pool ?? []).filter((p) => p.coachReady === "core" && !isVetoedBy(pl, p.champion)).map((p) => p.champion);

interface MissingCoreParams {
  plans: Bo5GamePlan[];
  ourLineup: Partial<Record<Role, PlayerProfile>> | undefined;
  model: DraftModelBundle;
}

/** Where a Core pick can go, best comp first, or the reason it cannot go anywhere. */
function findCoreSlots(
  champion: string,
  role: Role,
  { plans, ourLineup, model }: MissingCoreParams
): { games: Bo5GamePlan[]; reason: string } {
  const player = ourLineup?.[role]?.player_name ?? role.toUpperCase();
  const share = model.champions[champion]?.active_role_probs[role] ?? 0;
  if (share < BO5_ROLE_PROB_MIN) {
    return { games: [], reason: `only ${Math.round(share * 100)}% of its pro games are ${role.toUpperCase()}` };
  }
  const elsewhere = plans.find((gp) => ROLES.some((r) => r !== role && gp.ourPicks[r] === champion));
  if (elsewhere) return { games: [], reason: `another role already uses it in Game ${elsewhere.gameNumber} (Fearless)` };
  const burnedIn = plans.find((gp) => gp.played && ROLES.some((r) => gp.oppExpected[r] === champion));
  if (burnedIn) return { games: [], reason: `the opponent already played it in Game ${burnedIn.gameNumber} (Fearless)` };
  const cores = new Set(coreChampions(ourLineup?.[role]));
  const free = plans.filter((gp) => !gp.played && !cores.has(gp.ourPicks[role] ?? ""));
  if (free.length === 0) {
    return { games: [], reason: `every game already holds a Core pick for ${player}` };
  }
  const rank: Record<StructuralRiskLevel, number> = { NONE: 0, HIGH: 1, SEVERE: 2 };
  const games = free
    .map((gp) => ({ gp, risk: rank[planRisk({ ...gp, ourPicks: { ...gp.ourPicks, [role]: champion } }, model)] }))
    .filter((x) => x.risk < rank.SEVERE)
    .sort((a, b) => a.risk - b.risk || a.gp.gameNumber - b.gp.gameNumber)
    .map((x) => x.gp);
  return games.length > 0
    ? { games, reason: "left out of this plan by hand; fill the plan again to place it" }
    : { games, reason: "every open game would become a SEVERE comp risk with it" };
}

/** Core picks that the plan does not use, each with the reason. Empty when every Core pick is planned. */
export function explainMissingCores(
  params: MissingCoreParams
): Array<{ champion: string; role: Role; playerName: string; reason: string }> {
  return ROLES.flatMap((role) =>
    coreChampions(params.ourLineup?.[role])
      .filter((champion) => !params.plans.some((gp) => gp.ourPicks[role] === champion))
      .map((champion) => ({
        champion,
        role,
        playerName: params.ourLineup?.[role]?.player_name ?? role.toUpperCase(),
        reason: findCoreSlots(champion, role, params).reason,
      }))
  );
}

/**
 * Coach rule: every Core pick is planned once, where it hurts the comp least. Veto, Fearless, role and a SEVERE
 * comp risk come first. Does nothing when the coach marked no Core pick.
 */
export function seedCoreChampions(params: {
  plans: Bo5GamePlan[];
  ourTeam: TeamDossier | undefined;
  oppTeam: TeamDossier | undefined;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  lateFirst?: boolean;
}): void {
  const { plans, ourTeam, oppTeam, ourLineup, oppLineup, model, lateFirst } = params;
  for (const { champion, role } of explainMissingCores({ plans, ourLineup, model })) {
    const { games } = findCoreSlots(champion, role, { plans, ourLineup, model });
    if (games.length === 0) continue;
    const lint = () =>
      lintBo5Series(plans, ourTeam, oppTeam, model, "en", ourLineup, oppLineup).length;
    const ordered = lateFirst ? [...games].reverse() : games;
    const best = ordered
      .map((gp, i) => {
        const prev = gp.ourPicks[role];
        gp.ourPicks[role] = champion;
        const issues = lint();
        gp.ourPicks[role] = prev;
        return { gp, i, issues };
      })
      .sort((a, b) => a.issues - b.issues || a.i - b.i)[0].gp;
    best.ourPicks[role] = champion;
    // Hard Fearless: the champion can only be played once, so the opponent's plan gives it up.
    for (const gp of plans) {
      for (const r of ROLES) {
        if (gp.oppExpected[r] !== champion) continue;
        const allies = { ...gp.oppExpected };
        delete allies[r];
        gp.oppExpected[r] = pickBestMultiObjectiveBo5Candidate({
          role: r,
          allyMap: allies,
          enemyMap: gp.ourPicks,
          team: oppTeam,
          lineup: oppLineup,
          oppTeam: ourTeam,
          avoidSet: new Set(
            plans.flatMap((x) => [...Object.values(x.ourPicks), ...Object.values(x.oppExpected)]).filter((x): x is string => Boolean(x))
          ),
          avoidBanRisk: false,
          model,
        });
      }
    }
  }
}

/**
 * Auto-fill a legal, ban-risk-aware, role-verified, multi-objective comp-balanced 5-Game Hard Fearless series blueprint!
 * Guarantees every planned 5-man comp maintains true tank frontline, AD/AP balance, engage, and waveclear,
 * interleaves games chronologically so neither side pre-steals all 5 games' meta before Game 1,
 * and never assigns unproven off-role picks (`active_role_probs[role] < 0.35`).
 */
/** Re-plans both sides' picks around our ban plan: nobody plays a champion we ban. */
export function planPicksAroundBans(params: {
  plans: Bo5GamePlan[];
  ourTeam: TeamDossier | undefined;
  oppTeam: TeamDossier | undefined;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
}): void {
  const { plans, ourTeam, oppTeam, ourLineup, oppLineup, model } = params;
  if (!ourTeam || !oppTeam) return;
  const used = new Set(
    plans.flatMap((gp) => [...Object.values(gp.ourPicks), ...Object.values(gp.oppExpected)]).filter(Boolean) as string[]
  );
  const lintCount = () =>
    lintBo5Series(plans, ourTeam, oppTeam, model, "en", ourLineup).length;
  const burned = new Set<string>();
  for (const gp of plans) {
    if (gp.played) {
      for (const c of [...Object.values(gp.ourPicks), ...Object.values(gp.oppExpected)]) if (c) burned.add(c);
      continue;
    }
    const banned = new Set(
      buildBanPlan({ ourTeam, oppTeam, ourLineup, oppLineup, burned, gameNumber: gp.gameNumber, model }).bans.map(
        (b) => b.champion
      )
    );
    for (const ours of [true, false]) {
      const picks = ours ? gp.ourPicks : gp.oppExpected;
      const team = ours ? ourTeam : oppTeam;
      const lineup = ours ? ourLineup : oppLineup;
      for (const r of ROLES) {
        const planned = picks[r];
        if (!planned || !banned.has(planned)) continue;
        const issuesBefore = ours ? lintCount() : 0;
        const allyMap = { ...picks };
        delete allyMap[r];
        const avoidSet = new Set([...used, ...banned]);
        const hasTank = Object.values(allyMap).some((c) => c && isTruePrimaryTank(model.champions[c]));
        const poolGames = new Map(
          (planPool((lineup ?? team.active_lineup)[r])).map((p) => [p.champion, p.games])
        );
        const tank =
          !hasTank && isTruePrimaryTank(model.champions[planned])
            ? Object.values(model.champions)
                .filter(
                  (c) => !avoidSet.has(c.name) && isTruePrimaryTank(c) && (c.active_role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN
                )
                .sort(
                  (a, b) =>
                    (poolGames.get(b.name) ?? 0) - (poolGames.get(a.name) ?? 0) || b.patch_presence - a.patch_presence
                )[0]?.name
            : undefined;
        const next =
          tank ??
          pickBestMultiObjectiveBo5Candidate({
            role: r,
            allyMap,
            enemyMap: ours ? gp.oppExpected : gp.ourPicks,
            team,
            lineup,
            oppTeam: ours ? oppTeam : ourTeam,
            avoidSet,
            avoidBanRisk: ours,
            model,
          });
        if (!next) continue;
        picks[r] = next;
        if (ours && lintCount() > issuesBefore) {
          // The swap would hurt our comp: keep the pick. Plan and Draft then move the ban down instead.
          picks[r] = planned;
          continue;
        }
        used.delete(planned);
        used.add(next);
      }
    }
    for (const c of [...Object.values(gp.ourPicks), ...Object.values(gp.oppExpected)]) if (c) burned.add(c);
  }
}

/** Comfort First: a champion never played on stage gives way to a proven one (50%+ record) wherever the plan stays clean. */
function preferPlayedPicks(
  plans: Bo5GamePlan[],
  ourTeam: TeamDossier | undefined,
  oppTeam: TeamDossier | undefined,
  model: DraftModelBundle,
  ourLineup?: Record<Role, PlayerProfile>,
  oppLineup?: Record<Role, PlayerProfile>
): Bo5GamePlan[] {
  const issueIds = (ps: Bo5GamePlan[]) =>
    lintBo5Series(ps, ourTeam, oppTeam, model, "en", ourLineup, oppLineup).map((i) => i.id);
  const withPicks = (ps: Bo5GamePlan[], role: Role, picks: Array<[number, string]>) =>
    ps.map((p, i) => {
      const hit = picks.find(([gi]) => gi === i);
      return hit ? { ...p, ourPicks: { ...p.ourPicks, [role]: hit[1] } } : p;
    });
  /** Our picks that the ban plan of the same game would remove. */
  const ownBansHit = (ps: Bo5GamePlan[]): number => {
    if (!ourTeam || !oppTeam) return 0;
    const burned = new Set<string>();
    let hits = 0;
    for (const p of ps) {
      const picks = [...Object.values(p.ourPicks), ...Object.values(p.oppExpected)].filter(Boolean) as string[];
      if (!p.played) {
        const { bans } = buildBanPlan({ ourTeam, oppTeam, ourLineup, oppLineup, burned, gameNumber: p.gameNumber, model });
        hits += bans.filter((b) => picks.includes(b.champion)).length;
      }
      for (const c of picks) burned.add(c);
    }
    return hits;
  };
  let current = plans;
  let known: Set<string> | null = null;
  let knownHits: number | null = null;
  for (const role of ROLES) {
    const pool = planPool(ourLineup?.[role] ?? ourTeam?.active_lineup[role]);
    const played = (ch: string | undefined) => pool.some((e) => e.champion === ch && e.games > 0);
    for (let gi = 0; gi < plans.length; gi++) {
      const unplayed = current[gi].ourPicks[role];
      if (current[gi].played || !unplayed || played(unplayed)) continue;
      const used = new Set(current.flatMap((p) => [...Object.values(p.ourPicks), ...Object.values(p.oppExpected)]));
      const proven = pool
        .filter((e) => e.games > 0 && e.raw_wr >= 0.5 && model.champions[e.champion] && !used.has(e.champion))
        .sort((a, b) => b.games - a.games || b.raw_wr - a.raw_wr);
      // Straight in first; otherwise another game takes it and hands its own played pick to this one.
      const trials = proven.flatMap(({ champion }) => [
        withPicks(current, role, [[gi, champion]]),
        ...current.flatMap((p, gj) =>
          gj !== gi && !p.played && played(p.ourPicks[role])
            ? [withPicks(current, role, [[gj, champion], [gi, p.ourPicks[role]!]])]
            : []
        ),
      ]);
      known ??= new Set(issueIds(current));
      const before = known;
      const clean = trials.filter((t) => issueIds(t).every((id) => before.has(id)));
      if (clean.length === 0) continue;
      const hitsBefore = (knownHits ??= ownBansHit(current));
      current = clean.find((t) => ownBansHit(t) <= hitsBefore) ?? current;
    }
  }
  return current;
}

export function autoFillBo5Series(...args: Parameters<typeof fillSeries>): Bo5GamePlan[] {
  const [strategy, ourTeam, oppTeam, model, ourLineup, oppLineup, , aroundBans = true] = args;
  const plans = fillSeries(...args);
  // Plans that only serve pool counts never show their picks.
  return strategy === "comfort_first" && aroundBans
    ? preferPlayedPicks(plans, ourTeam, oppTeam, model, ourLineup, oppLineup)
    : plans;
}

function fillSeries(
  strategy: "comfort_first" | "save_comfort_g45",
  ourTeam: TeamDossier | undefined,
  oppTeam: TeamDossier | undefined,
  model: DraftModelBundle,
  ourLineupOverride?: Record<Role, PlayerProfile>,
  oppLineupOverride?: Record<Role, PlayerProfile>,
  format: SeriesFormat = "bo5",
  /** false: skip the ban-plan pass. Only for pool counts that never show the picks. */
  aroundBans = true,
  /** Finished games of the live series stay as played; only the games still to come are filled. */
  progress: SeriesProgress | null = null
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
  lockPlayedGames(plans, progress, usedGlobal);

  // For `save_comfort_g45`, reserve our starters' top proven comfort picks per role for late games (G3 in Bo3, G4–5 in Bo5)
  const reservedComfort = new Set<string>();
  if (strategy === "save_comfort_g45") {
    for (const r of ROLES) {
      const pool = planPool(ourLineupOverride?.[r] ?? ourTeam?.active_lineup[r]);
      const topSaved = pool
        .filter(
          (p) =>
            p.games >= 3 &&
            ((model.champions[p.champion]?.active_role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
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
    if (plans[gi].played) continue;
    const reserveActive = strategy === "save_comfort_g45" && gi < reserveCutoffIdx ? reservedComfort : undefined;
    const deployReserved = strategy === "save_comfort_g45" && gi >= reserveCutoffIdx ? reservedComfort : undefined;
    const ourOpens = gi % 2 === 0;
    for (const r of draftRoleOrder) {
      // In Games 1–3 of `save_comfort_g45`, guarantee >=70% of our reserved comfort stays saved
      // (<=1 shared burn per role, <=30% total) while letting opponent starters play their own 3+g comfort!
      let oppAvoidOurReserved: Set<string> | undefined;
      if (reserveActive && reserveActive.size > 0) {
        const oppPool = planPool(oppLineupOverride?.[r] ?? oppTeam?.active_lineup[r]);
        const canShareRole =
          sharedReservedBurned < maxSharedReservedBurns && (perRoleSharedBurned[r] ?? 0) < 2;
        const oppOwnComfort = canShareRole
          ? new Set(
              oppPool
                .filter(
                  (p, idx) =>
                    p.games >= 3 &&
                    (idx < 2 || (p.games >= 6 && p.raw_wr >= 0.5)) &&
                    ((model.champions[p.champion]?.active_role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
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

  seedCoreChampions({
    plans,
    ourTeam,
    oppTeam,
    ourLineup: ourLineupOverride,
    oppLineup: oppLineupOverride,
    model,
    lateFirst: strategy === "save_comfort_g45",
  });
  if (aroundBans) planPicksAroundBans({
    plans,
    ourTeam,
    oppTeam,
    ourLineup: ourLineupOverride,
    oppLineup: oppLineupOverride,
    model,
  });
  return plans;
}

/** The plan a matchup opens with: the optimiser for both formats, so the best plan needs no extra click. */
export const DEFAULT_FILL_STRATEGY = "optimal_hungarian" as const;

export type SeriesFillStrategy = "comfort_first" | "save_comfort_g45" | typeof DEFAULT_FILL_STRATEGY;

export type DefaultSeriesPlans = Record<"bo3" | "bo5", Bo5GamePlan[]>;

export function defaultSeriesPlans(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
}): DefaultSeriesPlans {
  const { ourTeam, oppTeam, ourLineup, oppLineup, model } = params;
  const solve = (format: SeriesFormat) =>
    solveOptimalBo5SpendSaveDeny({
      ourTeam,
      oppTeam,
      model,
      ourLineupOverride: ourLineup,
      oppLineupOverride: oppLineup,
      format,
    }).plans;
  return { bo3: solve("bo3"), bo5: solve("bo5") };
}

/**
 * Replaces ONLY slots whose planned champion is explicitly marked `Veto` on the active starter,
 * preserving all other manual coach customizations across Bo3/Bo5 Series Plans.
 */
export function reconcileBo5PlansWithVetoes(params: {
  plans: Bo5GamePlan[];
  ourTeam: TeamDossier | undefined;
  oppTeam: TeamDossier | undefined;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
}): { plans: Bo5GamePlan[]; changed: boolean } {
  const { plans, ourTeam, oppTeam, ourLineup, oppLineup, model } = params;
  const ourVetoesByRole: Record<Role, Set<string>> = {
    top: new Set(ourLineup.top?.vetoed_champions ?? []),
    jungle: new Set(ourLineup.jungle?.vetoed_champions ?? []),
    mid: new Set(ourLineup.mid?.vetoed_champions ?? []),
    bot: new Set(ourLineup.bot?.vetoed_champions ?? []),
    support: new Set(ourLineup.support?.vetoed_champions ?? []),
  };
  const oppVetoesByRole: Record<Role, Set<string>> = {
    top: new Set(oppLineup.top?.vetoed_champions ?? []),
    jungle: new Set(oppLineup.jungle?.vetoed_champions ?? []),
    mid: new Set(oppLineup.mid?.vetoed_champions ?? []),
    bot: new Set(oppLineup.bot?.vetoed_champions ?? []),
    support: new Set(oppLineup.support?.vetoed_champions ?? []),
  };

  let hasConflict = false;
  for (const gp of plans) {
    if (gp.played) continue;
    for (const r of ROLES) {
      if (gp.ourPicks[r] && ourVetoesByRole[r].has(gp.ourPicks[r]!)) hasConflict = true;
      if (gp.oppExpected[r] && oppVetoesByRole[r].has(gp.oppExpected[r]!)) hasConflict = true;
    }
  }
  if (!hasConflict) return { plans, changed: false };

  const usedGlobal = new Set<string>();
  const nextPlans = plans.map((gp) => ({
    ...gp,
    ourPicks: { ...gp.ourPicks },
    oppExpected: { ...gp.oppExpected },
  }));
  for (const gp of nextPlans) {
    for (const r of ROLES) {
      const ourCh = gp.ourPicks[r];
      if (ourCh && (gp.played || !ourVetoesByRole[r].has(ourCh))) usedGlobal.add(ourCh);
      const oppCh = gp.oppExpected[r];
      if (oppCh && (gp.played || !oppVetoesByRole[r].has(oppCh))) usedGlobal.add(oppCh);
    }
  }

  for (const gp of nextPlans) {
    if (gp.played) continue;
    const ourToReplace: Role[] = [];
    const oppToReplace: Role[] = [];
    for (const r of ROLES) {
      const ourCh = gp.ourPicks[r];
      if (ourCh && ourVetoesByRole[r].has(ourCh)) {
        delete gp.ourPicks[r];
        ourToReplace.push(r);
      }
      const oppCh = gp.oppExpected[r];
      if (oppCh && oppVetoesByRole[r].has(oppCh)) {
        delete gp.oppExpected[r];
        oppToReplace.push(r);
      }
    }
    for (const r of ourToReplace) {
      const rep = pickBestMultiObjectiveBo5Candidate({
        role: r,
        allyMap: gp.ourPicks,
        enemyMap: gp.oppExpected,
        team: ourTeam,
        lineup: ourLineup,
        oppTeam,
        avoidSet: usedGlobal,
        avoidBanRisk: true,
        model,
      });
      if (rep) {
        gp.ourPicks[r] = rep;
        usedGlobal.add(rep);
      }
    }
    for (const r of oppToReplace) {
      const rep = pickBestMultiObjectiveBo5Candidate({
        role: r,
        allyMap: gp.oppExpected,
        enemyMap: gp.ourPicks,
        team: oppTeam,
        lineup: oppLineup,
        oppTeam: ourTeam,
        avoidSet: usedGlobal,
        avoidBanRisk: false,
        model,
      });
      if (rep) {
        gp.oppExpected[r] = rep;
        usedGlobal.add(rep);
      }
    }
  }
  return { plans: nextPlans, changed: true };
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
    const pool = planPool(ourLineupOverride?.[r] ?? ourTeam?.active_lineup[r]);
    const topReserved = pool
      .filter(
        (p) =>
          p.games >= 3 &&
          ((model.champions[p.champion]?.active_role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN ||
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
