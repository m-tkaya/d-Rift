"""
Statistical primitives: 90% Wilson intervals, Empirical Bayes shrinkage,
evidence grading, patch ordering, and exponential recency decay.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone


def wilson_interval_90(k: int, n: int) -> tuple[float, float]:
    """Return 90% Wilson score confidence interval (low, high) in [0.0, 1.0]."""
    if n <= 0:
        return 0.0, 1.0
    z = 1.6448536269514722
    z2 = z * z
    p = max(0.0, min(1.0, k / n))
    denom = 1.0 + z2 / n
    center = (p + z2 / (2.0 * n)) / denom
    half = (z / denom) * math.sqrt((p * (1.0 - p) / n) + (z2 / (4.0 * n * n)))
    return round(max(0.0, center - half), 4), round(min(1.0, center + half), 4)


def eb_shrink(successes: float, trials: float, prior: float, kappa: float = 8.0) -> float:
    """Empirical Bayes posterior mean shrinking small samples toward prior (clamped to [0, 1])."""
    pr = max(0.0, min(1.0, prior))
    if trials <= 0:
        return round(pr, 4)
    k = max(0.0, min(trials, successes))
    kap = max(0.0, kappa)
    return round(max(0.0, min(1.0, (k + kap * pr) / (trials + kap))), 4)


def z_score_vs_baseline(k: int, n: int, baseline_p: float) -> float:
    """Standardized z-statistic against a league baseline rate (zero sign-inversion on extreme baselines)."""
    if n <= 0:
        return 0.0
    p_obs = max(0.0, min(1.0, k / n))
    p_base_raw = max(0.0, min(1.0, baseline_p))
    # Exact match with baseline (e.g. 0/78 vs 0.0% 2026 lane swaps) MUST be 0.0.
    if abs(p_obs - p_base_raw) < 1e-9:
        return 0.0
    # Clamp ONLY the variance/SE denominator to avoid division by zero at p=0 or p=1,
    # while keeping unclamped p_base_raw in the numerator so the sign is ALWAYS exact!
    p_se = max(0.02, min(0.98, p_base_raw))
    se = math.sqrt(p_se * (1.0 - p_se) / n)
    if se <= 1e-9:
        return 0.0
    return (p_obs - p_base_raw) / se


def evidence_grade(n: int, abs_z: float = 0.0) -> str:
    """Classify sample reliability for coaching UI (aligned with TS brief-engine n < 8 -> low_sample)."""
    if n >= 12 and abs_z >= 1.9:
        return "strong"
    if n >= 18:
        return "strong"
    if n >= 8 and (abs_z >= 1.25 or n >= 10):
        return "moderate"
    return "low_sample"


def parse_patch_tuple(patch_str: str) -> tuple[int, int]:
    """Parse '16.17' -> (16, 17) for chronological patch sorting."""
    if not patch_str:
        return 0, 0
    parts = patch_str.strip().split(".")
    try:
        major = int(parts[0])
        minor = int(parts[1]) if len(parts) > 1 else 0
        return major, minor
    except ValueError:
        return 0, 0


def parse_iso_utc(ts: str) -> datetime:
    """Parse GRID ISO-8601 timestamp into UTC datetime."""
    if not ts:
        return datetime(2025, 1, 1, tzinfo=timezone.utc)
    clean = ts.replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(clean)
    except ValueError:
        return datetime(2025, 1, 1, tzinfo=timezone.utc)


def recency_weight(game_dt: datetime, ref_dt: datetime, half_life_days: float = 120.0) -> float:
    """Exponential decay weight in (0, 1] relative to reference timestamp."""
    delta_days = max(0.0, (ref_dt - game_dt).total_seconds() / 86400.0)
    if half_life_days <= 0:
        return 1.0
    return math.exp(-math.log(2.0) * delta_days / half_life_days)
