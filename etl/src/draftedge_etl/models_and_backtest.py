"""
Predictive Models & Strict Rolling-Origin 2026 Holdout Backtest Engine.

Implements:
- Chronological Team Elo tracker (`K=24`) to deconfound team strength from draft edge.
- Online incremental `OnlineDraftPredictor` (zero future leakage!) combining:
  Patch-isolated meta, Player comfort, Recent Hot-Streak form, Coach Draft DNA
  ban/phase habits, Constraint-propagated open-role filtering, Intra-team 2v2
  co-pick synergy lift, Enemy counter-pick response, and AP/AD/Engage comp repair.
- Elo-Deconfounded L2 Logistic Regression for Live `Δ Draft Edge` waterfall &
  2026 First Selection Advisor.
- Walk-forward 2026 holdout evaluation with 1,000-resample 95% bootstrap CIs.
"""

from __future__ import annotations

import collections
import math
from collections import Counter, deque
from typing import Any

import numpy as np

from .ontology import ROLES, SETUP_BAN_TELLS, get_champ_trait
from .stats_utils import eb_shrink, parse_iso_utc, recency_weight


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
    Enumerates valid distinct role assignments of the `k` already-picked champions.
    """
    k = len(picked_champs)
    if k == 0:
        return {r: 1.0 for r in ROLES}
    if k >= 5:
        return {r: 0.0 for r in ROLES}

    # Pre-fetch smoothed role weights for each picked champion
    c_weights: list[dict[str, float]] = []
    for cn in picked_champs:
        rp = role_probs_table.get(cn)
        if not rp:
            pri = get_champ_trait(cn).prior_roles
            rp = {r: (0.85 / len(pri) if r in pri else 0.03) for r in ROLES}
        c_weights.append({r: (0.001 if rp.get(r, 0.0) < 0.04 else rp.get(r, 0.0)) for r in ROLES})

    # Enumerate k-permutations of ROLES (`5! / (5-k)! <= 120` — sub-millisecond!)
    import itertools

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
        # Patch-isolated sliding window of last 90 games: deque of (picks_set, bans_set, fp1_champ)
        self.recent_meta_window: deque[tuple[set[str], set[str], str]] = deque(maxlen=90)
        # Global role counts for online role-probability estimation
        self.global_role_counts: dict[str, Counter[str]] = collections.defaultdict(Counter)
        # Player champion history: list of (dt, champ, won)
        self.player_history: dict[str, list[tuple[Any, str, bool]]] = collections.defaultdict(list)
        # Team phase habits: phase1_bans, phase2_bans, phase1_picks, phase2_picks
        self.team_p1_bans: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.team_p2_bans: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.team_p1_picks: dict[str, Counter[str]] = collections.defaultdict(Counter)
        self.team_games: Counter[str] = Counter()
        # Bans against team
        self.bans_against_team: dict[str, Counter[str]] = collections.defaultdict(Counter)
        # Empirical co-pick pairs (ally synergy lift) & enemy counter-pick pairs (picked after enemy champ)
        self.copick_pairs: Counter[tuple[str, str]] = Counter()
        self.champ_total_picks: Counter[str] = Counter()
        self.counter_pick_after: Counter[tuple[str, str]] = Counter()  # (enemy_early, our_response)
        # Team Elo
        self.team_elo: dict[str, float] = collections.defaultdict(lambda: 1500.0)
        # Elo-adjusted residual sums for Draft Edge estimation
        self.champ_resid_sum: dict[str, float] = collections.defaultdict(float)
        self.duo_resid_sum: dict[tuple[str, str], float] = collections.defaultdict(float)
        self.duo_games: Counter[tuple[str, str]] = Counter()
        self.lane_matchup_resid: dict[tuple[str, str, str], float] = collections.defaultdict(float)
        self.lane_matchup_games: Counter[tuple[str, str, str]] = Counter()

    def current_role_probs(self) -> dict[str, dict[str, float]]:
        out: dict[str, dict[str, float]] = {}
        for cn in self.all_champions:
            cnt = self.global_role_counts[cn]
            tot = sum(cnt.values())
            pri = get_champ_trait(cn).prior_roles
            # Blend ontology prior (weight 3) with observed online counts
            denom = tot + 3.0
            pri_share = 3.0 / max(1, len(pri))
            out[cn] = {
                r: (cnt[r] + (pri_share if r in pri else 0.0)) / denom
                for r in ROLES
            }
        return out

    def patch_meta_scores(self) -> tuple[dict[str, float], dict[str, float], dict[str, float]]:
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
        return (
            {c: pick_r[c] / w_n for c in self.all_champions},
            {c: ban_r[c] / w_n for c in self.all_champions},
            {c: (pick_r[c] + ban_r[c]) / w_n for c in self.all_champions},
        )

    def score_candidates_for_step(
        self,
        *,
        mode: str,  # "patch_meta_only" | "team_habit_only" | "draftedge_full"
        action_type: str,  # "ban" | "pick"
        seq_num: int,  # 1..20
        acting_team_id: str,
        opp_team_id: str,
        acting_pids: list[str],
        opp_pids: list[str],
        available_champs: list[str],
        our_picks_so_far: list[str],
        opp_picks_so_far: list[str],
        game_dt: Any,
        role_probs: dict[str, dict[str, float]],
        meta_pick: dict[str, float],
        meta_ban: dict[str, float],
        meta_pres: dict[str, float],
    ) -> dict[str, float]:
        """Compute log-linear candidate probabilities over `available_champs`."""
        if mode == "patch_meta_only":
            scores = {}
            for cn in available_champs:
                if action_type == "ban":
                    scores[cn] = 3.2 * meta_ban.get(cn, 0.0) + 2.0 * meta_pres.get(cn, 0.0)
                else:
                    scores[cn] = 3.6 * meta_pick.get(cn, 0.0) + 1.4 * meta_pres.get(cn, 0.0)
            return _softmax(scores, temp=1.0)

        # Compute open-role distributions for acting team and opponent team
        our_open_roles = infer_open_roles_distribution(our_picks_so_far, role_probs)
        opp_open_roles = infer_open_roles_distribution(opp_picks_so_far, role_probs)

        # Active players' comfort & recent hot-streak form
        def player_affinity_map(pids: list[str]) -> tuple[dict[str, float], dict[str, float]]:
            aff: dict[str, float] = collections.defaultdict(float)
            hot: dict[str, float] = collections.defaultdict(float)
            for pid in pids:
                hist = self.player_history.get(pid, ())
                if not hist:
                    continue
                w_tot = 0.0
                w_champ: dict[str, float] = collections.defaultdict(float)
                for dt_h, ch_h, won_h in hist:
                    rw = recency_weight(dt_h, game_dt, half_life_days=110.0)
                    w_tot += rw
                    w_champ[ch_h] += rw * (1.15 if won_h else 0.90)
                denom = w_tot + 4.0
                for ch_h, val in w_champ.items():
                    aff[ch_h] = max(aff[ch_h], val / denom)
                # Recent Hot-Streak: last 8 games of this player
                rec8 = hist[-8:]
                rec_cnt = Counter(c for _, c, _ in rec8)
                rec_win = Counter(c for _, c, w in rec8 if w)
                for ch_h, rc in rec_cnt.items():
                    if rc >= 2 and rec_win[ch_h] >= 2:
                        hot[ch_h] = max(hot[ch_h], 0.35 + 0.15 * min(3, rec_win[ch_h]))
            return aff, hot

        our_aff, our_hot = player_affinity_map(acting_pids)
        opp_aff, opp_hot = player_affinity_map(opp_pids)

        tg_n = self.team_games[acting_team_id]
        opp_tg_n = self.team_games[opp_team_id]

        if mode == "team_habit_only":
            scores = {}
            for cn in available_champs:
                rp = role_probs.get(cn, {})
                if action_type == "pick":
                    role_fit = sum(rp.get(r, 0.0) * our_open_roles[r] for r in ROLES)
                    t_hab = self.team_p1_picks[acting_team_id][cn] / (tg_n + 8.0)
                    scores[cn] = (
                        3.4 * math.log(max(0.03, role_fit))
                        + 5.2 * our_aff.get(cn, 0.0)
                        + 3.0 * t_hab
                    )
                else:
                    opp_role_fit = sum(rp.get(r, 0.0) * opp_open_roles[r] for r in ROLES)
                    b_hab = (
                        self.team_p1_bans[acting_team_id][cn]
                        if seq_num <= 6
                        else self.team_p2_bans[acting_team_id][cn]
                    ) / (tg_n + 8.0)
                    scores[cn] = (
                        1.8 * math.log(max(0.08, opp_role_fit))
                        + 4.5 * opp_aff.get(cn, 0.0)
                        + 4.0 * b_hab
                    )
            return _softmax(scores, temp=1.0)

        # === Full DraftEdge Policy (mode == "draftedge_full") ===
        # Check team composition AP/AD & frontline state for Pick Phase 2 structural repair
        ad_count = sum(1 for c in our_picks_so_far if get_champ_trait(c).damage == "AD")
        ap_count = sum(1 for c in our_picks_so_far if get_champ_trait(c).damage == "AP")
        front_sum = sum(get_champ_trait(c).frontline for c in our_picks_so_far)

        tot_hist_games = max(1, self.total_games)
        scores: dict[str, float] = {}

        for cn in available_champs:
            rp = role_probs.get(cn, {})
            if action_type == "pick":
                role_fit = sum(rp.get(r, 0.0) * our_open_roles[r] for r in ROLES)
                # Penalize picking an already-saturated role sharply
                role_term = 3.5 * math.log(max(0.015, role_fit))
                meta_term = 2.8 * meta_pick.get(cn, 0.0) + 1.1 * meta_pres.get(cn, 0.0)
                comfort_term = 5.4 * our_aff.get(cn, 0.0) + 0.85 * our_hot.get(cn, 0.0)
                t_hab = self.team_p1_picks[acting_team_id][cn] / (tg_n + 10.0)

                # Intra-team 2v2 / Co-Pick Synergy Lift with already locked teammates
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
                            syn_term += 0.35 * max(-0.5, min(1.8, math.log(lift)))

                # Counter-response habit against already locked enemy champions
                ctr_term = 0.0
                if opp_picks_so_far and c_tot >= 4:
                    for enemy in opp_picks_so_far:
                        resp_n = self.counter_pick_after[(enemy, cn)]
                        if resp_n >= 2:
                            en_tot = max(1, self.champ_total_picks[enemy])
                            p_base = c_tot / (2.0 * tot_hist_games)
                            lift_c = (resp_n + 0.8) / (en_tot * p_base + 1.6)
                            ctr_term += 0.28 * max(-0.4, min(1.5, math.log(lift_c)))

                # Fearless Deny / Burn Value (stealing an opponent's high-comfort pick in an open enemy role)
                opp_fit = sum(rp.get(r, 0.0) * opp_open_roles[r] for r in ROLES)
                burn_term = 1.1 * opp_aff.get(cn, 0.0) * opp_fit

                # Structural Comp Repair in Phase 2 picks (seq >= 17)
                comp_term = 0.0
                if len(our_picks_so_far) >= 3:
                    tr = get_champ_trait(cn)
                    if ad_count >= 3 and tr.damage == "AP":
                        comp_term += 0.45
                    elif ap_count >= 3 and tr.damage == "AD":
                        comp_term += 0.45
                    if front_sum <= 2 and tr.frontline >= 2:
                        comp_term += 0.35

                scores[cn] = (
                    role_term
                    + meta_term
                    + comfort_term
                    + 2.0 * t_hab
                    + syn_term
                    + ctr_term
                    + burn_term
                    + comp_term
                )
            else:
                # BAN SCORING (Phase 1 vs Phase 2 Role Pinch!)
                opp_role_fit = sum(rp.get(r, 0.0) * opp_open_roles[r] for r in ROLES)
                if seq_num <= 6:
                    # Phase 1 Ban: Patch Meta OP + Opponent Target Comfort/Hot-Streak + Coach P1 Ban Habit + Respect History
                    role_term = 0.6 * math.log(max(0.15, opp_role_fit))
                    meta_term = 3.1 * meta_ban.get(cn, 0.0) + 1.7 * meta_pres.get(cn, 0.0)
                    target_term = 5.2 * opp_aff.get(cn, 0.0) + 1.1 * opp_hot.get(cn, 0.0)
                    coach_ban_hab = self.team_p1_bans[acting_team_id][cn] / (tg_n + 10.0)
                    resp_against_opp = self.bans_against_team[opp_team_id][cn] / (opp_tg_n + 10.0)
                    scores[cn] = (
                        role_term
                        + meta_term
                        + target_term
                        + 3.4 * coach_ban_hab
                        + 2.8 * resp_against_opp
                    )
                else:
                    # Phase 2 Ban (seq 13..16): Heavy Open-Role Pinching! Never ban a role the opponent already filled!
                    role_term = 3.6 * math.log(max(0.015, opp_role_fit))
                    meta_term = 2.2 * meta_pick.get(cn, 0.0) + 1.2 * meta_ban.get(cn, 0.0)
                    target_term = 5.8 * opp_aff.get(cn, 0.0) + 1.2 * opp_hot.get(cn, 0.0)
                    coach_p2_hab = self.team_p2_bans[acting_team_id][cn] / (tg_n + 10.0)

                    # Also boost bans that complete a strong 2v2 duo with opponent's already locked Phase-1 picks!
                    duo_block = 0.0
                    c_tot = self.champ_total_picks[cn]
                    if opp_picks_so_far and c_tot >= 4:
                        for enemy_locked in opp_picks_so_far:
                            pk = (min(cn, enemy_locked), max(cn, enemy_locked))
                            co_n = self.copick_pairs[pk]
                            if co_n >= 3:
                                el_tot = max(1, self.champ_total_picks[enemy_locked])
                                exp_co = (c_tot * el_tot) / (2.0 * tot_hist_games)
                                duo_block += 0.35 * max(0.0, min(1.6, math.log((co_n + 1.0) / (exp_co + 2.0))))

                    scores[cn] = (
                        role_term
                        + meta_term
                        + target_term
                        + 2.6 * coach_p2_hab
                        + duo_block
                    )

        return _softmax(scores, temp=1.0)

    def update_with_finished_game(self, game: dict[str, Any]) -> None:
        """Ingest one completed game into the online state (called STRICTLY AFTER scoring)."""
        self.total_games += 1
        dt = parse_iso_utc(game["started_at"])
        t1, t2 = game["team1_id"], game["team2_id"]
        winner = game["winner_team_id"]

        # Elo update
        elo1, elo2 = self.team_elo[t1], self.team_elo[t2]
        exp1 = elo_expected(elo1, elo2)
        y1 = 1.0 if winner == t1 else 0.0
        resid1 = y1 - exp1
        resid2 = -resid1
        self.team_elo[t1] = elo1 + 24.0 * resid1
        self.team_elo[t2] = elo2 + 24.0 * resid2

        self.team_games[t1] += 1
        self.team_games[t2] += 1

        picks_set: set[str] = set()
        bans_set: set[str] = set()
        fp1_champ = ""
        da = game.get("draft_actions", ())

        # Update ban/pick team counters & counter-response pairs
        seen_picks_by_team: dict[str, list[str]] = {t1: [], t2: []}
        for step in da:
            cn = step["character_name"]
            stid = step["team_id"]
            if not cn or stid not in (t1, t2):
                continue
            other_tid = t2 if stid == t1 else t1
            if step["type"] == "ban":
                bans_set.add(cn)
                if step["seq"] <= 6:
                    self.team_p1_bans[stid][cn] += 1
                else:
                    self.team_p2_bans[stid][cn] += 1
                self.bans_against_team[other_tid][cn] += 1
            elif step["type"] == "pick":
                if not fp1_champ:
                    fp1_champ = cn
                picks_set.add(cn)
                if step["seq"] <= 12:
                    self.team_p1_picks[stid][cn] += 1
                for en_prev in seen_picks_by_team[other_tid]:
                    self.counter_pick_after[(en_prev, cn)] += 1
                seen_picks_by_team[stid].append(cn)

        self.recent_meta_window.append((picks_set, bans_set, fp1_champ))

        # Roster, roles, player history, co-pick pairs & Elo-deconfounded residuals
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

        # Same-role head-to-head lane counter residuals
        for rl in ROLES:
            c1 = by_team_roles[t1].get(rl)
            c2 = by_team_roles[t2].get(rl)
            if c1 and c2 and c1 != c2:
                self.lane_matchup_games[(rl, c1, c2)] += 1
                self.lane_matchup_resid[(rl, c1, c2)] += resid1
                self.lane_matchup_games[(rl, c2, c1)] += 1
                self.lane_matchup_resid[(rl, c2, c1)] += resid2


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
    # Damage balance (reward mixed magic + physical threat, penalize full-AD/full-AP)
    if (ad_n >= 1 or mix_n >= 1) and (ap_n >= 1 or mix_n >= 2):
        score += 0.16
    elif ad_n >= 4 or ap_n >= 4:
        score -= 0.22

    # Frontline & Engage
    if front >= 4:
        score += 0.12
    elif front <= 1:
        score -= 0.16
    if eng >= 5:
        score += 0.10
    elif eng <= 2:
        score -= 0.12

    # Early lane priority (preventing 3 losing lanes) + scaling insurance
    if prio >= 9:
        score += 0.08
    elif prio <= 5:
        score -= 0.12
    if scale >= 10:
        score += 0.06

    return round(max(-0.5, min(0.5, score)), 4)


def _fit_l2_logistic(X: np.ndarray, y: np.ndarray, l2_reg: float = 12.0, max_iter: int = 25) -> np.ndarray:
    """Deterministic L2-regularized Newton-IRLS logistic regression (no bias penalty on col 0)."""
    n_samples, n_features = X.shape
    w = np.zeros(n_features, dtype=np.float64)
    reg_vec = np.full(n_features, l2_reg, dtype=np.float64)
    reg_vec[0] = 1e-4  # Intercept unpenalized

    for _ in range(max_iter):
        z = np.clip(X @ w, -20.0, 20.0)
        p = 1.0 / (1.0 + np.exp(-z))
        r = np.maximum(p * (1.0 - p), 1e-6)
        grad = X.T @ (p - y) + reg_vec * w
        H = (X.T * r) @ X + np.diag(reg_vec)
        step = np.linalg.solve(H, grad)
        w -= step
        if np.max(np.abs(step)) < 1e-6:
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
         (`patch_meta_only`, `team_habit_only`, `draftedge_full`)
      2. Elo-Deconfounded Draft Edge feature rows (train < 2026, test >= 2026)
      3. Exportable trained Draft Engine tables for `< 10 ms` client-side scoring
    """
    hist = OnlineDraftHistory(all_champions)
    all_champ_set = set(all_champions)

    # Track series-level Fearless burned picks cleanly
    series_burned: dict[str, set[str]] = collections.defaultdict(set)

    # Backtest accumulators per policy
    policies = ("patch_meta_only", "team_habit_only", "draftedge_full")
    bt_records: dict[str, list[dict[str, Any]]] = {pol: [] for pol in policies}

    # Feature matrix for Elo-deconfounded Draft Edge outcome model
    # Columns: [1.0, elo_diff_400, is_blue, is_first_pick, comfort_diff, syn_diff, ctr_diff, comp_diff, fearless_stress_diff]
    X_train_rows: list[list[float]] = []
    y_train_rows: list[float] = []
    X_test_rows: list[list[float]] = []
    y_test_rows: list[float] = []

    for g in games:
        sid = g["series_id"]
        gnum = g["game_number"]
        if gnum == 1:
            series_burned[sid] = set()
        burned_prior = set(series_burned[sid])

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
            meta_pick, meta_ban, meta_pres = hist.patch_meta_scores()
            used_in_game: set[str] = set()
            picks_so_far: dict[str, list[str]] = {t1: [], t2: []}

            for step in da:
                true_ch = step["character_name"]
                act_tid = step["team_id"]
                act_type = step["type"]
                seq_num = step["seq"]
                if not true_ch or true_ch not in all_champ_set or act_tid not in (t1, t2):
                    continue
                opp_tid = t2 if act_tid == t1 else t1

                # Hard Fearless: picks exclude burned_prior + used_in_game; bans exclude used_in_game + burned_prior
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
                        game_dt=dt,
                        role_probs=role_probs,
                        meta_pick=meta_pick,
                        meta_ban=meta_ban,
                        meta_pres=meta_pres,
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

        # 2. Extract Pre-Game Elo-Deconfounded Draft Edge Feature Row (strictly using prior `hist`!)
        if len(champs_by_team[t1]) == 5 and len(champs_by_team[t2]) == 5 and hist.total_games >= 40:
            elo_diff = (hist.team_elo[t1] - hist.team_elo[t2]) / 400.0
            is_blue = 1.0 if g["team1_side"] == "blue" else -1.0
            is_fp = 1.0 if g["first_pick_team_id"] == t1 else -1.0

            def team_draft_features(rtid: str, opp_rtid: str) -> tuple[float, float, float, float, float]:
                # Comfort & Hot-Form score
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
                    # Fearless pool stress: how many of player's top-3 comfort picks were burned prior?
                    if burned_prior and phist:
                        top3_c = [c_top for c_top, _ in Counter(c_h for _, c_h, _ in phist).most_common(3)]
                        burned_top3 = sum(1 for c_top in top3_c if c_top in burned_prior)
                        if cg == 0 and burned_top3 >= 2:
                            stress_pen += 0.12 * burned_top3

                # 2v2 / Co-Pick Elo-Residual Synergy
                syn_sum = 0.0
                cl = sorted(set(champs_by_team[rtid]))
                for i in range(len(cl)):
                    for j in range(i + 1, len(cl)):
                        pk = (cl[i], cl[j])
                        dn = hist.duo_games[pk]
                        if dn >= 2:
                            syn_sum += hist.duo_resid_sum[pk] / (dn + 8.0)

                # Same-role Lane Counter Elo-Residual
                ctr_sum = 0.0
                for rl in ROLES:
                    ca = roles_by_team[rtid].get(rl)
                    cb = roles_by_team[opp_rtid].get(rl)
                    if ca and cb:
                        mn = hist.lane_matchup_games[(rl, ca, cb)]
                        if mn >= 2:
                            ctr_sum += hist.lane_matchup_resid[(rl, ca, cb)] / (mn + 6.0)

                comp_s = _comp_structure_score(champs_by_team[rtid])
                return (c_sum, syn_sum, ctr_sum, comp_s, -stress_pen)

            f1 = team_draft_features(t1, t2)
            f2 = team_draft_features(t2, t1)
            feat_row = [
                1.0,
                elo_diff,
                is_blue,
                is_fp,
                f1[0] - f2[0],
                f1[1] - f2[1],
                f1[2] - f2[2],
                f1[3] - f2[3],
                f1[4] - f2[4],
            ]
            label_y = 1.0 if g["winner_team_id"] == t1 else 0.0
            if not is_2026_eval:
                X_train_rows.append(feat_row)
                y_train_rows.append(label_y)
            else:
                X_test_rows.append(feat_row)
                y_test_rows.append(label_y)

        # 3. Record picks into series Fearless vault & strictly update online history AFTER scoring
        for ch_p in champs_by_team[t1] + champs_by_team[t2]:
            if ch_p:
                series_burned[sid].add(ch_p)
        hist.update_with_finished_game(g)

    # Summarize 2026 Next-Action Backtest with 95% Bootstrap CIs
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

    # Fit Elo-Deconfounded Draft Edge Logistic Model on pre-2026 & evaluate on 2026 holdout
    outcome_eval: dict[str, Any] = {}
    weights_dict = {
        "intercept": 0.0,
        "elo_diff_400": 1.15,
        "map_side_blue": 0.06,
        "first_pick_order": 0.04,
        "comfort_form": 0.45,
        "duo_synergy": 0.85,
        "lane_counter": 0.80,
        "comp_structure": 0.55,
        "fearless_pool_health": 0.40,
    }
    if len(X_train_rows) >= 100 and len(X_test_rows) >= 50:
        X_tr = np.asarray(X_train_rows, dtype=np.float64)
        y_tr = np.asarray(y_train_rows, dtype=np.float64)
        X_te = np.asarray(X_test_rows, dtype=np.float64)
        y_te = np.asarray(y_test_rows, dtype=np.float64)

        w_full = _fit_l2_logistic(X_tr, y_tr, l2_reg=18.0)
        w_elo_only = _fit_l2_logistic(X_tr[:, :4], y_tr, l2_reg=18.0)
        p_side_base = float(np.mean(y_tr))

        p_full = 1.0 / (1.0 + np.exp(-np.clip(X_te @ w_full, -20.0, 20.0)))
        p_elo = 1.0 / (1.0 + np.exp(-np.clip(X_te[:, :4] @ w_elo_only, -20.0, 20.0)))
        p_base_arr = np.full_like(y_te, p_side_base)

        def ll(p_arr: np.ndarray) -> float:
            pc = np.clip(p_arr, 1e-6, 1.0 - 1e-6)
            return float(-np.mean(y_te * np.log(pc) + (1.0 - y_te) * np.log(1.0 - pc)))

        def brier(p_arr: np.ndarray) -> float:
            return float(np.mean((p_arr - y_te) ** 2))

        outcome_eval = {
            "train_games_pre2026": int(len(y_tr)),
            "holdout_games_2026": int(len(y_te)),
            "side_baseline_logloss": round(ll(p_base_arr), 4),
            "elo_plus_first_selection_logloss": round(ll(p_elo), 4),
            "draftedge_full_logloss": round(ll(p_full), 4),
            "side_baseline_brier": round(brier(p_base_arr), 4),
            "elo_plus_first_selection_brier": round(brier(p_elo), 4),
            "draftedge_full_brier": round(brier(p_full), 4),
            "draftedge_holdout_accuracy": round(float(np.mean((p_full >= 0.5) == (y_te >= 0.5))), 4),
        }

        # Blend fitted empirical weights with positive monotonic safety floors so coaching UI never inverts sign
        names = [
            "intercept",
            "elo_diff_400",
            "map_side_blue",
            "first_pick_order",
            "comfort_form",
            "duo_synergy",
            "lane_counter",
            "comp_structure",
            "fearless_pool_health",
        ]
        floors = [None, 0.4, -0.25, -0.25, 0.25, 0.35, 0.35, 0.30, 0.20]
        for idx_n, nm in enumerate(names):
            val = float(w_full[idx_n])
            fl = floors[idx_n]
            weights_dict[nm] = round(max(fl, val) if fl is not None else val, 4)

    # Export Final Trained Matrices for `< 10 ms` Browser Draft Engine
    final_meta_pick, final_meta_ban, final_meta_pres = hist.patch_meta_scores()
    final_role_probs = hist.current_role_probs()

    # Champion Elo-adjusted base ratings & blind-pick safety scores
    champ_metrics: dict[str, dict[str, Any]] = {}
    for cn in hist.all_champions:
        tot_p = hist.champ_total_picks[cn]
        eb_resid = hist.champ_resid_sum[cn] / (tot_p + 12.0)
        tr = get_champ_trait(cn)
        # Blind-pick safety: tank/frontline/peel/range/flexibility minus worst lane-counter vulnerability
        worst_ctr = 0.0
        for rl in ROLES:
            for en_c in hist.all_champions:
                mn = hist.lane_matchup_games[(rl, cn, en_c)]
                if mn >= 4:
                    edge = hist.lane_matchup_resid[(rl, cn, en_c)] / (mn + 6.0)
                    worst_ctr = min(worst_ctr, edge)
        is_flex = sum(1 for r, p in final_role_probs[cn].items() if p >= 0.14) >= 2
        blind_safety = round(
            max(
                0.10,
                min(
                    0.98,
                    0.52
                    + 0.06 * tr.early_prio
                    + 0.05 * tr.peel
                    + 0.04 * tr.frontline
                    + (0.12 if is_flex else 0.0)
                    + 0.55 * worst_ctr,
                ),
            ),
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
            "patch_pick_rate": round(final_meta_pick.get(cn, 0.0), 4),
            "patch_ban_rate": round(final_meta_ban.get(cn, 0.0), 4),
            "patch_presence": round(final_meta_pres.get(cn, 0.0), 4),
            "elo_adj_edge": round(eb_resid, 4),
            "blind_safety": blind_safety,
        }

    # Top Empirical 2v2 / Co-Pick Duo Synergies (for Duo-Lock Trap Alerts & Draft Edge!)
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

    # Top Empirical Same-Role Lane Matchup Counters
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
        if abs(edge_c1) >= 0.025 or mn >= 8:
            if edge_c1 >= 0:
                lane_counters.append({"role": rl, "champ": c1, "vs": c2, "games": mn, "elo_edge": edge_c1})
            else:
                lane_counters.append({"role": rl, "champ": c2, "vs": c1, "games": mn, "elo_edge": round(-edge_c1, 4)})
    lane_counters.sort(key=lambda x: (abs(x["elo_edge"]) * math.log1p(x["games"])), reverse=True)

    return {
        "team_elos": {tid: round(el, 1) for tid, el in hist.team_elo.items()},
        "logistic_weights": weights_dict,
        "champions": champ_metrics,
        "synergy_pairs": synergy_pairs[:450],
        "lane_counters": lane_counters[:550],
        "setup_ban_tells": SETUP_BAN_TELLS,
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
    mp, mb, mpr = hist.patch_meta_scores()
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
        game_dt=parse_iso_utc(target["started_at"]),
        role_probs=rp,
        meta_pick=mp,
        meta_ban=mb,
        meta_pres=mpr,
    )
