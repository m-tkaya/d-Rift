import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applySeriesProgress,
  autoFillBo5Series,
  lintBo5Series,
  readSeriesProgress,
  reconcileBo5PlansWithVetoes,
  resolvePlannerLaunch,
  ROLES,
  solveOptimalBo5SpendSaveDeny,
  type SeriesProgress,
} from "../draft-engine";
import type { Bo5GamePlan, DraftModelBundle, FearlessBurnRecord, Role, TeamDossier } from "../types";

const dataDir = path.resolve(__dirname, "../../../public/data");
const read = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf-8")) as T;
const model = read<DraftModelBundle>("draft_model.json");
const c9 = read<TeamDossier>("teams/47351.json");
const lyon = read<TeamDossier>("teams/54198.json");

type Picks = Record<Role, string>;
const G1_OURS: Picks = { top: "Gnar", jungle: "Sejuani", mid: "Syndra", bot: "Ashe", support: "Neeko" };
const G1_OPP: Picks = { top: "Rumble", jungle: "Wukong", mid: "Akali", bot: "Yunara", support: "Lulu" };
const G2_OURS: Picks = { top: "Renekton", jungle: "Vi", mid: "Orianna", bot: "Ezreal", support: "Nautilus" };
const G2_OPP: Picks = { top: "K'Sante", jungle: "Nocturne", mid: "Ryze", bot: "Varus", support: "Rell" };

const burns = (gameNumber: number, ours: Picks, opp: Picks): FearlessBurnRecord[] =>
  ROLES.flatMap((role) => [
    { champion: ours[role], gameNumber, teamId: c9.team_id, role },
    { champion: opp[role], gameNumber, teamId: lyon.team_id, role },
  ]);
const progressAt = (gameNumber: number, burnedFearless: FearlessBurnRecord[]) =>
  readSeriesProgress({
    gameNumber,
    burnedFearless,
    ourTeamId: c9.team_id,
    oppTeamId: lyon.team_id,
    resolveRoles: () => ({}),
  });
const afterG1 = progressAt(2, burns(1, G1_OURS, G1_OPP))!;
const afterG2 = progressAt(3, [...burns(1, G1_OURS, G1_OPP), ...burns(2, G2_OURS, G2_OPP)])!;

const picksOf = (gp: Bo5GamePlan) => [...Object.values(gp.ourPicks), ...Object.values(gp.oppExpected)];

function expectLegal(plans: Bo5GamePlan[], progress: SeriesProgress) {
  for (const done of progress.playedGames) {
    const gp = plans[done.gameNumber - 1];
    expect(gp.ourPicks).toEqual(done.ourPicks);
    expect(gp.oppExpected).toEqual(done.oppExpected);
  }
  const open = plans.filter((gp) => !gp.played);
  expect(open).toHaveLength(plans.length - progress.playedGames.length);
  for (const gp of open) expect(Object.keys(gp.ourPicks), `Game ${gp.gameNumber}`).toHaveLength(5);
  const all = plans.flatMap(picksOf);
  expect(new Set(all).size).toBe(all.length);
  const errors = lintBo5Series(plans, c9, lyon, model).filter((i) => i.severity === "error");
  expect(errors).toEqual([]);
}

describe("series progress: finished games are the source of truth", () => {
  it.each(["comfort_first", "save_comfort_g45"] as const)("%s keeps played games and never reuses a burned champion", (s) => {
    for (const p of [afterG1, afterG2]) {
      expectLegal(autoFillBo5Series(s, c9, lyon, model, undefined, undefined, "bo5", true, p), p);
    }
    expectLegal(autoFillBo5Series(s, c9, lyon, model, undefined, undefined, "bo3", true, afterG1), afterG1);
  });

  it.each([
    ["bo5", afterG1],
    ["bo5", afterG2],
    ["bo3", afterG1],
  ] as const)("Optimal Spend / Save / Deny keeps played games (%s)", (format, progress) => {
    expectLegal(solveOptimalBo5SpendSaveDeny({ ourTeam: c9, oppTeam: lyon, model, format, progress }).plans, progress);
  });

  it("shows played games in the plan, drops burned champions from open games and can be undone", () => {
    const plan = autoFillBo5Series("comfort_first", c9, lyon, model);
    const shown = applySeriesProgress(plan, afterG1);
    expect(shown[0]).toMatchObject({ played: true, ourPicks: G1_OURS, oppExpected: G1_OPP });
    for (const gp of shown.slice(1)) {
      expect(gp.played).toBeUndefined();
      for (const ch of picksOf(gp)) expect(afterG1.burned).not.toContain(ch);
    }
    expect(applySeriesProgress(shown, null).some((gp) => gp.played)).toBe(false);
  });

  it("flags a burned champion put into an open game, but never the finished game itself", () => {
    const shown = applySeriesProgress(autoFillBo5Series("comfort_first", c9, lyon, model), afterG1);
    shown[1].ourPicks.top = "Gnar";
    const issues = lintBo5Series(shown, c9, lyon, model);
    expect(issues.some((i) => i.severity === "error" && i.gameNumber === 2 && i.champion === "Gnar")).toBe(true);
    expect(issues.filter((i) => i.gameNumber === 1)).toEqual([]);
  });

  it("calls a lane an open slot, not an exhausted pool, while a legal champion is left", () => {
    const shown = applySeriesProgress(autoFillBo5Series("comfort_first", c9, lyon, model), afterG1);
    delete shown[1].ourPicks.jungle;
    const slot = lintBo5Series(shown, c9, lyon, model).find((i) => i.id === "empty-2-jungle")!;
    expect(slot.title).toBe("Game 2 Open Slot (JUNGLE)");
    expect(slot.suggestedSwap).toBeTruthy();
    expect(afterG1.burned).not.toContain(slot.suggestedSwap);
  });

  it("does not rewrite a finished game when its champion is vetoed later", () => {
    const shown = applySeriesProgress(autoFillBo5Series("comfort_first", c9, lyon, model), afterG1);
    const ourLineup = { ...c9.active_lineup, top: { ...c9.active_lineup.top, vetoed_champions: ["Gnar"] } };
    const { plans } = reconcileBo5PlansWithVetoes({
      plans: shown, ourTeam: c9, oppTeam: lyon, ourLineup, oppLineup: lyon.active_lineup, model,
    });
    expect(plans[0].ourPicks.top).toBe("Gnar");
  });

  it("reads lanes from the resolver when a shared link carries no roles", () => {
    const noRoles = burns(1, G1_OURS, G1_OPP).map(({ champion, gameNumber, teamId }) => ({ champion, gameNumber, teamId }));
    const progress = readSeriesProgress({
      gameNumber: 2,
      burnedFearless: noRoles,
      ourTeamId: c9.team_id,
      oppTeamId: lyon.team_id,
      resolveRoles: (_, side) => (side === "our" ? G1_OURS : G1_OPP),
    })!;
    expect(progress.playedGames[0].ourPicks).toEqual(G1_OURS);
  });

  it("does not treat a rehearsal launched from the plan as played", () => {
    expect(progressAt(2, burns(1, G1_OURS, G1_OPP).map((b) => ({ ...b, planned: true })))).toBeNull();
  });

  it("launch buttons never replace the live series", () => {
    const at = (targetGame: number, progress: SeriesProgress | null, boardHasPicks = false, liveGame = 2) =>
      resolvePlannerLaunch({ targetGame, liveGame, progress, boardHasPicks });
    expect(at(2, afterG1)).toBe("resume");
    expect(at(2, afterG1, true)).toBe("resume");
    expect(at(1, afterG1)).toBe("already_played");
    expect(at(4, afterG1)).toBe("not_yet");
    expect(at(1, null, true, 1)).toBe("resume");
    expect(at(1, null, false, 1)).toBe("fresh");
    expect(at(3, null, false, 1)).toBe("fresh");
  });
});
