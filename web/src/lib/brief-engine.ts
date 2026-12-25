import { autoFillBo5Series, ROLES } from "./draft-engine";
import { roleLabel } from "./i18n";
import { trAccusative, trDative, trGenitive, trPossessed } from "./tr-grammar";
import type { ScoutingSubTab } from "./search-engine";
import type { CoachNote } from "./coach-notes";
import { solve2026RoFsMinimax, type ScrimIntelEntry } from "./pro-coach";
import type {
  ActiveWorkspace,
  Bo5GamePlan,
  DraftModelBundle,
  EvidenceSecondaryGroup,
  GameLogTuple,
  H2HOpponentRecord,
  LegacyWorkspace,
  Locale,
  PlayerProfile,
  Role,
  ScenarioKey,
  TeamDossier,
  TeamsIndexBundle,
} from "./types";

export type BriefItemKind = "ban" | "protect" | "side" | "macro" | "fearless";

export interface BriefEvidence {
  k: number;
  n: number;
  wilson90?: [number, number];
  grade: "strong" | "moderate" | "low_sample";
  label: string;
  teamName: string;
  champion?: string;
  receiptIds: number[];
  gameLog: GameLogTuple[];
  secondaryGroup?: EvidenceSecondaryGroup;
}

export interface BriefDrillDown {
  workspace: ActiveWorkspace;
  subTab?: ScoutingSubTab;
  scenario?: ScenarioKey;
  champion?: string;
  role?: Role;
  label: string;
}

export interface BriefItem {
  kind: BriefItemKind;
  tag: string;
  headline: string;
  detail: string;
  champions: string[];
  evidence: BriefEvidence;
  drillDown: BriefDrillDown;
}

export interface RoleFearlessCliff {
  role: Role;
  playerName: string;
  totalComfort: number;
  playedDistinct: number;
  byGameRemaining: number[];
  cliffGame: number | null;
  topChamps: string[];
  playerGames: number;
  playerWins: number;
  receiptIds: number[];
}

export interface LiveRolePressure {
  role: Role;
  playerName: string;
  totalComfort: number;
  remainingComfort: number;
  status: "safe" | "tight" | "critical";
}

/** Map legacy workspace identifiers (`home`, `planner`, `cockpit`) to V6 workspaces. */
export function normalizeWorkspace(ws: string | null | undefined): ActiveWorkspace {
  switch (ws as LegacyWorkspace) {
    case "home":
    case "prep":
      return "prep";
    case "pool":
      return "pool";
    case "planner":
    case "plan":
      return "plan";
    case "cockpit":
    case "draft":
      return "draft";
    case "proof":
      return "proof";
    case "scouting":
      return "scouting";
    case "players":
      return "players";
    default:
      return "prep";
  }
}

/**
 * Guarantees `ourTeamId !== oppTeamId` across team pickers, URL query restores, and presets.
 * When a coach selects the team currently on the opposite side, cleanly auto-swaps sides instead of
 * creating a corrupted mirror matchup (`Team A vs Team A`).
 */
export function resolveDistinctMatchup(params: {
  side: "our" | "opp";
  nextId: string;
  currentOurId: string;
  currentOppId: string;
  fallbackTeamIds?: string[];
}): { ourId: string; oppId: string; swapped: boolean } {
  const { side, nextId, currentOurId, currentOppId, fallbackTeamIds = [] } = params;

  const pickFallbackOther = (blockedId: string, preferred?: string): string => {
    if (preferred && preferred !== blockedId) return preferred;
    const alt = fallbackTeamIds.find((id) => id !== blockedId);
    return alt ?? blockedId;
  };

  if (side === "our") {
    if (nextId === currentOppId) {
      const nextOpp = pickFallbackOther(nextId, currentOurId);
      return { ourId: nextId, oppId: nextOpp, swapped: nextOpp !== currentOppId };
    }
    return { ourId: nextId, oppId: currentOppId, swapped: false };
  }

  if (nextId === currentOurId) {
    const nextOur = pickFallbackOther(nextId, currentOppId);
    return { ourId: nextOur, oppId: nextId, swapped: nextOur !== currentOurId };
  }
  return { ourId: currentOurId, oppId: nextId, swapped: false };
}

/** Ensures any loaded `(ourId, oppId)` pair from URL/localStorage/scenario never collapses to `our === opp`. */
export function sanitizeMatchupPair(
  ourId: string,
  oppId: string,
  fallbackTeamIds: string[]
): { ourId: string; oppId: string } {
  if (ourId !== oppId) return { ourId, oppId };
  const alt = fallbackTeamIds.find((id) => id !== ourId);
  return { ourId, oppId: alt ?? oppId };
}

/** Exact 90% Wilson score confidence interval for binomial proportion k/n (z = 1.6448536). */
export function wilsonInterval90(k: number, n: number): [number, number] {
  if (n <= 0) return [0, 0];
  const clampedK = Math.max(0, Math.min(n, k));
  const p = clampedK / n;
  const z = 1.6448536;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return [
    Math.max(0, Number((center - half).toFixed(4))),
    Math.min(1, Number((center + half).toFixed(4))),
  ];
}

function gradeFromSample(n: number): "strong" | "moderate" | "low_sample" {
  if (n >= 16) return "strong";
  if (n >= 8) return "moderate";
  return "low_sample";
}

/**
 * Shared Fearless Bo5 pool cliff calculator used across Prep Brief, Bo5 Series Plan, and Live Draft.
 * Computes remaining 3+ game comfort picks entering Games 1..5 given planned or burned champions.
 */
export function computeFearlessRoleCliff(
  lineup: Record<Role, PlayerProfile>,
  plans: Bo5GamePlan[]
): RoleFearlessCliff[] {
  return ROLES.map((role) => {
    const pl = lineup[role];
    const comfortEntries = (pl?.pool ?? []).filter((p) => p.games >= 3);
    const totalComfort = comfortEntries.length;
    const byGameRemaining = plans.map((_, idx) => {
      const burnedBefore = new Set<string>();
      for (let prev = 0; prev < idx; prev++) {
        for (const r of ROLES) {
          if (plans[prev]?.ourPicks?.[r]) burnedBefore.add(plans[prev].ourPicks[r]!);
          if (plans[prev]?.oppExpected?.[r]) burnedBefore.add(plans[prev].oppExpected[r]!);
        }
      }
      return comfortEntries.filter((p) => !burnedBefore.has(p.champion)).length;
    });

    let cliffGame: number | null = null;
    for (let gi = 0; gi < byGameRemaining.length; gi++) {
      if (byGameRemaining[gi] <= 2) {
        cliffGame = gi + 1;
        break;
      }
    }

    const receiptSet = new Set<number>();
    for (const entry of (pl?.pool ?? []).slice(0, 3)) {
      for (const id of entry.receipt_ids ?? []) receiptSet.add(id);
    }

    return {
      role,
      playerName: pl?.player_name ?? role.toUpperCase(),
      totalComfort,
      playedDistinct: pl?.played_distinct ?? (pl?.pool?.length ?? 0),
      byGameRemaining,
      cliffGame,
      topChamps: (pl?.pool ?? []).slice(0, 3).map((p) => p.champion),
      playerGames: pl?.games ?? 0,
      playerWins: pl?.wins ?? 0,
      receiptIds: Array.from(receiptSet).slice(0, 8),
    };
  });
}

/**
 * Live Fearless pressure per role for the current draft board (burnedFearless + current game bans/picks).
 */
export function computeLiveFearlessPressure(
  lineup: Record<Role, PlayerProfile>,
  unavailable: Set<string>
): LiveRolePressure[] {
  return ROLES.map((role) => {
    const pl = lineup[role];
    const comfortEntries = (pl?.pool ?? []).filter((p) => p.games >= 3);
    const totalComfort = comfortEntries.length;
    const remainingComfort = comfortEntries.filter((p) => !unavailable.has(p.champion)).length;
    const status: LiveRolePressure["status"] =
      remainingComfort <= 2 ? "critical" : remainingComfort <= 4 ? "tight" : "safe";
    return {
      role,
      playerName: pl?.player_name ?? role.toUpperCase(),
      totalComfort,
      remainingComfort,
      status,
    };
  });
}

function fullRoleName(role: Role, locale: Locale): string {
  if (locale === "tr") {
    const map: Record<Role, string> = {
      top: "üst",
      jungle: "orman",
      mid: "orta",
      bot: "alt",
      support: "destek",
    };
    return map[role];
  }
  const map: Record<Role, string> = {
    top: "top",
    jungle: "jungle",
    mid: "mid",
    bot: "bot",
    support: "support",
  };
  return map[role];
}

function lanePlainName(lane: "top" | "mid" | "bot", locale: Locale): string {
  if (locale === "tr") {
    return lane === "top" ? "üst koridora" : lane === "mid" ? "orta koridora" : "alt koridora";
  }
  return lane === "top" ? "top lane" : lane === "mid" ? "mid lane" : "bot lane";
}

function sideOrderLabel(
  key: "blue_fp" | "blue_sp" | "red_fp" | "red_sp",
  locale: Locale
): string {
  if (locale === "tr") {
    const map = {
      blue_fp: "Mavi + 1. Seçim",
      blue_sp: "Mavi + 2. Seçim",
      red_fp: "Kırmızı + 1. Seçim",
      red_sp: "Kırmızı + 2. Seçim",
    };
    return map[key];
  }
  const map = {
    blue_fp: "Blue + 1st Pick",
    blue_sp: "Blue + 2nd Pick",
    red_fp: "Red + 1st Pick",
    red_sp: "Red + 2nd Pick",
  };
  return map[key];
}

function scenarioForSideKey(key: "blue_fp" | "blue_sp" | "red_fp" | "red_sp"): ScenarioKey {
  if (key === "red_fp") return "red_fp";
  if (key === "blue_fp") return "first_pick";
  if (key === "blue_sp") return "blue";
  return "red";
}

function matchingGameLogIndices(
  gameLog: GameLogTuple[],
  predicate: (row: GameLogTuple) => boolean,
  limit = 10
): number[] {
  const out: number[] = [];
  for (let i = gameLog.length - 1; i >= 0 && out.length < limit; i--) {
    if (predicate(gameLog[i])) out.push(i);
  }
  return out;
}

export interface BuildOpponentBriefParams {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup?: Record<Role, PlayerProfile>;
  oppLineup?: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  teamsIndex: TeamsIndexBundle;
  locale: Locale;
  bo5Plans?: Bo5GamePlan[];
}

/**
 * Pure deterministic 60-Second Opponent Brief generator ($0 runtime, zero LLM, strictly backed by GRID aggregates).
 * Produces 5 plain-language coach bullets (Ban, Protect, Side/Order, Early Game, Fearless) with clickable k/n evidence.
 */
export function buildOpponentBrief({
  ourTeam,
  oppTeam,
  ourLineup: ourLineupIn,
  oppLineup: oppLineupIn,
  model,
  locale,
  bo5Plans,
}: BuildOpponentBriefParams): BriefItem[] {
  const isTr = locale === "tr";
  const ourLineup = ourLineupIn ?? ourTeam.active_lineup;
  const oppLineup = oppLineupIn ?? oppTeam.active_lineup;
  const items: BriefItem[] = [];

  // ── 1. BAN — Priority Denials against opponent ─────────────────────────────
  const allDenials = oppTeam.how_to_win.filter(
    (c) => c.type === "priority_denial" && Boolean(c.champion) && (c.with_n ?? 0) > 0
  );
  const qualifiedDenials = allDenials.filter((c) => (c.with_n ?? 0) >= 4);
  const denialPool = qualifiedDenials.length > 0 ? qualifiedDenials : allDenials;

  const primaryDenial = denialPool[0];
  const secondaryDenial =
    denialPool.find(
      (c) => c.champion !== primaryDenial?.champion && c.role !== primaryDenial?.role
    ) ?? denialPool.find((c) => c.champion !== primaryDenial?.champion);

  if (primaryDenial && primaryDenial.champion) {
    const k1 = primaryDenial.with_k ?? 0;
    const n1 = primaryDenial.with_n ?? 1;
    const wr1 = Math.round((primaryDenial.with_wr ?? k1 / n1) * 100);
    const dropPp = Math.round((primaryDenial.wr_drop_when_denied ?? 0) * 100);
    const w90 = primaryDenial.wilson_90 ?? wilsonInterval90(k1, n1);
    const grade = n1 < 4 ? "low_sample" : primaryDenial.grade;

    const champs = [primaryDenial.champion];
    let headline: string;
    let detail: string;

    if (secondaryDenial && secondaryDenial.champion) {
      champs.push(secondaryDenial.champion);
      const k2 = secondaryDenial.with_k ?? 0;
      const n2 = secondaryDenial.with_n ?? 1;
      const wr2 = Math.round((secondaryDenial.with_wr ?? k2 / n2) * 100);
      const r1 = fullRoleName(primaryDenial.role, locale);
      const r2 = fullRoleName(secondaryDenial.role, locale);

      headline = isTr
        ? `${trGenitive(primaryDenial.player_name)} ${trPossessed(primaryDenial.champion)} ve ${trGenitive(secondaryDenial.player_name)} ${trAccusative(secondaryDenial.champion)} yasakla`
        : `Ban ${primaryDenial.player_name}'s ${primaryDenial.champion} & ${secondaryDenial.player_name}'s ${secondaryDenial.champion}`;

      detail = isTr
        ? `${primaryDenial.player_name} ${primaryDenial.champion} ile ${k1}/${n1} (%${wr1}${dropPp >= 5 ? `, kapatılınca −${dropPp} puan` : ""}), ${secondaryDenial.player_name} ${secondaryDenial.champion} ile ${k2}/${n2} (%${wr2}) kazanıyor. İkisi kapanınca ${trGenitive(oppTeam.team_name)} ${r1}–${r2} konforu daralıyor.${n1 < 4 ? " (Düşük örneklem)" : ""}`
        : `${primaryDenial.player_name} is ${k1}/${n1} (${wr1}% win rate${dropPp >= 5 ? `, team drops −${dropPp}pp when denied` : ""}) on ${primaryDenial.champion}, and ${secondaryDenial.player_name} is ${k2}/${n2} (${wr2}%) on ${secondaryDenial.champion}. Removing both immediately squeezes ${oppTeam.team_name}'s ${r1}–${r2} comfort.${n1 < 4 ? " (Low sample)" : ""}`;
    } else {
      headline = isTr
        ? `${trGenitive(primaryDenial.player_name)} ${trAccusative(primaryDenial.champion)} ilk fazda kapat`
        : `Ban ${primaryDenial.player_name}'s ${primaryDenial.champion} in Phase 1`;
      detail = isTr
        ? `${primaryDenial.player_name} bu şampiyonla ${k1}/${n1} (%${wr1}) kazanıyor${dropPp >= 5 ? ` ve kapatıldığında takımın kazanma oranı ${dropPp} puan düşüyor` : ""}.${n1 < 4 ? " (Düşük örneklem)" : ""}`
        : `${primaryDenial.player_name} holds ${k1}/${n1} (${wr1}% win rate) on ${primaryDenial.champion}${dropPp >= 5 ? `, and ${oppTeam.team_name}'s win rate drops ${dropPp}pp when it is denied` : ""}.${n1 < 4 ? " (Low sample)" : ""}`;
    }

    const secondaryGroup: EvidenceSecondaryGroup | undefined =
      secondaryDenial && secondaryDenial.champion
        ? {
            title: isTr
              ? `${secondaryDenial.player_name} · ${secondaryDenial.champion}`
              : `${secondaryDenial.player_name}'s ${secondaryDenial.champion}`,
            champion: secondaryDenial.champion,
            receiptIds: secondaryDenial.receipt_ids ?? [],
            totalK: secondaryDenial.with_k ?? 0,
            totalN: secondaryDenial.with_n ?? 0,
            totalLabel: isTr
              ? `${secondaryDenial.with_k ?? 0}/${secondaryDenial.with_n ?? 0} galibiyet`
              : `${secondaryDenial.with_k ?? 0}/${secondaryDenial.with_n ?? 0} wins`,
          }
        : undefined;

    items.push({
      kind: "ban",
      tag: isTr ? "YASAKLA" : "BAN",
      headline,
      detail,
      champions: champs,
      evidence: {
        k: k1,
        n: n1,
        wilson90: w90,
        grade,
        label: isTr ? `${k1}/${n1} galibiyet` : `${k1}/${n1} wins`,
        teamName: oppTeam.team_name,
        champion: primaryDenial.champion,
        receiptIds: primaryDenial.receipt_ids ?? [],
        gameLog: oppTeam.game_log,
        secondaryGroup,
      },
      drillDown: {
        workspace: "scouting",
        subTab: "flow",
        champion: primaryDenial.champion,
        label: isTr ? "Ban akışını gör →" : "See ban habits →",
      },
    });
  } else {
    // Safe fallback from scenario champion_picks (guarantees n > 0 for every team)
    const fallbackPicks = [...(oppTeam.explorer.scenarios.all?.champion_picks ?? [])]
      .filter((c) => c.picks > 0)
      .sort((a, b) => b.picks * b.wr - a.picks * a.wr);
    const topPick = fallbackPicks[0];
    if (topPick) {
      const wr = Math.round(topPick.wr * 100);
      items.push({
        kind: "ban",
        tag: isTr ? "YASAKLA" : "BAN",
        headline: isTr
          ? `${trGenitive(topPick.player)} ${topPick.champion} önceliğini kontrol et`
          : `Contest ${topPick.player}'s ${topPick.champion} priority`,
        detail: isTr
          ? `${oppTeam.team_name} ${topPick.champion} ile ${topPick.wins}/${topPick.picks} (%${wr}) oynuyor. İlk fazda cevap planın yoksa yasakla.`
          : `${oppTeam.team_name} is ${topPick.wins}/${topPick.picks} (${wr}%) with ${topPick.champion}. Ban it in Phase 1 unless you have a prepared lane answer.`,
        champions: [topPick.champion],
        evidence: {
          k: topPick.wins,
          n: topPick.picks,
          wilson90: wilsonInterval90(topPick.wins, topPick.picks),
          grade: gradeFromSample(topPick.picks),
          label: isTr ? `${topPick.wins}/${topPick.picks} maç` : `${topPick.wins}/${topPick.picks} games`,
          teamName: oppTeam.team_name,
          champion: topPick.champion,
          receiptIds: topPick.receipt_ids ?? [],
          gameLog: oppTeam.game_log,
        },
        drillDown: {
          workspace: "scouting",
          subTab: "flow",
          champion: topPick.champion,
          label: isTr ? "Ban akışını gör →" : "See ban habits →",
        },
      });
    }
  }

  // ── 2. PROTECT — Our most target-banned active starter pick ────────────────
  const starterNames = new Set(Object.values(ourLineup).map((p) => p.player_name));
  const activeProtects = ourTeam.protect_our_picks.filter(
    (p) => starterNames.has(p.player_name) && p.games_n > 0
  );
  const protectCandidates = (activeProtects.length > 0 ? activeProtects : ourTeam.protect_our_picks)
    .filter((p) => p.games_n > 0)
    .slice()
    .sort((a, b) => {
      // Prioritize highest opponent ban-rate with solid sample size
      const scoreA = a.ban_against_rate + (a.games_n >= 40 ? 0.03 : 0);
      const scoreB = b.ban_against_rate + (b.games_n >= 40 ? 0.03 : 0);
      return scoreB - scoreA;
    });

  const topProtect = protectCandidates[0];
  const secondProtect = protectCandidates.find((p) => p.champion !== topProtect?.champion);

  if (topProtect) {
    const ratePct = Math.round(topProtect.ban_against_rate * 100);
    const excessPp = Math.round(topProtect.excess_ban_rate * 100);
    const protectChamps = [topProtect.champion];
    if (secondProtect) protectChamps.push(secondProtect.champion);

    const secondNoteEn = secondProtect
      ? ` ${secondProtect.player_name}'s ${secondProtect.champion} (${Math.round(secondProtect.ban_against_rate * 100)}%) is your backup protection priority.`
      : "";
    const secondNoteTr = secondProtect
      ? ` ${trGenitive(secondProtect.player_name)} ${trPossessed(secondProtect.champion)} (%${Math.round(secondProtect.ban_against_rate * 100)}) ikinci hedef ban mıknatısı.`
      : "";

    items.push({
      kind: "protect",
      tag: isTr ? "KORU" : "PROTECT",
      headline: isTr
        ? `${trGenitive(topProtect.player_name)} ${topProtect.champion} seçimini erken koru`
        : `Protect ${topProtect.player_name}'s ${topProtect.champion} early`,
      detail: isTr
        ? `Rakipler ${trAccusative(topProtect.champion)} maçların %${ratePct}'ünde hedef banlıyor (${topProtect.banned_against_k}/${topProtect.games_n}, genel metadan +${excessPp} puan fazla). 1. Seçim sende ise erken al ya da ilk rotasyonda koru.${secondNoteTr}`
        : `Opponents target-ban ${topProtect.champion} in ${ratePct}% of games (${topProtect.banned_against_k}/${topProtect.games_n}, +${excessPp}pp above global meta). Take it on 1st Pick or lock it early if left open.${secondNoteEn}`,
      champions: protectChamps,
      evidence: {
        k: topProtect.banned_against_k,
        n: topProtect.games_n,
        wilson90: topProtect.wilson_90 ?? wilsonInterval90(topProtect.banned_against_k, topProtect.games_n),
        grade: gradeFromSample(topProtect.games_n),
        label: isTr
          ? `${topProtect.banned_against_k}/${topProtect.games_n} ban`
          : `${topProtect.banned_against_k}/${topProtect.games_n} banned`,
        teamName: ourTeam.team_name,
        champion: topProtect.champion,
        receiptIds: topProtect.receipt_ids ?? [],
        gameLog: ourTeam.game_log,
      },
      drillDown: {
        workspace: "scouting",
        subTab: "overview",
        champion: topProtect.champion,
        label: isTr ? "Korumayı incele →" : "See protection plan →",
      },
    });
  } else {
    // Fallback to our highest-volume winning comfort pick
    const bestStarterPick = Object.values(ourLineup)
      .flatMap((pl) => pl.pool.map((entry) => ({ pl, entry })))
      .filter(({ entry }) => entry.games >= 2)
      .sort((a, b) => b.entry.wins - a.entry.wins || b.entry.games - a.entry.games)[0];

    if (bestStarterPick) {
      const { pl, entry } = bestStarterPick;
      items.push({
        kind: "protect",
        tag: isTr ? "KORU" : "PROTECT",
        headline: isTr
          ? `${trGenitive(pl.player_name)} ${entry.champion} konforunu koru`
          : `Anchor early draft around ${pl.player_name}'s ${entry.champion}`,
        detail: isTr
          ? `${pl.player_name} ${entry.champion} ile ${entry.wins}/${entry.games} (%${Math.round(entry.raw_wr * 100)}) kazanıyor. İlk fazda güvenilir açılış kartın.`
          : `${pl.player_name} is ${entry.wins}/${entry.games} (${Math.round(entry.raw_wr * 100)}%) on ${entry.champion} — your cleanest comfort anchor in Phase 1.`,
        champions: [entry.champion],
        evidence: {
          k: entry.wins,
          n: entry.games,
          wilson90: entry.wilson_90 ?? wilsonInterval90(entry.wins, entry.games),
          grade: gradeFromSample(entry.games),
          label: isTr ? `${entry.wins}/${entry.games} maç` : `${entry.wins}/${entry.games} games`,
          teamName: ourTeam.team_name,
          champion: entry.champion,
          receiptIds: entry.receipt_ids ?? [],
          gameLog: ourTeam.game_log,
        },
        drillDown: {
          workspace: "scouting",
          subTab: "roster",
          champion: entry.champion,
          label: isTr ? "Kadroyu gör →" : "See roster pools →",
        },
      });
    }
  }

  // ── 3. SIDE / ORDER — 2026 First Selection Matrix ──────────────────────────
  const mat = oppTeam.explorer.side_order_matrix;
  const fs = oppTeam.coach_dna.first_selection_2026;
  const cells = (
    ["red_fp", "blue_fp", "red_sp", "blue_sp"] as const
  )
    .map((key) => ({ key, ...mat[key] }))
    .filter((c) => c.games > 0);

  if (cells.length > 0) {
    const redFp = mat.red_fp;
    const highVolCells = cells.filter((c) => c.games >= 6);
    const pool = highVolCells.length > 0 ? highVolCells : cells;

    // Prefer calling out dangerous Red + 1st Pick if opponent actually thrives there with real sample
    const highlightRedFp =
      redFp.games >= 6 &&
      redFp.wr >= 0.6 &&
      ((fs.red_side_first_pick_rate ?? 0) >= 0.45 || redFp.wr >= mat.blue_sp.wr + 0.05);

    const bestCell = highlightRedFp
      ? { key: "red_fp" as const, ...redFp }
      : [...pool].sort((a, b) => b.wr - a.wr || b.games - a.games)[0];

    const weakestCell = [...pool]
      .filter((c) => c.key !== bestCell.key)
      .sort((a, b) => a.wr - b.wr || b.games - a.games)[0];

    const bestPct = Math.round(bestCell.wr * 100);
    const bestLosses = bestCell.games - bestCell.wins;
    const bestLabel = sideOrderLabel(bestCell.key, locale);

    const sideChar: "B" | "R" = bestCell.key.startsWith("blue") ? "B" : "R";
    const fpBit: 0 | 1 = bestCell.key.endsWith("fp") ? 1 : 0;
    const receipts = matchingGameLogIndices(
      oppTeam.game_log,
      (row) => row[3] === sideChar && row[4] === fpBit,
      10
    );

    const postLossNoteEn =
      fs.post_loss_opportunities >= 4 && fs.retained_first_pick_rate !== null
        ? ` After a loss, they take 1st Pick ${Math.round(fs.retained_first_pick_rate * 100)}% of the time.`
        : "";
    const postLossNoteTr =
      fs.post_loss_opportunities >= 4 && fs.retained_first_pick_rate !== null
        ? ` Mağlubiyet sonrası %${Math.round(fs.retained_first_pick_rate * 100)} oranla 1. Seçimi alıyorlar.`
        : "";

    const oppHasDangerousSide = bestCell.wr >= 0.5;
    // Align Prep Brief directly with the exact symmetric 2026 RoFS 2-Stage Minimax solver
    // so Prep Brief and Stage Whiteboard / Scouting RoFS Minimax NEVER give contradictory orders!
    const rofsSolution = solve2026RoFsMinimax({
      ourTeam,
      oppTeam,
      gameNumber: 1,
      selector: "us",
      model,
      locale,
    });
    const rec = rofsSolution.recommended;
    const recFloorPct = (rec.ourMinimaxProb * 100).toFixed(1);
    const denialMatchesMinimax =
      (bestCell.key.endsWith("fp") && rec.choiceId === "first_pick") ||
      (bestCell.key === "blue_sp" && rec.choiceId === "blue_map") ||
      (bestCell.key === "red_sp" && (rec.choiceId === "second_pick" || rec.choiceId === "red_map"));

    const minimaxDirectiveEn = denialMatchesMinimax
      ? `${rec.choiceLabel} (Minimax optimal, ${recFloorPct}% floor) so they cannot open on ${bestLabel}.`
      : `Minimax optimal Stage-1 call is "${rec.choiceLabel}" (${recFloorPct}% floor → ${rec.resultingCellLabel}; ${rec.oppCounterLabel}) while respecting their ${bestLabel} split.`;
    const minimaxDirectiveTr = denialMatchesMinimax
      ? `Seçim hakkı sende iken "${rec.choiceLabel}" al (Minimax optimal, %${recFloorPct} taban) — böylece ${bestLabel} düzenine giremezler.`
      : `Minimax optimal 1. aşama hamlesi "${rec.choiceLabel}" (%${recFloorPct} taban → ${rec.resultingCellLabel}; ${rec.oppCounterLabel}) — ${bestLabel} güçlerine dikkat et.`;

    const weakNoteEn =
      weakestCell && weakestCell.games >= 5
        ? ` Their softest split is ${sideOrderLabel(weakestCell.key, locale)} (${Math.round(weakestCell.wr * 100)}%, ${weakestCell.wins}–${weakestCell.games - weakestCell.wins}).`
        : "";
    const weakNoteTr =
      weakestCell && weakestCell.games >= 5
        ? ` En zayıf düzenleri ${sideOrderLabel(weakestCell.key, locale)} (%${Math.round(weakestCell.wr * 100)}, ${weakestCell.wins}–${weakestCell.games - weakestCell.wins}).`
        : "";

    const headlineEn =
      oppHasDangerousSide && denialMatchesMinimax
        ? `Deny ${oppTeam.team_name} ${bestLabel} → ${rec.choiceLabel}`
        : oppHasDangerousSide
          ? `${rec.choiceLabel} vs ${oppTeam.team_name} (Watch ${bestLabel})`
          : `${rec.choiceLabel} vs ${oppTeam.team_name}`;
    const headlineTr =
      oppHasDangerousSide && denialMatchesMinimax
        ? `${trDative(oppTeam.team_name)} ${bestLabel} bırakma → ${rec.choiceLabel}`
        : oppHasDangerousSide
          ? `${oppTeam.team_name} karşısında ${rec.choiceLabel} (${bestLabel} dikkat)`
          : `${oppTeam.team_name} karşısında ${rec.choiceLabel}`;

    const detailEn = oppHasDangerousSide
      ? `${oppTeam.team_name} is ${bestCell.wins}–${bestLosses} (${bestPct}%) on ${bestLabel}.${postLossNoteEn} ${minimaxDirectiveEn}${weakNoteEn}${bestCell.games < 4 ? " (Low sample)" : ""}`
      : `${oppTeam.team_name} struggles across every side/order split (peak ${bestPct}%, ${bestCell.wins}–${bestLosses} on ${bestLabel}).${postLossNoteEn} ${minimaxDirectiveEn}${bestCell.games < 4 ? " (Low sample)" : ""}`;
    const detailTr = oppHasDangerousSide
      ? `${oppTeam.team_name} ${bestLabel} oynarken ${bestCell.wins}–${bestLosses} (%${bestPct}).${postLossNoteTr} ${minimaxDirectiveTr}${weakNoteTr}${bestCell.games < 4 ? " (Düşük örneklem)" : ""}`
      : `${oppTeam.team_name} tüm taraf/sıra düzenlerinde %50 altında kalıyor (en iyi %${bestPct}, ${bestCell.wins}–${bestLosses} · ${bestLabel}).${postLossNoteTr} ${minimaxDirectiveTr}${bestCell.games < 4 ? " (Düşük örneklem)" : ""}`;

    items.push({
      kind: "side",
      tag: isTr ? "TARAF / SIRA" : "SIDE / ORDER",
      headline: isTr ? headlineTr : headlineEn,
      detail: isTr ? detailTr : detailEn,
      champions: [],
      evidence: {
        k: bestCell.wins,
        n: bestCell.games,
        wilson90: wilsonInterval90(bestCell.wins, bestCell.games),
        grade: gradeFromSample(bestCell.games),
        label: isTr
          ? `${bestCell.wins}–${bestLosses} (%${bestPct})`
          : `${bestCell.wins}–${bestLosses} (${bestPct}%)`,
        teamName: oppTeam.team_name,
        receiptIds: receipts,
        gameLog: oppTeam.game_log,
      },
      drillDown: {
        workspace: "scouting",
        subTab: "flow",
        scenario: scenarioForSideKey(bestCell.key),
        label: isTr ? "Taraf matrisini gör →" : "See side matrix →",
      },
    });
  }

  // ── 4. MACRO — Early-game jungle start & first gank lane ───────────────────
  const jgStart = oppTeam.macro.jungle_start_top;
  const ganks = oppTeam.macro.first_gank_shares;
  const gankN = oppTeam.macro.first_gank_n;
  const junglerName = oppLineup.jungle?.player_name ?? (isTr ? `${oppTeam.team_name} ormancısı` : `${oppTeam.team_name}'s jungler`);

  if (jgStart && jgStart.n > 0) {
    const startsTop = jgStart.rate >= 0.5;
    const startK = startsTop ? jgStart.k : jgStart.n - jgStart.k;
    const startPct = Math.round((startK / jgStart.n) * 100);
    const startWilson = startsTop
      ? jgStart.wilson_90
      : wilsonInterval90(startK, jgStart.n);

    const gankPairs: Array<["top" | "mid" | "bot", number]> = [
      ["top", ganks.top],
      ["mid", ganks.mid],
      ["bot", ganks.bot],
    ];
    gankPairs.sort((a, b) => b[1] - a[1]);
    const [topGankLane, topGankShare] = gankPairs[0];
    const gankPct = Math.round(topGankShare * 100);

    const recentReceipts = matchingGameLogIndices(oppTeam.game_log, () => true, 10);

    const headline =
      gankN >= 5
        ? isTr
          ? `${junglerName} ${startsTop ? "üstten" : "alttan"} başlayıp %${gankPct} ${lanePlainName(topGankLane, locale)} iniyor`
          : `Track ${junglerName} ${startsTop ? "top-start" : "bot-start"} into ${lanePlainName(topGankLane, locale)} (${gankPct}%)`
        : isTr
          ? `${junglerName} %${startPct} ${startsTop ? "üst" : "alt"} kampta başlıyor`
          : `${junglerName} starts ${startsTop ? "top-side" : "bot-side"} camps ${startPct}% of games`;

    const detail =
      gankN >= 5
        ? isTr
          ? `${junglerName} maçların %${startPct}'inde ${startsTop ? "üst" : "alt"} kampta başlıyor (${startK}/${jgStart.n}) ve ilk gankini %${gankPct} ${lanePlainName(topGankLane, locale)} atıyor (n=${gankN}). 3:00 öncesi ${lanePlainName(topGankLane, locale)} görüşünü hazır tut.`
          : `${junglerName} opens ${startsTop ? "top" : "bot"} camps in ${startPct}% of games (${startK}/${jgStart.n}) and hits ${lanePlainName(topGankLane, locale)} on ${gankPct}% of first ganks (n=${gankN}). Have river vision set on ${lanePlainName(topGankLane, locale)} before 3:00.`
        : isTr
          ? `${junglerName} maçların %${startPct}'inde ${startsTop ? "üst" : "alt"} kampta başlıyor (${startK}/${jgStart.n}). İlk 8:00 Voidgrubs oranı %${Math.round(oppTeam.macro.first_grubs.rate * 100)}.`
          : `${junglerName} starts ${startsTop ? "top" : "bot"} camps ${startPct}% of the time (${startK}/${jgStart.n}). Early 8:00 Voidgrubs control sits at ${Math.round(oppTeam.macro.first_grubs.rate * 100)}%.`;

    items.push({
      kind: "macro",
      tag: isTr ? "ERKEN OYUN" : "EARLY GAME",
      headline,
      detail,
      champions: oppLineup.jungle?.pool?.[0]?.champion ? [oppLineup.jungle.pool[0].champion] : [],
      evidence: {
        k: startK,
        n: jgStart.n,
        wilson90: startWilson,
        grade: gradeFromSample(jgStart.n),
        label: isTr ? `${startK}/${jgStart.n} başlangıç` : `${startK}/${jgStart.n} starts`,
        teamName: oppTeam.team_name,
        receiptIds: recentReceipts,
        gameLog: oppTeam.game_log,
      },
      drillDown: {
        workspace: "scouting",
        subTab: "macro",
        label: isTr ? "2D Vadi Makro Haritası →" : "2D Rift Macro Map →",
      },
    });
  }

  // ── 5. FEARLESS — Real opponent Bo5 pool cliff via enemyPoolCliff ──────────
  const effectivePlans =
    bo5Plans && bo5Plans.length === 5
      ? bo5Plans
      : autoFillBo5Series("comfort_first", ourTeam, oppTeam, model);
  const oppCliffs = computeFearlessRoleCliff(oppLineup, effectivePlans);
  const ourCliffs = computeFearlessRoleCliff(ourLineup, effectivePlans);

  const tightest = [...oppCliffs].sort((a, b) => {
    const rem4A = a.byGameRemaining[3] ?? a.totalComfort;
    const rem4B = b.byGameRemaining[3] ?? b.totalComfort;
    if (a.totalComfort !== b.totalComfort) return a.totalComfort - b.totalComfort;
    if (rem4A !== rem4B) return rem4A - rem4B;
    return (a.byGameRemaining[4] ?? 0) - (b.byGameRemaining[4] ?? 0);
  })[0];

  if (tightest) {
    const ourSameRole = ourCliffs.find((c) => c.role === tightest.role);
    const remG4 = tightest.byGameRemaining[3] ?? tightest.totalComfort;
    const remG5 = tightest.byGameRemaining[4] ?? tightest.totalComfort;
    const roleName = roleLabel(tightest.role, locale);
    const hitGame = tightest.cliffGame ?? (remG4 <= 3 ? 4 : 5);
    const ourEdgeEn =
      ourSameRole && ourSameRole.totalComfort > tightest.totalComfort
        ? ` ${ourSameRole.playerName} holds ${ourSameRole.totalComfort} comfort picks in the same lane, so dragging the series deep favors you.`
        : ` Pinching ${roleName} in Games 1–2 forces them onto off-comfort picks by Game ${hitGame}.`;
    const ourEdgeTr =
      ourSameRole && ourSameRole.totalComfort > tightest.totalComfort
        ? ` Aynı koridorda ${trGenitive(ourSameRole.playerName)} ${ourSameRole.totalComfort} konfor seçimi var; seriyi uzatmak sana avantaj.`
        : ` İlk 2 maçta ${fullRoleName(tightest.role, locale)} havuzunu sıkıştırmak onları Maç ${hitGame}'te konfor dışına iter.`;

    const denom = Math.max(1, tightest.playedDistinct, tightest.totalComfort);
    const kSafe = Math.min(tightest.totalComfort, denom);

    const hasDrop = remG4 < tightest.totalComfort || remG5 < tightest.totalComfort;
    const detailEn = hasDrop
      ? `${tightest.playerName} has ${tightest.totalComfort} proven comfort picks (3+ games), dropping to ${remG4} left by Game 4 and ${remG5} by Game 5.${ourEdgeEn}`
      : `${tightest.playerName} holds only ${tightest.totalComfort} proven comfort picks (3+ games) in ${roleName}; targeting ${roleName} early across Games 1–3 compresses their Game 4–5 pool.${ourEdgeEn}`;
    const detailTr = hasDrop
      ? `${trGenitive(tightest.playerName)} 3+ maçlık ${tightest.totalComfort} konfor şampiyonu var; Bo5 planında Maç 4'e ${remG4}, Maç 5'e ${remG5} tane kalıyor.${ourEdgeTr}`
      : `${trGenitive(tightest.playerName)} ${fullRoleName(tightest.role, locale)} havuzunda yalnızca ${tightest.totalComfort} kanıtlı (3+ maç) konfor şampiyonu var; Maç 1–3'te bu rolü hedeflemek Maç 4–5 havuzunu daraltır.${ourEdgeTr}`;

    items.push({
      kind: "fearless",
      tag: isTr ? "FEARLESS" : "FEARLESS",
      headline: isTr
        ? `${trGenitive(tightest.playerName)} (${roleName}) konfor havuzu Maç ${hitGame}'te daralıyor`
        : `Pinch ${tightest.playerName} (${roleName}) — pool thins by Game ${hitGame}`,
      detail: isTr ? detailTr : detailEn,
      champions: tightest.topChamps.slice(0, 2),
      evidence: {
        k: kSafe,
        n: denom,
        grade: gradeFromSample(Math.max(tightest.playerGames, denom)),
        label: isTr
          ? `${tightest.totalComfort} konfor · ${tightest.playerGames}m`
          : `${tightest.totalComfort} comfort · ${tightest.playerGames}g`,
        teamName: oppTeam.team_name,
        champion: tightest.topChamps[0],
        receiptIds: tightest.receiptIds,
        gameLog: oppTeam.game_log,
      },
      drillDown: {
        workspace: "plan",
        role: tightest.role,
        label: isTr ? "Seri planını aç →" : "Open series plan →",
      },
    });
  }

  return items;
}

export function formatBriefMarkdown({
  ourTeam,
  oppTeam,
  items,
  locale,
  h2h,
  coachNotes,
  scrimIntel,
}: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  items: BriefItem[];
  locale: Locale;
  h2h?: H2HOpponentRecord;
  coachNotes?: CoachNote[];
  scrimIntel?: ScrimIntelEntry[];
}): string {
  const isTr = locale === "tr";
  const header = isTr
    ? `# d-Rift 60 Saniyelik Rakip Brifingi: ${ourTeam.team_name} vs ${oppTeam.team_name}`
    : `# d-Rift 60-Second Matchup Brief: ${ourTeam.team_name} vs ${oppTeam.team_name}`;
  const meta = isTr
    ? `Rakip Koç: ${oppTeam.coach_dna.active_regime.head_coach} | Elo: ${Math.round(ourTeam.elo)} vs ${Math.round(oppTeam.elo)}${h2h ? ` | H2H: ${h2h.series_wins}–${h2h.series_losses} seri (${h2h.wins}G–${h2h.games - h2h.wins}M)` : ""}`
    : `Opponent Coach: ${oppTeam.coach_dna.active_regime.head_coach} | Elo: ${Math.round(ourTeam.elo)} vs ${Math.round(oppTeam.elo)}${h2h ? ` | H2H: ${h2h.series_wins}–${h2h.series_losses} series (${h2h.wins}W–${h2h.games - h2h.wins}L)` : ""}`;

  const lines = [
    header,
    meta,
    "",
    ...items.map(
      (item, idx) =>
        `${idx + 1}. **[${item.tag}] ${item.headline}** (${item.evidence.label})\n   ${item.detail}`
    ),
  ];

  if (scrimIntel && scrimIntel.length > 0) {
    lines.push("", isTr ? "## Scrim / Gizli Pick İstihbaratı" : "## Scrim / Pocket-Pick Intel");
    for (const entry of scrimIntel) {
      const badge =
        entry.threat === "must_ban"
          ? isTr
            ? "MUTLAK BAN"
            : "MUST-BAN"
          : isTr
            ? "RADAR"
            : "WATCH";
      lines.push(
        `- [${badge}] ${entry.playerName} (${roleLabel(entry.role, locale)}) — ${entry.champion}${entry.note ? `: ${entry.note}` : ""}`
      );
    }
  }

  if (coachNotes && coachNotes.length > 0) {
    lines.push("", isTr ? "## Koç Notları" : "## Coach Notes");
    for (const note of coachNotes.slice(0, 5)) {
      lines.push(`- [${note.target}] ${note.text}`);
    }
  }

  return lines.join("\n");
}
