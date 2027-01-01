import type { Bo5GamePlan, DraftModelBundle, FearlessBurnRecord, PlayerProfile, Role, TeamDossier } from "../types";
import { buildBanPlan, openPlanBans, type BanPlanEntry } from "./ban-plan";
import { applySeriesProgress, readSeriesProgress } from "./series-progress";
import { autoFillBo5Series, solveOptimalBo5SpendSaveDeny, type SeriesFillStrategy } from "./series-sim";
import { ROLES, build20TurnSchedule, resolveTeamRolesAndFlex } from "./turn-rules";

interface SeriesContext {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
}

export interface NextGamePlan {
  /** The whole series: finished games as played, every game still to come refilled around the burned champions. */
  plans: Bo5GamePlan[];
  next: Bo5GamePlan;
  bans: BanPlanEntry[];
  /** Planned picks of the next game that the last game burned, with what replaces them. */
  replaced: Array<{ role: Role; from: string; to: string | null }>;
}

/**
 * The plan for the next game once the last one is burned. A plan made by a fill button is solved again with the
 * same button; a plan the coach edited by hand keeps every pick that is still open, and only the burned ones change.
 */
export function planAfterGame(
  params: SeriesContext & {
    finishedGame: number;
    burns: FearlessBurnRecord[];
    plans: Bo5GamePlan[];
    strategy: SeriesFillStrategy | null;
    format: "bo3" | "bo5";
  }
): NextGamePlan | null {
  const { ourTeam, oppTeam, ourLineup, oppLineup, model, finishedGame, burns, plans, strategy, format } = params;
  const progress = readSeriesProgress({
    gameNumber: finishedGame + 1,
    burnedFearless: burns,
    ourTeamId: ourTeam.team_id,
    oppTeamId: oppTeam.team_id,
    resolveRoles: (champions, side) =>
      Object.fromEntries(
        resolveTeamRolesAndFlex(
          champions,
          model,
          side === "our" ? ourTeam : oppTeam,
          side === "our" ? ourLineup : oppLineup
        ).resolvedPicks.map((p) => [p.primaryRole, p.champion])
      ),
  });
  const before = plans.find((gp) => gp.gameNumber === finishedGame + 1);
  if (!progress || !before) return null;

  const filled =
    strategy === "comfort_first" || strategy === "save_comfort_g45"
      ? autoFillBo5Series(strategy, ourTeam, oppTeam, model, ourLineup, oppLineup, format, true, progress)
      : solveOptimalBo5SpendSaveDeny({
          ourTeam,
          oppTeam,
          model,
          ourLineupOverride: ourLineup,
          oppLineupOverride: oppLineup,
          format,
          existingSelections: plans.map((gp) => ({ ourMapSide: gp.ourMapSide, ourIsFirstPick: gp.ourIsFirstPick })),
          progress,
        }).plans;

  const kept = applySeriesProgress(plans, progress);
  let after: Bo5GamePlan[];
  if (strategy) {
    after = filled.map((gp, i) => ({
      ...gp,
      ourMapSide: plans[i]?.ourMapSide,
      ourIsFirstPick: plans[i]?.ourIsFirstPick,
    }));
  } else {
    const used = new Set(kept.flatMap((gp) => [...Object.values(gp.ourPicks), ...Object.values(gp.oppExpected)]));
    const refill = (i: number, key: "ourPicks" | "oppExpected") => {
      const picks = { ...kept[i][key] };
      for (const role of ROLES) {
        if (picks[role] || !plans[i][key][role]) continue;
        const open = filled
          .filter((gp) => !gp.played)
          .map((gp) => gp[key][role])
          .find((ch) => ch && !used.has(ch));
        if (!open) continue;
        picks[role] = open;
        used.add(open);
      }
      return picks;
    };
    after = kept.map((gp, i) =>
      gp.played ? gp : { ...gp, ourPicks: refill(i, "ourPicks"), oppExpected: refill(i, "oppExpected") }
    );
  }

  const next = after.find((gp) => gp.gameNumber === finishedGame + 1);
  if (!next) return null;
  const burned = new Set(progress.burned);
  const own = new Set(Object.values(next.ourPicks).filter(Boolean) as string[]);
  const banPlan = buildBanPlan({
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    burned,
    gameNumber: finishedGame + 1,
    model,
  });
  return {
    plans: after,
    next,
    bans: openPlanBans(banPlan, burned, own).slice(0, 3),
    replaced: ROLES.flatMap((role) => {
      const from = before.ourPicks[role];
      return from && burned.has(from) ? [{ role, from, to: next.ourPicks[role] ?? null }] : [];
    }),
  };
}

/** A finished example Game 1: the planned picks of both teams and each side's most likely bans. */
export function exampleGameOne(
  params: SeriesContext & { plan: Bo5GamePlan }
): { actions: string[]; ourIsFirstPick: boolean; ourRoles: Record<string, Role>; oppRoles: Record<string, Role> } | null {
  const { ourTeam, oppTeam, ourLineup, oppLineup, model, plan } = params;
  const ourPicks = ROLES.map((r) => plan.ourPicks[r]);
  const oppPicks = ROLES.map((r) => plan.oppExpected[r]);
  const picks = new Set([...ourPicks, ...oppPicks].filter(Boolean) as string[]);
  if (picks.size !== 10) return null;

  const used = new Set(picks);
  const byBanRate = Object.values(model.champions).sort(
    (a, b) => b.patch_ban_rate - a.patch_ban_rate || a.name.localeCompare(b.name)
  );
  const bansOf = (ours: boolean): string[] => {
    const ranked = buildBanPlan({
      ourTeam: ours ? ourTeam : oppTeam,
      oppTeam: ours ? oppTeam : ourTeam,
      ourLineup: ours ? ourLineup : oppLineup,
      oppLineup: ours ? oppLineup : ourLineup,
      gameNumber: 1,
      model,
    }).ranked.map((b) => b.champion);
    const out: string[] = [];
    for (const ch of [...ranked, ...byBanRate.map((c) => c.name)]) {
      if (out.length === 5) break;
      if (used.has(ch)) continue;
      used.add(ch);
      out.push(ch);
    }
    return out;
  };
  const queues = {
    our: { ban: bansOf(true), pick: ourPicks as string[] },
    opp: { ban: bansOf(false), pick: oppPicks as string[] },
  };
  const ourIsFirstPick = plan.ourIsFirstPick ?? true;
  const [first, second] = ourIsFirstPick
    ? [ourTeam.team_id, oppTeam.team_id]
    : [oppTeam.team_id, ourTeam.team_id];
  const actions = build20TurnSchedule(first, second).map(
    (slot) => queues[slot.teamId === ourTeam.team_id ? "our" : "opp"][slot.type].shift() ?? ""
  );
  const rolesOf = (side: Partial<Record<Role, string>>) =>
    Object.fromEntries(ROLES.map((r) => [side[r]!, r])) as Record<string, Role>;
  return { actions, ourIsFirstPick, ourRoles: rolesOf(plan.ourPicks), oppRoles: rolesOf(plan.oppExpected) };
}
