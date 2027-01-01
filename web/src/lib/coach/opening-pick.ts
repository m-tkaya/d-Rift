import { buildBanPlan } from "../draft/ban-plan";
import { build20TurnSchedule, resolveTeamRolesAndFlex, ROLES } from "../draft/turn-rules";
import type { DraftModelBundle, PlayerProfile, Role, TeamDossier } from "../types";
import { computeCockpitHeroPipeline } from "./cockpit-intel";

export interface OpeningPick {
  champion: string;
  role: Role;
}

interface OpeningPickParams {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  burnedFearless?: Set<string>;
  gameNumber: number;
  model: DraftModelBundle;
}

const cache = new WeakMap<DraftModelBundle, Array<{ key: string; refs: object[]; pick: OpeningPick | null }>>();

/**
 * Draft's own #1 call for our 1st Pick once our planned bans are in.
 * Prep, Plan and the stage sheet read it here, so they cannot name a different opening champion than Draft.
 */
export function openingPickCall(params: OpeningPickParams): OpeningPick | null {
  const { ourTeam, oppTeam, ourLineup, oppLineup, gameNumber, model } = params;
  const burned = params.burnedFearless ?? new Set<string>();
  const refs: object[] = [ourTeam, oppTeam, ...ROLES.flatMap((r) => [ourLineup[r], oppLineup[r]])].filter(Boolean);
  const key = `${gameNumber}|${[...burned].sort().join(",")}`;
  const hits = cache.get(model) ?? [];
  const hit = hits.find((h) => h.key === key && h.refs.length === refs.length && h.refs.every((x, i) => x === refs[i]));
  if (hit) return hit.pick;

  const schedule = build20TurnSchedule(ourTeam.team_id, oppTeam.team_id);
  const slot = schedule.find((s) => s.type === "pick")!;
  const later = schedule.filter((s) => s.seq > slot.seq && s.teamId === oppTeam.team_id);
  const ourBans = buildBanPlan({ ourTeam, oppTeam, ourLineup, oppLineup, burned, gameNumber, model }).bans.map(
    (b) => b.champion
  );
  const ours = resolveTeamRolesAndFlex([], model, ourTeam, ourLineup, "en");
  const opps = resolveTeamRolesAndFlex([], model, oppTeam, oppLineup, "en");
  const top = computeCockpitHeroPipeline({
    slot,
    isDraftComplete: false,
    isOurTurn: true,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourPicks: [],
    oppPicks: [],
    ourBans,
    oppBans: [],
    ourResolved: ours.resolvedPicks,
    oppResolved: opps.resolvedPicks,
    ourOpenRoleProbs: ours.openRoleProbs,
    oppOpenRoleProbs: opps.openRoleProbs,
    ourRoleOverrides: {},
    oppRoleOverrides: {},
    priorSeriesBansByOur: new Set(),
    priorSeriesBansByOpp: new Set(),
    burnedSet: burned,
    unavailable: new Set([...burned, ...ourBans]),
    comfortSlider: 50,
    gameNumber,
    seriesFormat: "bo5",
    ourMapSide: "blue",
    ourIsFirstPick: true,
    nextOppSlot: later[0],
    nextOppPickSlot: later.find((s) => s.type === "pick"),
    oppScrimIntel: [],
    model,
    locale: "en",
  }).activeHeroSuggestions[0];
  const pick = top ? { champion: top.champion, role: top.role } : null;
  cache.set(model, [{ key, refs, pick }, ...hits].slice(0, 64));
  return pick;
}
