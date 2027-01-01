/**
 * A tab owns its series in sessionStorage, so two open tabs never overwrite each other. A copy per tab also goes to
 * localStorage, so closing the tab or the browser does not lose the series: a new tab offers to continue it.
 */
export const LIVE_SESSION_KEY = "drift_live_session_v1";
export const SERIES_PLANS_KEY = "drift_series_plans_v1";
const TAB_KEY = "drift_tab_id_v1";
const RESUME_KEY = "drift_resume_series_v1";
const MAX_SAVED = 4;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface SavedLiveSession {
  key: string;
  g: number;
  fmt: string;
  sc: { our: number; opp: number };
  acts: string[];
  burn: Array<{ champion: string }>;
}

export interface SavedSeries {
  tab: string;
  at: number;
  live: SavedLiveSession;
  plans: string | null;
}

const isSavedSeries = (x: unknown): x is SavedSeries => {
  const s = x as Partial<SavedSeries> | null;
  return Boolean(
    s &&
      typeof s.tab === "string" &&
      typeof s.at === "number" &&
      typeof s.live?.key === "string" &&
      /^\d+:\d+$/.test(s.live.key) &&
      typeof s.live.g === "number" &&
      typeof s.live.sc?.our === "number" &&
      typeof s.live.sc?.opp === "number" &&
      Array.isArray(s.live.acts) &&
      Array.isArray(s.live.burn)
  );
};

export const hasStarted = (live: Pick<SavedLiveSession, "acts" | "burn">): boolean =>
  live.acts.some(Boolean) || live.burn.length > 0;

function readSaved(now: number): SavedSeries[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(RESUME_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isSavedSeries).filter((s) => now - s.at < MAX_AGE_MS) : [];
  } catch {
    return [];
  }
}

function writeSaved(saved: SavedSeries[]): void {
  window.localStorage.setItem(RESUME_KEY, JSON.stringify(saved.sort((a, b) => b.at - a.at).slice(0, MAX_SAVED)));
}

function tabId(): string {
  const known = window.sessionStorage.getItem(TAB_KEY);
  if (known) return known;
  const next = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  window.sessionStorage.setItem(TAB_KEY, next);
  return next;
}

/** Saves this tab's series, or forgets it once the coach has reset it. */
export function saveLiveSession(live: SavedLiveSession, now = Date.now()): void {
  window.sessionStorage.setItem(LIVE_SESSION_KEY, JSON.stringify(live));
  const tab = tabId();
  const all = readSaved(now);
  const others = all.filter((s) => s.tab !== tab);
  if (hasStarted(live)) {
    writeSaved([{ tab, at: now, live, plans: window.sessionStorage.getItem(SERIES_PLANS_KEY) }, ...others]);
  } else if (others.length !== all.length) {
    writeSaved(others);
  }
}

/** The latest series another tab left behind, unless this tab already has one of its own. */
export function findResumableSeries(now = Date.now()): SavedSeries | null {
  try {
    const own = JSON.parse(window.sessionStorage.getItem(LIVE_SESSION_KEY) ?? "null") as SavedLiveSession | null;
    if (own && hasStarted({ acts: own.acts ?? [], burn: own.burn ?? [] })) return null;
    return readSaved(now).find((s) => hasStarted(s.live)) ?? null;
  } catch {
    return null;
  }
}

/** Moves the saved series into this tab. The page then restores it like any reload. */
export function adoptSavedSeries(saved: SavedSeries): void {
  window.sessionStorage.setItem(LIVE_SESSION_KEY, JSON.stringify(saved.live));
  if (saved.plans) window.sessionStorage.setItem(SERIES_PLANS_KEY, saved.plans);
  else window.sessionStorage.removeItem(SERIES_PLANS_KEY);
  // A tab that is still open saves its own copy again with its next move.
  forgetSavedSeries(saved);
}

export function forgetSavedSeries(saved: SavedSeries, now = Date.now()): void {
  writeSaved(readSaved(now).filter((s) => s.tab !== saved.tab));
}
