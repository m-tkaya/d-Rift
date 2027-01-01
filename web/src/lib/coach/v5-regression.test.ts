import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  autoFillBo5Series,
  build20TurnSchedule,
  computeEloDeconfoundedDraftEdge,
  computeScrimPrescription,
  computeLiveMacroPlanRead,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
  solveOptimalBo5SpendSaveDeny,
} from "../draft-engine";
import { buildOpponentBrief } from "../brief-engine";
import { buildBanPlan } from "../draft/ban-plan";
import { jungleMacroSubject, readObjectiveRates } from "../draft/macro-read";
import { metaWindowLabel, presenceLabel } from "../meta-window";
import { defaultEnterIndex, getTeamAliases, rankNameMatches, scoreEntityMatch } from "../search-engine";
import { openingPickCall } from "./opening-pick";
import { parsePastedPoolsText } from "./paste-parser";
import { buildSeason16Whiteboard } from "./stage-export";
import { evalCompScoreAndDiag } from "../draft/comp-audit";
import { explainMissingCores } from "../draft/series-sim";
import { getActiveProtects, isComfortPoolEntry, isPlanReadyEntry, poolRecordLabel } from "../player-data";
import {
  applyPlayerOverridesToLineup,
  computeCockpitHeroPipeline,
  generateAutoStageRules,
  simulateRolePinchStressTest,
  solve2026RoFsMinimax,
  createCustomAcademyPlayer,
  mergePracticePoolIntoLineup,
  playerChampOverrideKey,
} from "../pro-coach";
import type { DraftModelBundle, PlayerProfile, Role, TeamDossier, TeamsIndexBundle } from "../types";

const dataDir = path.resolve(__dirname, "../../../public/data");
const read = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf-8")) as T;
export const teamsIndex = read<TeamsIndexBundle>("teams_index.json");
export const model = read<DraftModelBundle>("draft_model.json");
const team = (id: string) => read<TeamDossier>(`teams/${id}.json`);
const c9 = team("47351");
const lyon = team("54198");

const frog = createCustomAcademyPlayer("Frog", "top");
const baseLineup: Record<Role, PlayerProfile> = { ...c9.active_lineup, top: frog };
const mid = c9.active_lineup.mid;

/** Our pick suggestions as Draft shows them: Blue side, 1st Pick, no bans. */
function pickTurn(ourLineup: Record<Role, PlayerProfile>, ourPicks: string[] = [], ourBans: string[] = []) {
  const schedule = build20TurnSchedule(c9.team_id, lyon.team_id);
  const slot = schedule.filter((x) => x.type === "pick" && x.teamId === c9.team_id)[ourPicks.length];
  const next = schedule.find((x) => x.seq > slot.seq && x.teamId === lyon.team_id);
  const nextPick = schedule.find((x) => x.seq > slot.seq && x.teamId === lyon.team_id && x.type === "pick");
  const ours = resolveTeamRolesAndFlex(ourPicks, model, c9, ourLineup, "en");
  const opps = resolveTeamRolesAndFlex([], model, lyon, lyon.active_lineup, "en");
  return computeCockpitHeroPipeline({
    slot,
    isDraftComplete: false,
    isOurTurn: true,
    ourTeam: c9,
    oppTeam: lyon,
    ourLineup,
    oppLineup: lyon.active_lineup,
    ourPicks,
    oppPicks: [],
    ourBans,
    oppBans: [],
    ourResolved: ours.resolvedPicks,
    oppResolved: opps.resolvedPicks,
    ourOpenRoleProbs: ours.openRoleProbs,
    oppOpenRoleProbs: opps.openRoleProbs,
    priorSeriesBansByOur: new Set<string>(),
    priorSeriesBansByOpp: new Set<string>(),
    burnedSet: new Set(),
    unavailable: new Set([...ourBans, ...ourPicks]),
    comfortSlider: 50,
    gameNumber: 1,
    seriesFormat: "bo5",
    ourMapSide: "blue",
    ourIsFirstPick: true,
    nextOppSlot: next,
    nextOppPickSlot: nextPick,
    oppScrimIntel: [],
    model,
    locale: "en",
  } as never).activeHeroSuggestions;
}

describe("V5-01: a coach mark never becomes a match record", () => {
  const thin = mid.pool.find((p) => p.champion === "Cassiopeia");
  const unplayed = Object.values(model.champions)
    .filter((c) => (c.active_role_probs.mid ?? 0) >= 0.5 && !mid.pool.some((p) => p.champion === c.name))
    .sort((a, b) => b.patch_presence - a.patch_presence)[0].name;
  const marked = applyPlayerOverridesToLineup({
    teamId: c9.team_id,
    lineup: baseLineup,
    overrides: {
      [playerChampOverrideKey(c9.team_id, mid.player_id, unplayed)]: "core",
      ...(thin ? { [playerChampOverrideKey(c9.team_id, mid.player_id, thin.champion)]: "scrim" as const } : {}),
    },
    practiceAdditions: [{ role: "top", champion: "Renekton" }],
    model,
  });

  it("keeps real games, wins and rates, and stores the mark separately", () => {
    expect(mid.pool.some((p) => p.champion === unplayed)).toBe(false);
    const cass = marked.mid.pool.find((p) => p.champion === unplayed)!;
    const renekton = marked.top.pool.find((p) => p.champion === "Renekton")!;
    expect(cass).toMatchObject({ games: 0, wins: 0, coachReady: "core" });
    expect(renekton).toMatchObject({ games: 0, wins: 0, coachReady: "scrim" });
    expect(thin!.games).toBeLessThan(6);
    const { coachReady, ...rest } = marked.mid.pool.find((p) => p.champion === thin!.champion)!;
    expect(coachReady).toBe("scrim");
    expect(rest).toEqual(thin);
    expect(marked.mid.comfort_count_ge3).toBe(mid.pool.filter(isComfortPoolEntry).length);
  });

  it("counts the pick as ready for planning but not as stage comfort, and labels it honestly", () => {
    const cass = marked.mid.pool.find((p) => p.champion === unplayed)!;
    expect(isPlanReadyEntry(cass)).toBe(true);
    expect(isComfortPoolEntry(cass)).toBe(false);
    expect(poolRecordLabel(cass)).toBe("Coach Core · no stage games");
    expect(poolRecordLabel(marked.top.pool[0])).toBe("Coach-added · no stage games");
    expect(poolRecordLabel(cass)).not.toMatch(/\d+W/);
  });

  it("does not move Win% when the marked champions are drafted", () => {
    for (const ourPicks of [["Renekton", "Cassiopeia"], ["Renekton", unplayed], [unplayed]]) {
      const edge = (ourLineup: Record<Role, PlayerProfile>) =>
        computeEloDeconfoundedDraftEdge({
          ourTeam: c9,
          oppTeam: lyon,
          ourLineup,
          oppLineup: lyon.active_lineup,
          ourMapSide: "blue",
          ourIsFirstPick: true,
          gameNumber: 3,
          ourPicks,
          oppPicks: ["Jayce", "Vi", "Jinx"],
          burnedFearless: new Set(mid.pool.slice(0, 3).map((p) => p.champion)),
          comfortSlider: 50,
          model,
        });
      expect(edge(marked).projectedProb).toBe(edge(baseLineup).projectedProb);
    }
  });

  it("merging the practice pool alone is equally honest", () => {
    const merged = mergePracticePoolIntoLineup(c9.active_lineup, [{ role: "mid", champion: mid.pool[0].champion }], model);
    const { coachReady, ...rest } = merged.mid.pool[0];
    expect(coachReady).toBe("scrim");
    expect(rest).toEqual(mid.pool[0]);
  });
});

const override = (state: "core" | "scrim" | "veto", champions: string[], role: Role = "mid") =>
  applyPlayerOverridesToLineup({
    teamId: c9.team_id,
    lineup: c9.active_lineup,
    overrides: Object.fromEntries(
      champions.map((ch) => [playerChampOverrideKey(c9.team_id, c9.active_lineup[role].player_id, ch), state])
    ),
    model,
  });

describe("V5-05: one veto and one Core list for every screen", () => {
  const vetoed = override("veto", ["Akali"]);

  it("drops a vetoed champion from protects, brief, plan, practice, stage rules and draft calls", () => {
    expect(getActiveProtects(c9, c9.active_lineup).some((p) => p.champion === "Akali")).toBe(true);
    expect(getActiveProtects(c9, vetoed).some((p) => p.champion === "Akali")).toBe(false);

    const brief = buildOpponentBrief({ ourTeam: c9, oppTeam: lyon, ourLineup: vetoed, model, teamsIndex });
    const protect = brief.find((i) => i.kind === "protect")!;
    expect(`${protect.headline} ${protect.detail} ${protect.champions.join()}`).not.toContain("Akali");

    for (const strategy of ["comfort_first", "save_comfort_g45"] as const) {
      const plans = autoFillBo5Series(strategy, c9, lyon, model, vetoed);
      expect(plans.flatMap((g) => Object.values(g.ourPicks))).not.toContain("Akali");
    }
    const rx = computeScrimPrescription({ ourTeam: c9, oppTeam: lyon, ourLineupOverride: vetoed, model, simulations: 200 });
    expect(JSON.stringify(rx.items.map((r) => r.champion))).not.toContain("Akali");
    const rules = generateAutoStageRules({ ourTeam: c9, oppTeam: lyon, ourLineup: vetoed, oppLineup: lyon.active_lineup, rofsMinimax: solve2026RoFsMinimax({ ourTeam: c9, oppTeam: lyon, gameNumber: 1, selector: "us", model }) });
    expect(JSON.stringify(rules)).not.toMatch(/Loki[^"]*Akali|bans Akali/);
  });

  it("never calls a vetoed champion on our pick turns, while the opponent may still take it", () => {
    for (const ourPicks of [[], ["Jayce", "Vi", "Jinx", "Nautilus"]]) {
      const draft = (ourLineup: Record<Role, PlayerProfile>) => pickTurn(ourLineup, ourPicks);
      const calls = draft(vetoed);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.map((s) => s.champion)).not.toContain("Akali");
    }
  });

  it("puts every Core pick into the plan once, without a severe comp, or says why it cannot", () => {
    const cores = ["Cassiopeia", "Anivia"];
    const lineup = override("core", cores);
    const filled = [
      ...(["comfort_first", "save_comfort_g45"] as const).map((s) => autoFillBo5Series(s, c9, lyon, model, lineup)),
      solveOptimalBo5SpendSaveDeny({ ourTeam: c9, oppTeam: lyon, model, ourLineupOverride: lineup }).plans,
    ];
    for (const plans of filled) {
      const ours = plans.flatMap((g) => Object.values(g.ourPicks));
      const all = [...ours, ...plans.flatMap((g) => Object.values(g.oppExpected))];
      expect(new Set(all).size).toBe(all.length);
      const missing = explainMissingCores({ plans, ourLineup: lineup, model });
      for (const ch of cores) {
        expect(ours.filter((x) => x === ch).length + missing.filter((m) => m.champion === ch).length).toBe(1);
      }
      expect(missing).toEqual([]);
      for (const g of plans) expect(evalCompScoreAndDiag(Object.values(g.ourPicks), model, "en", g.ourPicks).trueCarries).toBeGreaterThan(0);
    }
    const six = ["Cassiopeia", "Anivia", "Ahri", "Azir", "Orianna", "Syndra"];
    const crowded = override("core", six);
    const plans = autoFillBo5Series("comfort_first", c9, lyon, model, crowded);
    const missing = explainMissingCores({ plans, ourLineup: crowded, model });
    expect(missing.length).toBeGreaterThanOrEqual(1);
    expect(missing[0].reason.length).toBeGreaterThan(10);
  });
});

describe("V5-06: pinch targets follow real ban pressure", () => {
  const withPool = (role: Role, name: string, pool: Array<[string, number, number]>) => ({
    ...lyon.active_lineup[role],
    player_name: name,
    games: 30,
    pool: pool.map(([champion, games, wins]) => ({
      ...lyon.active_lineup[role].pool[0],
      champion,
      games,
      wins,
      raw_wr: wins / games,
    })),
  });

  it("never targets a lane whose comfort picks all lose, and never calls a losing pick proven", () => {
    const oppLineup = {
      ...lyon.active_lineup,
      support: withPool("support", "Yukino", [["Rell", 3, 0], ["Braum", 3, 1]]),
      bot: withPool("bot", "Tactical", [["Jinx", 9, 6], ["Ezreal", 7, 5], ["Sivir", 5, 3]]),
    };
    for (const matchFormat of ["bo5", "bo3"] as const) {
      const card = buildOpponentBrief({ ourTeam: c9, oppTeam: lyon, oppLineup, model, teamsIndex, matchFormat }).find(
        (i) => i.kind === "fearless"
      )!;
      expect(card.headline).not.toContain("Yukino");
    }
  });

  it("uses one game number in the headline and the detail", () => {
    for (const opp of teamsIndex.teams.slice(0, 14)) {
      if (opp.team_id === c9.team_id) continue;
      const t = team(opp.team_id);
      const card = buildOpponentBrief({ ourTeam: c9, oppTeam: t, model, teamsIndex }).find((i) => i.kind === "fearless")!;
      const thins = card.headline.match(/thins by Game (\d)/);
      if (thins) expect(card.detail).toContain(`left by Game ${thins[1]}`);
      if (/losing on/.test(card.detail)) expect(card.detail).not.toMatch(/proven/);
    }
  });
});

describe("V5-17: a player without games is 'no data', not a broken pool", () => {
  it("separates missing data from an exhausted pool and never lists a coach pick as a known ban target", () => {
    const pinch = (top: PlayerProfile) =>
      simulateRolePinchStressTest({
        team: c9,
        lineup: { ...c9.active_lineup, top },
        plans: [],
        gameNumber: 4,
        role: "top",
        banCount: 3,
        model,
      });
    expect(pinch(frog)).toMatchObject({ severity: "no_data", coachAdded: [] });
    expect(pinch(frog).verdictLine).not.toMatch(/break|exhaust/i);
    const added = pinch(mergePracticePoolIntoLineup({ ...c9.active_lineup, top: frog }, [{ role: "top", champion: "Renekton" }], model).top);
    expect(added).toMatchObject({ severity: "no_data", coachAdded: ["Renekton"], simulatedBans: [] });
  });
});

describe("V5-02: team jungle numbers are not credited to a new player", () => {
  it("names the team on every screen unless the active jungler played the whole sample", () => {
    const newcomer = { ...createCustomAcademyPlayer("Newcomer", "jungle"), games: 99 };
    const oppLineup = { ...lyon.active_lineup, jungle: newcomer };
    expect(jungleMacroSubject(lyon, oppLineup)).toBe(`${lyon.team_name} (2026 team data)`);
    const brief = buildOpponentBrief({ ourTeam: c9, oppTeam: lyon, oppLineup, model, teamsIndex });
    expect(JSON.stringify(brief.find((i) => i.kind === "macro"))).not.toContain("Newcomer");
    expect(JSON.stringify(buildSeason16Whiteboard({ oppTeam: lyon, oppLineup }))).not.toContain("Newcomer");
    const full = { ...lyon.active_lineup.jungle, games: lyon.macro.jungle_start_top.n };
    expect(jungleMacroSubject(lyon, { ...lyon.active_lineup, jungle: full })).toBe(full.player_name);
  });
});

describe("V5-03: side and order advice follows the coach's own selection", () => {
  const advice = (selection: { ourMapSide: "blue" | "red"; ourIsFirstPick: boolean }, ourLineup = c9.active_lineup) =>
    solve2026RoFsMinimax({ ourTeam: c9, oppTeam: lyon, ourLineup, gameNumber: 1, selector: "us", selection, model }).advice;

  it("names the selected order and never argues for the other one", () => {
    const first = advice({ ourMapSide: "blue", ourIsFirstPick: true });
    expect(first.orderAction).toContain("Blue + 1st Pick");
    expect(first.orderAction).not.toContain("2nd Pick");
    const second = advice({ ourMapSide: "red", ourIsFirstPick: false });
    expect(second.orderAction).toContain("Red + 2nd Pick");
    expect(second.orderAction).not.toContain("1st Pick");
    expect(second.secureChampion).toBeNull();
  });

  it("opens with the champion Draft calls after our ban plan, on Prep and the stage sheet alike", () => {
    const lineup = c9.active_lineup;
    const bans = buildBanPlan({ ourTeam: c9, oppTeam: lyon, ourLineup: lineup, model }).bans.map((b) => b.champion);
    const draftTop = pickTurn(lineup, [], bans)[0].champion;
    const call = openingPickCall({ ourTeam: c9, oppTeam: lyon, ourLineup: lineup, oppLineup: lyon.active_lineup, gameNumber: 1, model })!;
    expect(call.champion).toBe(draftTop);
    expect(bans).not.toContain(call.champion);
    const side = buildOpponentBrief({ ourTeam: c9, oppTeam: lyon, model, teamsIndex }).find((i) => i.kind === "side")!;
    expect(side.detail).toContain(`open with`);
    expect(side.detail).toContain(call.champion);
    const vetoed = { ...lineup, [call.role]: { ...lineup[call.role], vetoed_champions: [call.champion], pool: lineup[call.role].pool.filter((p) => p.champion !== call.champion) } };
    expect(advice({ ourMapSide: "blue", ourIsFirstPick: true }, vetoed).secureChampion).not.toBe(call.champion);
  });
});

describe("V5-07: Dragon and Voidgrubs side rates are shrunk like the jungle start", () => {
  it("keeps a small Red sample close to the team rate on every screen", () => {
    for (const side of ["red", "blue"] as const) {
      const sum = lyon.explorer.scenarios[side]!.summary;
      const rates = readObjectiveRates(lyon, side);
      const between = (x: number, a: number, b: number) => x >= Math.min(a, b) - 1e-9 && x <= Math.max(a, b) + 1e-9;
      expect(between(rates.drake, sum.first_dragon_rate, lyon.macro.first_dragon.rate)).toBe(true);
      expect(between(rates.grubs, sum.first_grubs_rate, lyon.macro.first_grubs.rate)).toBe(true);
      const live = computeLiveMacroPlanRead({ ourTeam: c9, oppTeam: lyon, ourPicks: [], oppPicks: [], oppMapSide: side, model });
      expect(live.drakeProb).toBeCloseTo(rates.drake, 3);
      expect(live.grubsProb).toBeCloseTo(rates.grubs, 3);
    }
  });
});

describe("V5-11 / V5-12: patch numbers say which window they come from", () => {
  it("labels every presence figure as 2026 meta in a 2025 matchup", () => {
    const old = teamsIndex.teams.filter((t) => t.has_2026 === false).slice(0, 2).map((t) => team(t.team_id));
    expect(old).toHaveLength(2);
    const [a, b] = old;
    expect(presenceLabel(0.74, [a, b])).toBe("74% 2026 meta presence");
    expect(presenceLabel(0.74, [c9, lyon])).toBe("74% presence");
    const texts = JSON.stringify([
      buildBanPlan({ ourTeam: a, oppTeam: b, model }),
      buildOpponentBrief({ ourTeam: a, oppTeam: b, model, teamsIndex }),
      ...build20TurnSchedule(a.team_id, b.team_id).slice(0, 8).map((slot) =>
        recommendSlotActions({ slot, actingTeam: a, oppTeam: b, actingPicks: [], oppPicks: [], unavailable: new Set<string>(), comfortSlider: 50, gameNumber: 1, model, limit: 40 }).map((s) => s.reason)
      ),
    ]);
    expect(texts).toMatch(/2026 meta presence/);
    expect(texts.replace(/2026 meta presence/g, "")).not.toMatch(/\d+% (?:Tier-1 )?(?:patch |active-patch )?presence/);
  });

  it("names the real meta window", () => {
    expect(metaWindowLabel(teamsIndex)).toBe("last 80 pro games, v16.10–16.17");
  });
});

describe("V5-08 / V5-09: the exact match wins", () => {
  it("opens Varus, not the NAVI typo guess, and never changes the matchup on a guess", () => {
    const navi = teamsIndex.teams
      .map((t) => ({ score: scoreEntityMatch("varus", t.team_name, getTeamAliases(t.team_name)).score, changesMatchup: true }))
      .filter((t) => t.score > 0);
    const varus = { score: scoreEntityMatch("varus", "Varus", []).score };
    expect(defaultEnterIndex([...navi, varus])).toBe(navi.length);
    expect(defaultEnterIndex([{ score: 66, changesMatchup: true }])).toBe(-1);
    expect(defaultEnterIndex([{ score: 96, changesMatchup: true }, { score: 66 }])).toBe(0);
    expect(defaultEnterIndex([{ score: 62, changesMatchup: true }, { score: 100 }])).toBe(1);
  });

  it("ranks exact, then prefix, then contains", () => {
    const names = ["Anivia", "Viktor", "Vi", "Kai'Sa", "Dr. Mundo"];
    expect(rankNameMatches(names, "vi")).toEqual(["Vi", "Viktor", "Anivia"]);
    expect(rankNameMatches(names, "kaisa")).toEqual(["Kai'Sa"]);
  });
});

describe("V5-20: pasted pools accept a spaced dash and name what was skipped", () => {
  it("reads 'mid - azir/ahri', keeps apostrophes and reports the line", () => {
    const mid = c9.active_lineup.mid.player_name.toLowerCase();
    const res = parsePastedPoolsText({
      text: `${mid} - azir/ahri\n\nbot – Kai'Sa, Kog'Maw\nsup: Nautilus, Notachamp99`,
      model,
      lineup: c9.active_lineup,
    });
    expect(res.items.map((i) => `${i.role}:${i.champion}`)).toEqual([
      "mid:Azir", "mid:Ahri", "bot:Kai'Sa", "bot:Kog'Maw", "support:Nautilus",
    ]);
    expect(res.skippedLines).toEqual([{ line: 4, text: "Notachamp99" }]);
  });
});
