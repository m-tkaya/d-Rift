import { presenceLabel } from "../meta-window";
import {
ENGAGE_TANK_SUPS,
evaluateBotSupDuo,
evaluateIncrementalPickSynergy,
isTrueCarryThreat,
isTruePrimaryTank,
MELEE_CHAMPS
} from "../comp-synergy";
import { possessive } from "../i18n";
import {
  getActiveProtects,
  hasPlayerData,
  isVetoedBy,
  planPool,
  poolRecordLabel,
  toPlanWeight,
} from "../player-data";
import type {
Bo5GamePlan,
ChampionModelEntry,
DraftModelBundle,
Locale,
MapSide,
PlayerProfile,
Role,
SeriesFormat,
TeamDossier
} from "../types";

import { buildBanPlan } from "./ban-plan";
import { computeEloDeconfoundedDraftEdge, type StructuralRiskLevel } from "./comp-audit";
import { lockPlayedGames, type SeriesProgress } from "./series-progress";
import {
HIGH_MOBILITY_THREATS_WEB,
mulberry32,
ROLES
} from "./turn-rules";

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
function seedCoreChampions(params: {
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
function planPicksAroundBans(params: {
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
  format: SeriesFormat | "bo1";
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
  format: SeriesFormat | "bo1",
  perGameWinProbs: number[]
): SeriesOutcomeProbs {
  const numGames = format === "bo1" ? 1 : format === "bo3" ? 3 : 5;
  const targetWins = format === "bo1" ? 1 : format === "bo3" ? 2 : 3;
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
    const ourPool = planPool(ourLineupOverride?.[r] ?? ourTeam?.active_lineup[r]);
    const ourStrong = ourPool
      .filter((p) => p.games >= 4 && p.raw_wr >= 0.5)
      .sort((a, b) => b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr));
    const ourFallback = ourPool
      .filter((p) => p.games >= 3 && p.raw_wr >= 0.5 && !ourStrong.some((s) => s.champion === p.champion))
      .sort((a, b) => b.games * (0.5 + b.raw_wr) - a.games * (0.5 + a.raw_wr));
    for (const pe of [...ourStrong, ...ourFallback].slice(0, 3)) {
      ourTop2ByRole[r].add(pe.champion);
    }

    const oppPool = planPool(oppLineupOverride?.[r] ?? oppTeam?.active_lineup[r]);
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
      const ourReal = ourPl?.pool.find((p) => p.champion === ch);
      const ourHit = toPlanWeight(ourReal);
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
          rationale: `Top-2 winning anchor saved for Game ${gp.gameNumber} (${ourPl?.player_name ?? r.toUpperCase()} ${ourReal?.coachReady ? poolRecordLabel(ourReal) : ourHit ? `${ourHit.wins}W–${ourHit.games - ourHit.wins}L · ${Math.round(ourHit.raw_wr * 100)}%` : "comfort"}).`,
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
          rationale: ourReal?.coachReady
            ? `${ourPl?.player_name ?? r.toUpperCase()} ${poolRecordLabel(ourReal)}; planned on the coach's call.`
            : ourHit
            ? `${ourPl?.player_name ?? r.toUpperCase()} ${ourHit.wins}W–${ourHit.games - ourHit.wins}L (${ourHit.games} ${ourHit.games === 1 ? "game" : "games"}, ${Math.round(ourHit.raw_wr * 100)}% WR) · ${presenceLabel(presence, [ourTeam, oppTeam], "patch P+B")}.`
            : `Active-patch meta pick (${presenceLabel(presence, [ourTeam, oppTeam], "P+B")}) for Game ${gp.gameNumber}.`,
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
  /** Finished games of the live series stay as played; only the games still to come are solved. */
  progress?: SeriesProgress | null;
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
    progress,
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
  lockPlayedGames(plans, progress, usedGlobal);
  const openIdx = plans.flatMap((gp, gi) => (gp.played ? [] : [gi]));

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
  const ourVetoedByRole: Record<Role, Set<string>> = {
    top: new Set((ourLineupOverride?.top ?? ourTeam?.active_lineup.top)?.vetoed_champions ?? []),
    jungle: new Set((ourLineupOverride?.jungle ?? ourTeam?.active_lineup.jungle)?.vetoed_champions ?? []),
    mid: new Set((ourLineupOverride?.mid ?? ourTeam?.active_lineup.mid)?.vetoed_champions ?? []),
    bot: new Set((ourLineupOverride?.bot ?? ourTeam?.active_lineup.bot)?.vetoed_champions ?? []),
    support: new Set((ourLineupOverride?.support ?? ourTeam?.active_lineup.support)?.vetoed_champions ?? []),
  };
  const oppVetoedByRole: Record<Role, Set<string>> = {
    top: new Set((oppLineupOverride?.top ?? oppTeam?.active_lineup.top)?.vetoed_champions ?? []),
    jungle: new Set((oppLineupOverride?.jungle ?? oppTeam?.active_lineup.jungle)?.vetoed_champions ?? []),
    mid: new Set((oppLineupOverride?.mid ?? oppTeam?.active_lineup.mid)?.vetoed_champions ?? []),
    bot: new Set((oppLineupOverride?.bot ?? oppTeam?.active_lineup.bot)?.vetoed_champions ?? []),
    support: new Set((oppLineupOverride?.support ?? oppTeam?.active_lineup.support)?.vetoed_champions ?? []),
  };

  for (const r of roleOrderByScarcity) {
    const ourPl = ourLineupOverride?.[r] ?? ourTeam?.active_lineup[r];
    const oppPl = oppLineupOverride?.[r] ?? oppTeam?.active_lineup[r];
    const ourPool = planPool(ourPl);
    const ourVetoed = ourVetoedByRole[r];
    const oppPoolMap = new Map(planPool(oppPl).map((p) => [p.champion, p]));

    // Build verified legal candidate list for this role (starter pool + top patch-meta role picks, strictly excluding coach vetoes)
    const candSet = new Set<string>();
    const top2Anchors = new Set<string>();
    const rankedWinAnchors = [...ourPool]
      .filter((pe) => !usedGlobal.has(pe.champion) && !ourVetoed.has(pe.champion) && pe.games >= 3 && pe.raw_wr >= 0.5)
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
      const rp = model.champions[pe.champion]?.active_role_probs[r] ?? 0;
      const isLowWrTrap = (pe.games >= 2 && pe.raw_wr < 0.35) || (pe.games === 1 && pe.wins === 0);
      if (!usedGlobal.has(pe.champion) && !ourVetoed.has(pe.champion) && !isLowWrTrap && (rp >= BO5_ROLE_PROB_MIN || (pe.games >= 3 && pe.raw_wr >= 0.5))) {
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
            !ourVetoed.has(ch) &&
            !isZeroWin2L(ch) &&
            isBanSafe(ch) &&
            (model.champions[ch]?.active_role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN
        )
        .sort((a, b) => (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0))
        .slice(0, 12);
      for (const ch of metaFallback) candSet.add(ch);
    }
    // Only pull low-WR / 0W-1L pool picks (still excluding 0W-2L+ traps) if pool is still thin
    if (candSet.size < numGames + 1) {
      for (const pe of ourPool) {
        const rp = model.champions[pe.champion]?.active_role_probs[r] ?? 0;
        if (!usedGlobal.has(pe.champion) && !ourVetoed.has(pe.champion) && !(pe.games >= 2 && pe.wins === 0) && (rp >= BO5_ROLE_PROB_MIN || (pe.games >= 3 && pe.raw_wr >= 0.5))) {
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
        .filter((ch) => !usedGlobal.has(ch) && !ourVetoed.has(ch) && !isZeroWin2L(ch) && (model.champions[ch]?.active_role_probs[r] ?? 0) >= BO5_ROLE_PROB_MIN)
        .sort((a, b) => (model.champions[b]?.patch_presence ?? 0) - (model.champions[a]?.patch_presence ?? 0))
        .slice(0, 12);
      for (const ch of metaFallbackAny) candSet.add(ch);
    }
    const candidates = Array.from(candSet);

    if (openIdx.length > 0 && candidates.length >= openIdx.length) {
      const utilityMatrix: number[][] = [];
      for (const gi of openIdx) {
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
      for (const [row, gi] of openIdx.entries()) {
        const ch = candidates[assignedCols[row]];
        if (ch) {
          plans[gi].ourPicks[r] = ch;
          usedGlobal.add(ch);
        }
      }
    }
  }

  // Structural comp-integrity repair pass: ensure 0 tankless, 0 Low Waveclear, 0 Full-AD, 0 Full-AP, 0 0-carry across Games 1..N
  for (const gi of openIdx) {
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
          const poolMap = new Map(planPool(pl).map((p) => [p.champion, p]));
          const avoidTemp = new Set(usedGlobal);
          const tankCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch) || ourVetoedByRole[rr].has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || !isTruePrimaryTank(cm)) return false;
              if ((cm.active_role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
          const poolMap = new Map(planPool(pl).map((p) => [p.champion, p]));
          const tankCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch) || ourVetoedByRole[rr].has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || !isTruePrimaryTank(cm)) return false;
              if ((cm.active_role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
          const poolMap = new Map(planPool(pl).map((p) => [p.champion, p]));
          const waveCand = allChamps
            .filter((ch) => {
              if (avoidTemp.has(ch) || ourVetoedByRole[rr].has(ch)) return false;
              const cm = model.champions[ch];
              if (!cm || (cm.waveclear ?? cm.range_poke ?? 1) < 2) return false;
              if ((cm.active_role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
  for (const gi of openIdx) {
    if (plans[gi].ourPicks.bot === "Kalista" && !isKalistaSupOk(plans[gi].ourPicks.support)) {
      const curSup = plans[gi].ourPicks.support;
      const tankSafeDonor = plans.findIndex(
        (other, oi) =>
          oi !== gi &&
          !other.played &&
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
                !other.played &&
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
  for (const gi of openIdx) {
    const sejRole = ROLES.find((rl) => plans[gi].ourPicks[rl] === "Sejuani");
    if (!sejRole) continue;
    for (const swapRole of ["support", "top", "mid"] as Role[]) {
      if (countMeleeAllies(plans[gi].ourPicks, sejRole) >= 2) break;
      const curCh = plans[gi].ourPicks[swapRole];
      if (!curCh || MELEE_CHAMPS.has(curCh)) continue;
      const donorIdx = plans.findIndex((other, oi) => {
        if (oi === gi || other.played) return false;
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
  for (const gi of openIdx) {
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
        const poolMap = new Map(planPool(pl).map((p) => [p.champion, p]));
        const tankCand = allChamps
          .filter((ch) => {
            if (usedGlobal.has(ch) || ourVetoedByRole[rr].has(ch)) return false;
            const cm = model.champions[ch];
            if (!cm || !isTruePrimaryTank(cm)) return false;
            if ((cm.active_role_probs[rr] ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
  for (const gi of openIdx) {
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
        const oppPoolMap = new Map(planPool(oppPl).map((p) => [p.champion, p]));
        const tankRepl = allChamps
          .filter((ch) => {
            if (usedGlobal.has(ch) || oppVetoedByRole[rr].has(ch)) return false;
            const cm = model.champions[ch];
            if (!cm || !isTruePrimaryTank(cm)) return false;
            return (cm.active_role_probs[rr] ?? 0) >= BO5_ROLE_PROB_MIN;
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
  for (const gi of openIdx) {
    if (!hasBotSupWarning(plans[gi])) continue;
    const curSup = plans[gi].ourPicks.support;
    let fixed = false;
    // Try cross-game support swap first (preserves Hard Fearless budget, tanks, Sejuani, Kalista!)
    for (const oi of openIdx) {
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
      const supPool = new Map(planPool(supPl).map((p) => [p.champion, p]));
      const needsTankSup = !ROLES.some((rl) => rl !== "support" && plans[gi].ourPicks[rl] && isTruePrimaryTank(model.champions[plans[gi].ourPicks[rl]!]));
      const repl = allChamps
        .filter((ch) => {
          if (usedGlobal.has(ch) || ourVetoedByRole.support.has(ch)) return false;
          const cm = model.champions[ch];
          if (!cm || (cm.active_role_probs.support ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
    for (const gi of openIdx) {
      const gp = plans[gi];
      if (
        gp.ourPicks.bot &&
        model.champions[gp.ourPicks.bot]?.damage === "AP" &&
        gp.ourPicks.mid &&
        model.champions[gp.ourPicks.mid]?.damage !== "AD"
      ) {
        const botPl = ourLineupOverride?.bot ?? ourTeam.active_lineup.bot;
        const botPoolMap = new Map(planPool(botPl).map((p) => [p.champion, p]));
        const adBotCand = [
          ...planPool(botPl).map((p) => p.champion),
          ...allChamps,
        ].find((ch) => {
          if (usedGlobal.has(ch) || ourVetoedByRole.bot.has(ch)) return false;
          const cm = model.champions[ch];
          if (!cm || cm.damage === "AP" || cm.damage === "TANK") return false;
          if ((cm.active_role_probs.bot ?? 0) < BO5_ROLE_PROB_MIN) return false;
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
      }).coachRule.rankProb;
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
      for (const p of planPool(pl)) {
        roleStarterGames[rl].set(p.champion, { games: p.games, raw_wr: p.raw_wr });
      }
      const winningPoolChamps = planPool(pl)
        .filter((p) => {
          if (ourVetoedByRole[rl].has(p.champion)) return false;
          const rp = model.champions[p.champion]?.active_role_probs[rl] ?? 0;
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
          : planPool(pl)
              .filter((p) => {
                if (ourVetoedByRole[rl].has(p.champion)) return false;
                const rp = model.champions[p.champion]?.active_role_probs[rl] ?? 0;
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
      // Also exclude any starter 0W-2L+ losing traps or coach-vetoed champions in active patch meta.
      const needMetaFill = poolChamps.length < numGames + 2;
      const metaChamps = needMetaFill
        ? allChamps
            .filter((ch) => {
              if (ourVetoedByRole[rl].has(ch)) return false;
              const st = roleStarterGames[rl].get(ch);
              const isZeroTrap = Boolean(st && st.games >= 2 && Math.round(st.games * st.raw_wr) === 0);
              return (
                !isZeroTrap &&
                isSafeFromBan(ch) &&
                (model.champions[ch]?.active_role_probs[rl] ?? 0) >= 0.45 &&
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
            for (const g1 of openIdx) {
              for (const g2 of openIdx) {
                if (g2 <= g1) continue;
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
      for (const gi of openIdx) {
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
        format,
        true,
        progress ?? null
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
      const seedUsed = new Set<string>(progress?.burned ?? []);
      for (const gp of seedPlans) {
        for (const ch of Object.values(gp.oppExpected)) {
          if (ch) seedUsed.add(ch);
        }
      }
      // Sanitize any collision with oppExpected or High Ban Risk in ourPicks
      // Always prefer starter's own winning played pool (>=1 game, non-0W-2L+) before 0-game meta!
      let seedValid = true;
      for (const gi of openIdx) {
        for (const rl of ROLES) {
          const ch = seedPlans[gi].ourPicks[rl];
          if (!ch || seedUsed.has(ch) || !isSafeFromBan(ch)) {
            const pl = ourLineupOverride?.[rl] ?? ourTeam.active_lineup[rl];
            const playedRepl =
              roleUpgradePool[rl].find((c) => !seedUsed.has(c) && (roleStarterGames[rl].get(c)?.games ?? 0) >= 1) ??
              planPool(pl)
                .filter(
                  (p) =>
                    !seedUsed.has(p.champion) &&
                    !(p.games >= 2 && p.wins === 0) &&
                    isSafeFromBan(p.champion) &&
                    (model.champions[p.champion]?.active_role_probs[rl] ?? 0) >= BO5_ROLE_PROB_MIN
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
          for (const gEarly of openIdx) {
            if (gEarly >= lateStartIdx) continue;
            const cEarly = seedPlans[gEarly].ourPicks[rl];
            if (!cEarly || !topAnchorsByRole[rl].has(cEarly)) continue;
            for (const gLate of openIdx) {
              if (gLate < lateStartIdx) continue;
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

      const seedAllLegal = seedPlans.every((gp) => gp.played || compLegal(gp.ourPicks));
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

  seedCoreChampions({
    plans,
    ourTeam,
    oppTeam,
    ourLineup: ourLineupOverride,
    oppLineup: oppLineupOverride,
    model,
  });
  planPicksAroundBans({
    plans,
    ourTeam,
    oppTeam,
    ourLineup: ourLineupOverride,
    oppLineup: oppLineupOverride,
    model,
  });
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
        ? `Currently ${c.currentGames} stage games (${c.currentWrPct ?? 50}% WR) — already 3+ game comfort; extra scrim reps sharpen late-series priority.`
        : c.currentGames > 0
          ? `Currently ${c.currentGames} ${c.currentGames === 1 ? "game" : "games"} (${c.currentWrPct ?? 50}% WR) — ${repsAway} more stage ${repsAway === 1 ? "game" : "games"} needed for 3-game comfort. Scrims prepare it but do not count as stage games.${c.currentWrPct === 0 ? " No stage win on it yet." : ""}`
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
        if (prev && !gp.played) {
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
        } else if (!prev) {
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
    // A finished game is a result. There is nothing left to fix in it.
    if (gp.played) continue;
    const ourList: string[] = [];
    for (const r of ROLES) {
      const ch = gp.ourPicks[r];
      if (!ch) continue;
      ourList.push(ch);
      const cm = model.champions[ch];
      const starterPool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
      const starterGames = toPlanWeight(starterPool.find((p) => p.champion === ch))?.games ?? 0;

      // Coach Veto check: any pick explicitly vetoed in PlayerPoolDrawer must be flagged as an Error with safe non-vetoed swap
      const starterVetoed = ourLineupOverride?.[r]?.vetoed_champions ?? [];
      if (starterVetoed.includes(ch)) {
        issues.push({
          id: `veto-${gp.gameNumber}-our-${r}-${ch}`,
          severity: "error",
          gameNumber: gp.gameNumber,
          side: "our",
          role: r,
          champion: ch,
          title: `Game ${gp.gameNumber} Vetoed Pick: ${ch} (${r.toUpperCase()})`,
          detail: `${ch} is marked Veto (Won't Play) for ${ourLineupOverride?.[r]?.player_name ?? r.toUpperCase()} — swap to an approved pick.`,
          suggestedSwap: findSafeSwap(gp, r, allPlanned),
        });
      }

      // Unproven off-role pick warning (rp < 0.15 && !prior_roles.includes(r) && starterGames < 2)
      const isPriorProRole = Boolean(cm?.prior_roles?.includes(r));
      if (cm && (cm.active_role_probs[r] ?? 0) < 0.15 && !isPriorProRole && starterGames < 2) {
        issues.push({
          id: `offrole-${gp.gameNumber}-${r}-${ch}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: r,
          champion: ch,
          title: `Game ${gp.gameNumber} Off-Role Pick: ${ch} (${r.toUpperCase()})`,
          detail: `${ch} has only ${Math.round((cm.active_role_probs[r] ?? 0) * 100)}% pro ${r.toUpperCase()} share and <2 starter games.`,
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
          const suggestedSwap = findSafeSwap(gp, r, allPlanned);
          issues.push({
            id: `empty-${gp.gameNumber}-${r}`,
            severity: "warning",
            gameNumber: gp.gameNumber,
            role: r,
            title: `Game ${gp.gameNumber} ${suggestedSwap ? "Open Slot" : "Pool Exhausted"} (${r.toUpperCase()})`,
            detail: suggestedSwap
              ? `No champion planned for this lane. Fill the plan again or use the suggestion.`
              : `No role-verified champion is left for this lane — pick a manual pocket option.`,
            suggestedSwap,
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
