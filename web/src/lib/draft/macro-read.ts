import { possessive,roleLabel } from "../i18n";
import type {
DraftModelBundle,
Locale,
MapSide,
PlayerProfile,
Role,
TeamDossier
} from "../types";

import { resolveTeamRolesAndFlex,ROLES } from "./turn-rules";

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
  const rawBlue = blueSum?.jungle_start_top_rate;
  const rawRed = redSum?.jungle_start_top_rate;
  if (
    rawBlue === null ||
    rawBlue === undefined ||
    rawRed === null ||
    rawRed === undefined
  ) {
    return null;
  }
  const blueN = blueSum?.jungle_start_n ?? blueSum?.games ?? 0;
  const redN = redSum?.jungle_start_n ?? redSum?.games ?? 0;
  if (blueN < 4 || redN < 4) return null;
  const overall = oppTeam?.macro.jungle_start_top.rate ?? 0.5;
  const blueTop = shrinkSideRate(rawBlue * blueN, blueN, overall);
  const redTop = shrinkSideRate(rawRed * redN, redN, overall);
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

/** Below this many games we show the counts but make no first-gank lane call. */
export const MIN_LANE_CALL_GAMES = 15;
/** Games of the team's overall rate mixed into each side rate, so a small side sample cannot flip a call alone. */
const SIDE_PRIOR_GAMES = 15;
const LANES = ["top", "mid", "bot"] as const;
type Lane = (typeof LANES)[number];

export function shrinkSideRate(k: number, n: number, overallRate: number): number {
  return (k + SIDE_PRIOR_GAMES * overallRate) / (n + SIDE_PRIOR_GAMES);
}

/** First-objective rates together with the games they come from, so no screen prints one without the other. */
export interface ObjectiveRead {
  grubs: number;
  drake: number;
  scope: string;
}

/** First Voidgrubs and first Dragon rates. A side rate is mixed with the team's overall rate, like the jungle start. */
export function readObjectiveRates(
  team: TeamDossier | undefined,
  side?: MapSide
): { grubs: number; drake: number } {
  const all = { grubs: team?.macro.first_grubs?.rate ?? 0.5, drake: team?.macro.first_dragon?.rate ?? 0.5 };
  const sum = side ? team?.explorer?.scenarios?.[side]?.summary : undefined;
  if (!sum || sum.games <= 0) return all;
  return {
    grubs: shrinkSideRate(sum.first_grubs_rate * sum.games, sum.games, all.grubs),
    drake: shrinkSideRate(sum.first_dragon_rate * sum.games, sum.games, all.drake),
  };
}

/**
 * Whose name the team's jungle numbers may carry. They are team totals, so a player is named only when they
 * played every one of those games for this team. A new signing never inherits the previous jungler's habits.
 */
export function jungleMacroSubject(
  team: TeamDossier,
  lineup: Partial<Record<Role, PlayerProfile>> | undefined
): string {
  const active = lineup?.jungle;
  const recorded = team.active_lineup.jungle;
  const ownsSample =
    Boolean(active) && active!.player_id === recorded?.player_id && active!.games >= team.macro.jungle_start_top.n;
  return ownsSample ? active!.player_name : `${team.team_name} (${team.has_2026 === false ? 2025 : 2026} team data)`;
}

export interface EarlyJungleRead {
  /** Same text on Prep, Draft and the stage sheet. */
  startSentence: string;
  gankSentence: string;
  /** null = no call. `blue` / `red` only differ from `all` when that side has enough games of its own. */
  gankLane: { all: Lane | null; blue: Lane | null; red: Lane | null };
  gankN: number;
}

/** The one read of where the enemy jungler starts and ganks first. Every screen uses these sentences and lanes. */
export function readEarlyJungle(team: TeamDossier | undefined): EarlyJungleRead {
  const none = { all: null, blue: null, red: null };
  if (!team) return { startSentence: "", gankSentence: "", gankLane: none, gankN: 0 };
  const sides = (["red", "blue"] as const).map((side) => ({
    side,
    label: side === "red" ? "Red" : "Blue",
    sum: team.explorer?.scenarios?.[side]?.summary,
  }));
  const start = team.macro.jungle_start_top;
  const startParts = sides.flatMap(({ label, sum }) =>
    sum && sum.jungle_start_n > 0 && sum.jungle_start_top_rate !== null
      ? [`${label}: ${Math.round(sum.jungle_start_top_rate * sum.jungle_start_n)}/${sum.jungle_start_n} top`]
      : []
  );
  const startSentence =
    start.n > 0
      ? `Jungle start: ${[...startParts, `all: ${start.k}/${start.n} (${Math.round(start.rate * 100)}%)`].join(" · ")}`
      : "Jungle start: no tracked games";

  const shares = team.macro.first_gank_shares;
  const gankN = team.macro.first_gank_n;
  if (gankN < MIN_LANE_CALL_GAMES) {
    return {
      startSentence,
      gankSentence: `First gank: no lane call (${gankN} of the ${MIN_LANE_CALL_GAMES} games needed)`,
      gankLane: none,
      gankN,
    };
  }
  const best = (rate: (l: Lane) => number): Lane => [...LANES].sort((a, b) => rate(b) - rate(a))[0];
  const all = best((l) => shares[l]);
  const sideLane = (side: "blue" | "red"): Lane => {
    const sum = sides.find((s) => s.side === side)?.sum;
    if (!sum || sum.first_gank_n < MIN_LANE_CALL_GAMES) return all;
    return best((l) => shrinkSideRate(sum.first_gank_shares[l] * sum.first_gank_n, sum.first_gank_n, shares[l]));
  };
  const gankLane = { all, blue: sideLane("blue"), red: sideLane("red") };
  const gankParts = sides.flatMap(({ side, label, sum }) => {
    if (!sum || sum.first_gank_n <= 0) return [];
    const lane = gankLane[side] ?? all;
    return [`${label}: ${Math.round(sum.first_gank_shares[lane] * sum.first_gank_n)}/${sum.first_gank_n} ${lane}`];
  });
  return {
    startSentence,
    gankSentence: `First gank: ${[
      ...gankParts,
      `all: ${Math.round(shares[all] * gankN)}/${gankN} ${all} (${Math.round(shares[all] * 100)}%)`,
    ].join(" · ")}`,
    gankLane,
    gankN,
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
  startTopPct: number | null = 50
): string {
  if (!targetLane && startTopPct === null) return `Ward river ${era.wardTime}`;
  const lane = targetLane ?? ((startTopPct ?? 50) >= 55 ? "bot" : (startTopPct ?? 50) <= 45 ? "top" : "mid");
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
      ? shrinkSideRate(
          sideSlice!.jungle_start_top_rate * sideSlice!.jungle_start_n,
          sideSlice!.jungle_start_n,
          oppTeam?.macro.jungle_start_top.rate ?? 0.5
        )
      : (oppTeam?.macro.jungle_start_top.rate ?? 0.5);
  const objectives = readObjectiveRates(oppTeam, mapSideConditioned);
  const baseGrubs = objectives.grubs;
  const baseDrake = objectives.drake;
  const early = readEarlyJungle(oppTeam);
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
  const primaryGank = early.gankLane[oppMapSide ?? "all"];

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

    const histTarget: "top" | "mid" | "bot" | null = primaryGank;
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
        histTarget !== null &&
        bestDraft.lane !== histTarget &&
        bestDraft.score >= 1.6 &&
        bestDraft.score - (histEntry?.score ?? 0) >= 1.5;

      if (strongPivot) {
        draftGankRead = {
          targetLane: bestDraft.lane,
          status: "pivots_from_hist",
          shortLabel: `Draft → ${roleLabel(bestDraft.lane, locale)}`,
          detail: `History favors ${roleLabel(histTarget!, locale)}, but live draft shifts gank/dive pressure to ${roleLabel(bestDraft.lane, locale)} (${laneReason(bestDraft.lane)}) — expect possible opposite-quad start.`,
          ourJglNote,
        };
      } else if (histTarget === null) {
        draftGankRead = {
          targetLane: bestDraft.lane,
          status: "draft_only",
          shortLabel: `Draft only: ${roleLabel(bestDraft.lane, locale)}`,
          detail: `Too few first ganks on record for a history call. On picks alone, ${roleLabel(bestDraft.lane, locale)} is the easiest target (${laneReason(bestDraft.lane)}).`,
          ourJglNote,
        };
      } else {
        const target = histTarget;
        draftGankRead = {
          targetLane: target,
          status: "confirms_hist",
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
      (model.champions[ourMid]?.active_role_probs.mid ?? 0) < 0.05 &&
      !(ourTeam?.active_lineup?.mid?.pool.some((p) => p.champion === ourMid && p.games > 0))
  );
  const ourJglOffRole = Boolean(
    ourJgl &&
      (model.champions[ourJgl]?.active_role_probs.jungle ?? 0) < 0.05 &&
      !(ourTeam?.active_lineup?.jungle?.pool.some((p) => p.champion === ourJgl && p.games > 0))
  );
  const hasOffRoleMidJgl = ourMidOffRole || ourJglOffRole;
  const our2v2Prio =
    hasFullMidJgl && !hasOffRoleMidJgl
      ? (model.champions[ourMid!]?.early_prio ?? 2) + (model.champions[ourJgl!]?.early_prio ?? 2)
      : 0;

  const sideTag = mapSideConditioned ? (mapSideConditioned === "blue" ? "Blue Side" : "Red Side") : null;
  const campTime = isSeason16 ? "0:55" : "1:30";
  const grubsTime = isSeason16 ? "8:00" : "6:00";
  const startTopPct = Math.round(startTopProb * 100);
  const baseTopPct = Math.round(baseTopStart * 100);
  const hasDraftStartShift = Boolean(oppJungler && !jRead && Math.abs(startTopPct - baseTopPct) >= 3);

  const bullets: string[] = [
    oppJungler && jRead
      ? `Jungler Lock (${oppJungler}, ${jRead.games} games${hasStrongSideSplit && sideTag ? ` · ${sideTag} adj.` : ""}): ${startTopPct}% Top-quad start (${campTime} camps).`
      : hasDraftStartShift
        ? `Draft-Adjusted Start (${oppJungler}${sideTag ? ` · ${sideTag}` : ""}): ${startTopPct}% Top-quad start (${campTime} camps · team baseline ${baseTopPct}%).`
        : !mapSideConditioned && sideSplitParadox
          ? `Team Baseline (${oppTeam?.team_name ?? "Opponent"} · Side-Split): Blue ${sideSplitParadox.blueTopPct}% Top vs Red ${sideSplitParadox.redTopPct}% Top (${campTime} camps).`
          : `Team Baseline (${oppTeam?.team_name ?? "Opponent"}${sideTag ? ` · ${sideTag}` : ""}): ${startTopPct}% Top-quad start (${campTime} camps).`,
    `${early.startSentence}. ${early.gankSentence}.`,
    ...(draftGankRead
      ? [
          `Live Draft Path Read (${draftGankRead.shortLabel}): ${draftGankRead.detail}${draftGankRead.ourJglNote ? ` ${draftGankRead.ourJglNote}.` : ""}`,
        ]
      : []),
    !hasFullMidJgl
      ? `Early Objective Profile: Opponent secures 5:00 1st Drake ${Math.round(drakeProb * 100)}% · ${grubsTime} Grubs ${Math.round(grubsProb * 100)}% (${scopeLabel}; awaiting full Mid–Jungle lock).`
      : hasOffRoleMidJgl
        ? `${grubsTime} Objective Call: Off-Role Mid–Jungle (${ourJgl} + ${ourMid}) lacks 2v2 river prio — avoid blind ${isSeason16 ? "single-spawn " : ""}Voidgrubs contests (opponent takes ${Math.round(grubsProb * 100)}%, ${scopeLabel}).`
        : our2v2Prio >= 5
          ? `${grubsTime} Voidgrubs Call: Our Mid–Jungle holds 2v2 prio (${our2v2Prio}/6) — contest ${isSeason16 ? "single-spawn " : ""}Voidgrubs (opponent secures ${Math.round(grubsProb * 100)}%, ${scopeLabel}).`
          : `Early Objective Profile: Opponent secures 5:00 1st Drake ${Math.round(drakeProb * 100)}% · ${grubsTime} Grubs ${Math.round(grubsProb * 100)}% (${scopeLabel}) — track Mid wave state before contesting river objectives.`,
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
    objectives: { grubs: grubsProb, drake: drakeProb, scope: scopeLabel } satisfies ObjectiveRead,
    gd14LeadProb,
    firstDragonProb,
    primaryGankLane: primaryGank,
    earlyJungle: early,
    draftGankRead,
    strongPlateLane,
    bullets,
  };
}

