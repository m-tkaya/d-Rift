import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { DraftModelBundle, Role, TeamDossier, TeamsIndexBundle } from "@/lib/types";
import { buildOpponentBrief } from "@/lib/brief-engine";
import { autoFillBo5Series, computeScrimPrescription } from "@/lib/draft-engine";
import { computeOpponentTargetDumbbell } from "@/lib/pro-coach";
import {
  ROSTERS_2027,
  buildSeasonLineups,
  resolveSeasonLineup,
  rosterEraLabel,
  rosterNotes,
  withSeasonStarters,
} from "./season-roster";

const dataDir = path.join(process.cwd(), "public", "data");
const loadTeam = (tid: string): TeamDossier =>
  JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${tid}.json`), "utf-8"));
const index: TeamsIndexBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams_index.json"), "utf-8")
);
const lineups = buildSeasonLineups(loadTeam);
const names = (lineup: Record<Role, { player_name: string }>) =>
  (["top", "jungle", "mid", "bot", "support"] as Role[]).map((r) => lineup[r].player_name);
const C9 = "47351";
const LYON = "54198";

describe("2027 line-ups", () => {
  it("resolves every sourced team to its reported five", () => {
    for (const tm of ROSTERS_2027.teams) {
      expect(tm.sources.length).toBeGreaterThan(0);
      if (!tm.team_id) continue;
      expect(names(resolveSeasonLineup(loadTeam(tm.team_id), "2027", lineups))).toEqual(
        names(
          Object.fromEntries(
            Object.entries(tm.lineup).map(([r, p]) => [r, { player_name: p.name }])
          ) as Record<Role, { player_name: string }>
        )
      );
    }
  });

  it("keeps transferred players' real GRID pools and invents nothing for the rest", () => {
    const c9 = resolveSeasonLineup(loadTeam(C9), "2027", lineups);
    expect(c9.bot.pool).toEqual(loadTeam("47363").active_lineup.bot.pool);
    expect(c9.top.games).toBe(0);
    expect(c9.top.pool).toEqual([]);
    // Impact moved from top to support: the top pool must not leak into support.
    const impact = resolveSeasonLineup(loadTeam(LYON), "2027", lineups).support;
    expect(impact.player_name).toBe("Impact");
    expect(impact.pool).toEqual([]);
  });

  it("returns the untouched match-data line-up for 2026 and replays", () => {
    const c9 = loadTeam(C9);
    expect(resolveSeasonLineup(c9, "data", lineups)).toEqual(c9.active_lineup);
    expect(rosterEraLabel(c9, "data")).toBe("2026");
    expect(rosterEraLabel(loadTeam("47494"), "2027")).toBe("2025");
  });

  it("no player starts for two 2027 teams", () => {
    const all = ROSTERS_2027.teams.flatMap((tm) => Object.values(tm.lineup).map((p) => p.name));
    expect(new Set(all).size).toBe(all.length);
  });

  it("flags every starter who also starts for a newer team", () => {
    for (const season of ["2027", "data"] as const) {
      const shown = index.teams.map((tm) => {
        const team = loadTeam(tm.team_id);
        const lineup = resolveSeasonLineup(team, season, lineups);
        return { team, lineup, notes: rosterNotes(team, season, lineup, index.players_directory) };
      });
      const seen = new Map<string, typeof shown>();
      for (const s of shown)
        for (const p of Object.values(s.lineup))
          seen.set(p.player_id, [...(seen.get(p.player_id) ?? []), s]);
      for (const [id, list] of seen) {
        if (list.length < 2) continue;
        const flagged = list.filter((s) => {
          const nm = Object.values(s.lineup).find((p) => p.player_id === id)!.player_name;
          return s.notes.some((n) => n.startsWith(`${nm}: now `));
        });
        expect(flagged.length, `${id} ${season}`).toBe(list.length - 1);
      }
    }
  });

  it("never rates or prescribes for a starter without data", () => {
    const model: DraftModelBundle = JSON.parse(
      fs.readFileSync(path.join(dataDir, "draft_model.json"), "utf-8")
    );
    const c9 = loadTeam(C9);
    const lyon = loadTeam(LYON);
    const c9Lineup = resolveSeasonLineup(c9, "2027", lineups);
    const lyonLineup = resolveSeasonLineup(lyon, "2027", lineups);
    const pair = { ourTeam: c9, oppTeam: lyon, model };

    const dumbbell = computeOpponentTargetDumbbell({
      ...pair,
      ourLineup: c9Lineup,
      oppLineup: lyonLineup,
      format: "bo5",
      simulations: 40,
    });
    expect(dumbbell.rows).toHaveLength(5);
    expect(dumbbell.rows[4]).toMatchObject({ playerName: "Impact", hasData: false });
    expect(dumbbell.recommendedTargetRole).not.toBe("support");
    expect(Object.values(dumbbell.pivotByRole)).not.toContain("support");

    const rx = computeScrimPrescription({
      ...pair,
      ourLineupOverride: c9Lineup,
      oppLineupOverride: lyonLineup,
      simulations: 100,
    });
    expect(JSON.stringify(rx)).not.toContain("for Frog");

    for (const [our, opp, ourLn, oppLn] of [
      [c9, lyon, c9Lineup, lyonLineup],
      [lyon, c9, lyonLineup, c9Lineup],
    ] as const) {
      for (const matchFormat of ["bo1", "bo3", "bo5"] as const) {
        const brief = buildOpponentBrief({
          ourTeam: our,
          oppTeam: opp,
          ourLineup: ourLn,
          oppLineup: oppLn,
          model,
          teamsIndex: index,
          matchFormat,
          bo5Plans:
            matchFormat === "bo1"
              ? undefined
              : autoFillBo5Series("comfort_first", our, opp, model, ourLn, oppLn, matchFormat),
        });
        const fearless = brief.find((i) => i.kind === "fearless")!;
        expect(fearless.headline + fearless.detail).not.toMatch(/Frog|Impact/);
      }
    }
  });

  it("shows the same starters in the team picker and search", () => {
    const find = (ix: TeamsIndexBundle) => ix.teams.find((t) => t.team_id === C9)!.starters.top;
    expect(find(withSeasonStarters(index, "2027"))).toBe("Frog");
    expect(find(withSeasonStarters(index, "data"))).toBe("Thanatos");
  });
});
