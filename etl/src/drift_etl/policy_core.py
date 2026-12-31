"""
Pure-Python Stdlib Draft Policy Feature Schema, Weights & Role Constraint Propagation.

Zero third-party dependencies (no numpy!) so `scripts/drift_mcp.py` runs out-of-the-box
in any clean-room Python 3.12+ installation without `pip install`.
"""

from __future__ import annotations

import itertools
import math
from typing import Any

from .ontology import ROLES, get_champ_trait

PICK_V4_FEATURES: tuple[str, ...] = (
    "pick_role_log_w",
    "pick_meta_pick_lin_w",
    "pick_meta_pick_log_w",
    "pick_meta_pres_lin_w",
    "pick_meta_pres_log_w",
    "pick_fp1_meta_log_w",
    "pick_early_fp1_log_w",
    "pick_comfort_lin_w",
    "pick_comfort_log_w",
    "pick_comfort_x_meta_w",
    "pick_hot_w",
    "pick_team_p1_habit_w",
    "pick_team_all_habit_w",
    "pick_resp_our_w",
    "pick_syn_w",
    "pick_ctr_w",
    "pick_setup_tell_w",
    "pick_comp_dmg_w",
    "pick_comp_front_w",
    "pick_series_opp_banned_w",
    # V4.1 Learned Factorized Trait-Cross Features (zero champion names hardcoded!)
    "pick_anti_tank_shred_w",
    "pick_anti_dive_peel_w",
    "pick_anti_poke_engage_w",
    "pick_true_tank_need_w",
    "pick_carry_dmg_balance_w",
    "pick_anti_sidelane_w",
    # V4.2 Conditional Open-Pick Rate & Fearless Pool Concentration
    "pick_team_open_rate_w",
    "pick_owner_pool_share_w",
    # V4.5 Zero-Byte Fearless Role-Meta Depletion & Deep-Series Comfort Boost
    "pick_role_meta_share_w",
    "pick_fearless_comfort_w",
)

# V4.3 Phase-Split Pick Buckets: Phase-1 blind/flex picks (seq 7-12) vs Phase-2 counter/comp picks (seq 17-20)
PICK1_V4_FEATURES: tuple[str, ...] = tuple(f.replace("pick_", "pick1_", 1) for f in PICK_V4_FEATURES)
PICK2_V4_FEATURES: tuple[str, ...] = tuple(f.replace("pick_", "pick2_", 1) for f in PICK_V4_FEATURES)

BAN1_V4_FEATURES: tuple[str, ...] = (
    "ban1_meta_ban_lin_w",
    "ban1_meta_ban_log_w",
    "ban1_meta_pres_lin_w",
    "ban1_meta_pres_log_w",
    "ban1_sp_fp1_op_w",
    "ban1_sp_fp1_log_w",
    "ban1_target_lin_w",
    "ban1_target_log_w",
    "ban1_target_x_meta_w",
    "ban1_target_hot_w",
    "ban1_coach_hab_lin_w",
    "ban1_coach_hab_log_w",
    "ban1_respect_opp_lin_w",
    "ban1_respect_opp_log_w",
    "ban1_opp_p1_pick_w",
    "ban1_opp_all_pick_w",
    "ban1_fp_self_protect_w",
    "ban1_series_repeat_w",
    # V4.2 Open-Pick Threat, Fearless Pool Concentration & Series Ban Recency
    "ban1_opp_open_rate_w",
    "ban1_owner_pool_share_w",
    "ban1_series_ban_recency_w",
    # V4.5 Zero-Byte Fearless Role-Meta Depletion & Deep-Series Comfort Boost
    "ban1_role_meta_share_w",
    "ban1_fearless_comfort_w",
)

BAN2_V4_FEATURES: tuple[str, ...] = (
    "ban2_role_log_w",
    "ban2_meta_pick_lin_w",
    "ban2_meta_pick_log_w",
    "ban2_meta_ban_lin_w",
    "ban2_meta_ban_log_w",
    "ban2_meta_pres_log_w",
    "ban2_target_lin_w",
    "ban2_target_log_w",
    "ban2_target_x_meta_w",
    "ban2_target_hot_w",
    "ban2_coach_hab_lin_w",
    "ban2_coach_hab_log_w",
    "ban2_respect_opp_log_w",
    "ban2_opp_all_pick_w",
    "ban2_duo_block_w",
    "ban2_series_repeat_w",
    # V4.2 Open-Pick Threat, Fearless Pool Concentration & Series Ban Recency
    "ban2_opp_open_rate_w",
    "ban2_owner_pool_share_w",
    "ban2_series_ban_recency_w",
    # V4.5 Zero-Byte Fearless Role-Meta Depletion & Deep-Series Comfort Boost
    "ban2_role_meta_share_w",
    "ban2_fearless_comfort_w",
)

POLICY_WEIGHTS: dict[str, float] = {
    "player_half_life_days": 72.0,
    "team_half_life_days": 85.0,
    "meta_window_games": 80.0,
    "meta_half_life_games": 20.0,
    "role_half_life_days": 45.0,
    "role_career_kappa": 8.0,
    "policy_temperature": 1.0,
    # V4.1 Pick fallback defaults (overwritten by causal FISTA Softmax L2 fit)
    "pick_role_log_w": 1.25,
    "pick_meta_pick_lin_w": 0.35,
    "pick_meta_pick_log_w": 1.75,
    "pick_meta_pres_lin_w": 1.45,
    "pick_meta_pres_log_w": 2.50,
    "pick_fp1_meta_log_w": 0.60,
    "pick_early_fp1_log_w": 0.65,
    "pick_comfort_lin_w": 0.35,
    "pick_comfort_log_w": 1.40,
    "pick_comfort_x_meta_w": 0.20,
    "pick_hot_w": 0.40,
    "pick_team_p1_habit_w": 1.30,
    "pick_team_all_habit_w": 0.30,
    "pick_resp_our_w": 1.15,
    "pick_syn_w": 0.80,
    "pick_ctr_w": 0.35,
    "pick_setup_tell_w": 0.35,
    "pick_comp_dmg_w": 0.15,
    "pick_comp_front_w": 0.30,
    "pick_series_opp_banned_w": 0.25,
    "pick_anti_tank_shred_w": 0.20,
    "pick_anti_dive_peel_w": 0.20,
    "pick_anti_poke_engage_w": 0.20,
    "pick_true_tank_need_w": 0.35,
    "pick_carry_dmg_balance_w": 0.25,
    "pick_anti_sidelane_w": 0.15,
    "pick_team_open_rate_w": 0.45,
    "pick_owner_pool_share_w": 1.20,
    "pick_role_meta_share_w": 0.65,
    "pick_fearless_comfort_w": 0.35,
    # V4 Phase-1 Ban fallback defaults
    "ban1_meta_ban_lin_w": 0.30,
    "ban1_meta_ban_log_w": 1.35,
    "ban1_meta_pres_lin_w": 0.60,
    "ban1_meta_pres_log_w": 1.60,
    "ban1_sp_fp1_op_w": 0.35,
    "ban1_sp_fp1_log_w": 1.50,
    "ban1_target_lin_w": 0.45,
    "ban1_target_log_w": 1.40,
    "ban1_target_x_meta_w": 0.40,
    "ban1_target_hot_w": 0.60,
    "ban1_coach_hab_lin_w": 0.50,
    "ban1_coach_hab_log_w": 1.80,
    "ban1_respect_opp_lin_w": 0.65,
    "ban1_respect_opp_log_w": 1.45,
    "ban1_opp_p1_pick_w": 0.50,
    "ban1_opp_all_pick_w": 0.35,
    "ban1_fp_self_protect_w": 0.30,
    "ban1_series_repeat_w": 0.75,
    "ban1_opp_open_rate_w": 0.0,
    "ban1_owner_pool_share_w": 0.80,
    "ban1_series_ban_recency_w": 0.25,
    "ban1_role_meta_share_w": 0.45,
    "ban1_fearless_comfort_w": 0.25,
    # V4 Phase-2 Ban fallback defaults
    "ban2_role_log_w": 1.25,
    "ban2_meta_pick_lin_w": 0.20,
    "ban2_meta_pick_log_w": 1.15,
    "ban2_meta_ban_lin_w": 0.35,
    "ban2_meta_ban_log_w": 1.15,
    "ban2_meta_pres_log_w": 1.70,
    "ban2_target_lin_w": 0.35,
    "ban2_target_log_w": 1.30,
    "ban2_target_x_meta_w": 0.20,
    "ban2_target_hot_w": 0.30,
    "ban2_coach_hab_lin_w": 0.25,
    "ban2_coach_hab_log_w": 0.85,
    "ban2_respect_opp_log_w": 0.55,
    "ban2_opp_all_pick_w": 0.30,
    "ban2_duo_block_w": 1.05,
    "ban2_series_repeat_w": 0.45,
    "ban2_opp_open_rate_w": 0.0,
    "ban2_owner_pool_share_w": 1.20,
    "ban2_series_ban_recency_w": 0.20,
    "ban2_role_meta_share_w": 0.50,
    "ban2_fearless_comfort_w": 0.25,
}

# Populate V4.3 phase-split pick1_/pick2_ fallback defaults from pick_ defaults
for _fn in PICK_V4_FEATURES:
    POLICY_WEIGHTS[_fn.replace("pick_", "pick1_", 1)] = POLICY_WEIGHTS[_fn]
    POLICY_WEIGHTS[_fn.replace("pick_", "pick2_", 1)] = POLICY_WEIGHTS[_fn]


_LOG1P_DENOM_CACHE: dict[float, float] = {
    10.0: math.log1p(10.0),
    15.0: math.log1p(15.0),
    20.0: math.log1p(20.0),
    25.0: math.log1p(25.0),
}


def log_sub(x: float, k: float = 20.0) -> float:
    """Bounded sublinear log transform in [0, 1] for x in [0, 1]; identical in Python, TS & MCP."""
    if x <= 0.0:
        return 0.0
    denom = _LOG1P_DENOM_CACHE.get(k)
    if denom is None:
        denom = math.log1p(k)
        _LOG1P_DENOM_CACHE[k] = denom
    return math.log1p(k * x) / denom


def elo_expected(elo_a: float, elo_b: float) -> float:
    return 1.0 / (1.0 + 10.0 ** ((elo_b - elo_a) / 400.0))


def _softmax(scores: dict[str, float], temp: float = 1.0) -> dict[str, float]:
    if not scores:
        return {}
    m = max(scores.values())
    exps = {k: math.exp((v - m) / max(1e-6, temp)) for k, v in scores.items()}
    s = sum(exps.values())
    return {k: v / s for k, v in exps.items()}


def infer_open_roles_distribution(
    picked_champs: list[str],
    role_probs_table: dict[str, dict[str, float]],
) -> dict[str, float]:
    """
    Constraint-propagated probability that each of the 5 roles is STILL OPEN
    given the team's `k` (`0..4`) picks so far. Identical formula in Python & TypeScript.
    """
    k = len(picked_champs)
    if k == 0:
        return {r: 1.0 for r in ROLES}
    if k >= 5:
        return {r: 0.0 for r in ROLES}

    c_weights: list[dict[str, float]] = []
    for cn in picked_champs:
        rp = role_probs_table.get(cn)
        if not rp:
            pri = get_champ_trait(cn).prior_roles
            rp = {r: (0.85 / len(pri) if r in pri else 0.03) for r in ROLES}
        c_weights.append({r: (0.001 if rp.get(r, 0.0) < 0.04 else rp.get(r, 0.0)) for r in ROLES})

    open_mass = {r: 0.0 for r in ROLES}
    total_mass = 0.0
    for assigned_roles in itertools.permutations(ROLES, k):
        w = 1.0
        for i in range(k):
            w *= c_weights[i][assigned_roles[i]]
        total_mass += w
        assigned_set = set(assigned_roles)
        for r in ROLES:
            if r not in assigned_set:
                open_mass[r] += w

    if total_mass <= 1e-12:
        return {r: 1.0 for r in ROLES}
    return {r: open_mass[r] / total_mass for r in ROLES}


def compute_owner_remaining_pool_share(
    per_player_affs: list[dict[str, float]],
    avail_set: set[str],
) -> dict[str, float]:
    """
    Fearless Pool Concentration signal: max over active roster of
    `aff(p, c) / (sum_{u in avail} aff(p, u) + 0.12)` for players with `avail_sum >= 0.08`.
    Pure stdlib, zero extra JSON bytes, identical across Python ETL, TS & MCP.
    """
    out: dict[str, float] = {}
    for p_aff in per_player_affs:
        if not p_aff:
            continue
        avail_sum = 0.0
        for ch_p, val in p_aff.items():
            if ch_p in avail_set and val > 0.0:
                avail_sum += val
        if avail_sum < 0.08:
            continue
        denom = avail_sum + 0.12
        for ch_p, val in p_aff.items():
            if ch_p in avail_set and val > 0.0:
                sh = val / denom
                if sh > out.get(ch_p, 0.0):
                    out[ch_p] = sh
    return out


def compute_role_avail_meta_share(
    avail_champs: list[str],
    open_roles: dict[str, float],
    role_probs: dict[str, dict[str, float]],
    meta_pres: dict[str, float],
) -> dict[str, float]:
    """
    V4.5 Zero-Byte Fearless Meta-Depletion signal:
    For each available champion, computes its weighted share of SURVIVING Tier-1 meta presence
    inside currently open roles. As Hard Fearless Games 2–5 burn top meta picks in a lane,
    surviving viable picks automatically surge in conditional share.
    Pure stdlib, zero extra JSON bytes, identical across Python ETL, TS & MCP.
    """
    m_top = m_jgl = m_mid = m_bot = m_sup = 0.0
    mp_get = meta_pres.get
    rp_get = role_probs.get
    for cn_a in avail_champs:
        mpr_a = mp_get(cn_a, 0.0)
        if mpr_a > 0.0:
            rp_a = rp_get(cn_a)
            if rp_a is not None:
                m_top += mpr_a * rp_a.get("top", 0.0)
                m_jgl += mpr_a * rp_a.get("jungle", 0.0)
                m_mid += mpr_a * rp_a.get("mid", 0.0)
                m_bot += mpr_a * rp_a.get("bot", 0.0)
                m_sup += mpr_a * rp_a.get("support", 0.0)

    o_top = open_roles.get("top", 0.0)
    o_jgl = open_roles.get("jungle", 0.0)
    o_mid = open_roles.get("mid", 0.0)
    o_bot = open_roles.get("bot", 0.0)
    o_sup = open_roles.get("support", 0.0)
    inv_top = (o_top / (m_top if m_top > 0.15 else 0.15)) if o_top > 0.01 else 0.0
    inv_jgl = (o_jgl / (m_jgl if m_jgl > 0.15 else 0.15)) if o_jgl > 0.01 else 0.0
    inv_mid = (o_mid / (m_mid if m_mid > 0.15 else 0.15)) if o_mid > 0.01 else 0.0
    inv_bot = (o_bot / (m_bot if m_bot > 0.15 else 0.15)) if o_bot > 0.01 else 0.0
    inv_sup = (o_sup / (m_sup if m_sup > 0.15 else 0.15)) if o_sup > 0.01 else 0.0

    out: dict[str, float] = {}
    for cn_a in avail_champs:
        mpr_a = mp_get(cn_a, 0.0)
        if mpr_a <= 0.0:
            out[cn_a] = 0.0
            continue
        rp_a = rp_get(cn_a)
        if rp_a is None:
            out[cn_a] = 0.0
            continue
        rm_share = mpr_a * (
            rp_a.get("top", 0.0) * inv_top
            + rp_a.get("jungle", 0.0) * inv_jgl
            + rp_a.get("mid", 0.0) * inv_mid
            + rp_a.get("bot", 0.0) * inv_bot
            + rp_a.get("support", 0.0) * inv_sup
        )
        out[cn_a] = log_sub(1.0 if rm_share > 1.0 else rm_share, 10.0)
    return out


def eval_compact_tree(node: Any, feat_row: Any) -> float:
    """Evaluate a compact list-encoded decision tree (`leaf = float`, `split = [f, thr, l, r]`)."""
    cur: Any = node
    while isinstance(cur, list):
        cur = cur[2] if feat_row[cur[0]] <= cur[1] else cur[3]
    return float(cur)


def apply_residual_gbdt_to_logits(
    avail: list[str],
    feat_rows: list[list[float]],
    base_logits: list[float],
    trees: list[object],
    lr: float,
    top_k: int = 40,
) -> list[float]:
    """
    Stage-2 Top-K Residual GBDT reranker on top of base FISTA linear logits.
    Uses deterministic `(-base_logit, champion_name)` tie-breaking for bit-for-bit
    3-way parity across Python ETL, TypeScript live engine, and pure-stdlib MCP.
    """
    out = [float(x) for x in base_logits]
    if not trees or lr <= 0.0 or not avail:
        return out
    n = len(avail)
    if 0 < top_k < n:
        idxs = sorted(range(n), key=lambda i: (-out[i], avail[i]))[:top_k]
    else:
        idxs = list(range(n))
    for i in idxs:
        row = feat_rows[i]
        delta = 0.0
        for tr in trees:
            delta += eval_compact_tree(tr, row)
        out[i] += lr * delta
    return out
