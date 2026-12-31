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
from typing import Any, Optional

from .ontology import ROLES, get_champ_trait
from .policy_core import (
    POLICY_WEIGHTS,
    apply_residual_gbdt_to_logits,
    compute_owner_remaining_pool_share,
    compute_role_avail_meta_share,
    infer_open_roles_distribution,
    log_sub,
)

MCP_PROTOCOL_VERSION = "2025-06-18"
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
        self.patch_intel: dict[str, Any] = (
            self._read_json("patch_intel.json")
            if (self.data_dir / "patch_intel.json").is_file()
            else {"latest_patch": "", "patches": [], "tournaments": []}
        )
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
    """Stateless, read-only JSON-RPC 2.0 MCP server exposing 10 pro LoL scouting & draft V2 tools."""

    def __init__(self, data_dir: Path) -> None:
        self.store = DRiftDataStore(data_dir)
        vr = self.store.validation_report
        bt26 = vr.get("backtest_2026") or {}
        na26 = (bt26.get("next_action_prediction") or {}).get("draftedge_full") or {}
        om26 = bt26.get("outcome_draft_edge_model") or {}
        t5_pct = f"{float(na26.get('top5', 0.5800)) * 100:.2f}%"
        g35_pct = f"{float(na26.get('fearless_g3_plus_top5', 0.5720)) * 100:.2f}%"
        ll_str = f"{float(om26.get('draftedge_full_logloss', 0.6382)):.4f}"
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
                        "game_number": {"type": "integer", "minimum": 1, "maximum": 5, "default": 1, "description": "Series game number (1..5) for Hard Fearless scaling."},
                        "our_picks": {"type": "array", "items": {"type": "string"}, "default": []},
                        "opp_picks": {"type": "array", "items": {"type": "string"}, "default": []},
                        "our_bans": {"type": "array", "items": {"type": "string"}, "default": []},
                        "opp_bans": {"type": "array", "items": {"type": "string"}, "default": []},
                        "burned_fearless": {"type": "array", "items": {"type": "string"}, "default": []},
                        "prior_series_bans": {"type": "array", "items": {"type": "string"}, "default": []},
                        "prior_series_bans_opp": {"type": "array", "items": {"type": "string"}, "default": []},
                        "prior_series_ban_recency": {
                            "type": "object",
                            "additionalProperties": {"type": "number"},
                            "description": "Optional champion -> 0..1 recency weight map for prior-series repeat bans (defaults to 1.0 for champions in prior_series_bans).",
                        },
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
            {
                "name": "analyze_rofs_minimax",
                "description": (
                    "Solve the exact symmetric 2026 Right of First Selection (Map Side != Pick Order) "
                    "2-Stage Minimax game tree for `our_team` vs `opponent_team` (Web===Kotlin===MCP 1e-4 parity), "
                    "returning the optimal Stage-1 call, worst-case floor Win%, opponent best counter, and 2x2 terminal matrix."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "our_team": {"type": "string", "description": "Our team ID or name."},
                        "opponent_team": {"type": "string", "description": "Opponent team ID or name."},
                        "game_number": {"type": "integer", "minimum": 1, "maximum": 5, "default": 1},
                        "selector": {"type": "string", "enum": ["us", "opp"], "default": "us"},
                        "burned_champions": {
                            "type": "array",
                            "items": {"type": "string"},
                            "default": [],
                        },
                    },
                    "required": ["our_team", "opponent_team"],
                },
            },
            {
                "name": "get_patch_intel",
                "description": (
                    "Query official GRID patch-to-patch meta shifts (28 patches v15.1-v16.17) and 20 official "
                    "tournaments: surging/falling champions, Blue/FP/Red+FP splits, and Season 15 vs Season 16 rule context."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "patch": {"type": "string", "description": "Optional patch version (e.g. '16.17')."},
                        "tournament": {"type": "string", "description": "Optional tournament substring filter."},
                    },
                },
            },
            {
                "name": "evaluate_draft_outcome",
                "description": (
                    "Evaluate the symmetric 15-feature Elo-deconfounded pre-game + live draft win projection "
                    "and B=24 series-block bootstrap 90% confidence interval (P(A,B)+P(B,A)=1.0000). Win% uses learned weights only; "
                    "structural_risk and coach_rule_comp_guard_pp are a separate hand-set coach rule."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "our_team": {"type": "string"},
                        "opponent_team": {"type": "string"},
                        "our_map_side": {"type": "string", "enum": ["blue", "red"], "default": "blue"},
                        "our_is_first_pick": {"type": "boolean", "default": True},
                        "game_number": {"type": "integer", "minimum": 1, "maximum": 5, "default": 1},
                        "our_picks": {"type": "array", "items": {"type": "string"}, "default": []},
                        "opp_picks": {"type": "array", "items": {"type": "string"}, "default": []},
                        "burned_champions": {
                            "type": "array",
                            "items": {"type": "string"},
                            "default": [],
                            "description": "Optional prior-game Hard Fearless burned champions.",
                        },
                    },
                    "required": ["our_team", "opponent_team"],
                },
            },
            {
                "name": "lint_bo5_plan",
                "description": (
                    "Validate a 1-to-5 game Hard Fearless Bo5 Coach Pack (either custom `.drift` DSL text or "
                    "structured JSON games) offline for duplicate Fearless burns, unknown champions, off-role picks, "
                    "ban risk, tankless comps, 0-carry drafts, and Full-AD/Full-AP damage skew."
                ),
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "drift_dsl": {"type": "string", "description": "Optional raw `.drift` DSL text."},
                        "our_team": {"type": "string", "description": "Optional team override (required if not in DSL)."},
                        "opponent_team": {"type": "string", "description": "Optional opponent override."},
                        "games": {
                            "type": "array",
                            "description": "Optional list of {gameNumber, ourPicks, oppExpected} objects.",
                            "items": {"type": "object"},
                        },
                    },
                },
            },
        ]
        for _td in self._tool_defs:
            _td.setdefault("annotations", read_only_ann)

    # ------------------------------------------------------------------
    # Exact Parity Draft Scorer (Matches models_and_backtest.py & TS)
    # ------------------------------------------------------------------

    @staticmethod
    def _team_player_maps(
        team_doc: dict[str, Any], explicit_pids: Optional[list] = None
    ) -> tuple[dict[str, float], dict[str, float], list[dict[str, float]]]:
        by_pid: dict[str, dict[str, Any]] = {}
        by_name: dict[str, dict[str, Any]] = {}
        active_lineup = team_doc.get("active_lineup") or {}
        for pl in active_lineup.values():
            if pl and pl.get("player_id"):
                by_pid[str(pl["player_id"])] = pl
            if pl and pl.get("player_name"):
                by_name[str(pl["player_name"]).strip().lower()] = pl
        for sub in team_doc.get("substitutes") or []:
            if sub and sub.get("player_id"):
                by_pid.setdefault(str(sub["player_id"]), sub)
            if sub and sub.get("player_name"):
                by_name.setdefault(str(sub["player_name"]).strip().lower(), sub)

        if explicit_pids:
            players = []
            unknown: list[str] = []
            for raw_id in explicit_pids:
                key = str(raw_id).strip()
                hit = by_pid.get(key) or by_name.get(key.lower())
                if hit is not None:
                    players.append(hit)
                else:
                    unknown.append(key)
            if unknown:
                raise ValueError(
                    f"Unknown player_id/name(s) for {team_doc.get('team_name', 'team')}: {', '.join(unknown)}"
                )
        else:
            players = [active_lineup[rl] for rl in ROLES if rl in active_lineup]

        aff: dict[str, float] = {}
        hot: dict[str, float] = {}
        per_player_affs: list[dict[str, float]] = []
        for pl in players:
            pl_aff: dict[str, float] = {}
            for ch_n, val in (pl.get("affinity_live") or {}).items():
                fv = float(val)
                pl_aff[ch_n] = fv
                if fv > aff.get(ch_n, 0.0):
                    aff[ch_n] = fv
            per_player_affs.append(pl_aff)
            for ch_n, val in (pl.get("hot_live") or {}).items():
                fv = float(val)
                if fv > hot.get(ch_n, 0.0):
                    hot[ch_n] = fv
        return aff, hot, per_player_affs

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
        prior_series_bans_opp: Optional[set] = None,
        prior_series_ban_recency: Optional[dict] = None,
        acting_pids: Optional[list] = None,
        opp_pids: Optional[list] = None,
        game_number: int = 1,
    ) -> tuple[dict[str, float], dict[str, float], dict[str, float], dict[str, float]]:
        mdl = self.store.draft_model
        pw = mdl.get("policy_weights") or POLICY_WEIGHTS
        champs_map = mdl["champions"]
        role_probs = {cn: cm["role_probs"] for cn, cm in champs_map.items()}
        meta_pres = {cn: float(cm.get("patch_presence", 0.0)) for cn, cm in champs_map.items()}
        our_open = infer_open_roles_distribution(our_picks, role_probs)
        opp_open = infer_open_roles_distribution(opp_picks, role_probs)

        our_aff, our_hot, our_per_player = self._team_player_maps(acting_team, acting_pids)
        opp_aff, opp_hot, opp_per_player = self._team_player_maps(opp_team, opp_pids)
        avail_champs = [cn for cn in sorted(champs_map.keys()) if cn not in unavailable]
        avail_set = set(avail_champs)
        our_owner_share = compute_owner_remaining_pool_share(our_per_player, avail_set)
        opp_owner_share = compute_owner_remaining_pool_share(opp_per_player, avail_set)
        role_meta_share = compute_role_avail_meta_share(
            avail_champs,
            our_open if action_type == "pick" else opp_open,
            role_probs,
            meta_pres,
        )
        g_norm = min(1.0, max(0.0, float(game_number - 1) / 4.0))

        hab_all = mdl.get("team_habits") or {}
        act_hab = hab_all.get(str(acting_team["team_id"])) or {}
        opp_hab = hab_all.get(str(opp_team["team_id"])) or {}
        our_p1_picks = act_hab.get("p1_picks") or {}
        our_all_picks = act_hab.get("all_picks") or {}
        our_open_picks = act_hab.get("open_picks") or {}
        opp_p1_picks = opp_hab.get("p1_picks") or {}
        opp_all_picks = opp_hab.get("all_picks") or {}
        opp_open_picks = opp_hab.get("open_picks") or {}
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

        pick_pref = "pick1_" if is_early_pick else "pick2_"

        def _wp(suf: str) -> float:
            k_ph = pick_pref + suf
            if k_ph in pw:
                return float(pw[k_ph])
            return _w("pick_" + suf)

        feat_rows: list[list[float]] = []
        base_logits: list[float] = []
        for cn in avail_champs:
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
                ls_mpr15 = log_sub(mpr, 15.0)
                ls_mfp25 = log_sub(mfp, 25.0) if is_early_pick else 0.0
                open_r = log_sub(float(our_open_picks.get(cn, 0.0)), 15.0)
                own_sh = log_sub(our_owner_share.get(cn, 0.0), 10.0)
                f_row = [
                    math.log(max(0.015, role_fit)),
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
                    float(our_p1_picks.get(cn, 0.0)),
                    float(our_all_picks.get(cn, 0.0)),
                    log_sub(float(resp_our_rates.get(cn, 0.0)), 20.0),
                    syn_s,
                    ctr_s,
                    set_s,
                    c_dmg,
                    c_frt,
                    1.0 if cn in opp_prior_bans else 0.0,
                    c_anti_tank_shred,
                    c_anti_dive_peel,
                    c_anti_poke_engage,
                    c_true_tank_need,
                    c_carry_dmg_bal,
                    c_anti_sidelane,
                    open_r,
                    own_sh,
                    role_meta_share.get(cn, 0.0),
                    g_norm * log_sub(oa, 20.0),
                ]
                feat_rows.append(f_row)
                base_logits.append(
                    _wp("role_log_w") * f_row[0]
                    + _wp("meta_pick_lin_w") * f_row[1]
                    + _wp("meta_pick_log_w") * f_row[2]
                    + _wp("meta_pres_lin_w") * f_row[3]
                    + _wp("meta_pres_log_w") * f_row[4]
                    + _wp("fp1_meta_log_w") * f_row[5]
                    + _wp("early_fp1_log_w") * f_row[6]
                    + _wp("comfort_lin_w") * f_row[7]
                    + _wp("comfort_log_w") * f_row[8]
                    + _wp("comfort_x_meta_w") * f_row[9]
                    + _wp("hot_w") * f_row[10]
                    + _wp("team_p1_habit_w") * f_row[11]
                    + _wp("team_all_habit_w") * f_row[12]
                    + _wp("resp_our_w") * f_row[13]
                    + _wp("syn_w") * f_row[14]
                    + _wp("ctr_w") * f_row[15]
                    + _wp("setup_tell_w") * f_row[16]
                    + _wp("comp_dmg_w") * f_row[17]
                    + _wp("comp_front_w") * f_row[18]
                    + _wp("series_opp_banned_w") * f_row[19]
                    + _wp("anti_tank_shred_w") * f_row[20]
                    + _wp("anti_dive_peel_w") * f_row[21]
                    + _wp("anti_poke_engage_w") * f_row[22]
                    + _wp("true_tank_need_w") * f_row[23]
                    + _wp("carry_dmg_balance_w") * f_row[24]
                    + _wp("anti_sidelane_w") * f_row[25]
                    + _wp("team_open_rate_w") * f_row[26]
                    + _wp("owner_pool_share_w") * f_row[27]
                    + _wp("role_meta_share_w") * f_row[28]
                    + _wp("fearless_comfort_w") * f_row[29]
                )
            elif seq_num <= 6:
                ea = opp_aff.get(cn, 0.0)
                oa = our_aff.get(cn, 0.0)
                cb1 = float(p1_ban_rates.get(cn, 0.0))
                ro = float(resp_opp_rates.get(cn, 0.0))
                self_p = -oa if (acting_is_fp_ban and oa >= 0.05 and oa >= ea * 0.85) else 0.0
                ls_mpr15 = log_sub(mpr, 15.0)
                is_rep = 1.0 if cn in prior_series_bans else 0.0
                ban_rec = (
                    max(0.0, min(1.0, float(prior_series_ban_recency[cn])))
                    if (prior_series_ban_recency and cn in prior_series_ban_recency)
                    else is_rep
                )
                f_row = [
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
                    float(opp_p1_picks.get(cn, 0.0)),
                    float(opp_all_picks.get(cn, 0.0)),
                    self_p,
                    is_rep,
                    log_sub(float(opp_open_picks.get(cn, 0.0)), 15.0),
                    log_sub(opp_owner_share.get(cn, 0.0), 10.0),
                    ban_rec,
                    role_meta_share.get(cn, 0.0),
                    g_norm * log_sub(ea, 20.0),
                ]
                feat_rows.append(f_row)
                base_logits.append(
                    _w("ban1_meta_ban_lin_w") * f_row[0]
                    + _w("ban1_meta_ban_log_w") * f_row[1]
                    + _w("ban1_meta_pres_lin_w") * f_row[2]
                    + _w("ban1_meta_pres_log_w") * f_row[3]
                    + _w("ban1_sp_fp1_op_w") * f_row[4]
                    + _w("ban1_sp_fp1_log_w") * f_row[5]
                    + _w("ban1_target_lin_w") * f_row[6]
                    + _w("ban1_target_log_w") * f_row[7]
                    + _w("ban1_target_x_meta_w") * f_row[8]
                    + _w("ban1_target_hot_w") * f_row[9]
                    + _w("ban1_coach_hab_lin_w") * f_row[10]
                    + _w("ban1_coach_hab_log_w") * f_row[11]
                    + _w("ban1_respect_opp_lin_w") * f_row[12]
                    + _w("ban1_respect_opp_log_w") * f_row[13]
                    + _w("ban1_opp_p1_pick_w") * f_row[14]
                    + _w("ban1_opp_all_pick_w") * f_row[15]
                    + _w("ban1_fp_self_protect_w") * f_row[16]
                    + _w("ban1_series_repeat_w") * f_row[17]
                    + _w("ban1_opp_open_rate_w") * f_row[18]
                    + _w("ban1_owner_pool_share_w") * f_row[19]
                    + _w("ban1_series_ban_recency_w") * f_row[20]
                    + _w("ban1_role_meta_share_w") * f_row[21]
                    + _w("ban1_fearless_comfort_w") * f_row[22]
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
                ls_mpr15 = log_sub(mpr, 15.0)
                is_rep = 1.0 if cn in prior_series_bans else 0.0
                ban_rec = (
                    max(0.0, min(1.0, float(prior_series_ban_recency[cn])))
                    if (prior_series_ban_recency and cn in prior_series_ban_recency)
                    else is_rep
                )
                f_row = [
                    math.log(max(0.015, opp_role_fit)),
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
                    float(opp_all_picks.get(cn, 0.0)),
                    duo_b,
                    is_rep,
                    log_sub(float(opp_open_picks.get(cn, 0.0)), 15.0),
                    log_sub(opp_owner_share.get(cn, 0.0), 10.0),
                    ban_rec,
                    role_meta_share.get(cn, 0.0),
                    g_norm * log_sub(ea, 20.0),
                ]
                feat_rows.append(f_row)
                base_logits.append(
                    _w("ban2_role_log_w") * f_row[0]
                    + _w("ban2_meta_pick_lin_w") * f_row[1]
                    + _w("ban2_meta_pick_log_w") * f_row[2]
                    + _w("ban2_meta_ban_lin_w") * f_row[3]
                    + _w("ban2_meta_ban_log_w") * f_row[4]
                    + _w("ban2_meta_pres_log_w") * f_row[5]
                    + _w("ban2_target_lin_w") * f_row[6]
                    + _w("ban2_target_log_w") * f_row[7]
                    + _w("ban2_target_x_meta_w") * f_row[8]
                    + _w("ban2_target_hot_w") * f_row[9]
                    + _w("ban2_coach_hab_lin_w") * f_row[10]
                    + _w("ban2_coach_hab_log_w") * f_row[11]
                    + _w("ban2_respect_opp_log_w") * f_row[12]
                    + _w("ban2_opp_all_pick_w") * f_row[13]
                    + _w("ban2_duo_block_w") * f_row[14]
                    + _w("ban2_series_repeat_w") * f_row[15]
                    + _w("ban2_opp_open_rate_w") * f_row[16]
                    + _w("ban2_owner_pool_share_w") * f_row[17]
                    + _w("ban2_series_ban_recency_w") * f_row[18]
                    + _w("ban2_role_meta_share_w") * f_row[19]
                    + _w("ban2_fearless_comfort_w") * f_row[20]
                )

        gbdt = mdl.get("policy_residual_gbdt")
        if isinstance(gbdt, dict):
            bkey = (
                ("pick1" if seq_num <= 12 else "pick2")
                if action_type == "pick"
                else ("ban1" if seq_num <= 6 else "ban2")
            )
            trees = gbdt.get(bkey) or (gbdt.get("pick") if action_type == "pick" else []) or []
            if trees:
                base_logits = apply_residual_gbdt_to_logits(
                    avail_champs,
                    feat_rows,
                    base_logits,
                    trees,
                    float(gbdt.get("lr", 0.08)),
                    int(gbdt.get("top_k", 40)),
                )
        raw_scores: dict[str, float] = {
            avail_champs[i]: base_logits[i] for i in range(len(avail_champs))
        }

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
                        "player_id": str(team_doc["active_lineup"][rl].get("player_id", "")),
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
        raw_ban_rec = args.get("prior_series_ban_recency")
        prior_ban_recency: Optional[dict] = None
        if raw_ban_rec is not None:
            if not isinstance(raw_ban_rec, dict):
                raise ValueError("'prior_series_ban_recency' must be a JSON object mapping champion -> number.")
            prior_ban_recency = {}
            for raw_c, raw_v in raw_ban_rec.items():
                canon_c = self.store.resolve_champion(str(raw_c))
                if not canon_c:
                    raise ValueError(f"Unknown champion '{raw_c}' in prior_series_ban_recency.")
                if isinstance(raw_v, bool) or not isinstance(raw_v, (int, float)):
                    raise ValueError(f"Recency weight for '{raw_c}' must be a number.")
                prior_ban_recency[canon_c] = max(0.0, min(1.0, float(raw_v)))
                prior_bans.add(canon_c)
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
        game_number = _parse_int_arg(args.get("game_number"), "game_number", default=1)
        if not (1 <= game_number <= 5):
            raise ValueError("game_number must be between 1 and 5.")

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
            prior_series_ban_recency=prior_ban_recency,
            acting_pids=acting_pids,
            opp_pids=opp_pids,
            game_number=game_number,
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
                        game_number=game_number,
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

    def _compute_strength_logit(
        self, our: dict[str, Any], opp: dict[str, Any]
    ) -> dict[str, float]:
        w = self.store.draft_model.get("logistic_weights") or {}
        priors = self.store.draft_model.get("outcome_priors") or {}
        p_elo_map = priors.get("player_elo") or {}
        whr_map = priors.get("whr_team") or {}
        srs_map = priors.get("srs_gd14") or {}

        our_elo = float(our.get("elo", 1500.0))
        opp_elo = float(opp.get("elo", 1500.0))
        elo_diff_400 = (our_elo - opp_elo) / 400.0

        def _avg_player_elo(doc: dict[str, Any]) -> float:
            def_elo = 1380.0 if doc.get("tier") == "tier2" else 1500.0
            al = doc.get("active_lineup") or {}
            if not al or not p_elo_map:
                return def_elo
            vals = []
            for rl in ROLES:
                pl = al.get(rl)
                if not pl:
                    continue
                pid = str(pl.get("player_id", ""))
                vals.append(float(p_elo_map[pid]) if pid and pid in p_elo_map else def_elo)
            return sum(vals) / len(vals) if vals else def_elo

        our_pelo = _avg_player_elo(our)
        opp_pelo = _avg_player_elo(opp)
        player_elo_diff = (our_pelo - opp_pelo) / 400.0

        our_whr_def = -0.6 if our.get("tier") == "tier2" else 0.0
        opp_whr_def = -0.6 if opp.get("tier") == "tier2" else 0.0
        our_whr = float(whr_map.get(str(our["team_id"]), our_whr_def)) if whr_map else 0.0
        opp_whr = float(whr_map.get(str(opp["team_id"]), opp_whr_def)) if whr_map else 0.0
        whr_diff = our_whr - opp_whr

        our_srs = float(srs_map.get(str(our["team_id"]), 0.0)) if srs_map else 0.0
        opp_srs = float(srs_map.get(str(opp["team_id"]), 0.0)) if srs_map else 0.0
        srs_diff = our_srs - opp_srs

        strength_logit = (
            float(w.get("elo_diff_400", 0.0)) * elo_diff_400
            + float(w.get("player_elo_diff", 0.0)) * player_elo_diff
            + float(w.get("whr_team_diff", 0.0)) * whr_diff
            + float(w.get("srs_gd14_diff", 0.0)) * srs_diff
        )
        return {
            "elo_diff_400": elo_diff_400,
            "player_elo_diff": player_elo_diff,
            "whr_team_diff": whr_diff,
            "srs_gd14_diff": srs_diff,
            "strength_logit": strength_logit,
        }

    @staticmethod
    def _team_recent_form(team_doc: dict[str, Any]) -> float:
        if isinstance(team_doc.get("recent_form_wr"), (int, float)):
            return float(team_doc["recent_form_wr"])
        log = team_doc.get("game_log") or []
        if not log:
            return 0.0
        tail = log[-10:]
        wins = sum(1 for row in tail if isinstance(row, list) and len(row) > 5 and row[5] == 1)
        return (wins + 3.0) / (len(tail) + 6.0) - 0.5

    def _tool_analyze_rofs_minimax(self, args: dict[str, Any]) -> dict[str, Any]:
        our_id = self.store.resolve_team_id(str(args.get("our_team") or ""))
        opp_id = self.store.resolve_team_id(str(args.get("opponent_team") or ""))
        if our_id == opp_id:
            raise ValueError("our_team and opponent_team must be distinct teams.")
        game_num = _parse_int_arg(args.get("game_number"), "game_number", default=1)
        if game_num < 1 or game_num > 5:
            raise ValueError("game_number must be between 1 and 5.")
        selector = str(args.get("selector") or "us").strip().lower()
        if selector not in ("us", "opp"):
            raise ValueError("selector must be 'us' or 'opp'.")
        burned = set(
            self._canon_champ_list(args.get("burned_champions"), "burned_champions", strict=True)
        )

        our = self.store.get_team(our_id)
        opp = self.store.get_team(opp_id)
        w = self.store.draft_model.get("logistic_weights") or {}
        st = self._compute_strength_logit(our, opp)
        fp_factor = 0.65 if game_num >= 3 else 1.0
        depth_scale = 1.0 if game_num >= 5 else (0.85 if game_num == 4 else (0.5 if game_num == 3 else 0.0))

        def _rem_comfort(doc: dict[str, Any], role: str) -> int:
            pl = (doc.get("active_lineup") or {}).get(role)
            if not pl:
                return 5
            if not burned:
                return int(pl.get("comfort_count_ge3", 5))
            return sum(1 for pe in (pl.get("pool") or []) if int(pe.get("games", 0)) >= 3 and pe.get("champion") not in burned)

        solo_roles = ("top", "mid", "support")
        our_shallow = sum(1 for r in solo_roles if _rem_comfort(our, r) <= 4)
        opp_shallow = sum(1 for r in solo_roles if _rem_comfort(opp, r) <= 4)
        our_avg_c = sum(_rem_comfort(our, r) for r in ROLES) / 5.0
        opp_avg_c = sum(_rem_comfort(opp, r) for r in ROLES) / 5.0
        fearless_pool_logit = max(-0.1, min(0.1, (our_avg_c - opp_avg_c) * 0.025 * depth_scale))
        fearless_sp_lev = (0.045 + 0.015 * (our_shallow + opp_shallow)) * depth_scale

        opp_cell_map = {"blue_fp": "red_sp", "blue_sp": "red_fp", "red_fp": "blue_sp", "red_sp": "blue_fp"}
        cell_cfg = {
            "blue_fp": ("blue", True),
            "blue_sp": ("blue", False),
            "red_fp": ("red", True),
            "red_sp": ("red", False),
        }
        our_mat = ((our.get("explorer") or {}).get("side_order_matrix")) or {}
        opp_mat = ((opp.get("explorer") or {}).get("side_order_matrix")) or {}
        our_m = our.get("macro") or {}
        opp_m = opp.get("macro") or {}
        our_wr = float(our_m.get("wins", 0)) / max(1, int(our_m.get("games", 1))) if int(our_m.get("games", 0)) > 0 else 0.5
        opp_wr = float(opp_m.get("wins", 0)) / max(1, int(opp_m.get("games", 1))) if int(opp_m.get("games", 0)) > 0 else 0.5

        def _logit(p: float) -> float:
            cp = min(0.95, max(0.05, p))
            return math.log(cp / (1.0 - cp))

        def _sig(z: float) -> float:
            return 1.0 / (1.0 + math.exp(-z))

        w_blue = float(w.get("map_side_blue", 0.0))
        w_fp = float(w.get("first_pick_order", 0.0))
        terminal: dict[str, Any] = {}
        for k, (side, fp) in cell_cfg.items():
            ok = opp_cell_map[k]
            side_sign = 1.0 if side == "blue" else -1.0
            base_z = (
                st["strength_logit"]
                + side_sign * w_blue
                + (1.0 if fp else -1.0) * w_fp * fp_factor
                + (-1.0 if fp else 1.0) * fearless_sp_lev
                + fearless_pool_logit
            )
            oc = our_mat.get(k) or {"games": 0, "wins": 0}
            ec = opp_mat.get(ok) or {"games": 0, "wins": 0}
            our_exp = _sig(_logit(our_wr) + side_sign * w_blue)
            opp_exp = _sig(_logit(opp_wr) - side_sign * w_blue)
            og = int(oc.get("games", 0))
            ow = int(oc.get("wins", 0))
            eg = int(ec.get("games", 0))
            ew = int(ec.get("wins", 0))
            our_sd = (ow - og * our_exp) / (og + 6.0) if og > 0 else 0.0
            opp_sd = (ew - eg * opp_exp) / (eg + 6.0) if eg > 0 else 0.0
            adj_z = max(-0.44, min(0.44, (our_sd - opp_sd) * 2.6))
            prob = round(_sig(base_z + adj_z), 4)
            terminal[k] = {
                "our_win_prob": prob,
                "our_record": f"{ow}W-{max(0, og - ow)}L" if og > 0 else "0g",
                "opp_record": f"{ew}W-{max(0, eg - ew)}L" if eg > 0 else "0g",
            }

        pairs = (
            {
                "blue_map": ("blue_sp", "blue_fp"),
                "first_pick": ("red_fp", "blue_fp"),
                "second_pick": ("red_sp", "blue_sp"),
                "red_map": ("red_sp", "red_fp"),
            }
            if selector == "us"
            else {
                "blue_map": ("red_fp", "red_sp"),
                "first_pick": ("blue_sp", "red_sp"),
                "second_pick": ("blue_fp", "red_fp"),
                "red_map": ("blue_fp", "blue_sp"),
            }
        )
        branches = []
        for cid in ("blue_map", "first_pick", "second_pick", "red_map"):
            ca, cb = pairs[cid]
            pa = terminal[ca]["our_win_prob"]
            pb = terminal[cb]["our_win_prob"]
            chosen = (ca if pa <= pb else cb) if selector == "us" else (ca if pa >= pb else cb)
            branches.append(
                {
                    "choice_id": cid,
                    "resulting_cell": chosen,
                    "our_minimax_prob": terminal[chosen]["our_win_prob"],
                    "our_best_case_prob": max(pa, pb) if selector == "us" else terminal[chosen]["our_win_prob"],
                }
            )
        branches.sort(key=lambda b: b["our_minimax_prob"], reverse=(selector == "us"))
        return {
            "our_team": our["team_name"],
            "opponent_team": opp["team_name"],
            "game_number": game_num,
            "selector": selector,
            "recommended": branches[0],
            "branches": branches,
            "terminal_matrix": terminal,
        }

    def _tool_get_patch_intel(self, args: dict[str, Any]) -> dict[str, Any]:
        pi = self.store.patch_intel
        patch_q = str(args.get("patch") or "").strip().lstrip("vV")
        tour_q = str(args.get("tournament") or "").strip().lower()
        patches = pi.get("patches") or []
        tournaments = pi.get("tournaments") or []
        out: dict[str, Any] = {
            "latest_patch": pi.get("latest_patch"),
            "active_meta_window": self.store.teams_index.get("active_patch_window"),
            "active_meta_window_games": self.store.teams_index.get("patch_window_games"),
            "total_patches": len(patches),
            "total_tournaments": len(tournaments),
        }
        if patch_q:
            hit = next((p for p in patches if str(p.get("patch")) == patch_q), None)
            if hit is None:
                raise ValueError(f"Patch '{patch_q}' not found in official GRID corpus.")
            out["patch_detail"] = hit
        else:
            out["recent_patches"] = [
                {
                    "patch": p.get("patch"),
                    "season": p.get("season"),
                    "games": p.get("games"),
                    "blue_wr": p.get("blue_wr"),
                    "red_fp_share": p.get("red_fp_share"),
                }
                for p in patches[:8]
            ]
        if tour_q:
            matched_t = [t for t in tournaments if tour_q in str(t.get("event", "")).lower()]
            if not matched_t:
                raise ValueError(f"No tournament matching '{tour_q}' found.")
            out["tournaments"] = matched_t[:5]
        return out

    def _tool_evaluate_draft_outcome(self, args: dict[str, Any]) -> dict[str, Any]:
        our_id = self.store.resolve_team_id(str(args.get("our_team") or ""))
        opp_id = self.store.resolve_team_id(str(args.get("opponent_team") or ""))
        if our_id == opp_id:
            raise ValueError("our_team and opponent_team must be distinct teams.")
        side = str(args.get("our_map_side") or "blue").strip().lower()
        if side not in ("blue", "red"):
            raise ValueError("our_map_side must be 'blue' or 'red'.")
        raw_fp = args.get("our_is_first_pick", True)
        if not isinstance(raw_fp, bool):
            raise ValueError("our_is_first_pick must be a boolean.")
        our_fp = raw_fp
        game_num = _parse_int_arg(args.get("game_number"), "game_number", default=1)
        if game_num < 1 or game_num > 5:
            raise ValueError("game_number must be between 1 and 5.")
        our_picks = self._canon_champ_list(args.get("our_picks"), "our_picks", strict=True)
        opp_picks = self._canon_champ_list(args.get("opp_picks"), "opp_picks", strict=True)
        burned_set = set(self._canon_champ_list(args.get("burned_champions"), "burned_champions", strict=False))
        if len(our_picks) > 5 or len(opp_picks) > 5:
            raise ValueError("Invalid draft state: a team cannot have more than 5 locked picks.")
        if len(set(our_picks)) != len(our_picks) or len(set(opp_picks)) != len(opp_picks):
            raise ValueError("Duplicate champion detected within our_picks or opp_picks.")
        overlap = set(our_picks).intersection(opp_picks)
        if overlap:
            raise ValueError(f"Overlapping champion(s) across our_picks and opp_picks: {', '.join(sorted(overlap))}.")

        our = self.store.get_team(our_id)
        opp = self.store.get_team(opp_id)
        mdl = self.store.draft_model
        w = mdl.get("logistic_weights") or {}
        champs = mdl.get("champions") or {}
        st = self._compute_strength_logit(our, opp)
        side_sign = 1.0 if side == "blue" else -1.0
        fp_sign = (1.0 if our_fp else -1.0) * (0.65 if game_num >= 3 else 1.0)
        form_diff = self._team_recent_form(our) - self._team_recent_form(opp)

        def _is_true_carry_cm(cm: Optional[dict]) -> bool:
            if not cm:
                return False
            if int(cm.get("frontline", 0)) >= 3:
                return False
            if cm.get("damage") not in ("AD", "AP", "MIX"):
                return False
            if int(cm.get("frontline", 0)) >= 2 and int(cm.get("peel", 0)) >= 3 and int(cm.get("tank_shred", 1)) <= 1:
                return False
            return True

        def _assign_roles(picks: list[str], team_doc: dict[str, Any]) -> dict[str, str]:
            """Exact bijective role assignment over up to 5 picks (incorporating starter pools + prior_roles)."""
            if not picks:
                return {}
            from itertools import permutations

            al = team_doc.get("active_lineup") or {}
            best_score = -1e9
            best_map: dict[str, str] = {}
            for perm in permutations(ROLES, len(picks)):
                sc = 0.0
                for ch, rl in zip(picks, perm):
                    cm = champs.get(ch) or {}
                    rp = float((cm.get("role_probs") or {}).get(rl, 0.0))
                    pool = (al.get(rl) or {}).get("pool") or []
                    pg = next((int(pe.get("games", 0)) for pe in pool if pe.get("champion") == ch), 0)
                    prior_roles = cm.get("prior_roles") or ()
                    eff = rp + (0.28 if pg >= 2 else 0.10 if pg >= 1 else 0.0) + (0.04 if rl in prior_roles else 0.0)
                    sc += math.log(max(0.005, eff))
                if sc > best_score:
                    best_score = sc
                    best_map = {rl: ch for ch, rl in zip(picks, perm)}
            return best_map

        our_rm = _assign_roles(our_picks, our)
        opp_rm = _assign_roles(opp_picks, opp)

        def _tempo_harmony(picks: list[str]) -> float:
            if not picks:
                return 0.0
            e_sum = s_sum = e_only = l_only = cnt = 0
            for ch in picks:
                cm = champs.get(ch)
                if not cm:
                    continue
                cnt += 1
                ep = int(cm.get("early_prio", 2))
                sc = int(cm.get("scaling", 2))
                e_sum += ep
                s_sum += sc
                if ep >= 3 and sc <= 1:
                    e_only += 1
                if sc >= 3 and ep <= 1:
                    l_only += 1
            if cnt == 0:
                return 0.0
            clash = 0.08 * min(e_only, l_only)
            neutral_tempo_harmony = 1.0621
            return (
                ((e_sum / cnt) * 0.25 + (s_sum / cnt) * 0.25 - neutral_tempo_harmony) - clash
            ) * min(1.0, cnt / 5.0)

        def _champ_resid(picks: list[str]) -> float:
            return sum(float((champs.get(ch) or {}).get("elo_adj_edge", 0.0)) for ch in picks)

        def _comfort_and_stress(rm: dict[str, str], doc: dict[str, Any]) -> tuple[float, float]:
            al = doc.get("active_lineup") or {}
            total = 0.0
            stress = 0.0
            for rl, ch in rm.items():
                pool = (al.get(rl) or {}).get("pool") or []
                hit = next((pe for pe in pool if pe.get("champion") == ch), None)
                g = int(hit.get("games", 0)) if hit else 0
                eb = float(hit.get("eb_wr", 0.5)) if hit else 0.5
                total += (eb - 0.5) + min(1.0, g / 5.0) * 0.12
                if pool and g == 0 and burned_set:
                    top3_burned = sum(1 for x in pool[:3] if x.get("champion") in burned_set)
                    if top3_burned >= 2:
                        stress -= 0.12 * top3_burned
            return total, stress

        syn_map: dict[tuple[str, str], float] = {}
        for sp in mdl.get("synergy_pairs") or []:
            a_c, b_c = str(sp.get("a", "")), str(sp.get("b", ""))
            if a_c and b_c:
                key_sp = (min(a_c, b_c), max(a_c, b_c))
                syn_map[key_sp] = float(sp.get("elo_edge", 0.0))

        def _duo_syn(picks: list[str]) -> float:
            tot = 0.0
            for i in range(len(picks)):
                for j in range(i + 1, len(picks)):
                    a_c, b_c = picks[i], picks[j]
                    tot += syn_map.get((min(a_c, b_c), max(a_c, b_c)), 0.0)
            return tot

        lc_map: dict[tuple[str, str, str], tuple[float, float]] = {}
        for lc in mdl.get("lane_counters") or []:
            rl_c = str(lc.get("role", ""))
            c_c = str(lc.get("champ", ""))
            v_c = str(lc.get("vs", ""))
            ee = float(lc.get("elo_edge", 0.0))
            gn = float(lc.get("games") or 0.0)
            shrink = gn / (gn + 6.0) if gn > 0.0 else 0.0
            gd = (float(lc.get("avg_gd14") or 0.0) * shrink) / 1000.0
            lc_map[(rl_c, c_c, v_c)] = (ee, gd)

        lane_ctr_diff = 0.0
        lane_gd14_diff = 0.0
        for rl in ROLES:
            oc = our_rm.get(rl)
            ec = opp_rm.get(rl)
            if oc and ec:
                if (rl, oc, ec) in lc_map:
                    ee, gd = lc_map[(rl, oc, ec)]
                    lane_ctr_diff += ee
                    lane_gd14_diff += gd
                elif (rl, ec, oc) in lc_map:
                    ee, gd = lc_map[(rl, ec, oc)]
                    lane_ctr_diff -= ee
                    lane_gd14_diff -= gd

        def _comp_struct_and_guard(
            picks: list[str], rm: dict[str, str], doc: dict[str, Any], enemy_picks: list[str]
        ) -> tuple[float, float, bool, dict[str, Any]]:
            if not picks:
                return 0.0, 0.0, False, {"level": "NONE", "reasons": []}
            reasons: list[str] = []
            c2r = {ch: rl for rl, ch in rm.items()}
            ad_w = ap_w = 0.0
            ad_raw = ap_raw = mix_raw = 0
            true_tanks = max_front = front = eng = peel = rng = prio = scale = wave = true_carries = 0
            for c in picks:
                cm = champs.get(c)
                if not cm:
                    continue
                rl = c2r.get(c)
                is_sup = rl == "support"
                d_scale = 0.25 if is_sup else 1.0
                eff_dmg = "AP" if (c == "Seraphine" and rl == "bot") else cm.get("damage")
                if eff_dmg == "AD":
                    ad_w += d_scale
                    ad_raw += 1
                elif eff_dmg == "AP":
                    ap_w += d_scale
                    ap_raw += 1
                elif eff_dmg == "MIX":
                    ad_w += 0.5 * d_scale
                    ap_w += 0.5 * d_scale
                    mix_raw += 1
                f_v = int(cm.get("frontline", 0))
                if f_v >= 3:
                    true_tanks += 1
                if f_v > max_front:
                    max_front = f_v
                front += f_v
                eng += int(cm.get("engage", 0))
                peel += int(cm.get("peel", 0))
                rng += int(cm.get("range_poke", 0))
                prio += int(cm.get("early_prio", 2))
                scale += int(cm.get("scaling", 2))
                wave += int(cm.get("waveclear", cm.get("range_poke", 1)))
                if not is_sup and (_is_true_carry_cm(cm) or (c == "Seraphine" and rl == "bot")):
                    true_carries += 1

            # Mirror fista_core._comp_structure_score in [-0.5, +0.5]
            score = 0.0
            if len(picks) >= 3:
                if (ad_w >= 0.75 or mix_raw >= 1) and (ap_w >= 0.75 or mix_raw >= 2):
                    score += 0.16
                elif true_carries == 0 and len(picks) >= 4:
                    score -= 0.28
                elif ad_w >= 4.0 or ap_w >= 4.0 or (len(picks) >= 4 and (ad_w >= 1.5 and ap_w < 0.5 and mix_raw == 0)) or (len(picks) >= 4 and (ap_w >= 1.5 and ad_w < 0.5 and mix_raw == 0)):
                    score -= 0.22
            if len(picks) >= 4:
                if front >= 4 and (true_tanks >= 1 or (front >= 5 and max_front >= 2)):
                    score += 0.12
                elif front <= 2 or (true_tanks == 0 and (front < 5 or max_front <= 1)):
                    score -= 0.18
                if eng >= 5:
                    score += 0.10
                elif eng <= 2:
                    score -= 0.12
                if prio <= 5:
                    score -= 0.12
                elif prio >= 9:
                    score += 0.08
                if scale >= 10 and true_carries >= 1:
                    score += 0.06
            comp_score = round(max(-0.5, min(0.5, score)), 4)

            # Mirror TS buildTeamCompProfileAndGuard (offRoleLogit + extremeCompLogit)
            al = doc.get("active_lineup") or {}
            off_logit = 0.0
            for rl, ch in rm.items():
                cm = champs.get(ch)
                if not cm:
                    continue
                rp = float((cm.get("role_probs") or {}).get(rl, 0.0))
                prior_roles = cm.get("prior_roles") or ()
                pool = (al.get(rl) or {}).get("pool") or []
                pg = next((int(pe.get("games", 0)) for pe in pool if pe.get("champion") == ch), 0)
                if pg == 0 and rp < 0.015 and rl not in prior_roles:
                    reasons.append(f"{ch} off-role {rl}")
                    is_jgl = rl == "jungle"
                    if rp < 0.005:
                        off_logit += -0.45 if is_jgl else -0.32
                    else:
                        off_logit += -0.34 if is_jgl else -0.22
            off_logit = max(-1.25, off_logit)

            ext_logit = 0.0
            n = len(picks)
            if n >= 4:
                enemy_tanks = sum(1 for ec in enemy_picks if int((champs.get(ec) or {}).get("frontline", 0)) >= 3)
                is_pro_poke = (
                    ad_w >= 0.75
                    and ap_w >= 0.75
                    and true_carries >= 2
                    and rng >= 10
                    and (peel >= 3 or wave >= 10)
                    and off_logit == 0.0
                )
                is_mono_ad = true_carries > 0 and (
                    (ad_w >= 4.0 and ap_w < 0.5) or (n >= 5 and ad_w >= 1.0 and ap_w < 0.5 and mix_raw == 0)
                )
                is_mono_ap = true_carries > 0 and (
                    (ap_w >= 4.0 and ad_w < 0.5) or (n >= 5 and ap_w >= 1.0 and ad_w < 0.5 and mix_raw == 0)
                )
                if true_carries == 0:
                    ext_logit -= 0.42
                    reasons.append("no primary carry")
                elif is_mono_ad:
                    ext_logit -= 0.34 + (0.12 if enemy_tanks >= 2 else 0.0)
                    reasons.append("no AP damage")
                elif is_mono_ap:
                    ext_logit -= 0.34 + (0.08 if enemy_tanks >= 2 else 0.0)
                    reasons.append("no AD damage")
                if front == 0 and not is_pro_poke:
                    ext_logit -= 0.32
                    reasons.append("no frontline")
                elif n >= 5 and (is_mono_ad or is_mono_ap) and true_tanks == 0 and front <= 2 and max_front <= 1:
                    ext_logit -= 0.24
                    reasons.append("no real tank")
                if eng <= 1 and not is_pro_poke:
                    ext_logit -= 0.12
                    reasons.append("almost no engage")

            severe = ext_logit <= -0.34 or off_logit <= -0.64
            level = "SEVERE" if severe else "HIGH" if off_logit + ext_logit <= -0.2 else "NONE"
            risk = {"level": level, "reasons": reasons if level != "NONE" else []}
            return comp_score, off_logit + ext_logit, severe, risk

        our_c, our_stress = _comfort_and_stress(our_rm, our)
        opp_c, opp_stress = _comfort_and_stress(opp_rm, opp)
        our_comp_s, our_guard, our_broken, our_risk = _comp_struct_and_guard(our_picks, our_rm, our, opp_picks)
        opp_comp_s, opp_guard, opp_broken, opp_risk = _comp_struct_and_guard(opp_picks, opp_rm, opp, our_picks)

        comfort_diff = our_c - opp_c
        syn_diff = _duo_syn(our_picks) - _duo_syn(opp_picks)
        comp_diff = our_comp_s - opp_comp_s
        pool_diff = our_stress - opp_stress
        our_tempo_raw = _tempo_harmony(our_picks)
        opp_tempo_raw = _tempo_harmony(opp_picks)
        # Win% uses the raw feature the model was trained on; the clamp belongs to the Coach Rule only.
        tempo_diff = our_tempo_raw - opp_tempo_raw
        rule_tempo_diff = (min(0.0, our_tempo_raw) if our_broken else our_tempo_raw) - (
            min(0.0, opp_tempo_raw) if opp_broken else opp_tempo_raw
        )
        if our_broken and not opp_broken:
            rule_tempo_diff = min(0.0, rule_tempo_diff)
        elif not our_broken and opp_broken:
            rule_tempo_diff = max(0.0, rule_tempo_diff)
        resid_diff = _champ_resid(our_picks) - _champ_resid(opp_picks)
        coach_rule_logit = (
            our_guard - opp_guard + float(w.get("comp_tempo_harmony", 0.0)) * (rule_tempo_diff - tempo_diff)
        )

        base_z_raw = (
            st["strength_logit"]
            + side_sign * float(w.get("map_side_blue", 0.0))
            + fp_sign * float(w.get("first_pick_order", 0.0))
            + float(w.get("recent_form_wr", 0.0)) * form_diff
        )
        base_z = max(-3.0, min(3.0, base_z_raw))
        draft_z = (
            float(w.get("comfort_form", 0.0)) * comfort_diff
            + float(w.get("duo_synergy", 0.0)) * syn_diff
            + float(w.get("lane_counter", 0.0)) * lane_ctr_diff
            + float(w.get("lane_gd14", 0.0)) * lane_gd14_diff
            + float(w.get("comp_structure", 0.0)) * comp_diff
            + float(w.get("fearless_pool_health", 0.0)) * pool_diff
            + float(w.get("comp_tempo_harmony", 0.0)) * tempo_diff
            + float(w.get("champ_elo_resid", 0.0)) * resid_diff
        )
        tot_z = max(-3.0, min(3.0, base_z_raw + draft_z))
        pregame_p = 1.0 / (1.0 + math.exp(-base_z))
        proj_p = 1.0 / (1.0 + math.exp(-tot_z))
        rank_p = 1.0 / (1.0 + math.exp(-max(-3.0, min(3.0, base_z_raw + draft_z + coach_rule_logit))))

        ci90: list[float] = [round(max(0.05, proj_p - 0.04), 4), round(min(0.95, proj_p + 0.04), 4)]
        boot = mdl.get("outcome_bootstrap") or {}
        b_weights = boot.get("weights") or []
        b_order = boot.get("feature_order") or []
        if b_weights and b_order:
            fmap = {
                "elo_diff_400": st["elo_diff_400"],
                "map_side_blue": side_sign,
                "first_pick_order": fp_sign,
                "comfort_form": comfort_diff,
                "duo_synergy": syn_diff,
                "lane_counter": lane_ctr_diff,
                "lane_gd14": lane_gd14_diff,
                "comp_structure": comp_diff,
                "fearless_pool_health": pool_diff,
                "recent_form_wr": form_diff,
                "comp_tempo_harmony": tempo_diff,
                "champ_elo_resid": resid_diff,
                "player_elo_diff": st["player_elo_diff"],
                "whr_team_diff": st["whr_team_diff"],
                "srs_gd14_diff": st["srs_gd14_diff"],
            }
            x_vec = [float(fmap.get(fn, 0.0)) for fn in b_order]
            probs_b = sorted(
                1.0
                / (
                    1.0
                    + math.exp(
                        -max(
                            -3.0,
                            min(
                                3.0,
                                sum(float(wr[i]) * x_vec[i] for i in range(len(x_vec))),
                            ),
                        )
                    )
                )
                for wr in b_weights
            )

            def _interp_q(vals: list[float], q: float) -> float:
                pos = q * (len(vals) - 1)
                lo = int(math.floor(pos))
                hi = min(len(vals) - 1, lo + 1)
                frac = pos - lo
                return vals[lo] + frac * (vals[hi] - vals[lo])

            lo_b = min(_interp_q(probs_b, 0.05), proj_p)
            hi_b = max(_interp_q(probs_b, 0.95), proj_p)
            if hi_b - lo_b < 0.004:
                lo_b = max(0.02, proj_p - 0.01)
                hi_b = min(0.98, proj_p + 0.01)
            ci90 = [round(max(0.02, lo_b), 4), round(min(0.98, hi_b), 4)]

        return {
            "our_team": our["team_name"],
            "opponent_team": opp["team_name"],
            "our_map_side": side,
            "our_is_first_pick": our_fp,
            "pregame_base_prob": round(pregame_p, 4),
            "projected_win_prob": round(proj_p, 4),
            "net_draft_edge_pp": round((proj_p - pregame_p) * 100.0, 2),
            "bootstrap_b24_ci90": ci90,
            "structural_risk": {
                "ours": our_risk,
                "opponent": opp_risk,
                "basis": "Coach Rule (hand-set, not learned; excluded from projected_win_prob)",
            },
            "coach_rule_comp_guard_pp": round((rank_p - proj_p) * 100.0, 2),
            "symmetry_guaranteed": True,
        }

    def _tool_lint_bo5_plan(self, args: dict[str, Any]) -> dict[str, Any]:
        dsl_text = args.get("drift_dsl")
        games_in = args.get("games")
        our_q = str(args.get("our_team") or "").strip()
        opp_q = str(args.get("opponent_team") or "").strip()
        issues: list[dict[str, Any]] = []

        role_alias = {
            "top": "top",
            "jgl": "jungle",
            "jg": "jungle",
            "jng": "jungle",
            "jungle": "jungle",
            "mid": "mid",
            "middle": "mid",
            "bot": "bot",
            "adc": "bot",
            "sup": "support",
            "support": "support",
        }

        if isinstance(dsl_text, str) and dsl_text.strip():
            by_gn: dict[int, dict[str, Any]] = {}
            seen_headers: set[tuple[str, int]] = set()
            for line_no, raw_line in enumerate(dsl_text.splitlines(), 1):
                line = raw_line.split("#", 1)[0].strip()
                if not line:
                    continue
                low = line.lower()
                if low.startswith("match "):
                    rest = line[6:].strip()
                    m_vs = re.split(r"\s+vs\s+", rest, maxsplit=1, flags=re.IGNORECASE)
                    if len(m_vs) == 2:
                        if not our_q:
                            our_q = m_vs[0].strip()
                        if not opp_q:
                            opp_q = m_vs[1].strip()
                    else:
                        issues.append({"severity": "error", "line": line_no, "code": "DRIFT_SYNTAX", "message": "Match header must follow 'match <OurTeam> vs <OppTeam>'."})
                    continue
                m_g = re.match(r"^(game|opp)\s+(\d+)\s*:\s*(.+)$", line, flags=re.IGNORECASE)
                if not m_g:
                    issues.append({"severity": "error", "line": line_no, "code": "DRIFT_SYNTAX", "message": f"Invalid line syntax on line {line_no}: expected 'game N: role champ | ...' or 'opp N: ...'."})
                    continue
                side_kw = m_g.group(1).lower()
                gn = int(m_g.group(2))
                if gn < 1 or gn > 5:
                    issues.append({"severity": "error", "line": line_no, "code": "DRIFT_GAME_RANGE", "message": f"Game number {gn} out of Bo5 range (1..5)."})
                if (side_kw, gn) in seen_headers:
                    issues.append({"severity": "error", "line": line_no, "code": "DRIFT_DUPLICATE_GAME", "message": f"Duplicate '{side_kw} {gn}:' declaration on line {line_no}."})
                seen_headers.add((side_kw, gn))
                slot_key = "ourPicks" if side_kw == "game" else "oppExpected"
                gobj = by_gn.setdefault(gn, {"gameNumber": gn, "ourPicks": {}, "oppExpected": {}})
                for seg in m_g.group(3).split("|"):
                    seg_s = seg.strip()
                    if not seg_s:
                        continue
                    parts = seg_s.split(None, 1)
                    if len(parts) < 2:
                        issues.append({"severity": "warning", "line": line_no, "code": "DRIFT_EMPTY_SLOT", "message": f"Missing champion for role '{parts[0]}' in Game {gn}."})
                        continue
                    r_canon = role_alias.get(parts[0].lower())
                    if not r_canon:
                        issues.append({"severity": "error", "line": line_no, "code": "DRIFT_UNKNOWN_ROLE", "message": f"Unknown role '{parts[0]}' in Game {gn}."})
                        continue
                    if r_canon in gobj[slot_key]:
                        issues.append({"severity": "error", "line": line_no, "code": "DRIFT_DUPLICATE_ROLE", "message": f"Duplicate role '{r_canon}' in {side_kw} {gn} on line {line_no}."})
                    gobj[slot_key][r_canon] = parts[1].strip()
            parsed_games = [by_gn[k] for k in sorted(by_gn.keys())]
        elif isinstance(games_in, list):
            parsed_games = []
            seen_gns: set[int] = set()
            for raw_g in games_in:
                if not isinstance(raw_g, dict):
                    issues.append({"severity": "error", "code": "DRIFT_SYNTAX", "message": "Invalid game entry in games array (expected object)."})
                    continue
                try:
                    gn = int(raw_g.get("gameNumber", 1))
                except (TypeError, ValueError):
                    issues.append({"severity": "error", "code": "DRIFT_GAME_RANGE", "message": f"Invalid gameNumber: {raw_g.get('gameNumber')!r}."})
                    continue
                if gn < 1 or gn > 5:
                    issues.append({"severity": "error", "game": gn, "code": "DRIFT_GAME_RANGE", "message": f"Game number {gn} out of Bo5 range (1..5)."})
                if gn in seen_gns:
                    issues.append({"severity": "error", "game": gn, "code": "DRIFT_DUPLICATE_GAME", "message": f"Duplicate Game {gn} entry in games array."})
                seen_gns.add(gn)
                norm_g: dict[str, Any] = {"gameNumber": gn, "ourPicks": {}, "oppExpected": {}}
                for sk in ("ourPicks", "oppExpected"):
                    raw_map = raw_g.get(sk)
                    if raw_map is None:
                        continue
                    if not isinstance(raw_map, dict):
                        issues.append({"severity": "error", "game": gn, "code": "DRIFT_SYNTAX", "message": f"Expected object for {sk} in Game {gn}."})
                        continue
                    for rk, rv in raw_map.items():
                        r_canon = role_alias.get(str(rk).strip().lower())
                        if not r_canon:
                            issues.append({"severity": "error", "game": gn, "code": "DRIFT_UNKNOWN_ROLE", "message": f"Unknown role '{rk}' in Game {gn} ({sk})."})
                            continue
                        if r_canon in norm_g[sk]:
                            issues.append({"severity": "error", "game": gn, "role": r_canon, "code": "DRIFT_DUPLICATE_ROLE", "message": f"Duplicate role '{r_canon}' in Game {gn} ({sk})."})
                        if rv is not None and str(rv).strip():
                            norm_g[sk][r_canon] = str(rv).strip()
                parsed_games.append(norm_g)
            parsed_games.sort(key=lambda g: int(g.get("gameNumber", 1)))
        else:
            raise ValueError("Provide either 'drift_dsl' string or 'games' array.")

        our_doc = None
        if our_q:
            try:
                our_doc = self.store.get_team(self.store.resolve_team_id(our_q))
            except ValueError:
                issues.append({"severity": "warning", "code": "DRIFT_UNKNOWN_TEAM", "message": f"Unrecognized our_team '{our_q}' — skipping starter pool checks."})
        opp_doc = None
        if opp_q:
            try:
                opp_doc = self.store.get_team(self.store.resolve_team_id(opp_q))
            except ValueError:
                issues.append({"severity": "warning", "code": "DRIFT_UNKNOWN_TEAM", "message": f"Unrecognized opponent_team '{opp_q}' — skipping opponent ban-risk checks."})

        champs = self.store.draft_model.get("champions") or {}
        opp_p1_bans = ((self.store.draft_model.get("team_habits") or {}).get(str(opp_doc["team_id"])) or {}).get("p1_bans", {}) if opp_doc else {}
        our_protect_ban_rate: dict[str, float] = {}
        if our_doc:
            active_our_names = {
                str((pl or {}).get("player_name", ""))
                for pl in (our_doc.get("active_lineup") or {}).values()
                if pl
            }
            for pr in our_doc.get("protect_our_picks") or []:
                if (
                    pr.get("champion")
                    and pr.get("player_name") in active_our_names
                    and float(pr.get("player_wr", 0.0)) >= 0.50
                ):
                    c_nm = str(pr["champion"])
                    our_protect_ban_rate[c_nm] = max(
                        our_protect_ban_rate.get(c_nm, 0.0), float(pr.get("ban_against_rate", 0.0))
                    )
            # Mirror Web buildTeamProtectBanRiskMap & Kotlin activeHighVolBanRates:
            # include high-volume active starters (games >= 6) from explorer.scenarios.all.champion_picks
            all_slice = ((our_doc.get("explorer") or {}).get("scenarios") or {}).get("all") or {}
            draft_20_n = int(((all_slice.get("draft_flow") or {}).get("draft_20_n")) or 0)
            if draft_20_n > 0:
                starter_champ_games: dict[str, int] = {}
                for pl in (our_doc.get("active_lineup") or {}).values():
                    for pe in (pl or {}).get("pool") or []:
                        cn = str(pe.get("champion") or "")
                        if cn:
                            starter_champ_games[cn] = max(
                                starter_champ_games.get(cn, 0), int(pe.get("games") or 0)
                            )
                for row in all_slice.get("champion_picks") or []:
                    cn = str(row.get("champion") or "")
                    ba = int(row.get("bans_against") or 0)
                    if cn and ba > 0 and starter_champ_games.get(cn, 0) >= 6:
                        our_protect_ban_rate[cn] = max(
                            our_protect_ban_rate.get(cn, 0.0), ba / float(draft_20_n)
                        )

        melee_champs = {
            "Aatrox", "Akali", "Alistar", "Ambessa", "Amumu", "Bel'Veth", "Blitzcrank", "Braum", "Briar",
            "Camille", "Cho'Gath", "Darius", "Diana", "Dr. Mundo", "Ekko", "Evelynn", "Fiora", "Fizz", "Galio",
            "Gangplank", "Garen", "Gnar", "Gragas", "Gwen", "Hecarim", "Illaoi", "Irelia", "Jarvan IV",
            "Jax", "K'Sante", "Kassadin", "Katarina", "Kayn", "Kha'Zix", "Kled", "Lee Sin", "Leona", "Lillia", "Locke",
            "Malphite", "Maokai", "Master Yi", "Mordekaiser", "Naafiri", "Nasus", "Nautilus", "Nilah",
            "Nocturne", "Nunu & Willump", "Olaf", "Ornn", "Pantheon", "Poppy", "Pyke", "Qiyana",
            "Rakan", "Rammus", "Rek'Sai", "Rell", "Renekton", "Rengar", "Riven", "Rumble", "Sejuani", "Sett",
            "Shaco", "Shen", "Shyvana", "Singed", "Sion", "Skarner", "Sylas", "Tahm Kench", "Talon",
            "Taric", "Trundle", "Tryndamere", "Udyr", "Vi", "Viego", "Volibear", "Warwick", "Wukong",
            "Xin Zhao", "Yasuo", "Yone", "Yorick", "Zaahen", "Zac", "Zed",
        }
        kalista_valid_sups = {
            "Nautilus", "Alistar", "Rell", "Leona", "Rakan", "Braum", "Poppy", "Tahm Kench",
            "Thresh", "Blitzcrank", "Maokai", "Amumu", "Renata Glasc", "Neeko", "Taric",
        }

        def _is_true_carry(cm: dict[str, Any]) -> bool:
            if int(cm.get("frontline", 0)) >= 3:
                return False
            if cm.get("damage") not in ("AD", "AP", "MIX"):
                return False
            if int(cm.get("frontline", 0)) >= 2 and int(cm.get("peel", 0)) >= 3 and int(cm.get("tank_shred", 1)) <= 1:
                return False
            return True

        first_seen: dict[str, int] = {}

        for gp in parsed_games:
            gn = int(gp.get("gameNumber", 1))
            canon_our: dict[str, str] = {}
            for side_key in ("ourPicks", "oppExpected"):
                picks_map = gp.get(side_key) or {}
                side_lbl = "our" if side_key == "ourPicks" else "opp"
                for r in ROLES:
                    raw_ch = str(picks_map.get(r) or "").strip()
                    if not raw_ch:
                        continue
                    try:
                        ch = self.store.resolve_champion(raw_ch)
                    except ValueError:
                        issues.append({"severity": "error", "game": gn, "side": side_lbl, "role": r, "champion": raw_ch, "code": "DRIFT_UNKNOWN_CHAMPION", "message": f"Unknown champion '{raw_ch}' in Game {gn} ({r.upper()})."})
                        continue
                    if ch not in champs:
                        issues.append({"severity": "error", "game": gn, "side": side_lbl, "role": r, "champion": raw_ch, "code": "DRIFT_UNKNOWN_CHAMPION", "message": f"Unknown champion '{raw_ch}' in Game {gn} ({r.upper()})."})
                        continue
                    if side_key == "ourPicks":
                        canon_our[r] = ch
                    if ch in first_seen:
                        issues.append({"severity": "error", "game": gn, "side": side_lbl, "role": r, "champion": ch, "code": "DRIFT_FEARLESS_DUPLICATE", "message": f"Hard Fearless violation: '{ch}' already burned in Game {first_seen[ch]}."})
                    else:
                        first_seen[ch] = gn
                    if side_key == "ourPicks":
                        cm = champs[ch]
                        rp = float((cm.get("role_probs") or {}).get(r, 0.0))
                        prior_roles = cm.get("prior_roles") or ()
                        st_games = 0
                        st_wins = 0
                        st_name = r.upper()
                        if our_doc:
                            pl = (our_doc.get("active_lineup") or {}).get(r)
                            if pl:
                                st_name = str(pl.get("player_name") or r.upper())
                                hit = next((p for p in (pl.get("pool") or []) if p.get("champion") == ch), None)
                                if hit:
                                    st_games = int(hit.get("games") or 0)
                                    st_wins = int(hit.get("wins") or 0)
                        if rp < 0.15 and st_games < 2 and r not in prior_roles:
                            issues.append({"severity": "warning", "game": gn, "side": "our", "role": r, "champion": ch, "code": "DRIFT_ROLE_MISMATCH", "message": f"Off-role pick: '{ch}' ({int(round(rp*100))}% pro {r.upper()} share)."})
                        if st_games >= 2 and st_wins == 0:
                            issues.append({"severity": "warning", "game": gn, "side": "our", "role": r, "champion": ch, "code": "DRIFT_WINLESS_TRAP", "message": f"Winless starter trap: {st_name} is 0W-{st_games}L (0% WR) on '{ch}' in official stage games."})
                        opp_p1_r = float(opp_p1_bans.get(ch, 0.0))
                        prot_r = float(our_protect_ban_rate.get(ch, 0.0))
                        if opp_p1_r >= 0.14:
                            issues.append({"severity": "warning", "game": gn, "side": "our", "role": r, "champion": ch, "code": "DRIFT_BAN_RISK", "message": f"High ban risk: {opp_doc['team_name'] if opp_doc else 'Opponent'} P1-bans '{ch}' {int(round(opp_p1_r*100))}% of games."})
                        elif prot_r >= 0.24:
                            issues.append({"severity": "warning", "game": gn, "side": "our", "role": r, "champion": ch, "code": "DRIFT_BAN_RISK", "message": f"Target-ban risk: opponents ban '{ch}' vs {our_doc['team_name'] if our_doc else 'us'} in {int(round(prot_r*100))}% of games."})

            filled = [canon_our[r] for r in ROLES if r in canon_our]
            if 1 <= len(filled) < 5:
                open_roles = [r.upper() for r in ROLES if r not in canon_our]
                issues.append({"severity": "warning", "game": gn, "side": "our", "code": "DRIFT_OPEN_SLOT", "message": f"Game {gn}: incomplete blueprint ({len(filled)}/5 slots; open: {', '.join(open_roles)})."})
            if len(filled) == 5:
                true_tanks = sum(1 for c in filled if int(champs[c].get("frontline", 0)) >= 3)
                front_sum = sum(int(champs[c].get("frontline", 0)) for c in filled)
                max_front = max((int(champs[c].get("frontline", 0)) for c in filled), default=0)
                eng_sum = sum(int(champs[c].get("engage", 0)) for c in filled)
                wave_sum = sum(int(champs[c].get("waveclear", champs[c].get("range_poke", 1))) for c in filled)
                true_carries = sum(
                    1
                    for r in ROLES
                    if r != "support"
                    and r in canon_our
                    and (_is_true_carry(champs[canon_our[r]]) or (canon_our[r] == "Seraphine" and r == "bot"))
                )
                ad_w = ap_w = 0.0
                mix_w = 0
                for r in ROLES:
                    ch_r = canon_our[r]
                    scale = 0.25 if r == "support" else 1.0
                    eff_d = "AP" if (ch_r == "Seraphine" and r == "bot") else champs[ch_r].get("damage")
                    if eff_d == "AD":
                        ad_w += scale
                    elif eff_d == "AP":
                        ap_w += scale
                    elif eff_d == "MIX":
                        ad_w += 0.5 * scale
                        ap_w += 0.5 * scale
                        mix_w += 1
                if true_carries == 0:
                    issues.append({"severity": "warning", "game": gn, "side": "our", "code": "DRIFT_ZERO_CARRY", "message": f"Game {gn}: 0 primary carry threats (all TANK/UTIL/warden)."})
                else:
                    if (ad_w >= 4.0) or (ad_w >= 1.0 and ap_w < 0.5 and mix_w == 0):
                        issues.append({"severity": "warning", "game": gn, "side": "our", "code": "DRIFT_FULL_AD", "message": f"Game {gn}: Full/Heavy-AD ({ad_w:.1f} AD / {ap_w:.1f} AP) damage profile."})
                    elif (ap_w >= 4.0) or (ap_w >= 1.0 and ad_w < 0.5 and mix_w == 0):
                        issues.append({"severity": "warning", "game": gn, "side": "our", "code": "DRIFT_FULL_AP", "message": f"Game {gn}: Full/Heavy-AP ({ap_w:.1f} AP / {ad_w:.1f} AD) damage profile."})
                if true_tanks == 0 and (front_sum < 5 or max_front <= 1):
                    issues.append({"severity": "warning", "game": gn, "side": "our", "code": "DRIFT_TANKLESS", "message": f"Game {gn}: 0 primary frontline tanks (frontline sum {front_sum})."})
                if eng_sum <= 4:
                    issues.append({"severity": "warning", "game": gn, "side": "our", "code": "DRIFT_LOW_ENGAGE", "message": f"Game {gn}: low hard engage (sum {eng_sum} <= 4)."})
                if wave_sum <= 4:
                    issues.append({"severity": "warning", "game": gn, "side": "our", "code": "DRIFT_LOW_WAVECLEAR", "message": f"Game {gn}: low waveclear (sum {wave_sum} <= 4)."})
                if "Sejuani" in filled:
                    melee_allies = sum(1 for c in filled if c != "Sejuani" and c in melee_champs)
                    if melee_allies < 2:
                        issues.append({"severity": "warning", "game": gn, "side": "our", "role": next(r for r in ROLES if canon_our[r] == "Sejuani"), "champion": "Sejuani", "code": "DRIFT_SEJUANI_MELEE", "message": f"Game {gn}: Sejuani has only {melee_allies} melee ally (needs >=2 for fast E stacks)."})
                if canon_our.get("bot") == "Kalista" and canon_our.get("support") not in kalista_valid_sups:
                    issues.append({"severity": "warning", "game": gn, "side": "our", "role": "support", "champion": canon_our.get("support"), "code": "DRIFT_KALISTA_SUPPORT", "message": f"Game {gn}: Kalista paired with non-engage support '{canon_our.get('support')}' (weak R synergy)."})

        err_n = sum(1 for x in issues if x["severity"] == "error")
        warn_n = sum(1 for x in issues if x["severity"] == "warning")
        return {
            "our_team": our_doc["team_name"] if our_doc else (our_q or None),
            "opponent_team": opp_doc["team_name"] if opp_doc else (opp_q or None),
            "games_analyzed": len(parsed_games),
            "errors": err_n,
            "warnings": warn_n,
            "clean": err_n == 0 and warn_n == 0,
            "issues": issues,
        }

    # ------------------------------------------------------------------
    # JSON-RPC 2.0 Dispatcher
    # ------------------------------------------------------------------

    def handle_request(self, req: dict[str, Any]) -> Optional[dict]:
        raw_id = req.get("id")
        valid_id = isinstance(raw_id, str) or (isinstance(raw_id, int) and not isinstance(raw_id, bool))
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
                    "message": "Invalid Request: expected JSON-RPC 2.0 object with string 'method' and non-null string/int 'id'.",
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
                "analyze_rofs_minimax": self._tool_analyze_rofs_minimax,
                "get_patch_intel": self._tool_get_patch_intel,
                "evaluate_draft_outcome": self._tool_evaluate_draft_outcome,
                "lint_bo5_plan": self._tool_lint_bo5_plan,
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


def main(argv: Optional[list] = None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    data_dir = default_public_data_dir()
    if "--data-dir" in args:
        idx = args.index("--data-dir")
        if idx + 1 >= len(args) or not args[idx + 1].strip():
            sys.stderr.write("Error: --data-dir requires a path argument.\n")
            return 2
        data_dir = Path(args[idx + 1]).expanduser().resolve()
    server = DRiftMcpServer(data_dir=data_dir)
    return server.serve_stdio()


if __name__ == "__main__":
    raise SystemExit(main())
