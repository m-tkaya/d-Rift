"""
Tactical Champion Ontology & Counter-Protection Setup Tell Knowledge Base.

Covers all 173 legal Riot Patch 16.24.1 League of Legends champions (all 156 pro-seen
champions in the 2025-2026 GRID dataset plus the 17 zero-pro-pick Patch 16.24.1 champions
so Scrim Intel, Live Draft, and Bo5 Coach Packs support the complete LoL roster).
Empirical role probabilities, win rates, synergies, and counters are calibrated
from actual GRID feeds and blended with these structural tactical traits.
"""

from __future__ import annotations

from dataclasses import dataclass

ROLES = ("top", "jungle", "mid", "bot", "support")


@dataclass(frozen=True)
class ChampTrait:
    damage: str  # "AD", "AP", "MIX", "TANK", "UTIL"
    engage: int  # 0..3
    frontline: int  # 0..3 (3 = true primary tank/frontline, 2 = bruiser/juggernaut/warden, 1 = diver/skirmisher, 0 = squishy)
    peel: int  # 0..3
    range_poke: int  # 0..3
    early_prio: int  # 0..3
    scaling: int  # 1..3
    waveclear: int  # 0..3 (true minion waveclear — separate from range_poke; e.g. Ezreal=1, Sivir/Ryze/Azir=3)
    tank_shred: int  # 0..3 (sustained DPS / %HP / True Damage anti-tank capability; e.g. Vayne/Gwen/Kog=3, Jhin/Ahri=1)
    lockdown_cc: int  # 0..3 (reliable / point-and-click CC anti-mobility lockdown; e.g. Vi/Maokai/Liss/Poppy/Naut=3)
    sidelane: int  # 0..3 (1-3-1 splitpush / side-lane dueling threat; e.g. Fiora/Jax/Camille/Gwen/Ambessa=3)
    archetype: str  # "dive", "front_to_back", "poke_siege", "split_131", "pick_catch", "skirmish"
    prior_roles: tuple[str, ...]
    dd_key: str  # Riot Data Dragon 16.24.1 image key

    @property
    def is_tank(self) -> bool:
        return self.damage == "TANK" or self.frontline >= 3

    @property
    def power_window(self) -> str:
        if self.early_prio >= 3 and self.scaling <= 1:
            return "early"
        if self.scaling >= 3 and self.early_prio <= 1:
            return "late"
        return "mid"


# Compact tactical definitions:
# (damage, engage, front, peel, range, prio, scale, waveclear, tank_shred, lockdown_cc, sidelane, arch, roles, dd_key)
_RAW_TRAITS: dict[
    str,
    tuple[str, int, int, int, int, int, int, int, int, int, int, str, tuple[str, ...], str],
] = {
    "Aatrox": ("AD", 2, 2, 1, 1, 2, 2, 2, 2, 1, 2, "skirmish", ("top", "jungle"), "Aatrox"),
    "Ahri": ("AP", 2, 0, 1, 2, 2, 2, 3, 1, 2, 1, "pick_catch", ("mid",), "Ahri"),
    "Akali": ("AP", 2, 0, 0, 0, 1, 2, 1, 1, 0, 2, "dive", ("mid", "top"), "Akali"),
    "Akshan": ("AD", 0, 0, 0, 2, 3, 2, 2, 2, 0, 2, "skirmish", ("mid", "top"), "Akshan"),
    "Alistar": ("TANK", 3, 3, 2, 0, 1, 2, 0, 0, 3, 0, "dive", ("support",), "Alistar"),
    "Ambessa": ("AD", 3, 1, 0, 1, 2, 3, 2, 2, 1, 3, "dive", ("top", "jungle", "mid"), "Ambessa"),
    "Amumu": ("TANK", 3, 3, 1, 0, 1, 2, 1, 2, 3, 0, "front_to_back", ("jungle", "support"), "Amumu"),
    "Anivia": ("AP", 1, 0, 3, 2, 2, 3, 3, 2, 2, 0, "front_to_back", ("mid", "top"), "Anivia"),
    "Annie": ("AP", 3, 0, 1, 2, 2, 2, 2, 0, 3, 0, "pick_catch", ("mid", "support"), "Annie"),
    "Aphelios": ("AD", 1, 0, 0, 2, 1, 3, 2, 3, 1, 0, "front_to_back", ("bot",), "Aphelios"),
    "Ashe": ("AD", 3, 0, 2, 3, 3, 2, 2, 1, 2, 0, "pick_catch", ("bot", "support"), "Ashe"),
    "Aurelion Sol": ("AP", 2, 0, 1, 2, 0, 3, 3, 3, 1, 1, "front_to_back", ("mid",), "AurelionSol"),
    "Aurora": ("AP", 2, 0, 1, 2, 3, 2, 3, 2, 1, 2, "dive", ("mid", "top"), "Aurora"),
    "Azir": ("AP", 2, 0, 2, 3, 2, 3, 3, 3, 1, 2, "front_to_back", ("mid",), "Azir"),
    "Bard": ("UTIL", 2, 0, 2, 2, 2, 2, 0, 0, 2, 0, "pick_catch", ("support",), "Bard"),
    "Bel'Veth": ("AD", 2, 1, 0, 0, 2, 3, 2, 3, 2, 2, "skirmish", ("jungle",), "Belveth"),
    "Blitzcrank": ("TANK", 3, 2, 1, 0, 2, 1, 0, 0, 3, 0, "pick_catch", ("support",), "Blitzcrank"),
    "Brand": ("AP", 1, 0, 1, 2, 2, 2, 3, 3, 1, 0, "poke_siege", ("jungle", "support", "mid"), "Brand"),
    "Braum": ("TANK", 1, 3, 3, 0, 1, 2, 0, 0, 3, 0, "front_to_back", ("support",), "Braum"),
    "Briar": ("AD", 3, 1, 0, 0, 2, 2, 1, 2, 2, 1, "dive", ("jungle",), "Briar"),
    "Caitlyn": ("AD", 0, 0, 1, 3, 3, 2, 2, 2, 1, 0, "poke_siege", ("bot",), "Caitlyn"),
    "Camille": ("AD", 3, 1, 0, 0, 2, 3, 1, 3, 2, 3, "split_131", ("top", "support"), "Camille"),
    "Cassiopeia": ("AP", 1, 0, 3, 2, 2, 3, 3, 3, 3, 2, "front_to_back", ("mid", "top"), "Cassiopeia"),
    "Cho'Gath": ("TANK", 1, 3, 2, 1, 1, 3, 2, 2, 2, 2, "front_to_back", ("top", "mid"), "Chogath"),
    "Corki": ("AD", 0, 0, 0, 3, 3, 2, 3, 2, 0, 1, "poke_siege", ("bot", "mid"), "Corki"),
    "Darius": ("AD", 1, 2, 1, 0, 3, 2, 2, 3, 1, 2, "skirmish", ("top",), "Darius"),
    "Diana": ("AP", 3, 1, 0, 1, 2, 2, 2, 1, 2, 2, "dive", ("jungle", "mid"), "Diana"),
    "Dr. Mundo": ("TANK", 0, 3, 0, 1, 1, 3, 2, 1, 0, 2, "front_to_back", ("jungle", "top"), "DrMundo"),
    "Draven": ("AD", 0, 0, 0, 2, 3, 1, 1, 2, 0, 0, "skirmish", ("bot",), "Draven"),
    "Ekko": ("AP", 2, 0, 0, 1, 2, 3, 2, 1, 1, 2, "dive", ("mid", "jungle"), "Ekko"),
    "Elise": ("AP", 2, 0, 0, 1, 3, 1, 0, 1, 2, 0, "pick_catch", ("support", "jungle"), "Elise"),
    "Evelynn": ("AP", 2, 0, 0, 0, 1, 3, 1, 2, 1, 0, "pick_catch", ("jungle",), "Evelynn"),
    "Ezreal": ("AD", 0, 0, 0, 3, 2, 2, 1, 1, 0, 0, "poke_siege", ("bot",), "Ezreal"),
    "Fiddlesticks": ("AP", 3, 0, 1, 1, 1, 3, 2, 2, 3, 0, "dive", ("jungle", "support"), "Fiddlesticks"),
    "Fiora": ("AD", 0, 1, 0, 0, 2, 3, 1, 3, 0, 3, "split_131", ("top",), "Fiora"),
    "Fizz": ("AP", 2, 0, 0, 0, 1, 2, 2, 0, 1, 2, "dive", ("mid",), "Fizz"),
    "Galio": ("AP", 2, 3, 3, 1, 2, 2, 2, 1, 3, 1, "dive", ("mid", "support", "top"), "Galio"),
    "Gangplank": ("AD", 1, 1, 1, 3, 2, 3, 3, 2, 0, 2, "poke_siege", ("top",), "Gangplank"),
    "Garen": ("AD", 0, 2, 0, 0, 2, 2, 2, 2, 1, 3, "split_131", ("top", "mid"), "Garen"),
    "Gnar": ("AD", 2, 2, 1, 2, 2, 2, 2, 2, 2, 3, "split_131", ("top",), "Gnar"),
    "Gragas": ("AP", 2, 3, 3, 2, 2, 2, 2, 1, 2, 2, "front_to_back", ("top", "jungle", "mid", "support"), "Gragas"),
    "Graves": ("AD", 0, 1, 0, 1, 2, 3, 2, 2, 0, 1, "skirmish", ("jungle", "top"), "Graves"),
    "Gwen": ("AP", 0, 1, 1, 0, 1, 3, 2, 3, 0, 3, "split_131", ("top", "jungle"), "Gwen"),
    "Hecarim": ("AD", 3, 1, 0, 0, 2, 2, 2, 1, 2, 1, "dive", ("jungle",), "Hecarim"),
    "Heimerdinger": ("AP", 0, 0, 2, 3, 3, 2, 3, 2, 1, 1, "poke_siege", ("support", "top", "mid"), "Heimerdinger"),
    "Hwei": ("AP", 1, 0, 2, 3, 2, 2, 3, 1, 1, 0, "poke_siege", ("mid", "bot", "support"), "Hwei"),
    "Illaoi": ("AD", 0, 2, 1, 1, 2, 2, 2, 2, 0, 3, "split_131", ("top",), "Illaoi"),
    "Irelia": ("AD", 2, 1, 0, 0, 3, 2, 2, 2, 1, 3, "dive", ("mid", "top"), "Irelia"),
    "Ivern": ("UTIL", 1, 0, 3, 1, 2, 3, 1, 0, 2, 0, "front_to_back", ("jungle",), "Ivern"),
    "Janna": ("UTIL", 0, 0, 3, 1, 2, 3, 1, 0, 2, 0, "front_to_back", ("support",), "Janna"),
    "Jarvan IV": ("AD", 3, 2, 1, 0, 3, 1, 1, 1, 2, 1, "dive", ("jungle",), "JarvanIV"),
    "Jax": ("MIX", 2, 1, 0, 0, 2, 3, 1, 2, 2, 3, "split_131", ("top", "jungle"), "Jax"),
    "Jayce": ("AD", 0, 0, 1, 3, 3, 2, 2, 1, 0, 2, "poke_siege", ("top", "mid"), "Jayce"),
    "Jhin": ("AD", 2, 0, 1, 3, 2, 2, 1, 1, 1, 0, "pick_catch", ("bot",), "Jhin"),
    "Jinx": ("AD", 0, 0, 1, 3, 1, 3, 3, 3, 1, 0, "front_to_back", ("bot",), "Jinx"),
    "K'Sante": ("TANK", 2, 3, 3, 0, 2, 3, 2, 2, 2, 3, "front_to_back", ("top", "mid"), "KSante"),
    "Kai'Sa": ("MIX", 2, 0, 0, 1, 1, 3, 2, 3, 0, 1, "dive", ("bot",), "Kaisa"),
    "Kalista": ("AD", 2, 0, 2, 1, 3, 1, 1, 2, 1, 0, "skirmish", ("bot",), "Kalista"),
    "Karma": ("UTIL", 1, 0, 3, 3, 3, 1, 2, 0, 1, 0, "poke_siege", ("support", "mid", "top"), "Karma"),
    "Karthus": ("AP", 0, 0, 0, 2, 2, 3, 3, 2, 0, 0, "poke_siege", ("jungle", "bot"), "Karthus"),
    "Kassadin": ("AP", 2, 0, 0, 0, 0, 3, 1, 1, 0, 2, "dive", ("mid",), "Kassadin"),
    "Katarina": ("AP", 2, 0, 0, 0, 1, 2, 2, 1, 0, 1, "dive", ("mid",), "Katarina"),
    "Kayle": ("AP", 0, 0, 2, 2, 0, 3, 2, 3, 0, 3, "front_to_back", ("top", "mid"), "Kayle"),
    "Kayn": ("AD", 2, 1, 0, 1, 1, 2, 2, 2, 1, 1, "skirmish", ("jungle",), "Kayn"),
    "Kennen": ("AP", 3, 0, 0, 2, 3, 2, 2, 1, 2, 2, "dive", ("top", "mid"), "Kennen"),
    "Kha'Zix": ("AD", 1, 0, 0, 1, 2, 2, 1, 1, 0, 1, "pick_catch", ("jungle",), "Khazix"),
    "Kindred": ("AD", 0, 0, 2, 2, 3, 3, 1, 3, 0, 1, "skirmish", ("jungle",), "Kindred"),
    "Kled": ("AD", 3, 1, 0, 0, 3, 1, 1, 1, 1, 2, "dive", ("top",), "Kled"),
    "Kog'Maw": ("MIX", 0, 0, 0, 3, 1, 3, 1, 3, 0, 0, "front_to_back", ("bot",), "KogMaw"),
    "LeBlanc": ("AP", 2, 0, 0, 2, 3, 1, 1, 0, 1, 2, "pick_catch", ("mid",), "Leblanc"),
    "Lee Sin": ("AD", 2, 1, 2, 0, 3, 1, 1, 0, 1, 1, "skirmish", ("jungle",), "LeeSin"),
    "Leona": ("TANK", 3, 3, 2, 0, 2, 2, 0, 0, 3, 0, "dive", ("support",), "Leona"),
    "Lillia": ("AP", 2, 0, 0, 1, 2, 3, 2, 3, 2, 1, "skirmish", ("jungle",), "Lillia"),
    "Lissandra": ("AP", 3, 0, 2, 1, 2, 2, 3, 1, 3, 1, "pick_catch", ("mid",), "Lissandra"),
    "Locke": ("AP", 2, 0, 0, 1, 2, 2, 2, 1, 1, 1, "dive", ("mid",), "Locke"),
    "Lucian": ("AD", 1, 0, 0, 1, 3, 1, 1, 1, 0, 0, "skirmish", ("bot", "mid"), "Lucian"),
    "Lulu": ("UTIL", 0, 0, 3, 1, 2, 3, 0, 0, 2, 0, "front_to_back", ("support",), "Lulu"),
    "Lux": ("AP", 1, 0, 2, 3, 3, 2, 3, 0, 2, 0, "poke_siege", ("support", "mid"), "Lux"),
    "Malphite": ("TANK", 3, 3, 1, 0, 1, 2, 1, 0, 3, 1, "dive", ("top", "jungle"), "Malphite"),
    "Malzahar": ("AP", 2, 0, 2, 2, 2, 2, 3, 2, 3, 1, "pick_catch", ("mid",), "Malzahar"),
    "Maokai": ("TANK", 3, 3, 2, 1, 2, 2, 1, 1, 3, 0, "pick_catch", ("jungle", "support", "top"), "Maokai"),
    "Master Yi": ("AD", 1, 0, 0, 0, 1, 3, 1, 3, 0, 2, "skirmish", ("jungle",), "MasterYi"),
    "Mel": ("AP", 1, 0, 2, 3, 2, 2, 3, 1, 1, 0, "poke_siege", ("mid", "bot", "support"), "Mel"),
    "Milio": ("UTIL", 0, 0, 3, 2, 2, 3, 0, 0, 1, 0, "front_to_back", ("support",), "Milio"),
    "Miss Fortune": ("AD", 1, 0, 0, 2, 3, 2, 2, 1, 0, 0, "dive", ("bot",), "MissFortune"),
    "Mordekaiser": ("AP", 1, 2, 1, 0, 2, 2, 2, 3, 1, 2, "front_to_back", ("top", "jungle"), "Mordekaiser"),
    "Morgana": ("AP", 1, 0, 3, 2, 2, 2, 3, 1, 3, 0, "pick_catch", ("mid", "support", "jungle"), "Morgana"),
    "Naafiri": ("AD", 2, 1, 0, 1, 2, 2, 2, 1, 0, 2, "dive", ("jungle", "mid"), "Naafiri"),
    "Nami": ("UTIL", 2, 0, 3, 2, 3, 2, 1, 0, 2, 0, "skirmish", ("support",), "Nami"),
    "Nasus": ("AD", 0, 2, 1, 0, 0, 3, 2, 2, 1, 3, "split_131", ("top", "mid"), "Nasus"),
    "Nautilus": ("TANK", 3, 3, 2, 0, 2, 2, 1, 0, 3, 0, "dive", ("support", "jungle"), "Nautilus"),
    "Neeko": ("AP", 3, 0, 1, 2, 3, 2, 3, 1, 2, 0, "dive", ("support", "mid"), "Neeko"),
    "Nidalee": ("AP", 0, 0, 1, 3, 3, 1, 1, 0, 0, 1, "poke_siege", ("jungle", "top"), "Nidalee"),
    "Nilah": ("AD", 2, 1, 1, 0, 1, 3, 1, 2, 1, 1, "dive", ("bot",), "Nilah"),
    "Nocturne": ("AD", 3, 1, 0, 0, 2, 2, 2, 1, 2, 1, "dive", ("jungle",), "Nocturne"),
    "Nunu & Willump": ("TANK", 2, 3, 1, 0, 3, 2, 1, 0, 2, 0, "skirmish", ("jungle",), "Nunu"),
    "Olaf": ("AD", 1, 2, 0, 1, 3, 2, 2, 2, 0, 2, "skirmish", ("top", "jungle"), "Olaf"),
    "Orianna": ("AP", 2, 0, 2, 2, 2, 3, 3, 1, 2, 0, "front_to_back", ("mid",), "Orianna"),
    "Ornn": ("TANK", 3, 3, 2, 1, 1, 3, 2, 2, 2, 1, "front_to_back", ("top",), "Ornn"),
    "Pantheon": ("AD", 3, 1, 1, 0, 3, 1, 1, 1, 3, 1, "pick_catch", ("jungle", "support", "top", "mid"), "Pantheon"),
    "Poppy": ("TANK", 2, 3, 3, 0, 2, 2, 1, 1, 3, 1, "front_to_back", ("support", "jungle", "top"), "Poppy"),
    "Pyke": ("AD", 2, 0, 0, 1, 3, 1, 0, 0, 2, 0, "pick_catch", ("support",), "Pyke"),
    "Qiyana": ("AD", 3, 0, 0, 0, 2, 2, 2, 0, 2, 1, "dive", ("jungle", "mid"), "Qiyana"),
    "Quinn": ("AD", 1, 0, 1, 2, 3, 2, 2, 2, 0, 3, "split_131", ("top",), "Quinn"),
    "Rakan": ("TANK", 3, 1, 2, 0, 2, 2, 0, 0, 2, 0, "dive", ("support",), "Rakan"),
    "Rammus": ("TANK", 3, 3, 1, 0, 1, 2, 1, 0, 3, 0, "dive", ("jungle",), "Rammus"),
    "Rek'Sai": ("AD", 2, 1, 0, 0, 3, 1, 1, 1, 2, 1, "skirmish", ("top", "jungle"), "RekSai"),
    "Rell": ("TANK", 3, 3, 2, 0, 2, 2, 1, 0, 3, 0, "dive", ("support", "jungle"), "Rell"),
    "Renata Glasc": ("UTIL", 1, 0, 3, 1, 2, 3, 1, 0, 2, 0, "front_to_back", ("support",), "Renata"),
    "Renekton": ("AD", 2, 2, 0, 0, 3, 1, 2, 1, 3, 2, "skirmish", ("top",), "Renekton"),
    "Rengar": ("AD", 2, 1, 0, 0, 2, 2, 1, 1, 1, 2, "pick_catch", ("jungle", "top"), "Rengar"),
    "Riven": ("AD", 2, 1, 0, 0, 3, 2, 2, 2, 1, 3, "skirmish", ("top",), "Riven"),
    "Rumble": ("AP", 2, 1, 0, 2, 3, 2, 3, 2, 0, 2, "dive", ("top", "support"), "Rumble"),
    "Ryze": ("AP", 2, 0, 1, 1, 2, 3, 3, 2, 2, 3, "split_131", ("mid", "top"), "Ryze"),
    "Samira": ("AD", 2, 0, 0, 1, 2, 2, 1, 2, 0, 0, "dive", ("bot",), "Samira"),
    "Sejuani": ("TANK", 3, 3, 2, 0, 2, 2, 1, 1, 3, 0, "front_to_back", ("jungle",), "Sejuani"),
    "Senna": ("AD", 1, 0, 2, 3, 2, 3, 1, 2, 1, 0, "poke_siege", ("bot", "support"), "Senna"),
    "Seraphine": ("UTIL", 2, 0, 3, 3, 2, 3, 3, 0, 2, 0, "front_to_back", ("support", "bot", "mid"), "Seraphine"),
    "Sett": ("AD", 2, 2, 1, 0, 3, 2, 2, 3, 2, 2, "front_to_back", ("top", "support"), "Sett"),
    "Shaco": ("AD", 1, 0, 1, 0, 3, 1, 1, 1, 1, 1, "pick_catch", ("jungle", "support"), "Shaco"),
    "Shen": ("TANK", 2, 3, 3, 0, 2, 2, 0, 1, 2, 2, "split_131", ("top", "support", "jungle"), "Shen"),
    "Shyvana": ("MIX", 1, 1, 0, 2, 1, 3, 2, 2, 0, 1, "poke_siege", ("jungle",), "Shyvana"),
    "Singed": ("AP", 2, 1, 1, 0, 2, 2, 3, 2, 2, 2, "skirmish", ("top", "support"), "Singed"),
    "Sion": ("TANK", 2, 3, 2, 1, 1, 3, 2, 1, 2, 2, "front_to_back", ("top",), "Sion"),
    "Sivir": ("AD", 1, 0, 1, 2, 2, 3, 3, 3, 0, 0, "front_to_back", ("bot",), "Sivir"),
    "Skarner": ("TANK", 3, 3, 2, 0, 2, 2, 1, 1, 3, 1, "front_to_back", ("jungle", "top"), "Skarner"),
    "Smolder": ("AD", 0, 0, 0, 3, 1, 3, 3, 3, 0, 1, "front_to_back", ("bot", "mid", "top"), "Smolder"),
    "Sona": ("UTIL", 2, 0, 3, 1, 1, 3, 0, 0, 2, 0, "front_to_back", ("support",), "Sona"),
    "Soraka": ("UTIL", 0, 0, 3, 1, 2, 3, 1, 0, 1, 0, "front_to_back", ("support",), "Soraka"),
    "Swain": ("AP", 1, 2, 1, 2, 2, 2, 2, 2, 2, 1, "front_to_back", ("mid", "top", "support", "bot"), "Swain"),
    "Sylas": ("AP", 2, 1, 0, 0, 2, 3, 1, 1, 1, 2, "dive", ("mid", "jungle", "top"), "Sylas"),
    "Syndra": ("AP", 2, 0, 2, 3, 2, 2, 3, 1, 2, 0, "pick_catch", ("mid",), "Syndra"),
    "Tahm Kench": ("TANK", 1, 3, 3, 0, 2, 2, 1, 1, 3, 1, "front_to_back", ("support", "top"), "TahmKench"),
    "Taliyah": ("AP", 2, 0, 3, 2, 3, 2, 3, 2, 3, 1, "pick_catch", ("mid", "jungle"), "Taliyah"),
    "Talon": ("AD", 1, 0, 0, 0, 2, 1, 2, 0, 0, 2, "dive", ("jungle", "mid"), "Talon"),
    "Taric": ("TANK", 1, 2, 3, 0, 1, 2, 0, 0, 3, 0, "front_to_back", ("support",), "Taric"),
    "Teemo": ("AP", 0, 0, 1, 2, 3, 2, 2, 2, 0, 2, "poke_siege", ("top", "support"), "Teemo"),
    "Thresh": ("TANK", 2, 2, 3, 1, 2, 2, 0, 0, 3, 0, "pick_catch", ("support",), "Thresh"),
    "Tristana": ("AD", 1, 0, 1, 2, 2, 3, 3, 3, 0, 2, "split_131", ("mid", "bot"), "Tristana"),
    "Trundle": ("AD", 1, 2, 2, 0, 3, 2, 1, 3, 1, 3, "front_to_back", ("jungle", "top"), "Trundle"),
    "Tryndamere": ("AD", 0, 1, 0, 0, 2, 3, 2, 2, 0, 3, "split_131", ("top", "mid"), "Tryndamere"),
    "Twisted Fate": ("MIX", 2, 0, 1, 2, 3, 2, 3, 1, 3, 3, "split_131", ("mid", "top", "bot"), "TwistedFate"),
    "Twitch": ("AD", 1, 0, 0, 2, 1, 3, 1, 2, 0, 0, "pick_catch", ("bot", "support"), "Twitch"),
    "Udyr": ("TANK", 1, 3, 1, 0, 2, 2, 2, 2, 3, 2, "front_to_back", ("top", "jungle"), "Udyr"),
    "Urgot": ("AD", 1, 2, 1, 1, 2, 2, 2, 2, 1, 2, "front_to_back", ("top",), "Urgot"),
    "Varus": ("AD", 2, 0, 1, 3, 3, 2, 2, 3, 2, 0, "poke_siege", ("bot",), "Varus"),
    "Vayne": ("AD", 0, 0, 1, 1, 1, 3, 0, 3, 0, 2, "split_131", ("top", "bot"), "Vayne"),
    "Veigar": ("AP", 2, 0, 2, 2, 1, 3, 3, 1, 2, 0, "front_to_back", ("mid", "bot"), "Veigar"),
    "Vel'Koz": ("AP", 0, 0, 1, 3, 2, 3, 3, 3, 2, 0, "poke_siege", ("support", "mid"), "Velkoz"),
    "Vex": ("AP", 2, 0, 2, 2, 2, 2, 3, 1, 3, 0, "dive", ("mid",), "Vex"),
    "Vi": ("AD", 3, 1, 1, 0, 2, 2, 1, 2, 3, 1, "dive", ("jungle",), "Vi"),
    "Viego": ("AD", 1, 1, 0, 0, 2, 2, 1, 2, 1, 1, "skirmish", ("jungle",), "Viego"),
    "Viktor": ("AP", 1, 0, 2, 3, 2, 3, 3, 2, 1, 0, "front_to_back", ("mid",), "Viktor"),
    "Vladimir": ("AP", 1, 1, 0, 1, 0, 3, 2, 2, 0, 2, "dive", ("top", "mid"), "Vladimir"),
    "Volibear": ("MIX", 2, 2, 1, 0, 3, 2, 2, 2, 3, 2, "dive", ("top", "jungle"), "Volibear"),
    "Warwick": ("MIX", 2, 2, 1, 0, 3, 1, 1, 2, 3, 2, "skirmish", ("top", "jungle"), "Warwick"),
    "Wukong": ("AD", 3, 2, 1, 0, 2, 2, 1, 2, 2, 1, "dive", ("jungle", "top"), "MonkeyKing"),
    "Xayah": ("AD", 1, 0, 3, 2, 2, 3, 3, 3, 1, 0, "front_to_back", ("bot",), "Xayah"),
    "Xerath": ("AP", 0, 0, 1, 3, 3, 3, 3, 1, 1, 0, "poke_siege", ("mid", "support"), "Xerath"),
    "Xin Zhao": ("AD", 2, 2, 2, 0, 3, 1, 1, 1, 1, 1, "skirmish", ("jungle",), "XinZhao"),
    "Yasuo": ("AD", 2, 1, 2, 0, 2, 3, 2, 2, 2, 3, "dive", ("top", "mid", "bot"), "Yasuo"),
    "Yone": ("AD", 3, 1, 0, 1, 1, 3, 2, 2, 2, 3, "dive", ("mid", "top"), "Yone"),
    "Yorick": ("AD", 0, 2, 1, 1, 2, 2, 2, 2, 1, 3, "split_131", ("top",), "Yorick"),
    "Yunara": ("AD", 1, 0, 1, 3, 2, 3, 2, 2, 0, 0, "front_to_back", ("bot",), "Yunara"),
    "Yuumi": ("UTIL", 1, 0, 3, 1, 0, 3, 0, 0, 0, 0, "front_to_back", ("support",), "Yuumi"),
    "Zaahen": ("AD", 2, 2, 1, 0, 2, 3, 2, 2, 1, 2, "skirmish", ("top", "jungle"), "Zaahen"),
    "Zac": ("TANK", 3, 3, 2, 0, 1, 3, 2, 2, 2, 0, "dive", ("jungle", "top", "support"), "Zac"),
    "Zed": ("AD", 2, 0, 0, 1, 2, 2, 2, 1, 0, 2, "pick_catch", ("jungle", "mid"), "Zed"),
    "Zeri": ("AD", 1, 0, 0, 2, 1, 3, 2, 3, 0, 1, "front_to_back", ("bot",), "Zeri"),
    "Ziggs": ("AP", 0, 0, 2, 3, 3, 2, 3, 1, 0, 1, "poke_siege", ("bot", "mid"), "Ziggs"),
    "Zilean": ("UTIL", 1, 0, 3, 2, 1, 3, 2, 0, 2, 0, "front_to_back", ("support", "mid"), "Zilean"),
    "Zoe": ("AP", 1, 0, 0, 3, 3, 2, 2, 0, 1, 0, "poke_siege", ("mid",), "Zoe"),
    "Zyra": ("AP", 2, 0, 2, 3, 3, 2, 3, 2, 2, 0, "poke_siege", ("jungle", "support"), "Zyra"),
}

CHAMP_TRAITS: dict[str, ChampTrait] = {
    name: ChampTrait(*vals) for name, vals in _RAW_TRAITS.items()
}


def get_champ_trait(name: str) -> ChampTrait:
    if name in CHAMP_TRAITS:
        return CHAMP_TRAITS[name]
    return ChampTrait("MIX", 1, 1, 1, 1, 2, 2, 1, 1, 1, 1, "skirmish", ("mid", "top"), "")


# Counter-protection Setup Tells: when an opponent bans key X without X being a pure top-3 OP
# or target ban on our roster, what comp/champions does that ban clear the runway for?
SETUP_BAN_TELLS: dict[str, dict[str, object]] = {
    "Poppy": {
        "protects": "Dash / Multi-Dive Composition",
        "watch_picks": ["Ambessa", "Lee Sin", "Vi", "Ahri", "Sylas", "Rakan", "Wukong"],
        "counter_response": ["Taliyah", "Braum", "Gragas", "Renata Glasc", "Xayah"],
    },
    "Braum": {
        "protects": "Hard Engage / Projectile Bot & Dive",
        "watch_picks": ["Lucian", "Miss Fortune", "Ornn", "Sejuani", "Maokai", "Rakan"],
        "counter_response": ["Renata Glasc", "Tahm Kench", "Alistar", "Xayah"],
    },
    "Renata Glasc": {
        "protects": "All-In Auto-Attack Dive / Engage",
        "watch_picks": ["Wukong", "Xin Zhao", "Vi", "Kalista", "Leona", "Nautilus"],
        "counter_response": ["Braum", "Janna", "Tahm Kench", "Poppy", "Gragas"],
    },
    "Janna": {
        "protects": "Short-Range Hard Engage",
        "watch_picks": ["Rell", "Alistar", "Leona", "Jarvan IV", "Wukong"],
        "counter_response": ["Braum", "Renata Glasc", "Alistar", "Xayah"],
    },
    "Tahm Kench": {
        "protects": "Single-Target Pick / Lockdown",
        "watch_picks": ["Vi", "Ashe", "Varus", "Nautilus", "Nocturne", "Lissandra"],
        "counter_response": ["Morgana", "Milio", "Xayah", "Ezreal"],
    },
    "Morgana": {
        "protects": "Single-Hook / Hard CC Bot Lane",
        "watch_picks": ["Vi", "Nautilus", "Leona", "Blitzcrank", "Ashe"],
        "counter_response": ["Tahm Kench", "Braum", "Milio", "Ezreal"],
    },
    "Milio": {
        "protects": "AoE CC Lockdown / Poke Bot",
        "watch_picks": ["Ashe", "Varus", "Sejuani", "Amumu", "Leona"],
        "counter_response": ["Tahm Kench", "Braum", "Lulu"],
    },
    "Taliyah": {
        "protects": "Dash-Reliant Skirmish Mid-Jungle",
        "watch_picks": ["Lee Sin", "Vi", "Ambessa", "Yone", "Sylas", "Kalista"],
        "counter_response": ["Poppy", "Cassiopeia", "Vex", "Lissandra"],
    },
    "Cassiopeia": {
        "protects": "Short-Range Melee / Dash Frontline",
        "watch_picks": ["Sylas", "Ryze", "Ambessa", "Renekton", "Xin Zhao"],
        "counter_response": ["Taliyah", "Orianna", "Viktor", "Azir"],
    },
    "Sylas": {
        "protects": "High-Value Teamfight Ultimates",
        "watch_picks": ["Alistar", "Maokai", "Gnar", "Ashe", "Malphite", "Ornn"],
        "counter_response": ["Trundle", "Gwen", "Braum", "Orianna"],
    },
    "Trundle": {
        "protects": "Single-Tank Frontline (Sejuani / Ornn / Sion)",
        "watch_picks": ["Sejuani", "Ornn", "Sion", "Skarner", "K'Sante"],
        "counter_response": ["Gwen", "Vayne", "Varus", "Brand"],
    },
    "Gwen": {
        "protects": "Heavy Tank Front-to-Back",
        "watch_picks": ["K'Sante", "Ornn", "Sion", "Maokai", "Sejuani"],
        "counter_response": ["Trundle", "Fiora", "Smolder", "Azir"],
    },
    "Xayah": {
        "protects": "Hard Commit Dive Comps",
        "watch_picks": ["Vi", "Nocturne", "Jarvan IV", "Rakan", "Camille"],
        "counter_response": ["Ezreal", "Tahm Kench", "Poppy", "Braum"],
    },
    "Galio": {
        "protects": "AP Dive / Side-Lane Pick",
        "watch_picks": ["Akali", "Sylas", "LeBlanc", "Diana", "Nocturne"],
        "counter_response": ["Lissandra", "Poppy", "Braum"],
    },
}
