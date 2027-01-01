/**
 * The one way coach screens print a Win%: a whole number, with the opponent as the exact
 * remainder and the 90% band beside it. Decimals belong only in the Win% breakdown popover.
 */
export interface WinPctText {
  /** "54%" */
  our: string;
  /** "46%", always 100 minus ours, so the two never add up to 99 or 101. */
  opp: string;
  ourInt: number;
  oppInt: number;
  /** "48–60%", or "" when no band was given. */
  band: string;
}

export function formatWinPct(prob: number, band?: readonly [number, number] | null): WinPctText {
  const p = Number.isFinite(prob) ? Math.min(1, Math.max(0, prob)) : 0.5;
  const ourInt = Math.round(p * 100);
  const oppInt = 100 - ourInt;
  return {
    our: `${ourInt}%`,
    opp: `${oppInt}%`,
    ourInt,
    oppInt,
    band: band ? `${Math.round(band[0] * 100)}–${Math.round(band[1] * 100)}%` : "",
  };
}
