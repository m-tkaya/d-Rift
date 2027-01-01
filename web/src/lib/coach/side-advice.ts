import { possessive } from "../i18n";
import { presenceLabel } from "../meta-window";
import { hasPlayerData, isComfortPoolEntry, poolRecordLabel } from "../player-data";
import type {
  Bo5GamePlan,
  DraftModelBundle,
  Empirical2026FirstSelection,
  MapSide,
  PlayerProfile,
  Role,
  TeamDossier,
} from "../types";
import { openingPickCall } from "./opening-pick";
import { resolveBo5GameSelection } from "./shared";

const ROLES: Role[] = ["top", "jungle", "mid", "bot", "support"];

/** Shown wherever Fearless depth sits next to a Win% (OPUS-16). */
export const POOL_DEPTH_NOTE =
  "Pool depth is a planning risk; it has not improved win prediction on 2026 data";

export interface SideOrderAdvice {
  /** How to use the side and order selected for this game. */
  orderAction: string;
  /** Draft's top opening call when we have 1st Pick, otherwise null. */
  secureChampion: string | null;
  /** Who decides the other half after this selection. Filled by the selection solver, null before that. */
  handover: string | null;
  /** Opponent selection habit as k/n, or an explicit "no history". */
  opponentHabit: string;
  /** League-wide pick-order evidence, read from the shipped data. */
  pickOrderEvidence: string;
}

/** Never hard-codes the figure: without the shipped 2026 split we state the finding without a number. */
export function pickOrderEvidence(
  model: DraftModelBundle,
  empirical?: Empirical2026FirstSelection
): string {
  const fp = empirical?.fp;
  const stat = fp && fp.games > 0 ? ` (${(fp.wr * 100).toFixed(1)}%, n=${fp.games})` : "";
  const measurable = Math.abs(model.logistic_weights.first_pick_order ?? 0) > 1e-6;
  return measurable ? `Pick order: 1st Pick win rate${stat}` : `Pick order: no measurable win effect${stat}`;
}

function opponentSelectionHabit(opp: TeamDossier): string {
  const fs = opp.coach_dna.first_selection_2026;
  const n = fs.post_loss_opportunities;
  if (n > 0 && fs.retained_first_pick_rate !== null) {
    return `${opp.team_name} took 1st Pick after ${Math.round(fs.retained_first_pick_rate * n)}/${n} losses`;
  }
  if (fs.red_side_2026_n > 0 && fs.red_side_first_pick_rate !== null) {
    const k = Math.round(fs.red_side_first_pick_rate * fs.red_side_2026_n);
    return `${opp.team_name} held 1st Pick in ${k}/${fs.red_side_2026_n} Red-side games`;
  }
  return `${opp.team_name} has no 2026 selection history`;
}

/**
 * Pick order carries no measured Win% edge, so this never tells the coach to change it.
 * It reads the side and order the coach has selected for this game and says how to use them.
 */
export function buildSideOrderAdvice(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  burnedFearless?: Set<string>;
  gameNumber: number;
  /** The coach's choice for this game. Missing fields fall back to the same default as Plan and Draft. */
  selection?: { ourMapSide?: MapSide; ourIsFirstPick?: boolean };
  model: DraftModelBundle;
  empirical2026?: Empirical2026FirstSelection;
}): SideOrderAdvice {
  const { ourTeam, oppTeam, burnedFearless, gameNumber, model, empirical2026 } = params;
  const ourLineup = params.ourLineup ?? ourTeam.active_lineup;
  const oppLineup = params.oppLineup ?? oppTeam.active_lineup;
  const { ourMapSide, ourIsFirstPick } = resolveBo5GameSelection({
    gameNumber: gameNumber as Bo5GamePlan["gameNumber"],
    ourMapSide: params.selection?.ourMapSide,
    ourIsFirstPick: params.selection?.ourIsFirstPick,
  });
  const plan = `Game ${gameNumber} plan is ${ourMapSide === "blue" ? "Blue" : "Red"} + ${ourIsFirstPick ? "1st" : "2nd"} Pick`;
  const shared = {
    handover: null,
    opponentHabit: opponentSelectionHabit(oppTeam),
    pickOrderEvidence: pickOrderEvidence(model, empirical2026),
  };

  if (!ourIsFirstPick) {
    const lastAnswer = ROLES.filter((r) => hasPlayerData(ourLineup[r]))
      .map((role) => ({
        name: ourLineup[role].player_name,
        n: ourLineup[role].pool.filter((p) => isComfortPoolEntry(p) && !burnedFearless?.has(p.champion)).length,
      }))
      .sort((a, b) => b.n - a.n)[0];
    const target =
      lastAnswer && lastAnswer.n > 0 ? ` for ${lastAnswer.name} (${lastAnswer.n} comfort picks open)` : "";
    return { ...shared, orderAction: `${plan}: keep the last answer${target}`, secureChampion: null };
  }

  const call = openingPickCall({ ourTeam, oppTeam, ourLineup, oppLineup, burnedFearless, gameNumber, model });
  if (!call) return { ...shared, orderAction: `${plan}: no open champion stands out`, secureChampion: null };
  const player = ourLineup[call.role];
  const own = player?.pool.find((p) => p.champion === call.champion);
  const rival = oppLineup[call.role]?.pool.find((p) => p.champion === call.champion && isComfortPoolEntry(p));
  const notes = [
    own
      ? poolRecordLabel(own)
      : presenceLabel(model.champions[call.champion]?.patch_presence ?? 0, [ourTeam, oppTeam]),
    ...(rival ? [`${oppLineup[call.role].player_name} plays it too, ${rival.games} games`] : []),
  ];
  return {
    ...shared,
    orderAction: `${plan}: open with ${possessive(player?.player_name ?? ourTeam.team_name)} ${call.champion} (${notes.join("; ")}), Draft's top call`,
    secureChampion: call.champion,
  };
}
