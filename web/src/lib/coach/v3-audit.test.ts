import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { buildOpponentBrief } from "../brief-engine";
import {
  computeScrimPrescription,
  resolveTeamRolesAndFlex,
  ROLES,
  SCRIM_MIN_PATCH_PRESENCE,
} from "../draft-engine";
import { buildLeagueVulnerabilityRadar } from "../pro-coach";
import { buildSeasonLineups, resolveSeasonLineup } from "../roster/season-roster";
import type { DraftModelBundle, TeamDossier, TeamsIndexBundle } from "../types";

const dataDir = path.resolve(__dirname, "../../../public/data");
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), "utf-8"));
const model: DraftModelBundle = read("draft_model.json");
const teamsIndex: TeamsIndexBundle = read("teams_index.json");
const loadTeam = (id: string): TeamDossier => read(`teams/${id}.json`);
const teams = teamsIndex.teams.map((tm) => loadTeam(tm.team_id));
const c9 = loadTeam("47351");
const lyon = loadTeam("54198");

describe("V3 audit regressions", () => {
  it("OPUS-01: dossiers and brief evidence carry aggregates only, and every split adds up", () => {
    for (const team of teams) {
      expect(JSON.stringify(team), team.team_name).not.toMatch(
        /"(game_log|signature_comps|recent_series|receipt_ids|recent)":/
      );
    }
    for (const opp of teams.filter((tm) => tm.team_id !== c9.team_id)) {
      for (const item of buildOpponentBrief({ ourTeam: c9, oppTeam: opp, model, teamsIndex, locale: "en" })) {
        for (const counts of Object.values(item.evidence.splits ?? {})) {
          const [k1, n1, k2, n2] = counts;
          expect([k1 + k2, n1 + n2], `${opp.team_name} ${item.kind}`).toEqual([item.evidence.k, item.evidence.n]);
          expect([1, 2]).not.toContain(n1);
          expect([1, 2]).not.toContain(n2);
        }
      }
    }
  });

  it("OPUS-08: role gates read 2026 roles while the learned policy keeps its own table", () => {
    const share = (champ: string, role: (typeof ROLES)[number]) => model.champions[champ].active_role_probs[role];
    expect(share("Aatrox", "jungle")).toBeGreaterThanOrEqual(0.5);
    expect(share("Jayce", "jungle")).toBeGreaterThanOrEqual(0.25);
    expect(share("Ziggs", "mid")).toBeGreaterThanOrEqual(0.35);
    expect(share("Corki", "mid")).toBeLessThan(0.05);
    expect(resolveTeamRolesAndFlex(["Aatrox"], model).resolvedPicks[0].primaryRole).toBe("jungle");
    expect(model.champions.Aatrox.role_probs).not.toEqual(model.champions.Aatrox.active_role_probs);
  });

  it("OPUS-09: no automatic scrim pick sits under 6% patch presence for any of the 44 teams", () => {
    const seasonLineups = buildSeasonLineups(loadTeam);
    let picks = 0;
    for (const team of teams) {
      const opp = team.team_id === lyon.team_id ? c9 : lyon;
      for (const season of ["data", "2027"] as const) {
        const rx = computeScrimPrescription({
          ourTeam: team,
          oppTeam: opp,
          ourLineupOverride: resolveSeasonLineup(team, season, seasonLineups),
          oppLineupOverride: resolveSeasonLineup(opp, season, seasonLineups),
          model,
          simulations: 60,
        });
        for (const item of rx.items) {
          picks++;
          expect(
            model.champions[item.champion].patch_presence,
            `${team.team_name} ${season} ${item.role} ${item.champion}`
          ).toBeGreaterThanOrEqual(SCRIM_MIN_PATCH_PRESENCE);
        }
      }
    }
    expect(picks).toBeGreaterThan(200);
  });

  it("OPUS-11: the default radar lists each player once and labels archive teams", () => {
    const radar = (season: "2027" | "data", includeArchive = false) =>
      buildLeagueVulnerabilityRadar({ teamsIndex, ourTeamId: c9.team_id, season, includeArchive });
    const with2026 = teamsIndex.teams.filter((tm) => tm.has_2026).length;
    for (const season of ["2027", "data"] as const) {
      const report = radar(season);
      const names = report.rows.flatMap((r) => r.starters);
      expect(report.totalTeams).toBe(with2026);
      expect(new Set(names).size, `${season} duplicates`).toBe(names.length);
      expect(report.rows.every((r) => !r.is2025Data)).toBe(true);
    }
    const open = radar("2027").rows.find((r) => r.teamId === c9.team_id)!;
    expect(open.openRoles).toEqual(["top"]);
    const archive = radar("data", true);
    expect(archive.totalTeams).toBe(44);
    expect(archive.rows.filter((r) => r.is2025Data)).toHaveLength(44 - with2026);
  });
});
