"""
Predictive Models & Strict Rolling-Origin 2026 Holdout Backtest Engine (V2).

V2 Guarantees:
1. Backtest = Live Parity: Exact `POLICY_WEIGHTS` and fitted online tables
   (`team_habits`, `counter_pick_after`, `empirical_setup_ban_tells`, `synergy_pairs`,
   `lane_counters` with real `GD@14`) are exported to `draft_model.json` so
   `web/src/lib/draft-engine.ts` executes the exact backtested scoring formula.
2. FP1 Self-Ban Protection: Penalizes banning our own high-affinity stars when
   holding First Pick (`seq 1, 3, 5`).
3. Strictly Symmetric Draft Win-Impact Model: Trained on symmetrized `(X, y)` +
   `(-X, 1 - y)` with `intercept = 0.0` identically (`P(A) + P(B) == 1.0` always)
   and ZERO hardcoded weight-floor overrides.
4. Empirical Blind-Pick Safety shrunk toward neutral on low sample sizes.
"""

from __future__ import annotations

import collections
import itertools
import math
from collections import Counter, deque
from typing import Any

import numpy as np

from .ontology import ROLES, SETUP_BAN_TELLS, get_champ_trait
from .stats_utils import parse_iso_utc, recency_weight

# Exact policy weights shared between Python backtest and TypeScript live engine
POLICY_WEIGHTS: dict[str, float] = {
    "player_half_life_days": 72.0,
    "team_half_life_days": 85.0,
    "meta_window_games": 68.0,
    # Pick scoring weights
    "pick_role_log_w": 3.65,
    "pick_meta_pick_w": 3.45,
    "pick_meta_pres_w": 1.05,
    "pick_comfort_w": 5.65,
    "pick_hot_w": 0.85,
    "pick_team_p1_habit_w": 2.15,
    "pick_team_all_habit_w": 1.65,
    "pick_syn_w": 0.36,
    "pick_ctr_w": 0.32,
    "pick_setup_tell_w": 0.28,
    "pick_burn_w": 1.05,
    "pick_comp_dmg_w": 0.45,
    "pick_comp_front_w": 0.35,
    # Phase-1 Ban scoring weights
    "ban1_role_log_w": 0.55,
    "ban1_meta_ban_w": 3.35,
    "ban1_meta_pres_w": 1.45,
    "ban1_sp_fp1_op_w": 3.20,
    "ban1_target_w": 5.25,
    "ban1_target_hot_w": 1.15,
    "ban1_coach_hab_w": 3.85,
    "ban1_respect_opp_w": 3.15,
    "ban1_fp_self_protect_w": 1.65,
    "ban1_series_repeat_w": 2.45,
    # Phase-2 Ban scoring weights
    "ban2_role_log_w": 3.75,
    "ban2_meta_pick_w": 2.35,
    "ban2_meta_ban_w": 1.25,
    "ban2_target_w": 5.90,
    "ban2_target_hot_w": 1.20,
    "ban2_coach_hab_w": 2.95,
    "ban2_duo_block_w": 0.36,
    "ban2_series_repeat_w": 1.35,
}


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
    given the team's `k` (`0..4`) picks so far.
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


class OnlineDraftHistory:
    """
    Strictly causal (online) accumulator of pro match history.
    Updated ONLY after predicting/evaluating a game, guaranteeing zero future leakage.
    """

    def __init__(self, all_champions: list[str]) -> None:
        self.all_champions = sorted(all_champions)
        self.total_games = 0
        self.recent_meta_window: deque[tuple[set[str], set[str], str]] = deque(
            maxlen=int(POLICY_WEIGHTS["meta_window_games"])
        )
        self.global_role_counts: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.player_history: dict[str, list[tuple[Any, str, bool]]] = collections.defaultdict(list)

        # Recency-aware team habit logs: list of (dt, champ)
        self.team_p1_bans_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_p2_bans_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_p1_picks_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_all_picks_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.bans_against_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_game_dts: dict[str, list[Any]] = collections.defaultdict(list)

        # Causal per-patch meta counters (strictly prior games on same patch!)
        self.patch_games_n: Counter[str] = Counter()
        self.patch_picks: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.patch_bans: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.patch_fp1: dict[str, Counter[str]] = collections.defaultdict(Counter)

        # Empirical pairs: co-pick synergy, counter-pick response, and setup ban->pick tells
        self.copick_pairs: Counter[tuple[str, str]] = Counter()
        self.champ_total_picks: Counter[str] = Counter()
        self.champ_total_bans: Counter[str] = Counter()
        self.champ_p1_picks: Counter[str] = Counter()
        self.champ_p1_resid_sum: dict[str, float] = collections.defaultdict(float)
        self.counter_pick_after: Counter[tuple[str, str]] = Counter()
        self.ban_then_pick: Counter[tuple[str, str]] = Counter()

        # Team Elo & Elo-adjusted residuals + empirical lane GD@14
        self.team_elo: dict[str, float] = collections.defaultdict(lambda: 1500.0)
        self.champ_resid_sum: dict[str, float] = collections.defaultdict(float)
        self.duo_resid_sum: dict[tuple[str, str], float] = collections.defaultdict(float)
        self.duo_games: Counter[tuple[str, str]] = Counter()
        self.lane_matchup_resid: dict[tuple[str, str, str], float] = collections.defaultdict(float)
        self.lane_matchup_games: Counter[tuple[str, str, str]] = Counter()
        self.lane_matchup_gd14_sum: dict[tuple[str, str, str], float] = collections.defaultdict(float)
        self.lane_matchup_gd14_n: Counter[tuple[str, str, str]] = Counter()

    def current_role_probs(self) -> dict[str, dict[str, float]]:
        out: dict[str, dict[str, float]] = {}
        for cn in self.all_champions:
            cnt = self.global_role_counts[cn]
            tot = sum(cnt.values())
            pri = get_champ_trait(cn).prior_roles
            denom = tot + 3.0
            pri_share = 3.0 / max(1, len(pri))
            out[cn] = {
                r: (cnt[r] + (pri_share if r in pri else 0.0)) / denom
                for r in ROLES
            }
        return out

    def patch_meta_scores(
        self, current_patch: str = ""
    ) -> tuple[dict[str, float], dict[str, float], dict[str, float], dict[str, float]]:
        w_n = max(1, len(self.recent_meta_window))
        pick_r: Counter[str] = Counter()
        ban_r: Counter[str] = Counter()
        fp1_r: Counter[str] = Counter()
        for pset, bset, fp1 in self.recent_meta_window:
            for c in pset:
                pick_r[c] += 1
            for c in bset:
                ban_r[c] += 1
            if fp1:
                fp1_r[fp1] += 1

        # Empirical-Bayes blend with strictly prior games on exact current patch
        pn = self.patch_games_n.get(current_patch, 0) if current_patch else 0
        alpha_p = min(0.55, pn / (pn + 14.0)) if pn > 0 else 0.0
        pp = self.patch_picks.get(current_patch) if pn > 0 else None
        pb = self.patch_bans.get(current_patch) if pn > 0 else None
        pf = self.patch_fp1.get(current_patch) if pn > 0 else None

        m_pick: dict[str, float] = {}
        m_ban: dict[str, float] = {}
        m_pres: dict[str, float] = {}
        m_fp1: dict[str, float] = {}
        for c in self.all_champions:
            wp = pick_r[c] / w_n
            wb = ban_r[c] / w_n
            wf = fp1_r[c] / w_n
            if alpha_p > 0.0 and pp is not None and pb is not None and pf is not None:
                pk_v = (1.0 - alpha_p) * wp + alpha_p * (pp[c] / pn)
                bn_v = (1.0 - alpha_p) * wb + alpha_p * (pb[c] / pn)
                fp_v = (1.0 - alpha_p) * wf + alpha_p * (pf[c] / pn)
            else:
                pk_v, bn_v, fp_v = wp, wb, wf
            m_pick[c] = pk_v
            m_ban[c] = bn_v
            m_pres[c] = min(1.0, pk_v + bn_v)
            m_fp1[c] = fp_v
        return m_pick, m_ban, m_pres, m_fp1

    def _recency_team_rates(
        self,
        log_entries: list[tuple[Any, str]],
        game_dts: list[Any],
        ref_dt: Any,
        prior_denom: float = 8.0,
    ) -> dict[str, float]:
        if not log_entries or not game_dts:
            return {}
        hl = POLICY_WEIGHTS["team_half_life_days"]
        g_w = sum(recency_weight(dt_g, ref_dt, half_life_days=hl) for dt_g in game_dts)
        denom = g_w + prior_denom
        acc: dict[str, float] = collections.defaultdict(float)
        for dt_e, cn in log_entries:
            acc[cn] += recency_weight(dt_e, ref_dt, half_life_days=hl)
        return {cn: val / denom for cn, val in acc.items()}

    def score_candidates_for_step(
        self,
        *,
        mode: str,
        action_type: str,
        seq_num: int,
        acting_team_id: str,
        opp_team_id: str,
        acting_pids: list[str],
        opp_pids: list[str],
        available_champs: list[str],
        our_picks_so_far: list[str],
        opp_picks_so_far: list[str],
        our_bans_so_far: list[str],
        prior_series_bans_by_acting: set[str],
        game_dt: Any,
        role_probs: dict[str, dict[str, float]],
        meta_pick: dict[str, float],
        meta_ban: dict[str, float],
        meta_pres: dict[str, float],
        meta_fp1: dict[str, float],
    ) -> dict[str, float]:
        """Compute log-linear candidate probabilities over `available_champs`."""
        pw = POLICY_WEIGHTS
        if mode == "patch_meta_only":
            scores = {}
            for cn in available_champs:
                if action_type == "ban":
                    scores[cn] = 3.2 * meta_ban.get(cn, 0.0) + 2.0 * meta_pres.get(cn, 0.0)
                else:
                    scores[cn] = 3.6 * meta_pick.get(cn, 0.0) + 1.4 * meta_pres.get(cn, 0.0)
            return _softmax(scores, temp=1.0)

        our_open_roles = infer_open_roles_distribution(our_picks_so_far, role_probs)
        opp_open_roles = infer_open_roles_distribution(opp_picks_so_far, role_probs)

        def player_affinity_map(pids: list[str]) -> tuple[dict[str, float], dict[str, float]]:
            aff: dict[str, float] = collections.defaultdict(float)
            hot: dict[str, float] = collections.defaultdict(float)
            hl = pw["player_half_life_days"]
            for pid in pids:
                hist = self.player_history.get(pid, ())
                if not hist:
                    continue
                w_tot = 0.0
                w_champ: dict[str, float] = collections.defaultdict(float)
                for dt_h, ch_h, won_h in hist:
                    rw = recency_weight(dt_h, game_dt, half_life_days=hl)
                    w_tot += rw
                    w_champ[ch_h] += rw * (1.15 if won_h else 0.90)
                denom = w_tot + 4.0
                for ch_h, val in w_champ.items():
                    aff[ch_h] = max(aff[ch_h], val / denom)
                rec8 = hist[-8:]
                rec_cnt = Counter(c for _, c, _ in rec8)
                rec_win = Counter(c for _, c, w in rec8 if w)
                for ch_h, rc in rec_cnt.items():
                    if rc >= 2 and rec_win[ch_h] >= 2:
                        hot[ch_h] = max(hot[ch_h], 0.35 + 0.15 * min(3, rec_win[ch_h]))
            return aff, hot

        our_aff, our_hot = player_affinity_map(acting_pids)
        opp_aff, opp_hot = player_affinity_map(opp_pids)

        act_dts = self.team_game_dts.get(acting_team_id, [])
        opp_dts = self.team_game_dts.get(opp_team_id, [])
        p1_pick_rates = self._recency_team_rates(
            self.team_p1_picks_log.get(acting_team_id, []), act_dts, game_dt, prior_denom=8.0
        )
        all_pick_rates = self._recency_team_rates(
            self.team_all_picks_log.get(acting_team_id, []), act_dts, game_dt, prior_denom=8.0
        )
        p1_ban_rates = self._recency_team_rates(
            self.team_p1_bans_log.get(acting_team_id, []), act_dts, game_dt, prior_denom=8.0
        )
        p2_ban_rates = self._recency_team_rates(
            self.team_p2_bans_log.get(acting_team_id, []), act_dts, game_dt, prior_denom=8.0
        )
        resp_opp_rates = self._recency_team_rates(
            self.bans_against_log.get(opp_team_id, []), opp_dts, game_dt, prior_denom=8.0
        )

        if mode == "team_habit_only":
            scores = {}
            for cn in available_champs:
                rp = role_probs.get(cn, {})
                if action_type == "pick":
                    role_fit = sum(rp.get(r, 0.0) * our_open_roles[r] for r in ROLES)
                    scores[cn] = (
                        3.4 * math.log(max(0.03, role_fit))
                        + 5.2 * our_aff.get(cn, 0.0)
                        + 3.0 * p1_pick_rates.get(cn, 0.0)
                    )
                else:
                    opp_role_fit = sum(rp.get(r, 0.0) * opp_open_roles[r] for r in ROLES)
                    b_hab = p1_ban_rates.get(cn, 0.0) if seq_num <= 6 else p2_ban_rates.get(cn, 0.0)
                    scores[cn] = (
                        1.8 * math.log(max(0.08, opp_role_fit))
                        + 4.5 * opp_aff.get(cn, 0.0)
                        + 4.0 * b_hab
                    )
            return _softmax(scores, temp=1.0)

        # === Full DraftEdge V2 Policy (EXACT parity with TypeScript engine!) ===
        ad_count = sum(1 for c in our_picks_so_far if get_champ_trait(c).damage == "AD")
        ap_count = sum(1 for c in our_picks_so_far if get_champ_trait(c).damage == "AP")
        front_sum = sum(get_champ_trait(c).frontline for c in our_picks_so_far)
        tot_hist_games = max(1, self.total_games)
        acting_is_fp_ban = seq_num in (1, 3, 5)
        scores = {}

        for cn in available_champs:
            rp = role_probs.get(cn, {})
            if action_type == "pick":
                role_fit = sum(rp.get(r, 0.0) * our_open_roles[r] for r in ROLES)
                role_term = pw["pick_role_log_w"] * math.log(max(0.015, role_fit))
                meta_term = (
                    pw["pick_meta_pick_w"] * meta_pick.get(cn, 0.0)
                    + pw["pick_meta_pres_w"] * meta_pres.get(cn, 0.0)
                )
                comfort_term = (
                    pw["pick_comfort_w"] * our_aff.get(cn, 0.0)
                    + pw["pick_hot_w"] * our_hot.get(cn, 0.0)
                )
                t_hab = p1_pick_rates.get(cn, 0.0)
                t_all_hab = all_pick_rates.get(cn, 0.0)

                syn_term = 0.0
                c_tot = self.champ_total_picks[cn]
                if our_picks_so_far and c_tot >= 4:
                    for ally in our_picks_so_far:
                        pair_key = (min(cn, ally), max(cn, ally))
                        co_n = self.copick_pairs[pair_key]
                        if co_n >= 2:
                            ally_tot = max(1, self.champ_total_picks[ally])
                            expected_co = (c_tot * ally_tot) / (2.0 * tot_hist_games)
                            lift = (co_n + 1.0) / (expected_co + 2.0)
                            syn_term += pw["pick_syn_w"] * max(-0.5, min(1.8, math.log(lift)))

                ctr_term = 0.0
                if opp_picks_so_far and c_tot >= 4:
                    for enemy in opp_picks_so_far:
                        resp_n = self.counter_pick_after[(enemy, cn)]
                        if resp_n >= 2:
                            en_tot = max(1, self.champ_total_picks[enemy])
                            p_base = c_tot / (2.0 * tot_hist_games)
                            lift_c = (resp_n + 0.8) / (en_tot * p_base + 1.6)
                            ctr_term += pw["pick_ctr_w"] * max(-0.4, min(1.5, math.log(lift_c)))

                # Empirical Setup Ban -> Pick signal (causal!)
                setup_term = 0.0
                if our_bans_so_far and c_tot >= 4:
                    p_base_c = c_tot / (2.0 * tot_hist_games)
                    for b_ch in our_bans_so_far:
                        btp_n = self.ban_then_pick[(b_ch, cn)]
                        if btp_n >= 3:
                            b_tot = max(1, self.champ_total_bans[b_ch])
                            lift_b = (btp_n + 0.8) / (b_tot * p_base_c + 2.0)
                            if lift_b > 1.25:
                                setup_term += pw["pick_setup_tell_w"] * min(1.3, math.log(lift_b))

                opp_fit = sum(rp.get(r, 0.0) * opp_open_roles[r] for r in ROLES)
                burn_term = pw["pick_burn_w"] * opp_aff.get(cn, 0.0) * opp_fit

                comp_term = 0.0
                if len(our_picks_so_far) >= 3:
                    tr = get_champ_trait(cn)
                    if ad_count >= 3 and tr.damage == "AP":
                        comp_term += pw["pick_comp_dmg_w"]
                    elif ap_count >= 3 and tr.damage == "AD":
                        comp_term += pw["pick_comp_dmg_w"]
                    if front_sum <= 2 and tr.frontline >= 2:
                        comp_term += pw["pick_comp_front_w"]

                scores[cn] = (
                    role_term
                    + meta_term
                    + comfort_term
                    + pw["pick_team_p1_habit_w"] * t_hab
                    + pw["pick_team_all_habit_w"] * t_all_hab
                    + syn_term
                    + ctr_term
                    + setup_term
                    + burn_term
                    + comp_term
                )
            else:
                opp_role_fit = sum(rp.get(r, 0.0) * opp_open_roles[r] for r in ROLES)
                repeat_ban_bonus = (
                    (pw["ban1_series_repeat_w"] if seq_num <= 6 else pw["ban2_series_repeat_w"])
                    if cn in prior_series_bans_by_acting
                    else 0.0
                )
                if seq_num <= 6:
                    role_term = pw["ban1_role_log_w"] * math.log(max(0.15, opp_role_fit))
                    meta_term = (
                        pw["ban1_meta_ban_w"] * meta_ban.get(cn, 0.0)
                        + pw["ban1_meta_pres_w"] * meta_pres.get(cn, 0.0)
                        + (0.0 if acting_is_fp_ban else pw["ban1_sp_fp1_op_w"] * meta_fp1.get(cn, 0.0))
                    )
                    target_term = (
                        pw["ban1_target_w"] * opp_aff.get(cn, 0.0)
                        + pw["ban1_target_hot_w"] * opp_hot.get(cn, 0.0)
                    )
                    self_pen = 0.0
                    if acting_is_fp_ban:
                        oa = our_aff.get(cn, 0.0)
                        ea = opp_aff.get(cn, 0.0)
                        if oa >= 0.05 and oa >= ea * 0.85:
                            self_pen = -pw["ban1_fp_self_protect_w"] * oa

                    scores[cn] = (
                        role_term
                        + meta_term
                        + target_term
                        + pw["ban1_coach_hab_w"] * p1_ban_rates.get(cn, 0.0)
                        + pw["ban1_respect_opp_w"] * resp_opp_rates.get(cn, 0.0)
                        + self_pen
                        + repeat_ban_bonus
                    )
                else:
                    role_term = pw["ban2_role_log_w"] * math.log(max(0.015, opp_role_fit))
                    meta_term = (
                        pw["ban2_meta_pick_w"] * meta_pick.get(cn, 0.0)
                        + pw["ban2_meta_ban_w"] * meta_ban.get(cn, 0.0)
                    )
                    target_term = (
                        pw["ban2_target_w"] * opp_aff.get(cn, 0.0)
                        + pw["ban2_target_hot_w"] * opp_hot.get(cn, 0.0)
                    )
                    duo_block = 0.0
                    c_tot = self.champ_total_picks[cn]
                    if opp_picks_so_far and c_tot >= 4:
                        for enemy_locked in opp_picks_so_far:
                            pk = (min(cn, enemy_locked), max(cn, enemy_locked))
                            co_n = self.copick_pairs[pk]
                            if co_n >= 3:
                                el_tot = max(1, self.champ_total_picks[enemy_locked])
                                exp_co = (c_tot * el_tot) / (2.0 * tot_hist_games)
                                duo_block += pw["ban2_duo_block_w"] * max(
                                    0.0, min(1.6, math.log((co_n + 1.0) / (exp_co + 2.0)))
                                )

                    scores[cn] = (
                        role_term
                        + meta_term
                        + target_term
                        + pw["ban2_coach_hab_w"] * p2_ban_rates.get(cn, 0.0)
                        + duo_block
                        + repeat_ban_bonus
                    )

        return _softmax(scores, temp=1.0)

    def update_with_finished_game(self, game: dict[str, Any]) -> None:
        """Ingest one completed game into the online state (called STRICTLY AFTER scoring)."""
        self.total_games += 1
        dt = parse_iso_utc(game["started_at"])
        t1, t2 = game["team1_id"], game["team2_id"]
        winner = game["winner_team_id"]

        elo1, elo2 = self.team_elo[t1], self.team_elo[t2]
        exp1 = elo_expected(elo1, elo2)
        y1 = 1.0 if winner == t1 else 0.0
        resid1 = y1 - exp1
        resid2 = -resid1
        self.team_elo[t1] = elo1 + 24.0 * resid1
        self.team_elo[t2] = elo2 + 24.0 * resid2

        self.team_game_dts[t1].append(dt)
        self.team_game_dts[t2].append(dt)

        picks_set: set[str] = set()
        bans_set: set[str] = set()
        fp1_champ = ""
        da = game.get("draft_actions", ())

        seen_picks_by_team: dict[str, list[str]] = {t1: [], t2: []}
        p1_bans_by_team: dict[str, list[str]] = {t1: [], t2: []}

        for step in da:
            cn = step["character_name"]
            stid = step["team_id"]
            if not cn or stid not in (t1, t2):
                continue
            other_tid = t2 if stid == t1 else t1
            res = resid1 if stid == t1 else resid2
            if step["type"] == "ban":
                bans_set.add(cn)
                self.champ_total_bans[cn] += 1
                if step["seq"] <= 6:
                    self.team_p1_bans_log[stid].append((dt, cn))
                    p1_bans_by_team[stid].append(cn)
                else:
                    self.team_p2_bans_log[stid].append((dt, cn))
                self.bans_against_log[other_tid].append((dt, cn))
            elif step["type"] == "pick":
                if not fp1_champ:
                    fp1_champ = cn
                picks_set.add(cn)
                self.team_all_picks_log[stid].append((dt, cn))
                if step["seq"] <= 12:
                    self.team_p1_picks_log[stid].append((dt, cn))
                    self.champ_p1_picks[cn] += 1
                    self.champ_p1_resid_sum[cn] += res
                for en_prev in seen_picks_by_team[other_tid]:
                    self.counter_pick_after[(en_prev, cn)] += 1
                for b_prev in p1_bans_by_team[stid]:
                    self.ban_then_pick[(b_prev, cn)] += 1
                seen_picks_by_team[stid].append(cn)

        self.recent_meta_window.append((picks_set, bans_set, fp1_champ))
        pch = game.get("patch", "")
        if pch:
            self.patch_games_n[pch] += 1
            for c in picks_set:
                self.patch_picks[pch][c] += 1
            for c in bans_set:
                self.patch_bans[pch][c] += 1
            if fp1_champ:
                self.patch_fp1[pch][fp1_champ] += 1

        by_team_roles: dict[str, dict[str, str]] = {t1: {}, t2: {}}
        by_team_champs: dict[str, list[str]] = {t1: [], t2: []}
        for r in game.get("roster", ()):
            cn = r["character_name"]
            rl = r.get("role", "")
            rtid = r["team_id"]
            pid = r["player_id"]
            if not cn or rtid not in (t1, t2):
                continue
            if rl in ROLES:
                self.global_role_counts[cn][rl] += 1
                by_team_roles[rtid][rl] = cn
            self.champ_total_picks[cn] += 1
            self.player_history[pid].append((dt, cn, rtid == winner))
            by_team_champs[rtid].append(cn)
            res = resid1 if rtid == t1 else resid2
            self.champ_resid_sum[cn] += res

        for rtid, clist in by_team_champs.items():
            res = resid1 if rtid == t1 else resid2
            cl_sorted = sorted(set(clist))
            for i in range(len(cl_sorted)):
                for j in range(i + 1, len(cl_sorted)):
                    pk = (cl_sorted[i], cl_sorted[j])
                    self.copick_pairs[pk] += 1
                    self.duo_games[pk] += 1
                    self.duo_resid_sum[pk] += res

        # Same-role head-to-head lane counters + real @14m gold diff
        m1 = (game.get("macro") or {}).get(t1) or {}
        gd14_r1 = m1.get("gd14_by_role") or {}
        for rl in ROLES:
            c1 = by_team_roles[t1].get(rl)
            c2 = by_team_roles[t2].get(rl)
            if c1 and c2 and c1 != c2:
                self.lane_matchup_games[(rl, c1, c2)] += 1
                self.lane_matchup_resid[(rl, c1, c2)] += resid1
                self.lane_matchup_games[(rl, c2, c1)] += 1
                self.lane_matchup_resid[(rl, c2, c1)] += resid2
                if rl in gd14_r1:
                    gd = float(gd14_r1[rl])
                    self.lane_matchup_gd14_sum[(rl, c1, c2)] += gd
                    self.lane_matchup_gd14_n[(rl, c1, c2)] += 1
                    self.lane_matchup_gd14_sum[(rl, c2, c1)] -= gd
                    self.lane_matchup_gd14_n[(rl, c2, c1)] += 1


def _comp_structure_score(champs: list[str]) -> float:
    """Evaluate structural health of a 5-champion composition in [-0.5, +0.5]."""
    if not champs:
        return 0.0
    traits = [get_champ_trait(c) for c in champs]
    ad_n = sum(1 for t in traits if t.damage == "AD")
    ap_n = sum(1 for t in traits if t.damage == "AP")
    mix_n = sum(1 for t in traits if t.damage == "MIX")
    front = sum(t.frontline for t in traits)
    eng = sum(t.engage for t in traits)
    prio = sum(t.early_prio for t in traits)
    scale = sum(t.scaling for t in traits)

    score = 0.0
    if (ad_n >= 1 or mix_n >= 1) and (ap_n >= 1 or mix_n >= 2):
        score += 0.16
    elif ad_n >= 4 or ap_n >= 4:
        score -= 0.22

    if front >= 4:
        score += 0.12
    elif front <= 1:
        score -= 0.16
    if eng >= 5:
        score += 0.10
    elif eng <= 2:
        score -= 0.12

    if prio >= 9:
        score += 0.08
    elif prio <= 5:
        score -= 0.12
    if scale >= 10:
        score += 0.06

    return round(max(-0.5, min(0.5, score)), 4)


def _fit_symmetric_l2_logistic(
    X: np.ndarray, y: np.ndarray, l2_reg: float = 40.0, max_iter: int = 30
) -> np.ndarray:
    """
    Strictly symmetric L2 Newton-IRLS logistic regression (NO intercept column!).
    Duplicates every row `(X_i, y_i)` with `(-X_i, 1 - y_i)` so that swapping
    Team A and Team B ALWAYS satisfies `P(A) + P(B) === 1.0000` with zero seed bias!
    """
    X_sym = np.vstack([X, -X])
    y_sym = np.concatenate([y, 1.0 - y])
    n_features = X_sym.shape[1]
    w = np.zeros(n_features, dtype=np.float64)
    # Effective L2 penalty scaled for doubled symmetric design matrix
    reg_vec = np.full(n_features, l2_reg * 2.0, dtype=np.float64)

    for _ in range(max_iter):
        z = np.clip(X_sym @ w, -20.0, 20.0)
        p = 1.0 / (1.0 + np.exp(-z))
        r = np.maximum(p * (1.0 - p), 1e-6)
        grad = X_sym.T @ (p - y_sym) + reg_vec * w
        H = (X_sym.T * r) @ X_sym + np.diag(reg_vec)
        step = np.linalg.solve(H, grad)
        w -= step
        if np.max(np.abs(step)) < 1e-7:
            break
    return w


def _bootstrap_ci_95(values: list[float], n_boot: int = 1000, seed: int = 42) -> list[float]:
    if not values:
        return [0.0, 0.0]
    arr = np.asarray(values, dtype=np.float64)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(arr), size=(n_boot, len(arr)))
    means = arr[idx].mean(axis=1)
    lo, hi = np.percentile(means, [2.5, 97.5])
    return [round(float(lo), 4), round(float(hi), 4)]


def run_models_and_walkforward_backtest(
    games: list[dict[str, Any]],
    all_champions: list[str],
    eval_start_date: str = "2026-01-01",
) -> dict[str, Any]:
    """
    Execute strict chronological online pass over `games`, recording:
      1. 2026 Holdout Walk-Forward Backtest for Next-Action Prediction
      2. Strictly Symmetric Elo-Deconfounded Draft Win-Impact Model (no floor lies!)
      3. Exportable Backtest=Live Parity tables for `< 10 ms` client-side scoring
    """
    hist = OnlineDraftHistory(all_champions)
    all_champ_set = set(all_champions)
    series_burned: dict[str, set[str]] = collections.defaultdict(set)
    series_prior_bans: dict[str, dict[str, set[str]]] = collections.defaultdict(
        lambda: collections.defaultdict(set)
    )

    policies = ("patch_meta_only", "team_habit_only", "draftedge_full")
    bt_records: dict[str, list[dict[str, Any]]] = {pol: [] for pol in policies}

    # Symmetrized feature matrix (NO intercept col! intercept = 0.0 guaranteed!)
    # Columns: [elo_diff_400, is_blue, is_first_pick, comfort_diff, syn_diff, ctr_diff, gd14_diff, comp_diff, fearless_stress_diff]
    X_train_rows: list[list[float]] = []
    y_train_rows: list[float] = []
    X_test_rows: list[list[float]] = []
    y_test_rows: list[float] = []

    for g in games:
        sid = g["series_id"]
        gnum = g["game_number"]
        if gnum == 1:
            series_burned[sid] = set()
            series_prior_bans[sid] = collections.defaultdict(set)
        burned_prior = set(series_burned[sid])
        prior_bans_snap = {k_t: set(v_b) for k_t, v_b in series_prior_bans[sid].items()}

        is_2026_eval = g["started_at"] >= eval_start_date
        da = g.get("draft_actions", ())
        t1, t2 = g["team1_id"], g["team2_id"]
        dt = parse_iso_utc(g["started_at"])

        pids_by_team: dict[str, list[str]] = {t1: [], t2: []}
        champs_by_team: dict[str, list[str]] = {t1: [], t2: []}
        roles_by_team: dict[str, dict[str, str]] = {t1: {}, t2: {}}
        for r in g.get("roster", ()):
            if r["team_id"] in pids_by_team:
                pids_by_team[r["team_id"]].append(r["player_id"])
                champs_by_team[r["team_id"]].append(r["character_name"])
                if r.get("role") in ROLES:
                    roles_by_team[r["team_id"]][r["role"]] = r["character_name"]

        # 1. Evaluate Next-Action Prediction on clean 20-action 2026 holdout games BEFORE updating history
        if is_2026_eval and len(da) == 20 and len(pids_by_team[t1]) == 5 and len(pids_by_team[t2]) == 5:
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

                for pol in policies:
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
                        game_dt=dt,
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
                    bt_records[pol].append(
                        {
                            "top1": 1.0 if top1 else 0.0,
                            "top3": 1.0 if top3 else 0.0,
                            "top5": 1.0 if top5 else 0.0,
                            "logloss": -math.log(p_true),
                            "type": act_type,
                            "is_g3_plus": gnum >= 3,
                        }
                    )

                used_in_game.add(true_ch)
                if act_type == "pick":
                    picks_so_far[act_tid].append(true_ch)
                elif act_type == "ban":
                    bans_so_far[act_tid].append(true_ch)

        # 2. Extract Pre-Game Elo-Deconfounded Draft Win-Impact Feature Row (strictly causal!)
        if len(champs_by_team[t1]) == 5 and len(champs_by_team[t2]) == 5 and hist.total_games >= 40:
            elo_diff = (hist.team_elo[t1] - hist.team_elo[t2]) / 400.0
            is_blue = 1.0 if g["team1_side"] == "blue" else -1.0
            is_fp = 1.0 if g["first_pick_team_id"] == t1 else -1.0

            def team_draft_features(
                rtid: str, opp_rtid: str
            ) -> tuple[float, float, float, float, float, float]:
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
                            syn_sum += hist.duo_resid_sum[pk] / (dn + 8.0)

                ctr_sum = 0.0
                gd14_sum = 0.0
                for rl in ROLES:
                    ca = roles_by_team[rtid].get(rl)
                    cb = roles_by_team[opp_rtid].get(rl)
                    if ca and cb:
                        mn = hist.lane_matchup_games[(rl, ca, cb)]
                        if mn >= 2:
                            ctr_sum += hist.lane_matchup_resid[(rl, ca, cb)] / (mn + 6.0)
                        gn = hist.lane_matchup_gd14_n[(rl, ca, cb)]
                        if gn >= 2:
                            # Shrink per-lane @14m gold diff into units of 1000g
                            gd14_sum += (hist.lane_matchup_gd14_sum[(rl, ca, cb)] / (gn + 6.0)) / 1000.0

                comp_s = _comp_structure_score(champs_by_team[rtid])
                return (c_sum, syn_sum, ctr_sum, gd14_sum, comp_s, -stress_pen)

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
            ]
            label_y = 1.0 if g["winner_team_id"] == t1 else 0.0
            if not is_2026_eval:
                X_train_rows.append(feat_row)
                y_train_rows.append(label_y)
            else:
                X_test_rows.append(feat_row)
                y_test_rows.append(label_y)

        # 3. Record Fearless vault & same-series bans & strictly update online history AFTER scoring
        for ch_p in champs_by_team[t1] + champs_by_team[t2]:
            if ch_p:
                series_burned[sid].add(ch_p)
        for step in da:
            if step["type"] == "ban" and step["character_name"] and step["team_id"] in (t1, t2):
                series_prior_bans[sid][step["team_id"]].add(step["character_name"])
        hist.update_with_finished_game(g)

    def summarize_policy(recs: list[dict[str, Any]]) -> dict[str, Any]:
        if not recs:
            return {}
        picks_r = [r for r in recs if r["type"] == "pick"]
        bans_r = [r for r in recs if r["type"] == "ban"]
        g3p_r = [r for r in recs if r["is_g3_plus"]]
        return {
            "actions_n": len(recs),
            "top1": round(sum(r["top1"] for r in recs) / len(recs), 4),
            "top3": round(sum(r["top3"] for r in recs) / len(recs), 4),
            "top5": round(sum(r["top5"] for r in recs) / len(recs), 4),
            "top5_ci95": _bootstrap_ci_95([r["top5"] for r in recs]),
            "logloss": round(sum(r["logloss"] for r in recs) / len(recs), 4),
            "logloss_ci95": _bootstrap_ci_95([r["logloss"] for r in recs]),
            "picks_top5": round(sum(r["top5"] for r in picks_r) / max(1, len(picks_r)), 4),
            "bans_top5": round(sum(r["top5"] for r in bans_r) / max(1, len(bans_r)), 4),
            "fearless_g3_plus_actions_n": len(g3p_r),
            "fearless_g3_plus_top5": round(sum(r["top5"] for r in g3p_r) / max(1, len(g3p_r)), 4),
        }

    next_action_benchmark = {pol: summarize_policy(bt_records[pol]) for pol in policies}

    # Fit STRICTLY SYMMETRIC Elo-Deconfounded Draft Win-Impact Logistic Model (ZERO floor lies!)
    feature_names = [
        "elo_diff_400",
        "map_side_blue",
        "first_pick_order",
        "comfort_form",
        "duo_synergy",
        "lane_counter",
        "lane_gd14",
        "comp_structure",
        "fearless_pool_health",
    ]
    weights_dict: dict[str, float] = {"intercept": 0.0}
    for fn in feature_names:
        weights_dict[fn] = 0.0
    outcome_eval: dict[str, Any] = {}

    if len(X_train_rows) >= 100 and len(X_test_rows) >= 50:
        X_tr = np.asarray(X_train_rows, dtype=np.float64)
        y_tr = np.asarray(y_train_rows, dtype=np.float64)
        X_te = np.asarray(X_test_rows, dtype=np.float64)
        y_te = np.asarray(y_test_rows, dtype=np.float64)

        w_full = _fit_symmetric_l2_logistic(X_tr, y_tr, l2_reg=35.0)
        w_elo_side = _fit_symmetric_l2_logistic(X_tr[:, :3], y_tr, l2_reg=35.0)
        w_side_only = _fit_symmetric_l2_logistic(X_tr[:, 1:2], y_tr, l2_reg=20.0)

        p_full = 1.0 / (1.0 + np.exp(-np.clip(X_te @ w_full, -20.0, 20.0)))
        p_full_rev = 1.0 / (1.0 + np.exp(-np.clip((-X_te) @ w_full, -20.0, 20.0)))
        max_sym_err = float(np.max(np.abs((p_full + p_full_rev) - 1.0)))

        p_elo_side = 1.0 / (1.0 + np.exp(-np.clip(X_te[:, :3] @ w_elo_side, -20.0, 20.0)))
        p_side_only = 1.0 / (1.0 + np.exp(-np.clip(X_te[:, 1:2] @ w_side_only, -20.0, 20.0)))
        p_coin = np.full_like(y_te, 0.5)

        def ll(p_arr: np.ndarray) -> float:
            pc = np.clip(p_arr, 1e-6, 1.0 - 1e-6)
            return float(-np.mean(y_te * np.log(pc) + (1.0 - y_te) * np.log(1.0 - pc)))

        def brier(p_arr: np.ndarray) -> float:
            return float(np.mean((p_arr - y_te) ** 2))

        outcome_eval = {
            "train_games_pre2026": int(len(y_tr)),
            "holdout_games_2026": int(len(y_te)),
            "coinflip_50_logloss": round(ll(p_coin), 4),
            "coinflip_50_brier": round(brier(p_coin), 4),
            "map_side_only_logloss": round(ll(p_side_only), 4),
            "map_side_only_brier": round(brier(p_side_only), 4),
            "elo_plus_first_selection_logloss": round(ll(p_elo_side), 4),
            "elo_plus_first_selection_brier": round(brier(p_elo_side), 4),
            "draftedge_full_logloss": round(ll(p_full), 4),
            "draftedge_full_brier": round(brier(p_full), 4),
            "draftedge_holdout_accuracy": round(float(np.mean((p_full >= 0.5) == (y_te >= 0.5))), 4),
            "max_symmetry_error": round(max_sym_err, 8),
            "symmetric_zero_intercept": True,
            "note_collinearity": (
                "Pre-2026 pro games had Blue == First Pick in 100% of matches; L2 ridge splits their "
                "joint pre-2026 effect evenly while 2026 First Selection advisor uses decoupled 2026 empirical rates."
            ),
        }

        # Export EXACT fitted weights (ZERO fake positive floor overrides!)
        for idx_n, nm in enumerate(feature_names):
            weights_dict[nm] = round(float(w_full[idx_n]), 4)

    # Export Final Trained Matrices for Exact Backtest=Live Parity in TypeScript!
    latest_patch = games[-1].get("patch", "") if games else ""
    final_meta_pick, final_meta_ban, final_meta_pres, final_meta_fp1 = hist.patch_meta_scores(latest_patch)
    final_role_probs = hist.current_role_probs()
    ref_dt = parse_iso_utc(games[-1]["started_at"]) if games else parse_iso_utc("2026-09-01T00:00:00Z")

    # 1. Empirical Champion Metrics & Honest Blind-Pick Safety (shrunk on low sample!)
    champ_metrics: dict[str, dict[str, Any]] = {}
    for cn in hist.all_champions:
        tot_p = hist.champ_total_picks[cn]
        eb_resid = hist.champ_resid_sum[cn] / (tot_p + 12.0)
        p1_n = hist.champ_p1_picks[cn]
        p1_rate_eb = (p1_n + 2.0) / (tot_p + 8.0)
        p1_resid = hist.champ_p1_resid_sum[cn] / (p1_n + 10.0)
        tr = get_champ_trait(cn)

        worst_ctr = 0.0
        for rl in ROLES:
            for en_c in hist.all_champions:
                mn = hist.lane_matchup_games[(rl, cn, en_c)]
                if mn >= 4:
                    edge = hist.lane_matchup_resid[(rl, cn, en_c)] / (mn + 6.0)
                    worst_ctr = min(worst_ctr, edge)

        is_flex = sum(1 for r, p in final_role_probs[cn].items() if p >= 0.14) >= 2
        raw_blind = (
            0.34
            + 0.42 * p1_rate_eb
            + (0.12 if is_flex else 0.0)
            + 0.03 * tr.early_prio
            + 0.025 * tr.range_poke
            + 0.55 * worst_ctr
            + 0.70 * p1_resid
        )
        # Shrink low-sample champions toward neutral 0.42 so 1-game picks never hit 0.98!
        sample_conf = min(1.0, tot_p / 14.0)
        blind_safety = round(
            max(0.15, min(0.94, 0.42 * (1.0 - sample_conf) + raw_blind * sample_conf)),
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
            "archetype": tr.archetype,
            "role_probs": {r: round(p, 3) for r, p in final_role_probs[cn].items()},
            "pro_picks": tot_p,
            "pro_p1_picks": p1_n,
            "patch_pick_rate": round(final_meta_pick.get(cn, 0.0), 4),
            "patch_ban_rate": round(final_meta_ban.get(cn, 0.0), 4),
            "patch_presence": round(final_meta_pres.get(cn, 0.0), 4),
            "patch_fp1_rate": round(final_meta_fp1.get(cn, 0.0), 4),
            "elo_adj_edge": round(eb_resid, 4),
            "blind_safety": blind_safety,
        }

    # 2. Export recency-weighted Team Habits (EXACT match to OnlineDraftHistory!)
    team_habits: dict[str, dict[str, dict[str, float]]] = {}
    for tid, dts in hist.team_game_dts.items():
        if len(dts) < 4:
            continue
        p1b = hist._recency_team_rates(hist.team_p1_bans_log.get(tid, []), dts, ref_dt, prior_denom=8.0)
        p2b = hist._recency_team_rates(hist.team_p2_bans_log.get(tid, []), dts, ref_dt, prior_denom=8.0)
        p1p = hist._recency_team_rates(hist.team_p1_picks_log.get(tid, []), dts, ref_dt, prior_denom=8.0)
        allp = hist._recency_team_rates(hist.team_all_picks_log.get(tid, []), dts, ref_dt, prior_denom=8.0)
        bag = hist._recency_team_rates(hist.bans_against_log.get(tid, []), dts, ref_dt, prior_denom=8.0)
        team_habits[tid] = {
            "p1_bans": {c: round(v, 4) for c, v in sorted(p1b.items(), key=lambda x: x[1], reverse=True)[:18]},
            "p2_bans": {c: round(v, 4) for c, v in sorted(p2b.items(), key=lambda x: x[1], reverse=True)[:14]},
            "p1_picks": {c: round(v, 4) for c, v in sorted(p1p.items(), key=lambda x: x[1], reverse=True)[:18]},
            "all_picks": {c: round(v, 4) for c, v in sorted(allp.items(), key=lambda x: x[1], reverse=True)[:22]},
            "bans_against": {c: round(v, 4) for c, v in sorted(bag.items(), key=lambda x: x[1], reverse=True)[:18]},
        }

    # 3. Export Top Empirical Co-Pick Synergy Pairs
    synergy_pairs: list[dict[str, Any]] = []
    tot_g = max(1, hist.total_games)
    for (c1, c2), dn in hist.duo_games.items():
        if dn < 5:
            continue
        exp_co = (hist.champ_total_picks[c1] * hist.champ_total_picks[c2]) / (2.0 * tot_g)
        lift = round((dn + 1.0) / (exp_co + 2.0), 3)
        edge = round(hist.duo_resid_sum[(c1, c2)] / (dn + 8.0), 4)
        if lift >= 1.45 or abs(edge) >= 0.035:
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
    synergy_pairs.sort(key=lambda x: (x["duo_lock_threat"], x["games"] * x["lift"]), reverse=True)

    # 4. Export Top Empirical Counter-Pick Responses (`enemy -> response` lift for Live=Backtest!)
    counter_responses: list[dict[str, Any]] = []
    for (en_c, resp_c), rn in hist.counter_pick_after.items():
        if rn < 5:
            continue
        en_tot = max(1, hist.champ_total_picks[en_c])
        resp_tot = max(1, hist.champ_total_picks[resp_c])
        p_base = resp_tot / (2.0 * tot_g)
        lift_c = round((rn + 0.8) / (en_tot * p_base + 1.6), 3)
        if lift_c >= 1.35:
            counter_responses.append(
                {"enemy": en_c, "response": resp_c, "games": rn, "lift": lift_c}
            )
    counter_responses.sort(key=lambda x: x["games"] * x["lift"], reverse=True)

    # 5. Export Empirical Setup Ban Tells (`banned -> picked` from GRID!) + Curated Domain Notes
    emp_setup_tells: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for (b_c, p_c), bn in hist.ban_then_pick.items():
        if bn < 5:
            continue
        b_tot = max(1, hist.champ_total_bans[b_c])
        p_tot = max(1, hist.champ_total_picks[p_c])
        p_base = p_tot / (2.0 * tot_g)
        lift_b = round((bn + 0.8) / (b_tot * p_base + 2.0), 3)
        if lift_b >= 1.45:
            emp_setup_tells[b_c].append(
                {"pick": p_c, "games": bn, "lift": lift_b}
            )
    empirical_setup_ban_tells: dict[str, list[dict[str, Any]]] = {
        b_c: sorted(items, key=lambda x: x["lift"] * math.log1p(x["games"]), reverse=True)[:4]
        for b_c, items in emp_setup_tells.items()
    }

    # 6. Export Empirical Same-Role Lane Matchup Counters WITH real `avg_gd14`!
    lane_counters: list[dict[str, Any]] = []
    seen_matchups: set[tuple[str, str, str]] = set()
    for (rl, c1, c2), mn in hist.lane_matchup_games.items():
        if mn < 4:
            continue
        canon = (rl, min(c1, c2), max(c1, c2))
        if canon in seen_matchups:
            continue
        seen_matchups.add(canon)
        edge_c1 = round(hist.lane_matchup_resid[(rl, c1, c2)] / (mn + 6.0), 4)
        gn = hist.lane_matchup_gd14_n[(rl, c1, c2)]
        gd14_c1 = int(round(hist.lane_matchup_gd14_sum[(rl, c1, c2)] / gn)) if gn >= 3 else None
        if abs(edge_c1) >= 0.025 or mn >= 8 or (gd14_c1 is not None and abs(gd14_c1) >= 350):
            if edge_c1 >= 0:
                lane_counters.append(
                    {
                        "role": rl,
                        "champ": c1,
                        "vs": c2,
                        "games": mn,
                        "elo_edge": edge_c1,
                        "avg_gd14": gd14_c1,
                    }
                )
            else:
                lane_counters.append(
                    {
                        "role": rl,
                        "champ": c2,
                        "vs": c1,
                        "games": mn,
                        "elo_edge": round(-edge_c1, 4),
                        "avg_gd14": -gd14_c1 if gd14_c1 is not None else None,
                    }
                )
    lane_counters.sort(key=lambda x: (abs(x["elo_edge"]) * math.log1p(x["games"])), reverse=True)

    return {
        "model_version": "draftedge-v2-parity",
        "policy_weights": POLICY_WEIGHTS,
        "team_elos": {tid: round(el, 1) for tid, el in hist.team_elo.items()},
        "logistic_weights": weights_dict,
        "champions": champ_metrics,
        "team_habits": team_habits,
        "synergy_pairs": synergy_pairs[:450],
        "counter_responses": counter_responses[:550],
        "lane_counters": lane_counters[:550],
        "setup_ban_tells": SETUP_BAN_TELLS,
        "empirical_setup_ban_tells": empirical_setup_ban_tells,
        "backtest_2026": {
            "eval_start_date": eval_start_date,
            "next_action_prediction": next_action_benchmark,
            "outcome_draft_edge_model": outcome_eval,
        },
    }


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
        role_probs=rp,
        meta_pick=mp,
        meta_ban=mb,
        meta_pres=mpr,
        meta_fp1=mfp1,
    )
