import { ROSTERS_2027, getSeasonTeam, rosterEraLabel, type RosterSeason } from "@/lib/roster/season-roster";
import { POOL_RULE_NOTE } from "@/lib/player-data";
import type { TeamDossier } from "@/lib/types";

interface RosterBasisBarProps {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  /** Season actually shown (replays always use the line-ups in the match data). */
  season: RosterSeason;
  replayActive: boolean;
  ourNotes: string[];
  oppNotes: string[];
  onChangeSeason: (season: RosterSeason) => void;
}

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/** One quiet line that says which line-ups are on screen and how old the match data behind them is. */
export function RosterBasisBar({
  ourTeam,
  oppTeam,
  season,
  replayActive,
  ourNotes,
  oppNotes,
  onChangeSeason,
}: RosterBasisBarProps) {
  const seasonTeams = [ourTeam, oppTeam].flatMap((tm) => getSeasonTeam(tm.team_id) ?? []);
  const showing2027 = season === "2027" && seasonTeams.length > 0;
  const notes = [
    ...(ourNotes.length > 0 ? [`${ourTeam.team_name} — ${ourNotes.join(", ")}`] : []),
    ...(oppNotes.length > 0 && oppTeam.team_id !== ourTeam.team_id
      ? [`${oppTeam.team_name} — ${oppNotes.join(", ")}`]
      : []),
  ];

  return (
    <div
      data-testid="roster-basis-bar"
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#475467]"
    >
      {seasonTeams.length > 0 && (
        <div
          role="group"
          aria-label="Line-up season"
          className="inline-flex shrink-0 rounded-lg border border-[#CBD5E1] bg-white p-0.5 font-semibold"
        >
          {(
            [
              ["2027", "2027 line-ups"],
              ["data", "2026 final"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              data-testid={`roster-season-${value}`}
              aria-pressed={season === value}
              disabled={replayActive}
              onClick={() => onChangeSeason(value)}
              className={`rounded-md px-2 py-0.5 cursor-pointer disabled:cursor-not-allowed ${
                season === value ? "bg-[#0B0F17] text-white" : "text-[#475467] hover:text-[#0B0F17]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <span>
        {replayActive
          ? "Replay uses the line-ups in the match data."
          : `${ourTeam.team_name} ${rosterEraLabel(ourTeam, season)} · ${oppTeam.team_name} ${rosterEraLabel(oppTeam, season)}. Match data ends Oct 13, 2026.`}
        {showing2027 && " 2027 line-ups are entered by hand. Win% and team habits come from the pre-transfer teams."}
      </span>
      <details data-testid="roster-basis-details" className="min-w-0">
          <summary className="cursor-pointer font-semibold text-[#0369A1]">
            {notes.length > 0 ? "Player data gaps & sources" : "Data & rules"}
          </summary>
          <div className="mt-1 space-y-1 text-[#475467]">
            <p>Suggestions show what pro teams usually do in this spot: common, not proven best.</p>
            <p>{POOL_RULE_NOTE}</p>
            {notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
            {showing2027 && (
              <>
                <p>
                  Line-ups are entered by hand from news reports (checked {ROSTERS_2027.checked}), not from GRID.
                  Player statistics are GRID only.
                  Starters without data add no comfort credit to Win%, so it can understate their team. League tables stay on the 2025–26 match data.
                </p>
                {seasonTeams.map((tm) => (
                  <p key={tm.team_name}>
                    {tm.team_name} ({tm.status}):{" "}
                    {tm.sources.map((url, i) => (
                      <span key={url}>
                        {i > 0 && ", "}
                        <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
                          {hostOf(url)}
                        </a>
                      </span>
                    ))}
                  </p>
                ))}
              </>
            )}
          </div>
        </details>
    </div>
  );
}
