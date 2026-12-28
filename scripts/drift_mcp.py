#!/usr/bin/env python3
"""
Thin stdio launcher for the read-only d-Rift MCP Server.

Configure in JetBrains PyCharm / WebStorm (`Settings -> Tools -> AI Assistant ->
Model Context Protocol (MCP)`), Junie, or any MCP client:
  Command: python
  Args:    ["scripts/drift_mcp.py"]
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ETL_SRC = REPO_ROOT / "etl" / "src"
if str(ETL_SRC) not in sys.path:
    sys.path.insert(0, str(ETL_SRC))

from drift_etl.mcp_server import DRiftMcpServer  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    env_dir = os.environ.get("DRIFT_DATA_DIR")
    data_dir = Path(env_dir).expanduser().resolve() if env_dir else (REPO_ROOT / "web" / "public" / "data")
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
