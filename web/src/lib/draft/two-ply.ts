import {
  evaluateCompSynergySide
} from "../comp-synergy";
import { possessive } from "../i18n";
import {
  isPlanPick,
  isPlanReadyEntry
} from "../player-data";
import type {
  DraftModelBundle,
  DraftTurnSlot, Locale,
  MapSide,
  PlayerProfile,
  Role, TeamDossier
} from "../types";
import { computeEloDeconfoundedDraftEdge } from "./comp-audit";
import {
  getCachedAiLookups, resolveTeamRolesAndFlex,
  ROLES
} from "./turn-rules";
import { type ActionSuggestion, type TwoPlyExpectimaxMetrics } from "./roster-fit";
import { recommendSlotActions } from "./slot-recommender";

/**
 * 2-Ply Expectimax + Worst-Case Enemy Reply + Bo5 Fearless Spend/Save Evaluator.
 * Strictly layered AFTER `recommendSlotActions` so 40/40 Golden Parity remains bit-for-bit untouched.
 * For each Top-K candidate `a`, simulates locking/banning `a`, predicts opponent's Top-3 V4.2 replies
 * `b_1..b_3`, evaluates `computeEloDeconfoundedDraftEdge` on each `(s ∘ a ∘ b_j)` branch, and reports:
 *   - Pick turn: `E[ΔWin(s ∘ a ∘ b)]` and worst-case enemy reply `min_b ΔWin(a, b)`
 *   - Ban turn:  counterfactual win% saved `E[P_win(s ∘ b_pivot)] - P_win(s ∘ opp_gets_a)`
 *   - Bo5 G1–2:  whether spending `a` leaves our starter with `<= 2` comfort picks (`>=3g`) for G3–5.
 */
export function enrichSuggestionsWithTwoPlyExpectimax<T extends ActionSuggestion>(params: {
  suggestions: T[];
  slot: DraftTurnSlot;
  nextOppSlot?: DraftTurnSlot;
  nextOppPickSlot?: DraftTurnSlot;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  ourPicks: string[];
  oppPicks: string[];
  oppBans?: string[];
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  priorSeriesBansByOpp?: Set<string>;
  burnedFearless: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  gameNumber: number;
  seriesFormat?: "bo3" | "bo5";
  model: DraftModelBundle;
  locale?: Locale;
  maxCandidates?: number;
}): Array<T & { twoPly?: TwoPlyExpectimaxMetrics }> {
  const {
    suggestions,
    slot,
    nextOppSlot,
    nextOppPickSlot,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourMapSide,
    ourIsFirstPick,
    ourPicks,
    oppPicks,
    oppBans = [],
    ourRoleOverrides,
    oppRoleOverrides,
    priorSeriesBansByOpp,
    burnedFearless,
    unavailable,
    comfortSlider,
    gameNumber,
    seriesFormat = "bo5",
    model,
    locale = "en",
    maxCandidates = 6,
  } = params;

  if (suggestions.length === 0) return suggestions;

  // Candidates share most replies, so each board is valued once.
  const boardValues = new Map<string, number>();
  const evalHybridScore = (nextOur: string[], nextOpp: string[]): number => {
    const key = `${nextOur.join(",")}|${nextOpp.join(",")}`;
    const known = boardValues.get(key);
    if (known !== undefined) return known;
    const value = valueBoard(nextOur, nextOpp);
    boardValues.set(key, value);
    return value;
  };
  const valueBoard = (nextOur: string[], nextOpp: string[]): number => {
    const baseEdge = computeEloDeconfoundedDraftEdge({
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide,
      ourIsFirstPick,
      ourPicks: nextOur,
      oppPicks: nextOpp,
      ourRoleOverrides,
      oppRoleOverrides,
      burnedFearless,
      comfortSlider,
      model,
      gameNumber,
      locale,
    }).coachRule.rankProb;
    // Hybrid Tactical Leaf: blends calibrated Outcome Win% with bounded 5v5 synergy & bidirectional
    // lane-counter signal (closes the blind spot where L2-zeroed outcome weights ignored counters & 2v2!)
    const { ctrLookup } = getCachedAiLookups(model);
    const ourRes = resolveTeamRolesAndFlex(nextOur, model, ourTeam, ourLineup, locale, ourRoleOverrides).resolvedPicks;
    const oppRes = resolveTeamRolesAndFlex(nextOpp, model, oppTeam, oppLineup, locale, oppRoleOverrides).resolvedPicks;
    const ourRoles: Partial<Record<Role, string>> = {};
    const oppRoles: Partial<Record<Role, string>> = {};
    for (const r of ourRes) ourRoles[r.primaryRole] = r.champion;
    for (const r of oppRes) oppRoles[r.primaryRole] = r.champion;
    const ourSyn = evaluateCompSynergySide(nextOur, nextOpp, model, locale, ourRoles).score;
    const oppSyn = evaluateCompSynergySide(nextOpp, nextOur, model, locale, oppRoles).score;
    let laneCtr = 0;
    for (const r of ROLES) {
      const aPick = ourRoles[r];
      const uPick = oppRoles[r];
      if (!aPick || !uPick) continue;
      const lc = ctrLookup.get(`${r}|${aPick}|${uPick}`);
      if (lc && lc.games >= 4) {
        const conf = Math.min(1, lc.games / 10);
        laneCtr += (lc.elo_edge * 0.12 + (lc.avg_gd14 ?? 0) / 8500) * conf;
      }
    }
    const tacticalPp = Math.tanh((ourSyn - oppSyn) * 0.14 + laneCtr * 3.2) * 0.045;
    return Math.min(0.98, Math.max(0.02, baseEdge + tacticalPp));
  };

  const baseProb = evalHybridScore(ourPicks, oppPicks);
  // Always compare a PICK against the opponent's next actual PICK slot (apples-to-apples pick counts,
  // e.g. on FP P3 right before Phase-2 bans, evaluate against SP P4 pick rather than SP B4 ban!)
  const replySlotForPick =
    nextOppSlot?.type === "pick" ? nextOppSlot : (nextOppPickSlot ?? nextOppSlot);
  const replySlotForBan = nextOppPickSlot ?? nextOppSlot;

  return suggestions.map((cand, idx) => {
    if (idx >= maxCandidates) return cand;

    const unavailAfter = new Set<string>(unavailable);
    unavailAfter.add(cand.champion);

    if (slot.type === "pick") {
      const ourPicksAfter = [...ourPicks, cand.champion];
      let expectedDeltaPp = 0;
      let worstReplyChamp = "";
      let worstReplySlotLabel = "";
      let worstReplyProbPct = 0;
      let worstReplyDeltaPp = 0;

      if (replySlotForPick) {
        const replies = recommendSlotActions({
          slot: replySlotForPick,
          actingTeam: oppTeam,
          oppTeam: ourTeam,
          actingLineup: oppLineup,
          oppLineup: ourLineup,
          actingPicks: oppPicks,
          oppPicks: ourPicksAfter,
          actingRoleOverrides: oppRoleOverrides,
          oppRoleOverrides: ourRoleOverrides,
          actingBans: oppBans,
          priorSeriesBansByActing: priorSeriesBansByOpp,
          unavailable: unavailAfter,
          comfortSlider,
          gameNumber,
          model,
          limit: 3,
          locale,
        });
        const sumP = replies.reduce((acc, r) => acc + Math.max(0, r.probability), 0) || 1;
        let evSum = 0;
        let worstVal = Infinity;
        for (const rep of replies) {
          const oppPicksAfter =
            replySlotForPick.type === "pick" ? [...oppPicks, rep.champion] : oppPicks;
          const pReply = evalHybridScore(ourPicksAfter, oppPicksAfter);
          const deltaPp = (pReply - baseProb) * 100;
          const normW = Math.max(0, rep.probability) / sumP;
          evSum += normW * deltaPp;
          if (deltaPp < worstVal - 1e-6) {
            worstVal = deltaPp;
            worstReplyChamp = rep.champion;
            worstReplySlotLabel = replySlotForPick.label;
            worstReplyProbPct = Math.round(rep.probability * 100);
            worstReplyDeltaPp = deltaPp;
          }
        }
        expectedDeltaPp = replies.length > 0 ? evSum : (evalHybridScore(ourPicksAfter, oppPicks) - baseProb) * 100;
      } else {
        expectedDeltaPp = (evalHybridScore(ourPicksAfter, oppPicks) - baseProb) * 100;
      }

      // Hard Fearless Spend/Save Comfort Check (G1 in Bo3, G1–2 in Bo5).
      // Strictly excludes current-game BANS AND requires proven winning comfort (>=3g & >=45% WR)!
      let fearlessBurnRisk: TwoPlyExpectimaxMetrics["fearlessBurnRisk"];
      let fearlessRemainingComfort: number | undefined;
      let fearlessBurnNote: string | undefined;
      const maxEarlySaveGame = seriesFormat === "bo3" ? 1 : 2;
      const lateGamesLabel = seriesFormat === "bo3" ? "G2–3" : "G3–5";
      if (gameNumber <= maxEarlySaveGame) {
        const starter = ourLineup[cand.role];
        const isStarterComfort = Boolean(
          starter?.pool?.some((p) => p.champion === cand.champion && isPlanPick(p, 3, 0.45))
        );
        if (starter && isStarterComfort) {
          const burnedAfterPick = new Set<string>(burnedFearless);
          for (const ch of ourPicksAfter) burnedAfterPick.add(ch);
          for (const ch of oppPicks) burnedAfterPick.add(ch);
          const remAfter = starter.pool.filter(
            (p) => isPlanReadyEntry(p) && !burnedAfterPick.has(p.champion)
          ).length;
          fearlessRemainingComfort = remAfter;
          if (remAfter <= 2) {
            fearlessBurnRisk = "save_alert";
            fearlessBurnNote = `Burns ${possessive(starter.player_name)} comfort (leaves ${remAfter} for ${lateGamesLabel})`;
          } else if (remAfter >= 4) {
            fearlessBurnRisk = "safe_spend";
          }
        }
      }

      return {
        ...cand,
        twoPly: {
          expectedDeltaPp: Number(expectedDeltaPp.toFixed(2)),
          worstReplyChamp,
          worstReplySlotLabel,
          worstReplyProbPct,
          worstReplyDeltaPp: Number(worstReplyDeltaPp.toFixed(2)),
          fearlessBurnRisk,
          fearlessRemainingComfort,
          fearlessBurnNote,
        },
      };
    }

    // BAN turn: counterfactual 2-Ply Denial EV = E[V_hybrid(opp pivots to b_j)] - V_hybrid(opp gets a)
    const pOppGetsCand = evalHybridScore(ourPicks, [...oppPicks, cand.champion]);
    let expectedDeltaPp = (baseProb - pOppGetsCand) * 100;
    let worstReplyChamp = "";
    let worstReplySlotLabel = "";
    let worstReplyProbPct = 0;
    let worstReplyDeltaPp = 0;

    if (replySlotForBan) {
      const pivots = recommendSlotActions({
        slot: replySlotForBan,
        actingTeam: oppTeam,
        oppTeam: ourTeam,
        actingLineup: oppLineup,
        oppLineup: ourLineup,
        actingPicks: oppPicks,
        oppPicks: ourPicks,
        actingRoleOverrides: oppRoleOverrides,
        oppRoleOverrides: ourRoleOverrides,
        actingBans: oppBans,
        priorSeriesBansByActing: priorSeriesBansByOpp,
        unavailable: unavailAfter,
        comfortSlider,
        gameNumber,
        model,
        limit: 18,
        locale,
      });
      // Compare apples-to-apples within the banned champion's role when that role is open:
      // banning an enemy Support forces them onto their next-best Support (not onto a Top pick!).
      const sameRolePivots = pivots.filter((r) => r.role === cand.role).slice(0, 3);
      const evalPivots = sameRolePivots.length > 0 ? sameRolePivots : pivots.slice(0, 3);
      const sumP = evalPivots.reduce((acc, r) => acc + Math.max(0, r.probability), 0) || 1;
      let evSaved = 0;
      let worstPivotProb = Infinity;
      for (const piv of evalPivots) {
        const pPivot = evalHybridScore(ourPicks, [...oppPicks, piv.champion]);
        const savedPp = (pPivot - pOppGetsCand) * 100;
        const normW = Math.max(0, piv.probability) / sumP;
        evSaved += normW * savedPp;
        if (pPivot < worstPivotProb - 1e-6) {
          worstPivotProb = pPivot;
          worstReplyChamp = piv.champion;
          worstReplySlotLabel = replySlotForBan.label;
          worstReplyProbPct = Math.round(piv.probability * 100);
          // Apples-to-apples (k, m+1) vs (k, m+1): net Win% saved vs leaving the banned champion open!
          worstReplyDeltaPp = savedPp;
        }
      }
      if (evalPivots.length > 0) {
        expectedDeltaPp = evSaved;
      }
    }

    return {
      ...cand,
      twoPly: {
        expectedDeltaPp: Number(expectedDeltaPp.toFixed(2)),
        worstReplyChamp,
        worstReplySlotLabel,
        worstReplyProbPct,
        worstReplyDeltaPp: Number(worstReplyDeltaPp.toFixed(2)),
      },
    };
  });
}
