import type {
  ChampionModelEntry,
  HydratedFilmMatch,
  PlayerDirectoryEntry,
  ScenarioKey,
  TeamIndexCard,
  TournamentIntelRecord,
} from "./types";

/**
 * Normalize text for resilient esports search:
 * folds accents/Turkish characters (`İ/ı/ş/ğ/ö/ü/ç`, `LEVIATÁN -> leviatan`), lowercases, collapses spaces.
 */
export function normSearch(raw: string): string {
  return raw
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Compact form stripping all spaces/punctuation (`K'Sante` -> `ksante`, `Gen.G` -> `geng`, `Cloud9` -> `cloud9`). */
export function compactSearch(raw: string): string {
  return normSearch(raw).replace(/\s+/g, "");
}

/**
 * Optimal String Alignment (Damerau-Levenshtein) distance with early-exit cutoff.
 * Handles typos like transpositions (`fakre` -> `faker`), missing letters (`oriana` -> `orianna`),
 * extra letters (`kaissa` -> `kaisa`), and substitutions (`blyber` -> `blaber`).
 */
export function damerauLevenshtein(a: string, b: string, maxDist = 2): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[m][n];
}

/** Comprehensive pro esports org tag & nickname dictionary covering all 44 GRID teams */
export const TEAM_ALIASES: Record<string, string[]> = {
  "g2 esports": ["g2", "g2e"],
  lyon: ["lyon", "lyn"],
  "karmine corp": ["kc", "kcorp", "karmine"],
  "karmine corp blue": ["kcb", "kc blue", "karmine blue"],
  "team liquid alienware": ["tl", "tla", "liquid", "team liquid"],
  "movistar koi": ["mkoi", "koi", "mad", "mdk", "movistar"],
  "cloud9 kia": ["c9", "c9k", "cloud9", "cloud 9"],
  flyquest: ["fly", "fq", "flyquest"],
  "team vitality": ["vit", "vitality"],
  giantx: ["gx", "giantx", "giants", "xl", "excel"],
  fnatic: ["fnc", "fnatic"],
  "los ratones": ["lr", "ratones", "caedrel"],
  "natus vincere": ["navi", "natus", "nv"],
  disguised: ["dsg", "disguised", "toast"],
  sentinels: ["sen", "sentinels"],
  shifters: ["shf", "shifters", "bds", "team bds"],
  "shopify rebellion": ["sr", "shopify", "rebellion"],
  "sk gaming": ["sk", "skg"],
  "team heretics": ["th", "hrts", "heretics"],
  dignitas: ["dig", "dignitas"],
  "gen.g esports": ["gen", "geng", "gen g", "samsung"],
  "hanwha life esports": ["hle", "hanwha"],
  t1: ["t1", "skt", "skt1", "skt t1"],
  "vivo keyd stars": ["vks", "keyd", "vivo"],
  "100 thieves": ["100t", "100", "thieves"],
  "kt rolster": ["kt", "ktr", "rolster"],
  loud: ["lll", "loud"],
  "dplus kia": ["dk", "dplus", "dwg", "damwon"],
  "red kalunga": ["red", "canids", "kalunga"],
  furia: ["fur", "furia"],
  "pain gaming": ["png", "pain"],
  isurus: ["isg", "isurus"],
  "bnk fearx": ["bfx", "fox", "fearx", "bnk", "lsb"],
  "leviatán": ["lev", "leviatan"],
  leviatan: ["lev", "leviatan"],
  rogue: ["rge", "rogue"],
  drx: ["drx"],
  "oksavingsbank brion": ["bro", "okbro", "brion"],
  "nongshim red force": ["ns", "nongshim", "nsrf"],
  "fluxo w7m": ["fx", "fluxo", "w7m"],
  "dn freecs": ["dnf", "kdf", "freecs", "afreeca"],
  "maryville university": ["mu", "maryville"],
  "cupid esports": ["cup", "cupid"],
  fuego: ["fgo", "fuego"],
  "zeu5 esports": ["zeu5", "zeus5"],
};

/** Widely used LoL champion abbreviations, nicknames & punctuation-less forms */
export const CHAMPION_ALIASES: Record<string, string[]> = {
  "jarvan iv": ["j4", "jarvan", "jarvan4"],
  "twisted fate": ["tf", "twisted"],
  "k'sante": ["ksante", "ks"],
  "kai'sa": ["kaisa"],
  "kha'zix": ["khazix", "k6", "kha"],
  "rek'sai": ["reksai", "rek"],
  "bel'veth": ["belveth", "bel"],
  "cho'gath": ["chogath", "cho"],
  "kog'maw": ["kogmaw", "kog"],
  "vel'koz": ["velkoz", "vel"],
  "lee sin": ["lee", "leesin"],
  "xin zhao": ["xin", "xinzhao", "xz"],
  "miss fortune": ["mf", "missfortune"],
  gangplank: ["gp"],
  "aurelion sol": ["asol", "au sol", "aurelion"],
  leblanc: ["lb", "le blanc"],
  ezreal: ["ez"],
  orianna: ["ori", "oriana"],
  caitlyn: ["cait"],
  nautilus: ["naut"],
  alistar: ["ali"],
  "renata glasc": ["renata"],
  "tahm kench": ["tk", "tahm", "kench"],
  "dr. mundo": ["mundo", "drmundo"],
  warwick: ["ww"],
  nocturne: ["noc", "noct"],
  cassiopeia: ["cass", "cassio"],
  sejuani: ["sej"],
  renekton: ["renek", "croc"],
  blitzcrank: ["blitz", "bc"],
  morgana: ["morg"],
  pantheon: ["panth"],
  volibear: ["voli"],
  malphite: ["malph"],
  hecarim: ["heca"],
  mordekaiser: ["morde"],
  tristana: ["trist"],
  kassadin: ["kass"],
  katarina: ["kat", "kata"],
  vladimir: ["vlad"],
  seraphine: ["sera"],
  camille: ["cam"],
  aphelios: ["aph", "aphel"],
  syndra: ["syn"],
  viktor: ["vik"],
  taliyah: ["tali"],
  "master yi": ["yi"],
  "nunu & willump": ["nunu"],
  wukong: ["wu", "monkey", "monkeyking"],
};

/** Common pro player short tags / nicknames */
export const PLAYER_ALIASES: Record<string, string[]> = {
  brokenblade: ["bb", "broken blade"],
  showmaker: ["smk", "show maker"],
  gumayusi: ["guma"],
  corejj: ["core"],
  iwilldominate: ["iwd", "dom"],
  "kingen": ["king"],
  "peanut": ["pnut"],
  "chovy": ["chovi"],
  "faker": ["hide on bush"],
};

export function getTeamAliases(teamName: string): string[] {
  const key = teamName.trim().toLowerCase();
  const norm = normSearch(teamName);
  const base = TEAM_ALIASES[key] ?? TEAM_ALIASES[norm] ?? [];
  // Also auto-generate initials for multi-word names (e.g., "Team Liquid" -> "tl")
  const words = norm.split(" ").filter(Boolean);
  const initials = words.length >= 2 ? words.map((w) => w[0]).join("") : "";
  return initials.length >= 2 ? Array.from(new Set([...base, initials])) : base;
}

export function getChampionAliases(champName: string): string[] {
  const key = champName.trim().toLowerCase();
  const norm = normSearch(champName);
  return CHAMPION_ALIASES[key] ?? CHAMPION_ALIASES[norm] ?? [];
}

export function getPlayerAliases(playerName: string): string[] {
  const key = compactSearch(playerName);
  return PLAYER_ALIASES[key] ?? [];
}

export type MatchQuality = "exact" | "alias" | "prefix" | "contains" | "fuzzy" | "none";

export interface MatchScoreResult {
  score: number;
  quality: MatchQuality;
}

/**
 * Score a single normalized token or phrase against a candidate's primary name, aliases, and extra metadata.
 * Strict on short 2-char tags (exact/alias/prefix only so `g2` never falsely fuzzy-matches `t1` or `c9`),
 * while tolerating realistic typos on 3+ character words via Damerau-Levenshtein!
 */
export function scoreTokenAgainstCandidate(
  tokenRaw: string,
  primaryName: string,
  aliases: string[] = [],
  extraKeywords: string[] = []
): MatchScoreResult {
  const qNorm = normSearch(tokenRaw);
  const qComp = qNorm.replace(/\s+/g, "");
  if (!qComp) return { score: 0, quality: "none" };

  const pNorm = normSearch(primaryName);
  const pComp = pNorm.replace(/\s+/g, "");
  const pWords = pNorm.split(" ").filter(Boolean);

  // 1. Exact primary match
  if (qNorm === pNorm || qComp === pComp) {
    return { score: 100, quality: "exact" };
  }

  // 2. Exact alias match (e.g., "c9", "g2", "t1", "tl", "j4", "tf", "ksante", "bb")
  const normAliases = aliases.map((a) => compactSearch(a)).filter(Boolean);
  if (normAliases.some((a) => a === qComp)) {
    return { score: 96, quality: "alias" };
  }

  // 3. Exact word match in primary name (e.g., "liquid" in "Team Liquid Alienware", "lyon" in "LYON")
  if (pWords.some((w) => w === qComp)) {
    return { score: 92, quality: "exact" };
  }

  // 4. Prefix match on primary name, compact name, word start, or alias (for >=2 chars)
  if (qComp.length >= 2) {
    if (pNorm.startsWith(qNorm) || pComp.startsWith(qComp)) {
      return { score: 88, quality: "prefix" };
    }
    if (pWords.some((w) => w.startsWith(qComp))) {
      return { score: 84, quality: "prefix" };
    }
    if (qComp.length >= 3 && normAliases.some((a) => a.startsWith(qComp))) {
      return { score: 82, quality: "alias" };
    }
  }

  // 5. Substring match inside primary name (for >=3 chars)
  if (qComp.length >= 3 && (pNorm.includes(qNorm) || pComp.includes(qComp))) {
    return { score: 74, quality: "contains" };
  }

  // 6. Fuzzy Damerau-Levenshtein typo tolerance (only for len >= 3 so 2-char org tags stay crisp!)
  if (qComp.length >= 3) {
    const maxD = qComp.length >= 6 ? 2 : 1;
    let bestD = maxD + 1;
    const targets = [pComp, ...pWords, ...normAliases];
    for (const tgt of targets) {
      if (tgt.length < 3) continue;
      // Direct fuzzy compare
      const d1 = damerauLevenshtein(qComp, tgt, maxD);
      if (d1 < bestD) bestD = d1;
      // Prefix-slice fuzzy compare (e.g., "oriana" vs "orianna", "flyqest" vs "flyquest", "clou9" vs "cloud9")
      if (tgt.length > qComp.length && qComp.length >= 4) {
        const pref = tgt.slice(0, Math.min(tgt.length, qComp.length + 1));
        const d2 = damerauLevenshtein(qComp, pref, maxD);
        if (d2 < bestD) bestD = d2;
      }
    }
    if (bestD <= maxD) {
      return { score: bestD === 1 ? 66 : 56, quality: "fuzzy" };
    }
  }

  // 7. Extra keywords (region, coach, starters, patches) — exact/prefix/contains + fuzzy for len >= 4
  let bestExtra = 0;
  let extraQual: MatchQuality = "none";
  for (const kw of extraKeywords) {
    if (!kw) continue;
    const kNorm = normSearch(kw);
    const kComp = kNorm.replace(/\s+/g, "");
    if (!kComp) continue;
    if (kComp === qComp || kNorm === qNorm) {
      bestExtra = Math.max(bestExtra, 62);
      extraQual = "contains";
    } else if (qComp.length >= 2 && (kNorm.startsWith(qNorm) || kComp.startsWith(qComp) || kNorm.split(" ").some((w) => w.startsWith(qComp)))) {
      bestExtra = Math.max(bestExtra, 54);
      if (extraQual === "none") extraQual = "prefix";
    } else if (qComp.length >= 3 && (kNorm.includes(qNorm) || kComp.includes(qComp))) {
      bestExtra = Math.max(bestExtra, 48);
      if (extraQual === "none") extraQual = "contains";
    } else if (qComp.length >= 4) {
      const maxD = qComp.length >= 6 ? 2 : 1;
      const d = damerauLevenshtein(qComp, kComp, maxD);
      if (d <= maxD) {
        bestExtra = Math.max(bestExtra, d === 1 ? 44 : 38);
        if (extraQual === "none") extraQual = "fuzzy";
      }
    }
  }
  if (bestExtra > 0) return { score: bestExtra, quality: extraQual };

  return { score: 0, quality: "none" };
}

/**
 * Multi-token phrase matcher (handles `"cloud9 kia"`, `"lck split 3"`, `"team liquid"`, `"fakre"`).
 */
export function scoreEntityMatch(
  queryRaw: string,
  primaryName: string,
  aliases: string[] = [],
  extraKeywords: string[] = []
): MatchScoreResult {
  const direct = scoreTokenAgainstCandidate(queryRaw, primaryName, aliases, extraKeywords);
  if (direct.score >= 82) return direct;

  const tokens = normSearch(queryRaw).split(" ").filter((t) => t && t !== "vs" && t !== "v");
  if (tokens.length <= 1) return direct;

  let sum = 0;
  let matchedCount = 0;
  let anyFuzzy = false;
  for (const tok of tokens) {
    const r = scoreTokenAgainstCandidate(tok, primaryName, aliases, extraKeywords);
    if (r.score > 0) {
      matchedCount++;
      sum += r.score;
      if (r.quality === "fuzzy") anyFuzzy = true;
    }
  }
  if (matchedCount === 0) return direct;
  const coverage = matchedCount / tokens.length;
  // Require strong multi-token coverage so random 2-team queries don't drown out single matches
  const combined = Math.round((sum / tokens.length) * (0.45 + 0.55 * coverage));
  if (combined > direct.score) {
    return {
      score: combined,
      quality: anyFuzzy ? "fuzzy" : coverage === 1 ? "exact" : "contains",
    };
  }
  return direct;
}

export interface SmartTeamVsTeamIntent {
  kind: "team_vs_team";
  /** Both teams were typed by full name or tag, not guessed from a typo. */
  exactTeams: boolean;
  teamA: TeamIndexCard;
  teamB: TeamIndexCard;
  h2hMatches: HydratedFilmMatch[];
}

export interface SmartPlayerChampIntent {
  kind: "player_champion";
  player: PlayerDirectoryEntry;
  champion: ChampionModelEntry;
}

export interface SmartTeamChampIntent {
  kind: "team_champion";
  team: TeamIndexCard;
  champion: ChampionModelEntry;
}

export type ScoutingSubTab = "overview" | "flow" | "roster" | "comps" | "macro";

export interface SmartTeamActionIntent {
  kind: "team_action";
  /** The team was typed by full name or tag, not guessed from a typo. */
  exactTeams: boolean;
  team: TeamIndexCard;
  subTab?: ScoutingSubTab;
  scenario?: ScenarioKey;
  actionLabelEn: string;
}

export interface SmartEntityTournamentIntent {
  kind: "entity_tournament";
  team?: TeamIndexCard;
  player?: PlayerDirectoryEntry;
  tournament: TournamentIntelRecord;
}

/** Full name, known tag or a whole word of the name. Anything lower is a prefix, a part or a typo guess. */
export const EXACT_MATCH_SCORE = 92;

/** Names containing the query: exact first, then names starting with it, then the rest in list order. */
export function rankNameMatches(names: string[], rawQuery: string): string[] {
  const q = compactSearch(rawQuery);
  const tier = (name: string) => {
    const n = compactSearch(name);
    return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3;
  };
  return names.filter((n) => tier(n) < 3).sort((a, b) => tier(a) - tier(b));
}

export interface EnterCandidate {
  score: number;
  /** Running it replaces a team of the current matchup and clears the draft. */
  changesMatchup?: boolean;
}

/**
 * Which result plain Enter opens: the best match, first in list order on a tie. Returns -1 when none is safe.
 * A result that changes the matchup qualifies only on an exact team name or tag; otherwise it needs a click or arrow keys.
 */
export function defaultEnterIndex(candidates: EnterCandidate[]): number {
  let best = -1;
  candidates.forEach((c, i) => {
    if (c.changesMatchup && c.score < EXACT_MATCH_SCORE) return;
    if (best < 0 || c.score > candidates[best].score) best = i;
  });
  return best;
}

export type SmartSearchIntent =
  | SmartTeamVsTeamIntent
  | SmartTeamActionIntent
  | SmartPlayerChampIntent
  | SmartTeamChampIntent
  | SmartEntityTournamentIntent;

function splitTwoPartQuery(rawQuery: string): Array<[string, string]> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  // 1. Explicit matchup separators (`g2 vs lyon`, `g2 v t1`, `c9 - fly`, `c9/lyon`)
  // Require spaces around `-` so ISO dates (`2026-02-14`) or hyphenated names don't split spuriously!
  const sepMatch = trimmed.match(/^(.+?)(?:\s+(?:\bvs\.?\b|\bv\.?\b|-)\s+|\s*(?:\/|@)\s*)(.+)$/i);
  if (sepMatch) {
    const left = sepMatch[1].trim();
    const right = sepMatch[2].trim();
    if (left && right) return [[left, right]];
  }

  // 2. Whitespace token splits (`g2 t1`, `c9 lyon`, `faker ryze`, `c9 split 3`, `team liquid fly`)
  const words = normSearch(trimmed).split(" ").filter(Boolean);
  if (words.length < 2 || words.length > 5) return [];

  const splits: Array<[string, string]> = [];
  for (let i = 1; i < words.length; i++) {
    splits.push([words.slice(0, i).join(" "), words.slice(i).join(" ")]);
  }
  return splits;
}

/**
 * Parse high-value esports multi-entity intents from queries like:
 * - `"g2 vs t1"`, `"g2 t1"`, `"c9 vs lyon"`, `"c9 fly"` -> Instant Team vs Team Matchup Action!
 * - `"faker ryze"`, `"blaber noc"`, `"c9 ori"`, `"fakre oriana"` -> Direct Player/Team + Champion Film Shortcut!
 * - `"faker lck split 3"`, `"c9 split 3"` -> Direct Tournament Film Shortcut!
 */
export function detectSmartSearchIntent(params: {
  query: string;
  teams: TeamIndexCard[];
  players: PlayerDirectoryEntry[];
  champions: ChampionModelEntry[];
  tournaments: TournamentIntelRecord[];
  filmMatches: HydratedFilmMatch[];
}): SmartSearchIntent | null {
  const { query, teams, players, champions, tournaments, filmMatches } = params;
  const splits = splitTwoPartQuery(query);
  if (splits.length === 0) return null;

  const bestTeamFor = (part: string): { item: TeamIndexCard; score: number } | null => {
    let best: { item: TeamIndexCard; score: number } | null = null;
    for (const tm of teams) {
      const s = scoreEntityMatch(part, tm.team_name, getTeamAliases(tm.team_name));
      if (s.score >= 66 && (!best || s.score > best.score || (s.score === best.score && tm.elo > best.item.elo))) {
        best = { item: tm, score: s.score };
      }
    }
    return best;
  };

  const bestChampFor = (part: string): { item: ChampionModelEntry; score: number } | null => {
    let best: { item: ChampionModelEntry; score: number } | null = null;
    for (const cm of champions) {
      const s = scoreEntityMatch(part, cm.name, getChampionAliases(cm.name));
      if (
        s.score >= 66 &&
        (!best || s.score > best.score || (s.score === best.score && cm.pro_picks > best.item.pro_picks))
      ) {
        best = { item: cm, score: s.score };
      }
    }
    return best;
  };

  const bestPlayerFor = (part: string): { item: PlayerDirectoryEntry; score: number } | null => {
    let best: { item: PlayerDirectoryEntry; score: number } | null = null;
    for (const pl of players) {
      const s = scoreEntityMatch(part, pl.player_name, getPlayerAliases(pl.player_name));
      if (
        s.score >= 66 &&
        (!best || s.score > best.score || (s.score === best.score && pl.games > best.item.games))
      ) {
        best = { item: pl, score: s.score };
      }
    }
    return best;
  };

  const bestTournamentFor = (part: string): { item: TournamentIntelRecord; score: number } | null => {
    if (compactSearch(part).length < 3) return null;
    let best: { item: TournamentIntelRecord; score: number } | null = null;
    for (const ev of tournaments) {
      const s = scoreEntityMatch(part, ev.event, [ev.region, String(ev.season)]);
      if (s.score >= 66 && (!best || s.score > best.score || (s.score === best.score && ev.games > best.item.games))) {
        best = { item: ev, score: s.score };
      }
    }
    return best;
  };

  // First check if whole query is already a single strong team/tournament/champion name (e.g. "team liquid", "lee sin", "los ratones")
  const wholeTeam = bestTeamFor(query);
  const wholeChamp = bestChampFor(query);
  const wholeTour = bestTournamentFor(query);
  if ((wholeTeam && wholeTeam.score >= 92) || (wholeChamp && wholeChamp.score >= 92) || (wholeTour && wholeTour.score >= 92)) {
    return null;
  }

  // Explicit `vs` separator (`lyon vs red`, `g2 vs t1`) should always prefer Team vs Team over action keywords!
  const hasExplicitVs = /\bvs\.?\b|\bv\.?\b|@|\//.test(query);

  // Team + Coaching Action / Scenario Shortcut (`c9 ban`, `lyon red`, `t1 g3`, `c9 macro`, `lyon fp`)
  const parseTeamActionKeyword = (
    rawPart: string
  ): { subTab?: ScoutingSubTab; scenario?: ScenarioKey; en: string } | null => {
    const k = compactSearch(rawPart);
    if (!k) return null;
    if (["ban", "bans", "draft", "flow", "pick", "picks", "priority", "p1"].includes(k)) {
      return { subTab: "flow", en: "Draft Flow & Phase-1/2 Bans" };
    }
    if (["macro", "map", "vision", "obj", "objectives", "baron", "grubs", "dragon"].includes(k)) {
      return { subTab: "macro", en: "Macro Map, Vision & Objectives" };
    }
    if (["comp", "comps", "duo", "duos", "synergy", "archetype"].includes(k)) {
      return { subTab: "comps", en: "Comp Archetypes & 2v2 Duos" };
    }
    if (["roster", "pool", "pools", "players"].includes(k)) {
      return { subTab: "roster", en: "Active Roster & Fearless Pool" };
    }
    if (["redfp", "redfirst", "redfirstpick"].includes(k)) {
      return { subTab: "flow", scenario: "red_fp", en: "Red Side + First Pick DNA" };
    }
    if (["red", "redside"].includes(k)) {
      return { subTab: "flow", scenario: "red", en: "Red Side Draft & Macro Split" };
    }
    if (["blue", "blueside"].includes(k)) {
      return { subTab: "flow", scenario: "blue", en: "Blue Side Draft & Macro Split" };
    }
    if (["fp", "firstpick", "first", "fp1"].includes(k)) {
      return { subTab: "flow", scenario: "first_pick", en: "First Pick (FP1) Priority Split" };
    }
    if (["sp", "secondpick", "second", "counter"].includes(k)) {
      return { subTab: "flow", scenario: "second_pick", en: "Second Pick (SP) Counter Split" };
    }
    if (["g3", "g4", "g5", "g35", "fearless", "deep"].includes(k)) {
      return { subTab: "flow", scenario: "fearless_g3_plus", en: "Fearless Game 3–5 Deep Pool" };
    }
    return null;
  };

  if (!hasExplicitVs) {
    for (const [left, right] of splits) {
      const tL = bestTeamFor(left);
      const actR = parseTeamActionKeyword(right);
      if (tL && actR) {
        return {
          kind: "team_action",
          exactTeams: tL.score >= EXACT_MATCH_SCORE,
          team: tL.item,
          subTab: actR.subTab,
          scenario: actR.scenario,
          actionLabelEn: actR.en,
        };
      }
      const actL = parseTeamActionKeyword(left);
      const tR = bestTeamFor(right);
      if (actL && tR) {
        return {
          kind: "team_action",
          exactTeams: tR.score >= EXACT_MATCH_SCORE,
          team: tR.item,
          subTab: actL.subTab,
          scenario: actL.scenario,
          actionLabelEn: actL.en,
        };
      }
    }
  }

  // Priority 1: Team vs Team (`g2 vs t1`, `g2 t1`, `c9 lyon`, `t1 geng`, `lyon vs red`)
  let bestVs: { a: TeamIndexCard; b: TeamIndexCard; score: number; exact: boolean } | null = null;
  for (const [left, right] of splits) {
    const tA = bestTeamFor(left);
    const tB = bestTeamFor(right);
    if (tA && tB && tA.item.team_id !== tB.item.team_id) {
      const tot = tA.score + tB.score;
      if (!bestVs || tot > bestVs.score) {
        bestVs = {
          a: tA.item,
          b: tB.item,
          score: tot,
          exact: tA.score >= EXACT_MATCH_SCORE && tB.score >= EXACT_MATCH_SCORE,
        };
      }
    }
  }
  if (bestVs) {
    const h2h = filmMatches
      .filter(
        (m) =>
          (m.team1Id === bestVs!.a.team_id && m.team2Id === bestVs!.b.team_id) ||
          (m.team1Id === bestVs!.b.team_id && m.team2Id === bestVs!.a.team_id)
      )
      .sort((x, y) => (x.date !== y.date ? y.date.localeCompare(x.date) : y.gameNumber - x.gameNumber));
    return { kind: "team_vs_team", exactTeams: bestVs.exact, teamA: bestVs.a, teamB: bestVs.b, h2hMatches: h2h };
  }

  // Priority 2: Player + Champion (`faker ryze`, `blaber noc`, `ori faker`)
  for (const [left, right] of splits) {
    const pL = bestPlayerFor(left);
    const cR = bestChampFor(right);
    if (pL && cR) return { kind: "player_champion", player: pL.item, champion: cR.item };
    const cL = bestChampFor(left);
    const pR = bestPlayerFor(right);
    if (cL && pR) return { kind: "player_champion", player: pR.item, champion: cL.item };
  }

  // Priority 3: Team + Champion (`c9 ori`, `g2 j4`, `t1 azir`)
  for (const [left, right] of splits) {
    const tL = bestTeamFor(left);
    const cR = bestChampFor(right);
    if (tL && cR) return { kind: "team_champion", team: tL.item, champion: cR.item };
    const cL = bestChampFor(left);
    const tR = bestTeamFor(right);
    if (cL && tR) return { kind: "team_champion", team: tR.item, champion: cL.item };
  }

  // Priority 4: Team/Player + Tournament (`faker split 3`, `c9 lcs`, `g2 lec`)
  for (const [left, right] of splits) {
    const pL = bestPlayerFor(left);
    const evR = bestTournamentFor(right);
    if (pL && evR) return { kind: "entity_tournament", player: pL.item, tournament: evR.item };
    const tL = bestTeamFor(left);
    if (tL && evR) return { kind: "entity_tournament", team: tL.item, tournament: evR.item };
  }

  return null;
}

/**
 * Alias-aware & typo-tolerant match finder across all 1,697 official GRID pro games.
 * Understands `"c9 vs lyon"`, `"c9 lyon"`, `"t1 geng"`, `"faker ryze"`, `"j4"`, `"16.17"`, `"fakre"`.
 */
export function matchFilmGameQuery(m: HydratedFilmMatch, rawQuery: string): number {
  const qNorm = normSearch(rawQuery);
  if (!qNorm) return 1;

  const t1Aliases = getTeamAliases(m.team1Name);
  const t2Aliases = getTeamAliases(m.team2Name);

  const matchOneSide = (part: string, side: 1 | 2): number => {
    const tName = side === 1 ? m.team1Name : m.team2Name;
    const tCoach = side === 1 ? m.team1Coach : m.team2Coach;
    const aliases = side === 1 ? t1Aliases : t2Aliases;
    const roster = side === 1 ? m.team1Roster : m.team2Roster;

    let best = scoreEntityMatch(part, tName, aliases, [tCoach]).score;
    for (const p of roster) {
      const ps = scoreTokenAgainstCandidate(part, p.playerName, getPlayerAliases(p.playerName)).score;
      if (ps > best) best = ps;
      const cs = scoreTokenAgainstCandidate(part, p.champion, getChampionAliases(p.champion)).score;
      if (cs > best) best = cs;
    }
    return best;
  };

  // Check two-part split (either `A vs B` or `A B` like `"c9 lyon"` / `"faker ryze"`)
  const splits = splitTwoPartQuery(rawQuery);
  for (const [left, right] of splits) {
    // Opposite sides (Team/Player A vs Team/Player B)
    const s1L = matchOneSide(left, 1);
    const s2R = matchOneSide(right, 2);
    if (s1L >= 66 && s2R >= 66) return Math.round((s1L + s2R) / 2) + 20;
    const s1R = matchOneSide(right, 1);
    const s2L = matchOneSide(left, 2);
    if (s1R >= 66 && s2L >= 66) return Math.round((s1R + s2L) / 2) + 20;

    // Same side Player/Team + Champion (e.g., `"faker ryze"`, `"c9 ori"`)
    const s1Both = s1L >= 66 && s1R >= 66;
    const s2Both = s2L >= 66 && s2R >= 66;
    if (s1Both) return Math.round((s1L + s1R) / 2) + 12;
    if (s2Both) return Math.round((s2L + s2R) / 2) + 12;

    // Entity + Tournament/Patch/Date (`"c9 split 3"`, `"t1 15.17"`, `"c9 2026-02-14"`)
    const evR = scoreEntityMatch(right, m.event, [m.patch, m.date, m.date.slice(0, 4)]).score;
    if (evR >= 66 && Math.max(s1L, s2L) >= 66) return Math.round((evR + Math.max(s1L, s2L)) / 2) + 10;
    const evL = scoreEntityMatch(left, m.event, [m.patch, m.date, m.date.slice(0, 4)]).score;
    if (evL >= 66 && Math.max(s1R, s2R) >= 66) return Math.round((evL + Math.max(s1R, s2R)) / 2) + 10;
  }

  // If explicit `vs` was typed and didn't match opposite sides, do NOT return unrelated single-team games!
  if (/\bvs\.?\b/i.test(rawQuery)) return 0;

  // Single-entity search across teams, rosters, event, patch, date
  const s1 = matchOneSide(rawQuery, 1);
  const s2 = matchOneSide(rawQuery, 2);
  const ev = scoreEntityMatch(rawQuery, m.event, [m.patch, m.date, m.date.slice(0, 4)]).score;
  const best = Math.max(s1, s2, ev);
  return best >= 56 ? best : 0;
}
