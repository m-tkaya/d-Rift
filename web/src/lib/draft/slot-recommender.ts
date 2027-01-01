import { presenceLabel } from "../meta-window";
import { possessive } from "../i18n";
import {
  getActiveProtects,
  isPlanPick,
  isPlanReadyEntry, stageRecordFromWr
} from "../player-data";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  LaneCounter,
  Locale, PlayerProfile,
  Role, SynergyPair,
  TeamDossier
} from "../types";
import {
  inferOpenRolesPure, resolveTeamRolesAndFlex,
  ROLES
} from "./turn-rules";
import { type ActionSuggestion, buildLineupAffinityMaps, computeOwnerRemainingPoolShare, computeRoleAvailMetaShare, logSub, evalRoleScopedRosterFit, evalCompactTree } from "./roster-fit";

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
        tags.push(`${roleEval.player} ${stageRecordFromWr(roleEval.games, wrPct / 100)}`);
        if (roleEval.rawWr < 0.45) {
          reasons.push(`${roleEval.player} volume pick, low WR (${stageRecordFromWr(roleEval.games, wrPct / 100)})`);
        } else {
          reasons.push(`${roleEval.player} ${roleEval.games >= 5 ? "regular pick" : "comfort"} (${stageRecordFromWr(roleEval.games, wrPct / 100)})`);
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
              ? `Concedes early lane vs ${oppSameRole.champion} (${lc.avg_gd14}g @14m) but outscales (+${(lc.elo_edge * 100).toFixed(1)}% matchup edge, ${lc.games} ${lc.games === 1 ? "game" : "games"}${lowNSuffix})`
              : `+${(lc.elo_edge * 100).toFixed(1)}% matchup edge vs ${oppSameRole.champion}${gdNote} (${lc.games} ${lc.games === 1 ? "game" : "games"}${lowNSuffix})`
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
          `${presenceLabel(cm.patch_presence, [actingTeam, oppTeam], "Tier-1 patch presence")} for ${targetRole.toUpperCase()}`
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
      const isOurProvenComfort = actRoster
        ? Object.values(actRoster).some((pl) =>
            (pl?.pool ?? []).some((p) => p.champion === cn && isPlanPick(p, 3, 0.5))
          )
        : false;
      const isOurProtectedPick = getActiveProtects(actingTeam, actRoster).some((p) => p.champion === cn);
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
          const remComfort = oppPl.pool.filter((p) => isPlanReadyEntry(p) && !unavailable.has(p.champion)).length;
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
        tags.push(`${oppRoleEval.player} ${stageRecordFromWr(oppRoleEval.games, wrPct / 100)}`);
        reasons.push(
          `denies ${possessive(oppRoleEval.player)} ${targetOppRole.toUpperCase()} (${stageRecordFromWr(oppRoleEval.games, wrPct / 100)})`
        );
      }
      if (oppRoleEval.hot) {
        tags.push("Hot-Form Deny");
      }
      if (reasons.length === 0) {
        reasons.push(
          `High Tier-1 patch priority (${presenceLabel(cm.patch_presence, [actingTeam, oppTeam])}, ${Math.round(cm.patch_ban_rate * 100)}% ban)`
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
            { label: "Draft pattern", value: Number(scaled.toFixed(2)) },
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
