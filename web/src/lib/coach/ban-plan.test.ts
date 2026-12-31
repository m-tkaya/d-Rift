import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildOpponentBrief } from "../brief-engine";
import {
  autoFillBo5Series,
  build20TurnSchedule,
  buildBanPlan,
  computeLiveMacroPlanRead,
  MIN_LANE_CALL_GAMES,
  readEarlyJungle,
} from "../draft-engine";
import { buildSeason16Whiteboard, computeCockpitHeroPipeline, computeSeriesGameBlueprints } from "../pro-coach";
import { buildSeasonLineups, resolveSeasonLineup, type RosterSeason } from "../roster/season-roster";
import type { DraftModelBundle, TeamDossier, TeamsIndexBundle } from "../types";

const dataDir = path.resolve(process.cwd(), "public/data");
const read = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf-8")) as T;
const model = read<DraftModelBundle>("draft_model.json");
const teamsIndex = read<TeamsIndexBundle>("teams_index.json");
const teams = teamsIndex.teams.map((t) => read<TeamDossier>(`teams/${t.team_id}.json`));
const byId = new Map(teams.map((t) => [t.team_id, t]));
const c9 = teams.find((t) => t.team_name === "Cloud9 Kia")!;
const opponents = teamsIndex.teams
  .filter((t) => t.tier === "tier1" && t.has_2026 !== false && t.team_id !== c9.team_id)
  .map((t) => byId.get(t.team_id)!);
const seasonLineups = buildSeasonLineups((id) => byId.get(id) ?? null);
const OPEN = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };

function draftCalls(opp: TeamDossier, season: RosterSeason, firstPick: boolean, aiRankMode: "policy" | "ev") {
  const ourLineup = resolveSeasonLineup(c9, season, seasonLineups);
  const oppLineup = resolveSeasonLineup(opp, season, seasonLineups);
  const schedule = firstPick
    ? build20TurnSchedule(c9.team_id, opp.team_id)
    : build20TurnSchedule(opp.team_id, c9.team_id);
  const ours = schedule.filter((s) => s.type === "ban" && s.phase === 1 && s.teamId === c9.team_id);
  const ourBans: string[] = [];
  const evs: number[] = [];
  for (const slot of ours) {
    const top = computeCockpitHeroPipeline({
      slot,
      isDraftComplete: false,
      isOurTurn: true,
      ourTeam: c9,
      oppTeam: opp,
      ourLineup,
      oppLineup,
      ourPicks: [],
      oppPicks: [],
      ourBans,
      oppBans: [],
      ourResolved: [],
      oppResolved: [],
      ourOpenRoleProbs: OPEN,
      oppOpenRoleProbs: OPEN,
      priorSeriesBansByOur: new Set(),
      priorSeriesBansByOpp: new Set(),
      burnedSet: new Set(),
      unavailable: new Set(ourBans),
      comfortSlider: 50,
      gameNumber: 1,
      seriesFormat: "bo5",
      ourMapSide: "blue",
      ourIsFirstPick: firstPick,
      nextOppSlot: schedule.find((s) => s.seq > slot.seq && s.teamId === opp.team_id),
      nextOppPickSlot: schedule.find((s) => s.type === "pick" && s.teamId === opp.team_id),
      oppScrimIntel: [],
      aiRankMode,
      model,
      locale: "en",
    }).activeHeroSuggestions[0];
    expect(top.banPlanReason).toBeTruthy();
    evs.push(top.twoPly!.expectedDeltaPp);
    ourBans.push(top.champion);
  }
  return { ourBans, evs };
}

describe("One ban plan on every screen", () => {
  it("covers the 17 current Tier-1 opponents", () => expect(opponents).toHaveLength(17));

  for (const season of ["2027", "data"] as const) {
    it(`Prep, Plan and Draft show the same three bans (${season} rosters)`, () => {
      const contradictions: string[] = [];
      for (const opp of opponents) {
        const ourLineup = resolveSeasonLineup(c9, season, seasonLineups);
        const oppLineup = resolveSeasonLineup(opp, season, seasonLineups);
        const plan = buildBanPlan({ ourTeam: c9, oppTeam: opp, ourLineup, oppLineup, model });
        const want = plan.bans.map((b) => b.champion);
        expect(want).toHaveLength(3);
        for (const b of plan.bans) {
          expect(b.why.length).toBeGreaterThan(20);
          expect(b.evPp).toBeGreaterThanOrEqual(0);
          if (b.source === "target") {
            const pl = oppLineup[b.role];
            expect(pl.player_name).toBe(b.playerName);
            const hit = pl.pool.find((p) => p.champion === b.champion)!;
            expect([hit.wins, hit.games]).toEqual([b.wins, b.games]);
          }
        }

        const prep = buildOpponentBrief({ ourTeam: c9, oppTeam: opp, ourLineup, oppLineup, model, teamsIndex });
        const card = prep.find((i) => i.kind === "ban")!;
        for (const b of plan.bans) expect(card.detail).toContain(b.why);

        const plans = autoFillBo5Series("comfort_first", c9, opp, model, ourLineup, oppLineup, "bo5");
        const g1 = computeSeriesGameBlueprints({
          plans,
          ourTeam: c9,
          oppTeam: opp,
          ourLineup,
          oppLineup,
          model,
          format: "bo5",
          locale: "en",
        }).games[0];
        const screens = {
          prep: card.champions,
          plan: g1.ourPredictedBans.map((b) => b.champion),
          draftFp: draftCalls(opp, season, true, "policy").ourBans,
          draftSpEv: draftCalls(opp, season, false, "ev").ourBans,
        };
        for (const [screen, bans] of Object.entries(screens)) {
          if (bans.join() !== want.join()) contradictions.push(`${opp.team_name} ${screen}: ${bans} != ${want}`);
        }
        // We never plan to ban a champion the same game plan has either side playing.
        const played = new Set([...Object.values(plans[0].ourPicks), ...Object.values(plans[0].oppExpected)]);
        for (const c of want) if (played.has(c)) contradictions.push(`${opp.team_name}: bans ${c} and also plans it`);
      }
      expect(contradictions).toEqual([]);
    }, 60_000);
  }

  it("a negative 2-ply value is never the #1 ban call", () => {
    for (const opp of opponents) {
      for (const ev of draftCalls(opp, "2027", false, "policy").evs) expect(ev).toBeGreaterThanOrEqual(0);
    }
  }, 60_000);
});

describe("One early-jungle read on every screen", () => {
  const macro = (opp: TeamDossier, side?: "blue" | "red") =>
    computeLiveMacroPlanRead({ ourTeam: c9, oppTeam: opp, ourPicks: [], oppPicks: [], oppMapSide: side, model });

  it("Prep and Draft print the same sentences and the same lane for every opponent and side", () => {
    const contradictions: string[] = [];
    for (const opp of teams) {
      if (opp.team_id === c9.team_id) continue;
      const read = readEarlyJungle(opp);
      const card = buildOpponentBrief({ ourTeam: c9, oppTeam: opp, model, teamsIndex }).find((i) => i.kind === "macro")!;
      const stage = JSON.stringify(buildSeason16Whiteboard({ oppTeam: opp, oppLineup: opp.active_lineup }));
      for (const side of [undefined, "blue", "red"] as const) {
        const live = macro(opp, side);
        const text = live.bullets.join(" ");
        for (const s of [read.startSentence, read.gankSentence]) {
          if (!text.includes(s) || !card.detail.includes(s)) contradictions.push(`${opp.team_name} ${side}: ${s}`);
        }
        if (live.primaryGankLane !== read.gankLane[side ?? "all"]) contradictions.push(`${opp.team_name} ${side} lane`);
      }
      if (!stage.includes(read.gankSentence)) contradictions.push(`${opp.team_name} stage sheet`);
      if (opp.macro.first_gank_n < MIN_LANE_CALL_GAMES) {
        expect(read.gankLane).toEqual({ all: null, blue: null, red: null });
        expect(card.headline).not.toMatch(/first gank|into (top|mid|bot)/i);
      }
    }
    expect(contradictions).toEqual([]);
  });

  it("shows LYON's counts and pulls the small Red sample toward the overall rate", () => {
    const lyon = teams.find((t) => t.team_name === "LYON")!;
    const { startSentence } = readEarlyJungle(lyon);
    expect(startSentence).toContain("Red: 16/19 top");
    expect(startSentence).toContain("all: 44/61 (72%)");
    expect(macro(lyon, "red").startTopProb).toBeCloseTo((16 + 15 * (44 / 61)) / (19 + 15), 2);
  });

  it("a side with fewer than 15 first ganks never overrides the overall lane", () => {
    for (const t of teams) {
      const read = readEarlyJungle(t);
      for (const side of ["blue", "red"] as const) {
        const n = t.explorer.scenarios[side]?.summary.first_gank_n ?? 0;
        if (n < MIN_LANE_CALL_GAMES) expect(read.gankLane[side]).toBe(read.gankLane.all);
      }
    }
  });
});
