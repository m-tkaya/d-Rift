import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildTurnCalibrationReceipt } from "./cockpit-intel";
import { computeCompWinCondition } from "./scrim-optimizer";
import { buildOpponentBrief } from "../brief-engine";
import { computeEloDeconfoundedDraftEdge, resolveTeamRolesAndFlex } from "../draft-engine";
import { isWinPctSupported } from "../draft/comp-audit";
import { exampleGameOne, planAfterGame } from "../draft/next-game-plan";
import { buildBanPlan } from "../draft/ban-plan";
import { defaultSeriesPlans } from "../draft/series-sim";
import { build20TurnSchedule, ROLES } from "../draft/turn-rules";
import { POOL_RULE_NOTE, poolTierLabel, reasonWinPct, stageRecord } from "../player-data";
import type { DraftModelBundle, FearlessBurnRecord, TeamDossier, TeamsIndexBundle } from "../types";

const dataDir = path.resolve(__dirname, "../../../public/data");
const read = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf-8")) as T;
const model = read<DraftModelBundle>("draft_model.json");
const index = read<TeamsIndexBundle>("teams_index.json");
const team = (id: string) => read<TeamDossier>(`teams/${id}.json`);
const c9 = team("47351");
const lyon = team("54198");

const NORMAL = ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"];
const OPP = ["Rumble", "Wukong", "Azir", "Ashe", "Nautilus"];
const lineups = { ourLineup: c9.active_lineup, oppLineup: lyon.active_lineup };
const edgeOf = (ours: string[], opp: string[] = OPP) =>
  computeEloDeconfoundedDraftEdge({ ourTeam: c9, oppTeam: lyon, ourPicks: ours, oppPicks: opp, ourMapSide: "blue", ourIsFirstPick: true, burnedFearless: new Set(), comfortSlider: 50, model, ...lineups });

describe("a champion no pro plays in that role", () => {
  const top = (champion: string) => edgeOf([champion, "Sejuani", "Orianna", "Jinx", "Braum"]);

  it.each(["Yuumi", "Soraka"])("%s top is SEVERE, named, and gets no Win%%", (champion) => {
    const risk = top(champion).structuralRisk;
    expect(risk.ours.level).toBe("SEVERE");
    expect(risk.ours.unseenRoles).toEqual([`${champion} top`]);
    expect(risk.ours.reasons.join(" ")).toContain(`${champion} off-role top (never played there in our pro data)`);
    expect(isWinPctSupported(risk)).toBe(false);
  });

  it("also counts when the enemy does it, and leaves the learned number itself alone", () => {
    const mine = edgeOf(["Yuumi", ...NORMAL.slice(1)]);
    const theirs = edgeOf(NORMAL, ["Yuumi", ...OPP.slice(1)]);
    expect(theirs.structuralRisk.ours.level).toBe("NONE");
    expect(theirs.structuralRisk.opp.unseenRoles).toEqual(["Yuumi top"]);
    expect(isWinPctSupported(theirs.structuralRisk)).toBe(false);
    expect(mine.projectedProb).toBeGreaterThan(0);
    expect(mine.projectedProb).toBeLessThan(1);
  });

  it("does not touch rare picks that pros do play there (Poppy support)", () => {
    expect(model.champions.Poppy.role_probs.support).toBeGreaterThan(0);
    const risk = edgeOf(["K'Sante", "Sejuani", "Orianna", "Jinx", "Poppy"]).structuralRisk;
    expect(risk.ours.unseenRoles).toBeUndefined();
    expect(isWinPctSupported(risk)).toBe(true);
  });

  it("the win plan names the pick instead of praising the comp, for either side", () => {
    const planOf = (ourPicks: string[], oppPicks: string[]) =>
      computeCompWinCondition({
        ourTeam: c9,
        oppTeam: lyon,
        ourPicks,
        oppPicks,
        // As in the cockpit: both screens read the same resolved lanes.
        ourResolved: resolveTeamRolesAndFlex(ourPicks, model, c9).resolvedPicks,
        oppResolved: resolveTeamRolesAndFlex(oppPicks, model, lyon).resolvedPicks,
        model,
      }).headline;
    expect(planOf(["Yuumi", ...NORMAL.slice(1)], OPP)).toMatch(/Yuumi top \(off-role\): no pro game/);
    expect(planOf(NORMAL, ["Yuumi", ...OPP.slice(1)])).toMatch(/has Yuumi top \(off-role\), never played there/);
    expect(planOf(NORMAL, OPP)).not.toMatch(/off-role/);
  });
});

describe("pool records", () => {
  it("prints a percentage only from 10 games on", () => {
    expect(stageRecord(1, 2)).toBe("1W–1L");
    expect(stageRecord(7, 9)).toBe("7W–2L");
    expect(stageRecord(8, 12)).toBe("8W–4L · 67%");
  });

  it("names the tiers 1–2 / 3–4 / 5+ and says whose rule it is", () => {
    expect([0, 1, 2, 3, 4, 5, 20].map(poolTierLabel)).toEqual([
      "No stage games", "Tried", "Tried", "Comfort", "Comfort", "Regular", "Regular",
    ]);
    expect(POOL_RULE_NOTE).toMatch(/d-Rift rules.*not a coaching standard/);
  });

  it("reads a quoted record back, so low-record reasons are still caught", () => {
    expect(reasonWinPct("Dhokla 1W–4L · 30% patch ban")).toBe(20);
    expect(reasonWinPct("30% patch ban")).toBeNull();
  });

  it("no opponent's ban plan quotes a percentage for fewer than 10 games", () => {
    for (const card of index.teams.filter((t) => t.team_id !== c9.team_id)) {
      for (const b of buildBanPlan({ ourTeam: c9, oppTeam: team(card.team_id), model }).ranked) {
        for (const m of `${b.why} ${b.suggestion.reason}`.matchAll(/(\d+)W–(\d+)L[ ,(·]+\d+%(?! patch| global)/g)) {
          expect(Number(m[1]) + Number(m[2]), `${card.team_name}: ${m[0]}`).toBeGreaterThanOrEqual(10);
        }
      }
    }
  });
});

it.each(index.teams.filter((t) => t.team_id !== c9.team_id).map((t) => [t.team_name, t.team_id] as const))(
  "the brief against %s prints no win rate for fewer than 10 games",
  (name, teamId) => {
    const opp = team(teamId);
    for (const [ourTeam, oppTeam] of [[c9, opp], [opp, c9]]) {
      for (const item of buildOpponentBrief({ ourTeam, oppTeam, model, teamsIndex: index, locale: "en" })) {
        const text = `${item.headline} ${item.detail} ${item.evidence?.label ?? ""}`;
        expect(text, name).not.toMatch(/(?<![≥\d])\d+% WR/);
        for (const m of text.matchAll(/(\d+)W?–(\d+)L? \(\d+%\)/g)) {
          expect(Number(m[1]) + Number(m[2]), `${name}: ${m[0]}`).toBeGreaterThanOrEqual(10);
        }
      }
    }
  }
);

describe("plain language", () => {
  it("the coach's accuracy note has no model jargon and says common is not best", () => {
    const note = buildTurnCalibrationReceipt({
      slot: build20TurnSchedule("a", "b")[6],
      gameNumber: 1,
      validation: read("validation_report.json"),
    })!.plainNote;
    expect(note).toMatch(/Common, not proven best/);
    expect(note).not.toMatch(/ECE|FISTA|GBDT|holdout|softmax/i);
  });

  it("coach screens carry no method names", () => {
    const src = path.resolve(__dirname, "../..");
    const skip = /ProofLab|ProofReplay|MethodologyDrawer/;
    const files = ["components", "components/cockpit", "components/draft-cockpit", "components/app-shell"].flatMap((d) =>
      fs.readdirSync(path.join(src, d)).filter((f) => f.endsWith(".tsx") && !skip.test(f)).map((f) => path.join(src, d, f))
    );
    for (const f of files) {
      const code = fs
        .readFileSync(f, "utf-8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/.*$/gm, "");
      expect(code, path.basename(f)).not.toMatch(
        /Hungarian |Kuhn|Δ₂|FISTA|GBDT|softmax|LogLoss (?:\{|\$)|WHR|Wilson CI|RoFS Minimax|\(Minimax\)|deconfounded/
      );
    }
  });
});

describe("You lost Game 1. What now?", () => {
  const plans = defaultSeriesPlans({ ourTeam: c9, oppTeam: lyon, model, ...lineups }).bo5;
  const ctx = { ourTeam: c9, oppTeam: lyon, ourLineup: c9.active_lineup, oppLineup: lyon.active_lineup, model };
  const burn = (gp: (typeof plans)[number]): FearlessBurnRecord[] =>
    ROLES.flatMap((role) => [
      { champion: gp.ourPicks[role]!, gameNumber: 1, teamId: c9.team_id, role },
      { champion: gp.oppExpected[role]!, gameNumber: 1, teamId: lyon.team_id, role },
    ]);

  it("builds a complete, legal example Game 1", () => {
    const game = exampleGameOne({ ...ctx, plan: plans[0] })!;
    expect(game.actions.filter(Boolean)).toHaveLength(20);
    expect(new Set(game.actions).size).toBe(20);
    const ours = Object.keys(game.ourRoles);
    expect(ours.sort()).toEqual(Object.values(plans[0].ourPicks).sort());
  });

  it.each(["optimal_hungarian", "comfort_first", null] as const)("plan for Game 2 (%s) uses nothing burned", (strategy) => {
    // The enemy took two of our planned Game 2 picks.
    const surprise = { ...plans[0], oppExpected: { ...plans[0].oppExpected, mid: plans[1].ourPicks.mid, top: plans[1].ourPicks.top } };
    const burns = burn(surprise);
    const out = planAfterGame({ ...ctx, finishedGame: 1, burns, plans, strategy, format: "bo5" })!;
    const burned = new Set(burns.map((b) => b.champion));
    expect(out.replaced.map((r) => r.role)).toEqual(["top", "mid"]);
    expect(out.replaced.every((r) => r.to && !burned.has(r.to))).toBe(true);
    expect(out.bans).toHaveLength(3);
    expect(out.bans.some((b) => burned.has(b.champion))).toBe(false);
    const all = out.plans.flatMap((gp) => [...Object.values(gp.ourPicks), ...Object.values(gp.oppExpected)]);
    expect(new Set(all).size).toBe(all.length);
    expect(Object.keys(out.next.ourPicks)).toHaveLength(5);
    expect(out.plans[0].played).toBe(true);
    if (strategy === null) {
      for (const role of ["jungle", "bot", "support"] as const) {
        expect(out.next.ourPicks[role], "hand-made plan keeps open picks").toBe(plans[1].ourPicks[role]);
      }
    }
  });

  it("gives the same bans as the ban plan of that game", () => {
    const burns = burn(plans[0]);
    const out = planAfterGame({ ...ctx, finishedGame: 1, burns, plans, strategy: "optimal_hungarian", format: "bo5" })!;
    const ranked = buildBanPlan({ ...ctx, burned: burns.map((b) => b.champion), gameNumber: 2 }).ranked.map((b) => b.champion);
    expect(out.bans.every((b) => ranked.includes(b.champion))).toBe(true);
  });
});

it("flex resolution still finds the roles the risk rule needs", () => {
  const roles = resolveTeamRolesAndFlex(["Yuumi", ...NORMAL.slice(1)], model, c9).resolvedPicks;
  expect(roles.find((r) => r.champion === "Yuumi")?.primaryRole).toBe("top");
});
