import { presenceLabel } from "../meta-window";
import {
  BALL_DELIVERY_PARTNERS,
  ENGAGE_TANK_SUPS,
  evaluateCompSynergySide,
  evaluateIncrementalPickSynergy,
  HIGH_ECON_CARRIES,
  HYPER_CARRY_BOTS,
  isTruePrimaryTank, LUCIAN_ENABLERS,
  MELEE_CHAMPS,
  PASSIVE_ENCHANTERS,
  PEEL_WARDEN_SUPS
} from "../comp-synergy";
import { possessive } from "../i18n";
import {
  getActiveProtects,
  isPlanPick,
  isPlanReadyEntry, stageRecordFromWr
} from "../player-data";
import type {
  DraftModelBundle,
  DraftTurnSlot, Locale,
  MapSide,
  PlayerProfile,
  Role, TeamDossier
} from "../types";
import { computeEloDeconfoundedDraftEdge, evalCompScoreAndDiag } from "./comp-audit";
import {
  getCachedAiLookups,
  HIGH_MOBILITY_THREATS_WEB, mulberry32,
  resolveTeamRolesAndFlex,
  ROLES
} from "./turn-rules";
import { evalRoleScopedRosterFit } from "./roster-fit";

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
          (p) => isPlanReadyEntry(p) && !unavailable.has(p.champion)
        ).length;
        const bSurv = (userLineup[b]?.pool ?? []).filter(
          (p) => isPlanReadyEntry(p) && !unavailable.has(p.champion)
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
    const openComfort = (pl?.pool ?? []).filter((p) => isPlanReadyEntry(p) && !unavailable.has(p.champion)).length;
    let openMeta = 0;
    for (let i = 0; i < allChamps.length; i++) {
      const c = allChamps[i];
      if (!unavailable.has(c.name) && (c.active_role_probs[r] ?? 0) >= 0.35 && c.patch_presence >= 0.16) {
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
    }).coachRule.netEdgePct;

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
    const aiProtectedOpen = new Set<string>(
      getActiveProtects(aiTeam, aiLineup)
        .filter((p) => (aiOpen[p.role] ?? 0) >= 0.4)
        .map((p) => p.champion)
    );
    const aiTopComfortOpen = new Set<string>();
    const aiProvenComfortOpen = new Set<string>();
    for (const r of ROLES) {
      if ((aiOpen[r] ?? 0) < 0.4) continue;
      const goodPool = (aiLineup[r]?.pool ?? []).filter(
        (p) => isPlanPick(p, 2, 0.45) && !unavailable.has(p.champion)
      );
      goodPool.slice(0, 3).forEach((p) => aiTopComfortOpen.add(p.champion));
      for (const p of aiLineup[r]?.pool ?? []) {
        if ((isPlanPick(p, 3, 0.48)) || (p.games >= 2 && p.hot_streak && p.raw_wr >= 0.5)) {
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
          ((cm.active_role_probs[scenarioTargetRole] ?? 0) >= 0.25 ||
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
      let reason = `${targetRole.toUpperCase()} open — high patch priority (${presenceLabel(cm.patch_presence, [aiTeam, userTeam])})`;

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
          `Protects ${possessive(aiTeam.team_name)} locked ${protectedAlly} (+${(protectEdge * 100).toFixed(1)}% matchup edge${protectGd14 && protectGd14 >= 150 ? `, +${protectGd14}g @14m` : ""})`,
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
            ? `Denies ${possessive(userEval.player)} open ${targetRole.toUpperCase()} threat (${stageRecordFromWr(userEval.games, userEval.rawWr)})`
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
      return Boolean(pe && isPlanPick(pe, 3, 0.5));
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
        ? `${aiEval.player} (${stageRecordFromWr(aiEval.games, aiEval.rawWr)})`
        : aiEval.player && aiEval.games === 0
          ? `0 games ${aiEval.player} · Meta Reach`
          : "";
    let category: ContextualAiCategory = "meta_contest";
    let reason =
      aiEval.player && aiEval.games >= 2
        ? `${possessive(aiEval.player)} ${targetRole.toUpperCase()} pool (${stageRecordFromWr(aiEval.games, aiEval.rawWr)})`
        : `Strong patch pick for ${targetRole.toUpperCase()} (${presenceLabel(cm.patch_presence, [aiTeam, userTeam])})${playerTag ? ` · ${playerTag}` : ""}`;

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
      reason = `Counters your ${counterTarget} (+${(counterEdge * 100).toFixed(1)}% matchup edge${counterGd14 && counterGd14 >= 150 ? `, +${counterGd14}g @14m` : ""})${playerTag ? ` · ${playerTag}` : ""}`;
    } else if (bestAlly && synScore >= 0.95) {
      category = "duo_synergy";
      const synDetail =
        bestLift >= 1.25 ? `${bestLift.toFixed(1)}× lift` : `+${(bestSynEdge * 100).toFixed(1)}% matchup edge`;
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
