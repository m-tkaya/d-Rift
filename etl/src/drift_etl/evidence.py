"""
Aggregate evidence behind every clickable `k/n` in the app.

COMP-01: the public bundle ships no per-game rows. Each claim carries its count split
by map side and by patch period instead. A split is dropped when either part holds
1-2 games, so single matches cannot be read back out of it (or out of the remainder).
"""

from __future__ import annotations

from collections.abc import Collection, Iterable
from typing import Any, Callable

from .stats_utils import parse_patch_tuple

MIN_SPLIT_GAMES = 3


def recent_patches(games: Iterable[dict[str, Any]], count: int = 3) -> list[str]:
    """Latest `count` patches these games were played on, oldest first."""
    return sorted({g["patch"] for g in games if g.get("patch")}, key=parse_patch_tuple)[-count:]


def _partition(
    games: list[dict[str, Any]],
    is_hit: Callable[[dict[str, Any]], bool],
    in_first: Callable[[dict[str, Any]], bool],
) -> list[int]:
    """[first k, first n, rest k, rest n], or [] when a part is too small to show."""
    first = [g for g in games if in_first(g)]
    rest = [g for g in games if not in_first(g)]
    if any(0 < len(part) < MIN_SPLIT_GAMES for part in (first, rest)):
        return []
    return [sum(map(is_hit, first)), len(first), sum(map(is_hit, rest)), len(rest)]


def _splits(
    tid: str,
    games: list[dict[str, Any]],
    patches: Collection[str],
    is_hit: Callable[[dict[str, Any]], bool],
) -> dict[str, list[int]]:
    """`side` = [blue k, blue n, red k, red n]; `period` = [recent k, recent n, earlier k, earlier n]."""
    if not games:
        return {}
    parts = {
        "side": _partition(games, is_hit, lambda g: g["macro"][tid]["map_side"] == "blue"),
        "period": _partition(games, is_hit, lambda g: g["patch"] in patches),
    }
    return {key: val for key, val in parts.items() if val}


def win_splits(tid: str, games: list[dict[str, Any]], patches: Collection[str]) -> dict[str, Any]:
    """`{"splits": ...}` for a win record over `games`, or `{}` when nothing can be shown."""
    out = _splits(tid, games, patches, lambda g: bool(g["macro"][tid]["won"]))
    return {"splits": out} if out else {}


def rate_splits(
    tid: str, games: list[dict[str, Any]], hit_ids: Collection[str], patches: Collection[str]
) -> dict[str, Any]:
    """`{"splits": ...}` for "happened in k of n games", or `{}` when nothing can be shown."""
    hits = set(hit_ids)
    out = _splits(tid, games, patches, lambda g: g["game_id"] in hits)
    return {"splits": out} if out else {}
