#!/usr/bin/env python3
"""
d-Rift Automated Compliance & Quality Gatekeeper.

Enforces non-negotiable hackathon rules (COMP-01 through COMP-08) and verifies
automated test suites. Exit code 0 = PASS, non-zero = FAIL.
"""

from __future__ import annotations

import gzip
import json
import re
import subprocess
import sys
from collections.abc import Iterable
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

FORBIDDEN_EXTENSIONS = {
    ".zst",
    ".jsonl",
    ".parquet",
    ".sqlite",
    ".sqlite3",
    ".duckdb",
}

FORBIDDEN_GRID_FILENAMES = {
    "games.csv",
    "teams.csv",
    "players.csv",
    "characters.csv",
    "rosters.csv",
    "tournaments.csv",
    "series.csv",
}

# Every place a public JSON bundle can exist: the web app, and the plugin's bundled copy
# (Gradle copies web/public/data into build/resources; a committed copy would sit in src/main/resources).
PUBLIC_BUNDLE_ROOTS = (
    REPO_ROOT / "web" / "public" / "data",
    REPO_ROOT / "jetbrains-plugin" / "src" / "main" / "resources" / "drift-data",
    REPO_ROOT / "jetbrains-plugin" / "build" / "resources" / "main" / "drift-data",
)
# The only file allowed to carry single matches (AGENTS.md: 4-5 Cloud9 Kia showcase series).
SHOWCASE_FILE = "showcase_series.json"
PER_GAME_KEYS = frozenset({"game_log", "signature_comps", "recent_series", "receipt_ids"})
MATCH_DATE_RE = re.compile(r"^20\d{2}-\d{2}-\d{2}")
OPPONENT_KEYS = frozenset({"opponent", "opp", "opp_name", "opp_id", "opponent_id"})

SKIP_DIRS = {
    ".git",
    "node_modules",
    ".next",
    ".local-data",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".gradle",
    "playwright-report",
    "test-results",
    "coverage",
}

ANSI_ESCAPE_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")

REQUIRED_FILES = [
    "LICENSE",
    "AGENTS.md",
    "docs/REQUIREMENTS.md",
    "web/public/data/NOTICE.md",
    ".gitignore",
]

FORBIDDEN_REPO_PATHS = {
    "docs/WINNING_PLAN.md",
    "docs/FIX_LIST_V6_1.md",
    "web/src/lib/team-logos.ts",
}

RIOT_DISCLAIMER_FRAGMENT = "does not reflect the views or opinions of riot games"
GRID_DISCLAIMER_FRAGMENT = "match data is provided by grid"

FORBIDDEN_LOGO_CDNS = (
    "static.lolesports.com",
    "am-a.akamaihd.net/image",
    "liquipedia.net/commons/images",
    "static.wikia.nocookie.net",
)

PERSONAL_PATH_PATTERNS = (
    re.compile(r"(?i)[a-z]:\\users\\[a-z0-9_.-]+"),
    re.compile(r"(?i)[a-z]:/users/[a-z0-9_.-]+"),
    re.compile(r"/Users/[A-Za-z0-9_.-]+/"),
    re.compile(r"/home/taha\b", re.IGNORECASE),
    re.compile(r"~[\\/]\.(?:gemini|claude|cursor|ssh|aws)\b", re.IGNORECASE),
)

SECRET_KEY_PATTERNS = (
    re.compile(r"\bsk-(?:proj|live)-[A-Za-z0-9_-]{16,}"),
    re.compile(r"\bAIzaSy[A-Za-z0-9_-]{30,}"),
    re.compile(r"\bghp_[A-Za-z0-9]{28,}"),
    re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{20,}"),
)

JETBRAINS_PLUGIN_NAME_RE = re.compile(r"^[A-Za-z0-9 .,+\-_/:()#'&\[\]|]+$")


def iter_repo_files(root: Path):
    for path in root.rglob("*"):
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.is_file():
            yield path


def check_required_files(errors: list[str]) -> None:
    for rel in REQUIRED_FILES:
        if not (REPO_ROOT / rel).is_file():
            errors.append(f"[COMP] Missing required file: {rel}")


def check_forbidden_grid_data(errors: list[str]) -> None:
    public_local_leak = REPO_ROOT / "web" / "public" / ".local-data"
    if public_local_leak.exists():
        errors.append(
            "[COMP-01] Forbidden .local-data directory found inside web/public/ — must live strictly in gitignored web/.local-data/!"
        )
    for path in iter_repo_files(REPO_ROOT):
        rel = path.relative_to(REPO_ROOT)
        suffix_lower = path.suffix.lower()
        name_lower = path.name.lower()

        if suffix_lower in FORBIDDEN_EXTENSIONS or name_lower.endswith(".jsonl.zst"):
            errors.append(
                f"[COMP-01] Forbidden raw GRID file extension found in repo: {rel}"
            )
        if name_lower in FORBIDDEN_GRID_FILENAMES:
            errors.append(
                f"[COMP-01] Forbidden GRID metadata CSV copy found in repo: {rel}"
            )
        if "stl-hackathon-2026-grid-starter" in [p.lower() for p in rel.parts]:
            errors.append(
                f"[COMP-01] GRID starter dataset MUST live outside this repo: {rel}"
            )


def check_git_tracked_forbidden(errors: list[str]) -> None:
    if not (REPO_ROOT / ".git").exists():
        return
    res = subprocess.run(
        ["git", "ls-files"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        errors.append("[GIT] Failed to run `git ls-files`")
        return
    for line in res.stdout.splitlines():
        norm = line.strip().replace("\\", "/")
        p = Path(norm)
        if norm in FORBIDDEN_REPO_PATHS or ".impeccable" in p.parts:
            errors.append(f"[HYGIENE] Forbidden internal/trademark file tracked by git: {norm}")
        if ".local-data" in p.parts:
            errors.append(f"[COMP-01] Gitignored local film cache MUST NOT be tracked by git: {line}")
        if p.suffix.lower() in FORBIDDEN_EXTENSIONS or p.name.lower().endswith(".jsonl.zst"):
            errors.append(f"[COMP-01] Forbidden file tracked by git: {line}")
        if p.name.lower() in FORBIDDEN_GRID_FILENAMES:
            errors.append(f"[COMP-01] Forbidden GRID CSV tracked by git: {line}")

    # Also verify git commit history never contained raw GRID archives or CSV dumps
    hist = subprocess.run(
        ["git", "log", "--all", "--pretty=format:", "--name-only"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if hist.returncode == 0:
        for hline in {ln.strip() for ln in hist.stdout.splitlines() if ln.strip()}:
            hp = Path(hline.replace("\\", "/"))
            if hp.suffix.lower() in FORBIDDEN_EXTENSIONS or hp.name.lower().endswith(".jsonl.zst"):
                errors.append(f"[COMP-01] Forbidden raw GRID file detected in git history: {hline}")
            if hp.name.lower() in FORBIDDEN_GRID_FILENAMES:
                errors.append(f"[COMP-01] Forbidden GRID CSV detected in git history: {hline}")


def check_aggregated_json_sanity(errors: list[str], warnings: list[str]) -> None:
    data_dir = REPO_ROOT / "web" / "public" / "data"
    if not data_dir.is_dir():
        warnings.append("[DATA] web/public/data not created yet (expected before Phase 2).")
        return
    total_bytes = 0
    total_gzip_bytes = 0
    for jf in data_dir.rglob("*.json"):
        raw_bytes = jf.read_bytes()
        total_bytes += len(raw_bytes)
        total_gzip_bytes += len(gzip.compress(raw_bytes, compresslevel=6))
        try:
            full_text = raw_bytes.decode("utf-8")
            if '"sequenceNumber"' in full_text and '"seriesState"' in full_text:
                errors.append(
                    f"[COMP-01] Raw GRID event envelope detected inside {jf.relative_to(data_dir)}!"
                )
            json.loads(
                full_text,
                parse_constant=lambda c: (_ for _ in ()).throw(
                    ValueError(f"Non-standard JSON constant {c}")
                ),
            )
        except Exception as exc:
            errors.append(f"[DATA] Invalid JSON in {jf.relative_to(data_dir)}: {exc}")
    if total_bytes >= 4 * 1024 * 1024:
        errors.append(
            f"[NFR-02] Uncompressed web/public/data size is {total_bytes / (1024*1024):.2f} MiB >= 4.00 MiB limit."
        )
    if total_gzip_bytes >= 900 * 1024:
        errors.append(
            f"[NFR-02] Gzipped web/public/data size is {total_gzip_bytes / 1024:.1f} KiB >= 900 KiB limit."
        )

    model_file = data_dir / "draft_model.json"
    if model_file.is_file():
        mdl = json.loads(model_file.read_text(encoding="utf-8"))
        champs_dict = mdl.get("champions") or {}
        if len(champs_dict) < 173:
            errors.append(f"[DATA] draft_model.json expected >= 173 champions, got {len(champs_dict)}")
        lw = mdl.get("logistic_weights", {})
        neg = {k: v for k, v in lw.items() if float(v) < 0}
        if neg:
            errors.append(f"[ML] Negative inverted logistic weights detected: {neg}")
        if float(lw.get("intercept", 1.0)) != 0.0:
            errors.append(f"[ML] Symmetric zero-intercept violated: intercept={lw.get('intercept')}")
        ob = mdl.get("outcome_bootstrap")
        if not isinstance(ob, dict):
            errors.append("[ML] Missing outcome_bootstrap B=24 block-bootstrap ensemble in draft_model.json")
        else:
            ob_weights = ob.get("weights", [])
            if len(ob_weights) != 24:
                errors.append(f"[ML] outcome_bootstrap expected 24 resamples, got {len(ob_weights)}")
            ob_bytes = len(json.dumps(ob, separators=(",", ":")).encode("utf-8"))
            if ob_bytes >= 6144:
                errors.append(f"[NFR-02] outcome_bootstrap payload is {ob_bytes} B >= 6144 B (6 KB) budget")
            for b_idx, row in enumerate(ob_weights):
                if any(float(x) < 0.0 for x in row):
                    errors.append(f"[ML] Negative weight in outcome_bootstrap[{b_idx}]")
                    break
        pw = mdl.get("policy_weights", {})
        neg_pw = {k: v for k, v in pw.items() if float(v) < 0}
        if neg_pw:
            errors.append(f"[ML] Negative inverted V4.6 policy weights detected: {neg_pw}")
        emw = mdl.get("early_macro_weights", {})
        if isinstance(emw, dict):
            for model_key, wmap in emw.items():
                if isinstance(wmap, dict):
                    neg_em = {k: v for k, v in wmap.items() if float(v) < 0}
                    if neg_em:
                        errors.append(f"[ML] Negative early_macro_weights in {model_key}: {neg_em}")

    idx_file = data_dir / "teams_index.json"
    teams_dir = data_dir / "teams"
    if idx_file.is_file() and teams_dir.is_dir():
        idx_doc = json.loads(idx_file.read_text(encoding="utf-8"))
        idx_ids = {str(t["team_id"]) for t in (idx_doc.get("teams") or []) if t.get("team_id")}
        disk_ids = {p.stem for p in teams_dir.glob("*.json")}
        missing_disk = idx_ids - disk_ids
        extra_disk = disk_ids - idx_ids
        if missing_disk:
            errors.append(f"[DATA] teams_index.json teams missing on disk: {sorted(missing_disk)}")
        if extra_disk:
            errors.append(f"[DATA] Orphan team JSONs on disk not in teams_index.json: {sorted(extra_disk)}")

    val_file = data_dir / "validation_report.json"
    if val_file.is_file():
        val = json.loads(val_file.read_text(encoding="utf-8"))
        if float(val.get("build_seconds", 999.0)) >= 180.0:
            errors.append(f"[NFR-03] ETL build_seconds={val.get('build_seconds')} >= 180s limit!")
        sym_err = (
            ((val.get("backtest_2026") or {}).get("outcome_draft_edge_model") or {}).get(
                "max_symmetry_error"
            )
        )
        if sym_err is None or float(sym_err) != 0.0:
            errors.append(f"[ML] Outcome model max_symmetry_error={sym_err} != 0.0!")

    # Verify Next.js server trace does not bundle gitignored .local-data film cache when built
    nft_path = REPO_ROOT / "web" / ".next" / "server" / "app" / "api" / "film" / "route.js.nft.json"
    if nft_path.is_file():
        nft_text = nft_path.read_text(encoding="utf-8", errors="ignore")
        if ".local-data" in nft_text:
            errors.append("[COMP-01] .local-data leaked into Next.js /api/film NFT server trace!")


def _per_game_violations(node: object, path: str = "$") -> list[str]:
    """Paths of per-game rows: known field names, plus any dated row that names one match."""
    found: list[str] = []
    if isinstance(node, dict):
        found += [f"{path}.{key}" for key in PER_GAME_KEYS & node.keys()]
        for opp_id, rec in (node.get("h2h_by_opp") or {}).items():
            if isinstance(rec, dict) and "recent" in rec:
                found.append(f"{path}.h2h_by_opp.{opp_id}.recent")
        if OPPONENT_KEYS & node.keys() and any(
            isinstance(node.get(k), str) and MATCH_DATE_RE.match(node[k]) for k in ("date", "d", "started_at")
        ):
            found.append(f"{path} (dated match row)")
        for key, val in node.items():
            found += _per_game_violations(val, f"{path}.{key}")
    elif isinstance(node, list):
        if len(node) >= 4 and isinstance(node[0], str) and MATCH_DATE_RE.match(node[0]):
            if any(isinstance(x, (int, float)) for x in node):
                found.append(f"{path} (dated match tuple)")
        for i, val in enumerate(node):
            found += _per_game_violations(val, f"{path}[{i}]")
    return found


def check_zero_per_game_rows(errors: list[str], roots: Iterable[Path] | None = None) -> None:
    """COMP-01: public JSON is aggregates only; single matches live in the showcase file alone."""
    for root in PUBLIC_BUNDLE_ROOTS if roots is None else roots:
        if not root.is_dir():
            continue
        for jf in sorted(root.rglob("*.json")):
            if jf.name == SHOWCASE_FILE:
                continue
            hits = _per_game_violations(json.loads(jf.read_text(encoding="utf-8")))
            if hits:
                label = jf.relative_to(REPO_ROOT) if jf.is_relative_to(REPO_ROOT) else jf
                errors.append(
                    f"[COMP-01] Per-game rows in {label}: {', '.join(hits[:3])} ({len(hits)} total)"
                )


def check_attributions(errors: list[str], warnings: list[str]) -> None:
    lic = REPO_ROOT / "LICENSE"
    if lic.is_file() and "draftedge" in lic.read_text(encoding="utf-8", errors="ignore").lower():
        errors.append("[BRAND] Root LICENSE still references legacy name 'DraftEdge'.")

    for src in (REPO_ROOT / "web" / "src").rglob("*.ts*"):
        text_src = src.read_text(encoding="utf-8", errors="ignore")
        for cdn in FORBIDDEN_LOGO_CDNS:
            if cdn in text_src:
                errors.append(
                    f"[LEGAL] Third-party team logo hotlink ({cdn}) found in {src.relative_to(REPO_ROOT)}"
                )
        if not src.name.endswith(".test.ts") and not src.name.endswith(".test.tsx"):
            if "console.log(" in text_src:
                errors.append(f"[HYGIENE] console.log found in production source {src.relative_to(REPO_ROOT)}")
            if src.name != "search-engine.ts":
                tr_chars = set("çğıöşüÇĞİÖŞÜ")
                if any(ch in text_src for ch in tr_chars):
                    errors.append(f"[COMP-06] Non-English Turkish character found in {src.relative_to(REPO_ROOT)}")

    # Scan tracked text files for leaked personal filesystem paths or API keys
    text_exts = {
        ".py", ".ts", ".tsx", ".js", ".mjs", ".kt", ".kts", ".md", ".json", ".xml",
        ".yml", ".yaml", ".css", ".drift", ".toml", ".properties", ".gradle", ".sh", ".bat", ".cmd", ".html", ".txt",
    }
    for path in iter_repo_files(REPO_ROOT):
        if path.suffix.lower() not in text_exts:
            continue
        if path.resolve() == Path(__file__).resolve():
            continue
        if "build" in path.parts and "jetbrains-plugin" in path.parts:
            continue
        rel = path.relative_to(REPO_ROOT)
        txt = path.read_text(encoding="utf-8", errors="ignore")
        for pat in PERSONAL_PATH_PATTERNS:
            m = pat.search(txt)
            if m:
                errors.append(f"[HYGIENE] Personal filesystem path '{m.group(0)}' leaked in {rel}")
                break
        for sk_pat in SECRET_KEY_PATTERNS:
            sm = sk_pat.search(txt)
            if sm:
                errors.append(f"[SECURITY] Potential secret token '{sm.group(0)[:10]}...' leaked in {rel}")
                break

    # Enforce JetBrains Plugin Verifier ASCII <name> rule on plugin.xml
    plugin_xml = REPO_ROOT / "jetbrains-plugin" / "src" / "main" / "resources" / "META-INF" / "plugin.xml"
    if plugin_xml.is_file():
        px_text = plugin_xml.read_text(encoding="utf-8", errors="ignore")
        nm_match = re.search(r"<name>(.*?)</name>", px_text, flags=re.DOTALL)
        if not nm_match:
            errors.append("[JETBRAINS] plugin.xml missing <name> tag.")
        else:
            raw_nm = nm_match.group(1).replace("&amp;", "&").strip()
            if not JETBRAINS_PLUGIN_NAME_RE.fullmatch(raw_nm):
                errors.append(
                    f"[JETBRAINS] plugin.xml <name> '{raw_nm}' contains non-ASCII/disallowed symbols (breaks JetBrains Plugin Verifier)."
                )

    notice_md = REPO_ROOT / "web" / "public" / "data" / "NOTICE.md"
    if notice_md.is_file():
        ntext = notice_md.read_text(encoding="utf-8", errors="ignore").lower()
        if RIOT_DISCLAIMER_FRAGMENT not in ntext or GRID_DISCLAIMER_FRAGMENT not in ntext:
            errors.append("[COMP-04] web/public/data/NOTICE.md is missing Riot Games / GRID attribution disclaimer.")
        if "teams_index.json" not in ntext or "teams/*.json" not in ntext:
            errors.append("[COMP-04] web/public/data/NOTICE.md must explicitly cover bundled plugin teams_index.json and teams/*.json copies.")

    gradlew = REPO_ROOT / "jetbrains-plugin" / "gradlew"
    if gradlew.is_file() and b"\r\n" in gradlew.read_bytes():
        errors.append("[CROSS-PLATFORM] jetbrains-plugin/gradlew must use LF (Unix) line endings, not CRLF.")

    readme = REPO_ROOT / "README.md"
    if readme.is_file():
        text = readme.read_text(encoding="utf-8", errors="ignore").lower()
        if RIOT_DISCLAIMER_FRAGMENT not in text or GRID_DISCLAIMER_FRAGMENT not in text:
            errors.append(
                "[COMP-04] README.md is missing Riot Games / GRID attribution disclaimer."
            )
    else:
        warnings.append("[COMP-04] README.md not created yet.")

    web_src = REPO_ROOT / "web" / "src"
    if web_src.is_dir():
        has_web_disclaimer = any(
            (RIOT_DISCLAIMER_FRAGMENT in t_low and GRID_DISCLAIMER_FRAGMENT in t_low)
            for p in web_src.rglob("*.ts*")
            for t_low in [p.read_text(encoding="utf-8", errors="ignore").lower()]
        )
        if not has_web_disclaimer:
            errors.append("[COMP-04] web/src/ is missing Riot Games / GRID attribution disclaimer.")

    if not (REPO_ROOT / ".idea" / "modules.xml").is_file():
        warnings.append("[COMP-07] .idea/modules.xml not present yet.")
    if not (REPO_ROOT / ".junie" / "guidelines.md").is_file():
        warnings.append("[COMP-07] .junie/guidelines.md not present yet.")
    if not (REPO_ROOT / "AI_SHOWCASE.md").exists():
        warnings.append("[COMP-07] AI_SHOWCASE.md not created yet (needed for $1,000 bonus prize).")


def check_tests(errors: list[str], warnings: list[str], skip_web_tests: bool = False) -> None:
    etl_tests = REPO_ROOT / "etl" / "tests"
    if etl_tests.is_dir() and any(etl_tests.glob("test_*.py")):
        venv_candidates = [
            REPO_ROOT / "etl" / ".venv" / "Scripts" / "python.exe",
            REPO_ROOT / "etl" / ".venv" / "bin" / "python",
        ]
        venv_py = next((c for c in venv_candidates if c.is_file()), None)
        py_cmd = str(venv_py) if venv_py is not None else sys.executable
        res = subprocess.run(
            [py_cmd, "-m", "pytest", "-q"],
            cwd=REPO_ROOT / "etl",
            capture_output=True,
            text=True,
            check=False,
        )
        if res.returncode != 0:
            errors.append(f"[NFR-04] Python pytest failed:\n{res.stdout}\n{res.stderr}")
        else:
            clean_out = ANSI_ESCAPE_RE.sub("", res.stdout)
            summary_lines = [ln.strip() for ln in clean_out.splitlines() if ln.strip()]
            if not summary_lines:
                errors.append("[NFR-04] Pytest produced empty output (could not verify passed count).")
            else:
                print(f"  [pytest] {summary_lines[-1]}")
                pm = re.search(r"(\d+)\s+passed", summary_lines[-1])
                if not pm:
                    errors.append(f"[NFR-04] Could not parse pytest passed count from: {summary_lines[-1]}")
                elif int(pm.group(1)) < 49:
                    errors.append(f"[NFR-04] Pytest passed count dropped unexpectedly: {pm.group(1)} < 49")
        # Verify pure-stdlib MCP server boots with zero numpy dependency
        mcp_check_code = (
            "import builtins, pathlib, sys; "
            "real_imp = builtins.__import__; "
            "builtins.__import__ = lambda n, *a, **k: (_ for _ in ()).throw(ModuleNotFoundError('No numpy')) "
            "if n == 'numpy' or n.startswith('numpy.') else real_imp(n, *a, **k); "
            f"sys.path.insert(0, r'{REPO_ROOT / 'etl' / 'src'}'); "
            "from drift_etl.mcp_server import DRiftMcpServer; "
            f"srv = DRiftMcpServer(data_dir=pathlib.Path(r'{REPO_ROOT / 'web' / 'public' / 'data'}')); "
            "assert len(srv.handle_request({'jsonrpc':'2.0','id':1,'method':'tools/list','params':{}})['result']['tools']) == 10"
        )
        mcp_res = subprocess.run(
            [py_cmd, "-c", mcp_check_code],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        if mcp_res.returncode != 0:
            errors.append(f"[MCP] Pure-stdlib zero-numpy MCP boot check failed:\n{mcp_res.stderr}")
    else:
        warnings.append("[NFR-04] etl/tests not populated yet.")

    web_pkg = REPO_ROOT / "web" / "package.json"
    if skip_web_tests:
        print("  [web] skipped (--skip-web-tests; verified in dedicated web CI job)")
    elif web_pkg.is_file():
        pkg = json.loads(web_pkg.read_text(encoding="utf-8"))
        if "test" in pkg.get("scripts", {}):
            # Enforce strict TypeScript typechecking before running Vitest
            tsc_res = subprocess.run(
                ["npx", "tsc", "--noEmit"],
                cwd=REPO_ROOT / "web",
                capture_output=True,
                text=True,
                shell=(sys.platform == "win32"),
                check=False,
            )
            if tsc_res.returncode != 0:
                errors.append(f"[NFR-04] TypeScript tsc --noEmit failed:\n{tsc_res.stdout}\n{tsc_res.stderr}")
            res = subprocess.run(
                ["npm", "test", "--", "--run", "--no-file-parallelism"],
                cwd=REPO_ROOT / "web",
                capture_output=True,
                text=True,
                shell=(sys.platform == "win32"),
                check=False,
            )
            if res.returncode != 0:
                errors.append(f"[NFR-04] Web tests failed:\n{res.stdout}\n{res.stderr}")
            else:
                clean_v = ANSI_ESCAPE_RE.sub("", res.stdout)
                v_lines = [ln.strip() for ln in clean_v.splitlines() if "Tests" in ln and "passed" in ln]
                if not v_lines:
                    errors.append("[NFR-04] Could not find Vitest summary line with passed test count.")
                else:
                    print(f"  [vitest] {v_lines[-1]}")
                    vm = re.search(r"(\d+)\s+passed", v_lines[-1])
                    if not vm:
                        errors.append(f"[NFR-04] Could not parse Vitest passed count from: {v_lines[-1]}")
                    elif int(vm.group(1)) < 153:
                        errors.append(f"[NFR-04] Vitest passed count dropped unexpectedly: {vm.group(1)} < 153")
    else:
        warnings.append("[NFR-04] web/ not scaffolded yet.")


def main() -> int:
    skip_web_tests = "--skip-web-tests" in sys.argv[1:]
    errors: list[str] = []
    warnings: list[str] = []

    check_required_files(errors)
    check_forbidden_grid_data(errors)
    check_git_tracked_forbidden(errors)
    check_aggregated_json_sanity(errors, warnings)
    check_zero_per_game_rows(errors)
    check_attributions(errors, warnings)
    check_tests(errors, warnings, skip_web_tests=skip_web_tests)

    print("=== d-Rift Compliance & Quality Gate ===")
    for w in warnings:
        print(f"WARN: {w}")
    if errors:
        for e in errors:
            print(f"FAIL: {e}")
        print(f"\nRESULT: FAILED ({len(errors)} error(s))")
        return 1

    print(f"\nRESULT: PASS (0 errors, {len(warnings)} warning(s))")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
