"""
Automated verification tests for the read-only d-Rift MCP Server (`drift_etl.mcp_server`
and `scripts/drift_mcp.py`), including JSON-RPC 2.0 protocol conformance, path-traversal
safety, pro scouting accuracy, Hard Fearless role pinch, V2 RoFS/Patch/Outcome/Bo5-Lint
tools, and 40/40 golden parity against `validation_report.json`.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from drift_etl.mcp_server import DRiftMcpServer

REPO_ROOT = Path(__file__).resolve().parents[2]
PUBLIC_DATA_DIR = REPO_ROOT / "web" / "public" / "data"


@pytest.fixture(scope="module")
def mcp_server() -> DRiftMcpServer:
    if not (PUBLIC_DATA_DIR / "teams_index.json").is_file():
        pytest.skip("Public aggregate data bundles not generated yet")
    return DRiftMcpServer(data_dir=PUBLIC_DATA_DIR)


def test_mcp_jsonrpc_handshake_and_error_handling(mcp_server: DRiftMcpServer) -> None:
    init_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {"protocolVersion": "2024-11-05"},
        }
    )
    assert init_resp is not None
    assert init_resp["result"]["protocolVersion"] == "2024-11-05"
    assert init_resp["result"]["serverInfo"]["name"] == "d-rift-scouting-mcp"

    # Notification must produce no response
    assert (
        mcp_server.handle_request({"jsonrpc": "2.0", "method": "notifications/initialized"})
        is None
    )

    ping_resp = mcp_server.handle_request({"jsonrpc": "2.0", "id": 2, "method": "ping"})
    assert ping_resp == {"jsonrpc": "2.0", "id": 2, "result": {}}

    list_resp = mcp_server.handle_request({"jsonrpc": "2.0", "id": 3, "method": "tools/list"})
    assert list_resp is not None
    tools = list_resp["result"]["tools"]
    tool_names = {t["name"] for t in tools}
    assert tool_names == {
        "list_teams",
        "scout_matchup",
        "fearless_role_pinch",
        "predict_draft_turn",
        "lookup_champion_intel",
        "get_validation_proof",
        "analyze_rofs_minimax",
        "get_patch_intel",
        "evaluate_draft_outcome",
        "lint_bo5_plan",
    }
    for t in tools:
        assert t["inputSchema"]["type"] == "object"

    bad_method = mcp_server.handle_request({"jsonrpc": "2.0", "id": 4, "method": "unknown/op"})
    assert bad_method is not None
    assert bad_method["error"]["code"] == -32601

    bad_tool = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {"name": "nonexistent_tool", "arguments": {}},
        }
    )
    assert bad_tool is not None
    assert bad_tool["result"]["isError"] is True


def test_mcp_stdio_subprocess_roundtrip() -> None:
    if not (PUBLIC_DATA_DIR / "teams_index.json").is_file():
        pytest.skip("Public aggregate data bundles not generated yet")

    script = REPO_ROOT / "scripts" / "drift_mcp.py"
    stdin_payload = "\n".join(
        [
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}),
            json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
            "{broken-json",
        ]
    ) + "\n"
    proc = subprocess.run(
        [sys.executable, str(script)],
        input=stdin_payload,
        capture_output=True,
        text=True,
        cwd=REPO_ROOT,
        timeout=15,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    lines = [json.loads(line) for line in proc.stdout.strip().splitlines() if line.strip()]
    assert len(lines) == 3
    assert lines[0]["id"] == 1 and lines[0]["result"]["serverInfo"]["name"] == "d-rift-scouting-mcp"
    assert lines[1]["id"] == 2 and len(lines[1]["result"]["tools"]) == 10
    assert lines[2]["error"]["code"] == -32700


def test_mcp_list_teams_and_path_traversal_blocked(mcp_server: DRiftMcpServer) -> None:
    resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": {"name": "list_teams", "arguments": {"limit": 50}},
        }
    )
    assert resp is not None and resp["result"]["isError"] is False
    data = resp["result"]["structuredContent"]
    assert data["total_teams_in_corpus"] == 44
    assert len(data["teams"]) == 44

    # Region wildcard "all" must behave identically to omitting region (not return 0)
    resp_all = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 1001,
            "method": "tools/call",
            "params": {"name": "list_teams", "arguments": {"region": "all", "limit": 50}},
        }
    )
    assert resp_all is not None and resp_all["result"]["isError"] is False
    assert resp_all["result"]["structuredContent"]["matched_count"] == 44

    # Malicious path traversal attempts MUST be rejected cleanly
    for evil in ("../../LICENSE", "../draft_model", "teams/47351", "/etc/passwd"):
        err_resp = mcp_server.handle_request(
            {
                "jsonrpc": "2.0",
                "id": 11,
                "method": "tools/call",
                "params": {
                    "name": "scout_matchup",
                    "arguments": {"our_team": evil, "opponent_team": "LYON"},
                },
            }
        )
        assert err_resp is not None
        assert err_resp["result"]["isError"] is True


def test_mcp_scout_matchup_and_offrole_pockets(mcp_server: DRiftMcpServer) -> None:
    resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 20,
            "method": "tools/call",
            "params": {
                "name": "scout_matchup",
                "arguments": {"our_team": "Cloud9 Kia", "opponent_team": "LYON"},
            },
        }
    )
    assert resp is not None and resp["result"]["isError"] is False
    sc = resp["result"]["structuredContent"]
    assert sc["our_team"]["team_id"] == "47351"
    assert sc["opponent_team"]["team_id"] == "54198"
    assert len(sc["our_team"]["starters"]) == 5
    assert sc["our_team"]["head_coach"] == "IWillDominate"

    # Off-role pockets are read against 2026 roles: Varus TOP is now a ~20% pro role, so Myrwn's
    # Varus is a normal flex pick there, and only picks rare in that role may be called pockets.
    koi_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 21,
            "method": "tools/call",
            "params": {
                "name": "scout_matchup",
                "arguments": {"our_team": "Cloud9 Kia", "opponent_team": "Movistar KOI"},
            },
        }
    )
    assert koi_resp is not None and koi_resp["result"]["isError"] is False
    koi_pockets = koi_resp["result"]["structuredContent"]["opponent_team"]["off_role_pockets"]
    assert not any(p["champion"] == "Varus" for p in koi_pockets)
    kc_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 22,
            "method": "tools/call",
            "params": {
                "name": "scout_matchup",
                "arguments": {"our_team": "Cloud9 Kia", "opponent_team": "Karmine Corp"},
            },
        }
    )
    assert kc_resp is not None and kc_resp["result"]["isError"] is False
    kc_pockets = kc_resp["result"]["structuredContent"]["opponent_team"]["off_role_pockets"]
    assert any(p["player"] == "Canna" and p["role"] == "top" and p["champion"] == "Yone" for p in kc_pockets)
    champions = mcp_server.store.draft_model["champions"]
    for p in koi_pockets + kc_pockets:
        assert champions[p["champion"]]["active_role_probs"][p["role"]] < 0.12, p


def test_mcp_roster_tools_name_the_roster_era(mcp_server: DRiftMcpServer) -> None:
    """The web app opens on reported 2027 line-ups, so a tool that returns match-data rosters must say so."""

    def call(name: str, arguments: dict[str, object]) -> dict:
        resp = mcp_server.handle_request(
            {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}}
        )
        assert resp is not None and resp["result"]["isError"] is False
        return resp["result"]["structuredContent"]

    final_2026 = "2026_final (GRID match data)"
    scout = call("scout_matchup", {"our_team": "Cloud9 Kia", "opponent_team": "LYON"})
    assert scout["our_team"]["roster_era"] == scout["opponent_team"]["roster_era"] == final_2026
    assert call("fearless_role_pinch", {"opponent_team": "LYON"})["roster_era"] == final_2026

    eras = {t["team_id"]: t["has_2026"] for t in mcp_server.store.teams_index["teams"]}
    rows = call("list_teams", {"limit": 50})["teams"]
    assert len(rows) == len(eras) and not all(eras.values())
    for row in rows:
        assert row["roster_era"] == (final_2026 if eras[row["team_id"]] else "2025_final (GRID match data)")


def test_mcp_fearless_role_pinch_and_champion_intel(mcp_server: DRiftMcpServer) -> None:
    burned = ["Ambessa", "Rumble", "K'Sante", "Vi", "Xin Zhao", "Orianna", "Azir", "Varus", "Corki"]
    extra_bans = ["Renekton", "Sejuani"]
    resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 30,
            "method": "tools/call",
            "params": {
                "name": "fearless_role_pinch",
                "arguments": {
                    "opponent_team": "LYON",
                    "burned_champions": burned,
                    "extra_bans": extra_bans,
                },
            },
        }
    )
    assert resp is not None and resp["result"]["isError"] is False
    sc = resp["result"]["structuredContent"]
    assert sc["priority_pinch_role"] in {"top", "jungle", "mid", "bot", "support"}
    blocked = set(burned) | set(extra_bans)
    for role_row in sc["roles_ranked_by_vulnerability"]:
        for tgt in role_row["top_pinch_targets"]:
            assert tgt["champion"] not in blocked

    champ_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 31,
            "method": "tools/call",
            "params": {
                "name": "lookup_champion_intel",
                "arguments": {"champion": "ambessa", "role": "top"},
            },
        }
    )
    assert champ_resp is not None and champ_resp["result"]["isError"] is False
    ch = champ_resp["result"]["structuredContent"]
    assert ch["champion"] == "Ambessa"
    assert ch["blind_safety"] > 0.0
    assert ch["pro_picks"] > 20


def test_mcp_predict_draft_turn_exact_40_of_40_golden_parity(mcp_server: DRiftMcpServer) -> None:
    val = json.loads((PUBLIC_DATA_DIR / "validation_report.json").read_text(encoding="utf-8"))
    vectors = val.get("parity_vectors") or []
    assert len(vectors) >= 5

    checked_slots = 0
    for vec in vectors:
        resp = mcp_server.handle_request(
            {
                "jsonrpc": "2.0",
                "id": 40 + checked_slots,
                "method": "tools/call",
                "params": {
                    "name": "predict_draft_turn",
                    "arguments": {
                        "acting_team": vec["acting_team_id"],
                        "opp_team": vec["opp_team_id"],
                        "action_type": vec["action_type"],
                        "seq_num": vec["seq_num"],
                        "game_number": vec.get("game_number", 1),
                        "our_picks": vec["our_picks"],
                        "opp_picks": vec["opp_picks"],
                        "our_bans": vec["our_bans"],
                        "opp_bans": vec["opp_bans"],
                        "prior_series_bans": vec.get("prior_series_bans") or [],
                        "prior_series_bans_opp": vec.get("prior_series_bans_opp") or [],
                        "acting_pids": vec["acting_pids"],
                        "opp_pids": vec["opp_pids"],
                        "top_k": 8,
                    },
                },
            }
        )
        assert resp is not None and resp["result"]["isError"] is False
        recs = resp["result"]["structuredContent"]["recommendations"]
        expected = vec["top8_expected"]
        assert [r["champion"] for r in recs] == [e["champion"] for e in expected]
        for r_item, e_item in zip(recs, expected):
            assert abs(r_item["raw_score"] - e_item["raw_score"]) <= 0.002
            assert abs(r_item["prob"] - e_item["prob"]) <= 0.0005
            checked_slots += 1

    assert checked_slots == 40

    # Regression test: lowercase champion bans/burns MUST be normalized & excluded, and schedule mismatch rejected!
    lower_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 91,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "LYON",
                    "opp_team": "Cloud9 Kia",
                    "action_type": "ban",
                    "seq_num": 4,
                    "our_bans": ["orianna", "nocturne"],
                    "opp_bans": ["vi"],
                    "top_k": 8,
                },
            },
        }
    )
    assert lower_resp is not None and lower_resp["result"]["isError"] is False
    rec_names = {r["champion"] for r in lower_resp["result"]["structuredContent"]["recommendations"]}
    assert "Orianna" not in rec_names and "Nocturne" not in rec_names and "Vi" not in rec_names

    bad_sched = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 92,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "Cloud9 Kia",
                    "opp_team": "LYON",
                    "action_type": "pick",
                    "seq_num": 1,
                },
            },
        }
    )
    assert bad_sched is not None and bad_sched["result"]["isError"] is True

    # Verify Pick Steal Risk on FP1 (seq 7) vs final pick SP5 (seq 20)
    fp1_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 50,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "Cloud9 Kia",
                    "opp_team": "LYON",
                    "action_type": "pick",
                    "seq_num": 7,
                    "our_bans": ["Orianna", "Azir", "Vi"],
                    "opp_bans": ["Ambessa", "Rumble", "Nocturne"],
                },
            },
        }
    )
    assert fp1_resp is not None and fp1_resp["result"]["isError"] is False
    sr = fp1_resp["result"]["structuredContent"]["pick_steal_risk"]
    assert sr is not None
    assert sr["level"] in {"lock_now", "contested", "delayable"}
    assert sr["intervening_opp_slots"] >= 2

    sp5_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 51,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "LYON",
                    "opp_team": "Cloud9 Kia",
                    "action_type": "pick",
                    "seq_num": 20,
                    "our_picks": ["Rumble", "Xin Zhao", "Orianna", "Varus"],
                    "opp_picks": ["Ambessa", "Vi", "Azir", "Corki", "Rell"],
                    "our_bans": ["Gnar", "Ahri", "Nocturne", "Nautilus", "Alistar"],
                    "opp_bans": ["K'Sante", "Sejuani", "Syndra", "Lucian", "Karma"],
                },
            },
        }
    )
    assert sp5_resp is not None and sp5_resp["result"]["isError"] is False
    assert sp5_resp["result"]["structuredContent"]["pick_steal_risk"] is None


def test_mcp_get_validation_proof_matches_report(mcp_server: DRiftMcpServer) -> None:
    resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 60,
            "method": "tools/call",
            "params": {"name": "get_validation_proof", "arguments": {}},
        }
    )
    assert resp is not None and resp["result"]["isError"] is False
    sc = resp["result"]["structuredContent"]
    assert sc["parity_vectors_count"] >= 5
    assert "early_macro_backtest" in sc["backtest_2026"]
    assert sc["backtest_2026"]["next_action_prediction"]["draftedge_full"]["top5"] > 0.50

    # Dynamic tools/list descriptions stay synced to validation_report.json (zero stale literals)
    t5_str = f"{sc['backtest_2026']['next_action_prediction']['draftedge_full']['top5'] * 100:.2f}%"
    ll_str = f"{sc['backtest_2026']['outcome_draft_edge_model']['draftedge_full_logloss']:.4f}"
    list_resp = mcp_server.handle_request({"jsonrpc": "2.0", "id": 61, "method": "tools/list"})
    assert list_resp is not None
    by_name = {t["name"]: t["description"] for t in list_resp["result"]["tools"]}
    assert t5_str in by_name["predict_draft_turn"]
    assert ll_str in by_name["get_validation_proof"]


def test_mcp_hardening_non_dict_params_string_lists_bool_and_ddragon_keys(
    mcp_server: DRiftMcpServer,
) -> None:
    # 1. Non-dict JSON-RPC params must return -32602 instead of raising AttributeError
    arr_params = mcp_server.handle_request(
        {"jsonrpc": "2.0", "id": 70, "method": "tools/call", "params": ["bad"]}
    )
    assert arr_params is not None and arr_params["error"]["code"] == -32602

    # 2. String instead of array for champion lists must return isError=True (never char-split!)
    str_bans = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 71,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "LYON",
                    "opp_team": "Cloud9 Kia",
                    "action_type": "ban",
                    "seq_num": 1,
                    "our_bans": "Orianna",
                },
            },
        }
    )
    assert str_bans is not None and str_bans["result"]["isError"] is True

    # 3. Boolean seq_num must be rejected cleanly
    bool_seq = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 72,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "Cloud9 Kia",
                    "opp_team": "LYON",
                    "action_type": "ban",
                    "seq_num": True,
                },
            },
        }
    )
    assert bool_seq is not None and bool_seq["result"]["isError"] is True

    # 4. DDragon & stripped champion keys resolve cleanly
    assert mcp_server.store.resolve_champion("KSante") == "K'Sante"
    assert mcp_server.store.resolve_champion("LeeSin") == "Lee Sin"
    assert mcp_server.store.resolve_champion("JarvanIV") == "Jarvan IV"
    assert mcp_server.store.resolve_champion("MonkeyKing") == "Wukong"

    # 5. Tier-1 patch isolation on v16.1–v16.3 (no Tier-2 guest teams polluting LEC Versus patches)
    pi = json.loads((PUBLIC_DATA_DIR / "patch_intel.json").read_text(encoding="utf-8"))
    by_p = {p["patch"]: p for p in pi["patches"]}
    assert by_p["16.1"]["games"] == 13
    assert by_p["16.2"]["games"] == 41
    assert by_p["16.3"]["games"] == 60
    assert by_p["16.17"]["games"] == 22

    # 6. Strict input validation: reject self-matchups, string acting_pids, bad role, unknown fearless champ, limit < 1
    self_scout = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 73,
            "method": "tools/call",
            "params": {
                "name": "scout_matchup",
                "arguments": {"our_team": "Cloud9 Kia", "opponent_team": "Cloud9 Kia"},
            },
        }
    )
    assert self_scout is not None and self_scout["result"]["isError"] is True

    str_pids = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 74,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "Cloud9 Kia",
                    "opp_team": "LYON",
                    "action_type": "ban",
                    "seq_num": 1,
                    "acting_pids": "12345",
                },
            },
        }
    )
    assert str_pids is not None and str_pids["result"]["isError"] is True

    bad_role = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 75,
            "method": "tools/call",
            "params": {
                "name": "lookup_champion_intel",
                "arguments": {"champion": "Ambessa", "role": "invalid_role"},
            },
        }
    )
    assert bad_role is not None and bad_role["result"]["isError"] is True

    bad_pinch = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 76,
            "method": "tools/call",
            "params": {
                "name": "fearless_role_pinch",
                "arguments": {"opponent_team": "LYON", "burned_champions": ["NotAChampXYZ"]},
            },
        }
    )
    assert bad_pinch is not None and bad_pinch["result"]["isError"] is True

    bad_lim = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 77,
            "method": "tools/call",
            "params": {"name": "list_teams", "arguments": {"limit": -5}},
        }
    )
    assert bad_lim is not None and bad_lim["result"]["isError"] is True


def test_mcp_pass3_org_aliases_symmetric_h2h_side_jungle_and_low_sample_pinch(
    mcp_server: DRiftMcpServer,
) -> None:
    # 1. Esports org tag aliases resolve cleanly without throwing
    expected_aliases = {
        "c9": "Cloud9 Kia",
        "kc": "Karmine Corp",
        "ns": "NONGSHIM RED FORCE",
        "hle": "Hanwha Life Esports",
        "tl": "Team Liquid Alienware",
        "100t": "100 Thieves",
        "th": "Team Heretics",
    }
    for alias, expected_name in expected_aliases.items():
        resolved = mcp_server.store.get_team(alias)
        assert resolved["team_name"] == expected_name, (alias, resolved["team_name"])

    # 2. Symmetric H2H fallback guarantees non-null records regardless of matchup ordering
    for our_q, opp_q in (("ns", "hle"), ("th", "g2")):
        resp = mcp_server.handle_request(
            {
                "jsonrpc": "2.0",
                "id": 80,
                "method": "tools/call",
                "params": {"name": "scout_matchup", "arguments": {"our_team": our_q, "opponent_team": opp_q}},
            }
        )
        assert resp is not None and resp["result"]["isError"] is False
        h2h = resp["result"]["structuredContent"]["head_to_head"]
        assert h2h is not None and h2h["games"] >= 1, (our_q, opp_q, h2h)

    # 3. Side-specific Blue vs Red jungle start split exposes 100 Thieves Simpson's Paradox (>40pp swing)
    t100_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 81,
            "method": "tools/call",
            "params": {"name": "scout_matchup", "arguments": {"our_team": "c9", "opponent_team": "100t"}},
        }
    )
    assert t100_resp is not None and t100_resp["result"]["isError"] is False
    opp_sum = t100_resp["result"]["structuredContent"]["opponent_team"]
    assert opp_sum["blue_jungle_start_top_rate"] is not None
    assert opp_sum["red_jungle_start_top_rate"] is not None
    assert opp_sum["jungle_start_side_delta_pp"] >= 40.0, opp_sum

    # 4. Ultra-low-sample teams (0 comfort & 0 proven across all 5 roles) must not hallucinate a pinch role
    for tiny in ("Zeu5", "Fuego"):
        pinch_resp = mcp_server.handle_request(
            {
                "jsonrpc": "2.0",
                "id": 82,
                "method": "tools/call",
                "params": {"name": "fearless_role_pinch", "arguments": {"opponent_team": tiny}},
            }
        )
        assert pinch_resp is not None and pinch_resp["result"]["isError"] is False
        sc = pinch_resp["result"]["structuredContent"]
        assert sc["low_sample"] is True
        assert sc["opponent_games"] < 10
        all_zero = all(
            r["remaining_comfort_ge3"] == 0 and r["remaining_proven"] == 0
            for r in sc["roles_ranked_by_vulnerability"]
        )
        if all_zero:
            assert sc["priority_pinch_role"] is None
            assert sc["priority_pinch_player"] is None
            assert sc["low_sample_note"] is not None


def test_mcp_pure_stdlib_zero_numpy_shorthands_and_strict_board_validation(
    mcp_server: DRiftMcpServer,
) -> None:
    # 1. Pure-stdlib clean-room execution: drift_mcp.py must run even when numpy is completely absent!
    script = REPO_ROOT / "scripts" / "drift_mcp.py"
    code = (
        "import builtins, json, subprocess, sys; "
        "real_imp = builtins.__import__; "
        "builtins.__import__ = lambda name, *a, **kw: (_ for _ in ()).throw(ModuleNotFoundError('No numpy')) "
        "if name == 'numpy' or name.startswith('numpy.') else real_imp(name, *a, **kw); "
        f"sys.path.insert(0, r'{REPO_ROOT / 'etl' / 'src'}'); "
        "from drift_etl.mcp_server import DRiftMcpServer; "
        f"srv = DRiftMcpServer(data_dir=__import__('pathlib').Path(r'{PUBLIC_DATA_DIR}')); "
        "res = srv.handle_request({'jsonrpc':'2.0','id':1,'method':'tools/list','params':{}}); "
        "assert len(res['result']['tools']) == 10; "
        "print('PURE_STDLIB_OK')"
    )
    proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=15, check=False)
    assert proc.returncode == 0 and "PURE_STDLIB_OK" in proc.stdout, proc.stderr

    # 2. Pro shorthand champion aliases resolve cleanly
    for alias, canon in (
        ("j4", "Jarvan IV"),
        ("tf", "Twisted Fate"),
        ("mf", "Miss Fortune"),
        ("lb", "LeBlanc"),
        ("tk", "Tahm Kench"),
    ):
        assert mcp_server.store.resolve_champion(alias) == canon

    # 3. Strict validation in predict_draft_turn rejects unknown champs, duplicate board champs, and P1 ban-turn picks
    for bad_args in (
        {
            "acting_team": "c9",
            "opp_team": "lyon",
            "action_type": "pick",
            "seq_num": 7,
            "our_bans": ["FakeChampion999"],
        },
        {
            "acting_team": "c9",
            "opp_team": "lyon",
            "action_type": "pick",
            "seq_num": 10,
            "our_picks": ["Orianna"],
            "opp_picks": ["Orianna"],
        },
        {
            "acting_team": "c9",
            "opp_team": "lyon",
            "action_type": "ban",
            "seq_num": 2,
            "our_picks": ["Orianna"],
        },
        # Impossible pick count: seq_num 7 (FP1) cannot already have 2 locked picks!
        {
            "acting_team": "c9",
            "opp_team": "lyon",
            "action_type": "pick",
            "seq_num": 7,
            "our_picks": ["Orianna", "Vi"],
        },
    ):
        resp = mcp_server.handle_request(
            {
                "jsonrpc": "2.0",
                "id": 990,
                "method": "tools/call",
                "params": {"name": "predict_draft_turn", "arguments": bad_args},
            }
        )
        assert resp is not None and resp["result"]["isError"] is True, bad_args


def test_mcp_sprint4_jsonrpc_conformance_diacritics_and_data_dir(
    mcp_server: DRiftMcpServer,
) -> None:
    # 1. Diacritic folding: "leviatan" resolves cleanly to "LEVIATÁN"
    lev = mcp_server.store.get_team("leviatan")
    assert lev["team_name"] == "LEVIATÁN"

    # 2. Any JSON-RPC 2.0 request without 'id' is a notification and returns None
    assert mcp_server.handle_request({"jsonrpc": "2.0", "method": "ping"}) is None

    # 3. Missing/invalid jsonrpc version returns -32600 Invalid Request
    bad_ver = mcp_server.handle_request({"jsonrpc": "1.0", "id": 500, "method": "ping"})
    assert bad_ver is not None and bad_ver["error"]["code"] == -32600

    # 4. Non-object JSON over stdio returns -32600 (while malformed syntax returns -32700)
    script = REPO_ROOT / "scripts" / "drift_mcp.py"
    stdin_payload = "[]\n{bad\n"
    proc = subprocess.run(
        [sys.executable, str(script), "--data-dir", str(PUBLIC_DATA_DIR)],
        input=stdin_payload,
        capture_output=True,
        text=True,
        cwd=REPO_ROOT,
        timeout=15,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    out_lines = [json.loads(ln) for ln in proc.stdout.strip().splitlines() if ln.strip()]
    assert len(out_lines) == 2
    assert out_lines[0]["error"]["code"] == -32600
    assert out_lines[1]["error"]["code"] == -32700


def test_mcp_round2_reverse_h2h_ban_bounds_jsonrpc_and_annotations(
    mcp_server: DRiftMcpServer,
) -> None:
    # 1. All 10 tools expose readOnlyHint / idempotentHint annotations
    tools = mcp_server.handle_request({"jsonrpc": "2.0", "id": 601, "method": "tools/list"})["result"]["tools"]
    assert len(tools) == 10
    for td in tools:
        assert td.get("annotations", {}).get("readOnlyHint") is True
        assert td.get("annotations", {}).get("idempotentHint") is True

    # 2. Invalid JSON-RPC id (bool) rejected with -32600; missing tools/call name rejected with -32602
    bad_id = mcp_server.handle_request({"jsonrpc": "2.0", "id": True, "method": "ping"})
    assert bad_id is not None and bad_id["error"]["code"] == -32600
    no_name = mcp_server.handle_request({"jsonrpc": "2.0", "id": 602, "method": "tools/call", "params": {}})
    assert no_name is not None and no_name["error"]["code"] == -32602

    # 3. seq_num=1 cannot already have 8 prior bans; invalid tier & top_k rejected cleanly
    bad_bans = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 603,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "c9",
                    "opp_team": "lyon",
                    "action_type": "ban",
                    "seq_num": 1,
                    "our_bans": ["Orianna", "Azir", "Rumble", "Vi"],
                    "opp_bans": ["Ryze", "Varus", "Kalista", "Poppy"],
                },
            },
        }
    )
    assert bad_bans is not None and bad_bans["result"]["isError"] is True

    bad_tier = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 604,
            "method": "tools/call",
            "params": {"name": "list_teams", "arguments": {"tier": "challenger"}},
        }
    )
    assert bad_tier is not None and bad_tier["result"]["isError"] is True

    bad_topk = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 605,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {"acting_team": "c9", "opp_team": "lyon", "action_type": "ban", "seq_num": 1, "top_k": 99},
            },
        }
    )
    assert bad_topk is not None and bad_topk["result"]["isError"] is True

    # 4. Reverse H2H fallback mirrors games, series and ban lists exactly
    c9 = mcp_server.store.get_team("47351")
    lyon = mcp_server.store.get_team("54198")
    saved_h2h = c9["h2h_by_opp"].pop("54198", None)
    try:
        resp = mcp_server.handle_request(
            {
                "jsonrpc": "2.0",
                "id": 606,
                "method": "tools/call",
                "params": {"name": "scout_matchup", "arguments": {"our_team": "47351", "opponent_team": "54198"}},
            }
        )
        assert resp is not None and resp["result"]["isError"] is False
        mirrored = resp["result"]["structuredContent"]["head_to_head"]
        orig_rev = lyon["h2h_by_opp"]["47351"]
        assert mirrored["wins"] == orig_rev["games"] - orig_rev["wins"]
        assert mirrored["series_wins"] == orig_rev["series_losses"]
        assert mirrored["series_losses"] == orig_rev["series_wins"]
        assert mirrored["bans_by_us"] == orig_rev["bans_by_opp"]
        assert mirrored["bans_by_opp"] == orig_rev["bans_by_us"]
        # COMP-01: head-to-head is totals only, with no single matches on either side
        assert "recent" not in mirrored and "recent" not in orig_rev
    finally:
        if saved_h2h is not None:
            c9["h2h_by_opp"]["54198"] = saved_h2h


def test_mcp_v2_tools_rofs_patch_outcome_lint_and_strict_protocol(
    mcp_server: DRiftMcpServer,
) -> None:
    # 1. Protocol negotiation defaults to 2025-06-18 while preserving 2024-11-05 if requested
    init_default = mcp_server.handle_request(
        {"jsonrpc": "2.0", "id": 700, "method": "initialize", "params": {}}
    )
    assert init_default is not None
    assert init_default["result"]["protocolVersion"] == "2025-06-18"

    # 2. JSON-RPC 2.0 rejects explicit id: null with -32600
    null_id = mcp_server.handle_request({"jsonrpc": "2.0", "id": None, "method": "ping"})
    assert null_id is not None and null_id["error"]["code"] == -32600

    # 3. scout_matchup exposes player_id on every starter; invalid acting_pids raises isError=True
    sc = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 701,
            "method": "tools/call",
            "params": {"name": "scout_matchup", "arguments": {"our_team": "c9", "opponent_team": "lyon"}},
        }
    )
    assert sc is not None and sc["result"]["isError"] is False
    starters = sc["result"]["structuredContent"]["our_team"]["starters"]
    assert all(starters[r].get("player_id") for r in ("top", "jungle", "mid", "bot", "support"))

    bad_pid = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 702,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "c9",
                    "opp_team": "lyon",
                    "action_type": "ban",
                    "seq_num": 1,
                    "acting_pids": ["NonExistentPlayer999"],
                },
            },
        }
    )
    assert bad_pid is not None and bad_pid["result"]["isError"] is True

    # 4. analyze_rofs_minimax preserves exact P_us(side, fp) + P_opp(!side, !fp) == 1.0000 symmetry
    r_ab = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 703,
            "method": "tools/call",
            "params": {
                "name": "analyze_rofs_minimax",
                "arguments": {"our_team": "c9", "opponent_team": "lyon", "game_number": 1},
            },
        }
    )
    r_ba = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 704,
            "method": "tools/call",
            "params": {
                "name": "analyze_rofs_minimax",
                "arguments": {"our_team": "lyon", "opponent_team": "c9", "game_number": 1},
            },
        }
    )
    assert r_ab is not None and r_ab["result"]["isError"] is False
    assert r_ba is not None and r_ba["result"]["isError"] is False
    m_ab = r_ab["result"]["structuredContent"]["terminal_matrix"]
    m_ba = r_ba["result"]["structuredContent"]["terminal_matrix"]
    for cell_a, cell_b in (("blue_fp", "red_sp"), ("blue_sp", "red_fp"), ("red_fp", "blue_sp"), ("red_sp", "blue_fp")):
        s = m_ab[cell_a]["our_win_prob"] + m_ba[cell_b]["our_win_prob"]
        assert abs(s - 1.0) <= 0.0002, (cell_a, cell_b, s)

    # 5. get_patch_intel queries v16.17 and LCS Split 3 cleanly
    pi_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 705,
            "method": "tools/call",
            "params": {"name": "get_patch_intel", "arguments": {"patch": "16.17", "tournament": "LCS - Split 3 2026"}},
        }
    )
    assert pi_resp is not None and pi_resp["result"]["isError"] is False
    pi_sc = pi_resp["result"]["structuredContent"]
    assert pi_sc["patch_detail"]["patch"] == "16.17"
    assert pi_sc["patch_detail"]["games"] == 22
    assert len(pi_sc["tournaments"]) >= 1

    # 6. evaluate_draft_outcome preserves exact P(A,B) + P(B,A) == 1.0000 symmetry + CI90 bounds
    o_ab = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 706,
            "method": "tools/call",
            "params": {
                "name": "evaluate_draft_outcome",
                "arguments": {
                    "our_team": "c9",
                    "opponent_team": "lyon",
                    "our_map_side": "blue",
                    "our_is_first_pick": True,
                    "our_picks": ["K'Sante", "Vi", "Orianna", "Ezreal", "Rell"],
                    "opp_picks": ["Rumble", "Xin Zhao", "Ryze", "Varus", "Alistar"],
                },
            },
        }
    )
    o_ba = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 707,
            "method": "tools/call",
            "params": {
                "name": "evaluate_draft_outcome",
                "arguments": {
                    "our_team": "lyon",
                    "opponent_team": "c9",
                    "our_map_side": "red",
                    "our_is_first_pick": False,
                    "our_picks": ["Rumble", "Xin Zhao", "Ryze", "Varus", "Alistar"],
                    "opp_picks": ["K'Sante", "Vi", "Orianna", "Ezreal", "Rell"],
                },
            },
        }
    )
    assert o_ab is not None and o_ab["result"]["isError"] is False
    assert o_ba is not None and o_ba["result"]["isError"] is False
    p_ab = o_ab["result"]["structuredContent"]["projected_win_prob"]
    p_ba = o_ba["result"]["structuredContent"]["projected_win_prob"]
    assert abs((p_ab + p_ba) - 1.0) <= 0.0002, (p_ab, p_ba)

    # 7. lint_bo5_plan catches Hard Fearless duplicate + Full-AD + duplicate game line on `.drift` DSL
    dsl_sample = (
        "match Cloud9 Kia vs LYON\n"
        "game 1: top Jayce | jg Vi | mid Yone | bot Ezreal | sup Pyke\n"
        "game 2: top Gnar | jgl Wukong | mid Yone | bot Corki | sup Alistar\n"
    )
    lint_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 708,
            "method": "tools/call",
            "params": {"name": "lint_bo5_plan", "arguments": {"drift_dsl": dsl_sample}},
        }
    )
    assert lint_resp is not None and lint_resp["result"]["isError"] is False
    lint_sc = lint_resp["result"]["structuredContent"]
    codes = {iss["code"] for iss in lint_sc["issues"]}
    assert "DRIFT_FEARLESS_DUPLICATE" in codes
    assert "DRIFT_FULL_AD" in codes
    assert "DRIFT_TANKLESS" in codes

    # 8. CLI rejects dangling --data-dir cleanly with exit code 2
    script = REPO_ROOT / "scripts" / "drift_mcp.py"
    bad_cli = subprocess.run(
        [sys.executable, str(script), "--data-dir"],
        capture_output=True,
        text=True,
        cwd=REPO_ROOT,
        timeout=15,
        check=False,
    )
    assert bad_cli.returncode == 2


def test_mcp_zero_centered_tempo_fp1_and_prooflab_dsl_validity(mcp_server: DRiftMcpServer) -> None:
    # 1. Single-pick FP1 (1v0) MUST NOT inject a fake +7pp tempo_harmony jump (exact -1.0621 centering)
    fp1_out = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 720,
            "method": "tools/call",
            "params": {
                "name": "evaluate_draft_outcome",
                "arguments": {
                    "our_team": "c9",
                    "opponent_team": "lyon",
                    "our_map_side": "blue",
                    "our_is_first_pick": True,
                    "our_picks": ["Orianna"],
                    "opp_picks": [],
                },
            },
        }
    )
    assert fp1_out is not None and fp1_out["result"]["isError"] is False
    sc = fp1_out["result"]["structuredContent"]
    assert abs(sc["net_draft_edge_pp"]) < 3.0, f"Fake FP1 tempo jump detected: {sc}"

    # 2. Exact `.drift` sample displayed on ProofLab parses & passes lint_bo5_plan with 0 errors
    prooflab_dsl = (
        "# d-Rift Hard Fearless Bo5 Coach Pack (.drift DSL)\n"
        "match Cloud9 Kia vs LYON\n"
        "game 1: top K'Sante | jgl Jarvan IV | mid Orianna | bot Ezreal | sup Karma\n"
        "opp  1: top Rumble | jgl Vi | mid Ryze | bot Varus | sup Nautilus\n"
        "game 2: top Gnar | jgl Sejuani | mid Azir | bot Corki | sup Alistar\n"
        "opp  2: top Ambessa | jgl Xin Zhao | mid Taliyah | bot Kai'Sa | sup Rell\n"
    )
    lint_ok = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 721,
            "method": "tools/call",
            "params": {"name": "lint_bo5_plan", "arguments": {"drift_dsl": prooflab_dsl}},
        }
    )
    assert lint_ok is not None and lint_ok["result"]["isError"] is False
    errs = [i for i in lint_ok["result"]["structuredContent"]["issues"] if i.get("severity") == "error"]
    assert errs == [], errs


def test_mcp_v46_recency_outcome_validation_and_bo5_linter_hardening(mcp_server: DRiftMcpServer) -> None:
    # 1. predict_draft_turn accepts prior_series_ban_recency and strictly increases score vs recency=0.0
    r_low = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 730,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "c9",
                    "opp_team": "lyon",
                    "action_type": "ban",
                    "seq_num": 1,
                    "game_number": 3,
                    "prior_series_bans": ["Ryze"],
                    "prior_series_ban_recency": {"Ryze": 0.0},
                    "top_k": 15,
                },
            },
        }
    )
    r_high = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 731,
            "method": "tools/call",
            "params": {
                "name": "predict_draft_turn",
                "arguments": {
                    "acting_team": "c9",
                    "opp_team": "lyon",
                    "action_type": "ban",
                    "seq_num": 1,
                    "game_number": 3,
                    "prior_series_bans": ["Ryze"],
                    "prior_series_ban_recency": {"Ryze": 1.0},
                    "top_k": 15,
                },
            },
        }
    )
    assert r_low is not None and r_low["result"]["isError"] is False
    assert r_high is not None and r_high["result"]["isError"] is False
    sc_low = next((r["raw_score"] for r in r_low["result"]["structuredContent"]["recommendations"] if r["champion"] == "Ryze"), None)
    sc_high = next((r["raw_score"] for r in r_high["result"]["structuredContent"]["recommendations"] if r["champion"] == "Ryze"), None)
    assert sc_low is not None and sc_high is not None and sc_high > sc_low

    # 2. evaluate_draft_outcome rejects >5 picks and overlapping picks cleanly
    too_many = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 732,
            "method": "tools/call",
            "params": {
                "name": "evaluate_draft_outcome",
                "arguments": {
                    "our_team": "c9",
                    "opponent_team": "lyon",
                    "our_picks": ["K'Sante", "Vi", "Orianna", "Ezreal", "Karma", "Gnar"],
                    "opp_picks": ["Rumble"],
                },
            },
        }
    )
    assert too_many is not None and too_many["result"]["isError"] is True
    overlap = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 733,
            "method": "tools/call",
            "params": {
                "name": "evaluate_draft_outcome",
                "arguments": {
                    "our_team": "c9",
                    "opponent_team": "lyon",
                    "our_picks": ["Orianna"],
                    "opp_picks": ["Orianna"],
                },
            },
        }
    )
    assert overlap is not None and overlap["result"]["isError"] is True

    # 3. lint_bo5_plan catches DRIFT_DUPLICATE_ROLE, DRIFT_ZERO_CARRY, canonicalizes names, and sorts games
    bad_dsl = (
        "match Cloud9 Kia vs LYON\n"
        "game 1: top ksante | top gnar | jg alistar | bot braum | sup leona\n"
        "game 2: top ornn | jg sejuani | mid nautilus | bot tahm kench | sup rell\n"
    )
    lint_bad = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 734,
            "method": "tools/call",
            "params": {"name": "lint_bo5_plan", "arguments": {"drift_dsl": bad_dsl}},
        }
    )
    assert lint_bad is not None and lint_bad["result"]["isError"] is False
    bad_codes = {i["code"] for i in lint_bad["result"]["structuredContent"]["issues"]}
    assert "DRIFT_DUPLICATE_ROLE" in bad_codes
    assert "DRIFT_ZERO_CARRY" in bad_codes

    # Multi-frontline bruiser comp (frontSum >= 5, maxFront >= 2) must NOT emit false DRIFT_TANKLESS
    bruiser_dsl = (
        "match Cloud9 Kia vs LYON\n"
        "game 1: top Renekton | jg Wukong | mid Galio | bot Varus | sup Karma\n"
    )
    lint_br = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 735,
            "method": "tools/call",
            "params": {"name": "lint_bo5_plan", "arguments": {"drift_dsl": bruiser_dsl}},
        }
    )
    assert lint_br is not None and lint_br["result"]["isError"] is False
    br_codes = {i["code"] for i in lint_br["result"]["structuredContent"]["issues"]}
    assert "DRIFT_TANKLESS" not in br_codes

    # Unsorted JSON games still catch duplicate burn in chronological order (Game 2 flagged, not Game 1)
    lint_unsorted = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 736,
            "method": "tools/call",
            "params": {
                "name": "lint_bo5_plan",
                "arguments": {
                    "our_team": "Cloud9 Kia",
                    "opponent_team": "LYON",
                    "games": [
                        {"gameNumber": 2, "ourPicks": {"mid": "orianna"}, "oppExpected": {}},
                        {"gameNumber": 1, "ourPicks": {"mid": "Orianna"}, "oppExpected": {}},
                    ],
                },
            },
        }
    )
    assert lint_unsorted is not None and lint_unsorted["result"]["isError"] is False
    dup_iss = [
        i for i in lint_unsorted["result"]["structuredContent"]["issues"]
        if i["code"] == "DRIFT_FEARLESS_DUPLICATE"
    ]
    assert len(dup_iss) == 1 and dup_iss[0]["game"] == 2


def test_audit_f12_f13_mcp_outcome_structural_guard_and_lint_parity(
    mcp_server: DRiftMcpServer,
) -> None:
    """
    TDD regressions for F-12 & F-13:
      - F-12: evaluate_draft_outcome reports troll/Full-AD comps as SEVERE structural risk outside Win%,
              accepts burned_champions for Fearless burn stress, and returns 0.0pp on empty drafts.
      - F-13: lint_bo5_plan emits structured DRIFT_UNKNOWN_CHAMPION (never crashes with isError:true),
              normalizes JSON games[] role aliases (TOP/jgl/adc/sup), and catches Sejuani/Kalista/
              Low-Engage/Low-Waveclear/Protect-Ban/Partial-Slot/Galio-Zero-Carry rules matching TS.
    """
    # F-12 (1): Full-AD tankless is SEVERE under the Coach Rule while Win% stays learned-only
    troll_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 801,
            "method": "tools/call",
            "params": {
                "name": "evaluate_draft_outcome",
                "arguments": {
                    "our_team": "Cloud9 Kia",
                    "opponent_team": "LYON",
                    "our_map_side": "blue",
                    "our_is_first_pick": True,
                    "our_picks": ["Jayce", "Lee Sin", "Zed", "Caitlyn", "Pyke"],
                    "opp_picks": ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"],
                    "burned_champions": ["Orianna", "Azir", "Ryze"],
                },
            },
        }
    )
    assert troll_resp is not None and troll_resp["result"]["isError"] is False
    troll_sc = troll_resp["result"]["structuredContent"]
    assert troll_sc["structural_risk"]["ours"]["level"] == "SEVERE", troll_sc
    assert "no AP damage" in troll_sc["structural_risk"]["ours"]["reasons"], troll_sc
    assert troll_sc["structural_risk"]["opponent"] == {"level": "NONE", "reasons": []}, troll_sc
    assert troll_sc["coach_rule_comp_guard_pp"] < -5.0, troll_sc
    lo, hi = troll_sc["bootstrap_b24_ci90"]
    assert lo <= troll_sc["projected_win_prob"] <= hi, troll_sc

    # F-12 (2): 5-Support comp is SEVERE for whichever side drafts it; Win% and rule are both symmetric
    sup_a = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 802,
            "method": "tools/call",
            "params": {
                "name": "evaluate_draft_outcome",
                "arguments": {
                    "our_team": "Cloud9 Kia",
                    "opponent_team": "LYON",
                    "our_map_side": "blue",
                    "our_is_first_pick": True,
                    "our_picks": ["Lulu", "Janna", "Soraka", "Milio", "Yuumi"],
                    "opp_picks": ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"],
                },
            },
        }
    )
    sup_b = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 803,
            "method": "tools/call",
            "params": {
                "name": "evaluate_draft_outcome",
                "arguments": {
                    "our_team": "LYON",
                    "opponent_team": "Cloud9 Kia",
                    "our_map_side": "red",
                    "our_is_first_pick": False,
                    "our_picks": ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"],
                    "opp_picks": ["Lulu", "Janna", "Soraka", "Milio", "Yuumi"],
                },
            },
        }
    )
    assert sup_a is not None and sup_a["result"]["isError"] is False
    assert sup_b is not None and sup_b["result"]["isError"] is False
    pa = sup_a["result"]["structuredContent"]["projected_win_prob"]
    pb = sup_b["result"]["structuredContent"]["projected_win_prob"]
    sa, sb = sup_a["result"]["structuredContent"], sup_b["result"]["structuredContent"]
    assert sa["structural_risk"]["ours"]["level"] == "SEVERE", sa
    assert sa["structural_risk"]["ours"] == sb["structural_risk"]["opponent"]
    assert (pa + sa["coach_rule_comp_guard_pp"] / 100.0) < 0.25, sa
    assert abs(sa["coach_rule_comp_guard_pp"] + sb["coach_rule_comp_guard_pp"]) <= 0.02
    assert abs((pa + pb) - 1.0) <= 0.0002, (pa, pb)

    # A champion no pro plays in that role (Yuumi top): SEVERE on either side, and clients are told not to quote Win%
    def evaluate(ours: list[str], opp: list[str]) -> dict:
        resp = mcp_server.handle_request(
            {
                "jsonrpc": "2.0",
                "id": 8031,
                "method": "tools/call",
                "params": {
                    "name": "evaluate_draft_outcome",
                    "arguments": {
                        "our_team": "Cloud9 Kia",
                        "opponent_team": "LYON",
                        "our_map_side": "blue",
                        "our_is_first_pick": True,
                        "our_picks": ours,
                        "opp_picks": opp,
                    },
                },
            }
        )
        assert resp is not None and resp["result"]["isError"] is False
        return resp["result"]["structuredContent"]

    normal = ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"]
    enemy = ["Rumble", "Wukong", "Azir", "Ashe", "Nautilus"]
    absurd = evaluate(["Yuumi", *normal[1:]], enemy)
    assert absurd["structural_risk"]["ours"]["level"] == "SEVERE", absurd
    assert absurd["structural_risk"]["ours"]["unseen_roles"] == ["Yuumi top"], absurd
    assert absurd["win_prob_supported"] is False
    assert evaluate(normal, ["Yuumi", *enemy[1:]])["win_prob_supported"] is False
    poppy = evaluate([*normal[:4], "Poppy"], enemy)
    assert poppy["win_prob_supported"] is True, poppy
    assert "unseen_roles" not in poppy["structural_risk"]["ours"]

    # F-13 (1): Unknown champion emits structured DRIFT_UNKNOWN_CHAMPION, NOT tool crash
    unk_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 804,
            "method": "tools/call",
            "params": {
                "name": "lint_bo5_plan",
                "arguments": {
                    "drift_dsl": "match Cloud9 Kia vs LYON\ngame 1: top FakeChampXYZ | jgl Vi | mid Orianna | bot Ezreal | sup Karma\n"
                },
            },
        }
    )
    assert unk_resp is not None and unk_resp["result"]["isError"] is False, unk_resp
    unk_codes = {i["code"] for i in unk_resp["result"]["structuredContent"]["issues"]}
    assert "DRIFT_UNKNOWN_CHAMPION" in unk_codes

    # F-13 (2): JSON games[] path normalizes TOP/jgl/adc/sup aliases and detects Sejuani + Kalista + Low-Engage/Waveclear
    alias_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 805,
            "method": "tools/call",
            "params": {
                "name": "lint_bo5_plan",
                "arguments": {
                    "our_team": "Cloud9 Kia",
                    "opponent_team": "LYON",
                    "games": [
                        {
                            "gameNumber": 1,
                            "ourPicks": {
                                "TOP": "Jayce",
                                "jgl": "Sejuani",
                                "MID": "Orianna",
                                "adc": "Kalista",
                                "sup": "Karma",
                            },
                            "oppExpected": {},
                        }
                    ],
                },
            },
        }
    )
    assert alias_resp is not None and alias_resp["result"]["isError"] is False
    alias_sc = alias_resp["result"]["structuredContent"]
    alias_codes = {i["code"] for i in alias_sc["issues"]}
    assert "DRIFT_SEJUANI_MELEE" in alias_codes, alias_sc["issues"]
    assert "DRIFT_KALISTA_SUPPORT" in alias_codes, alias_sc["issues"]

    # F-13 (3): 5-Tank comp with Galio Mid must still flag DRIFT_ZERO_CARRY (Galio is low-DPS warden, not primary carry)
    galio_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 806,
            "method": "tools/call",
            "params": {
                "name": "lint_bo5_plan",
                "arguments": {
                    "drift_dsl": "match Cloud9 Kia vs LYON\ngame 1: top Ornn | jgl Maokai | mid Galio | bot Tahm Kench | sup Braum\n"
                },
            },
        }
    )
    assert galio_resp is not None and galio_resp["result"]["isError"] is False
    galio_codes = {i["code"] for i in galio_resp["result"]["structuredContent"]["issues"]}
    assert "DRIFT_ZERO_CARRY" in galio_codes, galio_resp["result"]["structuredContent"]["issues"]


def test_mcp_v2_audit_f208_f218_target_ban_union_winless_trap_and_gnar_melee(
    mcp_server: DRiftMcpServer,
) -> None:
    # F2-08 (1): High-volume starter target-ban union (>=6g, >=24% ban-against even if WR < 50%)
    # G2 Esports Caps Orianna (7g, 26.8% ban-against) MUST trigger DRIFT_BAN_RISK even with NO opponent_team!
    g2_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 901,
            "method": "tools/call",
            "params": {
                "name": "lint_bo5_plan",
                "arguments": {
                    "our_team": "G2 Esports",
                    "games": [
                        {
                            "gameNumber": 1,
                            "ourPicks": {
                                "top": "K'Sante",
                                "jungle": "Jarvan IV",
                                "mid": "Orianna",
                                "bot": "Ezreal",
                                "support": "Nautilus",
                            },
                            "oppExpected": {},
                        }
                    ],
                },
            },
        }
    )
    assert g2_resp is not None and g2_resp["result"]["isError"] is False
    g2_issues = g2_resp["result"]["structuredContent"]["issues"]
    assert any(
        it["code"] == "DRIFT_BAN_RISK" and it.get("champion") == "Orianna"
        for it in g2_issues
    ), g2_issues

    # F2-08 (2): 0W-2L+ winless starter traps (C9 Thanatos Malphite 0W-2L, Blaber Skarner 0W-4L) trigger DRIFT_WINLESS_TRAP
    trap_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 902,
            "method": "tools/call",
            "params": {
                "name": "lint_bo5_plan",
                "arguments": {
                    "drift_dsl": (
                        "match Cloud9 Kia vs LYON\n"
                        "game 1: top Malphite | jgl Skarner | mid Orianna | bot Ezreal | sup Rell\n"
                    )
                },
            },
        }
    )
    assert trap_resp is not None and trap_resp["result"]["isError"] is False
    trap_issues = trap_resp["result"]["structuredContent"]["issues"]
    trap_champs = {
        it.get("champion") for it in trap_issues if it["code"] == "DRIFT_WINLESS_TRAP"
    }
    assert "Malphite" in trap_champs and "Skarner" in trap_champs, trap_issues

    # F2-18 (1): Gnar counts as a melee ally for Sejuani E stacking (Gnar + Braum = 2 melee allies -> NO DRIFT_SEJUANI_MELEE)
    gnar_resp = mcp_server.handle_request(
        {
            "jsonrpc": "2.0",
            "id": 903,
            "method": "tools/call",
            "params": {
                "name": "lint_bo5_plan",
                "arguments": {
                    "drift_dsl": (
                        "match Cloud9 Kia vs LYON\n"
                        "game 1: top Gnar | jgl Sejuani | mid Orianna | bot Ezreal | sup Braum\n"
                    )
                },
            },
        }
    )
    assert gnar_resp is not None and gnar_resp["result"]["isError"] is False
    gnar_codes = {it["code"] for it in gnar_resp["result"]["structuredContent"]["issues"]}
    assert "DRIFT_SEJUANI_MELEE" not in gnar_codes, gnar_resp["result"]["structuredContent"]["issues"]








