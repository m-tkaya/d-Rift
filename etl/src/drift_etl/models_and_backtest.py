"""
Predictive Models & Strict Rolling-Origin 2025-H2 / 2026 Holdout Backtest Engine (V3).

V3 Scientific & Parity Guarantees:
1. TRUE Backtest === Live Parity (`max_abs_diff < 1e-4` verified in pytest + vitest):
   - Exact `POLICY_WEIGHTS`, exact pre-decayed `player_affinity_live` & `player_hot_live`,
     complete `team_habits`, complete signed `synergy_lifts` / `counter_lifts` /
     `setup_lifts` (using exact same thresholds in Python and TypeScript!), and golden
     parity test vectors exported into `validation_report.json`.
2. ZERO Inverted Negative Weights (`all(w >= 0.0)`):
   - Standardized features + Projected-Gradient (FISTA) Non-Negative Symmetric Zero-Intercept
     L2 Logistic Regression (`P(A) + P(B) === 1.0000`, `MaxSymErr = 0.0`).
   - Proper decoupled 2026 `map_side_blue` vs `first_pick_order` calibration (so `Red + FP`
     never cancels Blue map edge to `0.0000`!).
3. Tier-1 vs Tier-2 Elo & Patch Hygiene:
   - Tier-2 Promotion/Academy teams start at Elo `1380.0` (Tier-1 at `1500.0`) and are
     excluded from global Tier-1 patch meta so collegiate/C9-playoff games never hijack meta.
   - Team-capped (`<= 15%` per team) Tier-1 2026 meta exported to `draft_model.json`.
4. Pre-2026 Validation Proof:
   - Reports BOTH 2025-H2 walk-forward validation (`2025-07-01..2025-12-31`) AND 2026
     strict out-of-sample holdout (`>= 2026-01-01`).
5. Patch-Stratified Setup Ban Tells:
   - Conditions `ban -> pick` lift on same season/major patch so 2025 era co-occurrence
     artifacts (e.g. `Skarner -> Zyra`) are eliminated.
"""

from __future__ import annotations

import collections
from concurrent.futures import ThreadPoolExecutor
import math
import time
from collections import Counter
from datetime import timedelta
from typing import Any, Optional, Union

import numpy as np

from .coaching_registry import is_promotion_event
from .ontology import CHAMP_TRAITS, ROLES, SETUP_BAN_TELLS, get_champ_trait
from .stats_utils import parse_iso_utc, parse_patch_tuple

# Exact V4 policy feature schema & fallback defaults (production weights are strictly
# fitted via non-negative FISTA Softmax L2 and exported to `draft_model.json["policy_weights"]`).
from .fista_core import (
    OUTCOME_FEATURE_NAMES,
    _apply_compiled_residual_gbdt,
    _bootstrap_ci_95,
    _compile_depth3_trees,
    _comp_structure_score,
    _comp_tempo_harmony_score,
    _compute_ece,
    _fit_block_bootstrap_outcome_ensemble,
    _fit_nonneg_symmetric_l2_logistic,
    _fit_outcome_win_model,
    _fit_policy_residual_gbdt,
    _fit_softmax_nonneg_fista,
    _fit_softmax_nonneg_fista_packed,
    _fit_temperature_scale,
    _pack_fista_batch,
    _run_causal_feature_ablation,
    _solve_causal_team_whr_and_srs,
    _summarize_ban_rerank_records,
    _summarize_policy_records,
)
from .online_draft_history import OnlineDraftHistory
from .policy_core import (
    BAN1_V4_FEATURES,
    BAN2_V4_FEATURES,
    PICK1_V4_FEATURES,
    PICK2_V4_FEATURES,
    PICK_V4_FEATURES,
    POLICY_WEIGHTS,
    _softmax,
    elo_expected,
    infer_open_roles_distribution,
    log_sub,
)

__all__ = [
    "BAN1_V4_FEATURES",
    "BAN2_V4_FEATURES",
    "OUTCOME_FEATURE_NAMES",
    "PICK_V4_FEATURES",
    "POLICY_WEIGHTS",
    "OnlineDraftHistory",
    "_bootstrap_ci_95",
    "_comp_structure_score",
    "_comp_tempo_harmony_score",
    "_compute_ece",
    "_fit_block_bootstrap_outcome_ensemble",
    "_fit_nonneg_symmetric_l2_logistic",
    "_fit_outcome_win_model",
    "_fit_softmax_nonneg_fista",
    "_fit_softmax_nonneg_fista_packed",
    "_fit_temperature_scale",
    "_pack_fista_batch",
    "_run_causal_feature_ablation",
    "_softmax",
    "_summarize_ban_rerank_records",
    "_summarize_policy_records",
    "elo_expected",
    "extract_outcome_features_for_leakage_test",
    "extract_outcome_whr_features_for_leakage_test",
    "infer_open_roles_distribution",
    "log_sub",
    "predict_single_game_for_leakage_test",
    "run_models_and_walkforward_backtest",
]


def _fit_one_gbdt_bucket_worker(
    args: tuple[
        str,
        list[tuple[np.ndarray, int]],
        Optional[list],
        np.ndarray,
        int,
        float,
        int,
    ]
) -> tuple[str, list[Any], int, Optional[dict]]:
    """Top-level picklable worker for fitting one Stage-2 Residual GBDT bucket without GIL contention."""
    bkey, comb, v_rows, w_init, target_n, lr, top_k = args
    if len(comb) < 120 or target_n <= 0:
        return bkey, [], 0, None
    trees_b, bn, ll0, llb = _fit_policy_residual_gbdt(
        comb,
        v_rows,
        w_init=w_init,
        n_trees=target_n,
        max_depth=3,
        min_leaf=140,
        l2=30.0,
        lr=lr,
        n_bins=10,
        top_k_rerank=top_k,
        patience=6,
    )
    summ = {"trees": bn, "h2_ll_before": ll0, "h2_ll_after": llb} if v_rows else None
    return bkey, trees_b, bn, summ


def _export_live_model_tables(
    hist: OnlineDraftHistory,
    games: list[dict[str, Any]],
    team_tiers: Optional[dict],
    tier1_meta_override: Optional[dict],
    prod_policy_weights: dict[str, float],
    prod_policy_gbdt: Optional[dict] = None,
) -> dict[str, Any]:
    # Export Final Trained Matrices for Bit-for-Bit Backtest === Live Parity in TypeScript!
    final_meta_pick, final_meta_ban, final_meta_pres, final_meta_fp1 = hist.patch_meta_scores("")
    # If caller supplied team-capped Tier-1 2026 meta override (80 Tier-1 games, <=15%/team), use it cleanly!
    if tier1_meta_override:
        t1_pk = tier1_meta_override.get("pick", {})
        t1_bn = tier1_meta_override.get("ban", {})
        t1_pr = tier1_meta_override.get("pres", {})
        t1_fp1 = tier1_meta_override.get("fp1", {})
        for c in hist.all_champions:
            if c in t1_pr:
                final_meta_pick[c] = t1_pk.get(c, final_meta_pick[c])
                final_meta_ban[c] = t1_bn.get(c, final_meta_ban[c])
                final_meta_pres[c] = t1_pr.get(c, final_meta_pres[c])
                if t1_fp1:
                    final_meta_fp1[c] = t1_fp1.get(c, final_meta_fp1[c])

    final_role_probs = hist.current_role_probs()
    active_role_probs = hist.active_role_probs()
    ref_dt = parse_iso_utc(games[-1]["started_at"]) if games else parse_iso_utc("2026-09-01T00:00:00Z")
    latest_patch_major = parse_patch_tuple(games[-1].get("patch", ""))[0] if games else 16

    # 1. Empirical Champion Metrics & Role-Normalized Elo-Deconfounded Blind-Pick Safety
    role_slot_tot: dict[str, float] = {r: 0.0 for r in ROLES}
    role_blind_tot: dict[str, float] = {r: 0.0 for r in ROLES}
    role_p1_tot: dict[str, float] = {r: 0.0 for r in ROLES}
    role_picks_tot: dict[str, float] = {r: 0.0 for r in ROLES}
    for cn_b in hist.all_champions:
        sn_b = hist.champ_pick_slot_n[cn_b]
        tp_b = hist.champ_total_picks[cn_b]
        if sn_b <= 0 and tp_b <= 0:
            continue
        rp_b = final_role_probs[cn_b]
        for r in ROLES:
            w_r = rp_b.get(r, 0.0)
            role_slot_tot[r] += w_r * sn_b
            role_blind_tot[r] += w_r * hist.champ_blind_games[cn_b]
            role_picks_tot[r] += w_r * tp_b
            role_p1_tot[r] += w_r * hist.champ_p1_picks[cn_b]
    role_avg_blind = {
        r: role_blind_tot[r] / max(1.0, role_slot_tot[r]) for r in ROLES
    }
    role_avg_p1 = {
        r: role_p1_tot[r] / max(1.0, role_picks_tot[r]) for r in ROLES
    }

    champ_metrics: dict[str, dict[str, Any]] = {}
    for cn in hist.all_champions:
        tot_p = hist.champ_total_picks[cn]
        # Stronger EB shrinkage (kappa=24) prevents 2-3 game samples from hijacking Top-10 elo_adj_edge
        eb_resid = hist.champ_resid_sum[cn] / (tot_p + 24.0)
        base_cn_ctr = hist.champ_resid_sum[cn] / (tot_p + 12.0)
        p1_n = hist.champ_p1_picks[cn]
        tr = get_champ_trait(cn)
        rp_cn = final_role_probs[cn]

        slot_n = hist.champ_pick_slot_n[cn]
        avg_pick_slot = round(hist.champ_pick_slot_sum[cn] / slot_n, 2) if slot_n >= 3 else None
        blind_g = hist.champ_blind_games[cn]
        blind_rate = round(blind_g / slot_n, 3) if slot_n >= 3 else None
        blind_wr = round(hist.champ_blind_wins[cn] / blind_g, 3) if blind_g >= 3 else None

        # Role-normalized, Elo-deconfounded pro blind-pick safety:
        # - Normalizes P1 & blind rate against role draft-slot norms (supports/weakside tanks aren't penalized for P2 slots)
        # - Uses Elo-adjusted blind_resid_eb instead of raw blind WR
        # - Evaluates worst counter using unbiased EB-shrunk Delta2
        exp_blind = sum(rp_cn.get(r, 0.0) * role_avg_blind[r] for r in ROLES) or 0.50
        exp_p1 = sum(rp_cn.get(r, 0.0) * role_avg_p1[r] for r in ROLES) or 0.50
        blind_rate_eb = (blind_g + 8.0 * exp_blind) / (slot_n + 8.0)
        p1_rate_eb = (p1_n + 8.0 * exp_p1) / (tot_p + 8.0)
        blind_rate_rel = blind_rate_eb - exp_blind
        p1_rate_rel = p1_rate_eb - exp_p1
        blind_resid_eb = hist.champ_blind_resid_sum[cn] / (blind_g + 12.0)
        p1_resid_eb = hist.champ_p1_resid_sum[cn] / (p1_n + 12.0)

        worst_ctr = 0.0
        for rl in ROLES:
            for en_c in hist.all_champions:
                mn = hist.lane_matchup_games[(rl, cn, en_c)]
                if mn >= 6:
                    base_en_ctr = hist.champ_resid_sum[en_c] / (hist.champ_total_picks[en_c] + 12.0)
                    edge = (
                        hist.lane_matchup_resid[(rl, cn, en_c)] - mn * (base_cn_ctr - base_en_ctr)
                    ) / (mn + 10.0)
                    worst_ctr = min(worst_ctr, edge)

        is_flex = sum(1 for r, p in rp_cn.items() if p >= 0.18) >= 2
        is_frontline_tank = tr.is_tank or tr.frontline >= 3 or (tr.frontline >= 2 and tr.peel >= 3)
        is_fragile_low_prio = tr.frontline <= 1 and tr.early_prio <= 1 and tr.peel == 0
        emp_blind_share = (blind_g / slot_n) if slot_n >= 8 else exp_blind
        struct_resilience = 0.0
        if is_fragile_low_prio:
            # Fragile low-prio melee/scaling solo-laners (Yone, Kassadin, Kayle) carry real blind counter risk
            struct_resilience -= 0.075
        elif is_frontline_tank:
            # Weakside/frontline tanks (Ornn, Galio, K'Sante, Sejuani, Skarner, Braum) retain full
            # structural resilience even when drafted in Phase 2 to conceal comp shape.
            struct_resilience += 0.085
        elif tr.peel >= 3 and tr.damage == "UTIL" and emp_blind_share >= 0.42 and tot_p >= 120:
            struct_resilience += 0.055
        elif tr.range_poke >= 2 and tr.waveclear >= 2 and tr.early_prio >= 2:
            struct_resilience += 0.048
        elif tr.frontline <= 1 and tr.range_poke == 0 and tr.peel <= 1 and not is_flex:
            struct_resilience -= 0.065
        elif tr.early_prio == 0 and tr.frontline <= 1:
            struct_resilience -= 0.055

        # Proven stage blind volume bonus (pros repeatedly lock this champ blind across 20-80+ games)
        stage_blind_trust = 0.065 * min(1.0, blind_g / 55.0)
        # Weakside tanks are often held for Phase 2 to conceal comp shape rather than due to lane fragility;
        # similarly, high-volume pro blind staples (>=40 blind games like Skarner/Nautilus) shouldn't be
        # branded "Volatile blind" solely from patch-level negative win residuals.
        blind_rate_w = 0.30 if is_frontline_tank else 0.46
        eff_blind_resid = max(-0.04, blind_resid_eb) if blind_g >= 40 else blind_resid_eb
        flex_bonus = (
            0.050 * min(1.0, emp_blind_share / 0.42)
            if (is_flex and not is_fragile_low_prio)
            else 0.0
        )

        if tot_p == 0:
            blind_safety = 0.40
        else:
            raw_blind = (
                0.545
                + blind_rate_w * blind_rate_rel
                + 0.20 * p1_rate_rel
                + 0.72 * eff_blind_resid
                + 0.34 * p1_resid_eb
                + flex_bonus
                + struct_resilience
                + stage_blind_trust
                + 0.45 * max(-0.14, worst_ctr)
            )
            sample_conf = min(1.0, tot_p / 18.0)
            blind_safety = round(
                max(0.18, min(0.92, 0.43 * (1.0 - sample_conf) + raw_blind * sample_conf)),
                3,
            )

        champ_metrics[cn] = {
            "name": cn,
            "dd_key": tr.dd_key,
            "damage": tr.damage,
            "engage": tr.engage,
            "frontline": tr.frontline,
            "peel": tr.peel,
            "range_poke": tr.range_poke,
            "early_prio": tr.early_prio,
            "scaling": tr.scaling,
            "waveclear": tr.waveclear,
            "tank_shred": tr.tank_shred,
            "lockdown_cc": tr.lockdown_cc,
            "sidelane": tr.sidelane,
            "is_tank": tr.is_tank,
            "power_window": tr.power_window,
            "archetype": tr.archetype,
            "prior_roles": list(tr.prior_roles),
            "role_probs": {r: round(p, 4) for r, p in rp_cn.items()},
            "active_role_probs": {r: round(p, 4) for r, p in active_role_probs[cn].items()},
            "pro_picks": tot_p,
            "pro_p1_picks": p1_n,
            "patch_pick_rate": round(final_meta_pick.get(cn, 0.0), 4),
            "patch_ban_rate": round(final_meta_ban.get(cn, 0.0), 4),
            "patch_presence": round(final_meta_pres.get(cn, 0.0), 4),
            "patch_fp1_rate": round(final_meta_fp1.get(cn, 0.0), 4),
            "elo_adj_edge": round(eb_resid, 4),
            "blind_safety": blind_safety,
            "avg_pick_slot": avg_pick_slot,
            "blind_rate": blind_rate,
            "blind_wr": blind_wr,
            "blind_games": blind_g,
        }

    # Append remaining legal Riot Patch 16.24.1 champions with 0 pro picks in the GRID corpus
    # so Live Draft, Scrim Intel, and Bo5 Coach Packs support all 173 legal champions
    # without diluting the 156-champion causal walk-forward backtest above.
    for cn in sorted(CHAMP_TRAITS.keys()):
        if cn in champ_metrics:
            continue
        tr = CHAMP_TRAITS[cn]
        pri_w = hist.prior_role_weights(tr.prior_roles)
        rp_zero = {r: round(pri_w.get(r, 0.0) / 3.0, 4) for r in ROLES}
        champ_metrics[cn] = {
            "name": cn,
            "dd_key": tr.dd_key,
            "damage": tr.damage,
            "engage": tr.engage,
            "frontline": tr.frontline,
            "peel": tr.peel,
            "range_poke": tr.range_poke,
            "early_prio": tr.early_prio,
            "scaling": tr.scaling,
            "waveclear": tr.waveclear,
            "tank_shred": tr.tank_shred,
            "lockdown_cc": tr.lockdown_cc,
            "sidelane": tr.sidelane,
            "is_tank": tr.is_tank,
            "power_window": tr.power_window,
            "archetype": tr.archetype,
            "prior_roles": list(tr.prior_roles),
            "role_probs": rp_zero,
            "active_role_probs": rp_zero,
            "pro_picks": 0,
            "pro_p1_picks": 0,
            "patch_pick_rate": 0.0,
            "patch_ban_rate": 0.0,
            "patch_presence": 0.0,
            "patch_fp1_rate": 0.0,
            "elo_adj_edge": 0.0,
            "blind_safety": 0.40,
            "avg_pick_slot": None,
            "blind_rate": None,
            "blind_wr": None,
            "blind_games": 0,
        }

    # 2. Export FULL non-trivial recency-weighted Team Habits (zero aggressive clipping!)
    # Smooth continuous 30-day era-anchoring cap (`min(ref_dt, team_last_dt + 30d)`):
    # - Active teams within 30 days of ref_dt (e.g. C9, LYON, TL, SR, DSG) keep exact global ref_dt (40/40 parity!)
    # - Older splits (FlyQuest 58d, Dignitas 73d, LEC 128-164d, LCK 380d+) cap smoothly at 30d with zero day-91 cliff!
    team_habits: dict[str, dict[str, dict[str, float]]] = {}
    for tid, dts in hist.team_game_dts.items():
        if len(dts) < 4:
            continue
        team_last_dt = max(dts)
        is_recent_active = (ref_dt - team_last_dt).days <= 30
        team_ref_dt = ref_dt if is_recent_active else min(ref_dt, team_last_dt + timedelta(days=30))
        min_keep = 0.004 if is_recent_active else 0.008
        p1b = hist.recency_team_rates(hist.team_p1_bans_log.get(tid, []), dts, team_ref_dt, prior_denom=8.0)
        p2b = hist.recency_team_rates(hist.team_p2_bans_log.get(tid, []), dts, team_ref_dt, prior_denom=8.0)
        p1p = hist.recency_team_rates(hist.team_p1_picks_log.get(tid, []), dts, team_ref_dt, prior_denom=8.0)
        allp = hist.recency_team_rates(hist.team_all_picks_log.get(tid, []), dts, team_ref_dt, prior_denom=8.0)
        openp = hist.recency_open_pick_rates(tid, team_ref_dt, prior_denom=5.0)
        bag = hist.recency_team_rates(hist.bans_against_log.get(tid, []), dts, team_ref_dt, prior_denom=8.0)
        hab_dec = 5 if is_recent_active else 4
        min_keep_open = 0.005 if is_recent_active else 0.025
        open_dec = 5 if is_recent_active else 3
        team_habits[tid] = {
            "p1_bans": {c: round(v, hab_dec) for c, v in p1b.items() if v >= min_keep},
            "p2_bans": {c: round(v, hab_dec) for c, v in p2b.items() if v >= min_keep},
            "p1_picks": {c: round(v, hab_dec) for c, v in p1p.items() if v >= min_keep},
            "all_picks": {c: round(v, hab_dec) for c, v in allp.items() if v >= min_keep},
            "open_picks": {c: round(v, open_dec) for c, v in openp.items() if v >= min_keep_open},
            "bans_against": {c: round(v, hab_dec) for c, v in bag.items() if v >= min_keep},
        }

    # 3. Export EXACT pre-decayed player affinity & hot maps (smooth 30-day era cap — zero cliff!)
    player_live_affinity: dict[str, dict[str, float]] = {}
    player_live_hot: dict[str, dict[str, float]] = {}
    for pid, phist in hist.player_history.items():
        if not phist:
            continue
        pl_last_dt = max(dt_p for dt_p, _, _ in phist)
        pl_is_recent = (ref_dt - pl_last_dt).days <= 30
        pl_ref_dt = ref_dt if pl_is_recent else min(ref_dt, pl_last_dt + timedelta(days=30))
        min_aff = 0.005 if pl_is_recent else 0.010
        aff_dec = 5 if pl_is_recent else 4
        p_aff, p_hot = hist.player_affinity_single(pid, pl_ref_dt)
        if p_aff:
            player_live_affinity[pid] = {c: round(v, aff_dec) for c, v in p_aff.items() if v >= min_aff}
        if p_hot:
            player_live_hot[pid] = {c: round(v, 4) for c, v in p_hot.items()}

    # 4. Export COMPLETE signed synergy_lifts, counter_lifts, setup_lifts (exact match to Python!)
    # Plus rich display arrays `synergy_pairs` and `lane_counters` for the Counter & 2v2 Explorer!
    synergy_lifts: dict[str, float] = {}
    synergy_pairs: list[dict[str, Any]] = []
    tot_g = max(1, hist.total_games)
    for (c1, c2), dn in hist.duo_games.items():
        if dn < 3:
            continue
        ll_s = hist.synergy_log_lift(c1, c2)
        if ll_s != 0.0:
            synergy_lifts[f"{min(c1, c2)}|{max(c1, c2)}"] = round(ll_s, 4)
        if dn >= 5:
            exp_co = (hist.champ_total_picks[c1] * hist.champ_total_picks[c2]) / (2.0 * tot_g)
            lift = round((dn + 1.0) / (exp_co + 2.0), 3)
            base_c1 = hist.champ_resid_sum[c1] / (hist.champ_total_picks[c1] + 12.0)
            base_c2 = hist.champ_resid_sum[c2] / (hist.champ_total_picks[c2] + 12.0)
            # Unbiased EB-shrunk Delta2 synergy edge (removes Elo AND both champions' independent base strength)
            # Exclude negative anti-synergies (`edge < -0.012`) from positive "Top 2v2 Synergies" display table.
            edge = round((hist.duo_resid_sum[(c1, c2)] - dn * 0.5 * (base_c1 + base_c2)) / (dn + 8.0), 4)
            if (lift >= 1.35 and edge >= -0.012) or edge >= 0.03:
                synergy_pairs.append(
                    {
                        "a": c1,
                        "b": c2,
                        "games": dn,
                        "lift": lift,
                        "elo_edge": edge,
                        "duo_lock_threat": bool(dn >= 7 and lift >= 1.75 and edge >= -0.01),
                    }
                )
    synergy_pairs.sort(key=lambda x: (-int(x["duo_lock_threat"]), -(x["games"] * x["lift"]), x["a"], x["b"]))

    counter_lifts: dict[str, float] = {}
    counter_responses: list[dict[str, Any]] = []
    for (en_c, resp_c), rn in hist.counter_pick_after.items():
        if rn < 3:
            continue
        ll_c = hist.counter_log_lift(en_c, resp_c)
        if ll_c != 0.0:
            counter_lifts[f"{en_c}|{resp_c}"] = round(ll_c, 4)
        if rn >= 5:
            en_tot = max(1, hist.champ_total_picks[en_c])
            resp_tot = max(1, hist.champ_total_picks[resp_c])
            p_base = resp_tot / (2.0 * tot_g)
            lift_c = round((rn + 0.8) / (0.5 * en_tot * p_base + 1.6), 3)
            if lift_c >= 1.35:
                counter_responses.append(
                    {"enemy": en_c, "response": resp_c, "games": rn, "lift": lift_c}
                )
    counter_responses.sort(key=lambda x: x["games"] * x["lift"], reverse=True)

    # 5. Patch-Major Stratified Empirical Setup Ban Tells (ZERO 2025 Zyra era artifacts!)
    setup_lifts: dict[str, float] = {}
    emp_setup_tells: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    g_maj = hist.games_by_major.get(latest_patch_major, 0)
    for (b_c, p_c), bn in hist.ban_then_pick_by_major[latest_patch_major].items():
        if bn < 4:
            continue
        ll_b = hist.setup_ban_log_lift(b_c, p_c, latest_patch_major)
        if ll_b > 0.0:
            setup_lifts[f"{b_c}|{p_c}"] = round(ll_b, 4)
            b_tot = max(1, hist.p1_bans_by_major[latest_patch_major][b_c])
            p_tot = max(1, hist.picks_by_major[latest_patch_major][p_c])
            p_base = p_tot / (2.0 * max(1, g_maj))
            lift_b = round((bn + 0.8) / (b_tot * p_base + 2.0), 3)
            if bn >= 5 and lift_b >= 1.45:
                emp_setup_tells[b_c].append({"pick": p_c, "games": bn, "lift": lift_b})
    empirical_setup_ban_tells: dict[str, list[dict[str, Any]]] = {
        b_c: sorted(items, key=lambda x: x["lift"] * math.log1p(x["games"]), reverse=True)[:4]
        for b_c, items in emp_setup_tells.items()
    }

    # 6. Empirical Same-Role Lane Matchup Counters WITH Unbiased EB-Shrunk Delta2 + Raw WR Guard!
    lane_counters: list[dict[str, Any]] = []
    seen_matchups: set[tuple[str, str, str]] = set()
    for (rl, c1, c2), mn in hist.lane_matchup_games.items():
        if mn < 4:
            continue
        canon = (rl, min(c1, c2), max(c1, c2))
        if canon in seen_matchups:
            continue
        seen_matchups.add(canon)
        base_c1 = hist.champ_resid_sum[c1] / (hist.champ_total_picks[c1] + 12.0)
        base_c2 = hist.champ_resid_sum[c2] / (hist.champ_total_picks[c2] + 12.0)
        # Unbiased EB-shrunk Delta2: shrinks excess over expected baseline cleanly toward 0 (zero sign inversion!)
        edge_c1 = round(
            (hist.lane_matchup_resid[(rl, c1, c2)] - mn * (base_c1 - base_c2)) / (mn + 6.0),
            4,
        )
        gn = hist.lane_matchup_gd14_n[(rl, c1, c2)]
        gd14_c1 = int(round(hist.lane_matchup_gd14_sum[(rl, c1, c2)] / gn)) if gn >= 3 else None
        wr_c1 = hist.lane_matchup_wins[(rl, c1, c2)] / mn
        if edge_c1 >= 0:
            win_c, lose_c, edge_v, gd_v, raw_wr = c1, c2, edge_c1, gd14_c1, wr_c1
        else:
            win_c, lose_c = c2, c1
            edge_v = round(-edge_c1, 4)
            gd_v = -gd14_c1 if gd14_c1 is not None else None
            raw_wr = 1.0 - wr_c1

        # Pro-coach counter sanity gates:
        # 1. Never recommend a losing-WR champion (<45% raw WR in the matchup) as a counter!
        # 2. If a champion concedes heavy lane gold (<= -150g @14), only classify as a genuine
        #    scaling counter when Elo-adjusted edge >= +3.5pp AND raw WR >= 50% (e.g. Gwen vs Jayce).
        if raw_wr < 0.45:
            continue
        if gd_v is not None and gd_v <= -150 and (edge_v < 0.035 or raw_wr < 0.50):
            continue
        has_signal = (
            edge_v >= 0.025
            or (mn >= 7 and edge_v >= 0.015)
            or (gd_v is not None and gd_v >= 300 and edge_v >= 0.0)
        )
        if has_signal:
            lane_counters.append(
                {
                    "role": rl,
                    "champ": win_c,
                    "vs": lose_c,
                    "games": mn,
                    "elo_edge": edge_v,
                    "avg_gd14": gd_v,
                }
            )
    lane_counters.sort(
        key=lambda x: (
            (x["games"] / (x["games"] + 8.0))
            * (x["elo_edge"] * 100.0 + max(-250.0, min(500.0, float(x["avg_gd14"] or 0))) / 80.0)
        ),
        reverse=True,
    )

    # 7. Generate Golden Parity Test Vectors (Python exact scores vs TypeScript live engine!)
    parity_vectors: list[dict[str, Any]] = []
    # Pick the latest clean 20-action Tier-1 2026 game as the live-parity anchor
    anchor_game = next(
        (
            g
            for g in reversed(games)
            if g["started_at"] >= "2026-01-01"
            and len(g.get("draft_actions") or ()) == 20
            and (team_tiers or {}).get(g["team1_id"], "tier1") == "tier1"
            and (team_tiers or {}).get(g["team2_id"], "tier1") == "tier1"
        ),
        None,
    )
    if anchor_game:
        t1_a, t2_a = anchor_game["team1_id"], anchor_game["team2_id"]
        pids1 = [r["player_id"] for r in anchor_game["roster"] if r["team_id"] == t1_a]
        pids2 = [r["player_id"] for r in anchor_game["roster"] if r["team_id"] == t2_a]
        # Construct 5 comprehensive parity checkpoints exercising ALL scoring terms:
        # seq 1 (FP Ban1), seq 2 (SP Ban1 + repeat), seq 7 (FP1 Pick),
        # seq 13 (Phase-2 Ban + duo block + repeat), seq 18 (Late FP4 Pick + syn/ctr/comp/setup)
        rp_export = {cn: cm["role_probs"] for cn, cm in champ_metrics.items()}
        mp_export = {cn: cm["patch_pick_rate"] for cn, cm in champ_metrics.items()}
        mb_export = {cn: cm["patch_ban_rate"] for cn, cm in champ_metrics.items()}
        mpr_export = {cn: cm["patch_presence"] for cn, cm in champ_metrics.items()}
        mfp1_export = {cn: cm["patch_fp1_rate"] for cn, cm in champ_metrics.items()}

        sample_configs = [
            ("ban", 1, [], [], [], [], [], [], 1),
            ("ban", 2, [], [], ["Cassiopeia"], [], ["Orianna"], [], 1),
            ("pick", 7, [], [], ["Cassiopeia", "Vi", "Nocturne"], ["Orianna", "Azir", "Gnar"], [], ["Rumble"], 1),
            ("ban", 13, ["Renekton", "Xin Zhao", "Taliyah"], ["Gnar", "Sejuani", "Viktor"], ["Cassiopeia", "Vi", "Nocturne"], ["Orianna", "Azir", "Kalista"], ["Rumble"], [], 4),
            ("pick", 18, ["Renekton", "Xin Zhao", "Ezreal"], ["Gnar", "Sejuani", "Orianna", "Varus"], ["Cassiopeia", "Vi", "Nocturne", "Nautilus"], ["Azir", "Kalista", "Rumble", "Rell"], [], ["Poppy"], 4),
        ]
        for act_t, sq, opks, epks, obns, ebns, pbns, pbns_opp, gn_s in sample_configs:
            used_s = set(opks + epks + obns + ebns)
            avail_s = [c for c in champ_metrics if c not in used_s]
            raw_sc = hist.score_candidates_raw(
                mode="draftedge_full",
                action_type=act_t,
                seq_num=sq,
                acting_team_id=t1_a,
                opp_team_id=t2_a,
                acting_pids=pids1,
                opp_pids=pids2,
                available_champs=avail_s,
                our_picks_so_far=opks,
                opp_picks_so_far=epks,
                our_bans_so_far=obns,
                prior_series_bans_by_acting=set(pbns),
                prior_series_bans_by_opp=set(pbns_opp),
                game_dt=ref_dt,
                patch_major=latest_patch_major,
                role_probs=rp_export,
                meta_pick=mp_export,
                meta_ban=mb_export,
                meta_pres=mpr_export,
                meta_fp1=mfp1_export,
                policy_weights=prod_policy_weights,
                residual_gbdt=prod_policy_gbdt,
                game_number=gn_s,
            )
            probs_s = _softmax(raw_sc, temp=float(prod_policy_weights.get("policy_temperature", 1.0)))
            top8 = sorted(raw_sc.items(), key=lambda x: x[1], reverse=True)[:8]
            parity_vectors.append(
                {
                    "action_type": act_t,
                    "seq_num": sq,
                    "game_number": gn_s,
                    "acting_team_id": t1_a,
                    "opp_team_id": t2_a,
                    "acting_pids": pids1,
                    "opp_pids": pids2,
                    "our_picks": opks,
                    "opp_picks": epks,
                    "our_bans": obns,
                    "opp_bans": ebns,
                    "prior_series_bans": pbns,
                    "prior_series_bans_opp": pbns_opp,
                    "top8_expected": [
                        {"champion": c, "raw_score": round(sc, 5), "prob": round(probs_s[c], 5)}
                        for c, sc in top8
                    ],
                }
            )

    return {
        "champions": champ_metrics,
        "team_habits": team_habits,
        "player_live_affinity": player_live_affinity,
        "player_live_hot": player_live_hot,
        "synergy_lifts": synergy_lifts,
        "counter_lifts": counter_lifts,
        "setup_lifts": setup_lifts,
        "synergy_pairs": synergy_pairs[:380],
        "counter_responses": counter_responses[:400],
        "lane_counters": lane_counters[:550],
        "empirical_setup_ban_tells": empirical_setup_ban_tells,
        "parity_vectors": parity_vectors,
    }


def run_models_and_walkforward_backtest(
    games: list[dict[str, Any]],
    all_champions: list[str],
    eval_start_date: str = "2026-01-01",
    val_2025_start_date: str = "2025-07-01",
    team_tiers: Optional[dict] = None,
    tier1_meta_override: Optional[dict] = None,
    causal_trace_series_ids: Union[set, tuple, None] = None,
) -> dict[str, Any]:
    """
    Execute strict chronological online pass over `games`, recording:
      1. 2025-H2 Pre-2026 Walk-Forward Validation + 2026 Strict Holdout Backtest
      2. Strictly Symmetric Non-Negative Elo-Deconfounded Draft Win-Impact Model (ZERO negative weights!)
      3. Exportable Bit-for-Bit Backtest === Live Parity tables + Golden Parity Vectors!
      4. Optional strictly causal per-turn Top-5 replay traces for showcase series (zero future leakage!).
    """
    hist = OnlineDraftHistory(all_champions, team_tiers=team_tiers)
    all_champ_set = set(all_champions)
    trace_sids = set(causal_trace_series_ids or ())
    causal_replay_traces: dict[str, list[dict[str, Any]]] = {}
    series_burned: dict[str, set[str]] = collections.defaultdict(set)
    series_prior_bans: dict[str, dict[str, set[str]]] = collections.defaultdict(
        lambda: collections.defaultdict(set)
    )
    series_ban_last_game: dict[str, dict[str, dict[str, int]]] = collections.defaultdict(
        lambda: collections.defaultdict(dict)
    )

    policies = (
        "patch_meta_only",
        "patch_meta_fitted",
        "patch_meta_open_role",
        "team_habit_only",
        "draftedge_full",
    )
    bt_records_2025_h2: dict[str, list[dict[str, Any]]] = {pol: [] for pol in policies}
    bt_records_2026: dict[str, list[dict[str, Any]]] = {pol: [] for pol in policies}
    ban_rerank_2025_h2: list[dict[str, Any]] = []
    ban_rerank_2026: list[dict[str, Any]] = []

    # Fair non-strawman baseline feature subsets (strictly fitted on past splits only!)
    patch_meta_feats_base = {
        "pick_meta_pick_lin_w",
        "pick_meta_pick_log_w",
        "pick_meta_pres_lin_w",
        "pick_meta_pres_log_w",
        "pick_fp1_meta_log_w",
        "pick_early_fp1_log_w",
        "ban1_meta_ban_lin_w",
        "ban1_meta_ban_log_w",
        "ban1_meta_pres_lin_w",
        "ban1_meta_pres_log_w",
        "ban1_sp_fp1_op_w",
        "ban1_sp_fp1_log_w",
        "ban2_meta_pick_lin_w",
        "ban2_meta_pick_log_w",
        "ban2_meta_ban_lin_w",
        "ban2_meta_ban_log_w",
        "ban2_meta_pres_log_w",
    }
    patch_meta_feats = set(patch_meta_feats_base)
    for _pf in patch_meta_feats_base:
        if _pf.startswith("pick_"):
            patch_meta_feats.add(_pf.replace("pick_", "pick1_", 1))
            patch_meta_feats.add(_pf.replace("pick_", "pick2_", 1))
    patch_meta_open_role_feats = patch_meta_feats | {
        "pick_role_log_w",
        "pick1_role_log_w",
        "pick2_role_log_w",
        "ban2_role_log_w",
    }

    # Strictly causal 3-stage FISTA Softmax L2 fitting pools (V4.3 Phase-Split Pick1/Pick2 + Ban1/Ban2, zero future leakage!)
    fit_pool_pre_val: dict[str, list[tuple[np.ndarray, int]]] = {"pick1": [], "pick2": [], "ban1": [], "ban2": []}
    fit_pool_val_h2: dict[str, list[tuple[np.ndarray, int]]] = {"pick1": [], "pick2": [], "ban1": [], "ban2": []}
    fit_pool_2026: dict[str, list[tuple[np.ndarray, int]]] = {"pick1": [], "pick2": [], "ban1": [], "ban2": []}
    weights_val_2025: Optional[dict] = None
    weights_holdout_2026: Optional[dict] = None
    weights_meta_fit_2025: Optional[dict] = None
    weights_meta_fit_2026: Optional[dict] = None
    weights_meta_role_2025: Optional[dict] = None
    weights_meta_role_2026: Optional[dict] = None
    gbdt_holdout_2026: Optional[dict] = None
    gbdt_best_n: dict[str, int] = {"pick1": 0, "pick2": 0, "ban1": 0, "ban2": 0}
    gbdt_val_summary: dict[str, Any] = {}
    v42_linear_2026_recs: list[dict[str, Any]] = []

    def _fit_v4_gbdt_bundle(
        train_pools: list[dict[str, list[tuple[np.ndarray, int]]]],
        val_pool: Optional[dict],
        w_dict: dict[str, float],
        *,
        fixed_n: Optional[dict] = None,
        max_trees: int = 40,
        lr: float = 0.08,
        top_k: int = 40,
    ) -> tuple[dict[str, Any], dict[str, int], dict[str, Any]]:
        out: dict[str, Any] = {"lr": lr, "top_k": top_k}
        chosen_n: dict[str, int] = {}
        summary: dict[str, Any] = {}
        b_specs = (
            ("pick1", PICK1_V4_FEATURES),
            ("pick2", PICK2_V4_FEATURES),
            ("ban1", BAN1_V4_FEATURES),
            ("ban2", BAN2_V4_FEATURES),
        )

        gbdt_tasks = []
        for bkey, fnames in b_specs:
            comb: list[tuple[np.ndarray, int]] = []
            for pool_d in train_pools:
                comb.extend(pool_d[bkey])
            target_n = fixed_n[bkey] if fixed_n is not None else max_trees
            w_init = np.asarray([float(w_dict.get(fn_k, 0.0)) for fn_k in fnames], dtype=np.float64)
            v_rows = val_pool[bkey] if (val_pool is not None and fixed_n is None) else None
            gbdt_tasks.append((bkey, comb, v_rows, w_init, target_n, lr, top_k))

        with ThreadPoolExecutor(max_workers=4) as ex_g:
            gbdt_res = list(ex_g.map(_fit_one_gbdt_bucket_worker, gbdt_tasks))
        for bkey, trees_b, bn, summ in gbdt_res:
            out[bkey] = trees_b
            chosen_n[bkey] = bn
            if summ is not None:
                summary[bkey] = summ
        return out, chosen_n, summary

    def _pack_pools_once(
        pools: list[dict[str, list[tuple[np.ndarray, int]]]],
    ) -> dict[str, tuple[Any, Any, Any, int, int, int]]:
        packed_map: dict[str, tuple[Any, Any, Any, int, int, int]] = {}
        for bkey in ("pick1", "pick2", "ban1", "ban2"):
            comb: list[tuple[np.ndarray, int]] = []
            for pool_d in pools:
                comb.extend(pool_d[bkey])
            if len(comb) >= 120:
                packed_map[bkey] = _pack_fista_batch(comb)
        return packed_map

    def _fit_v4_policy_dict(
        pools: list[dict[str, list[tuple[np.ndarray, int]]]],
        l2_val: float = 6.0,
        allowed_feats: Optional[set] = None,
        packed_cache: Optional[dict] = None,
    ) -> dict[str, float]:
        merged = dict(POLICY_WEIGHTS) if allowed_feats is None else {k: 0.0 for k in POLICY_WEIGHTS}
        merged["policy_temperature"] = 1.0
        bucket_spec = (
            ("pick1", PICK1_V4_FEATURES),
            ("pick2", PICK2_V4_FEATURES),
            ("ban1", BAN1_V4_FEATURES),
            ("ban2", BAN2_V4_FEATURES),
        )
        def _fit_one_fista(spec: tuple[str, tuple[str, ...]]) -> tuple[tuple[str, ...], Optional[np.ndarray]]:
            bkey, fnames = spec
            km = (
                np.asarray([1.0 if fn_k in allowed_feats else 0.0 for fn_k in fnames], dtype=np.float64)
                if allowed_feats is not None
                else None
            )
            if packed_cache is not None and bkey in packed_cache:
                return fnames, _fit_softmax_nonneg_fista_packed(
                    packed_cache[bkey], l2_reg=l2_val, steps=180, keep_mask=km
                )
            comb: list[tuple[np.ndarray, int]] = []
            for pool_d in pools:
                comb.extend(pool_d[bkey])
            if len(comb) < 120:
                return fnames, None
            return fnames, _fit_softmax_nonneg_fista(comb, l2_reg=l2_val, steps=180, keep_mask=km)

        with ThreadPoolExecutor(max_workers=4) as ex_f:
            for fnames, w_fit in ex_f.map(_fit_one_fista, bucket_spec):
                if w_fit is None:
                    continue
                for fn_item, wv_item in zip(fnames, w_fit):
                    if allowed_feats is None or fn_item in allowed_feats:
                        merged[fn_item] = round(max(0.0, float(wv_item)), 4)
        # Keep legacy pick_* keys populated as average of fitted pick1_/pick2_ for graceful backwards compatibility
        for pfn in PICK_V4_FEATURES:
            k1 = pfn.replace("pick_", "pick1_", 1)
            k2 = pfn.replace("pick_", "pick2_", 1)
            if allowed_feats is None or pfn in allowed_feats:
                merged[pfn] = round(0.5 * (merged.get(k1, 0.0) + merged.get(k2, 0.0)), 4)
        return merged

    # Symmetrized 15-feature matrix (NO intercept col! intercept = 0.0 guaranteed!)
    # Columns match OUTCOME_FEATURE_NAMES (Base-9 + 6 strictly 2025-H2 selected causal features).
    x_train_rows: list[list[float]] = []
    y_train_rows: list[float] = []
    series_train_rows: list[str] = []
    x_train_h1_rows: list[list[float]] = []
    y_train_h1_rows: list[float] = []
    x_val_h2_rows: list[list[float]] = []
    y_val_h2_rows: list[float] = []
    x_test_rows: list[list[float]] = []
    y_test_rows: list[float] = []
    series_test_rows: list[str] = []
    tier1_test_flags: list[bool] = []
    team_recent_results: dict[str, list[float]] = collections.defaultdict(list)
    tiers_map = team_tiers or {}
    player_elo: dict[str, float] = {}

    def _get_player_elo(pid: str, tid: str) -> float:
        if pid not in player_elo:
            player_elo[pid] = 1380.0 if tiers_map.get(tid) == "tier2" else 1500.0
        return player_elo[pid]

    whr_past_games: list[tuple[Any, str, str, float, float, float]] = []
    whr_sid_buffer: list[tuple[Any, str, str, float, float, float]] = []
    whr_last_sid = ""
    whr_cached_day = ""
    whr_team_cur: dict[str, float] = {}
    srs_gd14_cur: dict[str, float] = {}

    t_m0 = time.perf_counter()
    t_gbdt_loop = 0.0
    gbdt_holdout_compiled: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}
    for g in games:
        sid = g["series_id"]
        gnum = g["game_number"]
        if gnum == 1:
            series_burned[sid] = set()
            series_prior_bans[sid] = collections.defaultdict(set)
            series_ban_last_game[sid] = collections.defaultdict(dict)
        burned_prior = set(series_burned[sid])
        prior_bans_snap = {k_t: set(v_b) for k_t, v_b in series_prior_bans[sid].items()}
        prior_ban_recency_snap = {
            k_t: {ch_b: round(1.0 / max(1, gnum - lg_b), 4) for ch_b, lg_b in v_map.items()}
            for k_t, v_map in series_ban_last_game[sid].items()
        }

        is_2026_eval = g["started_at"] >= eval_start_date
        is_2025_val = (val_2025_start_date <= g["started_at"] < eval_start_date)
        is_2025_h1_train = (not is_2025_val) and (not is_2026_eval) and hist.total_games >= 80
        da = g.get("draft_actions", ())
        t1, t2 = g["team1_id"], g["team2_id"]
        dt = parse_iso_utc(g["started_at"])
        patch_major = parse_patch_tuple(g.get("patch", ""))[0] or 15
        day_key = g["started_at"][:10]
        if sid != whr_last_sid and whr_sid_buffer:
            whr_past_games.extend(whr_sid_buffer)
            whr_sid_buffer.clear()
        whr_last_sid = sid
        if day_key != whr_cached_day and len(whr_past_games) >= 40:
            whr_team_cur, srs_gd14_cur = _solve_causal_team_whr_and_srs(
                whr_past_games, dt, team_tiers=tiers_map, half_life_days=270.0, l2_whr=4.0, l2_srs=8.0
            )
            whr_cached_day = day_key

        # Fit strictly causal split weights the moment we cross each temporal boundary!
        if is_2025_val and weights_val_2025 is None:
            t_g0 = time.perf_counter()
            packed_h1 = _pack_pools_once([fit_pool_pre_val])
            weights_val_2025 = _fit_v4_policy_dict([fit_pool_pre_val], l2_val=6.0, packed_cache=packed_h1)
            weights_meta_fit_2025 = _fit_v4_policy_dict(
                [fit_pool_pre_val], l2_val=6.0, allowed_feats=patch_meta_feats, packed_cache=packed_h1
            )
            weights_meta_role_2025 = _fit_v4_policy_dict(
                [fit_pool_pre_val], l2_val=6.0, allowed_feats=patch_meta_open_role_feats, packed_cache=packed_h1
            )
            t_gbdt_loop += time.perf_counter() - t_g0
        if is_2026_eval and weights_holdout_2026 is None:
            t_g0 = time.perf_counter()
            packed_pre26 = _pack_pools_once([fit_pool_pre_val, fit_pool_val_h2])
            weights_holdout_2026 = _fit_v4_policy_dict(
                [fit_pool_pre_val, fit_pool_val_h2], l2_val=6.0, packed_cache=packed_pre26
            )
            weights_meta_fit_2026 = _fit_v4_policy_dict(
                [fit_pool_pre_val, fit_pool_val_h2], l2_val=6.0, allowed_feats=patch_meta_feats, packed_cache=packed_pre26
            )
            weights_meta_role_2026 = _fit_v4_policy_dict(
                [fit_pool_pre_val, fit_pool_val_h2], l2_val=6.0, allowed_feats=patch_meta_open_role_feats, packed_cache=packed_pre26
            )
            # Strictly causal Stage-2 Residual GBDT: select tree count ONLY on out-of-sample 2025-H2!
            if weights_val_2025 is not None:
                gbdt_h1_for_h2, gbdt_best_n, gbdt_val_summary = _fit_v4_gbdt_bundle(
                    [fit_pool_pre_val],
                    fit_pool_val_h2,
                    weights_val_2025,
                    max_trees=56,
                    lr=0.08,
                    top_k=40,
                )
                gbdt_holdout_2026, _, _ = _fit_v4_gbdt_bundle(
                    [fit_pool_pre_val, fit_pool_val_h2],
                    None,
                    weights_holdout_2026,
                    fixed_n=gbdt_best_n,
                    lr=0.08,
                    top_k=40,
                )
                causal_temp_2026 = _fit_temperature_scale(
                    fit_pool_val_h2, weights_val_2025, val_gbdt=gbdt_h1_for_h2
                )
            else:
                gbdt_holdout_2026 = {"lr": 0.08, "top_k": 40, "pick1": [], "pick2": [], "ban1": [], "ban2": []}
                causal_temp_2026 = 1.0
            weights_holdout_2026["policy_temperature"] = causal_temp_2026
            gbdt_holdout_compiled = {
                bk: _compile_depth3_trees(gbdt_holdout_2026[bk])
                for bk in ("pick1", "pick2", "ban1", "ban2")
                if gbdt_holdout_2026.get(bk)
            }
            t_gbdt_loop += time.perf_counter() - t_g0

        pids_by_team: dict[str, list[str]] = {t1: [], t2: []}
        champs_by_team: dict[str, list[str]] = {t1: [], t2: []}
        roles_by_team: dict[str, dict[str, str]] = {t1: {}, t2: {}}
        for r in g.get("roster", ()):
            if r["team_id"] in pids_by_team:
                pids_by_team[r["team_id"]].append(r["player_id"])
                champs_by_team[r["team_id"]].append(r["character_name"])
                if r.get("role") in ROLES:
                    roles_by_team[r["team_id"]][r["role"]] = r["character_name"]

        # 1. Collect causal training features AND evaluate Next-Action Prediction BEFORE updating history
        if (
            (is_2025_h1_train or is_2025_val or is_2026_eval)
            and len(da) == 20
            and len(pids_by_team[t1]) == 5
            and len(pids_by_team[t2]) == 5
        ):
            target_bucket = bt_records_2026 if is_2026_eval else bt_records_2025_h2
            rerank_bucket = ban_rerank_2026 if is_2026_eval else ban_rerank_2025_h2
            active_w = (
                weights_holdout_2026
                if is_2026_eval
                else (weights_val_2025 if is_2025_val else POLICY_WEIGHTS)
            )
            role_probs = hist.current_role_probs()
            meta_pick, meta_ban, meta_pres, meta_fp1 = hist.patch_meta_scores(g.get("patch", ""))
            used_in_game: set[str] = set()
            picks_so_far: dict[str, list[str]] = {t1: [], t2: []}
            bans_so_far: dict[str, list[str]] = {t1: [], t2: []}

            for step in da:
                true_ch = step["character_name"]
                act_tid = step["team_id"]
                act_type = step["type"]
                seq_num = step["seq"]
                if not true_ch or true_ch not in all_champ_set or act_tid not in (t1, t2):
                    continue
                opp_tid = t2 if act_tid == t1 else t1

                unavailable = used_in_game | burned_prior
                avail = [c for c in hist.all_champions if c not in unavailable]
                if true_ch not in avail:
                    avail.append(true_ch)
                y_idx = avail.index(true_ch)
                bkey = ("pick1" if seq_num <= 12 else "pick2") if act_type == "pick" else ("ban1" if seq_num <= 6 else "ban2")

                f_mat, f_names, opp_aff_step = hist.extract_v4_feature_matrix(
                    action_type=act_type,
                    seq_num=seq_num,
                    acting_team_id=act_tid,
                    opp_team_id=opp_tid,
                    acting_pids=pids_by_team[act_tid],
                    opp_pids=pids_by_team[opp_tid],
                    available_champs=avail,
                    our_picks_so_far=picks_so_far[act_tid],
                    opp_picks_so_far=picks_so_far[opp_tid],
                    our_bans_so_far=bans_so_far[act_tid],
                    prior_series_bans_by_acting=prior_bans_snap.get(act_tid, set()),
                    prior_series_bans_by_opp=prior_bans_snap.get(opp_tid, set()),
                    prior_series_ban_recency_by_acting=prior_ban_recency_snap.get(act_tid, {}),
                    game_dt=dt,
                    patch_major=patch_major,
                    role_probs=role_probs,
                    meta_pick=meta_pick,
                    meta_ban=meta_ban,
                    meta_pres=meta_pres,
                    meta_fp1=meta_fp1,
                    game_number=gnum,
                )

                if is_2025_h1_train:
                    fit_pool_pre_val[bkey].append((f_mat, y_idx))
                elif is_2025_val:
                    fit_pool_val_h2[bkey].append((f_mat, y_idx))
                elif is_2026_eval:
                    fit_pool_2026[bkey].append((f_mat, y_idx))

                if is_2025_val or is_2026_eval:
                    f_mat_f64_shared: Any = f_mat.astype(np.float64)
                    for pol in policies:
                        probs: Optional[dict] = None
                        ranked: Optional[list] = None
                        if pol in ("draftedge_full", "patch_meta_fitted", "patch_meta_open_role"):
                            if pol == "draftedge_full":
                                pol_w = active_w or POLICY_WEIGHTS
                            elif pol == "patch_meta_fitted":
                                pol_w = (weights_meta_fit_2026 if is_2026_eval else weights_meta_fit_2025) or POLICY_WEIGHTS
                            else:
                                pol_w = (weights_meta_role_2026 if is_2026_eval else weights_meta_role_2025) or POLICY_WEIGHTS
                            w_vec: Any = np.asarray(
                                [float(pol_w.get(fn_k, 0.0)) for fn_k in f_names],
                                dtype=np.float64,
                            )
                            logits_v4: Any = f_mat_f64_shared @ w_vec
                            step_temp = max(1e-6, float(pol_w.get("policy_temperature", 1.0)))
                            if pol == "draftedge_full" and is_2026_eval:
                                # Fast NumPy linear-only V4.5 FISTA ablation (bit-for-bit identical to dict softmax!)
                                sc_lin: Any = logits_v4 / step_temp
                                ex_lin: Any = np.exp(sc_lin - float(np.max(sc_lin)))
                                pr_lin: Any = ex_lin / float(np.sum(ex_lin))
                                ord_lin: Any = np.argsort(-pr_lin, kind="mergesort")
                                top5_lin = ord_lin[:5]
                                v42_linear_2026_recs.append(
                                    {
                                        "top1": 1.0 if int(ord_lin[0]) == y_idx else 0.0,
                                        "top3": 1.0 if (y_idx in ord_lin[:3]) else 0.0,
                                        "top5": 1.0 if (y_idx in top5_lin) else 0.0,
                                        "p_top1": float(pr_lin[ord_lin[0]]) if len(ord_lin) else 0.0,
                                        "p_top5": min(1.0, float(np.sum(pr_lin[top5_lin]))),
                                        "logloss": -math.log(max(1e-6, float(pr_lin[y_idx]))),
                                        "type": act_type,
                                        "is_g3_plus": gnum >= 3,
                                    }
                                )
                                comp_b = gbdt_holdout_compiled.get(bkey)
                                if comp_b is not None:
                                    gb_lr = float((gbdt_holdout_2026 or {}).get("lr", 0.08))
                                    gb_topk = int((gbdt_holdout_2026 or {}).get("top_k", 40))
                                    logits_eff: Any = _apply_compiled_residual_gbdt(
                                        f_mat_f64_shared, logits_v4, comp_b, gb_lr, gb_topk
                                    )
                                else:
                                    logits_eff = logits_v4
                            else:
                                logits_eff = logits_v4

                            sc_eff: Any = logits_eff / step_temp
                            ex_eff: Any = np.exp(sc_eff - float(np.max(sc_eff)))
                            pr_eff: Any = ex_eff / float(np.sum(ex_eff))
                            ord_eff: Any = np.argsort(-pr_eff, kind="mergesort")
                            top5_idx = ord_eff[:5]
                            top1 = int(ord_eff[0]) == y_idx
                            top3 = bool(y_idx in ord_eff[:3])
                            top5 = bool(y_idx in top5_idx)
                            p_true = max(1e-6, float(pr_eff[y_idx]))
                            p_top1 = float(pr_eff[ord_eff[0]]) if len(ord_eff) else 0.0
                            p_top5 = min(1.0, float(np.sum(pr_eff[top5_idx])))
                            if pol == "draftedge_full" and (act_type == "ban" or sid in trace_sids):
                                probs = {avail[ci]: float(pr_eff[ci]) for ci in range(len(avail))}
                                ranked = [(avail[int(oi)], float(pr_eff[int(oi)])) for oi in ord_eff]
                        else:
                            probs = hist.score_candidates_for_step(
                                mode=pol,
                                action_type=act_type,
                                seq_num=seq_num,
                                acting_team_id=act_tid,
                                opp_team_id=opp_tid,
                                acting_pids=pids_by_team[act_tid],
                                opp_pids=pids_by_team[opp_tid],
                                available_champs=avail,
                                our_picks_so_far=picks_so_far[act_tid],
                                opp_picks_so_far=picks_so_far[opp_tid],
                                our_bans_so_far=bans_so_far[act_tid],
                                prior_series_bans_by_acting=prior_bans_snap.get(act_tid, set()),
                                prior_series_bans_by_opp=prior_bans_snap.get(opp_tid, set()),
                                game_dt=dt,
                                patch_major=patch_major,
                                role_probs=role_probs,
                                meta_pick=meta_pick,
                                meta_ban=meta_ban,
                                meta_pres=meta_pres,
                                meta_fp1=meta_fp1,
                            )
                            ranked = sorted(probs.items(), key=lambda x: x[1], reverse=True)
                            top1 = ranked[0][0] == true_ch
                            top3 = any(c == true_ch for c, _ in ranked[:3])
                            top5 = any(c == true_ch for c, _ in ranked[:5])
                            p_true = max(1e-6, probs.get(true_ch, 1e-6))
                            p_top1 = float(ranked[0][1]) if ranked else 0.0
                            p_top5 = min(1.0, sum(float(pr_k) for _, pr_k in ranked[:5]))
                        target_bucket[pol].append(
                            {
                                "top1": 1.0 if top1 else 0.0,
                                "top3": 1.0 if top3 else 0.0,
                                "top5": 1.0 if top5 else 0.0,
                                "p_top1": p_top1,
                                "p_top5": p_top5,
                                "logloss": -math.log(p_true),
                                "type": act_type,
                                "is_g3_plus": gnum >= 3,
                            }
                        )
                        if pol == "draftedge_full":
                            assert probs is not None or act_type != "ban"
                            if act_type == "ban" and probs is not None:
                                # Apple-to-apple Ban-Sheet Rerank benchmark:
                                # Pre-match static ban sheet = Patch Ban Meta + Opponent Comfort (no live turn/role/synergy/repeat reranking)
                                sheet_scores = {
                                    c_av: 2.5 * meta_ban.get(c_av, 0.0)
                                    + 1.5 * meta_pres.get(c_av, 0.0)
                                    + 3.5 * opp_aff_step.get(c_av, 0.0)
                                    for c_av in avail
                                }
                                sheet_ranked = [
                                    c_av for c_av, _ in sorted(sheet_scores.items(), key=lambda kv: kv[1], reverse=True)
                                ]
                                top12_sheet = sheet_ranked[:12]
                                in_top12 = true_ch in top12_sheet
                                sheet_t3_in12 = true_ch in top12_sheet[:3]
                                sheet_t5_in12 = true_ch in top12_sheet[:5]
                                v4_in12 = sorted(top12_sheet, key=lambda c_av: probs.get(c_av, 0.0), reverse=True)
                                v4_t3_in12 = true_ch in v4_in12[:3]
                                v4_t5_in12 = true_ch in v4_in12[:5]
                                rerank_bucket.append(
                                    {
                                        "phase": 1 if seq_num <= 6 else 2,
                                        "sheet_all_t5": 1.0 if (true_ch in sheet_ranked[:5]) else 0.0,
                                        "v4_all_t5": 1.0 if top5 else 0.0,
                                        "in_top12": in_top12,
                                        "sheet_in12_t3": 1.0 if sheet_t3_in12 else 0.0,
                                        "v4_in12_t3": 1.0 if v4_t3_in12 else 0.0,
                                        "sheet_in12_t5": 1.0 if sheet_t5_in12 else 0.0,
                                        "v4_in12_t5": 1.0 if v4_t5_in12 else 0.0,
                                    }
                                )
                            if sid in trace_sids and ranked is not None:
                                actual_rank = next(
                                    (idx_r + 1 for idx_r, (ch_r, _) in enumerate(ranked) if ch_r == true_ch),
                                    len(ranked),
                                )
                                causal_replay_traces.setdefault(g["game_id"], []).append(
                                    [
                                        seq_num,
                                        actual_rank,
                                        round(p_true, 4),
                                        [[ch_r, round(pr_r, 4)] for ch_r, pr_r in ranked[:5]],
                                    ]
                                )

                used_in_game.add(true_ch)
                if act_type == "pick":
                    picks_so_far[act_tid].append(true_ch)
                elif act_type == "ban":
                    bans_so_far[act_tid].append(true_ch)

        # 2. Extract Pre-Game Elo-Deconfounded Draft Win-Impact Feature Row (strictly causal!)
        if len(champs_by_team[t1]) == 5 and len(champs_by_team[t2]) == 5 and hist.total_games >= 40:
            elo_diff = (hist.get_elo(t1) - hist.get_elo(t2)) / 400.0
            is_blue = 1.0 if g["team1_side"] == "blue" else -1.0
            is_fp = 1.0 if g["first_pick_team_id"] == t1 else -1.0

            def team_draft_features(
                rtid: str, opp_rtid: str
            ) -> tuple[float, float, float, float, float, float, float, float]:
                c_sum = 0.0
                stress_pen = 0.0
                for r in g["roster"]:
                    if r["team_id"] != rtid:
                        continue
                    pid = r["player_id"]
                    cn = r["character_name"]
                    phist = hist.player_history.get(pid, ())
                    cg = sum(1 for _, c_h, _ in phist if c_h == cn)
                    cw = sum(1 for _, c_h, w_h in phist if c_h == cn and w_h)
                    c_wr = (cw + 2.5) / (cg + 5.0) - 0.50
                    fam = min(1.0, cg / 5.0) * 0.12
                    c_sum += c_wr + fam
                    if burned_prior and phist:
                        top3_c = [c_top for c_top, _ in Counter(c_h for _, c_h, _ in phist).most_common(3)]
                        burned_top3 = sum(1 for c_top in top3_c if c_top in burned_prior)
                        if cg == 0 and burned_top3 >= 2:
                            stress_pen += 0.12 * burned_top3

                syn_sum = 0.0
                cl = sorted(set(champs_by_team[rtid]))
                for i in range(len(cl)):
                    for j in range(i + 1, len(cl)):
                        pk = (cl[i], cl[j])
                        dn = hist.duo_games[pk]
                        if dn >= 2:
                            base_i = hist.champ_resid_sum[cl[i]] / (hist.champ_total_picks[cl[i]] + 12.0)
                            base_j = hist.champ_resid_sum[cl[j]] / (hist.champ_total_picks[cl[j]] + 12.0)
                            # Unbiased EB-shrunk Delta2 synergy (shrinks excess over baseline toward 0)
                            syn_sum += (hist.duo_resid_sum[pk] - dn * 0.5 * (base_i + base_j)) / (dn + 8.0)

                ctr_sum = 0.0
                gd14_sum = 0.0
                for rl in ROLES:
                    ca = roles_by_team[rtid].get(rl)
                    cb = roles_by_team[opp_rtid].get(rl)
                    if ca and cb:
                        mn = hist.lane_matchup_games[(rl, ca, cb)]
                        if mn >= 2:
                            base_a = hist.champ_resid_sum[ca] / (hist.champ_total_picks[ca] + 12.0)
                            base_b = hist.champ_resid_sum[cb] / (hist.champ_total_picks[cb] + 12.0)
                            # Unbiased EB-shrunk LoLalytics Delta2 counter: strictly antisymmetric delta2(A,B) == -delta2(B,A)
                            ctr_sum += (hist.lane_matchup_resid[(rl, ca, cb)] - mn * (base_a - base_b)) / (mn + 6.0)
                        gn = hist.lane_matchup_gd14_n[(rl, ca, cb)]
                        if gn >= 2:
                            gd14_sum += (hist.lane_matchup_gd14_sum[(rl, ca, cb)] / (gn + 6.0)) / 1000.0

                comp_s = _comp_structure_score(champs_by_team[rtid])
                tempo_h = _comp_tempo_harmony_score(champs_by_team[rtid])
                champ_res = sum(
                    hist.champ_resid_sum[c] / (hist.champ_total_picks[c] + 24.0)
                    for c in champs_by_team[rtid]
                )
                return c_sum, syn_sum, ctr_sum, gd14_sum, comp_s, -stress_pen, tempo_h, champ_res

            def recent_form_wr(rtid: str) -> float:
                tail = team_recent_results[rtid][-10:]
                return (sum(tail) + 3.0) / (len(tail) + 6.0) - 0.50

            p1_ids = pids_by_team[t1]
            p2_ids = pids_by_team[t2]
            pe1 = sum(_get_player_elo(pid, t1) for pid in p1_ids) / max(1, len(p1_ids))
            pe2 = sum(_get_player_elo(pid, t2) for pid in p2_ids) / max(1, len(p2_ids))
            whr1 = whr_team_cur.get(t1, -0.60 if tiers_map.get(t1) == "tier2" else 0.0)
            whr2 = whr_team_cur.get(t2, -0.60 if tiers_map.get(t2) == "tier2" else 0.0)
            srs1 = srs_gd14_cur.get(t1, 0.0)
            srs2 = srs_gd14_cur.get(t2, 0.0)

            f1 = team_draft_features(t1, t2)
            f2 = team_draft_features(t2, t1)
            feat_row = [
                elo_diff,
                is_blue,
                is_fp,
                f1[0] - f2[0],
                f1[1] - f2[1],
                f1[2] - f2[2],
                f1[3] - f2[3],
                f1[4] - f2[4],
                f1[5] - f2[5],
                recent_form_wr(t1) - recent_form_wr(t2),
                f1[6] - f2[6],
                f1[7] - f2[7],
                (pe1 - pe2) / 400.0,
                whr1 - whr2,
                srs1 - srs2,
            ]
            label_y = 1.0 if g["winner_team_id"] == t1 else 0.0
            if not is_2026_eval:
                x_train_rows.append(feat_row)
                y_train_rows.append(label_y)
                series_train_rows.append(sid)
                if is_2025_val:
                    x_val_h2_rows.append(feat_row)
                    y_val_h2_rows.append(label_y)
                else:
                    x_train_h1_rows.append(feat_row)
                    y_train_h1_rows.append(label_y)
            else:
                x_test_rows.append(feat_row)
                y_test_rows.append(label_y)
                series_test_rows.append(sid)
                is_t1_game = (
                    not is_promotion_event(g.get("event", ""))
                    and (team_tiers or {}).get(t1, "tier1") == "tier1"
                    and (team_tiers or {}).get(t2, "tier1") == "tier1"
                )
                tier1_test_flags.append(is_t1_game)

        # 3. Record Fearless vault & same-series bans & strictly update online history AFTER scoring
        for ch_p in champs_by_team[t1] + champs_by_team[t2]:
            if ch_p:
                series_burned[sid].add(ch_p)
        for step in da:
            if step["type"] == "ban" and step["character_name"] and step["team_id"] in (t1, t2):
                series_prior_bans[sid][step["team_id"]].add(step["character_name"])
                series_ban_last_game[sid][step["team_id"]][step["character_name"]] = gnum
        y1_upd = 1.0 if g.get("winner_team_id") == t1 else 0.0
        team_recent_results[t1].append(y1_upd)
        team_recent_results[t2].append(1.0 - y1_upd)
        p1_upd = pids_by_team[t1]
        p2_upd = pids_by_team[t2]
        if p1_upd and p2_upd:
            pe1_u = sum(_get_player_elo(pid, t1) for pid in p1_upd) / len(p1_upd)
            pe2_u = sum(_get_player_elo(pid, t2) for pid in p2_upd) / len(p2_upd)
            p_delta_u = 24.0 * (y1_upd - elo_expected(pe1_u, pe2_u))
            for pid in p1_upd:
                player_elo[pid] = _get_player_elo(pid, t1) + p_delta_u
            for pid in p2_upd:
                player_elo[pid] = _get_player_elo(pid, t2) - p_delta_u
        m1_gd = float(((g.get("macro") or {}).get(t1) or {}).get("gd14") or 0.0)
        is_b_upd = 1.0 if g.get("team1_side") == "blue" else -1.0
        whr_sid_buffer.append((dt, t1, t2, y1_upd, m1_gd, is_b_upd))
        hist.update_with_finished_game(g, burned_prior=burned_prior)

    next_action_benchmark_2026 = {pol: _summarize_policy_records(bt_records_2026[pol]) for pol in policies}
    if v42_linear_2026_recs:
        next_action_benchmark_2026["v42_linear_fista_only"] = _summarize_policy_records(v42_linear_2026_recs)
    next_action_validation_2025_h2 = {
        pol: _summarize_policy_records(bt_records_2025_h2[pol]) for pol in policies
    }
    ban_rerank_benchmark_2026 = _summarize_ban_rerank_records(ban_rerank_2026)
    ban_rerank_validation_2025_h2 = _summarize_ban_rerank_records(ban_rerank_2025_h2)

    t_m_loop = time.perf_counter()
    full_2026_top5 = float((next_action_benchmark_2026.get("draftedge_full") or {}).get("top5") or 0.0)
    full_2026_ll = float((next_action_benchmark_2026.get("draftedge_full") or {}).get("logloss") or 0.0)
    temp_2026_eval = float((weights_holdout_2026 or POLICY_WEIGHTS).get("policy_temperature", 1.0))
    feature_ablation_2026 = _run_causal_feature_ablation(
        fit_pool_pre_val,
        fit_pool_val_h2,
        fit_pool_2026,
        weights_holdout_2026,
        full_2026_top5,
        full_2026_ll,
        temp_2026_eval,
        gbdt_holdout_2026=gbdt_holdout_2026,
    )
    t_m_ab = time.perf_counter()

    # Fit final production V4.3 phase-split policy weights + Stage-2 Residual GBDT across all official games
    # using exact 2025-H2 selected tree counts (zero 2026 hyperparameter peeking!)
    prod_policy_weights = _fit_v4_policy_dict(
        [fit_pool_pre_val, fit_pool_val_h2, fit_pool_2026], l2_val=6.0
    )
    prod_policy_weights["policy_temperature"] = temp_2026_eval
    prod_policy_gbdt, _, _ = _fit_v4_gbdt_bundle(
        [fit_pool_pre_val, fit_pool_val_h2, fit_pool_2026],
        None,
        prod_policy_weights,
        fixed_n=gbdt_best_n,
        lr=0.08,
        top_k=40,
    )
    t_m_prod = time.perf_counter()

    # Fit STRICTLY SYMMETRIC NON-NEGATIVE Elo-Deconfounded Draft Win-Impact Model + B=24 Block-Bootstrap!
    weights_dict, outcome_eval, outcome_bootstrap, outcome_val_2025_h2 = _fit_outcome_win_model(
        x_train_rows,
        y_train_rows,
        x_test_rows,
        y_test_rows,
        series_train=series_train_rows,
        series_test=series_test_rows,
        is_tier1_test=tier1_test_flags,
        x_train_h1=x_train_h1_rows,
        y_train_h1=y_train_h1_rows,
        x_val_h2=x_val_h2_rows,
        y_val_h2=y_val_h2_rows,
        n_boot=24,
    )
    t_m_out = time.perf_counter()

    exported = _export_live_model_tables(
        hist=hist,
        games=games,
        team_tiers=team_tiers,
        tier1_meta_override=tier1_meta_override,
        prod_policy_weights=prod_policy_weights,
        prod_policy_gbdt=prod_policy_gbdt,
    )
    t_m_exp = time.perf_counter()
    print(
        f"      [Stage 4 breakdown] loop={t_m_loop - t_m0 - t_gbdt_loop:.1f}s | "
        f"split_fit={t_gbdt_loop:.1f}s | ablation={t_m_ab - t_m_loop:.1f}s | "
        f"prod={t_m_prod - t_m_ab:.1f}s | outcome={t_m_out - t_m_prod:.1f}s | "
        f"export={t_m_exp - t_m_out:.1f}s"
    )

    if whr_sid_buffer:
        whr_past_games.extend(whr_sid_buffer)
        whr_sid_buffer.clear()
    final_ref_dt = parse_iso_utc(games[-1]["started_at"]) if games else parse_iso_utc("2026-09-01T00:00:00Z")
    whr_final, srs_final = _solve_causal_team_whr_and_srs(
        whr_past_games, final_ref_dt, team_tiers=tiers_map, half_life_days=270.0, l2_whr=4.0, l2_srs=8.0
    )
    outcome_priors = {
        "whr_team": {tid: round(val, 4) for tid, val in sorted(whr_final.items())},
        "srs_gd14": {tid: round(val, 4) for tid, val in sorted(srs_final.items())},
        "player_elo": {pid: round(val, 1) for pid, val in sorted(player_elo.items())},
    }

    return {
        "model_version": "d-rift-v4.6-fearless-fullvocab-gbdt-exact-parity",
        "policy_weights": prod_policy_weights,
        "policy_residual_gbdt": prod_policy_gbdt,
        "team_elos": {tid: round(hist.get_elo(tid), 1) for tid in hist.team_game_dts},
        "logistic_weights": weights_dict,
        "outcome_bootstrap": outcome_bootstrap,
        "outcome_priors": outcome_priors,
        "champions": exported["champions"],
        "team_habits": exported["team_habits"],
        "player_live_affinity": exported["player_live_affinity"],
        "player_live_hot": exported["player_live_hot"],
        "synergy_lifts": exported["synergy_lifts"],
        "counter_lifts": exported["counter_lifts"],
        "setup_lifts": exported["setup_lifts"],
        "synergy_pairs": exported["synergy_pairs"],
        "counter_responses": exported["counter_responses"],
        "lane_counters": exported["lane_counters"],
        "setup_ban_tells": SETUP_BAN_TELLS,
        "empirical_setup_ban_tells": exported["empirical_setup_ban_tells"],
        "parity_vectors": exported["parity_vectors"],
        "causal_replay_traces": causal_replay_traces,
        "backtest_2025_h2": {
            "eval_window": f"{val_2025_start_date}..2025-12-31",
            "next_action_prediction": next_action_validation_2025_h2,
            "ban_rerank_benchmark": ban_rerank_validation_2025_h2,
            "residual_gbdt_selection": gbdt_val_summary,
            "outcome_draft_edge_model": outcome_val_2025_h2,
        },
        "backtest_2026": {
            "eval_start_date": eval_start_date,
            "next_action_prediction": next_action_benchmark_2026,
            "ban_rerank_benchmark": ban_rerank_benchmark_2026,
            "feature_ablation": feature_ablation_2026,
            "outcome_draft_edge_model": outcome_eval,
        },
    }


def extract_outcome_features_for_leakage_test(
    games: list[dict[str, Any]],
    all_champions: list[str],
    target_index: int,
) -> list[float]:
    """
    Deterministic helper for `pytest` zero-future-leakage verification of the 12-feature
    symmetric outcome model (including `recent_form_wr`, `comp_tempo_harmony`, `champ_elo_resid`).
    Must depend ONLY on `games[:target_index]`.
    """
    hist = OnlineDraftHistory(all_champions)
    team_recent_results: dict[str, list[float]] = collections.defaultdict(list)
    for g in games[:target_index]:
        t1_g, t2_g = g["team1_id"], g["team2_id"]
        y1_g = 1.0 if g.get("winner_team_id") == t1_g else 0.0
        team_recent_results[t1_g].append(y1_g)
        team_recent_results[t2_g].append(1.0 - y1_g)
        hist.update_with_finished_game(g)

    target = games[target_index]
    t1, t2 = target["team1_id"], target["team2_id"]
    elo_diff = (hist.get_elo(t1) - hist.get_elo(t2)) / 400.0
    is_blue = 1.0 if target["team1_side"] == "blue" else -1.0
    is_fp = 1.0 if target["first_pick_team_id"] == t1 else -1.0
    c_by_team: dict[str, list[str]] = {t1: [], t2: []}
    for r in target.get("roster", ()):
        if r["team_id"] in c_by_team:
            c_by_team[r["team_id"]].append(r["character_name"])

    def _side_stats(rtid: str) -> tuple[float, float, float, float]:
        tail = team_recent_results[rtid][-10:]
        rec_wr = (sum(tail) + 3.0) / (len(tail) + 6.0) - 0.50
        comp_s = _comp_structure_score(c_by_team[rtid])
        tempo_h = _comp_tempo_harmony_score(c_by_team[rtid])
        c_res = sum(
            hist.champ_resid_sum[c] / (hist.champ_total_picks[c] + 24.0)
            for c in c_by_team[rtid]
        )
        return rec_wr, comp_s, tempo_h, c_res

    s1 = _side_stats(t1)
    s2 = _side_stats(t2)
    return [elo_diff, is_blue, is_fp, s1[0] - s2[0], s1[1] - s2[1], s1[2] - s2[2], s1[3] - s2[3]]


def extract_outcome_whr_features_for_leakage_test(
    games: list[dict[str, Any]],
    target_index: int,
) -> tuple[float, float, float]:
    """
    Deterministic helper verifying zero future leakage and exact antisymmetry of the 3
    Package-A causal rating features (`player_elo_diff`, `whr_team_diff`, `srs_gd14_diff`).
    Must depend ONLY on `games[:target_index]`.
    """
    p_elo: dict[str, float] = {}
    past_whr: list[tuple[Any, str, str, float, float, float]] = []
    for g in games[:target_index]:
        t1_g, t2_g = g["team1_id"], g["team2_id"]
        y1_g = 1.0 if g.get("winner_team_id") == t1_g else 0.0
        p1_g = [r["player_id"] for r in g.get("roster", ()) if r["team_id"] == t1_g]
        p2_g = [r["player_id"] for r in g.get("roster", ()) if r["team_id"] == t2_g]
        if p1_g and p2_g:
            pe1 = sum(p_elo.get(pid, 1500.0) for pid in p1_g) / len(p1_g)
            pe2 = sum(p_elo.get(pid, 1500.0) for pid in p2_g) / len(p2_g)
            delta = 24.0 * (y1_g - elo_expected(pe1, pe2))
            for pid in p1_g:
                p_elo[pid] = p_elo.get(pid, 1500.0) + delta
            for pid in p2_g:
                p_elo[pid] = p_elo.get(pid, 1500.0) - delta
        gd14_g = float(((g.get("macro") or {}).get(t1_g) or {}).get("gd14") or 0.0)
        is_b_g = 1.0 if g.get("team1_side") == "blue" else -1.0
        past_whr.append((parse_iso_utc(g["started_at"]), t1_g, t2_g, y1_g, gd14_g, is_b_g))

    target = games[target_index]
    t1, t2 = target["team1_id"], target["team2_id"]
    p1_t = [r["player_id"] for r in target.get("roster", ()) if r["team_id"] == t1]
    p2_t = [r["player_id"] for r in target.get("roster", ()) if r["team_id"] == t2]
    pe1_t = sum(p_elo.get(pid, 1500.0) for pid in p1_t) / max(1, len(p1_t))
    pe2_t = sum(p_elo.get(pid, 1500.0) for pid in p2_t) / max(1, len(p2_t))
    whr_m, srs_m = _solve_causal_team_whr_and_srs(
        past_whr, parse_iso_utc(target["started_at"]), half_life_days=270.0, l2_whr=4.0, l2_srs=8.0
    )
    return (
        (pe1_t - pe2_t) / 400.0,
        whr_m.get(t1, 0.0) - whr_m.get(t2, 0.0),
        srs_m.get(t1, 0.0) - srs_m.get(t2, 0.0),
    )


def predict_single_game_for_leakage_test(
    games: list[dict[str, Any]],
    all_champions: list[str],
    target_index: int,
) -> dict[str, float]:
    """
    Deterministic helper for `pytest` zero-future-leakage verification:
    returns step-1 `draftedge_full` probability distribution for `games[target_index]`.
    Must depend ONLY on `games[:target_index]`.
    """
    hist = OnlineDraftHistory(all_champions)
    for g in games[:target_index]:
        hist.update_with_finished_game(g)
    target = games[target_index]
    t1, t2 = target["team1_id"], target["team2_id"]
    da0 = target["draft_actions"][0]
    act_tid = da0["team_id"]
    opp_tid = t2 if act_tid == t1 else t1
    pids_act = [r["player_id"] for r in target["roster"] if r["team_id"] == act_tid]
    pids_opp = [r["player_id"] for r in target["roster"] if r["team_id"] == opp_tid]
    rp = hist.current_role_probs()
    mp, mb, mpr, mfp1 = hist.patch_meta_scores(target.get("patch", ""))
    return hist.score_candidates_for_step(
        mode="draftedge_full",
        action_type=da0["type"],
        seq_num=1,
        acting_team_id=act_tid,
        opp_team_id=opp_tid,
        acting_pids=pids_act,
        opp_pids=pids_opp,
        available_champs=hist.all_champions,
        our_picks_so_far=[],
        opp_picks_so_far=[],
        our_bans_so_far=[],
        prior_series_bans_by_acting=set(),
        game_dt=parse_iso_utc(target["started_at"]),
        patch_major=parse_patch_tuple(target.get("patch", ""))[0] or 16,
        role_probs=rp,
        meta_pick=mp,
        meta_ban=mb,
        meta_pres=mpr,
        meta_fp1=mfp1,
    )
