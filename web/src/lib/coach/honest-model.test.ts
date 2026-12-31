import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeLiveFearlessPressure } from "../brief-engine";
import {
  autoFillBo5Series,
  build20TurnSchedule,
  compute2026RoFsMinimaxCore,
  computeEloDeconfoundedDraftEdge,
  enrichSuggestionsWithTwoPlyExpectimax,
  recommendSlotActions,
} from "../draft-engine";
import { solve2026RoFsMinimax } from "../pro-coach";
import type { DraftModelBundle, PlayerProfile, Role, TeamDossier, TeamsIndexBundle } from "../types";

const dataDir = path.resolve(process.cwd(), "public/data");
const read = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf-8")) as T;
const model = read<DraftModelBundle>("draft_model.json");
const teamsIndex = read<TeamsIndexBundle>("teams_index.json");
const teams = teamsIndex.teams.map((t) => read<TeamDossier>(`teams/${t.team_id}.json`));
const byName = (n: string) => teams.find((t) => t.team_name === n)!;
const c9 = byName("Cloud9 Kia");
const lyon = byName("LYON");

const FULL_AD = ["Jayce", "Lee Sin", "Zed", "Caitlyn", "Pyke"];
const FIVE_SUPPORT = ["Lulu", "Janna", "Soraka", "Milio", "Yuumi"];
const STANDARD = ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"];

function edge(our: TeamDossier, opp: TeamDossier, ourPicks: string[], oppPicks: string[], side: "blue" | "red", fp: boolean) {
  return computeEloDeconfoundedDraftEdge({
    ourTeam: our,
    oppTeam: opp,
    ourLineup: our.active_lineup,
    oppLineup: opp.active_lineup,
    ourMapSide: side,
    ourIsFirstPick: fp,
    ourPicks,
    oppPicks,
    model,
  });
}

describe("Scoreboard Fearless Pressure without player data", () => {
  it("marks players without stage data as unknown instead of 0 / critical", () => {
    const blank = { ...c9.active_lineup.top, player_name: "Frog", pool: [], games: 0, comfort_count_ge3: 0 } as PlayerProfile;
    const lineup = { ...c9.active_lineup, top: blank } as Record<Role, PlayerProfile>;
    const rows = computeLiveFearlessPressure(lineup, new Set());
    const top = rows.find((r) => r.role === "top")!;
    expect(top.hasData).toBe(false);
    expect(top.status).toBe("unknown");
    expect(rows.filter((r) => r.role !== "top").every((r) => r.hasData && r.status !== "unknown")).toBe(true);
  });
});

describe("Learned-only Win% with a separate structural risk layer (OPUS-05)", () => {
  /** Rebuilds the bootstrap centre from the exported weights only: no hand-set constant may leak in. */
  it("keeps Win% inside the learned bootstrap ensemble for Full-AD and 5-support comps", () => {
    for (const picks of [FULL_AD, FIVE_SUPPORT]) {
      const e = edge(c9, lyon, picks, STANDARD, "blue", true);
      const probs = e.bootstrapProbs!;
      expect(e.projectedProb).toBeGreaterThanOrEqual(Math.min(...probs) - 0.02);
      expect(e.projectedProb).toBeLessThanOrEqual(Math.max(...probs) + 0.02);
      const f = e.factorsPct;
      const sum = f.comfortForm + f.duoSynergy + f.laneCounter + f.laneGd14 + f.compStructure + f.fearlessPoolHealth;
      expect(Math.abs(sum - e.netDraftEdgePct)).toBeLessThan(0.08);
      expect("structuralGuard" in f).toBe(false);
    }
  });

  it("reports Full-AD tankless as SEVERE with reasons, and lowers only the coach-rule ranking score", () => {
    const e = edge(c9, lyon, FULL_AD, STANDARD, "blue", true);
    expect(e.structuralRisk.ours.level).toBe("SEVERE");
    expect(e.structuralRisk.ours.reasons.join(" ")).toMatch(/AP/);
    expect(e.structuralRisk.opp.level).toBe("NONE");
    expect(e.coachRule.compGuardPct).toBeLessThan(-8);
    expect(e.coachRule.rankProb).toBeLessThan(e.projectedProb - 0.08);
  });

  it("stays exactly symmetric for Win%, ranking score and risk labels", () => {
    for (const picks of [FULL_AD, FIVE_SUPPORT, STANDARD]) {
      const a = edge(c9, lyon, picks, ["Gnar", "Xin Zhao", "Syndra", "Varus", "Rell"], "blue", true);
      const b = edge(lyon, c9, ["Gnar", "Xin Zhao", "Syndra", "Varus", "Rell"], picks, "red", false);
      expect(a.projectedProb + b.projectedProb).toBeCloseTo(1, 4);
      expect(a.coachRule.rankProb + b.coachRule.rankProb).toBeCloseTo(1, 4);
      expect(a.structuralRisk.ours).toEqual(b.structuralRisk.opp);
      expect(a.structuralRisk.opp).toEqual(b.structuralRisk.ours);
    }
  });
});

describe("Recommendations still avoid broken comps after the penalty left Win%", () => {
  it("ranks a jungler that repairs a Full-AD tankless core first, although Win% itself carries no penalty", () => {
    const ourPicks = ["Jayce", "Zed", "Caitlyn", "Pyke"];
    const oppPicks = ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"];
    const gone = new Set([...ourPicks, ...oppPicks]);
    const slot = build20TurnSchedule(lyon.team_id, c9.team_id)[19];
    const suggestions = recommendSlotActions({
      slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ourPicks,
      oppPicks,
      actingBans: [],
      unavailable: gone,
      comfortSlider: 50,
      model,
      limit: 14,
      locale: "en",
    });
    const ranked = enrichSuggestionsWithTwoPlyExpectimax({
      suggestions,
      slot,
      nextOppSlot: undefined,
      nextOppPickSlot: undefined,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: false,
      ourPicks,
      oppPicks,
      burnedFearless: new Set(),
      unavailable: gone,
      comfortSlider: 50,
      gameNumber: 1,
      model,
    });
    const guard = (champion: string) =>
      edge(c9, lyon, [...ourPicks, champion], oppPicks, "red", false).coachRule.compGuardPct;
    const first = guard(ranked[0].champion);
    expect(first).toBeGreaterThan(guard("Lee Sin"));
    expect(first).toBeGreaterThan(guard("Naafiri"));
  });

  it("autofills no HIGH or SEVERE comp for us in any game against any 2026 opponent", () => {
    for (const opp of teams.filter((t) => t.has_2026 && t.team_id !== c9.team_id)) {
      for (const plan of autoFillBo5Series("save_comfort_g45", c9, opp, model)) {
        const e = edge(c9, opp, Object.values(plan.ourPicks) as string[], Object.values(plan.oppExpected) as string[], "blue", true);
        expect(["NONE", "LOW", "MODERATE"], `${opp.team_name} G${plan.gameNumber}`).toContain(e.structuralRisk.ours.level);
      }
    }
  }, 60_000);
});

describe("One Win% for the side advisor and Draft (OPUS-04)", () => {
  it("matches Draft in all 7,568 team x opponent x side/order cells", () => {
    let cells = 0;
    let drift = 0;
    let orderGap = 0;
    for (const a of teams) {
      for (const b of teams) {
        if (a.team_id === b.team_id) continue;
        const m = compute2026RoFsMinimaxCore({ ourTeam: a, oppTeam: b, gameNumber: 1, selector: "us", model }).terminalMatrix;
        for (const [key, side, fp] of [
          ["blue_fp", "blue", true],
          ["blue_sp", "blue", false],
          ["red_fp", "red", true],
          ["red_sp", "red", false],
        ] as const) {
          cells++;
          if (Math.abs(m[key].ourWinProb - edge(a, b, [], [], side, fp).projectedProb) > 1e-9) drift++;
        }
        if (m.blue_fp.ourWinProb !== m.blue_sp.ourWinProb) orderGap++;
      }
    }
    expect(cells).toBe(7568);
    expect(drift).toBe(0);
    expect(orderGap).toBe(0);
  }, 120_000);

  it("separates the measured side edge from the champion-access reason for pick order", () => {
    const emp = teamsIndex.empirical_2026_first_selection!;
    const lines = new Set<string>();
    for (const opp of teams.filter((t) => t.has_2026 !== false && t.team_id !== c9.team_id)) {
      const s = solve2026RoFsMinimax({ ourTeam: c9, oppTeam: opp, gameNumber: 1, selector: "us", model, empirical2026: emp });
      expect(s.summaryHeadline).toMatch(/Blue Map Side/);
      expect(s.advice.pickOrderEvidence).toBe(
        `Pick order: no measurable win effect (${(emp.fp.wr * 100).toFixed(1)}%, n=${emp.fp.games})`
      );
      expect(s.advice.orderAction).toMatch(/1st Pick|2nd Pick/);
      lines.add(`${s.advice.orderAction}|${s.advice.opponentHabit}`);
    }
    expect(lines.size).toBeGreaterThan(10);
  });
});
