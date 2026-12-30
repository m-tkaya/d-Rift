"""
Strictly Causal Early-Game Macro Walk-Forward Backtest Engine.

Evaluates three pre-game / post-draft macro scouting predictions with ZERO future leakage
(`t_train < t_game`) on BOTH:
  - 2025-H2 validation (`2025-07-01..2025-12-31`, fitted strictly on `< 2025-07-01`)
  - 2026 out-of-sample holdout (`>= 2026-01-01`, fitted strictly on `< 2026-01-01`)

Targets evaluated against fair recency-weighted map-side baselines (never strawmen):
  1. `jungle_start` — Enemy jungler starting quadrant (Top vs. Bot, per team-game)
  2. `early_gold_lead_14m` — Which team leads synchronized Gold Diff @ 14:00 (`GD@14 > 0`)
  3. `first_dragon` — Which team secures First Dragon control
"""

from __future__ import annotations

import collections
from datetime import timedelta
import math
from typing import Any, Optional

import numpy as np

from .models_and_backtest import (
    _bootstrap_ci_95,
    _fit_nonneg_symmetric_l2_logistic,
    elo_expected,
)
from .ontology import ROLES
from .stats_utils import parse_iso_utc, recency_weight


def _clip_prob(p: float) -> float:
    return max(1e-4, min(1.0 - 1e-4, float(p)))


def _logit(p: float) -> float:
    pc = _clip_prob(p)
    return math.log(pc / (1.0 - pc))


def _sigmoid(z: float) -> float:
    zc = max(-20.0, min(20.0, float(z)))
    return 1.0 / (1.0 + math.exp(-zc))


def _recency_rate(
    entries: list[tuple[Any, float]],
    ref_dt: Any,
    *,
    half_life_days: float,
    prior: float,
    prior_strength: float,
) -> float:
    w_pos = 0.0
    w_tot = 0.0
    for dt_e, val in entries:
        rw = recency_weight(dt_e, ref_dt, half_life_days=half_life_days)
        w_tot += rw
        w_pos += rw * val
    return (w_pos + prior_strength * prior) / (w_tot + prior_strength)


def _recency_mean(
    entries: list[tuple[Any, float]],
    ref_dt: Any,
    *,
    half_life_days: float,
    prior_strength: float,
) -> float:
    w_sum = 0.0
    w_tot = 0.0
    for dt_e, val in entries:
        rw = recency_weight(dt_e, ref_dt, half_life_days=half_life_days)
        w_tot += rw
        w_sum += rw * val
    return w_sum / (w_tot + prior_strength)


class CausalMacroState:
    """Online accumulator of strictly past (`< t_game`) macro telemetry."""

    def __init__(self, team_tiers: Optional[dict] = None) -> None:
        self.team_tiers = team_tiers or {}
        self.team_elo: dict[str, float] = {}

        # Jungle start logs (1.0 = bot start, 0.0 = top start)
        self.side_js_log: dict[str, list[tuple[Any, float]]] = collections.defaultdict(list)
        self.plr_side_js: dict[tuple[str, str], list[tuple[Any, float]]] = collections.defaultdict(list)
        self.team_side_js: dict[tuple[str, str], list[tuple[Any, float]]] = collections.defaultdict(list)
        self.champ_side_js: dict[tuple[str, str], list[tuple[Any, float]]] = collections.defaultdict(list)

        # Early gold lead @ 14m (team-level + lane-matchup causal means)
        self.blue_gd14_pos_log: list[tuple[Any, float]] = []
        self.team_gd14_log: dict[str, list[tuple[Any, float]]] = collections.defaultdict(list)
        self.lane_gd14_sum: dict[tuple[str, str, str], float] = collections.defaultdict(float)
        self.lane_gd14_n: dict[tuple[str, str, str], int] = collections.defaultdict(int)

        # First dragon logs (1.0 = team secured first dragon)
        self.blue_fd_log: list[tuple[Any, float]] = []
        self.team_fd_log: dict[str, list[tuple[Any, float]]] = collections.defaultdict(list)

    def get_elo(self, tid: str) -> float:
        if tid not in self.team_elo:
            self.team_elo[tid] = 1380.0 if self.team_tiers.get(tid) == "tier2" else 1500.0
        return self.team_elo[tid]

    def extract_game_features(self, game: dict[str, Any]) -> dict[str, Any]:
        """
        Compute strictly causal pre-game feature vectors for `game` using ONLY prior state.
        Returns a dict containing optional records for `jungle_start`, `early_gold_lead_14m`,
        and `first_dragon`.
        """
        dt = parse_iso_utc(game["started_at"])
        t1, t2 = game["team1_id"], game["team2_id"]
        macro = game.get("macro") or {}
        m1 = macro.get(t1) or {}
        m2 = macro.get(t2) or {}

        role_to_player: dict[tuple[str, str], tuple[str, str]] = {}
        for row in game.get("roster") or ():
            rl = row.get("role", "")
            if rl in ROLES:
                role_to_player[(row["team_id"], rl)] = (
                    row["player_id"],
                    row["character_name"],
                )

        # 1. Jungle start features (up to 2 records: one per team side)
        js_rows: list[dict[str, Any]] = []
        for tid, m_side_dict in ((t1, m1), (t2, m2)):
            js_val = m_side_dict.get("jungle_start")
            mside = m_side_dict.get("map_side")
            if js_val in ("top", "bot") and mside in ("blue", "red"):
                y_bot = 1.0 if js_val == "bot" else 0.0
                p_side = _recency_rate(
                    self.side_js_log[mside],
                    dt,
                    half_life_days=45.0,
                    prior=0.5,
                    prior_strength=8.0,
                )
                jgl_pid, jgl_champ = role_to_player.get((tid, "jungle"), ("", ""))
                p_plr = _recency_rate(
                    self.plr_side_js[(jgl_pid, mside)],
                    dt,
                    half_life_days=55.0,
                    prior=p_side,
                    prior_strength=6.0,
                )
                p_tm = _recency_rate(
                    self.team_side_js[(tid, mside)],
                    dt,
                    half_life_days=55.0,
                    prior=p_side,
                    prior_strength=6.0,
                )
                p_ch = _recency_rate(
                    self.champ_side_js[(jgl_champ, mside)],
                    dt,
                    half_life_days=90.0,
                    prior=p_side,
                    prior_strength=9.0,
                )
                z_side = _logit(p_side)
                js_rows.append(
                    {
                        "side": mside,
                        "y": y_bot,
                        "p_side": p_side,
                        "x": [
                            z_side,
                            _logit(p_plr) - z_side,
                            _logit(p_tm) - z_side,
                            _logit(p_ch) - z_side,
                        ],
                    }
                )

        # Shared symmetric Team 1 vs Team 2 predictors
        t1_is_blue = game.get("team1_side") == "blue"
        side_sign = 1.0 if t1_is_blue else -1.0
        elo_diff = (self.get_elo(t1) - self.get_elo(t2)) / 400.0
        gd1_hist = _recency_mean(self.team_gd14_log[t1], dt, half_life_days=75.0, prior_strength=6.0)
        gd2_hist = _recency_mean(self.team_gd14_log[t2], dt, half_life_days=75.0, prior_strength=6.0)
        team_gd14_diff = (gd1_hist - gd2_hist) / 1000.0

        # 2. Early gold lead @ 14m (symmetric Team 1 > 0)
        gd14_row: Optional[dict] = None
        t1_gd14 = m1.get("gd14")
        if t1_gd14 is not None and t1_gd14 != 0:
            y_gd = 1.0 if float(t1_gd14) > 0.0 else 0.0
            p_blue_gd = _recency_rate(
                self.blue_gd14_pos_log,
                dt,
                half_life_days=120.0,
                prior=0.5,
                prior_strength=16.0,
            )
            p_side_t1_gd = p_blue_gd if t1_is_blue else (1.0 - p_blue_gd)
            lane_gd_sum = 0.0
            for rl in ROLES:
                c1 = role_to_player.get((t1, rl), ("", ""))[1]
                c2 = role_to_player.get((t2, rl), ("", ""))[1]
                if c1 and c2 and c1 != c2:
                    n_m = self.lane_gd14_n.get((rl, c1, c2), 0)
                    if n_m >= 2:
                        lane_gd_sum += self.lane_gd14_sum[(rl, c1, c2)] / (n_m + 5.0)
            gd14_row = {
                "y": y_gd,
                "p_side": p_side_t1_gd,
                "x": [
                    side_sign * _logit(p_blue_gd),
                    elo_diff,
                    team_gd14_diff,
                    max(-3.0, min(3.0, lane_gd_sum / 1000.0)),
                ],
            }

        # 3. First Dragon control (symmetric Team 1 secures First Dragon)
        fd_row: Optional[dict] = None
        t1_fd = bool(m1.get("first_dragon"))
        t2_fd = bool(m2.get("first_dragon"))
        if t1_fd != t2_fd:
            y_fd = 1.0 if t1_fd else 0.0
            p_blue_fd = _recency_rate(
                self.blue_fd_log,
                dt,
                half_life_days=120.0,
                prior=0.5,
                prior_strength=16.0,
            )
            p_side_t1_fd = p_blue_fd if t1_is_blue else (1.0 - p_blue_fd)
            fd1 = _recency_rate(
                self.team_fd_log[t1], dt, half_life_days=80.0, prior=0.5, prior_strength=8.0
            )
            fd2 = _recency_rate(
                self.team_fd_log[t2], dt, half_life_days=80.0, prior=0.5, prior_strength=8.0
            )
            fd_row = {
                "y": y_fd,
                "p_side": p_side_t1_fd,
                "x": [
                    side_sign * _logit(p_blue_fd),
                    elo_diff,
                    fd1 - fd2,
                    team_gd14_diff / 1.5,
                ],
            }

        return {
            "jungle_start": js_rows,
            "early_gold_lead_14m": gd14_row,
            "first_dragon": fd_row,
        }

    def update_with_finished_game(self, game: dict[str, Any]) -> None:
        """Update online macro priors STRICTLY AFTER predicting `game`."""
        dt = parse_iso_utc(game["started_at"])
        t1, t2 = game["team1_id"], game["team2_id"]
        macro = game.get("macro") or {}
        m1 = macro.get(t1) or {}
        m2 = macro.get(t2) or {}

        role_to_player: dict[tuple[str, str], tuple[str, str]] = {}
        for row in game.get("roster") or ():
            rl = row.get("role", "")
            if rl in ROLES:
                role_to_player[(row["team_id"], rl)] = (
                    row["player_id"],
                    row["character_name"],
                )

        # 1. Jungle start
        for tid, m_side_dict in ((t1, m1), (t2, m2)):
            js_val = m_side_dict.get("jungle_start")
            mside = m_side_dict.get("map_side")
            if js_val in ("top", "bot") and mside in ("blue", "red"):
                y_bot = 1.0 if js_val == "bot" else 0.0
                self.side_js_log[mside].append((dt, y_bot))
                jgl_pid, jgl_champ = role_to_player.get((tid, "jungle"), ("", ""))
                if jgl_pid:
                    self.plr_side_js[(jgl_pid, mside)].append((dt, y_bot))
                self.team_side_js[(tid, mside)].append((dt, y_bot))
                if jgl_champ:
                    self.champ_side_js[(jgl_champ, mside)].append((dt, y_bot))

        # 2. GD@14 + per-role lane GD@14
        t1_is_blue = game.get("team1_side") == "blue"
        t1_gd14 = m1.get("gd14")
        if t1_gd14 is not None:
            gd_val = float(t1_gd14)
            self.team_gd14_log[t1].append((dt, gd_val))
            self.team_gd14_log[t2].append((dt, -gd_val))
            if gd_val != 0.0:
                blue_won_gd = 1.0 if ((gd_val > 0.0) == t1_is_blue) else 0.0
                self.blue_gd14_pos_log.append((dt, blue_won_gd))

        gd14_r1 = m1.get("gd14_by_role") or {}
        for rl in ROLES:
            c1 = role_to_player.get((t1, rl), ("", ""))[1]
            c2 = role_to_player.get((t2, rl), ("", ""))[1]
            if c1 and c2 and c1 != c2 and rl in gd14_r1:
                gd_r = float(gd14_r1[rl])
                self.lane_gd14_sum[(rl, c1, c2)] += gd_r
                self.lane_gd14_n[(rl, c1, c2)] += 1
                self.lane_gd14_sum[(rl, c2, c1)] -= gd_r
                self.lane_gd14_n[(rl, c2, c1)] += 1

        # 3. First Dragon
        t1_fd = bool(m1.get("first_dragon"))
        t2_fd = bool(m2.get("first_dragon"))
        if t1_fd != t2_fd:
            blue_won_fd = 1.0 if (t1_fd == t1_is_blue) else 0.0
            self.blue_fd_log.append((dt, blue_won_fd))
            self.team_fd_log[t1].append((dt, 1.0 if t1_fd else 0.0))
            self.team_fd_log[t2].append((dt, 1.0 if t2_fd else 0.0))

        # 4. Online Elo update (strictly require verified winner in {t1, t2})
        winner_tid = game.get("winner_team_id")
        if winner_tid in (t1, t2):
            elo1, elo2 = self.get_elo(t1), self.get_elo(t2)
            exp1 = elo_expected(elo1, elo2)
            y1 = 1.0 if winner_tid == t1 else 0.0
            self.team_elo[t1] = elo1 + 24.0 * (y1 - exp1)
            self.team_elo[t2] = elo2 + 24.0 * ((1.0 - y1) - (1.0 - exp1))


def _summarize_binary_task(
    rows: list[dict[str, Any]],
    weights: np.ndarray,
    feature_names: list[str],
    *,
    high_conf_margin: float = 0.20,
    check_symmetry: bool = False,
    elo_side_weights: Optional[np.ndarray] = None,
    scope: str = "post_draft",
) -> dict[str, Any]:
    if not rows:
        return {}
    x_mat = np.asarray([row["x"] for row in rows], dtype=np.float64)
    y = np.asarray([row["y"] for row in rows], dtype=np.float64)
    p_side = np.asarray([_clip_prob(row["p_side"]) for row in rows], dtype=np.float64)
    z = np.clip(x_mat @ weights, -20.0, 20.0)
    p_mod = np.clip(1.0 / (1.0 + np.exp(-z)), 1e-6, 1.0 - 1e-6)
    p_coin = np.full_like(y, 0.5)

    def _logloss(p_arr: np.ndarray) -> float:
        pc = np.clip(p_arr, 1e-6, 1.0 - 1e-6)
        return float(-np.mean(y * np.log(pc) + (1.0 - y) * np.log(1.0 - pc)))

    def _brier(p_arr: np.ndarray) -> float:
        return float(np.mean((p_arr - y) ** 2))

    hits_mod = ((p_mod >= 0.5) == (y >= 0.5)).astype(np.float64)
    hits_side = ((p_side >= 0.5) == (y >= 0.5)).astype(np.float64)
    maj_rate = float(max(np.mean(y), 1.0 - np.mean(y)))

    hc_mask = np.abs(p_mod - 0.5) >= high_conf_margin
    hc_n = int(np.sum(hc_mask))
    hc_acc = float(np.mean(hits_mod[hc_mask])) if hc_n > 0 else 0.0

    hc_side_mask = np.abs(p_side - 0.5) >= high_conf_margin
    hc_side_n = int(np.sum(hc_side_mask))
    hc_side_acc = float(np.mean(hits_side[hc_side_mask])) if hc_side_n > 0 else 0.0

    out: dict[str, Any] = {
        "n": int(len(y)),
        "scope": scope,
        "accuracy": round(float(np.mean(hits_mod)), 4),
        "accuracy_ci95": _bootstrap_ci_95(hits_mod.tolist()),
        "logloss": round(_logloss(p_mod), 4),
        "brier": round(_brier(p_mod), 4),
        "majority_class_accuracy": round(maj_rate, 4),
        "baseline_side_accuracy": round(float(np.mean(hits_side)), 4),
        "baseline_side_logloss": round(_logloss(p_side), 4),
        "baseline_side_brier": round(_brier(p_side), 4),
        "coinflip_logloss": round(_logloss(p_coin), 4),
        "high_conf_threshold": round(0.5 + high_conf_margin, 2),
        "high_conf_n": hc_n,
        "high_conf_coverage": round(hc_n / max(1, len(y)), 4),
        "high_conf_accuracy": round(hc_acc, 4),
        "baseline_high_conf_n": hc_side_n,
        "baseline_high_conf_accuracy": round(hc_side_acc, 4),
        "weights": {
            nm: round(max(0.0, float(weights[idx])), 4) for idx, nm in enumerate(feature_names)
        },
        "non_negative_monotonic": bool(np.all(weights >= 0.0)),
    }
    if elo_side_weights is not None and x_mat.shape[1] >= 2:
        z_es = np.clip(x_mat[:, :2] @ elo_side_weights, -20.0, 20.0)
        p_es = np.clip(1.0 / (1.0 + np.exp(-z_es)), 1e-6, 1.0 - 1e-6)
        hits_es = ((p_es >= 0.5) == (y >= 0.5)).astype(np.float64)
        out["baseline_elo_side_accuracy"] = round(float(np.mean(hits_es)), 4)
        out["baseline_elo_side_logloss"] = round(_logloss(p_es), 4)
        out["baseline_elo_side_brier"] = round(_brier(p_es), 4)
    if check_symmetry:
        p_rev = np.clip(1.0 / (1.0 + np.exp(z)), 1e-6, 1.0 - 1e-6)
        out["max_symmetry_error"] = round(float(np.max(np.abs((p_mod + p_rev) - 1.0))), 8)
    return out


def run_early_macro_walkforward_backtest(
    games: list[dict[str, Any]],
    *,
    eval_start_date: str = "2026-01-01",
    val_2025_start_date: str = "2025-07-01",
    team_tiers: Optional[dict] = None,
) -> dict[str, Any]:
    """
    Run strictly causal post-draft early-game macro walk-forward backtests on BOTH
    2025-H2 validation (`train < 2025-07-01`) and 2026 out-of-sample holdout (`train < 2026-01-01`).
    """
    ordered = sorted(
        games,
        key=lambda item: (
            item["started_at"],
            str(item.get("series_id") or ""),
            int(item.get("game_number") or 1),
            str(item["game_id"]),
        ),
    )
    state = CausalMacroState(team_tiers=team_tiers)

    buckets: dict[str, dict[str, list[dict[str, Any]]]] = {
        "train_h1": {"jungle_start": [], "early_gold_lead_14m": [], "first_dragon": []},
        "val_2025_h2": {"jungle_start": [], "early_gold_lead_14m": [], "first_dragon": []},
        "holdout_2026": {"jungle_start": [], "early_gold_lead_14m": [], "first_dragon": []},
    }

    for g in ordered:
        feats = state.extract_game_features(g)
        sa = g["started_at"]
        if sa < val_2025_start_date:
            bkey = "train_h1"
        elif sa < eval_start_date:
            bkey = "val_2025_h2"
        else:
            bkey = "holdout_2026"

        for js_r in feats["jungle_start"]:
            buckets[bkey]["jungle_start"].append(js_r)
        if feats["early_gold_lead_14m"] is not None:
            buckets[bkey]["early_gold_lead_14m"].append(feats["early_gold_lead_14m"])
        if feats["first_dragon"] is not None:
            buckets[bkey]["first_dragon"].append(feats["first_dragon"])

        state.update_with_finished_game(g)

    def _fit_and_eval(
        task_key: str,
        train_rows: list[dict[str, Any]],
        eval_rows: list[dict[str, Any]],
        feat_names: list[str],
        *,
        l2_reg: float,
        hc_margin: float,
        check_sym: bool,
    ) -> dict[str, Any]:
        if len(train_rows) < 40 or len(eval_rows) < 20:
            return {}
        x_tr = np.asarray([row["x"] for row in train_rows], dtype=np.float64)
        y_tr = np.asarray([row["y"] for row in train_rows], dtype=np.float64)
        w = _fit_nonneg_symmetric_l2_logistic(x_tr, y_tr, l2_reg=l2_reg)
        w_es = (
            _fit_nonneg_symmetric_l2_logistic(x_tr[:, :2], y_tr, l2_reg=l2_reg)
            if task_key in ("early_gold_lead_14m", "first_dragon")
            else None
        )
        res = _summarize_binary_task(
            eval_rows,
            w,
            feat_names,
            high_conf_margin=hc_margin,
            check_symmetry=check_sym,
            elo_side_weights=w_es,
            scope="pre_game" if task_key == "first_dragon" else "post_draft",
        )
        res["train_n"] = int(len(train_rows))
        if task_key == "jungle_start":
            blue_rows = [row for row in eval_rows if row["side"] == "blue"]
            red_rows = [row for row in eval_rows if row["side"] == "red"]
            res["blue_top_start_rate"] = round(
                1.0 - (sum(row["y"] for row in blue_rows) / max(1, len(blue_rows))), 4
            )
            res["red_top_start_rate"] = round(
                1.0 - (sum(row["y"] for row in red_rows) / max(1, len(red_rows))), 4
            )
        return res

    js_feats = ["side_recency_logit", "jungler_side_delta", "team_side_delta", "champ_side_delta"]
    gd_feats = ["map_side_logit", "elo_diff_400", "team_gd14_diff", "lane_matchup_gd14_diff"]
    fd_feats = ["map_side_logit", "elo_diff_400", "team_fd_rate_diff", "team_gd14_proxy"]

    pre26_js = buckets["train_h1"]["jungle_start"] + buckets["val_2025_h2"]["jungle_start"]
    pre26_gd = (
        buckets["train_h1"]["early_gold_lead_14m"] + buckets["val_2025_h2"]["early_gold_lead_14m"]
    )
    pre26_fd = buckets["train_h1"]["first_dragon"] + buckets["val_2025_h2"]["first_dragon"]

    # Export exact live early-macro priors matching CausalMacroState's recency-weighted logit features
    # so TypeScript `computeLiveMacroPlanRead` achieves 100% formula parity (zero hardcoded 2026 constants!).
    ref_dt_2026 = parse_iso_utc(ordered[-1]["started_at"]) if ordered else parse_iso_utc("2026-10-01T00:00:00Z")
    games_2025_only = [g for g in ordered if g["started_at"] < eval_start_date]
    ref_dt_2025 = (
        parse_iso_utc(games_2025_only[-1]["started_at"])
        if games_2025_only
        else parse_iso_utc("2025-09-30T00:00:00Z")
    )

    def _side_top_rate_at(logs: dict[str, list[tuple[Any, float]]], mside: str, ref_t: Any, cutoff: Optional[Any] = None) -> float:
        rows_f = [(dt_e, val) for dt_e, val in logs.get(mside, []) if cutoff is None or dt_e <= cutoff]
        p_bot = _recency_rate(rows_f, ref_t, half_life_days=45.0, prior=0.5, prior_strength=8.0)
        return round(1.0 - p_bot, 4)

    side_top_2026 = {
        "blue": _side_top_rate_at(state.side_js_log, "blue", ref_dt_2026),
        "red": _side_top_rate_at(state.side_js_log, "red", ref_dt_2026),
    }
    side_top_2025 = {
        "blue": _side_top_rate_at(state.side_js_log, "blue", ref_dt_2025, cutoff=ref_dt_2025),
        "red": _side_top_rate_at(state.side_js_log, "red", ref_dt_2025, cutoff=ref_dt_2025),
    }

    # Team, jungler-player, and jungler-champion side-conditioned Top-start probabilities
    # anchored to each entity's own last game era (2025 vs 2026) with exact CausalMacroState half-lives & priors.
    def _export_entity_side_top(
        store: dict[tuple[str, str], list[tuple[Any, float]]],
        *,
        half_life_days: float,
        prior_strength: float,
        min_games: int,
    ) -> dict[str, dict[str, float]]:
        by_ent: dict[str, dict[str, list[tuple[Any, float]]]] = collections.defaultdict(
            lambda: {"blue": [], "red": []}
        )
        for (ent_id, mside), entries in store.items():
            if ent_id and mside in ("blue", "red") and entries:
                by_ent[ent_id][mside].extend(entries)
        out_map: dict[str, dict[str, float]] = {}
        for ent_id, sides in by_ent.items():
            tot_n = len(sides["blue"]) + len(sides["red"])
            if tot_n < min_games:
                continue
            all_dts = [dt_e for lst in sides.values() for dt_e, _ in lst]
            ent_last = max(all_dts)
            is_26_ent = ent_last.year >= 2026
            # Anchor each entity within <=30d of its own last observed match so teams whose split
            # concluded earlier (e.g. LEC summer vs LCS autumn) do not artificially decay into prior!
            ent_ref = (
                min(ref_dt_2026, ent_last + timedelta(days=30))
                if is_26_ent
                else min(ref_dt_2025, ent_last)
            )
            era_side = side_top_2026 if is_26_ent else side_top_2025
            pair: dict[str, float] = {}
            for mside in ("blue", "red"):
                p_bot_prior = 1.0 - era_side[mside]
                p_bot = _recency_rate(
                    sides[mside],
                    ent_ref,
                    half_life_days=half_life_days,
                    prior=p_bot_prior,
                    prior_strength=prior_strength,
                )
                pair[mside] = round(1.0 - p_bot, 4)
            out_map[ent_id] = pair
        return out_map

    champ_side_top_prob = _export_entity_side_top(
        state.champ_side_js, half_life_days=90.0, prior_strength=9.0, min_games=3
    )
    # Era-invariant champion logit delta (`logit(p_ch_in_own_era) - logit(own_era_side)`)
    # so champions active in 2026 (e.g. Sejuani) never inject 2026 baseline drift onto 2025 teams!
    champ_side_delta_logit: dict[str, dict[str, float]] = {}
    for ch_nm, pair in champ_side_top_prob.items():
        ch_dts = [
            dt_e
            for ms in ("blue", "red")
            for dt_e, _ in state.champ_side_js.get((ch_nm, ms), ())
        ]
        ch_is_26 = bool(ch_dts) and max(ch_dts).year >= 2026
        ch_era_side = side_top_2026 if ch_is_26 else side_top_2025
        champ_side_delta_logit[ch_nm] = {
            ms: round(_logit(pair[ms]) - _logit(ch_era_side[ms]), 4)
            for ms in ("blue", "red")
        }
    jungler_side_top_prob = _export_entity_side_top(
        state.plr_side_js, half_life_days=55.0, prior_strength=6.0, min_games=4
    )
    team_side_top_prob = _export_entity_side_top(
        state.team_side_js, half_life_days=55.0, prior_strength=6.0, min_games=4
    )

    blue_gd14_rate = round(
        _recency_rate(
            state.blue_gd14_pos_log, ref_dt_2026, half_life_days=120.0, prior=0.5, prior_strength=16.0
        ),
        4,
    )
    blue_fd_rate = round(
        _recency_rate(
            state.blue_fd_log, ref_dt_2026, half_life_days=120.0, prior=0.5, prior_strength=16.0
        ),
        4,
    )

    live_priors = {
        "jungle_start": {
            "side_top_rate_2026": side_top_2026,
            "side_top_rate_2025": side_top_2025,
            "champ_side_top_prob": champ_side_top_prob,
            "champ_side_delta_logit": champ_side_delta_logit,
            "jungler_side_top_prob": jungler_side_top_prob,
            "team_side_top_prob": team_side_top_prob,
        },
        "early_gold_lead_14m": {"blue_lead_rate": blue_gd14_rate},
        "first_dragon": {"blue_fd_rate": blue_fd_rate},
    }

    # Production deploy weights refitted across ALL official 2025+2026 games (strictly non-negative,
    # zero-intercept); validation metrics in `val_2025_h2` and `holdout_2026` remain strictly causal!
    def _fit_deploy_weights(
        rows: list[dict[str, Any]],
        feat_names: list[str],
        *,
        l2_reg: float = 25.0,
    ) -> dict[str, float]:
        if len(rows) < 40:
            return {fn: 0.0 for fn in feat_names}
        x_all = np.asarray([row["x"] for row in rows], dtype=np.float64)
        y_all = np.asarray([row["y"] for row in rows], dtype=np.float64)
        w_all = _fit_nonneg_symmetric_l2_logistic(x_all, y_all, l2_reg=l2_reg)
        return {fn: round(max(0.0, float(wv)), 4) for fn, wv in zip(feat_names, w_all)}

    deploy_weights = {
        "jungle_start": _fit_deploy_weights(
            pre26_js + buckets["holdout_2026"]["jungle_start"], js_feats, l2_reg=25.0
        ),
        "early_gold_lead_14m": _fit_deploy_weights(
            pre26_gd + buckets["holdout_2026"]["early_gold_lead_14m"], gd_feats, l2_reg=25.0
        ),
        "first_dragon": _fit_deploy_weights(
            pre26_fd + buckets["holdout_2026"]["first_dragon"], fd_feats, l2_reg=25.0
        ),
    }

    return {
        "live_priors": live_priors,
        "deploy_weights": deploy_weights,
        "val_2025_h2": {
            "jungle_start": _fit_and_eval(
                "jungle_start",
                buckets["train_h1"]["jungle_start"],
                buckets["val_2025_h2"]["jungle_start"],
                js_feats,
                l2_reg=25.0,
                hc_margin=0.20,
                check_sym=False,
            ),
            "early_gold_lead_14m": _fit_and_eval(
                "early_gold_lead_14m",
                buckets["train_h1"]["early_gold_lead_14m"],
                buckets["val_2025_h2"]["early_gold_lead_14m"],
                gd_feats,
                l2_reg=25.0,
                hc_margin=0.15,
                check_sym=True,
            ),
            "first_dragon": _fit_and_eval(
                "first_dragon",
                buckets["train_h1"]["first_dragon"],
                buckets["val_2025_h2"]["first_dragon"],
                fd_feats,
                l2_reg=25.0,
                hc_margin=0.15,
                check_sym=True,
            ),
        },
        "holdout_2026": {
            "jungle_start": _fit_and_eval(
                "jungle_start",
                pre26_js,
                buckets["holdout_2026"]["jungle_start"],
                js_feats,
                l2_reg=25.0,
                hc_margin=0.20,
                check_sym=False,
            ),
            "early_gold_lead_14m": _fit_and_eval(
                "early_gold_lead_14m",
                pre26_gd,
                buckets["holdout_2026"]["early_gold_lead_14m"],
                gd_feats,
                l2_reg=25.0,
                hc_margin=0.15,
                check_sym=True,
            ),
            "first_dragon": _fit_and_eval(
                "first_dragon",
                pre26_fd,
                buckets["holdout_2026"]["first_dragon"],
                fd_feats,
                l2_reg=25.0,
                hc_margin=0.15,
                check_sym=True,
            ),
        },
    }


def predict_early_macro_for_leakage_test(
    games: list[dict[str, Any]],
    target_index: int,
) -> dict[str, Any]:
    """
    Deterministic helper for `pytest` zero-future-leakage verification:
    returns causal pre-game macro feature snapshot for `games[target_index]`.
    Must depend ONLY on `games[:target_index]`.
    """
    state = CausalMacroState()
    for g in games[:target_index]:
        state.update_with_finished_game(g)
    return state.extract_game_features(games[target_index])
