import { presenceLabel } from "../meta-window";
import { getActiveProtects, isPlanPick } from "../player-data";
import type { DraftModelBundle, PlayerProfile, Role, TeamDossier } from "../types";
import { enrichSuggestionsWithTwoPlyExpectimax, recommendSlotActions, type ActionSuggestion } from "./scorer";
import { evSizeLabel } from "./ev-size";
import { build20TurnSchedule, ROLES } from "./turn-rules";

const PLAN_SIZE = 3;
const BACKUPS = 3;
const META_SEEDS = 6;
const MAX_META_SEEDS = 24;
const MAX_TARGETS = 8;
/** A named target leads the plan only with this many stage games behind it. */
const MIN_LEAD_GAMES = 5;
const MAX_NOT_BANNED = 4;

export interface BanPlanEntry {
  champion: string;
  role: Role;
  /** "target": a named starter's proven pick. "meta": patch priority, used only when targets run out. */
  source: "target" | "meta";
  playerName: string | null;
  wins: number;
  games: number;
  /** 2-ply value in pp: what we save versus leaving it open and facing their next-best pick. */
  evPp: number;
  /** How often teams in our position ban it (next-action model). A habit, not advice. */
  imitationPct: number;
  /** One sentence a coach can repeat. */
  why: string;
  suggestion: ActionSuggestion;
}

export interface BanPlan {
  bans: BanPlanEntry[];
  backups: BanPlanEntry[];
  /** Every valued candidate in plan order; the first three are `bans`. */
  ranked: BanPlanEntry[];
  /** Their biggest proven threat that the plan leaves open, with the reason. `ourPlayer` is set when we keep it for ourselves. */
  leftOpen: {
    champion: string;
    role: Role;
    playerName: string;
    wins: number;
    games: number;
    ourPlayer: string | null;
    evPp: number | null;
  } | null;
  /** The most contested champions of the patch that the plan does not ban, each with the reason. */
  notBanned: Array<{ champion: string; reason: string }>;
}

export interface BanPlanParams {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  burned?: Iterable<string>;
  gameNumber?: number;
  model: DraftModelBundle;
}

function ownPicksToKeep(team: TeamDossier, lineup: Record<Role, PlayerProfile>): Set<string> {
  const keep = new Set(getActiveProtects(team, lineup).map((p) => p.champion));
  for (const r of ROLES) {
    for (const p of lineup[r]?.pool ?? []) {
      if (isPlanPick(p) || (p.games >= 6 && p.raw_wr >= 0.4)) keep.add(p.champion);
    }
  }
  if (keep.size === 0) {
    for (const r of ROLES) {
      for (const p of lineup[r]?.pool ?? []) if (p.games >= 2 && p.raw_wr >= 0.5) keep.add(p.champion);
    }
  }
  return keep;
}

function computeBanPlan(params: BanPlanParams, burned: Set<string>): BanPlan {
  const { ourTeam, oppTeam, gameNumber = 1, model } = params;
  const ourLineup = params.ourLineup ?? ourTeam.active_lineup;
  const oppLineup = params.oppLineup ?? oppTeam.active_lineup;
  const keep = ownPicksToKeep(ourTeam, ourLineup);
  // One fixed reference seat (Blue, 1st Pick) so the plan cannot change between Prep, Plan and Draft.
  const schedule = build20TurnSchedule(ourTeam.team_id, oppTeam.team_id);
  const slot = schedule[0];
  const oppPick = schedule.find((s) => s.type === "pick" && s.teamId === oppTeam.team_id);

  const habits = recommendSlotActions({
    slot,
    actingTeam: ourTeam,
    oppTeam,
    actingLineup: ourLineup,
    oppLineup,
    actingPicks: [],
    oppPicks: [],
    unavailable: burned,
    comfortSlider: 50,
    gameNumber,
    model,
    limit: 200,
  });
  const habitByChamp = new Map(habits.map((h) => [h.champion, h]));

  type Seed = Omit<BanPlanEntry, "evPp" | "why" | "suggestion"> & { weight: number; suggestion: ActionSuggestion };
  const targets: Seed[] = ROLES.flatMap((role) => {
    const pl = oppLineup[role];
    const total = (pl?.pool ?? []).reduce((a, p) => a + p.games, 0);
    return (pl?.pool ?? []).flatMap((p): Seed[] => {
      const suggestion = habitByChamp.get(p.champion);
      if (!suggestion || burned.has(p.champion) || keep.has(p.champion)) return [];
      if (p.games < 3 || p.raw_wr < 0.5 || (model.champions[p.champion]?.patch_presence ?? 0) < 0.03) return [];
      return [
        {
          champion: p.champion,
          role,
          source: "target",
          playerName: pl.player_name,
          wins: p.wins,
          games: p.games,
          imitationPct: suggestion.probability * 100,
          weight: p.games / Math.max(1, total),
          suggestion: { ...suggestion, role },
        },
      ];
    });
  })
    .sort((a, b) => b.wins - a.wins || b.weight - a.weight || a.champion.localeCompare(b.champion))
    .slice(0, MAX_TARGETS);

  const targeted = new Set(targets.map((t) => t.champion));
  const meta: Seed[] = habits
    .filter((h) => !targeted.has(h.champion) && !keep.has(h.champion))
    .slice(0, MAX_META_SEEDS)
    .map((h) => {
      const hit = oppLineup[h.role]?.pool.find((p) => p.champion === h.champion);
      return {
        champion: h.champion,
        role: h.role,
        source: "meta" as const,
        playerName: hit ? oppLineup[h.role].player_name : null,
        wins: hit?.wins ?? 0,
        games: hit?.games ?? 0,
        imitationPct: h.probability * 100,
        weight: 0,
        suggestion: h,
      };
    });

  const price = (seeds: Seed[]) => {
    const valued = enrichSuggestionsWithTwoPlyExpectimax({
      suggestions: seeds.map((s) => s.suggestion),
      slot,
      nextOppSlot: oppPick,
      nextOppPickSlot: oppPick,
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: [],
      oppPicks: [],
      oppBans: [],
      burnedFearless: burned,
      unavailable: burned,
      comfortSlider: 50,
      gameNumber,
      model,
      maxCandidates: seeds.length,
    });

    return seeds.map((s, i) => {
      const priced = valued[i];
      const evPp = priced.twoPly?.expectedDeltaPp ?? 0;
      const presence = presenceLabel(model.champions[s.champion]?.patch_presence ?? 0, [ourTeam, oppTeam]);
      const record = `${s.wins}W–${s.games - s.wins}L`;
      const why =
        s.source === "target"
          ? `${s.playerName} is ${record} on it, ${Math.round(s.weight * 100)}% of their games; ${evSizeLabel(evPp)} after their best replacement`
          : `Patch priority (${presence}), not a player target; ${evSizeLabel(evPp)} after their best replacement`;
      const { weight, ...rest } = s;
      return { entry: { ...rest, evPp, why, suggestion: { ...priced, reason: why } }, weight };
    });
  };
  // Named targets first; patch priorities only fill slots that no target earns with a non-negative value.
  const entries = price(targets);
  const short = () => entries.filter((e) => e.entry.evPp >= 0).length < PLAN_SIZE;
  for (let i = 0; i < meta.length && short(); i += META_SEEDS) entries.push(...price(meta.slice(i, i + META_SEEDS)));

  // Value of the denial times how often the player actually reaches for it.
  const byTarget = entries
    .filter((e) => e.entry.source === "target" && e.entry.evPp >= 0)
    .sort((a, b) => b.entry.evPp * b.weight - a.entry.evPp * a.weight || b.entry.wins - a.entry.wins);
  const leadIdx = byTarget.findIndex((e) => e.entry.games >= MIN_LEAD_GAMES);
  if (leadIdx > 0) byTarget.unshift(...byTarget.splice(leadIdx, 1));
  const byMeta = entries.filter((e) => e.entry.source === "meta" && e.entry.evPp >= 0);
  const negative = entries
    .filter((e) => e.entry.evPp < 0)
    .sort((a, b) => b.entry.evPp - a.entry.evPp);

  const ordered: BanPlanEntry[] = [];
  const perRole = new Map<Role, number>();
  const overflow: BanPlanEntry[] = [];
  for (const { entry } of byTarget) {
    const n = perRole.get(entry.role) ?? 0;
    if (n >= 2 && ordered.length < PLAN_SIZE) {
      overflow.push(entry);
      continue;
    }
    perRole.set(entry.role, n + 1);
    ordered.push(entry);
  }
  ordered.push(...overflow, ...byMeta.map((e) => e.entry), ...negative.map((e) => e.entry));
  const mostWins = Math.max(0, ...ordered.slice(0, PLAN_SIZE).map((b) => (b.source === "target" ? b.wins : 0)));
  const planned = new Set(ordered.slice(0, PLAN_SIZE).map((b) => b.champion));
  const leftOpen =
    ROLES.flatMap((role) =>
      (oppLineup[role]?.pool ?? [])
        .filter((p) => p.games >= 3 && p.raw_wr >= 0.5 && p.wins >= Math.max(3, mostWins - 1))
        .filter((p) => !planned.has(p.champion) && !burned.has(p.champion))
        .map((p) => ({
          champion: p.champion,
          role,
          playerName: oppLineup[role].player_name,
          wins: p.wins,
          games: p.games,
          ourPlayer: keep.has(p.champion)
            ? (ROLES.map((r) => ourLineup[r])
                .filter((pl) => pl?.pool.some((x) => x.champion === p.champion))
                .sort(
                  (x, y) =>
                    y.pool.find((e) => e.champion === p.champion)!.games -
                    x.pool.find((e) => e.champion === p.champion)!.games
                )[0]?.player_name ?? ourTeam.team_name)
            : null,
          evPp: ordered.find((e) => e.champion === p.champion)?.evPp ?? null,
        }))
    )
      .filter((t) => t.ourPlayer !== null || t.evPp !== null)
      .sort((x, y) => y.wins - x.wins || x.games - y.games)[0] ?? null;
  const notBanned = Object.values(model.champions)
    .filter((c) => c.patch_presence >= 0.25 && !planned.has(c.name) && !burned.has(c.name) && c.name !== leftOpen?.champion)
    .sort((a, b) => b.patch_presence - a.patch_presence || a.name.localeCompare(b.name))
    .slice(0, MAX_NOT_BANNED)
    .map((c) => {
      const theirs = ROLES.flatMap((r) => oppLineup[r]?.pool.filter((p) => p.champion === c.name && p.games > 0) ?? []).sort(
        (a, b) => b.games - a.games
      )[0];
      const reason = keep.has(c.name)
        ? "ours to play"
        : !theirs
          ? "no starter of theirs has played it"
          : theirs.games < 3 || theirs.raw_wr < 0.5
            ? `their record is ${theirs.wins}W–${theirs.games - theirs.wins}L`
            : "worth less than the bans above";
      return { champion: c.name, reason };
    });
  return {
    notBanned,
    bans: ordered.slice(0, PLAN_SIZE),
    backups: ordered.slice(PLAN_SIZE, PLAN_SIZE + BACKUPS),
    ranked: ordered,
    leftOpen,
  };
}

/** The plan's order, minus what is gone; champions we plan to play ourselves drop to the end. */
export function openPlanBans(
  plan: BanPlan,
  unavailable: ReadonlySet<string>,
  plannedOwn: ReadonlySet<string> = new Set()
): BanPlanEntry[] {
  const open = plan.ranked.filter((e) => !unavailable.has(e.champion));
  return [
    ...open.filter((e) => !plannedOwn.has(e.champion)),
    ...open.filter((e) => plannedOwn.has(e.champion)),
  ];
}

const cache = new WeakMap<PlayerProfile, Array<{ key: string; refs: object[]; plan: BanPlan }>>();

/**
 * The ban plan: three bans with a reason, shared by Prep, Plan, Draft and the stage sheet.
 * It depends only on the two line-ups, the burned set and the game number, so every screen reads the same plan.
 */
export function buildBanPlan(params: BanPlanParams): BanPlan {
  const burned = new Set(params.burned ?? []);
  const ourLineup = params.ourLineup ?? params.ourTeam.active_lineup;
  const oppLineup = params.oppLineup ?? params.oppTeam.active_lineup;
  const refs: object[] = [
    params.model,
    params.ourTeam,
    params.oppTeam,
    ...ROLES.map((r) => ourLineup[r]),
    ...ROLES.map((r) => oppLineup[r]),
  ].filter(Boolean);
  const anchor = oppLineup.mid ?? oppLineup.top;
  const key = `${params.gameNumber ?? 1}|${[...burned].sort().join(",")}`;
  const hits = (anchor && cache.get(anchor)) ?? [];
  const hit = hits.find((h) => h.key === key && h.refs.length === refs.length && h.refs.every((x, i) => x === refs[i]));
  if (hit) return hit.plan;
  const plan = computeBanPlan(params, burned);
  if (anchor) cache.set(anchor, [{ key, refs, plan }, ...hits].slice(0, 64));
  return plan;
}
