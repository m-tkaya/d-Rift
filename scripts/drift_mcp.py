#!/usr/bin/env python3
"""
Thin stdio launcher for the read-only d-Rift MCP Server.

Configure in JetBrains PyCharm / WebStorm (`Settings -> Tools -> AI Assistant ->
Model Context Protocol (MCP)`), Junie, or any MCP client:
  Command: python
  Args:    ["scripts/drift_mcp.py"]
"""

from __future__ import annotations

import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ETL_SRC = REPO_ROOT / "etl" / "src"
if str(ETL_SRC) not in sys.path:
    sys.path.insert(0, str(ETL_SRC))

from drift_etl.mcp_server import DRiftMcpServer  # noqa: E402


def main() -> int:
    server = DRiftMcpServer(data_dir=REPO_ROOT / "web" / "public" / "data")
    return server.serve_stdio()


if __name__ == "__main__":
    raise SystemExit(main())
