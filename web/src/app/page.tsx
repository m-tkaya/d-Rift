import fs from "node:fs";
import path from "node:path";
import { DRiftApp } from "@/components/DRiftApp";
import { defaultSeriesPlans } from "@/lib/draft-engine";
import { buildSeasonLineups, resolveSeasonLineup } from "@/lib/roster/season-roster";
import type {
  DraftModelBundle,
  PatchIntelBundle,
  ShowcaseSeries,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "@/lib/types";

const DEFAULT_OUR_TEAM_ID = "47351"; // Cloud9 Kia
const DEFAULT_OPP_TEAM_ID = "54198"; // LYON (2026 LCS Split 3 Playoffs)

export default function HomePage() {
  const dataDir = path.join(process.cwd(), "public", "data");
  const teamsIndex: TeamsIndexBundle = JSON.parse(
    fs.readFileSync(path.join(dataDir, "teams_index.json"), "utf-8")
  );
  const model: DraftModelBundle = JSON.parse(
    fs.readFileSync(path.join(dataDir, "draft_model.json"), "utf-8")
  );
  const showcaseRaw: { series: ShowcaseSeries[] } = JSON.parse(
    fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
  );
  const validationReport: ValidationReportBundle = JSON.parse(
    fs.readFileSync(path.join(dataDir, "validation_report.json"), "utf-8")
  );
  const patchIntel: PatchIntelBundle = JSON.parse(
    fs.readFileSync(path.join(dataDir, "patch_intel.json"), "utf-8")
  );

  // Lean SSR: preload ONLY the 2 initial teams (~250 KB instead of 4.11 MB!)
  // Remaining 42 pro teams are lazily fetched from `/data/teams/<id>.json` on demand.
  const loadTeam = (tid: string): TeamDossier | null => {
    const tf = path.join(dataDir, "teams", `${tid}.json`);
    return fs.existsSync(tf) ? JSON.parse(fs.readFileSync(tf, "utf-8")) : null;
  };
  const initialTeams: Record<string, TeamDossier> = {};
  for (const tid of [DEFAULT_OUR_TEAM_ID, DEFAULT_OPP_TEAM_ID]) {
    const team = loadTeam(tid);
    if (team) initialTeams[tid] = team;
  }

  const seasonLineups = buildSeasonLineups(loadTeam);
  const ourTeam = initialTeams[DEFAULT_OUR_TEAM_ID];
  const oppTeam = initialTeams[DEFAULT_OPP_TEAM_ID];
  // Solved once at build time, so opening the page does not wait for the optimiser.
  const initialPlans = defaultSeriesPlans({
    ourTeam,
    oppTeam,
    ourLineup: resolveSeasonLineup(ourTeam, "2027", seasonLineups),
    oppLineup: resolveSeasonLineup(oppTeam, "2027", seasonLineups),
    model,
  });

  return (
    <DRiftApp
      teamsIndex={teamsIndex}
      initialTeams={initialTeams}
      defaultOurTeamId={DEFAULT_OUR_TEAM_ID}
      defaultOppTeamId={DEFAULT_OPP_TEAM_ID}
      model={model}
      showcaseSeries={showcaseRaw.series}
      validationReport={validationReport}
      patchIntel={patchIntel}
      seasonLineups={seasonLineups}
      initialPlans={initialPlans}
    />
  );
}
