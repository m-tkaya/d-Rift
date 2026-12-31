import { possessive } from "../i18n";
import { hasPlayerData } from "../player-data";
import type {
  DraftModelBundle,
  Empirical2026FirstSelection,
  PlayerProfile,
  Role,
  TeamDossier,
} from "../types";

const ROLES: Role[] = ["top", "jungle", "mid", "bot", "support"];
const COMFORT_GAMES = 3;

/** Shown wherever Fearless depth sits next to a Win% (OPUS-16). */
export const POOL_DEPTH_NOTE =
  "Pool depth is a planning risk; it has not improved win prediction on 2026 data";

export interface SideOrderAdvice {
  /** Which champion access argument, if any, justifies 1st Pick. */
  orderAction: string;
  /** Champion that would justify 1st Pick, when we have one. */
  secureChampion: string | null;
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
 * Pick order carries no measured Win% edge, so the reason to want it is champion access.
 * Names the one proven pick worth 1st Pick, or the lane that gains most from answering last.
 */
export function buildSideOrderAdvice(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  burnedFearless?: Set<string>;
  model: DraftModelBundle;
  empirical2026?: Empirical2026FirstSelection;
}): SideOrderAdvice {
  const { ourTeam, oppTeam, burnedFearless, model, empirical2026 } = params;
  const ourLineup = params.ourLineup ?? ourTeam.active_lineup;
  const oppLineup = params.oppLineup ?? oppTeam.active_lineup;
  const open = (ch: string) => !burnedFearless?.has(ch);

  const secure = ROLES.flatMap((role) =>
    (ourLineup[role]?.pool ?? [])
      .filter((p) => open(p.champion) && p.games >= COMFORT_GAMES && p.raw_wr >= 0.5)
      .map((p) => {
        const rival = oppLineup[role]?.pool.find((x) => x.champion === p.champion && x.games >= COMFORT_GAMES);
        const presence = model.champions[p.champion]?.patch_presence ?? 0;
        return { role, p, rival, presence, score: presence + (rival ? 0.3 : 0) + p.eb_wr * 0.2 };
      })
  )
    .filter((x) => x.presence >= 0.25)
    .sort((a, b) => b.score - a.score || a.p.champion.localeCompare(b.p.champion))[0];

  const lastAnswer = ROLES.filter((r) => hasPlayerData(ourLineup[r]))
    .map((role) => ({
      name: ourLineup[role].player_name,
      n: ourLineup[role].pool.filter((p) => p.games >= COMFORT_GAMES && open(p.champion)).length,
    }))
    .sort((a, b) => b.n - a.n)[0];
  const keepLast =
    lastAnswer && lastAnswer.n > 0
      ? `2nd Pick keeps the last answer for ${lastAnswer.name} (${lastAnswer.n} comfort picks open)`
      : "2nd Pick keeps the last answer";

  const orderAction = secure
    ? `Take 1st Pick only to secure ${possessive(ourLineup[secure.role].player_name)} ${secure.p.champion} (${secure.p.wins}W–${secure.p.games - secure.p.wins}L${
        secure.rival ? `; ${oppLineup[secure.role].player_name} plays it too, ${secure.rival.games} games` : ""
      }); otherwise ${keepLast}`
    : `No must-secure champion is open, so ${keepLast}`;

  return {
    orderAction,
    secureChampion: secure?.p.champion ?? null,
    opponentHabit: opponentSelectionHabit(oppTeam),
    pickOrderEvidence: pickOrderEvidence(model, empirical2026),
  };
}
