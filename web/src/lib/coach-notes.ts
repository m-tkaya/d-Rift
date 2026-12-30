export type CoachNoteScope = "team" | "player" | "champion";

export interface CoachNote {
  id: string;
  scope: CoachNoteScope;
  target: string; // e.g. team name, player name, or champion name
  text: string;
  createdAt: string;
}

const STORAGE_KEY = "drift_coach_notes_v1";

export function loadCoachNotes(): CoachNote[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (n): n is CoachNote =>
        Boolean(
          n &&
            typeof n.id === "string" &&
            (n.scope === "team" || n.scope === "player" || n.scope === "champion") &&
            typeof n.target === "string" &&
            typeof n.text === "string"
        )
    );
  } catch {
    return [];
  }
}

export function saveCoachNotes(notes: CoachNote[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(notes.slice(0, 60)));
  } catch {
    // ignore storage quota errors
  }
}

export function createCoachNote(
  scope: CoachNoteScope,
  target: string,
  text: string
): CoachNote {
  return {
    id: `cn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    scope,
    target: target.trim(),
    text: text.trim(),
    createdAt: new Date().toISOString().slice(0, 10),
  };
}

/**
 * Filter pinned coach notes relevant to the active matchup (Our Team, Opponent Team, active starters, or drafted champions).
 */
export function getRelevantCoachNotes(
  notes: CoachNote[],
  ctx: {
    ourTeamName: string;
    oppTeamName: string;
    playerNames: string[];
    champions: string[];
    includeAllChampions?: boolean;
  }
): CoachNote[] {
  if (notes.length === 0) return [];
  const teamSet = new Set([ctx.ourTeamName.toLowerCase(), ctx.oppTeamName.toLowerCase()]);
  const playerSet = new Set(ctx.playerNames.map((p) => p.toLowerCase()));
  const champSet = new Set(ctx.champions.map((c) => c.toLowerCase()));

  return notes.filter((n) => {
    const t = n.target.toLowerCase();
    if (n.scope === "team") return teamSet.has(t);
    if (n.scope === "player") return playerSet.has(t);
    if (n.scope === "champion") return Boolean(ctx.includeAllChampions) || champSet.has(t);
    return false;
  });
}
