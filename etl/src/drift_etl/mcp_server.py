"""
d-Rift Read-Only MCP Server (Model Context Protocol — JSON-RPC 2.0 over stdio).

Exposes d-Rift's deterministic, zero-cost ($0 runtime, zero external API keys)
League of Legends pro scouting, Hard Fearless role-pinch, champion counter/synergy,
and exact Python===TS parity live draft prediction tools directly to JetBrains
PyCharm / WebStorm AI Assistant, Junie, Claude Desktop, or any MCP client.

Security & Compliance Guarantees:
  - Strictly READ-ONLY against `web/public/data/*.json` aggregate bundles (COMP-01).
  - Never accesses raw GRID `.jsonl.zst` feeds or external network APIs (COMP-08).
  - Team IDs are allow-listed strictly against `teams_index.json` (zero path traversal).
  - Pure Python stdlib + `drift_etl` (zero extra third-party dependencies).
"""

from __future__ import annotations

import json
import math
import os
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

from .ontology import ROLES, get_champ_trait
from .policy_core import POLICY_WEIGHTS, infer_open_roles_distribution, log_sub

MCP_PROTOCOL_VERSION = "2024-11-05"
SUPPORTED_PROTOCOLS = {"2024-11-05", "2025-03-26", "2025-06-18"}

# Official 2026 First Selection 20-turn schedule: (seq, phase, type, order_slot, label)
DRAFT_SCHEDULE_2026: tuple[tuple[int, int, str, str, str], ...] = (
    (1, 1, "ban", "FP", "FB1"),
    (2, 1, "ban", "SP", "SB1"),
    (3, 1, "ban", "FP", "FB2"),
    (4, 1, "ban", "SP", "SB2"),
    (5, 1, "ban", "FP", "FB3"),
    (6, 1, "ban", "SP", "SB3"),
    (7, 1, "pick", "FP", "FP1"),
    (8, 1, "pick", "SP", "SP1"),
    (9, 1, "pick", "SP", "SP2"),
    (10, 1, "pick", "FP", "FP2"),
    (11, 1, "pick", "FP", "FP3"),
    (12, 1, "pick", "SP", "SP3"),
    (13, 2, "ban", "SP", "SB4"),
    (14, 2, "ban", "FP", "FB4"),
    (15, 2, "ban", "SP", "SB5"),
    (16, 2, "ban", "FP", "FB5"),
    (17, 2, "pick", "SP", "SP4"),
    (18, 2, "pick", "FP", "FP4"),
    (19, 2, "pick", "FP", "FP5"),
    (20, 2, "pick", "SP", "SP5"),
)


def _fold_diacritics(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def _softmax(scores: dict[str, float], temp: float = 1.0) -> dict[str, float]:
    if not scores:
        return {}
    inv_t = 1.0 / max(1e-6, temp)
    m = max(scores.values())
    exps = {k: math.exp((v - m) * inv_t) for k, v in scores.items()}
    tot = sum(exps.values())
    return {k: v / tot for k, v in exps.items()}


class DRiftDataStore:
    """Strict read-only loader over `web/public/data/*.json` aggregate bundles."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir.resolve()
        self.teams_index = self._read_json("teams_index.json")
        self.draft_model = self._read_json("draft_model.json")
        self.validation_report = self._read_json("validation_report.json")
        self._team_cache: dict[str, dict[str, Any]] = {}
        self._valid_team_ids: set[str] = {
            str(item["team_id"]) for item in self.teams_index.get("teams", [])
        }
        self._name_to_id: dict[str, str] = {}
        for item in self.teams_index.get("teams", []):
            tid = str(item["team_id"])
            tname = str(item["team_name"]).strip().lower()
            self._name_to_id[tname] = tid
            folded = _fold_diacritics(tname)
            if folded != tname:
                self._name_to_id[folded] = tid
            self._name_to_id[tid] = tid

        # Standard esports org-tag aliases (matches Web `TEAM_ALIASES` in search-engine.ts)
        org_aliases: dict[str, str] = {
            "c9": "cloud9 kia",
            "c9 kia": "cloud9 kia",
            "cloud9": "cloud9 kia",
            "lyon": "lyon",
            "tl": "team liquid alienware",
            "team liquid": "team liquid alienware",
            "fly": "flyquest",
            "sr": "shopify rebellion",
            "dig": "dignitas",
            "sen": "sentinels",
            "dsg": "disguised",
            "100t": "100 thieves",
            "g2": "g2 esports",
            "kc": "karmine corp",
            "kcb": "karmine corp blue",
            "fnc": "fnatic",
            "koi": "movistar koi",
            "mkoi": "movistar koi",
            "vit": "team vitality",
            "gx": "giantx",
            "th": "team heretics",
            "sk": "sk gaming",
            "navi": "natus vincere",
            "bds": "shifters",
            "lr": "los ratones",
            "rge": "rogue",
            "geng": "gen.g esports",
            "gen.g": "gen.g esports",
            "t1": "t1",
            "hle": "hanwha life esports",
            "dk": "dplus kia",
            "kt": "kt rolster",
            "bfx": "bnk fearx",
            "drx": "drx",
            "bro": "oksavingsbank brion",
            "ns": "nongshim red force",
            "dnf": "dn freecs",
            "vks": "vivo keyd stars",
            "png": "pain gaming",
            "fur": "furia",
            "isg": "isurus",
            "lev": "leviatán",
            "zeu5": "zeu5 esports",
        }
        for alias, canon_name in org_aliases.items():
            if canon_name in self._name_to_id and alias not in self._name_to_id:
                self._name_to_id[alias] = self._name_to_id[canon_name]

    def _read_json(self, rel_path: str) -> dict[str, Any]:
        target = (self.data_dir / rel_path).resolve()
        if not target.is_relative_to(self.data_dir):
            raise ValueError("Path outside public aggregate data directory is forbidden.")
        if not target.is_file():
            raise FileNotFoundError(f"Aggregate bundle not found: {rel_path}")
        return json.loads(target.read_text(encoding="utf-8"))

    def resolve_team_id(self, query: str) -> str:
        raw = (query or "").strip()
        if not raw:
            raise ValueError("Team identifier or name is required.")
        q = _fold_diacritics(raw.lower())
        if q in self._name_to_id:
            return self._name_to_id[q]
        if raw.lower() in self._name_to_id:
            return self._name_to_id[raw.lower()]
        # Substring fallback (e.g. "cloud9", "lyon", "g2", "t1", "gen.g", "leviatan")
        matches = [
            tid
            for name_l, tid in self._name_to_id.items()
            if name_l != tid and q in _fold_diacritics(name_l)
        ]
        unique = list(dict.fromkeys(matches))
        if len(unique) == 1:
            return unique[0]
        if len(unique) > 1:
            names = [
                str(t["team_name"])
                for t in self.teams_index.get("teams", [])
                if str(t["team_id"]) in unique
            ]
            raise ValueError(f"Ambiguous team '{raw}'. Matches: {', '.join(names[:5])}")
        raise ValueError(f"Unknown team '{raw}'. Call `list_teams` to inspect all 44 teams.")

    def get_team(self, team_query: str) -> dict[str, Any]:
        tid = self.resolve_team_id(team_query)
        if tid not in self._valid_team_ids:
            raise ValueError(f"Team ID '{tid}' is not in the allow-listed public index.")
        if tid not in self._team_cache:
            self._team_cache[tid] = self._read_json(f"teams/{tid}.json")
        return self._team_cache[tid]

    _CHAMP_SHORTHANDS: dict[str, str] = {
        "j4": "Jarvan IV",
        "jarvan": "Jarvan IV",
        "tf": "Twisted Fate",
        "mf": "Miss Fortune",
        "lb": "LeBlanc",
        "tk": "Tahm Kench",
        "tahm": "Tahm Kench",
        "asol": "Aurelion Sol",
        "mundo": "Dr. Mundo",
        "drmundo": "Dr. Mundo",
        "nunu": "Nunu & Willump",
        "gp": "Gangplank",
        "ww": "Warwick",
        "yi": "Master Yi",
        "xin": "Xin Zhao",
        "wukong": "Wukong",
        "monkeyking": "Wukong",
    }

    def resolve_champion(self, query: str) -> str:
        raw = (query or "").strip()
        if not raw:
            raise ValueError("Champion name is required.")
        champs = self.draft_model.get("champions", {})
        if raw in champs:
            return raw
        q = raw.lower()
        q_norm = re.sub(r"[^a-z0-9]", "", q)
        alias_hit = self._CHAMP_SHORTHANDS.get(q) or self._CHAMP_SHORTHANDS.get(q_norm)
        if alias_hit and alias_hit in champs:
            return alias_hit
        for cname in champs:
            if cname.lower() == q:
                return cname
        for cname, cdata in champs.items():
            dd_key = str((cdata or {}).get("dd_key") or "").lower()
            if dd_key and dd_key == q:
                return cname
            if q_norm and re.sub(r"[^a-z0-9]", "", cname.lower()) == q_norm:
                return cname
        raise ValueError(f"Unknown champion '{raw}'.")


def _parse_int_arg(value: Any, name: str, default: Optional[int] = None) -> int:
    if value is None:
        if default is not None:
            return default
        raise ValueError(f"{name} is required and must be an integer.")
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{name} must be an integer, got {type(value).__name__}.")
    return int(value)


class DRiftMcpServer:
    """Stateless, read-only JSON-RPC 2.0 MCP server exposing 6 pro LoL scouting tools."""

    def __init__(self, data_dir: Path) -> None:
        self.store = DRiftDataStore(data_dir)
        vr = self.store.validation_report
        bt26 = vr.get("backtest_2026") or {}
        na26 = (bt26.get("next_action_prediction") or {}).get("draftedge_full") or {}
        om26 = bt26.get("outcome_draft_edge_model") or {}
        t5_pct = f"{float(na26.get('top5', 0.517)) * 100:.2f}%"
        g35_pct = f"{float(na26.get('fearless_g3_plus_top5', 0.5406)) * 100:.2f}%"
        ll_str = f"{float(om26.get('draftedge_full_logloss', 0.6491)):.4f}"
        read_only_ann = {
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        }
        self._tool_defs: list[dict[str, Any]] = [
            {
                "name": "list_teams",
                "annotations": read_only_ann,
                "description": (
                    "List and filter the 44 pro LoL teams in d-Rift's official GRID aggregate index "
                    "by region (LCS/Americas, LEC/EMEA, LCK, etc.), tier (tier1/tier2), or search query."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "region": {"type": "string", "description": "Optional region substring filter (e.g. 'LCS', 'LEC', 'LCK')."},
                        "tier": {"type": "string", "enum": ["tier1", "tier2", "all"], "default": "all"},
                        "search": {"type": "string", "description": "Optional team name or coach search substring."},
                        "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20},
                    },
                },
            },
            {
                "name": "scout_matchup",
                "description": (
                    "Generate a deterministic 60-second pre-match scouting dossier comparing `our_team` vs "
                    "`opponent_team`: Elo, active starters, off-role pocket picks, early macro deltas "
                    "(GD@14, jungle start, first dragon/grubs), H2H record, target bans, and active coach DNA."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "our_team": {"type": "string", "description": "Team ID or name (e.g. 'Cloud9 Kia' or '47351')."},
                        "opponent_team": {"type": "string", "description": "Opponent team ID or name (e.g. 'LYON' or '54198')."},
                    },
                    "required": ["our_team", "opponent_team"],
                },
            },
            {
                "name": "fearless_role_pinch",
                "description": (
                    "Run a Hard Fearless Bo5 Game 3-5 Role Pinch stress test on an opponent team given "
                    "already-burned champions and optional target bans, identifying which role collapses first."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "opponent_team": {"type": "string", "description": "Opponent team ID or name."},
                        "burned_champions": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "Champions already locked/burned in prior games of the Bo5.",
                            "default": [],
                        },
                        "extra_bans": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "Optional additional bans to simulate in this game.",
                            "default": [],
                        },
                    },
                    "required": ["opponent_team"],
                },
            },
            {
                "name": "predict_draft_turn",
                "description": (
                    f"Score live draft candidates with exact Python===TypeScript parity ({t5_pct} 2026 holdout "
                    "Top-5) for any 2026 First Selection turn (seq 1..20), returning Top-K actions, probabilities, "
                    "open-role distributions, and Pick Steal Risk (LOCK NOW / CONTESTED / DELAYABLE)."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "acting_team": {"type": "string", "description": "Acting team ID or name."},
                        "opp_team": {"type": "string", "description": "Opponent team ID or name."},
                        "action_type": {"type": "string", "enum": ["ban", "pick"]},
                        "seq_num": {"type": "integer", "minimum": 1, "maximum": 20},
                        "our_picks": {"type": "array", "items": {"type": "string"}, "default": []},
                        "opp_picks": {"type": "array", "items": {"type": "string"}, "default": []},
                        "our_bans": {"type": "array", "items": {"type": "string"}, "default": []},
                        "opp_bans": {"type": "array", "items": {"type": "string"}, "default": []},
                        "burned_fearless": {"type": "array", "items": {"type": "string"}, "default": []},
                        "prior_series_bans": {"type": "array", "items": {"type": "string"}, "default": []},
                        "prior_series_bans_opp": {"type": "array", "items": {"type": "string"}, "default": []},
                        "acting_pids": {"type": "array", "items": {"type": "string"}},
                        "opp_pids": {"type": "array", "items": {"type": "string"}},
                        "top_k": {"type": "integer", "minimum": 1, "maximum": 15, "default": 5},
                    },
                    "required": ["acting_team", "opp_team", "action_type", "seq_num"],
                },
            },
            {
                "name": "lookup_champion_intel",
                "description": (
                    "Inspect a champion's active Tier-1 patch presence, role distribution, blind-pick safety, "
                    "average pro pick slot, pure Delta2 lane counters (with avg GD@14), top 2v2 synergies, and setup ban tells."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "champion": {"type": "string", "description": "Champion name (e.g. 'Ambessa', 'Varus', 'Orianna')."},
                        "role": {
                            "type": "string",
                            "enum": ["top", "jungle", "mid", "bot", "support", "all"],
                            "default": "all",
                        },
                    },
                    "required": ["champion"],
                },
            },
            {
                "name": "get_validation_proof",
                "description": (
                    "Return d-Rift's verified zero-leakage 2025-H2 validation and 2026 out-of-sample holdout "
                    f"benchmarks: Draft Next-Action Top-5 ({t5_pct}), Hard Fearless G3-5 ({g35_pct}), Symmetric Outcome "
                    f"Model ({ll_str} LogLoss, MaxSymErr=0.0), Early-Game Macro Backtest (Jungle Start, GD@14, First Dragon), "
                    "and GRID data hygiene counts."
                ),
                "inputSchema": {"type": "object", "properties": {}},
            },
        ]
        for _td in self._tool_defs:
            _td.setdefault("annotations", read_only_ann)

    # ------------------------------------------------------------------
    # Exact Parity Draft Scorer (Matches models_and_backtest.py & TS)
    # ------------------------------------------------------------------

    @staticmethod
    def _team_player_maps(
        team_doc: dict[str, Any], explicit_pids: Optional[List[str]] = None
    ) -> tuple[dict[str, float], dict[str, float]]:
        by_pid: dict[str, dict[str, Any]] = {}
        active_lineup = team_doc.get("active_lineup") or {}
        for pl in active_lineup.values():
            if pl and pl.get("player_id"):
                by_pid[str(pl["player_id"])] = pl
        for sub in team_doc.get("substitutes") or []:
            if sub and sub.get("player_id"):
                by_pid.setdefault(str(sub["player_id"]), sub)

        if explicit_pids:
            players = [by_pid[pid] for pid in explicit_pids if pid in by_pid]
        else:
            players = [active_lineup[rl] for rl in ROLES if rl in active_lineup]

        aff: dict[str, float] = {}
        hot: dict[str, float] = {}
        for pl in players:
            for ch_n, val in (pl.get("affinity_live") or {}).items():
                fv = float(val)
                if fv > aff.get(ch_n, 0.0):
                    aff[ch_n] = fv
            for ch_n, val in (pl.get("hot_live") or {}).items():
                fv = float(val)
                if fv > hot.get(ch_n, 0.0):
                    hot[ch_n] = fv
        return aff, hot

    def _score_slot_exact(
        self,
        *,
        action_type: str,
        seq_num: int,
        acting_team: dict[str, Any],
        opp_team: dict[str, Any],
        our_picks: list[str],
        opp_picks: list[str],
        our_bans: list[str],
        unavailable: set[str],
        prior_series_bans: set[str],
        prior_series_bans_opp: Optional[Set[str]] = None,
        acting_pids: Optional[List[str]] = None,
        opp_pids: Optional[List[str]] = None,
    ) -> tuple[dict[str, float], dict[str, float], dict[str, float], dict[str, float]]:
        mdl = self.store.draft_model
        pw = mdl.get("policy_weights") or POLICY_WEIGHTS
        champs_map = mdl["champions"]
        role_probs = {cn: cm["role_probs"] for cn, cm in champs_map.items()}
        our_open = infer_open_roles_distribution(our_picks, role_probs)
        opp_open = infer_open_roles_distribution(opp_picks, role_probs)

        our_aff, our_hot = self._team_player_maps(acting_team, acting_pids)
        opp_aff, opp_hot = self._team_player_maps(opp_team, opp_pids)

        hab_all = mdl.get("team_habits") or {}
        act_hab = hab_all.get(str(acting_team["team_id"])) or {}
        opp_hab = hab_all.get(str(opp_team["team_id"])) or {}
        our_p1_picks = act_hab.get("p1_picks") or {}
        our_all_picks = act_hab.get("all_picks") or {}
        opp_p1_picks = opp_hab.get("p1_picks") or {}
        opp_all_picks = opp_hab.get("all_picks") or {}
        p1_ban_rates = act_hab.get("p1_bans") or {}
        p2_ban_rates = act_hab.get("p2_bans") or {}
        resp_opp_rates = opp_hab.get("bans_against") or {}
        resp_our_rates = act_hab.get("bans_against") or {}

        syn_lifts = mdl.get("synergy_lifts") or {}
        ctr_lifts = mdl.get("counter_lifts") or {}
        setup_lifts = mdl.get("setup_lifts") or {}

        ad_count = sum(1 for c_item in our_picks if get_champ_trait(c_item).damage == "AD")
        ap_count = sum(1 for c_item in our_picks if get_champ_trait(c_item).damage == "AP")
        mix_count = sum(1 for c_item in our_picks if get_champ_trait(c_item).damage == "MIX")
        front_sum = sum(get_champ_trait(c_item).frontline for c_item in our_picks)

        opp_tanks = sum(1 for c_item in opp_picks if get_champ_trait(c_item).frontline >= 3)
        our_shred_sum = sum(get_champ_trait(c_item).tank_shred for c_item in our_picks)
        opp_engage_sum = sum(get_champ_trait(c_item).engage for c_item in opp_picks)
        opp_dive_cnt = sum(1 for c_item in opp_picks if get_champ_trait(c_item).archetype == "dive")
        opp_poke_sum = sum(get_champ_trait(c_item).range_poke for c_item in opp_picks)
        opp_poke_cnt = sum(1 for c_item in opp_picks if get_champ_trait(c_item).archetype == "poke_siege")
        our_true_tanks = sum(1 for c_item in our_picks if get_champ_trait(c_item).frontline >= 3)
        has_fragile_jgl = any(
            get_champ_trait(c_item).frontline <= 1
            and float((role_probs.get(c_item) or {}).get("jungle", 0.0)) >= 0.45
            for c_item in our_picks
        )
        our_ad_carry = 0.0
        our_ap_carry = 0.0
        for c_item in our_picks:
            tr_o = get_champ_trait(c_item)
            sup_sc = 0.25 if float((role_probs.get(c_item) or {}).get("support", 0.0)) >= 0.55 else 1.0
            if tr_o.damage == "AD":
                our_ad_carry += 1.0 * sup_sc
            elif tr_o.damage == "AP":
                our_ap_carry += 1.0 * sup_sc
            elif tr_o.damage == "MIX":
                our_ad_carry += 0.5 * sup_sc
                our_ap_carry += 0.5 * sup_sc
        opp_has_sidelane = any(get_champ_trait(c_item).sidelane >= 3 for c_item in opp_picks)
        our_has_sidelane = any(get_champ_trait(c_item).sidelane >= 2 for c_item in our_picks)
        need_tank_shred_flag = opp_tanks >= 2 and our_shred_sum <= 4
        need_anti_dive_flag = opp_engage_sum >= 7 or opp_dive_cnt >= 2
        need_anti_poke_flag = opp_poke_sum >= 5 or opp_poke_cnt >= 2
        need_true_tank_flag = (
            len(our_picks) >= 2
            and our_true_tanks == 0
            and (len(our_picks) >= 3 or has_fragile_jgl)
        )
        need_ap_carry_flag = our_ad_carry >= 1.0 and our_ap_carry < 0.5
        need_ad_carry_flag = our_ap_carry >= 1.0 and our_ad_carry < 0.5
        need_sidelane_flag = opp_has_sidelane and not our_has_sidelane

        acting_is_fp_ban = seq_num in (1, 3, 5)
        is_fp1 = seq_num == 7
        is_early_pick = seq_num <= 12
        opp_prior_bans = prior_series_bans_opp or set()

        def _w(key: str) -> float:
            return float(pw.get(key, 0.0))

        raw_scores: dict[str, float] = {}
        for cn in sorted(champs_map.keys()):
            if cn in unavailable:
                continue
            cm = champs_map[cn]
            rp = cm["role_probs"]
            mp = float(cm.get("patch_pick_rate", 0.0))
            mb = float(cm.get("patch_ban_rate", 0.0))
            mpr = float(cm.get("patch_presence", 0.0))
            mfp = float(cm.get("patch_fp1_rate", 0.0))
            if action_type == "pick":
                role_fit = sum(float(rp.get(rl, 0.0)) * our_open[rl] for rl in ROLES)
                oa = our_aff.get(cn, 0.0)
                syn_s = sum(
                    float(syn_lifts.get(f"{min(cn, ally)}|{max(cn, ally)}", 0.0)) for ally in our_picks
                )
                ctr_s = sum(float(ctr_lifts.get(f"{enemy}|{cn}", 0.0)) for enemy in opp_picks)
                set_s = sum(float(setup_lifts.get(f"{b_ch}|{cn}", 0.0)) for b_ch in our_bans)
                tr = get_champ_trait(cn)
                c_dmg = 0.0
                c_frt = 0.0
                if len(our_picks) >= 3:
                    needs_ap = ad_count >= 3 or (ad_count >= 2 and ap_count == 0 and mix_count == 0)
                    needs_ad = ap_count >= 3 or (ap_count >= 2 and ad_count == 0 and mix_count == 0)
                    if (needs_ap and tr.damage == "AP") or (needs_ad and tr.damage == "AD"):
                        c_dmg = 1.0
                    if front_sum <= 2 <= tr.frontline:
                        c_frt = 1.0
                c_anti_tank_shred = (
                    min(1.0, opp_tanks / 2.0) * (tr.tank_shred / 3.0)
                    if (need_tank_shred_flag and tr.tank_shred >= 2)
                    else 0.0
                )
                c_anti_dive_peel = (tr.peel / 3.0) if (need_anti_dive_flag and tr.peel >= 2) else 0.0
                c_anti_poke_engage = (tr.engage / 3.0) if (need_anti_poke_flag and tr.engage >= 2) else 0.0
                c_true_tank_need = (1.0 if tr.frontline >= 3 else 0.0) if need_true_tank_flag else 0.0
                cand_sup_sc = 0.25 if float(rp.get("support", 0.0)) >= 0.55 else 1.0
                if need_ap_carry_flag:
                    c_carry_dmg_bal = (1.0 if tr.damage == "AP" else (0.4 if tr.damage == "MIX" else 0.0)) * cand_sup_sc
                elif need_ad_carry_flag:
                    c_carry_dmg_bal = (1.0 if tr.damage == "AD" else (0.4 if tr.damage == "MIX" else 0.0)) * cand_sup_sc
                else:
                    c_carry_dmg_bal = 0.0
                c_anti_sidelane = (tr.sidelane / 3.0) if (need_sidelane_flag and tr.sidelane >= 2) else 0.0
                raw_scores[cn] = (
                    _w("pick_role_log_w") * math.log(max(0.015, role_fit))
                    + _w("pick_meta_pick_lin_w") * mp
                    + _w("pick_meta_pick_log_w") * log_sub(mp, 20.0)
                    + _w("pick_meta_pres_lin_w") * mpr
                    + _w("pick_meta_pres_log_w") * log_sub(mpr, 15.0)
                    + (_w("pick_fp1_meta_log_w") * log_sub(mfp, 25.0) if is_fp1 else 0.0)
                    + (_w("pick_early_fp1_log_w") * log_sub(mfp, 25.0) if (is_early_pick and not is_fp1) else 0.0)
                    + _w("pick_comfort_lin_w") * oa
                    + _w("pick_comfort_log_w") * log_sub(oa, 20.0)
                    + _w("pick_comfort_x_meta_w") * (log_sub(oa, 15.0) * log_sub(mpr, 15.0))
                    + _w("pick_hot_w") * our_hot.get(cn, 0.0)
                    + _w("pick_team_p1_habit_w") * float(our_p1_picks.get(cn, 0.0))
                    + _w("pick_team_all_habit_w") * float(our_all_picks.get(cn, 0.0))
                    + _w("pick_resp_our_w") * log_sub(float(resp_our_rates.get(cn, 0.0)), 20.0)
                    + _w("pick_syn_w") * syn_s
                    + _w("pick_ctr_w") * ctr_s
                    + _w("pick_setup_tell_w") * set_s
                    + _w("pick_comp_dmg_w") * c_dmg
                    + _w("pick_comp_front_w") * c_frt
                    + (_w("pick_series_opp_banned_w") if cn in opp_prior_bans else 0.0)
                    + _w("pick_anti_tank_shred_w") * c_anti_tank_shred
                    + _w("pick_anti_dive_peel_w") * c_anti_dive_peel
                    + _w("pick_anti_poke_engage_w") * c_anti_poke_engage
                    + _w("pick_true_tank_need_w") * c_true_tank_need
                    + _w("pick_carry_dmg_balance_w") * c_carry_dmg_bal
                    + _w("pick_anti_sidelane_w") * c_anti_sidelane
                )
            elif seq_num <= 6:
                ea = opp_aff.get(cn, 0.0)
                oa = our_aff.get(cn, 0.0)
                cb1 = float(p1_ban_rates.get(cn, 0.0))
                ro = float(resp_opp_rates.get(cn, 0.0))
                self_p = -oa if (acting_is_fp_ban and oa >= 0.05 and oa >= ea * 0.85) else 0.0
                raw_scores[cn] = (
                    _w("ban1_meta_ban_lin_w") * mb
                    + _w("ban1_meta_ban_log_w") * log_sub(mb, 20.0)
                    + _w("ban1_meta_pres_lin_w") * mpr
                    + _w("ban1_meta_pres_log_w") * log_sub(mpr, 15.0)
                    + (0.0 if acting_is_fp_ban else _w("ban1_sp_fp1_op_w") * mfp)
                    + (0.0 if acting_is_fp_ban else _w("ban1_sp_fp1_log_w") * log_sub(mfp, 25.0))
                    + _w("ban1_target_lin_w") * ea
                    + _w("ban1_target_log_w") * log_sub(ea, 20.0)
                    + _w("ban1_target_x_meta_w") * (log_sub(ea, 15.0) * log_sub(mpr, 15.0))
                    + _w("ban1_target_hot_w") * opp_hot.get(cn, 0.0)
                    + _w("ban1_coach_hab_lin_w") * cb1
                    + _w("ban1_coach_hab_log_w") * log_sub(cb1, 20.0)
                    + _w("ban1_respect_opp_lin_w") * ro
                    + _w("ban1_respect_opp_log_w") * log_sub(ro, 20.0)
                    + _w("ban1_opp_p1_pick_w") * float(opp_p1_picks.get(cn, 0.0))
                    + _w("ban1_opp_all_pick_w") * float(opp_all_picks.get(cn, 0.0))
                    + _w("ban1_fp_self_protect_w") * self_p
                    + (_w("ban1_series_repeat_w") if cn in prior_series_bans else 0.0)
                )
            else:
                opp_role_fit = sum(float(rp.get(rl, 0.0)) * opp_open[rl] for rl in ROLES)
                ea = opp_aff.get(cn, 0.0)
                cb2 = float(p2_ban_rates.get(cn, 0.0))
                ro = float(resp_opp_rates.get(cn, 0.0))
                duo_b = sum(
                    min(1.6, max(0.0, float(syn_lifts.get(f"{min(cn, el)}|{max(cn, el)}", 0.0))))
                    for el in opp_picks
                )
                raw_scores[cn] = (
                    _w("ban2_role_log_w") * math.log(max(0.015, opp_role_fit))
                    + _w("ban2_meta_pick_lin_w") * mp
                    + _w("ban2_meta_pick_log_w") * log_sub(mp, 20.0)
                    + _w("ban2_meta_ban_lin_w") * mb
                    + _w("ban2_meta_ban_log_w") * log_sub(mb, 20.0)
                    + _w("ban2_meta_pres_log_w") * log_sub(mpr, 15.0)
                    + _w("ban2_target_lin_w") * ea
                    + _w("ban2_target_log_w") * log_sub(ea, 20.0)
                    + _w("ban2_target_x_meta_w") * (log_sub(ea, 15.0) * log_sub(mpr, 15.0))
                    + _w("ban2_target_hot_w") * opp_hot.get(cn, 0.0)
                    + _w("ban2_coach_hab_lin_w") * cb2
                    + _w("ban2_coach_hab_log_w") * log_sub(cb2, 20.0)
                    + _w("ban2_respect_opp_log_w") * log_sub(ro, 20.0)
                    + _w("ban2_opp_all_pick_w") * float(opp_all_picks.get(cn, 0.0))
                    + _w("ban2_duo_block_w") * duo_b
                    + (_w("ban2_series_repeat_w") if cn in prior_series_bans else 0.0)
                )

        probs = _softmax(raw_scores, temp=float(pw.get("policy_temperature", 1.0)))
        return raw_scores, probs, our_open, opp_open

    # ------------------------------------------------------------------
    # Tool Implementations
    # ------------------------------------------------------------------

    def _tool_list_teams(self, args: dict[str, Any]) -> dict[str, Any]:
        region_q = str(args.get("region") or "").strip().lower()
        tier_q = str(args.get("tier") or "all").strip().lower()
        if tier_q not in ("all", "tier1", "tier2"):
            raise ValueError(f"Invalid tier '{tier_q}': expected 'all', 'tier1', or 'tier2'.")
        search_q = str(args.get("search") or "").strip().lower()
        raw_limit = _parse_int_arg(args.get("limit"), "limit", default=20)
        if raw_limit < 1 or raw_limit > 50:
            raise ValueError("limit must be between 1 and 50.")
        limit = raw_limit

        rows = []
        for item in self.store.teams_index.get("teams", []):
            if tier_q in ("tier1", "tier2") and item.get("tier") != tier_q:
                continue
            if region_q and region_q not in ("all", "*") and region_q not in str(item.get("region", "")).lower():
                continue
            if search_q:
                hay = f"{item.get('team_name', '')} {item.get('head_coach', '')}".lower()
                if search_q not in hay:
                    continue
            rows.append(
                {
                    "team_id": item["team_id"],
                    "team_name": item["team_name"],
                    "region": item["region"],
                    "tier": item["tier"],
                    "elo": item["elo"],
                    "active_era": item["active_era_label"],
                    "record": f"{item['active_wins']}-{item['active_games'] - item['active_wins']}",
                    "win_rate": round(float(item["active_wr"]), 3),
                    "avg_gd14": item.get("avg_gd14"),
                    "head_coach": item.get("head_coach"),
                    "starters": item.get("starters"),
                }
            )
        return {
            "total_teams_in_corpus": len(self.store.teams_index.get("teams", [])),
            "active_patch_window": self.store.teams_index.get("active_patch_window"),
            "matched_count": len(rows),
            "teams": rows[:limit],
        }

    def _tool_scout_matchup(self, args: dict[str, Any]) -> dict[str, Any]:
        our = self.store.get_team(str(args.get("our_team") or ""))
        opp = self.store.get_team(str(args.get("opponent_team") or ""))
        if our["team_id"] == opp["team_id"]:
            raise ValueError("Self-matchup is not allowed: our_team and opponent_team must be distinct teams.")

        def _pocket_picks(team_doc: dict[str, Any]) -> list[dict[str, Any]]:
            pockets = []
            for rl in ROLES:
                pl = (team_doc.get("active_lineup") or {}).get(rl)
                if not pl:
                    continue
                for entry in pl.get("pool") or []:
                    if entry.get("pocket_flex") and int(entry.get("games", 0)) >= 2:
                        pockets.append(
                            {
                                "role": rl,
                                "player": pl["player_name"],
                                "champion": entry["champion"],
                                "games": entry["games"],
                                "wins": entry["wins"],
                                "raw_wr": round(float(entry["raw_wr"]), 3),
                            }
                        )
            return pockets

        def _team_summary(team_doc: dict[str, Any]) -> dict[str, Any]:
            m = team_doc.get("macro") or {}
            cdna = team_doc.get("coach_dna") or {}
            scen = (team_doc.get("explorer") or {}).get("scenarios") or {}
            blue_s = (scen.get("blue") or {}).get("summary") or {}
            red_s = (scen.get("red") or {}).get("summary") or {}
            blue_top = blue_s.get("jungle_start_top_rate")
            red_top = red_s.get("jungle_start_top_rate")
            side_delta_pp = (
                round(abs(float(blue_top) - float(red_top)) * 100.0, 1)
                if blue_top is not None and red_top is not None
                else None
            )
            return {
                "team_id": team_doc["team_id"],
                "team_name": team_doc["team_name"],
                "elo": team_doc.get("elo"),
                "era": team_doc.get("active_era_label"),
                "games": m.get("games"),
                "win_rate": round(float(team_doc.get("base_win_rate", 0.0)), 3),
                "avg_gd14": m.get("avg_gd14"),
                "jungle_start_top_rate": (m.get("jungle_start_top") or {}).get("rate"),
                "blue_jungle_start_top_rate": blue_top,
                "red_jungle_start_top_rate": red_top,
                "jungle_start_side_delta_pp": side_delta_pp,
                "first_dragon_rate": (m.get("first_dragon") or {}).get("rate"),
                "first_grubs_rate": (m.get("first_grubs") or {}).get("rate"),
                "first_gank_shares": m.get("first_gank_shares"),
                "head_coach": (cdna.get("active_regime") or {}).get("head_coach"),
                "coach_verified": (cdna.get("active_regime") or {}).get("verified"),
                "starters": {
                    rl: {
                        "player": team_doc["active_lineup"][rl]["player_name"],
                        "games": team_doc["active_lineup"][rl]["games"],
                        "avg_gd14": team_doc["active_lineup"][rl].get("avg_gd14"),
                        "comfort_ge3": team_doc["active_lineup"][rl].get("comfort_count_ge3"),
                        "top_champs": [
                            {
                                "champion": p["champion"],
                                "games": p["games"],
                                "wr": round(float(p["raw_wr"]), 3),
                            }
                            for p in (team_doc["active_lineup"][rl].get("pool") or [])[:3]
                        ],
                    }
                    for rl in ROLES
                    if rl in (team_doc.get("active_lineup") or {})
                },
                "off_role_pockets": _pocket_picks(team_doc),
            }

        h2h = (our.get("h2h_by_opp") or {}).get(str(opp["team_id"]))
        if h2h is None:
            rev = (opp.get("h2h_by_opp") or {}).get(str(our["team_id"]))
            if rev is not None:
                def _flip_recent_entry(rec: Any) -> Any:
                    if not isinstance(rec, dict):
                        return rec
                    out_r = dict(rec)
                    if "side" in rec:
                        out_r["side"] = "R" if rec["side"] == "B" else "B"
                    if "fp" in rec and rec["fp"] is not None:
                        out_r["fp"] = 0 if int(rec["fp"]) == 1 else 1
                    if "won" in rec and rec["won"] is not None:
                        out_r["won"] = 0 if bool(rec["won"]) else 1
                    if "gd14" in rec and rec["gd14"] is not None:
                        out_r["gd14"] = -rec["gd14"]
                    if "our_picks" in rec or "opp_picks" in rec:
                        out_r["our_picks"] = list(rec.get("opp_picks") or [])
                        out_r["opp_picks"] = list(rec.get("our_picks") or [])
                    return out_r

                flipped_recent = [_flip_recent_entry(rec) for rec in (rev.get("recent") or [])]
                h2h = {
                    "opp_id": str(opp["team_id"]),
                    "opp_name": opp["team_name"],
                    "games": rev["games"],
                    "wins": rev["games"] - rev["wins"],
                    "series_wins": rev["series_losses"],
                    "series_losses": rev["series_wins"],
                    "bans_by_us": rev.get("bans_by_opp", []),
                    "bans_by_opp": rev.get("bans_by_us", []),
                    "recent": flipped_recent,
                }
        opp_p1_bans = (opp.get("frequent_bans_phase1") or [])[:5]
        opp_fp_favs = (opp.get("first_pick_favorites") or [])[:5]
        opp_how_to_win = (opp.get("how_to_win") or [])[:4]
        our_protect = (our.get("protect_our_picks") or [])[:4]

        return {
            "our_team": _team_summary(our),
            "opponent_team": _team_summary(opp),
            "head_to_head": h2h,
            "opponent_phase1_bans": opp_p1_bans,
            "opponent_first_pick_favorites": opp_fp_favs,
            "how_to_beat_opponent": opp_how_to_win,
            "our_picks_to_protect": our_protect,
        }

    def _canon_champ_list(
        self, items: Any, field_name: str = "champions", *, strict: bool = False
    ) -> list[str]:
        if items is None:
            return []
        if isinstance(items, (str, bytes)) or not isinstance(items, (list, tuple, set)):
            raise ValueError(f"'{field_name}' must be a JSON array of champion name strings.")
        out: list[str] = []
        for raw in items:
            s = str(raw).strip()
            if not s:
                continue
            try:
                out.append(self.store.resolve_champion(s))
            except ValueError:
                if strict:
                    raise
                out.append(s)
        return out

    def _tool_fearless_role_pinch(self, args: dict[str, Any]) -> dict[str, Any]:
        opp = self.store.get_team(str(args.get("opponent_team") or ""))
        burned = set(self._canon_champ_list(args.get("burned_champions"), "burned_champions", strict=True))
        extra_bans = set(self._canon_champ_list(args.get("extra_bans"), "extra_bans", strict=True))
        blocked = burned | extra_bans

        role_rows = []
        for rl in ROLES:
            pl = (opp.get("active_lineup") or {}).get(rl)
            if not pl:
                continue
            pool = pl.get("pool") or []
            proven_all = [
                p for p in pool if int(p.get("games", 0)) >= 2 and float(p.get("raw_wr", 0.0)) > 0.0
            ]
            remaining = [p for p in proven_all if p["champion"] not in blocked]
            # Standardized across Web, Kotlin IDE Plugin, and MCP: comfort_ge3 = games >= 3
            remaining_comfort = [p for p in pool if int(p.get("games", 0)) >= 3 and p["champion"] not in blocked]
            remaining_winning = [
                p for p in remaining_comfort if float(p.get("raw_wr", 0.0)) >= 0.45
            ]
            pinch_targets = [
                {
                    "champion": p["champion"],
                    "games": p["games"],
                    "wins": p["wins"],
                    "raw_wr": round(float(p["raw_wr"]), 3),
                }
                for p in sorted(
                    remaining,
                    key=lambda item: (float(item.get("raw_wr", 0.0)) >= 0.5, int(item.get("games", 0)), float(item.get("eb_wr", 0.0))),
                    reverse=True,
                )[:3]
            ]
            # Collapse risk score: higher when fewer comfort & winning options survive
            collapse_score = round(1.0 / (1.0 + len(remaining_comfort) + 0.5 * len(remaining_winning)), 3)
            role_rows.append(
                {
                    "role": rl,
                    "player": pl["player_name"],
                    "total_proven_pool": len(proven_all),
                    "remaining_proven": len(remaining),
                    "remaining_comfort_ge3": len(remaining_comfort),
                    "remaining_winning_comfort_ge3": len(remaining_winning),
                    "pool_collapse_risk": collapse_score,
                    "top_pinch_targets": pinch_targets,
                }
            )

        role_rows.sort(
            key=lambda item: (item["remaining_comfort_ge3"], item["remaining_proven"], -item["pool_collapse_risk"])
        )
        opp_games = int((opp.get("macro") or {}).get("games") or 0)
        low_sample = opp_games < 10
        all_zero_pool = bool(role_rows) and all(
            r["remaining_comfort_ge3"] == 0 and r["remaining_proven"] == 0 for r in role_rows
        )
        weakest = None if all_zero_pool else (role_rows[0] if role_rows else None)
        return {
            "opponent_team": opp["team_name"],
            "opponent_games": opp_games,
            "low_sample": low_sample,
            "low_sample_note": (
                f"Low sample ({opp_games} games) — insufficient multi-game pool depth to isolate a single Fearless pinch lane."
                if (low_sample and all_zero_pool)
                else None
            ),
            "burned_count": len(burned),
            "extra_bans_count": len(extra_bans),
            "priority_pinch_role": weakest["role"] if weakest else None,
            "priority_pinch_player": weakest["player"] if weakest else None,
            "roles_ranked_by_vulnerability": role_rows,
        }

    def _tool_predict_draft_turn(self, args: dict[str, Any]) -> dict[str, Any]:
        acting = self.store.get_team(str(args.get("acting_team") or ""))
        opp = self.store.get_team(str(args.get("opp_team") or ""))
        if acting["team_id"] == opp["team_id"]:
            raise ValueError("Self-matchup is not allowed: acting_team and opp_team must be distinct teams.")
        action_type = str(args.get("action_type") or "").strip().lower()
        if action_type not in ("ban", "pick"):
            raise ValueError("action_type must be 'ban' or 'pick'.")
        seq_num = _parse_int_arg(args.get("seq_num"), "seq_num")
        if not (1 <= seq_num <= 20):
            raise ValueError("seq_num must be between 1 and 20.")
        expected_action = DRAFT_SCHEDULE_2026[seq_num - 1][2]
        if action_type != expected_action:
            raise ValueError(
                f"Schedule mismatch: seq_num {seq_num} ({DRAFT_SCHEDULE_2026[seq_num - 1][4]}) "
                f"requires action_type='{expected_action}', got '{action_type}'."
            )

        our_picks = self._canon_champ_list(args.get("our_picks"), "our_picks", strict=True)
        opp_picks = self._canon_champ_list(args.get("opp_picks"), "opp_picks", strict=True)
        our_bans = self._canon_champ_list(args.get("our_bans"), "our_bans", strict=True)
        opp_bans = self._canon_champ_list(args.get("opp_bans"), "opp_bans", strict=True)
        burned = self._canon_champ_list(args.get("burned_fearless"), "burned_fearless", strict=True)
        if len(our_picks) > 5 or len(opp_picks) > 5:
            raise ValueError("Invalid draft state: a team cannot have more than 5 locked picks.")
        if len(our_bans) > 5 or len(opp_bans) > 5:
            raise ValueError("Invalid draft state: a team cannot have more than 5 bans.")
        if action_type == "pick" and len(our_picks) >= 5:
            raise ValueError("Invalid draft state: our_picks already contains 5 locked champions on a pick turn.")
        if action_type == "ban" and len(our_bans) >= 5:
            raise ValueError("Invalid draft state: our_bans already contains 5 bans on a ban turn.")
        if seq_num <= 6 and (our_picks or opp_picks):
            raise ValueError(
                f"Invalid draft state: seq_num {seq_num} is in Phase-1 Ban rotation (turns 1-6), so locked picks cannot exist yet."
            )
        # Validate seq_num vs total picks AND bans already locked before seq_num
        slot_order = DRAFT_SCHEDULE_2026[seq_num - 1][3]
        max_our_prior_picks = sum(
            1 for s in DRAFT_SCHEDULE_2026[: seq_num - 1] if s[2] == "pick" and s[3] == slot_order
        )
        max_opp_prior_picks = sum(
            1 for s in DRAFT_SCHEDULE_2026[: seq_num - 1] if s[2] == "pick" and s[3] != slot_order
        )
        max_our_prior_bans = sum(
            1 for s in DRAFT_SCHEDULE_2026[: seq_num - 1] if s[2] == "ban" and s[3] == slot_order
        )
        max_opp_prior_bans = sum(
            1 for s in DRAFT_SCHEDULE_2026[: seq_num - 1] if s[2] == "ban" and s[3] != slot_order
        )
        max_total_prior_bans = max_our_prior_bans + max_opp_prior_bans
        max_side_prior_bans = max(max_our_prior_bans, max_opp_prior_bans)
        if len(our_picks) > max_our_prior_picks or len(opp_picks) > max_opp_prior_picks:
            raise ValueError(
                f"Invalid draft state: at seq_num {seq_num} ({DRAFT_SCHEDULE_2026[seq_num - 1][4]}), "
                f"at most {max_our_prior_picks} our_picks and {max_opp_prior_picks} opp_picks can exist "
                f"(got {len(our_picks)} and {len(opp_picks)})."
            )
        if (
            len(our_bans) + len(opp_bans) > max_total_prior_bans
            or len(our_bans) > max_side_prior_bans
            or len(opp_bans) > max_side_prior_bans
        ):
            raise ValueError(
                f"Invalid draft state: at seq_num {seq_num} ({DRAFT_SCHEDULE_2026[seq_num - 1][4]}), "
                f"at most {max_total_prior_bans} total bans (<= {max_side_prior_bans} per side) can exist "
                f"(got {len(our_bans)} and {len(opp_bans)})."
            )
        board_all = our_picks + opp_picks + our_bans + opp_bans + burned
        seen_board: set[str] = set()
        for b_ch in board_all:
            if b_ch in seen_board:
                raise ValueError(
                    f"Duplicate or overlapping champion '{b_ch}' across picks, bans, or burned_fearless."
                )
            seen_board.add(b_ch)
        prior_bans = set(
            self._canon_champ_list(args.get("prior_series_bans"), "prior_series_bans", strict=True)
        )
        prior_bans_opp = set(
            self._canon_champ_list(
                args.get("prior_series_bans_opp"), "prior_series_bans_opp", strict=True
            )
        )
        raw_acting_pids = args.get("acting_pids")
        if raw_acting_pids is not None and (
            isinstance(raw_acting_pids, (str, bytes)) or not isinstance(raw_acting_pids, list)
        ):
            raise ValueError("'acting_pids' must be a JSON array of player ID strings.")
        raw_opp_pids = args.get("opp_pids")
        if raw_opp_pids is not None and (
            isinstance(raw_opp_pids, (str, bytes)) or not isinstance(raw_opp_pids, list)
        ):
            raise ValueError("'opp_pids' must be a JSON array of player ID strings.")
        acting_pids = [str(p) for p in raw_acting_pids] if raw_acting_pids else None
        opp_pids = [str(p) for p in raw_opp_pids] if raw_opp_pids else None
        raw_top_k = _parse_int_arg(args.get("top_k"), "top_k", default=5)
        if raw_top_k < 1 or raw_top_k > 15:
            raise ValueError("top_k must be between 1 and 15.")
        top_k = raw_top_k

        unavailable = set(our_picks + opp_picks + our_bans + opp_bans + burned)
        raw_scores, probs, our_open, opp_open = self._score_slot_exact(
            action_type=action_type,
            seq_num=seq_num,
            acting_team=acting,
            opp_team=opp,
            our_picks=our_picks,
            opp_picks=opp_picks,
            our_bans=our_bans,
            unavailable=unavailable,
            prior_series_bans=prior_bans,
            prior_series_bans_opp=prior_bans_opp,
            acting_pids=acting_pids,
            opp_pids=opp_pids,
        )
        ranked = sorted(raw_scores.items(), key=lambda kv: (-kv[1], kv[0]))[:top_k]

        # Compute Pick Steal Risk when acting on a pick turn with intervening enemy slots
        steal_risk = None
        if action_type == "pick" and ranked:
            top_champ = ranked[0][0]
            slot_meta = DRAFT_SCHEDULE_2026[seq_num - 1]
            acting_order = slot_meta[3]  # "FP" or "SP"
            intervening_opp = []
            seen_opp = False
            has_next_our_pick = False
            for nxt in DRAFT_SCHEDULE_2026[seq_num:]:
                if nxt[3] == acting_order and nxt[2] == "pick":
                    if not seen_opp:
                        continue
                    has_next_our_pick = True
                    break
                if nxt[3] != acting_order:
                    seen_opp = True
                    intervening_opp.append(nxt)
            if has_next_our_pick and intervening_opp:
                survival = 1.0
                for opp_sl in intervening_opp:
                    _, opp_probs, _, _ = self._score_slot_exact(
                        action_type=opp_sl[2],
                        seq_num=opp_sl[0],
                        acting_team=opp,
                        opp_team=acting,
                        our_picks=opp_picks,
                        opp_picks=our_picks,
                        our_bans=opp_bans,
                        unavailable=unavailable,
                        prior_series_bans=prior_bans_opp,
                        prior_series_bans_opp=prior_bans,
                        acting_pids=opp_pids,
                        opp_pids=acting_pids,
                    )
                    p_slot = min(0.85, max(0.0, opp_probs.get(top_champ, 0.0)))
                    survival *= 1.0 - p_slot
                steal_pct = round((1.0 - survival) * 100)
                level = "lock_now" if steal_pct >= 22 else ("contested" if steal_pct >= 10 else "delayable")
                steal_risk = {
                    "champion": top_champ,
                    "level": level,
                    "steal_prob_pct": steal_pct,
                    "intervening_opp_slots": len(intervening_opp),
                }

        return {
            "model_version": self.store.draft_model.get("model_version"),
            "acting_team": acting["team_name"],
            "opp_team": opp["team_name"],
            "action_type": action_type,
            "seq_num": seq_num,
            "our_open_roles": {rl: round(our_open[rl], 3) for rl in ROLES},
            "opp_open_roles": {rl: round(opp_open[rl], 3) for rl in ROLES},
            "recommendations": [
                {
                    "rank": idx + 1,
                    "champion": ch_name,
                    "raw_score": round(sc, 5),
                    "prob": round(probs[ch_name], 5),
                }
                for idx, (ch_name, sc) in enumerate(ranked)
            ],
            "pick_steal_risk": steal_risk,
        }

    def _tool_lookup_champion_intel(self, args: dict[str, Any]) -> dict[str, Any]:
        cname = self.store.resolve_champion(str(args.get("champion") or ""))
        role_filter = str(args.get("role") or "all").strip().lower()
        if role_filter not in ("all", *ROLES):
            raise ValueError(f"Invalid role '{role_filter}'. Must be one of: all, {', '.join(ROLES)}.")
        mdl = self.store.draft_model
        cm = mdl["champions"][cname]

        def _counter_quality(lc: dict[str, Any]) -> float:
            g_n = float(lc.get("games") or 0)
            sample_w = g_n / (g_n + 8.0) if g_n > 0 else 0.0
            gd_val = float(lc.get("avg_gd14") or 0.0)
            gd_term = max(-250.0, min(500.0, gd_val)) / 80.0
            return sample_w * (float(lc.get("elo_edge") or 0.0) * 100.0 + gd_term)

        counters_against = sorted(
            (
                lc
                for lc in mdl.get("lane_counters", [])
                if lc["vs"] == cname
                and (role_filter == "all" or lc["role"] == role_filter)
                and _counter_quality(lc) > 0.0
            ),
            key=_counter_quality,
            reverse=True,
        )[:6]
        favorable_into = sorted(
            (
                lc
                for lc in mdl.get("lane_counters", [])
                if lc["champ"] == cname
                and (role_filter == "all" or lc["role"] == role_filter)
                and _counter_quality(lc) > 0.0
            ),
            key=_counter_quality,
            reverse=True,
        )[:6]
        synergies = [
            sp
            for sp in mdl.get("synergy_pairs", [])
            if sp["a"] == cname or sp["b"] == cname
        ][:6]

        tr = get_champ_trait(cname)
        return {
            "champion": cname,
            "archetype": cm.get("archetype"),
            "damage": cm.get("damage"),
            "is_tank": bool(cm.get("is_tank", tr.is_tank)),
            "frontline": cm.get("frontline", tr.frontline),
            "engage": cm.get("engage", tr.engage),
            "peel": cm.get("peel", tr.peel),
            "range_poke": cm.get("range_poke", tr.range_poke),
            "waveclear": cm.get("waveclear", tr.waveclear),
            "tank_shred": cm.get("tank_shred", tr.tank_shred),
            "lockdown_cc": cm.get("lockdown_cc", tr.lockdown_cc),
            "sidelane": cm.get("sidelane", tr.sidelane),
            "power_window": tr.power_window,
            "role_probs": cm.get("role_probs"),
            "patch_presence": cm.get("patch_presence"),
            "patch_pick_rate": cm.get("patch_pick_rate"),
            "patch_ban_rate": cm.get("patch_ban_rate"),
            "patch_fp1_rate": cm.get("patch_fp1_rate"),
            "pro_picks": cm.get("pro_picks"),
            "blind_safety": cm.get("blind_safety"),
            "avg_pick_slot": cm.get("avg_pick_slot"),
            "blind_rate": cm.get("blind_rate"),
            "blind_wr": cm.get("blind_wr"),
            "top_counters_against": counters_against,
            "favorable_lane_matchups": favorable_into,
            "top_2v2_synergies": synergies,
            "empirical_setup_ban_tells": (mdl.get("empirical_setup_ban_tells") or {}).get(cname, []),
        }

    def _tool_get_validation_proof(self, _args: dict[str, Any]) -> dict[str, Any]:
        val = self.store.validation_report
        return {
            "model_version": self.store.draft_model.get("model_version"),
            "hygiene": val.get("hygiene"),
            "backtest_2025_h2": val.get("backtest_2025_h2"),
            "backtest_2026": val.get("backtest_2026"),
            "parity_vectors_count": len(val.get("parity_vectors") or []),
            "logistic_weights": self.store.draft_model.get("logistic_weights"),
        }

    # ------------------------------------------------------------------
    # JSON-RPC 2.0 Dispatcher
    # ------------------------------------------------------------------

    def handle_request(self, req: dict[str, Any]) -> Optional[Dict[str, Any]]:
        raw_id = req.get("id")
        valid_id = raw_id is None or isinstance(raw_id, str) or (isinstance(raw_id, int) and not isinstance(raw_id, bool))
        if (
            req.get("jsonrpc") != "2.0"
            or not isinstance(req.get("method"), str)
            or not req.get("method")
            or ("id" in req and not valid_id)
        ):
            return {
                "jsonrpc": "2.0",
                "id": raw_id if valid_id else None,
                "error": {
                    "code": -32600,
                    "message": "Invalid Request: expected JSON-RPC 2.0 object with string 'method' and valid string/int/null 'id'.",
                },
            }

        method = req["method"]
        is_notification = "id" not in req
        req_id = req.get("id")
        raw_params = req.get("params")

        # JSON-RPC 2.0: any request without an 'id' member is a Notification and MUST NOT receive a response
        if is_notification:
            return None

        if raw_params is None:
            params: dict[str, Any] = {}
        elif isinstance(raw_params, dict):
            params = raw_params
        else:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32602, "message": "Invalid params: expected a JSON object."},
            }

        if method == "initialize":
            client_proto = str(params.get("protocolVersion") or MCP_PROTOCOL_VERSION)
            proto = client_proto if client_proto in SUPPORTED_PROTOCOLS else MCP_PROTOCOL_VERSION
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": proto,
                    "capabilities": {"tools": {"listChanged": False}},
                    "serverInfo": {
                        "name": "d-rift-scouting-mcp",
                        "version": "1.0.0",
                    },
                },
            }

        if method == "ping":
            return {"jsonrpc": "2.0", "id": req_id, "result": {}}

        if method == "tools/list":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": self._tool_defs}}

        if method == "tools/call":
            raw_tool_name = params.get("name")
            if not isinstance(raw_tool_name, str) or not raw_tool_name.strip():
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {
                        "code": -32602,
                        "message": "Invalid params: tool 'name' must be a non-empty string.",
                    },
                }
            tool_name = raw_tool_name.strip()
            raw_tool_args = params.get("arguments")
            if raw_tool_args is None:
                tool_args: dict[str, Any] = {}
            elif isinstance(raw_tool_args, dict):
                tool_args = raw_tool_args
            else:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {
                        "code": -32602,
                        "message": "Invalid params: tool 'arguments' must be a JSON object.",
                    },
                }
            dispatch = {
                "list_teams": self._tool_list_teams,
                "scout_matchup": self._tool_scout_matchup,
                "fearless_role_pinch": self._tool_fearless_role_pinch,
                "predict_draft_turn": self._tool_predict_draft_turn,
                "lookup_champion_intel": self._tool_lookup_champion_intel,
                "get_validation_proof": self._tool_get_validation_proof,
            }
            handler = dispatch.get(tool_name)
            if handler is None:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": f"Unknown tool: {tool_name}"}],
                        "isError": True,
                    },
                }
            try:
                payload = handler(tool_args)
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(payload, ensure_ascii=False, indent=2),
                            }
                        ],
                        "structuredContent": payload,
                        "isError": False,
                    },
                }
            except Exception as exc:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": f"Tool error ({tool_name}): {exc}"}],
                        "isError": True,
                    },
                }

        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": f"Method not found: {method}"},
        }

    def serve_stdio(self) -> int:
        if hasattr(sys.stdin, "reconfigure"):
            sys.stdin.reconfigure(encoding="utf-8")
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8", newline="\n")
        max_line_bytes = 262_144  # 256 KiB line cap to guard stdio memory usage
        while True:
            raw_line = sys.stdin.readline(max_line_bytes + 1)
            if not raw_line:
                break
            if len(raw_line) > max_line_bytes and not raw_line.endswith("\n"):
                # Drain remainder of oversized line safely
                while True:
                    chunk = sys.stdin.readline(max_line_bytes)
                    if not chunk or chunk.endswith("\n"):
                        break
                err = {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32600, "message": "Invalid Request: message exceeds 256 KiB limit."},
                }
                sys.stdout.write(json.dumps(err) + "\n")
                sys.stdout.flush()
                continue
            line = raw_line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except json.JSONDecodeError as exc:
                err = {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32700, "message": f"Parse error: {exc}"},
                }
                sys.stdout.write(json.dumps(err) + "\n")
                sys.stdout.flush()
                continue
            if not isinstance(req, dict):
                err = {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32600, "message": "Invalid Request: JSON-RPC payload must be an object."},
                }
                sys.stdout.write(json.dumps(err) + "\n")
                sys.stdout.flush()
                continue

            try:
                resp = self.handle_request(req)
            except Exception as exc:
                resp = {
                    "jsonrpc": "2.0",
                    "id": req.get("id"),
                    "error": {"code": -32603, "message": f"Internal error: {exc}"},
                }
            if resp is not None:
                sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
                sys.stdout.flush()
        return 0


def default_public_data_dir() -> Path:
    env_dir = os.environ.get("DRIFT_DATA_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return Path(__file__).resolve().parents[3] / "web" / "public" / "data"


def main(argv: Optional[List[str]] = None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    data_dir = default_public_data_dir()
    if "--data-dir" in args:
        idx = args.index("--data-dir")
        if idx + 1 < len(args):
            data_dir = Path(args[idx + 1]).expanduser().resolve()
    server = DRiftMcpServer(data_dir=data_dir)
    return server.serve_stdio()


if __name__ == "__main__":
    raise SystemExit(main())
