import type { Locale } from "./types";

export type GlossaryTermId =
  | "gd14"
  | "xpd14"
  | "fp"
  | "sp"
  | "p1"
  | "p2"
  | "wilson90"
  | "draft_band"
  | "fearless"
  | "elo"
  | "logloss"
  | "delta2"
  | "presence"
  | "kp"
  | "h2h"
  | "blind_counter"
  | "pp";

export interface GlossaryEntry {
  shortEn: string;
  descEn: string;
}

export const GLOSSARY: Record<GlossaryTermId, GlossaryEntry> = {
  gd14: {
    shortEn: "Gold Diff @ 14m",
    descEn:
      "Average gold lead or deficit compared to the lane opponent at 14:00 (standard laning-phase benchmark; in Season 16 outer turret plates are permanent and turrets shed resistances 11:00–15:00).",
  },
  xpd14: {
    shortEn: "XP Diff @ 14m",
    descEn: "Average experience lead or deficit vs. the lane opponent at 14:00.",
  },
  fp: {
    shortEn: "1st Pick (FP)",
    descEn: "First Pick order — drafts first in Phase 1 (independent of Blue/Red map side under 2026 rules).",
  },
  sp: {
    shortEn: "2nd Pick (SP)",
    descEn: "Second Pick order — responds with double picks and gets the final counter-pick slot (SP5).",
  },
  p1: {
    shortEn: "Phase 1 (B1–B3 / P1–P3)",
    descEn: "Opening half of draft: first 6 bans and first 6 champion picks.",
  },
  p2: {
    shortEn: "Phase 2 (B4–B5 / P4–P5)",
    descEn: "Closing half of draft: 4 targeted role-pinch bans and final 4 counter picks.",
  },
  wilson90: {
    shortEn: "90% Wilson CI",
    descEn: "Honest statistical range showing where the true win rate likely sits given the sample size.",
  },
  draft_band: {
    shortEn: "B=24 Block-Bootstrap 90% CI",
    descEn: "Real 90% confidence interval (P5–P95) across a B=24 series-block bootstrap ensemble of non-negative symmetric L2 win models — quantifies parameter and series-level uncertainty (not a binomial Wilson CI).",
  },
  fearless: {
    shortEn: "Hard Fearless Draft",
    descEn: "Every champion picked in earlier games of a Bo3/Bo5 series is locked out for both teams in remaining games (bans do not carry over).",
  },
  elo: {
    shortEn: "Team Elo (GRID)",
    descEn:
      "Computed chronologically from 1,697 official GRID pro matches (K=24, Tier-1 start 1500, Tier-2 1380; zero future leakage). Most reliable within-region.",
  },
  logloss: {
    shortEn: "Log-Loss",
    descEn: "Probability calibration error on held-out matches (lower is better; 0.6931 equals a 50/50 coin flip).",
  },
  delta2: {
    shortEn: "Pure Matchup Edge (Δ₂)",
    descEn: "Lane counter or 2v2 synergy lift measured after removing team Elo and baseline champion strength.",
  },
  presence: {
    shortEn: "Patch Presence (P+B)",
    descEn: "Percentage of pro games on the active patch window where this champion was either picked or banned.",
  },
  kp: {
    shortEn: "Kill Participation",
    descEn: "Percentage of team kills in which the player earned a kill or assist.",
  },
  h2h: {
    shortEn: "Head-to-Head",
    descEn: "Direct historical series and game record between these two teams in the official GRID corpus.",
  },
  blind_counter: {
    shortEn: "Blind vs. Counter Picks",
    descEn: "How many times the champion was picked before (Blind) versus after (Counter) the opposing laner in the same role.",
  },
  pp: {
    shortEn: "Percentage Points (pp)",
    descEn: "Direct difference between two percentages (e.g. 50% → 55% = +5pp, not 5% of 50%).",
  },
};

export function getGlossaryEntry(id: GlossaryTermId): GlossaryEntry {
  return GLOSSARY[id];
}

export function getGlossaryDescription(id: GlossaryTermId, _locale: Locale = "en"): string {
  return GLOSSARY[id].descEn;
}
