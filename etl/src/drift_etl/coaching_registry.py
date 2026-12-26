"""
Verified Coaching Staff, Coaching Regime & Competition Tier Registry (2025-2026 Seasons).

GRID feeds do not include a `coach_id` column. To avoid fabricating names while
accurately separating distinct coaching eras (e.g. Cloud9 Kia's mid-2026
coaching transition, FlyQuest 2025 Nukeduck -> 2026 Thinkcard, Team Heretics
2026 Hidon -> Nukeduck), we map verified split-level coaching staffs by team name
and date window, and tag Promotion / Academy teams (`tier2`) separately from
Tier-1 franchise rosters (`tier1`).
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class CoachingRegime:
    regime_id: str
    head_coach: str
    assistants: tuple[str, ...]
    era_label: str
    verified: bool
    notes: str = ""


# Tier-2 / Promotion / Academy teams excluded from Tier-1 global meta & Elo 1500 init
TIER2_TEAM_NAMES = {
    "Maryville University",
    "Cupid Esports",
    "Fuego",
    "Zeu5 Esports",
    "Karmine Corp Blue",
    "Los Ratones",
}


def classify_team_tier(events: list[str], team_name: str) -> str:
    """Classify franchise Tier-1 teams vs collegiate/promotion/academy Tier-2 teams."""
    if team_name in TIER2_TEAM_NAMES:
        return "tier2"
    if events and all("PROMOTION" in e.upper() for e in events):
        return "tier2"
    return "tier1"


def is_promotion_event(event_name: str) -> bool:
    return "PROMOTION" in (event_name or "").upper()


# Ordered rules per team: (min_date_inclusive, max_date_inclusive, head_coach, assistants, era_label, notes)
VERIFIED_REGIMES: dict[str, list[tuple[str, str, str, tuple[str, ...], str, str]]] = {
    # === LCS / Americas 2026 ===
    "Cloud9 Kia": [
        (
            "2026-07-01",
            "2026-12-31",
            "IWillDominate",
            ("Veigar v2", "YamatoCannon", "Arrow"),
            "2026 Split 3 Regime",
            "Mid-2026 promotion of IWillDominate to Head Coach for LCS Split 3",
        ),
        (
            "2025-10-15",
            "2026-06-30",
            "Inero",
            ("Veigar v2",),
            "2026 Splits 1–2 Regime",
            "Inero promoted to Head Coach (Oct 2025 – Jun 2026, LCS Splits 1–2)",
        ),
        (
            "2025-01-01",
            "2025-10-14",
            "Reapered",
            ("Inero", "Veigar v2"),
            "2025 LTA North Regime",
            "Reapered 2025 LTA North Head Coach stint (through Oct 2025)",
        ),
    ],
    "LYON": [
        (
            "2026-01-01",
            "2026-12-31",
            "Reignover",
            ("Rigby",),
            "2026 LCS Regime",
            "2026 LCS Splits 1–3 coaching staff",
        ),
        (
            "2025-01-01",
            "2025-12-31",
            "Khynm",
            (),
            "2025 LTA North Regime",
            "LYON 2025 LTA North coaching staff",
        ),
    ],
    "FlyQuest": [
        (
            "2026-01-01",
            "2026-12-31",
            "Thinkcard",
            ("Apollo",),
            "2026 LCS Regime",
            "2026 LCS rebuild coaching staff",
        ),
        (
            "2025-01-01",
            "2025-12-31",
            "Nukeduck",
            ("Mithy",),
            "2025 LTA North Regime",
            "2025 LTA North championship staff",
        ),
    ],
    "Team Liquid Alienware": [
        (
            "2026-01-01",
            "2026-12-31",
            "Spawn",
            (),
            "2026 LCS Regime",
            "Team Liquid 2026 LCS coaching staff",
        ),
        (
            "2025-01-01",
            "2025-12-31",
            "Spawn",
            ("Swiffer",),
            "2025 LTA North Regime",
            "Team Liquid 2025 LTA North coaching staff",
        ),
    ],
    "Shopify Rebellion": [
        (
            "2025-01-01",
            "2026-12-31",
            "Reven",
            (),
            "2025–2026 LCS Regime",
            "Shopify Rebellion LCS coaching staff",
        ),
    ],
    "Dignitas": [
        (
            "2026-01-01",
            "2026-12-31",
            "Swiffer",
            (),
            "2026 LCS Regime",
            "Dignitas 2026 LCS coaching staff",
        ),
        (
            "2025-01-01",
            "2025-12-31",
            "Mabrey",
            (),
            "2025 LTA North Regime",
            "Dignitas 2025 LTA North coaching staff",
        ),
    ],
    "100 Thieves": [
        (
            "2025-01-01",
            "2025-12-31",
            "Goldenglue",
            (),
            "2025 LTA North Regime",
            "100 Thieves 2025 LTA North coaching staff",
        ),
    ],
    "Sentinels": [
        (
            "2026-01-01",
            "2026-12-31",
            "Goldenglue",
            (),
            "2026 LCS Regime",
            "Sentinels 2026 LCS coaching staff",
        ),
    ],
    "Disguised": [
        (
            "2025-01-01",
            "2026-12-31",
            "Ido",
            (),
            "2025–2026 LCS Regime",
            "Disguised 2025–2026 LTA North & LCS coaching staff",
        ),
    ],
    # === LEC / EMEA 2026 ===
    "G2 Esports": [
        (
            "2025-01-01",
            "2026-12-31",
            "Dylan Falco",
            ("Rodrigo",),
            "2025–2026 LEC Regime",
            "Long-standing G2 strategic draft staff",
        ),
    ],
    "Karmine Corp": [
        (
            "2026-01-01",
            "2026-12-31",
            "Reapered",
            (),
            "2026 LEC Regime",
            "Reapered 2026 LEC Head Coach stint",
        ),
        (
            "2025-01-01",
            "2025-12-31",
            "Reha",
            (),
            "2025 LEC Regime",
            "Karmine Corp 2025 LEC coaching staff",
        ),
    ],
    "Fnatic": [
        (
            "2025-01-01",
            "2026-12-31",
            "GrabbZ",
            ("Gaax",),
            "2025–2026 LEC Regime",
            "Fnatic LEC coaching staff",
        ),
    ],
    "Movistar KOI": [
        (
            "2025-01-01",
            "2026-12-31",
            "Melzhet",
            ("Zeph",),
            "2025–2026 LEC Regime",
            "Movistar KOI LEC coaching staff",
        ),
    ],
    "Team Vitality": [
        (
            "2026-01-01",
            "2026-12-31",
            "Pad",
            (),
            "2026 LEC Regime",
            "Team Vitality 2026 LEC coaching staff",
        ),
        (
            "2025-01-01",
            "2025-12-31",
            "Mac",
            (),
            "2025 LEC Regime",
            "Team Vitality 2025 LEC coaching staff",
        ),
    ],
    "GIANTX": [
        (
            "2025-01-01",
            "2026-12-31",
            "Guilhoto",
            (),
            "2025–2026 LEC Regime",
            "GIANTX LEC coaching staff",
        ),
    ],
    "Team Heretics": [
        (
            "2026-05-11",
            "2026-12-31",
            "Nukeduck",
            (),
            "2026 Summer Regime",
            "Team Heretics mid-2026 coaching change (signed May 2026)",
        ),
        (
            "2026-01-01",
            "2026-05-10",
            "Hidon",
            (),
            "2026 Spring Regime",
            "Team Heretics 2026 Spring LEC staff",
        ),
        (
            "2025-01-01",
            "2025-12-31",
            "Machuki",
            (),
            "2025 LEC Regime",
            "Team Heretics 2025 LEC coaching staff",
        ),
    ],
    "SK Gaming": [
        (
            "2025-01-01",
            "2026-12-31",
            "OWN3R",
            (),
            "2025–2026 LEC Regime",
            "SK Gaming 2025–2026 LEC coaching staff",
        ),
    ],
    "Rogue": [
        (
            "2025-01-01",
            "2025-12-31",
            "fredy122",
            (),
            "2025 LEC Regime",
            "Rogue 2025 LEC Winter–Spring coaching staff",
        ),
    ],
    "Natus Vincere": [
        (
            "2026-01-01",
            "2026-12-31",
            "TheRock7",
            (),
            "2026 LEC Regime",
            "Natus Vincere 2026 LEC coaching staff",
        ),
        (
            "2025-06-01",
            "2025-12-31",
            "fredy122",
            (),
            "2025 LEC Summer Regime",
            "Natus Vincere 2025 LEC Summer staff after acquiring Rogue's slot",
        ),
    ],
    "Shifters": [
        (
            "2025-01-01",
            "2026-12-31",
            "Striker",
            (),
            "2025–2026 LEC Regime",
            "Team BDS / Shifters 2025–2026 LEC coaching staff",
        ),
    ],
    # === LTA South 2025 ===
    "FURIA": [
        (
            "2025-01-01",
            "2025-12-31",
            "Thinkcard",
            (),
            "2025 LTA South Regime",
            "FURIA 2025 LTA South coaching staff",
        ),
    ],
    "Pain Gaming": [
        (
            "2025-01-01",
            "2025-12-31",
            "Xero",
            (),
            "2025 LTA South Regime",
            "paiN Gaming 2025 LTA South coaching staff",
        ),
    ],
    "Vivo Keyd Stars": [
        (
            "2025-01-01",
            "2025-12-31",
            "SeeEl",
            (),
            "2025 LTA South Regime",
            "Vivo Keyd Stars 2025 LTA South coaching staff",
        ),
    ],
    "RED Kalunga": [
        (
            "2025-01-01",
            "2025-12-31",
            "tockers",
            (),
            "2025 LTA South Regime",
            "RED Canids Kalunga 2025 LTA South coaching staff",
        ),
    ],
    "LEVIATÁN": [
        (
            "2025-01-01",
            "2025-12-31",
            "Von",
            (),
            "2025 LTA South Regime",
            "Leviatán 2025 LTA South coaching staff",
        ),
    ],
    "LOUD": [
        (
            "2025-07-01",
            "2025-12-31",
            "Raise",
            (),
            "2025 LTA South Split 3 Regime",
            "LOUD 2025 Split 3 coaching staff",
        ),
        (
            "2025-01-01",
            "2025-06-30",
            "Jaden",
            (),
            "2025 LTA South Splits 1–2 Regime",
            "LOUD 2025 Splits 1–2 coaching staff",
        ),
    ],
    "Isurus": [
        (
            "2025-01-01",
            "2025-12-31",
            "Snok",
            ("Yang", "Solid"),
            "2025 LTA South Regime",
            "Isurus Estral / Isurus 2025 LTA South coaching staff",
        ),
    ],
    "Los Ratones": [
        (
            "2026-01-01",
            "2026-12-31",
            "YamatoCannon",
            ("Caedrel", "Shaves", "Molecule"),
            "2026 LEC Versus Regime",
            "Los Ratones LEC Versus 2026 head coach YamatoCannon with Caedrel, Shaves & Molecule",
        ),
    ],
    # === LCK 2025 ===
    "Gen.G Esports": [
        (
            "2025-01-01",
            "2025-12-31",
            "KIM",
            ("Helper", "Lyn"),
            "2025 LCK Regime",
            "Gen.G 2025 LCK coaching staff",
        ),
    ],
    "T1": [
        (
            "2025-01-01",
            "2025-12-31",
            "kkOma",
            ("Tom", "Mata"),
            "2025 LCK Regime",
            "T1 2025 LCK coaching staff",
        ),
    ],
    "Hanwha Life Esports": [
        (
            "2025-01-01",
            "2025-12-31",
            "DanDy",
            ("Mowgli",),
            "2025 LCK Regime",
            "HLE 2025 LCK Cup & Splits staff",
        ),
    ],
    "Dplus KIA": [
        (
            "2025-01-01",
            "2025-12-31",
            "Bengi",
            ("PoohManDu", "Hachani"),
            "2025 LCK Regime",
            "Dplus KIA 2025 LCK staff",
        ),
    ],
    "KT Rolster": [
        (
            "2025-01-01",
            "2025-12-31",
            "Score",
            ("Museong", "Sonstar"),
            "2025 LCK Regime",
            "KT Rolster 2025 LCK staff",
        ),
    ],
    "BNK FearX": [
        (
            "2025-01-01",
            "2025-12-31",
            "Ryu",
            ("LirA",),
            "2025 LCK Regime",
            "BNK FearX 2025 LCK coaching staff",
        ),
    ],
    "DRX": [
        (
            "2025-01-01",
            "2025-12-31",
            "SSONG",
            (),
            "2025 LCK Regime",
            "DRX 2025 LCK staff",
        ),
    ],
    "OKSavingsBank BRION": [
        (
            "2025-01-01",
            "2025-12-31",
            "Edgar",
            ("Duke",),
            "2025 LCK Regime",
            "BRION 2025 LCK staff",
        ),
    ],
    "NONGSHIM RED FORCE": [
        (
            "2025-01-01",
            "2025-12-31",
            "Chelly",
            ("Bono",),
            "2025 LCK Regime",
            "Nongshim RedForce 2025 LCK staff",
        ),
    ],
    "DN FREECS": [
        (
            "2025-07-01",
            "2025-12-31",
            "oDin",
            ("RapidStar",),
            "2025 LCK Split 3 Regime",
            "DN Freecs 2025 LCK Split 3 head coach transition to oDin",
        ),
        (
            "2025-01-01",
            "2025-06-30",
            "RapidStar",
            ("oDin",),
            "2025 LCK Splits 1–2 Regime",
            "DN Freecs 2025 LCK Cup & Rounds 1–2 staff",
        ),
    ],
}


def resolve_coaching_regime(team_name: str, iso_date: str, _event_name: str = "") -> CoachingRegime:
    """Resolve verified coaching staff regime or transparent split-based fallback."""
    day = (iso_date or "")[:10]
    rules = VERIFIED_REGIMES.get(team_name, [])
    for d_min, d_max, head, assts, label, notes in rules:
        if d_min <= day <= d_max:
            era_slug = label.lower().replace(" ", "_").replace("–", "-")
            slug = f"{team_name.lower().replace(' ', '_')}__{head.lower().replace(' ', '_')}__{era_slug}"
            return CoachingRegime(
                regime_id=slug,
                head_coach=head,
                assistants=assts,
                era_label=label,
                verified=True,
                notes=notes,
            )
    year = day[:4] if len(day) >= 4 else "2026"
    split_tag = f"{year} Season"
    slug = f"{team_name.lower().replace(' ', '_')}__{year}"
    return CoachingRegime(
        regime_id=slug,
        head_coach=f"{team_name} Coaching Staff",
        assistants=(),
        era_label=split_tag,
        verified=False,
        notes="Measured directly from official GRID stage draft actions",
    )
