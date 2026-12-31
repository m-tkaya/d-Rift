"""
Strictly Causal Online Draft State & V4.1 Feature Extractor (`OnlineDraftHistory`).
Maintains rolling Elo, 72-day decayed player comfort, team/coach habits, patch-window meta,
2v2 synergy & lane counter lifts, and zero-leakage feature extraction for Python===TS===MCP parity.
"""

from __future__ import annotations

import collections
import math
from collections import Counter, deque
from typing import Any, Optional

import numpy as np

from .coaching_registry import is_promotion_event
from .policy_core import (
    BAN1_V4_FEATURES,
    BAN2_V4_FEATURES,
    PICK1_V4_FEATURES,
    PICK2_V4_FEATURES,
    POLICY_WEIGHTS,
    _softmax,
    apply_residual_gbdt_to_logits,
    compute_owner_remaining_pool_share,
    compute_role_avail_meta_share,
    elo_expected,
    infer_open_roles_distribution,
    log_sub,
)
from .ontology import ROLES, get_champ_trait
from .stats_utils import parse_iso_utc, parse_patch_tuple, recency_weight, shrink_role_counts

class OnlineDraftHistory:
    """
    Strictly causal (online) accumulator of pro match history.
    Updated ONLY after predicting/evaluating a game, guaranteeing zero future leakage.
    """

    def __init__(self, all_champions: list[str], team_tiers: Optional[dict] = None) -> None:
        self.all_champions = sorted(all_champions)
        self.team_tiers = team_tiers or {}
        self.total_games = 0
        self.recent_meta_window: deque[tuple[set[str], set[str], str, str, str]] = deque(
            maxlen=int(POLICY_WEIGHTS["meta_window_games"])
        )
        self.global_role_counts: dict[str, Counter[str]] = collections.defaultdict(Counter)
        # Same counts with a 45-day half-life (chosen on 2025-H2 log-loss only) and for the current season only.
        self.decayed_role_counts: dict[str, dict[str, float]] = collections.defaultdict(dict)
        self.season_role_counts: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.last_role_dt: Optional[Any] = None
        self.player_history: dict[str, list[tuple[Any, str, bool]]] = collections.defaultdict(list)

        self.team_p1_bans_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_p2_bans_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_p1_picks_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_all_picks_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_blocked_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.bans_against_log: dict[str, list[tuple[Any, str]]] = collections.defaultdict(list)
        self.team_game_dts: dict[str, list[Any]] = collections.defaultdict(list)

        # Causal per-patch Tier-1 meta counters
        self.patch_games_n: Counter[str] = Counter()
        self.patch_picks: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.patch_bans: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.patch_fp1: dict[str, Counter[str]] = collections.defaultdict(Counter)

        # Empirical pairs: co-pick synergy, counter-pick response, and season-stratified setup ban->pick
        self.copick_pairs: Counter[tuple[str, str]] = Counter()
        self.champ_total_picks: Counter[str] = Counter()
        self.champ_total_bans: Counter[str] = Counter()
        self.champ_p1_picks: Counter[str] = Counter()
        self.champ_p1_resid_sum: dict[str, float] = collections.defaultdict(float)
        # Pro pick-slot (1..10) & true same-role blind-pick telemetry (Drafter.lol + Prolytics standard)
        self.champ_pick_slot_sum: dict[str, float] = collections.defaultdict(float)
        self.champ_pick_slot_n: Counter[str] = Counter()
        self.champ_blind_games: Counter[str] = Counter()
        self.champ_blind_wins: Counter[str] = Counter()
        self.champ_blind_resid_sum: dict[str, float] = collections.defaultdict(float)
        self.counter_pick_after: Counter[tuple[str, str]] = Counter()
        self.champ_opp_picks_after: Counter[str] = Counter()

        # Patch-major stratified setup ban -> pick (prevents 2025 era co-occurrence artifacts!)
        self.ban_then_pick_by_major: dict[int, Counter[tuple[str, str]]] = collections.defaultdict(Counter)
        self.p1_bans_by_major: dict[int, Counter[str]] = collections.defaultdict(Counter)
        self.picks_by_major: dict[int, Counter[str]] = collections.defaultdict(Counter)
        self.games_by_major: Counter[int] = Counter()

        # Team Elo (Tier-1 init 1500.0, Tier-2 init 1380.0!) & Elo-adjusted residuals + GD@14
        self.team_elo: dict[str, float] = {}
        self.champ_resid_sum: dict[str, float] = collections.defaultdict(float)
        self.duo_resid_sum: dict[tuple[str, str], float] = collections.defaultdict(float)
        self.duo_games: Counter[tuple[str, str]] = Counter()
        self.lane_matchup_resid: dict[tuple[str, str, str], float] = collections.defaultdict(float)
        self.lane_matchup_games: Counter[tuple[str, str, str]] = Counter()
        self.lane_matchup_wins: Counter[tuple[str, str, str]] = Counter()
        self.lane_matchup_gd14_sum: dict[tuple[str, str, str], float] = collections.defaultdict(float)
        self.lane_matchup_gd14_n: Counter[tuple[str, str, str]] = Counter()

        # Strictly intra-game caches (cleared in `update_with_finished_game` so results remain
        # 100% bit-for-bit identical while eliminating 20x-40x redundant scans across 20 draft turns).
        self._team_rates_cache: dict[tuple[str, str, Any, float], dict[str, float]] = {}
        self._player_aff_cache: dict[tuple[str, Any], tuple[dict[str, float], dict[str, float]]] = {}
        self._syn_lift_cache: dict[tuple[str, str], float] = {}
        self._ctr_lift_cache: dict[tuple[str, str], float] = {}
        self._setup_lift_cache: dict[tuple[str, str, int], float] = {}
        self._trait_cache: dict[str, Any] = {cn: get_champ_trait(cn) for cn in self.all_champions}

    def get_elo(self, tid: str) -> float:
        if tid not in self.team_elo:
            self.team_elo[tid] = 1380.0 if self.team_tiers.get(tid) == "tier2" else 1500.0
        return self.team_elo[tid]

    @staticmethod
    def prior_role_weights(pri: tuple[str, ...]) -> dict[str, float]:
        if len(pri) == 1:
            return {pri[0]: 3.0}
        if len(pri) == 2:
            return {pri[0]: 2.16, pri[1]: 0.84}
        if len(pri) == 3:
            return {pri[0]: 1.74, pri[1]: 0.84, pri[2]: 0.42}
        share = 3.0 / max(1, len(pri))
        return {r: share for r in pri}

    def _advance_role_clock(self, dt: Any) -> None:
        """Decay role counts up to `dt` and start a fresh season table when the year turns."""
        if self.last_role_dt is not None:
            factor = recency_weight(
                self.last_role_dt, dt, half_life_days=float(POLICY_WEIGHTS["role_half_life_days"])
            )
            for counts in self.decayed_role_counts.values():
                for r in counts:
                    counts[r] *= factor
            if dt.year > self.last_role_dt.year:
                self.season_role_counts.clear()
            dt = max(dt, self.last_role_dt)
        self.last_role_dt = dt

    def current_role_probs(self) -> dict[str, dict[str, float]]:
        """Policy role table: recent role counts, pulled toward career shares."""
        kappa = float(POLICY_WEIGHTS["role_career_kappa"])
        return {
            cn: shrink_role_counts(self.decayed_role_counts.get(cn, {}), career, kappa)
            for cn, career in self.career_role_probs().items()
        }

    def active_role_probs(self) -> dict[str, dict[str, float]]:
        """Role-gate table: this season's role counts, pulled toward career shares."""
        return {
            cn: shrink_role_counts(self.season_role_counts.get(cn, {}), career)
            for cn, career in self.career_role_probs().items()
        }

    def career_role_probs(self) -> dict[str, dict[str, float]]:
        out: dict[str, dict[str, float]] = {}
        for cn in self.all_champions:
            cnt = self.global_role_counts[cn]
            tot = sum(cnt.values())
            pri = get_champ_trait(cn).prior_roles
            denom = tot + 3.0
            if tot == 0:
                pri_w = self.prior_role_weights(pri)
                out[cn] = {r: pri_w.get(r, 0.0) / denom for r in ROLES}
            else:
                pri_share = 3.0 / max(1, len(pri))
                out[cn] = {
                    r: (cnt[r] + (pri_share if r in pri else 0.0)) / denom
                    for r in ROLES
                }
        return out

    def patch_meta_scores(
        self, current_patch: str = ""
    ) -> tuple[dict[str, float], dict[str, float], dict[str, float], dict[str, float]]:
        """Team-capped (<=20% per team) recency-decayed Tier-1 rolling meta + causal current-patch blend."""
        win_len = len(self.recent_meta_window)
        t_counts: Counter[str] = Counter()
        for _ps, _bs, _fp, t1, t2 in self.recent_meta_window:
            t_counts[t1] += 1
            t_counts[t2] += 1
        team_cap = max(8.0, win_len * 0.20)
        meta_hl = float(POLICY_WEIGHTS.get("meta_half_life_games", 20.0))

        pick_r: dict[str, float] = collections.defaultdict(float)
        ban_r: dict[str, float] = collections.defaultdict(float)
        fp1_r: dict[str, float] = collections.defaultdict(float)
        w_sum = 0.0
        for idx, (pset, bset, fp1, t1, t2) in enumerate(self.recent_meta_window):
            age_g = (win_len - 1) - idx
            tw = math.pow(0.5, age_g / meta_hl) if meta_hl > 0.0 else 1.0
            gw = tw * 0.5 * (
                min(1.0, team_cap / max(1, t_counts[t1]))
                + min(1.0, team_cap / max(1, t_counts[t2]))
            )
            w_sum += gw
            for c in pset:
                pick_r[c] += gw
            for c in bset:
                ban_r[c] += gw
            if fp1:
                fp1_r[fp1] += gw
        w_denom = max(1e-6, w_sum)

        pn = self.patch_games_n.get(current_patch, 0) if current_patch else 0
        alpha_p = min(0.42, pn / (pn + 22.0)) if pn >= 6 else 0.0
        pp = self.patch_picks.get(current_patch) if alpha_p > 0 else None
        pb = self.patch_bans.get(current_patch) if alpha_p > 0 else None
        pf = self.patch_fp1.get(current_patch) if alpha_p > 0 else None

        m_pick: dict[str, float] = {}
        m_ban: dict[str, float] = {}
        m_pres: dict[str, float] = {}
        m_fp1: dict[str, float] = {}
        for c in self.all_champions:
            wp = pick_r[c] / w_denom
            wb = ban_r[c] / w_denom
            wf = fp1_r[c] / w_denom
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

    @staticmethod
    def recency_team_rates(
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
        return {cn: val / denom for cn, val in acc.items() if (val / denom) >= 0.004}

    def _cached_team_rates(
        self,
        kind: str,
        log_entries: list[tuple[Any, str]],
        game_dts: list[Any],
        tid: str,
        ref_dt: Any,
        prior_denom: float = 8.0,
    ) -> dict[str, float]:
        ckey = (kind, tid, ref_dt, prior_denom)
        cached = self._team_rates_cache.get(ckey)
        if cached is not None:
            return cached
        val = self.recency_team_rates(log_entries, game_dts, ref_dt, prior_denom=prior_denom)
        self._team_rates_cache[ckey] = val
        return val

    def recency_open_pick_rates(
        self,
        tid: str,
        ref_dt: Any,
        prior_denom: float = 5.0,
    ) -> dict[str, float]:
        """
        V4.2 Conditional Open-Pick Rate: `picked_w / (max(picked_w, g_w - blocked_w) + prior_denom)`.
        Measures how often a team locks a champion WHEN it is actually left open (not Fearless-burned,
        not Phase-1 banned, and not taken by enemy FP1), using the exact 85-day recency half-life.
        """
        dts = self.team_game_dts.get(tid, [])
        picks_log = self.team_all_picks_log.get(tid, [])
        if not dts or not picks_log:
            return {}
        hl = POLICY_WEIGHTS["team_half_life_days"]
        g_w = sum(recency_weight(dt_g, ref_dt, half_life_days=hl) for dt_g in dts)
        p_w: dict[str, float] = collections.defaultdict(float)
        for dt_e, cn in picks_log:
            p_w[cn] += recency_weight(dt_e, ref_dt, half_life_days=hl)
        b_w: dict[str, float] = collections.defaultdict(float)
        for dt_b, cn in self.team_blocked_log.get(tid, []):
            if cn in p_w:
                b_w[cn] += recency_weight(dt_b, ref_dt, half_life_days=hl)
        out: dict[str, float] = {}
        for cn, pw_v in p_w.items():
            open_w = max(pw_v, g_w - b_w.get(cn, 0.0))
            rate = pw_v / (open_w + prior_denom)
            if rate >= 0.005:
                out[cn] = rate
        return out

    def _cached_open_pick_rates(
        self, tid: str, ref_dt: Any, prior_denom: float = 5.0
    ) -> dict[str, float]:
        ckey = ("openp", tid, ref_dt, prior_denom)
        cached = self._team_rates_cache.get(ckey)
        if cached is not None:
            return cached
        val = self.recency_open_pick_rates(tid, ref_dt, prior_denom=prior_denom)
        self._team_rates_cache[ckey] = val
        return val

    def player_affinity_single(
        self, pid: str, ref_dt: Any
    ) -> tuple[dict[str, float], dict[str, float]]:
        """Exact 72-day decayed affinity & last-8-games hot map for a single player."""
        ckey = (pid, ref_dt)
        cached = self._player_aff_cache.get(ckey)
        if cached is not None:
            return cached
        hist = self.player_history.get(pid, ())
        if not hist:
            empty_res: tuple[dict[str, float], dict[str, float]] = ({}, {})
            self._player_aff_cache[ckey] = empty_res
            return empty_res
        hl = POLICY_WEIGHTS["player_half_life_days"]
        w_tot = 0.0
        w_champ: dict[str, float] = collections.defaultdict(float)
        for dt_h, ch_h, won_h in hist:
            rw = recency_weight(dt_h, ref_dt, half_life_days=hl)
            w_tot += rw
            w_champ[ch_h] += rw * (1.15 if won_h else 0.90)
        denom = w_tot + 4.0
        aff = {ch_h: val / denom for ch_h, val in w_champ.items() if (val / denom) >= 0.005}

        hot: dict[str, float] = {}
        rec8 = hist[-8:]
        rec_cnt = Counter(c for _, c, _ in rec8)
        rec_win = Counter(c for _, c, w in rec8 if w)
        for ch_h, rc in rec_cnt.items():
            if rc >= 2 and rec_win[ch_h] >= 2:
                hot[ch_h] = 0.35 + 0.15 * min(3, rec_win[ch_h])
        res = (aff, hot)
        self._player_aff_cache[ckey] = res
        return res

    def synergy_log_lift(self, c1: str, c2: str) -> float:
        """Exact co-pick log-lift (co_n >= 3, both champs >= 4 picks), shared with TS."""
        pk = (c1, c2) if c1 <= c2 else (c2, c1)
        cached = self._syn_lift_cache.get(pk)
        if cached is not None:
            return cached
        c1_tot = self.champ_total_picks[c1]
        c2_tot = self.champ_total_picks[c2]
        if c1_tot < 4 or c2_tot < 4:
            self._syn_lift_cache[pk] = 0.0
            return 0.0
        co_n = self.copick_pairs[pk]
        if co_n < 3:
            self._syn_lift_cache[pk] = 0.0
            return 0.0
        expected_co = (c1_tot * c2_tot) / (2.0 * max(1, self.total_games))
        lift = (co_n + 1.0) / (expected_co + 2.0)
        ll = max(-0.5, min(1.8, math.log(lift)))
        out = ll if abs(ll) >= 0.08 else 0.0
        self._syn_lift_cache[pk] = out
        return out

    def counter_log_lift(self, enemy: str, response: str) -> float:
        """Exact counter-pick response log-lift (resp_n >= 3), shared with TS."""
        ckey = (enemy, response)
        cached = self._ctr_lift_cache.get(ckey)
        if cached is not None:
            return cached
        r_tot = self.champ_total_picks[response]
        en_tot = self.champ_total_picks[enemy]
        if r_tot < 4 or en_tot < 4:
            self._ctr_lift_cache[ckey] = 0.0
            return 0.0
        rn = self.counter_pick_after[ckey]
        if rn < 3:
            self._ctr_lift_cache[ckey] = 0.0
            return 0.0
        # `counter_pick_after` counts ONLY games where `response` was picked strictly AFTER `enemy`.
        # Use exact tracked `champ_opp_picks_after[enemy] / 5.0` instead of a flat 0.5*en_tot guess
        # so early FP1 blind picks do not suffer systematic counter-lift inflation!
        p_base = r_tot / (2.0 * max(1, self.total_games))
        opp_after_cnt = self.champ_opp_picks_after[enemy]
        eff_en_after = (opp_after_cnt / 5.0) if opp_after_cnt > 0 else (0.5 * en_tot)
        expected_after = eff_en_after * p_base
        lift_c = (rn + 0.8) / (expected_after + 1.6)
        ll = max(-0.4, min(1.5, math.log(lift_c)))
        out = ll if abs(ll) >= 0.08 else 0.0
        self._ctr_lift_cache[ckey] = out
        return out

    def setup_ban_log_lift(self, b_ch: str, p_ch: str, patch_major: int) -> float:
        """Patch-major stratified Phase-1 Ban -> Pick log-lift (btp_n >= 4), shared with TS."""
        ckey = (b_ch, p_ch, patch_major)
        cached = self._setup_lift_cache.get(ckey)
        if cached is not None:
            return cached
        gm = self.games_by_major.get(patch_major, 0)
        if gm < 30:
            # Fallback to all majors combined early in a new season
            btp_n = sum(c[(b_ch, p_ch)] for c in self.ban_then_pick_by_major.values())
            b_tot = sum(c[b_ch] for c in self.p1_bans_by_major.values())
            p_tot = sum(c[p_ch] for c in self.picks_by_major.values())
            g_tot = max(1, sum(self.games_by_major.values()))
        else:
            btp_n = self.ban_then_pick_by_major[patch_major][(b_ch, p_ch)]
            b_tot = self.p1_bans_by_major[patch_major][b_ch]
            p_tot = self.picks_by_major[patch_major][p_ch]
            g_tot = gm
        if btp_n < 4 or b_tot < 4 or p_tot < 4:
            self._setup_lift_cache[ckey] = 0.0
            return 0.0
        p_base = p_tot / (2.0 * g_tot)
        lift_b = (btp_n + 0.8) / (b_tot * p_base + 2.0)
        if lift_b <= 1.25:
            self._setup_lift_cache[ckey] = 0.0
            return 0.0
        out = min(1.3, math.log(lift_b))
        self._setup_lift_cache[ckey] = out
        return out

    def extract_v4_feature_matrix(
        self,
        *,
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
        prior_series_bans_by_opp: set[str],
        game_dt: Any,
        patch_major: int,
        role_probs: dict[str, dict[str, float]],
        meta_pick: dict[str, float],
        meta_ban: dict[str, float],
        meta_pres: dict[str, float],
        meta_fp1: dict[str, float],
        prior_series_ban_recency_by_acting: Optional[dict] = None,
        game_number: int = 1,
    ) -> tuple[np.ndarray, tuple[str, ...], dict[str, float]]:
        """
        Build the exact V4.2 sublinear feature matrix `(len(available_champs), D)` and
        return `(F_mat, feature_names, opp_aff_map)` for both FISTA/GBDT training & exact-parity scoring.
        """
        our_open_roles = infer_open_roles_distribution(our_picks_so_far, role_probs)
        opp_open_roles = infer_open_roles_distribution(opp_picks_so_far, role_probs)
        avail_set = set(available_champs)

        def _player_affinity_map(
            pids: list[str],
        ) -> tuple[dict[str, float], dict[str, float], list[dict[str, float]]]:
            aff: dict[str, float] = collections.defaultdict(float)
            hot: dict[str, float] = collections.defaultdict(float)
            per_player: list[dict[str, float]] = []
            for pid_item in pids:
                p_aff, p_hot = self.player_affinity_single(pid_item, game_dt)
                per_player.append(p_aff)
                for ch_h, val_h in p_aff.items():
                    if val_h > aff[ch_h]:
                        aff[ch_h] = val_h
                for ch_h, val_h in p_hot.items():
                    if val_h > hot[ch_h]:
                        hot[ch_h] = val_h
            return aff, hot, per_player

        our_aff, our_hot, our_per_player = _player_affinity_map(acting_pids)
        opp_aff, opp_hot, opp_per_player = _player_affinity_map(opp_pids)
        our_owner_share = compute_owner_remaining_pool_share(our_per_player, avail_set)
        opp_owner_share = compute_owner_remaining_pool_share(opp_per_player, avail_set)
        role_meta_share = compute_role_avail_meta_share(
            available_champs,
            our_open_roles if action_type == "pick" else opp_open_roles,
            role_probs,
            meta_pres,
        )
        g_norm = min(1.0, max(0.0, float(game_number - 1) / 4.0))

        act_dts = self.team_game_dts.get(acting_team_id, [])
        opp_dts = self.team_game_dts.get(opp_team_id, [])
        our_p1_picks = self._cached_team_rates(
            "p1p", self.team_p1_picks_log.get(acting_team_id, []), act_dts, acting_team_id, game_dt, 8.0
        )
        our_all_picks = self._cached_team_rates(
            "allp", self.team_all_picks_log.get(acting_team_id, []), act_dts, acting_team_id, game_dt, 8.0
        )
        our_open_picks = self._cached_open_pick_rates(acting_team_id, game_dt, 5.0)
        opp_p1_picks = self._cached_team_rates(
            "p1p", self.team_p1_picks_log.get(opp_team_id, []), opp_dts, opp_team_id, game_dt, 8.0
        )
        opp_all_picks = self._cached_team_rates(
            "allp", self.team_all_picks_log.get(opp_team_id, []), opp_dts, opp_team_id, game_dt, 8.0
        )
        opp_open_picks = self._cached_open_pick_rates(opp_team_id, game_dt, 5.0)
        p1_ban_rates = self._cached_team_rates(
            "p1b", self.team_p1_bans_log.get(acting_team_id, []), act_dts, acting_team_id, game_dt, 8.0
        )
        p2_ban_rates = self._cached_team_rates(
            "p2b", self.team_p2_bans_log.get(acting_team_id, []), act_dts, acting_team_id, game_dt, 8.0
        )
        resp_opp_rates = self._cached_team_rates(
            "bag", self.bans_against_log.get(opp_team_id, []), opp_dts, opp_team_id, game_dt, 8.0
        )
        resp_our_rates = self._cached_team_rates(
            "bag", self.bans_against_log.get(acting_team_id, []), act_dts, acting_team_id, game_dt, 8.0
        )

        ad_count = sum(1 for c_item in our_picks_so_far if get_champ_trait(c_item).damage == "AD")
        ap_count = sum(1 for c_item in our_picks_so_far if get_champ_trait(c_item).damage == "AP")
        mix_count = sum(1 for c_item in our_picks_so_far if get_champ_trait(c_item).damage == "MIX")
        front_sum = sum(get_champ_trait(c_item).frontline for c_item in our_picks_so_far)

        # V4.1 Learned Factorized Trait-Cross Board Summaries (zero champion names hardcoded!)
        opp_tanks = sum(1 for c_item in opp_picks_so_far if get_champ_trait(c_item).frontline >= 3)
        our_shred_sum = sum(get_champ_trait(c_item).tank_shred for c_item in our_picks_so_far)
        opp_engage_sum = sum(get_champ_trait(c_item).engage for c_item in opp_picks_so_far)
        opp_dive_cnt = sum(1 for c_item in opp_picks_so_far if get_champ_trait(c_item).archetype == "dive")
        opp_poke_sum = sum(get_champ_trait(c_item).range_poke for c_item in opp_picks_so_far)
        opp_poke_cnt = sum(1 for c_item in opp_picks_so_far if get_champ_trait(c_item).archetype == "poke_siege")
        our_true_tanks = sum(1 for c_item in our_picks_so_far if get_champ_trait(c_item).frontline >= 3)
        has_fragile_jgl = any(
            get_champ_trait(c_item).frontline <= 1 and role_probs.get(c_item, {}).get("jungle", 0.0) >= 0.45
            for c_item in our_picks_so_far
        )
        our_ad_carry = 0.0
        our_ap_carry = 0.0
        for c_item in our_picks_so_far:
            tr_o = get_champ_trait(c_item)
            sup_sc = 0.25 if role_probs.get(c_item, {}).get("support", 0.0) >= 0.55 else 1.0
            if tr_o.damage == "AD":
                our_ad_carry += 1.0 * sup_sc
            elif tr_o.damage == "AP":
                our_ap_carry += 1.0 * sup_sc
            elif tr_o.damage == "MIX":
                our_ad_carry += 0.5 * sup_sc
                our_ap_carry += 0.5 * sup_sc
        opp_has_sidelane = any(get_champ_trait(c_item).sidelane >= 3 for c_item in opp_picks_so_far)
        our_has_sidelane = any(get_champ_trait(c_item).sidelane >= 2 for c_item in our_picks_so_far)
        need_tank_shred_flag = opp_tanks >= 2 and our_shred_sum <= 4
        need_anti_dive_flag = opp_engage_sum >= 7 or opp_dive_cnt >= 2
        need_anti_poke_flag = opp_poke_sum >= 5 or opp_poke_cnt >= 2
        need_true_tank_flag = (
            len(our_picks_so_far) >= 2
            and our_true_tanks == 0
            and (len(our_picks_so_far) >= 3 or has_fragile_jgl)
        )
        need_ap_carry_flag = our_ad_carry >= 1.0 and our_ap_carry < 0.5
        need_ad_carry_flag = our_ap_carry >= 1.0 and our_ad_carry < 0.5
        need_sidelane_flag = opp_has_sidelane and not our_has_sidelane

        acting_is_fp_ban = seq_num in (1, 3, 5)
        is_fp1 = seq_num == 7
        is_early_pick = seq_num <= 12

        trait_cache = self._trait_cache
        syn_fn = self.synergy_log_lift
        ctr_fn = self.counter_log_lift
        setup_fn = self.setup_ban_log_lift
        rows: list[list[float]] = []
        if action_type == "pick":
            f_names = PICK1_V4_FEATURES if is_early_pick else PICK2_V4_FEATURES
            or_top = our_open_roles["top"]
            or_jgl = our_open_roles["jungle"]
            or_mid = our_open_roles["mid"]
            or_bot = our_open_roles["bot"]
            or_sup = our_open_roles["support"]
            has_our_picks = bool(our_picks_so_far)
            has_opp_picks = bool(opp_picks_so_far)
            has_our_bans = bool(our_bans_so_far)
            len_our_picks_ge3 = len(our_picks_so_far) >= 3
            needs_ap = len_our_picks_ge3 and (ad_count >= 3 or (ad_count >= 2 and ap_count == 0 and mix_count == 0))
            needs_ad = len_our_picks_ge3 and (ap_count >= 3 or (ap_count >= 2 and ad_count == 0 and mix_count == 0))
            needs_front_old = len_our_picks_ge3 and front_sum <= 2
            tank_shred_scale = min(1.0, opp_tanks / 2.0) / 3.0 if need_tank_shred_flag else 0.0
            for cn in available_champs:
                rp = role_probs.get(cn)
                if rp is not None:
                    role_fit = (
                        rp.get("top", 0.0) * or_top
                        + rp.get("jungle", 0.0) * or_jgl
                        + rp.get("mid", 0.0) * or_mid
                        + rp.get("bot", 0.0) * or_bot
                        + rp.get("support", 0.0) * or_sup
                    )
                else:
                    role_fit = 0.0
                mp = meta_pick.get(cn, 0.0)
                mpr = meta_pres.get(cn, 0.0)
                mfp = meta_fp1.get(cn, 0.0)
                oa = our_aff.get(cn, 0.0)
                syn_s = 0.0
                if has_our_picks:
                    for ally in our_picks_so_far:
                        syn_s += syn_fn(cn, ally)
                ctr_s = 0.0
                if has_opp_picks:
                    for enemy in opp_picks_so_far:
                        ctr_s += ctr_fn(enemy, cn)
                set_s = 0.0
                if has_our_bans:
                    for b_ch in our_bans_so_far:
                        set_s += setup_fn(b_ch, cn, patch_major)
                tr = trait_cache.get(cn)
                if tr is None:
                    tr = get_champ_trait(cn)
                    trait_cache[cn] = tr
                c_dmg = 1.0 if ((needs_ap and tr.damage == "AP") or (needs_ad and tr.damage == "AD")) else 0.0
                c_frt = 1.0 if (needs_front_old and tr.frontline >= 2) else 0.0
                c_anti_tank_shred = (
                    tank_shred_scale * tr.tank_shred
                    if (need_tank_shred_flag and tr.tank_shred >= 2)
                    else 0.0
                )
                c_anti_dive_peel = (tr.peel / 3.0) if (need_anti_dive_flag and tr.peel >= 2) else 0.0
                c_anti_poke_engage = (tr.engage / 3.0) if (need_anti_poke_flag and tr.engage >= 2) else 0.0
                c_true_tank_need = (1.0 if tr.frontline >= 3 else 0.0) if need_true_tank_flag else 0.0
                if need_ap_carry_flag:
                    cand_sup_sc = 0.25 if (rp is not None and rp.get("support", 0.0) >= 0.55) else 1.0
                    c_carry_dmg_bal = (1.0 if tr.damage == "AP" else (0.4 if tr.damage == "MIX" else 0.0)) * cand_sup_sc
                elif need_ad_carry_flag:
                    cand_sup_sc = 0.25 if (rp is not None and rp.get("support", 0.0) >= 0.55) else 1.0
                    c_carry_dmg_bal = (1.0 if tr.damage == "AD" else (0.4 if tr.damage == "MIX" else 0.0)) * cand_sup_sc
                else:
                    c_carry_dmg_bal = 0.0
                c_anti_sidelane = (tr.sidelane / 3.0) if (need_sidelane_flag and tr.sidelane >= 2) else 0.0
                ls_mpr15 = log_sub(mpr, 15.0)
                ls_mfp25 = log_sub(mfp, 25.0) if is_early_pick else 0.0
                rows.append([
                    math.log(role_fit if role_fit > 0.015 else 0.015),
                    mp,
                    log_sub(mp, 20.0),
                    mpr,
                    ls_mpr15,
                    ls_mfp25 if is_fp1 else 0.0,
                    ls_mfp25 if (is_early_pick and not is_fp1) else 0.0,
                    oa,
                    log_sub(oa, 20.0),
                    log_sub(oa, 15.0) * ls_mpr15,
                    our_hot.get(cn, 0.0),
                    our_p1_picks.get(cn, 0.0),
                    our_all_picks.get(cn, 0.0),
                    log_sub(resp_our_rates.get(cn, 0.0), 20.0),
                    syn_s,
                    ctr_s,
                    set_s,
                    c_dmg,
                    c_frt,
                    1.0 if cn in prior_series_bans_by_opp else 0.0,
                    c_anti_tank_shred,
                    c_anti_dive_peel,
                    c_anti_poke_engage,
                    c_true_tank_need,
                    c_carry_dmg_bal,
                    c_anti_sidelane,
                    log_sub(our_open_picks.get(cn, 0.0), 15.0),
                    log_sub(our_owner_share.get(cn, 0.0), 10.0),
                    role_meta_share.get(cn, 0.0),
                    g_norm * log_sub(oa, 20.0),
                ])
        elif seq_num <= 6:
            f_names = BAN1_V4_FEATURES
            for cn in available_champs:
                mb = meta_ban.get(cn, 0.0)
                mpr = meta_pres.get(cn, 0.0)
                mfp = meta_fp1.get(cn, 0.0)
                ea = opp_aff.get(cn, 0.0)
                oa = our_aff.get(cn, 0.0)
                cb1 = p1_ban_rates.get(cn, 0.0)
                ro = resp_opp_rates.get(cn, 0.0)
                self_p = -oa if (acting_is_fp_ban and oa >= 0.05 and oa >= ea * 0.85) else 0.0
                ls_mpr15 = log_sub(mpr, 15.0)
                s_rec = (
                    float(prior_series_ban_recency_by_acting.get(cn, 0.0))
                    if prior_series_ban_recency_by_acting is not None
                    else (1.0 if cn in prior_series_bans_by_acting else 0.0)
                )
                rows.append([
                    mb,
                    log_sub(mb, 20.0),
                    mpr,
                    ls_mpr15,
                    0.0 if acting_is_fp_ban else mfp,
                    0.0 if acting_is_fp_ban else log_sub(mfp, 25.0),
                    ea,
                    log_sub(ea, 20.0),
                    log_sub(ea, 15.0) * ls_mpr15,
                    opp_hot.get(cn, 0.0),
                    cb1,
                    log_sub(cb1, 20.0),
                    ro,
                    log_sub(ro, 20.0),
                    opp_p1_picks.get(cn, 0.0),
                    opp_all_picks.get(cn, 0.0),
                    self_p,
                    1.0 if cn in prior_series_bans_by_acting else 0.0,
                    log_sub(opp_open_picks.get(cn, 0.0), 15.0),
                    log_sub(opp_owner_share.get(cn, 0.0), 10.0),
                    s_rec,
                    role_meta_share.get(cn, 0.0),
                    g_norm * log_sub(ea, 20.0),
                ])
        else:
            f_names = BAN2_V4_FEATURES
            er_top = opp_open_roles["top"]
            er_jgl = opp_open_roles["jungle"]
            er_mid = opp_open_roles["mid"]
            er_bot = opp_open_roles["bot"]
            er_sup = opp_open_roles["support"]
            has_opp_picks = bool(opp_picks_so_far)
            for cn in available_champs:
                rp = role_probs.get(cn)
                if rp is not None:
                    opp_role_fit = (
                        rp.get("top", 0.0) * er_top
                        + rp.get("jungle", 0.0) * er_jgl
                        + rp.get("mid", 0.0) * er_mid
                        + rp.get("bot", 0.0) * er_bot
                        + rp.get("support", 0.0) * er_sup
                    )
                else:
                    opp_role_fit = 0.0
                mp = meta_pick.get(cn, 0.0)
                mb = meta_ban.get(cn, 0.0)
                mpr = meta_pres.get(cn, 0.0)
                ea = opp_aff.get(cn, 0.0)
                cb2 = p2_ban_rates.get(cn, 0.0)
                ro = resp_opp_rates.get(cn, 0.0)
                duo_b = 0.0
                if has_opp_picks:
                    for el in opp_picks_so_far:
                        sl = syn_fn(cn, el)
                        if sl > 0.0:
                            duo_b += sl if sl < 1.6 else 1.6
                ls_mpr15 = log_sub(mpr, 15.0)
                s_rec = (
                    float(prior_series_ban_recency_by_acting.get(cn, 0.0))
                    if prior_series_ban_recency_by_acting is not None
                    else (1.0 if cn in prior_series_bans_by_acting else 0.0)
                )
                rows.append([
                    math.log(opp_role_fit if opp_role_fit > 0.015 else 0.015),
                    mp,
                    log_sub(mp, 20.0),
                    mb,
                    log_sub(mb, 20.0),
                    ls_mpr15,
                    ea,
                    log_sub(ea, 20.0),
                    log_sub(ea, 15.0) * ls_mpr15,
                    opp_hot.get(cn, 0.0),
                    cb2,
                    log_sub(cb2, 20.0),
                    log_sub(ro, 20.0),
                    opp_all_picks.get(cn, 0.0),
                    duo_b,
                    1.0 if cn in prior_series_bans_by_acting else 0.0,
                    log_sub(opp_open_picks.get(cn, 0.0), 15.0),
                    log_sub(opp_owner_share.get(cn, 0.0), 10.0),
                    s_rec,
                    role_meta_share.get(cn, 0.0),
                    g_norm * log_sub(ea, 20.0),
                ])

        return np.asarray(rows, dtype=np.float32), f_names, dict(opp_aff)

    def score_candidates_raw(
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
        patch_major: int,
        role_probs: dict[str, dict[str, float]],
        meta_pick: dict[str, float],
        meta_ban: dict[str, float],
        meta_pres: dict[str, float],
        meta_fp1: dict[str, float],
        prior_series_bans_by_opp: Optional[set] = None,
        prior_series_ban_recency_by_acting: Optional[dict] = None,
        policy_weights: Optional[dict] = None,
        residual_gbdt: Optional[dict] = None,
        game_number: int = 1,
    ) -> dict[str, float]:
        """Compute exact un-normalized V4 candidate scores over `available_champs`."""
        pw = policy_weights or POLICY_WEIGHTS
        if mode == "patch_meta_only":
            scores = {}
            for cn in available_champs:
                if action_type == "ban":
                    scores[cn] = 3.2 * meta_ban.get(cn, 0.0) + 2.0 * meta_pres.get(cn, 0.0)
                else:
                    scores[cn] = 3.6 * meta_pick.get(cn, 0.0) + 1.4 * meta_pres.get(cn, 0.0)
            return scores

        if mode == "team_habit_only":
            our_open_roles = infer_open_roles_distribution(our_picks_so_far, role_probs)
            opp_open_roles = infer_open_roles_distribution(opp_picks_so_far, role_probs)
            act_dts = self.team_game_dts.get(acting_team_id, [])
            p1_pick_rates = self._cached_team_rates(
                "p1p", self.team_p1_picks_log.get(acting_team_id, []), act_dts, acting_team_id, game_dt, 8.0
            )
            p1_ban_rates = self._cached_team_rates(
                "p1b", self.team_p1_bans_log.get(acting_team_id, []), act_dts, acting_team_id, game_dt, 8.0
            )
            p2_ban_rates = self._cached_team_rates(
                "p2b", self.team_p2_bans_log.get(acting_team_id, []), act_dts, acting_team_id, game_dt, 8.0
            )
            our_aff: dict[str, float] = collections.defaultdict(float)
            for pid_item in acting_pids:
                p_aff, _ = self.player_affinity_single(pid_item, game_dt)
                for ch_h, val_h in p_aff.items():
                    if val_h > our_aff[ch_h]:
                        our_aff[ch_h] = val_h
            opp_aff: dict[str, float] = collections.defaultdict(float)
            for pid_item in opp_pids:
                p_aff, _ = self.player_affinity_single(pid_item, game_dt)
                for ch_h, val_h in p_aff.items():
                    if val_h > opp_aff[ch_h]:
                        opp_aff[ch_h] = val_h

            scores = {}
            for cn in available_champs:
                rp = role_probs.get(cn, {})
                if action_type == "pick":
                    role_fit = sum(rp.get(rl_k, 0.0) * our_open_roles[rl_k] for rl_k in ROLES)
                    scores[cn] = (
                        3.4 * math.log(max(0.03, role_fit))
                        + 5.2 * our_aff.get(cn, 0.0)
                        + 3.0 * p1_pick_rates.get(cn, 0.0)
                    )
                else:
                    opp_role_fit = sum(rp.get(rl_k, 0.0) * opp_open_roles[rl_k] for rl_k in ROLES)
                    b_hab = p1_ban_rates.get(cn, 0.0) if seq_num <= 6 else p2_ban_rates.get(cn, 0.0)
                    scores[cn] = (
                        1.8 * math.log(max(0.08, opp_role_fit))
                        + 4.5 * opp_aff.get(cn, 0.0)
                        + 4.0 * b_hab
                    )
            return scores

        # === Full d-Rift V4.2 Sublinear Fitted Policy + Residual GBDT (BIT-FOR-BIT PARITY with TS & MCP!) ===
        f_mat, f_names, _ = self.extract_v4_feature_matrix(
            action_type=action_type,
            seq_num=seq_num,
            acting_team_id=acting_team_id,
            opp_team_id=opp_team_id,
            acting_pids=acting_pids,
            opp_pids=opp_pids,
            available_champs=available_champs,
            our_picks_so_far=our_picks_so_far,
            opp_picks_so_far=opp_picks_so_far,
            our_bans_so_far=our_bans_so_far,
            prior_series_bans_by_acting=prior_series_bans_by_acting,
            prior_series_bans_by_opp=prior_series_bans_by_opp or set(),
            prior_series_ban_recency_by_acting=prior_series_ban_recency_by_acting,
            game_dt=game_dt,
            patch_major=patch_major,
            role_probs=role_probs,
            meta_pick=meta_pick,
            meta_ban=meta_ban,
            meta_pres=meta_pres,
            meta_fp1=meta_fp1,
            game_number=game_number,
        )
        w_vec: Any = np.asarray(
            [
                float(
                    pw.get(
                        fn,
                        pw.get(fn.replace("pick1_", "pick_", 1).replace("pick2_", "pick_", 1), 0.0),
                    )
                )
                for fn in f_names
            ],
            dtype=np.float64,
        )
        f_mat_f64: Any = f_mat.astype(np.float64)
        logits: Any = f_mat_f64 @ w_vec
        logits_list = [float(x) for x in logits]
        if residual_gbdt:
            bkey = (
                ("pick1" if seq_num <= 12 else "pick2")
                if action_type == "pick"
                else ("ban1" if seq_num <= 6 else "ban2")
            )
            trees = residual_gbdt.get(bkey) or (residual_gbdt.get("pick") if action_type == "pick" else []) or []
            if trees:
                logits_list = apply_residual_gbdt_to_logits(
                    available_champs,
                    f_mat_f64.tolist(),
                    logits_list,
                    trees,
                    float(residual_gbdt.get("lr", 0.08)),
                    int(residual_gbdt.get("top_k", 40)),
                )
        return {cn: logits_list[idx_c] for idx_c, cn in enumerate(available_champs)}

    def score_candidates_for_step(self, **kwargs: Any) -> dict[str, float]:
        return _softmax(self.score_candidates_raw(**kwargs), temp=1.0)

    def update_with_finished_game(
        self, game: dict[str, Any], burned_prior: Optional[set] = None
    ) -> None:
        """Ingest one completed game into the online state (called STRICTLY AFTER scoring)."""
        self._team_rates_cache.clear()
        self._player_aff_cache.clear()
        self._syn_lift_cache.clear()
        self._ctr_lift_cache.clear()
        self._setup_lift_cache.clear()
        self.total_games += 1
        dt = parse_iso_utc(game["started_at"])
        self._advance_role_clock(dt)
        t1, t2 = game["team1_id"], game["team2_id"]
        winner = game["winner_team_id"]
        patch_major = parse_patch_tuple(game.get("patch", ""))[0] or 15

        elo1, elo2 = self.get_elo(t1), self.get_elo(t2)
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
        self.games_by_major[patch_major] += 1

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
                    self.p1_bans_by_major[patch_major][cn] += 1
                else:
                    self.team_p2_bans_log[stid].append((dt, cn))
                self.bans_against_log[other_tid].append((dt, cn))
            elif step["type"] == "pick":
                if not fp1_champ:
                    fp1_champ = cn
                picks_set.add(cn)
                self.picks_by_major[patch_major][cn] += 1
                self.team_all_picks_log[stid].append((dt, cn))
                if step["seq"] <= 12:
                    self.team_p1_picks_log[stid].append((dt, cn))
                    self.champ_p1_picks[cn] += 1
                    self.champ_p1_resid_sum[cn] += res
                for en_prev in seen_picks_by_team[other_tid]:
                    self.counter_pick_after[(en_prev, cn)] += 1
                    self.champ_opp_picks_after[en_prev] += 1
                for b_prev in p1_bans_by_team[stid]:
                    self.ban_then_pick_by_major[patch_major][(b_prev, cn)] += 1
                seen_picks_by_team[stid].append(cn)

        # Push ONLY Tier-1 non-Promotion games into rolling Tier-1 patch meta window!
        is_t1 = (
            not is_promotion_event(game.get("event", ""))
            and self.team_tiers.get(t1, "tier1") == "tier1"
            and self.team_tiers.get(t2, "tier1") == "tier1"
        )
        if is_t1:
            self.recent_meta_window.append((picks_set, bans_set, fp1_champ, t1, t2))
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
                self.season_role_counts[cn][rl] += 1
                recent = self.decayed_role_counts[cn]
                recent[rl] = recent.get(rl, 0.0) + 1.0
                by_team_roles[rtid][rl] = cn
            self.champ_total_picks[cn] += 1
            self.player_history[pid].append((dt, cn, rtid == winner))
            by_team_champs[rtid].append(cn)
            res = resid1 if rtid == t1 else resid2
            self.champ_resid_sum[cn] += res

        # Record exact 1..10 pick slot, true same-role blind-pick telemetry, and V4.2 blocked-at-first-pick log
        if len(da) == 20:
            p1_bans_set = {
                s["character_name"]
                for s in da
                if s["type"] == "ban" and s["seq"] <= 6 and s["character_name"]
            }
            fp1_step = next((s for s in da if s["type"] == "pick" and s["seq"] == 7), None)
            fp1_ch_b = fp1_step["character_name"] if fp1_step else ""
            fp1_tid_b = fp1_step["team_id"] if fp1_step else ""
            for tid_u in (t1, t2):
                blk = set(burned_prior or ()) | p1_bans_set
                if fp1_ch_b and fp1_tid_b and tid_u != fp1_tid_b:
                    blk.add(fp1_ch_b)
                for ch_b in blk:
                    self.team_blocked_log[tid_u].append((dt, ch_b))

            pick_slot_by_team_champ: dict[tuple[str, str], int] = {}
            for step in da:
                if step["type"] == "pick" and step["character_name"] and step["team_id"] in (t1, t2):
                    sq = int(step["seq"])
                    slot_1_10 = (sq - 6) if sq <= 12 else (sq - 10)
                    if 1 <= slot_1_10 <= 10:
                        pick_slot_by_team_champ[(step["team_id"], step["character_name"])] = slot_1_10
            for (rtid_s, cn_s), slot_v in pick_slot_by_team_champ.items():
                self.champ_pick_slot_sum[cn_s] += slot_v
                self.champ_pick_slot_n[cn_s] += 1
            for rl in ROLES:
                c1_r = by_team_roles[t1].get(rl)
                c2_r = by_team_roles[t2].get(rl)
                if c1_r and c2_r:
                    s1 = pick_slot_by_team_champ.get((t1, c1_r))
                    s2 = pick_slot_by_team_champ.get((t2, c2_r))
                    if s1 is not None and s2 is not None and s1 != s2:
                        if s1 < s2:
                            self.champ_blind_games[c1_r] += 1
                            self.champ_blind_resid_sum[c1_r] += resid1
                            if winner == t1:
                                self.champ_blind_wins[c1_r] += 1
                        else:
                            self.champ_blind_games[c2_r] += 1
                            self.champ_blind_resid_sum[c2_r] += resid2
                            if winner == t2:
                                self.champ_blind_wins[c2_r] += 1

        for rtid, clist in by_team_champs.items():
            res = resid1 if rtid == t1 else resid2
            cl_sorted = sorted(set(clist))
            for i in range(len(cl_sorted)):
                for j in range(i + 1, len(cl_sorted)):
                    pk = (cl_sorted[i], cl_sorted[j])
                    self.copick_pairs[pk] += 1
                    self.duo_games[pk] += 1
                    self.duo_resid_sum[pk] += res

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
                if winner == t1:
                    self.lane_matchup_wins[(rl, c1, c2)] += 1
                elif winner == t2:
                    self.lane_matchup_wins[(rl, c2, c1)] += 1
                if rl in gd14_r1:
                    gd = float(gd14_r1[rl])
                    self.lane_matchup_gd14_sum[(rl, c1, c2)] += gd
                    self.lane_matchup_gd14_n[(rl, c1, c2)] += 1
                    self.lane_matchup_gd14_sum[(rl, c2, c1)] -= gd
                    self.lane_matchup_gd14_n[(rl, c2, c1)] += 1


