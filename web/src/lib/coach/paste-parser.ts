import type { CoachNote } from "../coach-notes";
import {
  AA_BUFF_ENCHANTERS,
  ALLIN_CC_BOTS,
  AOE_WOMBO_PAYOFFS,
  assignBestRoleMap,
  BALL_DELIVERY_PARTNERS,
  CASTER_POKE_BOTS,
  ENGAGE_TANK_SUPS,
  evaluateBotSupDuo,
  evaluateCompSynergySide,
  evaluateIncrementalPickSynergy,
  FARM_FRAGILE_JUNGLERS,
  HARD_CC_ENGAGE_SUPS,
  HIGH_ECON_CARRIES,
  HYPER_CARRY_BOTS,
  isLegalProRole,
  isTrueCarryThreat,
  isTruePrimaryTank,
  KNOCKUP_ENABLERS,
  MELEE_CHAMPS,
  OBJECTIVE_BURN_DPS,
  OBJECTIVE_ZONE_CONTROLLERS,
  PASSIVE_ENCHANTERS,
  PEEL_WARDEN_SUPS,
  POKE_PUSH_SUPS,
  PRIMARY_INITIATORS,
  type CompSynergyComparison,
  type CompSynergySideSummary,
} from "../comp-synergy";
import type {
  CoachGuardedSuggestion,
  DraftEdgeBreakdown,
  DynamicBo5ReachProbs,
  ResolvedPickRole,
  ScrimPrescriptionReport,
} from "../draft-engine";
import {
  applyCoachBanDisplayGuard,
  build20TurnSchedule,
  buildTeamProtectBanRiskMap,
  compute2026RoFsMinimaxCore,
  computeEloDeconfoundedDraftEdge,
  computeSeriesOutcomeProbs,
  detectJungleSideSplitParadox,
  enrichSuggestionsWithTwoPlyExpectimax,
  evalRoleScopedRosterFit,
  PRO_KNOWN_FLEX_ROLES,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
  ROLES,
  simulateBo5PoolErosion,
  type ActionSuggestion,
  type SeriesOutcomeProbs,
} from "../draft-engine";
import { possessive, roleLabel } from "../i18n";
import { compactSearch, damerauLevenshtein, getChampionAliases } from "../search-engine";
import type {
  Bo5GamePlan,
  ChampionModelEntry,
  DraftModelBundle,
  DraftTurnSlot,
  FearlessBurnRecord,
  Locale,
  MapSide,
  PlayerDirectoryEntry,
  PlayerProfile,
  Role,
  SeriesFormat,
  TeamDossier,
  TeamsIndexBundle,
  ValidationReportBundle,
} from "../types";

import type { ScrimThreatLevel } from "./pool-overrides";
import { primaryRoleOfChampion } from "./series-planner";

// ============================================================================
// SCRIM / CUSTOM ROSTER CSV IMPORTER & 1-CLICK SCRIM PLAN MARKDOWN SHARE
// ============================================================================

export const MAX_SCRIM_CSV_ROWS = 200;

export interface ScrimCsvParsedRow {
  champion: string;
  role: Role;
  playerName: string;
  threat: ScrimThreatLevel;
  note: string;
  resolvedVia: "exact" | "dd_key" | "alias" | "fuzzy";
}

export interface ScrimCsvImportResult {
  rows: ScrimCsvParsedRow[];
  errors: string[];
  warnings: string[];
  totalDataRows: number;
  truncatedRows: number;
  dedupedCount: number;
  sanitizedFormulaCount: number;
}

function sanitizeScrimCsvCell(raw: string, maxLen = 140): { value: string; formulaSanitized: boolean } {
  // Strip ASCII control characters (except spaces) and outer whitespace
  const cleaned = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
  // Neutralize OWASP CSV formula injection prefixes (`=`, `+`, `-`, `@`) iteratively
  let cur = cleaned;
  let formulaSanitized = false;
  while (cur.length > 0 && /^[=+\-@\t\r]/.test(cur)) {
    formulaSanitized = true;
    cur = cur.replace(/^[=+\-@\t\r]+/, "").trimStart();
  }
  return {
    value: cur.slice(0, maxLen).trim(),
    formulaSanitized,
  };
}

function parseSingleCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function normalizeCsvRole(raw: string): Role | null {
  const norm = raw.trim().toLowerCase().replace(/[^a-z]/g, "");
  if (!norm) return null;
  if (norm === "top" || norm === "toplane") return "top";
  if (norm === "jungle" || norm === "jgl" || norm === "jg" || norm === "jungler") return "jungle";
  if (norm === "mid" || norm === "middle" || norm === "midlane") return "mid";
  if (norm === "bot" || norm === "adc" || norm === "ad" || norm === "bottom" || norm === "adcarry") return "bot";
  if (norm === "support" || norm === "sup" || norm === "supp") return "support";
  return null;
}

function normalizeCsvThreat(raw: string): ScrimThreatLevel | null {
  const norm = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!norm) return null;
  if (
    norm === "mustban" ||
    norm === "ban" ||
    norm === "high" ||
    norm === "p1" ||
    norm === "critical" ||
    norm === "urgent" ||
    norm === "1"
  ) {
    return "must_ban";
  }
  if (
    norm === "watch" ||
    norm === "monitor" ||
    norm === "medium" ||
    norm === "low" ||
    norm === "pocket" ||
    norm === "flex" ||
    norm === "0"
  ) {
    return "watch";
  }
  return null;
}

function resolveChampionFromCsv(
  rawChamp: string,
  model: DraftModelBundle
): { name: string; via: "exact" | "dd_key" | "alias" | "fuzzy" } | null {
  const trimmed = rawChamp.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const comp = compactSearch(trimmed);
  if (!comp) return null;

  const entries = Object.values(model.champions);
  // 1. Exact case-insensitive name match
  for (const cm of entries) {
    if (cm.name.toLowerCase() === lower) {
      return { name: cm.name, via: "exact" };
    }
  }
  // 2. Exact Riot Data Dragon key match (e.g. `MonkeyKing` -> `Wukong`, `TwistedFate` -> `Twisted Fate`)
  for (const cm of entries) {
    if (cm.dd_key && cm.dd_key.toLowerCase() === lower) {
      return { name: cm.name, via: "dd_key" };
    }
  }
  // 3. Compact alphanumeric match on name or dd_key (`ksante` -> `K'Sante`, `reksai` -> `Rek'Sai`)
  for (const cm of entries) {
    if (compactSearch(cm.name) === comp) {
      return { name: cm.name, via: "exact" };
    }
    if (cm.dd_key && compactSearch(cm.dd_key) === comp) {
      return { name: cm.name, via: "dd_key" };
    }
  }
  // 4. Exact esports alias match (`j4` -> `Jarvan IV`, `tf` -> `Twisted Fate`, `ori` -> `Orianna`)
  for (const cm of entries) {
    const aliases = getChampionAliases(cm.name);
    if (aliases.some((a) => compactSearch(a) === comp)) {
      return { name: cm.name, via: "alias" };
    }
  }
  // 5. Bounded Damerau-Levenshtein fuzzy match (guards short strings against false collisions)
  const maxDist = comp.length >= 6 ? 2 : comp.length >= 4 ? 1 : 0;
  if (maxDist > 0) {
    let bestName: string | null = null;
    let bestDist = maxDist + 1;
    let tied = false;
    for (const cm of entries) {
      const cComp = compactSearch(cm.name);
      const d1 = damerauLevenshtein(comp, cComp, maxDist);
      const d2 = cm.dd_key ? damerauLevenshtein(comp, compactSearch(cm.dd_key), maxDist) : maxDist + 1;
      const d = Math.min(d1, d2);
      if (d < bestDist) {
        bestDist = d;
        bestName = cm.name;
        tied = false;
      } else if (d === bestDist && bestDist <= maxDist) {
        tied = true;
      }
    }
    if (bestName && bestDist <= maxDist && !tied) {
      return { name: bestName, via: "fuzzy" };
    }
  }
  return null;
}

/**
 * Generates a ready-to-import CSV template supporting both Scrim Intel and Roster Scrim Log schemas.
 */
export function getScrimIntelCsvTemplate(oppLineup?: Record<Role, PlayerProfile>): string {
  const midPl = oppLineup?.mid?.player_name ?? "MidStarter";
  const topPl = oppLineup?.top?.player_name ?? "TopStarter";
  const jglPl = oppLineup?.jungle?.player_name ?? "JungleStarter";
  return [
    "champion,role,player,threat,note",
    `Aurora,mid,${midPl},must_ban,Dominated scrim block 4-1 with flex pressure`,
    `Ambessa,top,${topPl},watch,Practicing weakside blind into tanks`,
    `Wukong,jungle,${jglPl},must_ban,Pair ban with Orianna/Ahri dive comps`,
  ].join("\n");
}

/**
 * Hardened client-side ($0) Scrim / Custom Roster CSV importer.
 * Auto-detects headers (`champion,role,player,threat,note` OR `role,player,champion,games,wins`),
 * resolves Riot `dd_key` (`MonkeyKing` -> `Wukong`), esports aliases (`j4`, `ksante`) and typos via
 * Damerau-Levenshtein, strips CSV formula injection prefixes (`=`, `+`, `-`, `@`), enforces a hard
 * 200-row ceiling, and deduplicates `(role, champion)` records cleanly.
 */
export function parseScrimIntelCsv(params: {
  csvText: string;
  model: DraftModelBundle;
  oppLineup?: Record<Role, PlayerProfile>;
  locale?: Locale;
}): ScrimCsvImportResult {
  const { csvText, model, oppLineup, locale = "en" } = params;
  const errors: string[] = [];
  const warnings: string[] = [];
  let sanitizedFormulaCount = 0;
  let dedupedCount = 0;

  const strippedBom = csvText.replace(/^\uFEFF/, "");
  const rawLines = strippedBom
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter((ln) => ln.length > 0 && !ln.startsWith("#"));

  if (rawLines.length === 0) {
    return {
      rows: [],
      errors: ["CSV input is empty. Paste or upload rows like: champion,role,player,threat,note"],
      warnings: [],
      totalDataRows: 0,
      truncatedRows: 0,
      dedupedCount: 0,
      sanitizedFormulaCount: 0,
    };
  }

  // Detect optional header row and map column indices flexibly
  const headerKeys = {
    champion: new Set(["champion", "champ", "pick", "character", "hero"]),
    role: new Set(["role", "lane", "pos", "position"]),
    player: new Set(["player", "playername", "name", "starter", "ign"]),
    threat: new Set(["threat", "priority", "level", "severity", "action"]),
    note: new Set(["note", "notes", "comment", "context", "scrimnote"]),
    games: new Set(["games", "played", "g", "matches", "scrims"]),
    wins: new Set(["wins", "win", "w"]),
  };

  const firstCells = parseSingleCsvLine(rawLines[0]).map((c) =>
    c.trim().toLowerCase().replace(/[^a-z0-9]/g, "")
  );
  const colMap: Partial<Record<keyof typeof headerKeys, number>> = {};
  firstCells.forEach((cell, idx) => {
    for (const [field, aliases] of Object.entries(headerKeys) as Array<
      [keyof typeof headerKeys, Set<string>]
    >) {
      if (aliases.has(cell) && colMap[field] === undefined) {
        colMap[field] = idx;
      }
    }
  });

  const hasHeader = colMap.champion !== undefined && Object.keys(colMap).length >= 2;
  const dataLinesAll = hasHeader ? rawLines.slice(1) : rawLines;
  const totalDataRows = dataLinesAll.length;
  const truncatedRows = Math.max(0, totalDataRows - MAX_SCRIM_CSV_ROWS);
  if (truncatedRows > 0) {
    warnings.push(
      `Row limit (${MAX_SCRIM_CSV_ROWS}) reached: processed first ${MAX_SCRIM_CSV_ROWS} rows and skipped ${truncatedRows} extra row(s).`
    );
  }
  const dataLines = dataLinesAll.slice(0, MAX_SCRIM_CSV_ROWS);

  if (!hasHeader) {
    colMap.champion = 0;
    colMap.role = 1;
    colMap.player = 2;
    colMap.threat = 3;
    colMap.note = 4;
  }

  const dedupMap = new Map<string, ScrimCsvParsedRow>();
  const rowOrder: string[] = [];

  dataLines.forEach((line, idx) => {
    const lineNum = idx + (hasHeader ? 2 : 1);
    const cells = parseSingleCsvLine(line);
    if (cells.every((c) => c.trim() === "")) return;

    const getField = (key: keyof typeof headerKeys, maxLen = 140): string => {
      const ci = colMap[key];
      if (ci === undefined || ci >= cells.length) return "";
      const { value, formulaSanitized } = sanitizeScrimCsvCell(cells[ci], maxLen);
      if (formulaSanitized) sanitizedFormulaCount++;
      return value;
    };

    const rawChamp = getField("champion", 48);
    if (!rawChamp) {
      errors.push(`Row ${lineNum}: missing champion name.`);
      return;
    }

    const resolved = resolveChampionFromCsv(rawChamp, model);
    if (!resolved) {
      errors.push(`Row ${lineNum}: unknown champion "${rawChamp}".`);
      return;
    }
    if (resolved.via === "fuzzy") {
      warnings.push(`Row ${lineNum}: fuzzy-matched "${rawChamp}" to "${resolved.name}".`);
    }

    const rawRole = getField("role", 24);
    let role: Role;
    if (rawRole) {
      const parsedRole = normalizeCsvRole(rawRole);
      if (!parsedRole) {
        errors.push(`Row ${lineNum}: invalid role "${rawRole}" (use top, jungle, mid, bot, or support).`);
        return;
      }
      role = parsedRole;
    } else {
      role = primaryRoleOfChampion(model.champions[resolved.name]);
    }

    const rawPlayer = getField("player", 40);
    const playerName = rawPlayer || oppLineup?.[role]?.player_name || roleLabel(role, locale);

    const rawGames = getField("games", 16);
    const rawWins = getField("wins", 16);
    const gamesNum = rawGames ? Number.parseInt(rawGames, 10) : Number.NaN;
    const winsNum = rawWins ? Number.parseInt(rawWins, 10) : Number.NaN;
    const hasValidRecord = Number.isFinite(gamesNum) && gamesNum > 0;
    const clampedWins =
      hasValidRecord && Number.isFinite(winsNum)
        ? Math.max(0, Math.min(gamesNum, winsNum))
        : null;

    const rawThreat = getField("threat", 24);
    let threat: ScrimThreatLevel;
    if (rawThreat) {
      const parsedThreat = normalizeCsvThreat(rawThreat);
      if (!parsedThreat) {
        warnings.push(`Row ${lineNum}: unrecognized threat "${rawThreat}" defaulted to "watch".`);
        threat = "watch";
      } else {
        threat = parsedThreat;
      }
    } else if (hasValidRecord && clampedWins !== null) {
      const wr = clampedWins / gamesNum;
      threat = (gamesNum >= 3 && wr >= 0.6) || (gamesNum >= 4 && wr >= 0.5) ? "must_ban" : "watch";
    } else {
      threat = "watch";
    }

    const rawNote = getField("note", 140);
    let note = rawNote;
    if (hasValidRecord && clampedWins !== null) {
      const recStr = `${clampedWins}-${gamesNum - clampedWins} (${Math.round((clampedWins / gamesNum) * 100)}% WR, ${gamesNum} ${gamesNum === 1 ? "game" : "games"} scrims)`;
      note = note ? `${recStr} · ${note}` : recStr;
    } else if (hasValidRecord) {
      const recStr = `${gamesNum} ${gamesNum === 1 ? "game" : "games"} in scrims`;
      note = note ? `${recStr} · ${note}` : recStr;
    }

    const dedupKey = `${role}|${resolved.name.toLowerCase()}`;
    const existing = dedupMap.get(dedupKey);
    if (existing) {
      dedupedCount++;
      existing.threat =
        existing.threat === "must_ban" || threat === "must_ban" ? "must_ban" : "watch";
      if (rawPlayer) existing.playerName = playerName;
      if (note) existing.note = note;
    } else {
      dedupMap.set(dedupKey, {
        champion: resolved.name,
        role,
        playerName,
        threat,
        note: note.slice(0, 140),
        resolvedVia: resolved.via,
      });
      rowOrder.push(dedupKey);
    }
  });

  if (sanitizedFormulaCount > 0) {
    warnings.push(
      `Sanitized ${sanitizedFormulaCount} spreadsheet formula prefix(es) (=, +, -, @) for CSV safety.`
    );
  }
  if (dedupedCount > 0) {
    warnings.push(`Merged ${dedupedCount} duplicate (role, champion) row(s).`);
  }

  return {
    rows: rowOrder.map((k) => dedupMap.get(k)!),
    errors,
    warnings,
    totalDataRows,
    truncatedRows,
    dedupedCount,
    sanitizedFormulaCount,
  };
}


export interface ParsedPastedPoolItem {
  role: Role;
  playerName: string;
  champion: string;
}

export interface PastedPoolsParseResult {
  items: ParsedPastedPoolItem[];
  skipped: string[];
}

function normalizeRoleToken(raw: string): Role | null {
  const s = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (s === "top" || s === "toplane" || s === "toplaner") return "top";
  if (s === "jgl" || s === "jg" || s === "jungle" || s === "jungler") return "jungle";
  if (s === "mid" || s === "middle" || s === "midlane" || s === "midlaner") return "mid";
  if (s === "bot" || s === "adc" || s === "ad" || s === "bottom" || s === "botlane") return "bot";
  if (s === "sup" || s === "supp" || s === "support") return "support";
  return null;
}

/**
 * Parses coach-pasted champion pools from Excel, Google Sheets, Discord, or plain notes:
 *   - "Loki: Galio, LeBlanc, Aurora"
 *   - "Mid\tGalio\tLeBlanc"
 *   - "Tactical, Jinx, Sivir"
 *   - Plain newline champion list (auto-mapped to defaultRole or champion primary lane)
 */
export function parsePastedPoolsText(params: {
  text: string;
  model: DraftModelBundle;
  lineup?: Record<Role, PlayerProfile>;
  defaultRole?: Role;
}): PastedPoolsParseResult {
  const { text, model, lineup, defaultRole = "mid" } = params;
  const items: ParsedPastedPoolItem[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();

  const playerToRole = new Map<string, Role>();
  if (lineup) {
    for (const r of ROLES) {
      const pn = lineup[r]?.player_name?.trim().toLowerCase();
      if (pn) playerToRole.set(pn, r);
    }
  }

  const resolveRoleFromToken = (tok: string): Role | null => {
    const asRole = normalizeRoleToken(tok);
    if (asRole) return asRole;
    const low = tok.trim().toLowerCase();
    if (!low) return null;
    if (playerToRole.has(low)) return playerToRole.get(low)!;
    for (const [pn, r] of playerToRole.entries()) {
      if (low.length >= 3 && pn.length >= 3 && (low === pn || low.startsWith(pn) || pn.startsWith(low))) {
        return r;
      }
    }
    return null;
  };

  const primaryRoleForChamp = (champName: string, fallback: Role): Role => {
    const cm = model.champions[champName];
    if (!cm) return fallback;
    const sorted = [...ROLES].sort((a, b) => (cm.role_probs[b] ?? 0) - (cm.role_probs[a] ?? 0));
    return (cm.role_probs[sorted[0]] ?? 0) >= 0.45 ? sorted[0] : fallback;
  };

  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  let activeSectionRole: Role | null = null;

  for (const line of lines) {
    // Pattern 1: "Player/Role: Champ1, Champ2, Champ3"
    const colonIdx = line.indexOf(":");
    if (colonIdx > 0 && colonIdx < 32) {
      const head = line.slice(0, colonIdx).trim();
      const tail = line.slice(colonIdx + 1).trim();
      const matchedRole = resolveRoleFromToken(head);
      if (matchedRole) {
        activeSectionRole = matchedRole;
        const tokens = tail
          .split(/[,;\t|\/]+/)
          .map((x) => x.trim())
          .filter(Boolean);
        for (const tok of tokens) {
          const champHit = resolveChampionFromCsv(tok, model);
          if (!champHit) {
            skipped.push(tok);
            continue;
          }
          const champ = champHit.name;
          const key = `${matchedRole}:${champ}`;
          if (seen.has(key)) continue;
          seen.add(key);
          items.push({
            role: matchedRole,
            playerName: lineup?.[matchedRole]?.player_name ?? matchedRole.toUpperCase(),
            champion: champ,
          });
        }
        continue;
      }
    }

    // Pattern 2: Tab/comma/pipe separated cells or single token
    const cells = line
      .split(/[\t,;|]+/)
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length === 0) continue;

    // Single header line naming a player or role (e.g. "Loki" followed by lines of champions)
    if (cells.length === 1) {
      const soloRole = resolveRoleFromToken(cells[0]);
      const soloChamp = resolveChampionFromCsv(cells[0], model);
      if (soloRole && !soloChamp) {
        activeSectionRole = soloRole;
        continue;
      }
    }

    // Detect if any cell in the row identifies a role or player
    let rowRole: Role | null = null;
    const champCandidates: string[] = [];
    for (const cell of cells) {
      const asChamp = resolveChampionFromCsv(cell, model);
      if (asChamp) {
        champCandidates.push(asChamp.name);
      } else {
        const rHit = resolveRoleFromToken(cell);
        if (rHit && !rowRole) {
          rowRole = rHit;
        } else if (!/^(champion|champ|player|role|lane|pool|main|ready|tier|rating|notes?|\d+g?|\d+%)$/i.test(cell)) {
          skipped.push(cell);
        }
      }
    }

    for (const champ of champCandidates) {
      const resolvedRole = rowRole ?? activeSectionRole ?? primaryRoleForChamp(champ, defaultRole);
      const key = `${resolvedRole}:${champ}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        role: resolvedRole,
        playerName: lineup?.[resolvedRole]?.player_name ?? resolvedRole.toUpperCase(),
        champion: champ,
      });
      if (items.length >= 60) break;
    }
    if (items.length >= 60) break;
  }

  return { items, skipped: skipped.slice(0, 12) };
}

