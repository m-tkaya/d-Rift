import { presenceLabel } from "../meta-window";
import type {
  ResolvedPickRole
} from "../draft-engine";
import {
  recommendSlotActions,
  ROLES
} from "../draft-engine";
import { roleLabel } from "../i18n";
import {
  toPlanWeight, stageRecordFromWr
} from "../player-data";
import type {
  DraftModelBundle,
  DraftTurnSlot,
  Locale, PlayerProfile,
  Role, TeamDossier
} from "../types";
import { primaryRoleOfChampion } from "./shared";

// ============================================================================
// 12. FAZ 2 — LIVE OPPONENT PICK & PLAYER-LEVEL FLEX INTELLIGENCE
// ============================================================================

export type OpponentFlexVerdict =
  | "true_roster_flex"
  | "fake_flex"
  | "pocket_offrole"
  | "single_role_lock"
  | "meta_unproven";

export interface OpponentRosterRoleMatch {
  role: Role;
  playerName: string;
  games: number;
  wins: number;
  wrPct: number;
  avgGd14: number | null;
  hotStreak: boolean;
  metaRolePct: number;
  liveRoleProbPct: number;
  isOffMetaRole: boolean;
}

export interface LiveCounterOption {
  champion: string;
  ddKey?: string;
  role: Role;
  games: number;
  eloEdgePct: number;
  avgGd14: number | null;
  /** Distinguishes true lane bullies/winners from scaling counters that concede early lane GD@14 but outscale to win. */
  counterType: "lane_counter" | "scaling_counter";
  /** True when pro matchup sample is small (< 8 games) and should be interpreted cautiously. */
  lowSample: boolean;
  ourPlayerName: string;
  ourPlayerGames: number;
  ourPlayerWrPct: number | null;
  score: number;
}

export interface LiveSynergyThreatOption {
  partner: string;
  ddKey?: string;
  partnerRole: Role;
  games: number;
  lift: number;
  oppPlayerName: string;
  oppPlayerGames: number;
  oppPlayerWrPct: number | null;
}

export interface OpponentLockInIntel {
  champion: string;
  ddKey?: string;
  primaryRole: Role;
  primaryConfidencePct: number;
  patchPresencePct: number;
  patchBanPct: number;
  metaRoles: Array<{ role: Role; pct: number }>;
  rosterMatches: OpponentRosterRoleMatch[];
  verdict: OpponentFlexVerdict;
  verdictBadge: string;
  verdictSummary: string;
  bestCounters: LiveCounterOption[];
  synergyThreats: LiveSynergyThreatOption[];
  junglerMacro: {
    junglerName: string;
    isChampionSpecific: boolean;
    rosterGames: number;
    sampleN: number;
    startTopPct: number;
    primaryGankLane: "top" | "mid" | "bot" | null;
    grubsPct: number;
    drakePct: number;
    strongPlateLane: "top" | "mid" | "bot";
    summaryLine: string;
  } | null;
}

/**
 * Unifies Global Meta Roles + Opponent's 5 Individual Starters + Live Constraint Propagation +
 * Δ₂ Lane Counters (matched to OUR open roster) + Unlocked 2v2 Synergy Threats + Live Jungler Macro Read!
 */
export function buildOpponentLockInIntel(params: {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  ourTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppPicks: string[];
  oppResolved: ResolvedPickRole[];
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  unavailable: Set<string>;
  focusedOppChamp?: string | null;
  liveMacro?: {
    conditionedOnJungler: string | null;
    junglerSampleN: number;
    startTopProb: number;
    grubsProb: number;
    drakeProb: number;
    primaryGankLane: "top" | "mid" | "bot" | null;
    strongPlateLane: "top" | "mid" | "bot";
    bullets: string[];
  };
  model: DraftModelBundle;
  locale?: Locale;
}): OpponentLockInIntel | null {
  const {
    oppTeam,
    oppLineup,
    ourLineup,
    oppPicks,
    oppResolved,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    unavailable,
    focusedOppChamp,
    liveMacro,
    model,
    locale = "en",
  } = params;

  if (oppPicks.length === 0) return null;

  const targetChamp =
    focusedOppChamp && oppPicks.includes(focusedOppChamp)
      ? focusedOppChamp
      : oppPicks[oppPicks.length - 1];

  const cm = model.champions[targetChamp];
  const resolved = oppResolved.find((r) => r.champion === targetChamp);
  const primaryRole: Role = resolved?.primaryRole ?? primaryRoleOfChampion(cm);
  const primaryConfidencePct = Math.round((resolved?.confidence ?? 0.9) * 100);

  // 1. Global Pro Meta Roles (`>= 8%` share)
  const metaRoles = ROLES.map((r) => ({
    role: r,
    pct: Math.round(((cm?.active_role_probs[r] ?? 0) * 100)),
  }))
    .filter((x) => x.pct >= 8)
    .sort((a, b) => b.pct - a.pct);

  const isGlobalMetaFlex = metaRoles.length >= 2 && metaRoles[1].pct >= 16;

  // 2. Check ALL 5 starters on THIS opponent's roster (who actually plays this champion, even off-role!)
  const rosterMatches: OpponentRosterRoleMatch[] = [];
  for (const r of ROLES) {
    const pl = oppLineup[r];
    const hit = pl?.pool?.find((p) => p.champion === targetChamp);
    if (!pl || !hit || hit.games <= 0) continue;
    const metaRolePct = Math.round((cm?.active_role_probs[r] ?? 0) * 100);
    const liveRoleProbPct = Math.round((resolved?.roleDistribution[r] ?? 0) * 100);
    rosterMatches.push({
      role: r,
      playerName: pl.player_name,
      games: hit.games,
      wins: hit.wins,
      wrPct: Math.round(hit.raw_wr * 100),
      avgGd14: hit.avg_gd14 !== null ? Math.round(hit.avg_gd14) : null,
      hotStreak: Boolean(hit.hot_streak),
      metaRolePct,
      liveRoleProbPct,
      isOffMetaRole: metaRolePct < 15,
    });
  }
  rosterMatches.sort((a, b) => b.liveRoleProbPct - a.liveRoleProbPct || b.games - a.games);

  // Determine exact Player + Meta Flex Verdict
  const activeViableMatches = rosterMatches.filter((m) => m.liveRoleProbPct >= 12);
  const offMetaMatch = rosterMatches.find((m) => m.isOffMetaRole && m.games >= 2);
  const primaryStarter = oppLineup[primaryRole];

  let verdict: OpponentFlexVerdict = "single_role_lock";
  let verdictBadge: string;
  let verdictSummary: string;

  if (activeViableMatches.length >= 2) {
    verdict = "true_roster_flex";
    const [a, b] = activeViableMatches;
    verdictBadge = "TRUE ROSTER FLEX";
    verdictSummary = `Lane still disguised: both ${a.playerName} (${a.role.toUpperCase()} ${stageRecordFromWr(a.games, a.wrPct / 100)}) and ${b.playerName} (${b.role.toUpperCase()} ${stageRecordFromWr(b.games, b.wrPct / 100)}) play ${targetChamp} on ${oppTeam.team_name}.`;
  } else if (offMetaMatch && offMetaMatch.liveRoleProbPct >= 15) {
    verdict = "pocket_offrole";
    verdictBadge = "PLAYER POCKET OFF-ROLE";
    verdictSummary = `Off-role pocket watch: pro meta mostly plays ${targetChamp} ${metaRoles[0]?.role.toUpperCase() ?? "elsewhere"} (${metaRoles[0]?.pct ?? 0}%), but ${offMetaMatch.playerName} is ${stageRecordFromWr(offMetaMatch.games, offMetaMatch.wrPct / 100)} on it in ${offMetaMatch.role.toUpperCase()}.`;
  } else if (isGlobalMetaFlex && activeViableMatches.length === 1) {
    const only = activeViableMatches[0];
    const unusedRole = metaRoles.find((mr) => mr.role !== only.role)?.role;
    const unusedRoleLocked = Boolean(unusedRole && (oppOpenRoleProbs[unusedRole] ?? 0) < 0.12);
    const unusedMatch = unusedRole ? rosterMatches.find((m) => m.role === unusedRole) : undefined;
    const unusedPlayer = unusedRole ? oppLineup[unusedRole]?.player_name : null;
    if (unusedRoleLocked) {
      verdict = "single_role_lock";
      verdictBadge =
        primaryConfidencePct >= 95
          ? `CONFIRMED ${only.role.toUpperCase()}`
          : `LIKELY ${only.role.toUpperCase()} (${primaryConfidencePct}%)`;
      verdictSummary = `${unusedRole!.toUpperCase()} is already locked — reads cleanly as ${only.playerName} (${only.role.toUpperCase()}, ${stageRecordFromWr(only.games, only.wrPct / 100)}).`;
    } else {
      verdict = "fake_flex";
      verdictBadge = "FAKE FLEX (1 PLAYER)";
      verdictSummary = `Pro meta flexes ${targetChamp} across ${metaRoles.slice(0, 2).map((m) => m.role.toUpperCase()).join("/")}, but ${
        unusedMatch
          ? `${unusedMatch.playerName} (${unusedMatch.role.toUpperCase()}) has only ${unusedMatch.games} ${unusedMatch.games === 1 ? "game" : "games"} — `
          : unusedPlayer
            ? `${unusedPlayer} (${unusedRole!.toUpperCase()}) has 0 pro games — `
            : ""
      }reads as ${only.playerName} (${only.role.toUpperCase()}, ${stageRecordFromWr(only.games, only.wrPct / 100)}).`;
    }
  } else if (activeViableMatches.length === 0) {
    verdict = "meta_unproven";
    verdictBadge = rosterMatches.length > 0 ? "NEW ROLE FLEX · 0G" : "0 GAMES ROSTER · META REACH";
    const priorNote =
      rosterMatches.length > 0
        ? `${rosterMatches[0].playerName} plays it in locked ${rosterMatches[0].role.toUpperCase()}, not open ${primaryRole.toUpperCase()} — `
        : `No ${oppTeam.team_name} starter has official pro games on ${targetChamp} — `;
    verdictSummary = `${priorNote}reads as a patch-meta or scrim pull for ${primaryStarter?.player_name ?? primaryRole.toUpperCase()} (${presenceLabel(cm?.patch_presence ?? 0, [oppTeam], "patch presence")}).`;
  } else {
    verdict = "single_role_lock";
    const main = activeViableMatches[0];
    verdictBadge =
      primaryConfidencePct >= 95
        ? `CONFIRMED ${main.role.toUpperCase()}`
        : `LIKELY ${main.role.toUpperCase()} (${primaryConfidencePct}%)`;
    verdictSummary = `${main.playerName} (${main.role.toUpperCase()}): ${stageRecordFromWr(main.games, main.wrPct / 100)}${main.avgGd14 !== null ? `, avg ${main.avgGd14 >= 0 ? "+" : ""}${main.avgGd14}g @14m` : ""}${main.hotStreak ? " · Hot form" : ""}.`;
  }

  // 3. Best Available Live Counters matched to OUR open roster + Δ₂ / GD@14
  const candidateRoles: Role[] =
    verdict === "true_roster_flex"
      ? Array.from(new Set<Role>([primaryRole, ...activeViableMatches.slice(0, 2).map((m) => m.role)]))
      : verdict === "pocket_offrole" && offMetaMatch
        ? [offMetaMatch.role]
        : [primaryRole];
  const openTargetRoles = candidateRoles.filter((r) => (ourOpenRoleProbs[r] ?? 0) >= 0.25);

  const collectCounters = (minGames: number): LiveCounterOption[] => {
    const list: LiveCounterOption[] = [];
    for (const r of openTargetRoles) {
      const ourStarter = ourLineup[r];
      for (const lc of model.lane_counters) {
        if (lc.role !== r || lc.vs !== targetChamp || lc.games < minGames) continue;
        if (unavailable.has(lc.champ)) continue;
        if (lc.elo_edge < 0.01 && (lc.avg_gd14 ?? 0) < 120) continue;
        const realHit = ourStarter?.pool?.find((p) => p.champion === lc.champ);
        const ourHit = toPlanWeight(realHit);
        const comfortBonus = ourHit
          ? ourHit.games >= 4 && ourHit.raw_wr === 0
            ? -3.5
            : ourHit.games >= 3 && ourHit.raw_wr < 0.4
              ? -2.4
              : Math.min(
                  2.2,
                  0.4 +
                    ourHit.games * 0.16 +
                    (ourHit.raw_wr >= 0.55 ? 0.75 : ourHit.raw_wr >= 0.45 ? 0.25 : -0.2)
                )
          : 0;
        const sampleWeight = Math.min(1, lc.games / 12) * (lc.games < 6 ? 0.78 : 1.0);
        const sc =
          sampleWeight * (lc.elo_edge * 22 + Math.max(0, (lc.avg_gd14 ?? 0) / 260)) +
          comfortBonus;
        const counterType: LiveCounterOption["counterType"] =
          lc.avg_gd14 !== null && lc.avg_gd14 <= -120 && lc.elo_edge > 0
            ? "scaling_counter"
            : "lane_counter";
        list.push({
          champion: lc.champ,
          ddKey: model.champions[lc.champ]?.dd_key,
          role: r,
          games: lc.games,
          eloEdgePct: Number((lc.elo_edge * 100).toFixed(1)),
          avgGd14: lc.avg_gd14 !== null ? Math.round(lc.avg_gd14) : null,
          counterType,
          lowSample: lc.games < 8,
          ourPlayerName: ourStarter?.player_name ?? roleLabel(r, locale),
          ourPlayerGames: realHit?.games ?? 0,
          ourPlayerWrPct: realHit && realHit.games > 0 ? Math.round(realHit.raw_wr * 100) : null,
          score: sc,
        });
      }
    }
    list.sort((a, b) => b.score - a.score);
    return list;
  };

  let counterList = collectCounters(4);
  if (counterList.length === 0 && verdict === "pocket_offrole") {
    counterList = collectCounters(2);
  }

  const seenCtr = new Set<string>();
  const bestCounters: LiveCounterOption[] = [];
  // For true 2-lane flex picks, guarantee representation from BOTH viable lanes when counters exist!
  if (verdict === "true_roster_flex" && openTargetRoles.length >= 2) {
    for (const r of openTargetRoles.slice(0, 2)) {
      const topForRole = counterList.find((c) => c.role === r && !seenCtr.has(c.champion));
      if (topForRole) {
        seenCtr.add(topForRole.champion);
        bestCounters.push(topForRole);
      }
    }
  }
  for (const c of counterList) {
    if (bestCounters.length >= 3) break;
    if (seenCtr.has(c.champion)) continue;
    seenCtr.add(c.champion);
    bestCounters.push(c);
  }

  // 4. Unlocked 2v2 Synergy Threats (available partners fitting opponent's OPEN roles with real positive lift!)
  const synList: Array<LiveSynergyThreatOption & { score: number }> = [];
  for (const sp of model.synergy_pairs) {
    if (sp.games < 4 || sp.lift < 1.2) continue;
    const partner = sp.a === targetChamp ? sp.b : sp.b === targetChamp ? sp.a : null;
    if (!partner || unavailable.has(partner)) continue;
    const pcm = model.champions[partner];
    if (!pcm) continue;
    const bestOpenRole = [...ROLES].sort(
      (a, b) => (pcm.active_role_probs[b] ?? 0) * (oppOpenRoleProbs[b] ?? 0) - (pcm.active_role_probs[a] ?? 0) * (oppOpenRoleProbs[a] ?? 0)
    )[0];
    const openFit = (pcm.active_role_probs[bestOpenRole] ?? 0) * (oppOpenRoleProbs[bestOpenRole] ?? 0);
    if (openFit < 0.22) continue;

    const oppStarter = oppLineup[bestOpenRole];
    const oppHit = oppStarter?.pool?.find((p) => p.champion === partner);
    // Do NOT flag a low-WR trap pick (e.g. 1W–3L 25% WR) as a top enemy 2v2 synergy threat
    if (oppHit && oppHit.games >= 3 && oppHit.raw_wr < 0.4) continue;
    const oppComfortBoost = oppHit
      ? oppHit.raw_wr >= 0.5
        ? Math.min(1.8, 0.4 + oppHit.games * 0.18)
        : Math.min(0.6, 0.15 + oppHit.games * 0.08)
      : 0;
    const sc = (sp.lift - 1) * 1.8 + Math.max(0, sp.elo_edge * 14) + oppComfortBoost;
    synList.push({
      partner,
      ddKey: pcm.dd_key,
      partnerRole: bestOpenRole,
      games: sp.games,
      lift: Number(sp.lift.toFixed(1)),
      oppPlayerName: oppStarter?.player_name ?? roleLabel(bestOpenRole, locale),
      oppPlayerGames: oppHit?.games ?? 0,
      oppPlayerWrPct: oppHit && oppHit.games > 0 ? Math.round(oppHit.raw_wr * 100) : null,
      score: sc,
    });
  }
  synList.sort((a, b) => b.score - a.score);
  const synergyThreats: LiveSynergyThreatOption[] = synList.slice(0, 3).map(({ score: _s, ...rest }) => rest);

  // 5. Live Jungler 0-14m Macro Read (surfaces automatically whenever opponent locks a Jungler!)
  const oppJunglerResolved = oppResolved.find(
    (r) => r.primaryRole === "jungle" && r.confidence >= 0.55
  );
  const oppJunglerRosterGames = oppJunglerResolved
    ? (oppLineup.jungle?.pool?.find((p) => p.champion === oppJunglerResolved.champion)?.games ?? 0)
    : 0;
  const junglerMacro =
    liveMacro && oppJunglerResolved
      ? {
          junglerName: oppJunglerResolved.champion,
          isChampionSpecific: Boolean(liveMacro.conditionedOnJungler),
          rosterGames: oppJunglerRosterGames,
          sampleN: liveMacro.junglerSampleN,
          startTopPct: Math.round(liveMacro.startTopProb * 100),
          primaryGankLane: liveMacro.primaryGankLane,
          grubsPct: Math.round(liveMacro.grubsProb * 100),
          drakePct: Math.round(liveMacro.drakeProb * 100),
          strongPlateLane: liveMacro.strongPlateLane,
          summaryLine: liveMacro.bullets[0] ?? "",
        }
      : null;

  return {
    champion: targetChamp,
    ddKey: cm?.dd_key,
    primaryRole,
    primaryConfidencePct,
    patchPresencePct: Math.round((cm?.patch_presence ?? 0) * 100),
    patchBanPct: Math.round((cm?.patch_ban_rate ?? 0) * 100),
    metaRoles,
    rosterMatches,
    verdict,
    verdictBadge,
    verdictSummary,
    bestCounters,
    synergyThreats,
    junglerMacro,
  };
}

export interface PickStealRisk {
  champion: string;
  level: "lock_now" | "contested" | "delayable";
  stealProbPct: number;
  oppSlotsBeforeUs: number;
  label: string;
  detail: string;
}

/**
 * Estimates whether our #1 recommended pick will survive until our next pick turn, or if the
 * opponent is likely to steal or ban it across their upcoming turns before we act again.
 * Uses zero extra data: purely composes `recommendSlotActions` across intervening enemy slots.
 */
export function computePickStealRisk(params: {
  champion: string;
  activeIdx: number;
  schedule: DraftTurnSlot[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourPicks: string[];
  oppPicks: string[];
  oppBans: string[];
  priorSeriesBansByOpp?: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale?: Locale;
}): PickStealRisk | null {
  const {
    champion,
    activeIdx,
    schedule,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    oppBans,
    priorSeriesBansByOpp,
    unavailable,
    comfortSlider,
    model,
    locale = "en",
  } = params;
  const current = schedule[activeIdx];
  if (!current || current.type !== "pick" || current.teamId !== ourTeam.team_id) return null;

  // Skip contiguous own-team pick slots (e.g. FP2 -> FP3 or SP1 -> SP2) so double-pick turns
  // evaluate steal/ban risk across the opponent's next intervening rotation before our subsequent pick!
  const interveningOppSlots: DraftTurnSlot[] = [];
  let hasNextOurPick = false;
  let seenOppSlot = false;
  for (let idx = activeIdx + 1; idx < schedule.length; idx++) {
    const sl = schedule[idx];
    if (sl.teamId === ourTeam.team_id && sl.type === "pick") {
      if (!seenOppSlot) continue;
      hasNextOurPick = true;
      break;
    }
    if (sl.teamId === oppTeam.team_id) {
      seenOppSlot = true;
      interveningOppSlots.push(sl);
    }
  }
  if (!hasNextOurPick || interveningOppSlots.length === 0) return null;

  // Compute complement survival probability across intervening opponent slots (assuming we delay)
  let survivalProb = 1.0;
  let peakSlot: DraftTurnSlot = interveningOppSlots[0];
  let maxSingleProb = -1;

  for (const oppSlot of interveningOppSlots) {
    const oppRecs = recommendSlotActions({
      slot: oppSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: oppPicks,
      oppPicks: ourPicks,
      actingBans: oppBans,
      priorSeriesBansByActing: priorSeriesBansByOpp,
      unavailable,
      comfortSlider,
      model,
      limit: 60,
      locale,
    });
    const hit = oppRecs.find((r) => r.champion === champion);
    const pSlot = hit ? Math.min(0.85, Math.max(0, hit.probability)) : 0;
    survivalProb *= 1 - pSlot;
    if (pSlot > maxSingleProb) {
      maxSingleProb = pSlot;
      peakSlot = oppSlot;
    }
  }

  const maxThreatSlotLabel = peakSlot.label;
  const riskKind = peakSlot.type === "ban" ? "ban risk" : "steal risk";
  const stealProbPct = Math.round((1 - survivalProb) * 100);
  const survDisplayPct = stealProbPct === 0 ? 99 : 100 - stealProbPct;
  const survDisplayLabel = stealProbPct <= 4 ? ">95%" : `${survDisplayPct}%`;
  const level: PickStealRisk["level"] =
    stealProbPct >= 22 ? "lock_now" : stealProbPct >= 10 ? "contested" : "delayable";

  const label =
    level === "lock_now"
      ? `LOCK NOW · ${stealProbPct}% ${riskKind}`
      : level === "contested"
        ? `CONTESTED · ${stealProbPct}% ${riskKind}`
        : `DELAYABLE · ${survDisplayLabel} survives`;

  const actionVerb = peakSlot.type === "ban" ? "ban or steal" : "steal or ban";
  const detail =
    level === "lock_now"
      ? `${oppTeam.team_name} has a ${stealProbPct}% chance to ${actionVerb} ${champion} across their next ${interveningOppSlots.length} turn(s) (peak at ${maxThreatSlotLabel}).`
      : level === "contested"
        ? `Moderate ${stealProbPct}% chance ${oppTeam.team_name} ${peakSlot.type === "ban" ? "bans" : "contests"} ${champion} across ${interveningOppSlots.length} intervening turn(s) (peak at ${maxThreatSlotLabel}).`
        : `High survival (${survDisplayLabel}) until our next pick — safe to delay if prioritizing a higher-contest lane.`;

  return {
    champion,
    level,
    stealProbPct,
    oppSlotsBeforeUs: interveningOppSlots.length,
    label,
    detail,
  };
}
