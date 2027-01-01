import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildOpponentBrief } from "../brief-engine";
import { autoFillBo5Series, computeLiveMacroPlanRead, lintBo5Series } from "../draft-engine";
import { buildBanPlan } from "../draft/ban-plan";
import { defaultSeriesPlans } from "../draft/series-sim";
import {
  adoptSavedSeries,
  findResumableSeries,
  LIVE_SESSION_KEY,
  saveLiveSession,
  type SavedLiveSession,
} from "../session-store";
import { openingPickCall } from "./opening-pick";
import { buildSeason16Whiteboard } from "./stage-export";
import type { DraftModelBundle, TeamDossier, TeamsIndexBundle } from "../types";
import { parseScrimIntelCsv } from "./paste-parser";

const dataDir = path.resolve(__dirname, "../../../public/data");
const read = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf-8")) as T;
const teamsIndex = read<TeamsIndexBundle>("teams_index.json");
const model = read<DraftModelBundle>("draft_model.json");
const teams = teamsIndex.teams.map((t) => read<TeamDossier>(`teams/${t.team_id}.json`));
const byId = (id: string) => teams.find((t) => t.team_id === id)!;
const c9 = byId("47351");
const lyon = byId("54198");

describe("V6-04 / V6-11: the brief gives one timing and no false precision", () => {
  it("never prints a per-champion Win% decimal, for any opponent", () => {
    for (const opp of teams.filter((t) => t.team_id !== c9.team_id)) {
      for (const item of buildOpponentBrief({ ourTeam: c9, oppTeam: opp, model, teamsIndex, locale: "en" })) {
        expect(`${item.headline} ${item.detail}`, opp.team_name).not.toMatch(/worth [+−-]?\d+\.\d%/);
      }
    }
  });
});

describe("V6-04: Protect and the opening pick are one decision", () => {
  it("names Draft's opening champion and never a second one", () => {
    for (const opp of teams.filter((t) => t.has_2026 && t.team_id !== c9.team_id).slice(0, 8)) {
      const protect = buildOpponentBrief({ ourTeam: c9, oppTeam: opp, model, teamsIndex, locale: "en" }).find(
        (i) => i.kind === "protect"
      )!;
      const opening = openingPickCall({
        ourTeam: c9,
        oppTeam: opp,
        ourLineup: c9.active_lineup,
        oppLineup: opp.active_lineup,
        gameNumber: 1,
        model,
      })!;
      const expected =
        opening.champion === protect.champions[0]
          ? "It is also our Game 1 opening pick."
          : `Game 1 opens with ${opening.champion}, so lock this one in our next rotation`;
      expect(protect.detail, opp.team_name).toContain(expected);
    }
  });
});

describe("V6-05: the stage sheet prints one objective rate, with its scope", () => {
  it("map zones repeat the live read's numbers and say which games they cover", () => {
    for (const side of ["blue", "red"] as const) {
      const live = computeLiveMacroPlanRead({
        ourTeam: c9,
        oppTeam: lyon,
        ourPicks: [],
        oppPicks: [],
        oppMapSide: side,
        model,
      });
      const drake = `${Math.round(live.objectives.drake * 100)}%`;
      const board = JSON.stringify(
        buildSeason16Whiteboard({ oppTeam: lyon, oppLineup: lyon.active_lineup, objectives: live.objectives })
      );
      const shown = [...board.matchAll(/Drake (\d+%)/g)].map((m) => m[1]);
      expect(shown.length).toBeGreaterThan(0);
      expect(new Set(shown)).toEqual(new Set([drake]));
      expect(board).toContain(`(${live.objectives.scope})`);
      expect(live.bullets.join(" ")).toContain(live.objectives.scope);
    }
  });
});

describe("V6-06: comfort fill uses stage experience and stays legal", () => {
  // The lint sweep over all 44 teams lives in pro-coach.test.ts ("Bo5 & Bo3 44-team integrity").
  it("uses a champion never played on stage only where a proven one would break the plan", () => {
    for (const t of teams.slice(0, 12)) {
      const opp = t.team_id === lyon.team_id ? c9 : lyon;
      const plans = autoFillBo5Series("comfort_first", t, opp, model);
      const used = new Set(plans.flatMap((g) => [...Object.values(g.ourPicks), ...Object.values(g.oppExpected)]));
      for (const role of ["top", "jungle", "mid", "bot", "support"] as const) {
        const pool = t.active_lineup[role].pool;
        plans.forEach((g, gi) => {
          if (pool.some((e) => e.champion === g.ourPicks[role] && e.games > 0)) return;
          for (const e of pool) {
            if (e.games < 1 || e.raw_wr < 0.5 || !model.champions[e.champion] || used.has(e.champion)) continue;
            const swapped = plans.map((x, i) =>
              i === gi ? { ...x, ourPicks: { ...x.ourPicks, [role]: e.champion } } : x
            );
            const label = `${t.team_name} G${g.gameNumber} ${role}: ${g.ourPicks[role]} over ${e.champion} (${e.games})`;
            expect(lintBo5Series(swapped, t, opp, model).length, label).toBeGreaterThan(0);
          }
        });
      }
    }
  });

  it("the plan a visitor sees first is the solved one, not the comfort fill", () => {
    const start = defaultSeriesPlans({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
    });
    const comfort = autoFillBo5Series("comfort_first", c9, lyon, model);
    expect(start.bo5.map((g) => g.ourPicks)).not.toEqual(comfort.map((g) => g.ourPicks));
    expect(lintBo5Series(start.bo5, c9, lyon, model)).toEqual([]);
  });
});

describe("V6-09: the first ban rests on a real sample", () => {
  it("leads with a target of 5+ stage games whenever the plan holds one worth banning", () => {
    for (const opp of teams.filter((t) => t.team_id !== c9.team_id)) {
      const { bans } = buildBanPlan({ ourTeam: c9, oppTeam: opp, model });
      if (bans.some((b) => b.source === "target" && b.evPp >= 0 && b.games >= 5)) {
        expect(bans[0].games, `${opp.team_name}: ${bans[0].champion}`).toBeGreaterThanOrEqual(5);
      }
    }
  });
});

describe("V6-15: impossible scrim records are refused, not repaired", () => {
  const parse = (rows: string) =>
    parseScrimIntelCsv({ csvText: `champion,role,games,wins\n${rows}`, model, locale: "en" });

  it.each([
    ["Azir,mid,-3,1", /Row 2: games must be a whole number.*"-3"/],
    ["Azir,mid,3,-1", /Row 2: wins must be a whole number.*"-1"/],
    ["Azir,mid,3,7", /Row 2: 7 wins do not fit in 3 games/],
    ["Azir,mid,2.5,1", /Row 2: games must be a whole number/],
    ["Azir,mid,=3,1", /Row 2: games must be a whole number/],
  ])("%s", (row, reason) => {
    const out = parse(row);
    expect(out.rows).toEqual([]);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toMatch(reason);
  });

  it("keeps the good rows around a bad one", () => {
    const out = parse("Azir,mid,4,3\nVi,jungle,2,5\nRumble,top,3,0");
    expect(out.rows.map((r) => r.champion)).toEqual(["Azir", "Rumble"]);
    expect(out.rows[0].note).toContain("3-1 (75% WR, 4 games scrims)");
    expect(out.errors).toHaveLength(1);
  });
});

describe("V6-17: a series outlives its tab and two tabs do not overwrite each other", () => {
  const store = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
  };
  const localStorage = store();
  const openTab = () => ({ localStorage, sessionStorage: store() });
  const live = (key: string, champion: string): SavedLiveSession => ({
    key,
    g: 2,
    fmt: "bo5",
    sc: { our: 1, opp: 0 },
    acts: [champion],
    burn: [],
  });
  const empty: SavedLiveSession = { ...live("1:2", ""), acts: [""] };

  beforeEach(() => localStorage.setItem("drift_resume_series_v1", "[]"));
  afterEach(() => vi.unstubAllGlobals());

  it("offers the closed tab's series in a new tab, also after that tab was reloaded", () => {
    vi.stubGlobal("window", openTab());
    saveLiveSession(live("1:2", "Azir"));
    vi.stubGlobal("window", openTab());
    expect(findResumableSeries()?.live.key).toBe("1:2");
    saveLiveSession(empty);
    expect(findResumableSeries()?.live.key).toBe("1:2");
    adoptSavedSeries(findResumableSeries()!);
    expect(JSON.parse(window.sessionStorage.getItem(LIVE_SESSION_KEY)!).acts).toEqual(["Azir"]);
    expect(findResumableSeries()).toBeNull();
  });

  it("keeps both series when two tabs save in turn", () => {
    const a = openTab();
    const b = openTab();
    for (const [tab, key] of [[a, "1:2"], [b, "3:4"], [a, "1:2"]] as const) {
      vi.stubGlobal("window", tab);
      saveLiveSession(live(key, "Azir"));
    }
    expect(JSON.parse(a.sessionStorage.getItem(LIVE_SESSION_KEY)!).key).toBe("1:2");
    expect(JSON.parse(b.sessionStorage.getItem(LIVE_SESSION_KEY)!).key).toBe("3:4");
    expect(JSON.parse(localStorage.getItem("drift_resume_series_v1")!)).toHaveLength(2);
  });

  it("forgets a series after a reset, after a week, and ignores damaged data", () => {
    vi.stubGlobal("window", openTab());
    saveLiveSession(live("1:2", "Azir"), 0);
    const week = 7 * 24 * 3600 * 1000;
    vi.stubGlobal("window", { ...openTab() });
    expect(findResumableSeries(week - 1)).not.toBeNull();
    expect(findResumableSeries(week + 1)).toBeNull();
    const own = openTab();
    vi.stubGlobal("window", own);
    saveLiveSession(live("5:6", "Vi"), 1);
    saveLiveSession({ ...empty, key: "5:6" }, 2);
    expect(JSON.parse(localStorage.getItem("drift_resume_series_v1")!)).toHaveLength(1);
    localStorage.setItem("drift_resume_series_v1", '[{"tab":1},"x"]');
    expect(findResumableSeries()).toBeNull();
    localStorage.setItem("drift_resume_series_v1", "{broken");
    expect(findResumableSeries()).toBeNull();
  });
});
