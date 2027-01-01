/**
 * One pick or ban moves Win% by less than the model can prove (the draft's own contribution is not
 * statistically certain on 2026 games). Screens show its size, never a decimal. These bands are display rules.
 */
const BANDS = [
  [0.3, ""],
  [1, "small"],
  [2, "medium"],
  [Infinity, "large"],
] as const;

/** "no clear change", "small gain", "medium loss", ... for a Win% change in points. */
export function evSizeLabel(pp: number): string {
  const size = BANDS.find(([limit]) => Math.abs(pp) < limit)![1];
  return size ? `${size} ${pp > 0 ? "gain" : "loss"}` : "no clear change";
}

export const DRAFT_EFFECT_NOTE =
  "Draft effect is an estimate: on 2026 games its gain over the pre-game rating is not statistically certain";
