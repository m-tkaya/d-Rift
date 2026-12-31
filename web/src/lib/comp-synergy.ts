import type {
  ChampionModelEntry,
  DraftModelBundle,
  Locale,
  Role,
} from "./types";

const ROLES: readonly Role[] = ["top", "jungle", "mid", "bot", "support"];

export interface CompSynergySideSummary {
  score: number; // 0..10
  botSupLabel: string | null;
  botSupTone: "strong" | "ok" | "warning" | null;
  teamSupLabel: string | null;
  teamSupTone: "strong" | "ok" | "warning" | null;
  highlights: string[];
  warnings: string[];
}

export interface CompSynergyComparison {
  ready: boolean;
  ours: CompSynergySideSummary;
  opp: CompSynergySideSummary;
  winner: "ours" | "opp" | "even";
}

export interface IncrementalSynergyResult {
  /** Clamped proportional tactical delta in [-2.2, +1.85] for pick scoring. */
  delta: number;
  /** Concise positive badges unlocked by this candidate (5v5 combo, Bot-Sup, cross-role, etc.). */
  badges: string[];
  /** Optional structural / synergy warning if this pick creates a clash. */
  warning?: string;
  /** Dominant driver category for AI Opponent reasoning & UI pills. */
  driver?: "bot_sup" | "wombo" | "team_mech" | "cross_role" | "economy";
}

/** True primary frontline tank (strictly frontline >= 3; excludes Rakan=1, Blitzcrank/Thresh=1, bruisers=2). */
export function isTruePrimaryTank(cm: ChampionModelEntry | undefined): boolean {
  return Boolean(cm && cm.frontline >= 3);
}

/** True primary carry DPS threat (excludes primary tanks AND low-DPS utility wardens like Galio). */
export function isTrueCarryThreat(cm: ChampionModelEntry | undefined): boolean {
  if (!cm) return false;
  if (isTruePrimaryTank(cm)) return false;
  if (cm.damage !== "AD" && cm.damage !== "AP" && cm.damage !== "MIX") return false;
  if (cm.frontline >= 2 && cm.peel >= 3 && (cm.tank_shred ?? 1) <= 1) return false;
  return true;
}

/** Unified proven-comfort definition shared across Prep Brief, Fearless Bo3/Bo5, Role Pinch, Between-Game & Expectimax. */
export function isProvenComfort(entry: { games: number; raw_wr: number } | undefined): boolean {
  return Boolean(entry && entry.games >= 3 && entry.raw_wr >= 0.45);
}

/** Played at pro level in this role (1.5%+ of games) this season or recently; keeps rare real flexes assignable. */
export function isKnownProRole(cm: ChampionModelEntry | undefined, role: Role): boolean {
  return Math.max(cm?.active_role_probs[role] ?? 0, cm?.role_probs[role] ?? 0) >= 0.015;
}

/**
 * Single Source of Truth pro-role legality check shared across 5-Axis, Comp Synergy, Win Guard, and Linter.
 * Exempts empirical >=1.5% pro roles, canonical ontology `prior_roles` (e.g. Karma MID, Gragas JGL,
 * Taliyah JGL, Seraphine BOT, Sett MID), and active starter pockets (`>= 1` official stage game).
 */
export function isLegalProRole(
  champ: string,
  role: Role,
  model: DraftModelBundle,
  lineup?: Partial<Record<Role, { pool?: Array<{ champion: string; games: number }> }>>
): boolean {
  const cm = model.champions[champ];
  if (!cm) return true;
  if (isKnownProRole(cm, role)) return true;
  if (cm.prior_roles?.includes(role)) return true;
  const starterGames = lineup?.[role]?.pool?.find((p) => p.champion === champ)?.games ?? 0;
  return starterGames >= 1;
}

/**
 * Single Source of Truth structural comp analysis (unified 0.25 support damage weight,
 * Seraphine AP Bot awareness, multi-frontline bruiser/warden threshold `frontSum >= 5`,
 * Zero-ADC Double-AP detection, and starter-exempt off-role check).
 */
export function analyzeCompStructure(params: {
  picks: string[];
  roleMap: Partial<Record<Role, string>>;
  model: DraftModelBundle;
  lineup?: Partial<Record<Role, { pool?: Array<{ champion: string; games: number }> }>>;
}) {
  const { picks, roleMap, model, lineup } = params;
  const champToRole = new Map<string, Role>();
  for (const r of ROLES) {
    if (roleMap[r]) champToRole.set(roleMap[r]!, r);
  }
  let adW = 0;
  let apW = 0;
  let trueTanks = 0;
  let maxFront = 0;
  let frontSum = 0;
  let trueCarries = 0;
  const offRolePicks: Array<{ champ: string; role: Role; rp: number }> = [];

  for (const ch of picks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    const role = champToRole.get(ch);
    const isSup = role === "support";
    const dmgScale = isSup ? 0.25 : 1.0;
    const effectiveDmg =
      ch === "Seraphine" && role === "bot" ? "AP" : cm.damage;
    if (effectiveDmg === "AD") adW += dmgScale;
    else if (effectiveDmg === "AP") apW += dmgScale;
    else if (effectiveDmg === "MIX") {
      adW += 0.5 * dmgScale;
      apW += 0.5 * dmgScale;
    }
    if (isTruePrimaryTank(cm)) trueTanks++;
    if (cm.frontline > maxFront) maxFront = cm.frontline;
    frontSum += cm.frontline;
    if (!isSup && (isTrueCarryThreat(cm) || (ch === "Seraphine" && role === "bot"))) {
      trueCarries++;
    }
    if (role) {
      const rp = cm.active_role_probs[role] ?? 0;
      if (!isLegalProRole(ch, role, model, lineup)) {
        offRolePicks.push({ champ: ch, role, rp });
      }
    }
  }

  // Multi-frontline pro bruiser/warden comps (e.g. Gnar + J4 + Galio + Xayah + Rakan -> frontSum=7)
  // are NOT tankless, whereas 0 primary tank with thin total frontline (frontSum < 5 or maxFront <= 1) IS tankless.
  const isTankless = picks.length >= 5 && trueTanks === 0 && (frontSum < 5 || maxFront <= 1);
  const botChamp = roleMap.bot;
  const midChamp = roleMap.mid;
  const isZeroAdcDoubleAp = Boolean(
    botChamp &&
      midChamp &&
      (model.champions[botChamp]?.damage === "AP" || botChamp === "Seraphine") &&
      model.champions[midChamp]?.damage === "AP" &&
      adW <= 1.0
  );

  return {
    adW,
    apW,
    trueTanks,
    maxFront,
    frontSum,
    trueCarries,
    isTankless,
    isZeroAdcDoubleAp,
    offRolePicks,
  };
}

/** True AS / on-hit buff enchanters (excludes Soraka/Janna/Sona which have 0 AS/on-hit steroid). */
export const AA_BUFF_ENCHANTERS = new Set(["Lulu", "Milio", "Yuumi"]);
export const PASSIVE_ENCHANTERS = new Set(["Yuumi", "Sona", "Soraka", "Janna", "Nami", "Lulu", "Milio"]);
export const HEAL_SHIELD_ENCHANTERS = new Set(["Soraka", "Janna", "Sona", "Milio", "Lulu", "Nami", "Yuumi", "Taric", "Karma", "Seraphine"]);
export const ENGAGE_TANK_SUPS = new Set([
  "Nautilus", "Alistar", "Rell", "Leona", "Rakan", "Braum", "Poppy", "Tahm Kench", "Thresh", "Blitzcrank", "Maokai", "Amumu",
]);
/** True dive/hard-engage initiators (excludes peel/anti-dive wardens Braum, Poppy, Tahm Kench so Braum never gets labeled a dive initiator). */
export const HARD_DIVE_ENGAGE_SUPS = new Set([
  "Nautilus", "Alistar", "Rell", "Leona", "Rakan", "Blitzcrank", "Thresh", "Maokai", "Amumu",
]);
export const HARD_CC_ENGAGE_SUPS = new Set([
  "Nautilus", "Alistar", "Rell", "Leona", "Rakan", "Blitzcrank", "Thresh", "Maokai", "Amumu",
]);
export const POKE_PUSH_SUPS = new Set(["Karma", "Lux", "Bard", "Neeko", "Heimerdinger", "Zyra", "Vel'Koz"]);
export const HYPER_CARRY_BOTS = new Set(["Jinx", "Aphelios", "Kog'Maw", "Zeri", "Twitch", "Smolder", "Vayne", "Sivir", "Yunara"]);
export const ALLIN_CC_BOTS = new Set(["Kai'Sa", "Samira"]);
export const LUCIAN_ENABLERS = new Set(["Nami", "Milio", "Braum", "Sona", "Karma", "Yuumi"]);
export const PEEL_WARDEN_SUPS = new Set([
  "Braum", "Tahm Kench", "Renata Glasc", "Milio", "Lulu", "Poppy", "Janna", "Thresh", "Taric",
]);
export const KNOCKUP_ENABLERS = new Set([
  "Alistar", "Rakan", "Rell", "Ornn", "Gragas", "Wukong", "Jarvan IV", "Vi", "Diana", "Malphite",
  "Nautilus", "Poppy", "Azir", "Rek'Sai", "Sion", "Xin Zhao", "Zac", "Cho'Gath", "Braum", "Aatrox", "Blitzcrank", "Lee Sin",
  "Yone", "K'Sante", "Taliyah", "Sejuani", "Maokai", "Nami", "Janna",
  "Galio", "Gnar", "Orianna", "Thresh", "Kalista", "Lulu", "Sett", "Qiyana", "Zaahen", "Nilah", "Neeko", "Tahm Kench", "Zyra",
]);
export const RELIABLE_CC_SETUP = new Set([
  "Renekton", "Pantheon", "Twisted Fate", "Lissandra", "Galio", "Nautilus", "Leona", "Maokai",
  "Vi", "Ryze", "Annie", "Sejuani", "Braum", "Alistar", "Rell", "Skarner", "Poppy", "Amumu", "Malzahar", "Taliyah",
]);
/** True melee champions (incl. Rakan — officially changed from ranged to melee in Riot Patch 12.22, triggers Sejuani E; plus melee AP assassin Locke). */
export const MELEE_CHAMPS = new Set([
  "Aatrox", "Akali", "Alistar", "Ambessa", "Amumu", "Bel'Veth", "Blitzcrank", "Braum", "Briar",
  "Camille", "Cho'Gath", "Darius", "Diana", "Dr. Mundo", "Ekko", "Evelynn", "Fiora", "Fizz", "Galio",
  "Gangplank", "Garen", "Gnar", "Gragas", "Gwen", "Hecarim", "Illaoi", "Irelia", "Jarvan IV",
  "Jax", "K'Sante", "Kassadin", "Katarina", "Kayn", "Kha'Zix", "Kled", "Lee Sin", "Leona", "Lillia", "Locke",
  "Malphite", "Maokai", "Master Yi", "Mordekaiser", "Naafiri", "Nasus", "Nautilus", "Nilah",
  "Nocturne", "Nunu & Willump", "Olaf", "Ornn", "Pantheon", "Poppy", "Pyke", "Qiyana",
  "Rakan", "Rammus", "Rek'Sai", "Rell", "Renekton", "Rengar", "Riven", "Rumble", "Sejuani", "Sett",
  "Shaco", "Shen", "Shyvana", "Singed", "Sion", "Skarner", "Sylas", "Tahm Kench", "Talon",
  "Taric", "Trundle", "Tryndamere", "Udyr", "Vi", "Viego", "Volibear", "Warwick", "Wukong",
  "Xin Zhao", "Yasuo", "Yone", "Yorick", "Zaahen", "Zac", "Zed",
]);
export const BALL_DELIVERY_PARTNERS = new Set([
  "Jarvan IV", "Wukong", "Nocturne", "Vi", "Xin Zhao", "Maokai", "Rakan", "Alistar", "Ambessa", "Malphite",
  "Rell", "Sejuani", "Leona", "Nautilus", "Zac", "Camille", "Diana", "Hecarim", "Lee Sin", "Rek'Sai",
]);
export const PRIMARY_INITIATORS = new Set([
  "Ornn", "Alistar", "Rell", "Nautilus", "Sejuani", "Maokai", "Jarvan IV", "Vi", "Leona",
  "Rakan", "Amumu", "Skarner", "Wukong", "Malphite", "Nocturne", "Zac", "Neeko", "Annie", "Kennen", "Bard", "Blitzcrank",
]);
export const AOE_WOMBO_PAYOFFS = new Set([
  "Orianna", "Rumble", "Aurora", "Miss Fortune", "Ziggs", "Kennen", "Viktor", "Neeko", "Yone",
  "Galio", "Renata Glasc", "Anivia", "Brand", "Hwei", "Seraphine", "Cassiopeia", "Azir", "Jinx", "Aphelios", "Smolder", "Zyra", "Fiddlesticks",
]);
export const GLOBAL_COLLAPSE_CHAMPS = new Set([
  "Nocturne", "Twisted Fate", "Galio", "Shen", "Pantheon", "Taliyah", "Kai'Sa", "Gangplank", "Karthus",
]);
export const RESET_CARRIES = new Set(["Viego", "Jinx", "Tristana", "Kai'Sa", "Pyke", "Bel'Veth", "Katarina", "Locke", "Master Yi", "Samira"]);
export const BURST_PICK_ENABLERS = new Set([
  "Vi", "Pantheon", "Nautilus", "Lissandra", "Ahri", "Syndra", "LeBlanc", "Annie", "Maokai", "Blitzcrank", "Thresh", "Elise", "Leona",
]);
export const HIGH_ECON_CARRIES = new Set([
  "Gwen", "Fiora", "Jax", "Camille", "Jayce", "Ambessa", "Gangplank", "Kayle", "Vladimir", "Yorick", "Aurora",
  "Viego", "Kindred", "Graves", "Lillia", "Karthus", "Nidalee", "Bel'Veth", "Master Yi", "Evelynn", "Shyvana", "Zed", "Qiyana", "Kayn",
  "Azir", "Viktor", "Ryze", "Cassiopeia", "Syndra", "Yone", "Yasuo", "Smolder", "Tristana", "Corki", "Aurelion Sol", "Kassadin", "Akali", "Sylas", "Hwei", "Mel", "Locke",
  "Jinx", "Aphelios", "Kai'Sa", "Zeri", "Sivir", "Xayah", "Caitlyn", "Lucian", "Kalista", "Kog'Maw", "Vayne", "Draven", "Twitch", "Yunara", "Samira", "Nilah",
]);
export const CASTER_POKE_BOTS = new Set(["Ezreal", "Jhin", "Varus", "Miss Fortune", "Corki"]);
export const PURE_POKE_CHAMPS = new Set([
  "Jayce", "Varus", "Ezreal", "Ziggs", "Nidalee", "Xerath", "Vel'Koz", "Zoe", "Hwei", "Caitlyn", "Lux",
]);
export const HARD_DIVE_COMMIT = new Set([
  "Nocturne", "Vi", "Akali", "Leona", "Diana", "Camille", "Ambessa", "Kai'Sa", "Alistar", "Rell", "Rakan", "Wukong", "Jarvan IV", "Malphite", "Zac", "Samira", "Nilah", "Briar", "Hecarim",
]);
export const OBJECTIVE_ZONE_CONTROLLERS = new Set([
  "Anivia", "Orianna", "Rumble", "Viktor", "Taliyah", "Hwei", "Ziggs", "Aurora", "Maokai",
  "Renata Glasc", "Braum", "Azir", "Cassiopeia", "Zyra", "Brand", "Gangplank", "Heimerdinger", "Veigar", "Syndra",
  "Gragas", "Poppy", "Jarvan IV", "Bard", "Neeko", "Karma", "Seraphine",
  "Ornn", "Sejuani", "Leona", "Alistar", "Rell", "Skarner", "Amumu", "Malphite", "Sion", "Gnar",
  "Wukong", "Zac", "Kennen", "Fiddlesticks", "Swain",
]);
export const OBJECTIVE_BURN_DPS = new Set([
  "Azir", "Cassiopeia", "Kalista", "Kai'Sa", "Jinx", "Aphelios", "Kog'Maw", "Vayne", "Brand",
  "Zyra", "Lillia", "Vi", "Kindred", "Bel'Veth", "Master Yi", "Gwen", "Varus", "Sivir",
  "Tristana", "Xayah", "Smolder", "Yunara", "Karthus", "Heimerdinger", "Ryze", "Mordekaiser",
  "Caitlyn", "Ashe", "Corki", "Zeri", "Yone", "Yasuo", "Xin Zhao", "Miss Fortune",
  "Viego", "Trundle", "Nocturne",
]);
export const FARM_FRAGILE_JUNGLERS = new Set([
  "Lillia", "Karthus", "Viego", "Kindred", "Bel'Veth", "Shyvana", "Evelynn", "Master Yi", "Graves",
]);

function supChampIsPassiveEnchanter(ch: string): boolean {
  return ch === "Soraka" || ch === "Sona" || ch === "Janna";
}

export function evaluateBotSupDuo(
  botChamp: string,
  supChamp: string,
  enemyEngage: number,
  allies: string[],
  model: DraftModelBundle,
  _locale: Locale = "en"
): { delta: number; tone: "strong" | "ok" | "warning"; label: string; warning?: string } {
  const botCm = model.champions[botChamp];
  const supCm = model.champions[supChamp];
  if (!botCm || !supCm) {
    return { delta: 0, tone: "ok", label: `${botChamp} + ${supChamp}` };
  }

  let delta = 0;
  let note: string | null = null;
  let warning: string | undefined;

  // Check empirical GRID 2v2 synergy pair first
  const synHit = model.synergy_pairs.find(
    (s) =>
      s.games >= 5 &&
      s.lift >= 1.35 &&
      ((s.a === botChamp && s.b === supChamp) || (s.b === botChamp && s.a === supChamp))
  );
  if (synHit) {
    delta += Math.min(1.0, (synHit.lift - 1.0) * 0.65);
  }

  if (botChamp === "Xayah" && supChamp === "Rakan") {
    delta += 1.6;
    note = "Iconic Xayah + Rakan duo";
  } else if (botChamp === "Lucian") {
    if (LUCIAN_ENABLERS.has(supChamp)) {
      delta += 1.3;
      note = `Lucian + ${supChamp} passive synergy`;
    } else if (supCm.peel === 0 && supCm.engage <= 1) {
      delta -= 0.7;
    }
  } else if (botChamp === "Kalista") {
    if (
      ENGAGE_TANK_SUPS.has(supChamp) ||
      supChamp === "Renata Glasc" ||
      supChamp === "Neeko" ||
      supChamp === "Taric"
    ) {
      delta += 1.3;
      note = `Kalista R + ${supChamp} engage combo`;
    } else if (supChamp === "Yuumi" || supChamp === "Sona" || supChamp === "Soraka") {
      delta -= 1.8;
      warning = `Bot–Sup mismatch: ${supChamp} wastes Kalista R throw`;
    } else if (supCm.frontline === 0) {
      delta -= 1.25;
      warning = `Weak Bot–Sup: Kalista R wants an engage/frontline or Renata support instead of squishy ${supChamp}`;
    }
  } else if (botChamp === "Nilah") {
    // Nilah's passive amplifies ally heals/shields (+7.5% healing / +15% shielding) & shares XP — enchanters & Taric are S-tier!
    if (HEAL_SHIELD_ENCHANTERS.has(supChamp)) {
      delta += 1.3;
      note = `Nilah + ${supChamp} heal/shield passive synergy`;
    } else if (HARD_CC_ENGAGE_SUPS.has(supChamp)) {
      delta += 0.85;
      note = `Nilah + ${supChamp} melee all-in 2v2`;
    }
  } else if (ALLIN_CC_BOTS.has(botChamp)) {
    if (HARD_CC_ENGAGE_SUPS.has(supChamp)) {
      delta += 1.25;
      note = `${botChamp} + ${supChamp} hard-CC all-in`;
    } else if (supCm.frontline >= 2 && PEEL_WARDEN_SUPS.has(supChamp)) {
      delta += 1.05;
      note = `${botChamp} + ${supChamp} melee-warden all-in`;
    } else if (AA_BUFF_ENCHANTERS.has(supChamp) && supCm.engage <= 1) {
      delta -= 1.25;
      warning = `Weak Bot–Sup: ${botChamp} wants hard-CC engage, not low-CC ${supChamp}`;
    }
  } else if (botCm.damage === "AP") {
    if (AA_BUFF_ENCHANTERS.has(supChamp)) {
      delta -= 1.65;
      warning = `Bot–Sup mismatch: ${supChamp} AS/on-hit buffs are wasted on AP Bot (${botChamp})`;
    } else if (supChamp === "Braum") {
      const meleeCount = allies.filter((a) => a !== botChamp && a !== supChamp && MELEE_CHAMPS.has(a)).length;
      if (meleeCount < 2) {
        delta -= 1.05;
        warning = `Weak Bot–Sup: AP Bot (${botChamp}) stacks Braum passive too slowly`;
      }
    } else if (HARD_CC_ENGAGE_SUPS.has(supChamp) || POKE_PUSH_SUPS.has(supChamp)) {
      delta += 1.1;
      note = `AP Bot (${botChamp}) + ${supChamp} CC/push synergy`;
    }
  } else if (HYPER_CARRY_BOTS.has(botChamp)) {
    if (PEEL_WARDEN_SUPS.has(supChamp)) {
      delta += 1.25;
      note = `${botChamp} + ${supChamp} protect-the-carry`;
    } else if (HARD_DIVE_ENGAGE_SUPS.has(supChamp)) {
      delta += 0.9;
      note = `${botChamp} + ${supChamp} frontline engage / peel`;
    } else if ((supChamp === "Pyke" || supChamp === "Elise") && enemyEngage >= 7) {
      delta -= 1.5;
      warning = `Bot–Sup risk: ${botChamp} hyper-carry left exposed by 0-peel ${supChamp} vs dive`;
    }
  } else if (botChamp === "Ezreal" || botChamp === "Jhin") {
    if (AA_BUFF_ENCHANTERS.has(supChamp)) {
      delta -= 1.15;
      warning = `Weak Bot–Sup: ${supChamp} AS/on-hit buffs are low-value on caster ADC ${botChamp}`;
    } else if (
      POKE_PUSH_SUPS.has(supChamp) ||
      supChamp === "Braum" ||
      supChamp === "Poppy"
    ) {
      delta += 0.9;
      note = `${botChamp} + ${supChamp} lane prio / siege`;
    } else if ((supChamp === "Nautilus" || supChamp === "Leona") && delta >= 0) {
      delta += 0.55;
      note = `${botChamp} + ${supChamp} pick / lane skirmish`;
    }
  } else if (botCm.range_poke >= 3 && (POKE_PUSH_SUPS.has(supChamp) || supChamp === "Braum" || supChamp === "Poppy")) {
    delta += 0.85;
    note = `${botChamp} + ${supChamp} lane prio / siege`;
  } else if (
    HARD_CC_ENGAGE_SUPS.has(supChamp) &&
    (botCm.engage >= 2 ||
      botChamp === "Varus" ||
      botChamp === "Ashe" ||
      botChamp === "Xayah" ||
      botChamp === "Miss Fortune" ||
      botChamp === "Kai'Sa")
  ) {
    delta += 0.65;
    note = `${botChamp} + ${supChamp} engage / all-in 2v2`;
  }

  const tone: "strong" | "ok" | "warning" = warning ? "warning" : delta >= 0.85 ? "strong" : "ok";
  const label =
    warning ??
    note ??
    (synHit
      ? `${botChamp} + ${supChamp} (${synHit.lift.toFixed(1)}× pro synergy)`
      : `${botChamp} + ${supChamp} (Standard 2v2)`);
  return { delta, tone, label, warning };
}

export function assignBestRoleMap(
  picks: string[],
  model: DraftModelBundle,
  roleOverrides?: Partial<Record<string, Role>>
): Partial<Record<Role, string>> {
  const taken = new Set<Role>();
  const assignedChamps = new Set<string>();
  const out: Partial<Record<Role, string>> = {};
  if (roleOverrides) {
    for (const ch of picks) {
      const ov = roleOverrides[ch];
      if (ov && !taken.has(ov) && model.champions[ch]) {
        taken.add(ov);
        assignedChamps.add(ch);
        out[ov] = ch;
      }
    }
  }
  const entries = picks
    .filter((ch) => !assignedChamps.has(ch))
    .map((ch) => ({ ch, cm: model.champions[ch] }))
    .filter((x): x is { ch: string; cm: ChampionModelEntry } => Boolean(x.cm));
  const openRoles = ROLES.filter((r) => !taken.has(r));
  const k = Math.min(entries.length, openRoles.length);
  if (k === 0) return out;

  // Exact joint optimal role assignment (<= 5! = 120 permutations) with smooth flex floor matching resolveTeamRolesAndFlex
  const flexWeight = (cm: ChampionModelEntry, r: Role): number => {
    const gp = cm.active_role_probs[r] ?? 0;
    return gp >= 0.04 ? gp : isKnownProRole(cm, r) ? Math.max(gp, 0.015) * 0.45 : gp > 0 ? gp * 0.08 : 0.0002;
  };
  let bestScore = -1;
  const bestPerm: Role[] = [];
  const used = new Array<boolean>(openRoles.length).fill(false);
  const cur: Role[] = [];
  const dfs = (idx: number, prod: number) => {
    if (idx === k) {
      if (prod > bestScore) {
        bestScore = prod;
        bestPerm.splice(0, bestPerm.length, ...cur);
      }
      return;
    }
    for (let ri = 0; ri < openRoles.length; ri++) {
      if (used[ri]) continue;
      used[ri] = true;
      const r = openRoles[ri];
      cur.push(r);
      dfs(idx + 1, prod * flexWeight(entries[idx].cm, r));
      cur.pop();
      used[ri] = false;
    }
  };
  dfs(0, 1);
  for (let i = 0; i < Math.min(k, bestPerm.length); i++) {
    out[bestPerm[i]] = entries[i].ch;
  }
  return out;
}

export function evaluateCompSynergySide(
  picks: string[],
  oppPicks: string[],
  model: DraftModelBundle,
  _locale: Locale = "en",
  explicitRoles?: Partial<Record<Role, string>>,
  roleOverrides?: Partial<Record<string, Role>>
): CompSynergySideSummary {
  const roleMap = explicitRoles ?? assignBestRoleMap(picks, model, roleOverrides);
  const validPicks = picks.filter((p) => Boolean(model.champions[p]));
  const enemyEngage = oppPicks.reduce((a, ch) => a + (model.champions[ch]?.engage ?? 0), 0);

  let score = 5.5;
  const highlights: string[] = [];
  const warnings: string[] = [];
  let botSupLabel: string | null = null;
  let botSupTone: "strong" | "ok" | "warning" | null = null;
  let teamSupLabel: string | null = null;
  let teamSupTone: "strong" | "ok" | "warning" | null = null;

  // 1. Bot <-> Support 2v2 Synergy
  const botCh = roleMap.bot;
  const supCh = roleMap.support;
  if (botCh && supCh) {
    const duo = evaluateBotSupDuo(botCh, supCh, enemyEngage, validPicks, model);
    score += duo.delta * 1.15;
    botSupLabel = duo.label;
    botSupTone = duo.tone;
    if (duo.warning) warnings.push(duo.warning);
    else if (duo.tone === "strong") highlights.push(duo.label);
  }

  // 2. Team <-> Support Identity Fit
  if (supCh && validPicks.length >= 3) {
    const supCm = model.champions[supCh];
    const others = validPicks.filter((c) => c !== supCh).map((c) => model.champions[c]).filter(Boolean);
    const diveCount = others.filter((c) => c.archetype === "dive" || c.engage >= 3).length;
    const pokeCount = others.filter((c) => c.archetype === "poke_siege" || c.range_poke >= 3).length;
    const hyperCount = others.filter((c) => c.scaling >= 3 && c.frontline === 0).length;

    if (supCm) {
      const f2bCount = others.filter((c) => c.archetype === "front_to_back").length;
      if (diveCount >= 2 && (supCm.archetype === "dive" || HARD_DIVE_ENGAGE_SUPS.has(supCh))) {
        score += 1.05;
        teamSupTone = "strong";
        teamSupLabel = `${supCh} enables team dive`;
        highlights.push(teamSupLabel);
      } else if (hyperCount >= 2 && PEEL_WARDEN_SUPS.has(supCh)) {
        score += 1.05;
        teamSupTone = "strong";
        teamSupLabel = `${supCh} peels late carries`;
        highlights.push(teamSupLabel);
      } else if (f2bCount >= 2 && isTruePrimaryTank(supCm)) {
        score += 0.9;
        teamSupTone = "strong";
        teamSupLabel = `${supCh} anchors 5v5 front-to-back`;
        highlights.push(teamSupLabel);
      } else if (pokeCount >= 2 && (POKE_PUSH_SUPS.has(supCh) || supCm.peel >= 3)) {
        score += 0.9;
        teamSupTone = "strong";
        teamSupLabel = `${supCh} fits poke/disengage`;
        highlights.push(teamSupLabel);
      } else if (pokeCount >= 3 && supCm.peel <= 1 && supCm.range_poke === 0 && supCm.engage >= 3) {
        score -= 1.0;
        teamSupTone = "warning";
        teamSupLabel = `Team–Sup clash: ${supCh} hard-dives alone while 3 poke carries want range`;
        warnings.push(teamSupLabel);
      } else if (diveCount >= 3 && supChampIsPassiveEnchanter(supCh)) {
        score -= 0.9;
        teamSupTone = "warning";
        teamSupLabel = `Team–Sup clash: immobile ${supCh} cannot follow heavy dive comp`;
        warnings.push(teamSupLabel);
      } else {
        teamSupTone = "ok";
        teamSupLabel = `${supCh} fits team structure`;
      }
    }
  }

  // 3. Core Jungle / Mid <-> Team Mechanics (Sejuani melee E, Yasuo/Yone knockups, Nidalee CC setup)
  if (validPicks.includes("Sejuani") && validPicks.length >= 4) {
    const meleeAllies = validPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
    if (meleeAllies >= 2) {
      score += 0.95;
      highlights.push(`Sejuani + ${meleeAllies} melees (fast E stacks)`);
    } else {
      score -= 1.3;
      warnings.push(`Team synergy weak: Sejuani only has ${meleeAllies} melee ally for E stacks`);
    }
  }
  // Only Yasuo R requires external knockups (Yone R is self-contained blink-knockup)
  if (validPicks.includes("Yasuo") && validPicks.length >= 4) {
    const knockups = validPicks.filter((c) => c !== "Yasuo" && KNOCKUP_ENABLERS.has(c)).length;
    if (knockups >= 2) {
      score += 0.9;
      highlights.push(`Yasuo + ${knockups} knockup enablers`);
    } else if (knockups === 0) {
      score -= 1.4;
      warnings.push("Yasuo has 0 knockup enablers on team");
    }
  }
  if (validPicks.includes("Nidalee") && validPicks.length >= 4) {
    const ccAllies = validPicks.filter((c) => c !== "Nidalee" && RELIABLE_CC_SETUP.has(c)).length;
    if (ccAllies >= 2) {
      score += 0.85;
      highlights.push(`Nidalee + ${ccAllies} reliable CC setups`);
    } else if (ccAllies === 0) {
      score -= 1.35;
      warnings.push("Nidalee has 0 reliable lane CC setups");
    }
  }

  // 4. 5v5 Teamfight Combo Layering (Ball Delivery, AoE Wombo, Global Collapse, Reset Chain)
  let ballDeliveryPair: [string, string] | null = null;
  if (validPicks.includes("Orianna")) {
    const carrier = validPicks.find((c) => c !== "Orianna" && BALL_DELIVERY_PARTNERS.has(c));
    if (carrier) {
      score += 0.9;
      ballDeliveryPair = [carrier, "Orianna"];
      highlights.push(`Ball Delivery: ${carrier} + Orianna`);
    }
  }
  const initChamps = validPicks.filter((c) => PRIMARY_INITIATORS.has(c));
  const payoffChamps = validPicks.filter((c) => AOE_WOMBO_PAYOFFS.has(c) && !initChamps.includes(c));
  if (initChamps.length >= 1 && payoffChamps.length >= 1) {
    // Avoid double-crediting the exact same (carrier, "Orianna") pair already scored by Ball Delivery
    let womboInit: string | null = null;
    let womboPayoff: string | null = null;
    for (const ic of initChamps) {
      for (const pc of payoffChamps) {
        if (ballDeliveryPair && ic === ballDeliveryPair[0] && pc === ballDeliveryPair[1]) continue;
        womboInit = ic;
        womboPayoff = pc;
        break;
      }
      if (womboInit) break;
    }
    if (womboInit && womboPayoff) {
      score += 0.75;
      highlights.push(`5v5 Wombo: ${womboInit} → ${womboPayoff}`);
    }
  }
  const globals = validPicks.filter((c) => GLOBAL_COLLAPSE_CHAMPS.has(c));
  if (globals.length >= 2) {
    score += 0.85;
    highlights.push(`Global Collapse: ${globals.slice(0, 2).join(" + ")}`);
  } else if (globals.length === 1) {
    const splitAnchor = validPicks.find(
      (c) => c !== globals[0] && (model.champions[c]?.sidelane ?? 0) >= 3 && !isTruePrimaryTank(model.champions[c])
    );
    if (splitAnchor) {
      score += 0.7;
      highlights.push(`1-3-1 Split + Global: ${splitAnchor} + ${globals[0]}`);
    }
  }
  const resetCarry = validPicks.find((c) => RESET_CARRIES.has(c));
  const pickEnabler = validPicks.find((c) => c !== resetCarry && BURST_PICK_ENABLERS.has(c));
  if (resetCarry && pickEnabler && validPicks.length >= 3) {
    score += 0.6;
    highlights.push(`Reset Chain: ${pickEnabler} → ${resetCarry}`);
  }

  // 5. Real GRID Empirical 2v2 Synergy Pairs across non-(Bot,Sup) teammates
  // (Bot+Sup GRID synergy lift is already scored in Step 1 via evaluateBotSupDuo — never double-count it!)
  let pairBonus = 0;
  for (let i = 0; i < validPicks.length; i++) {
    for (let j = i + 1; j < validPicks.length; j++) {
      const a = validPicks[i];
      const b = validPicks[j];
      if ((a === botCh && b === supCh) || (b === botCh && a === supCh)) continue;
      const hit = model.synergy_pairs.find(
        (s) => s.games >= 5 && s.lift >= 1.45 && ((s.a === a && s.b === b) || (s.b === a && s.a === b))
      );
      if (hit) {
        pairBonus += Math.min(0.65, (hit.lift - 1.2) * 0.45);
        if (highlights.length < 6) {
          highlights.push(`${a} + ${b} (${hit.lift.toFixed(1)}×)`);
        }
      }
    }
  }
  score += Math.min(1.5, pairBonus);

  // 6. Pro Map-Economy, 3-Losing-Lanes, Poke/Dive Identity Clash, Objective Zone/Burn, Sidelane & Tankless Frontline Cap
  let maxScoreCap = 10;
  if (validPicks.length >= 4) {
    const highEconCount = validPicks.filter((c) => HIGH_ECON_CARRIES.has(c)).length;
    if (highEconCount >= 4) {
      score -= 1.15;
      warnings.push(`Resource clash: ${highEconCount} gold-hungry carries (0 weakside / low-econ role)`);
    }

    const topPrio = roleMap.top ? (model.champions[roleMap.top]?.early_prio ?? 2) : 2;
    const midPrio = roleMap.mid ? (model.champions[roleMap.mid]?.early_prio ?? 2) : 2;
    const botPrio = roleMap.bot ? (model.champions[roleMap.bot]?.early_prio ?? 2) : 2;
    const losingLanes = [
      roleMap.top && topPrio <= 1 ? roleMap.top : null,
      roleMap.mid && midPrio <= 1 ? roleMap.mid : null,
      roleMap.bot && botPrio <= 1 ? roleMap.bot : null,
    ].filter((x): x is string => Boolean(x));
    if (losingLanes.length >= 3) {
      score -= 1.25;
      warnings.push(
        `3 losing lanes (${losingLanes.join("/")}) — zero river prio for early Scuttle & Voidgrubs`
      );
    } else if (
      losingLanes.length >= 2 &&
      roleMap.jungle &&
      FARM_FRAGILE_JUNGLERS.has(roleMap.jungle)
    ) {
      score -= 0.85;
      warnings.push(
        `River prio risk: ${losingLanes.join(" + ")} low-prio lanes expose ${roleMap.jungle} to early invades`
      );
    }

    const purePoke = validPicks.filter((c) => PURE_POKE_CHAMPS.has(c));
    const hardDive = validPicks.filter((c) => HARD_DIVE_COMMIT.has(c) && !PURE_POKE_CHAMPS.has(c));
    if (purePoke.length >= 2 && hardDive.length >= 2) {
      score -= 0.9;
      warnings.push(
        `Comp identity split: Poke (${purePoke.slice(0, 2).join("/")}) clashes with Hard-Dive (${hardDive.slice(0, 2).join("/")})`
      );
    }

    if (validPicks.length >= 5) {
      const champToRole = new Map<string, Role>();
      for (const r of ROLES) {
        const ch = roleMap[r];
        if (ch) champToRole.set(ch, r);
      }
      const struct = analyzeCompStructure({ picks: validPicks, roleMap, model });
      const { adW: adCount, apW: apCount, trueCarries, isTankless } = struct;

      if (trueCarries === 0) {
        score -= 2.4;
        maxScoreCap = Math.min(maxScoreCap, 4.5);
        warnings.push(
          "0-carry composition (no sustained AD/AP carry threat — cannot kill frontlines or close fights)"
        );
      }

      if (isTankless) {
        score -= 2.0;
        maxScoreCap = Math.min(maxScoreCap, 7.2);
        warnings.push(
          "Tankless 5-man comp (0 primary tank & thin frontline) — fragile facechecks & objective setups"
        );
      }

      const zoneCtrlCount = validPicks.filter((c) => OBJECTIVE_ZONE_CONTROLLERS.has(c)).length;
      const hasSustainedNonTankShred = validPicks.some((c) => {
        const cm = model.champions[c];
        const isSup = champToRole.get(c) === "support";
        return Boolean(
          !isSup &&
            cm &&
            !cm.is_tank &&
            cm.damage !== "TANK" &&
            cm.damage !== "UTIL" &&
            (cm.tank_shred ?? 1) >= 2
        );
      });
      const hasStandardAdMarksmanBurn =
        adCount + apCount >= 2.0 &&
        validPicks.some((c) => {
          const cm = model.champions[c];
          return Boolean(
            cm &&
              cm.damage === "AD" &&
              (cm.active_role_probs.bot ?? 0) >= 0.2 &&
              c !== "Jhin"
          );
        });
      const hasObjectiveBurn =
        validPicks.some((c) => OBJECTIVE_BURN_DPS.has(c)) ||
        hasSustainedNonTankShred ||
        hasStandardAdMarksmanBurn;

      if (zoneCtrlCount === 0) {
        score -= 0.75;
        warnings.push("0 objective pit zone control around Dragon/Baron chokes");
      }
      if (!hasObjectiveBurn && trueCarries > 0) {
        score -= 0.75;
        warnings.push("Slow Baron/Dragon burn (0 sustained objective DPS)");
      }
    }

    const enemySplitter = oppPicks.find((ch) => {
      const cm = model.champions[ch];
      return Boolean(cm && ((cm.sidelane ?? 0) >= 3 || cm.archetype === "split_131"));
    });
    if (enemySplitter && roleMap.top && roleMap.mid) {
      const topSide = model.champions[roleMap.top]?.sidelane ?? 0;
      const midSide = model.champions[roleMap.mid]?.sidelane ?? 0;
      if (topSide <= 1 && midSide <= 1) {
        score -= 0.85;
        warnings.push(`Sidelane gap: 0 side-lane answer in Top/Mid vs enemy ${enemySplitter}`);
      }
    }

    // Off-role structural penalty (unified via isLegalProRole so real pro flexes like Karma MID,
    // Gragas JGL, Taliyah JGL, and Seraphine BOT never trigger false off-role penalties!)
    const offRolePicks = analyzeCompStructure({ picks: validPicks, roleMap, model }).offRolePicks;
    if (offRolePicks.length >= 2) {
      score -= Math.min(3.5, 1.15 * offRolePicks.length);
      maxScoreCap = Math.min(maxScoreCap, 4.2);
      warnings.push(
        `Off-role structure (${offRolePicks.length} picks <1.5% pro role fit: ${offRolePicks
          .slice(0, 2)
          .map((x) => `${x.champ} ${x.role.toUpperCase()}`)
          .join(", ")})`
      );
    } else if (botCh) {
      const botCmCheck = model.champions[botCh];
      const botRp = botCmCheck?.active_role_probs.bot ?? 0;
      if (
        botCmCheck &&
        !isLegalProRole(botCh, "bot", model) &&
        botCmCheck.damage !== "AD" &&
        botCmCheck.range_poke < 3
      ) {
        score -= 1.6;
        maxScoreCap = Math.min(maxScoreCap, 6.2);
        warnings.push(`Off-role Bot lane (${botCh} — ${Math.round(botRp * 100)}% pro Bot fit)`);
      }
    }
  }

  return {
    score: Number(Math.min(maxScoreCap, Math.max(0, score)).toFixed(1)),
    botSupLabel,
    botSupTone,
    teamSupLabel,
    teamSupTone,
    highlights: Array.from(new Set(highlights)).slice(0, 5),
    warnings: Array.from(new Set(warnings)).slice(0, 4),
  };
}

/**
 * Unified incremental 5v5 synergy, teamfight combo, Bot-Sup, economy, river-prio, objective-control,
 * and cross-role pairing evaluator shared across Live Coach Comp Guard, PC AI Opponent, AND Bo5 AutoFill!
 * Keeps positive bonuses damped for low-presence niche picks (`patch_presence < 0.08 && pro_picks < 60 && starterGames < 2`)
 * so niche mages/supports never artificially leapfrog proven Tier-1 starter comfort picks.
 */
export function evaluateIncrementalPickSynergy(params: {
  candidate: string;
  role: Role;
  lockedByRole: Partial<Record<Role, string>>;
  allyPicks: string[];
  oppPicks: string[];
  starterGames?: number;
  model: DraftModelBundle;
  locale?: Locale;
}): IncrementalSynergyResult {
  const { candidate, role, lockedByRole, allyPicks, oppPicks, starterGames = 0, model } = params;
  const cm = model.champions[candidate];
  if (!cm) return { delta: 0, badges: [] };

  const enemyEngage = oppPicks.reduce((a, ch) => a + (model.champions[ch]?.engage ?? 0), 0);
  const isLowPresenceNiche = cm.patch_presence < 0.08 && cm.pro_picks < 60 && starterGames < 2;
  const posScale = isLowPresenceNiche ? 0.52 : 1.0;

  let posDelta = 0;
  let negDelta = 0;
  const badges: string[] = [];
  let warning: string | undefined;
  let driver: IncrementalSynergyResult["driver"] | undefined;
  let topDriverVal = 0;

  const trackPos = (val: number, badge?: string, drv?: IncrementalSynergyResult["driver"]) => {
    if (val <= 0) return;
    posDelta += val;
    if (badge) badges.push(badge);
    if (drv && val > topDriverVal) {
      topDriverVal = val;
      driver = drv;
    }
  };

  // 1. Bot <-> Support 2v2 Synergy
  const lockedBot = lockedByRole.bot;
  const lockedSup = lockedByRole.support;
  if (role === "support" && lockedBot) {
    const duo = evaluateBotSupDuo(lockedBot, candidate, enemyEngage, allyPicks, model);
    if (duo.delta > 0) {
      trackPos(duo.delta * 0.68, duo.tone === "strong" ? duo.label : undefined, "bot_sup");
    } else if (duo.delta < 0) {
      negDelta += duo.delta * 0.85;
      if (duo.warning) warning = warning ?? duo.warning;
    }
  } else if (role === "bot" && lockedSup) {
    const duo = evaluateBotSupDuo(candidate, lockedSup, enemyEngage, allyPicks, model);
    if (duo.delta > 0) {
      trackPos(duo.delta * 0.68, duo.tone === "strong" ? duo.label : undefined, "bot_sup");
    } else if (duo.delta < 0) {
      negDelta += duo.delta * 0.85;
      if (duo.warning) warning = warning ?? duo.warning;
    }
  }

  // 2. Team <-> Support Identity Fit (prevents 0-peel Elise/Pyke into heavy dive or dive-sup into 3 pure poke!)
  if (role === "support" && allyPicks.length >= 2) {
    const allyCms = allyPicks.map((c) => model.champions[c]).filter(Boolean);
    const diveCnt = allyCms.filter((c) => c.archetype === "dive" || c.engage >= 3).length;
    const pokeCnt = allyCms.filter((c) => c.archetype === "poke_siege" || c.range_poke >= 3).length;
    const hyperCnt = allyCms.filter((c) => c.scaling >= 3 && c.frontline === 0).length;
    if (diveCnt >= 2 && (cm.archetype === "dive" || HARD_CC_ENGAGE_SUPS.has(candidate))) {
      trackPos(0.42, `${candidate} team dive fit`, "bot_sup");
    } else if (hyperCnt >= 2 && PEEL_WARDEN_SUPS.has(candidate)) {
      trackPos(0.45, `${candidate} hyper-carry peel`, "bot_sup");
    } else if (pokeCnt >= 3 && cm.peel <= 1 && cm.range_poke === 0 && cm.engage >= 3) {
      negDelta -= 0.7;
    } else if (diveCnt >= 3 && supChampIsPassiveEnchanter(candidate)) {
      negDelta -= 0.65;
    }
    if ((candidate === "Elise" || candidate === "Pyke") && starterGames < 2 && cm.patch_presence < 0.08) {
      negDelta -= 0.85;
    }
  }

  // 3. Core Mechanics (Sejuani >=2 melees, Yasuo/Yone knockups, Nidalee reliable CC)
  if (allyPicks.includes("Sejuani")) {
    const curMelees = allyPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
    if (MELEE_CHAMPS.has(candidate)) {
      trackPos(curMelees < 2 ? 0.65 : 0.25, curMelees < 2 ? "Sejuani E melee ally" : undefined, "team_mech");
    } else if (allyPicks.length >= 4 && curMelees < 2) {
      negDelta -= 1.75;
      warning = warning ?? "Warning: Leaves Sejuani with <2 melee allies for E Permafrost stacks";
    }
  } else if (candidate === "Sejuani" && allyPicks.length >= 2) {
    const curMelees = allyPicks.filter((c) => MELEE_CHAMPS.has(c)).length;
    const slotsLeftAfter = Math.max(0, 4 - allyPicks.length);
    if (curMelees + slotsLeftAfter < 2) {
      negDelta -= 1.65;
      warning = warning ?? `Warning: Not enough melee allies (${curMelees}) for Sejuani E stacks`;
    } else if (curMelees >= 2) {
      trackPos(0.45, `Sejuani + ${curMelees} melees`, "team_mech");
    }
  }

  // Only Yasuo's R requires ally knockup setup (Yone creates his own knockups via Q3/R)
  if (allyPicks.includes("Yasuo")) {
    if (KNOCKUP_ENABLERS.has(candidate)) {
      trackPos(0.45, "Yasuo knockup setup", "team_mech");
    }
  } else if (candidate === "Yasuo" && allyPicks.length >= 3) {
    const knockups = allyPicks.filter((c) => KNOCKUP_ENABLERS.has(c)).length;
    if (knockups === 0) negDelta -= 1.25;
  }

  if (allyPicks.includes("Nidalee")) {
    const curCc = allyPicks.filter((c) => c !== "Nidalee" && RELIABLE_CC_SETUP.has(c)).length;
    if (RELIABLE_CC_SETUP.has(candidate)) {
      trackPos(curCc === 0 ? 0.55 : 0.3, "Nidalee CC setup", "team_mech");
    }
  } else if (candidate === "Nidalee" && allyPicks.length >= 3) {
    const curCc = allyPicks.filter((c) => RELIABLE_CC_SETUP.has(c)).length;
    if (curCc === 0) negDelta -= 1.2;
  }

  // 4. 5v5 Teamfight Combo Layering (Ball Delivery, AoE Wombo, Global Collapse, Reset Chain)
  if (allyPicks.includes("Orianna") && BALL_DELIVERY_PARTNERS.has(candidate)) {
    trackPos(0.62, `Ball Delivery: ${candidate} + Orianna`, "wombo");
  } else if (candidate === "Orianna") {
    const carrier = allyPicks.find((c) => BALL_DELIVERY_PARTNERS.has(c));
    if (carrier) trackPos(0.62, `Ball Delivery: ${carrier} + Orianna`, "wombo");
  }

  const lockedInit = allyPicks.find((c) => PRIMARY_INITIATORS.has(c));
  const lockedPayoff = allyPicks.find((c) => AOE_WOMBO_PAYOFFS.has(c) && !PRIMARY_INITIATORS.has(c));
  if (lockedInit && AOE_WOMBO_PAYOFFS.has(candidate) && !PRIMARY_INITIATORS.has(candidate)) {
    trackPos(0.38, `5v5 Wombo: ${lockedInit} → ${candidate}`, "wombo");
  } else if (lockedPayoff && PRIMARY_INITIATORS.has(candidate)) {
    trackPos(0.38, `5v5 Wombo: ${candidate} → ${lockedPayoff}`, "wombo");
  }

  const lockedGlobal = allyPicks.find((c) => GLOBAL_COLLAPSE_CHAMPS.has(c));
  if (lockedGlobal && GLOBAL_COLLAPSE_CHAMPS.has(candidate)) {
    trackPos(0.42, `Global Collapse: ${lockedGlobal} + ${candidate}`, "wombo");
  }

  const lockedReset = allyPicks.find((c) => RESET_CARRIES.has(c));
  const lockedPickEn = allyPicks.find((c) => BURST_PICK_ENABLERS.has(c));
  if (lockedReset && BURST_PICK_ENABLERS.has(candidate) && candidate !== lockedReset) {
    trackPos(0.3, `Reset: ${candidate} → ${lockedReset}`, "wombo");
  } else if (lockedPickEn && RESET_CARRIES.has(candidate) && candidate !== lockedPickEn) {
    trackPos(0.3, `Reset: ${lockedPickEn} → ${candidate}`, "wombo");
  }

  // 5. Cross-Role AD Mid <-> AP Bot/Top & Carry Jungle <-> Tank Frontline
  const allyApCount = allyPicks.filter((c) => model.champions[c]?.damage === "AP").length;
  const allyAdCount = allyPicks.filter((c) => model.champions[c]?.damage === "AD").length;
  const allyTrueTanks = allyPicks.filter((c) => isTruePrimaryTank(model.champions[c])).length;
  const lockedMid = lockedByRole.mid;
  const lockedJgl = lockedByRole.jungle;
  if (lockedMid && model.champions[lockedMid]?.damage === "AD" && allyApCount === 0) {
    if (role === "bot" && (cm.damage === "AP" || cm.damage === "MIX")) {
      trackPos(
        cm.damage === "AP" ? 0.72 : 0.42,
        `${lockedMid} Mid + ${cm.damage} Bot`,
        "cross_role"
      );
    } else if (role === "top" && cm.damage === "AP") {
      trackPos(0.68, `${lockedMid} Mid + AP Top`, "cross_role");
    } else if (role === "jungle" && cm.damage === "AP") {
      trackPos(0.35, `${lockedMid} Mid + AP Jgl`, "cross_role");
    }
  }
  if (lockedBot && model.champions[lockedBot]?.damage === "AP" && allyAdCount === 0) {
    if (role === "mid" && cm.damage === "AD") {
      trackPos(0.72, `${lockedBot} AP Bot + AD Mid`, "cross_role");
    } else if (role === "top" && cm.damage === "AD") {
      trackPos(0.48, `${lockedBot} AP Bot + AD Top`, "cross_role");
    }
  }
  if (
    lockedJgl &&
    model.champions[lockedJgl] &&
    !isTruePrimaryTank(model.champions[lockedJgl]) &&
    model.champions[lockedJgl].frontline <= 1 &&
    allyTrueTanks === 0 &&
    (role === "top" || role === "support") &&
    isTruePrimaryTank(cm)
  ) {
    trackPos(0.62, `Tank Frontline for ${lockedJgl}`, "cross_role");
  }

  // 6. Map-Economy (4 hungry carries), 3 Losing Lanes, Poke–Dive Split, Objective Zone/Burn & Sidelane
  const curHighEcon = allyPicks.filter((c) => HIGH_ECON_CARRIES.has(c)).length;
  if (curHighEcon >= 3 && HIGH_ECON_CARRIES.has(candidate)) {
    negDelta -= 0.85;
    warning = warning ?? "Warning: 4th gold-hungry carry — no weakside / low-econ role";
  }

  const losingLaneCount = (["top", "mid", "bot"] as const).filter(
    (r) => lockedByRole[r] && (model.champions[lockedByRole[r]!]?.early_prio ?? 2) <= 1
  ).length;
  if (losingLaneCount >= 2 && cm.early_prio <= 1 && (role === "top" || role === "mid" || role === "bot")) {
    negDelta -= 0.8;
    warning = warning ?? "Warning: 3 losing lanes — loses early Scuttle & Voidgrubs river prio";
  }

  const curPoke = allyPicks.filter((c) => PURE_POKE_CHAMPS.has(c)).length;
  const curDive = allyPicks.filter((c) => HARD_DIVE_COMMIT.has(c) && !PURE_POKE_CHAMPS.has(c)).length;
  if (curPoke >= 2 && HARD_DIVE_COMMIT.has(candidate) && !PURE_POKE_CHAMPS.has(candidate) && curDive >= 1) {
    negDelta -= 0.65;
  } else if (curDive >= 2 && PURE_POKE_CHAMPS.has(candidate) && curPoke >= 1) {
    negDelta -= 0.65;
  }

  // Objective Pit Zone Control & Sustained Baron/Dragon Burn (Picks 4-5)
  if (allyPicks.length >= 3) {
    const curZone = allyPicks.filter((c) => OBJECTIVE_ZONE_CONTROLLERS.has(c)).length;
    const curBurn = allyPicks.filter((c) => OBJECTIVE_BURN_DPS.has(c)).length;
    if (curZone === 0 && OBJECTIVE_ZONE_CONTROLLERS.has(candidate)) {
      trackPos(0.36, undefined, "economy");
    } else if (allyPicks.length >= 4 && curZone === 0 && !OBJECTIVE_ZONE_CONTROLLERS.has(candidate)) {
      negDelta -= 0.45;
    }
    if (curBurn === 0 && role !== "support" && OBJECTIVE_BURN_DPS.has(candidate)) {
      trackPos(0.48, undefined, "economy");
    } else if (allyPicks.length >= 4 && curBurn === 0 && role !== "support" && !OBJECTIVE_BURN_DPS.has(candidate)) {
      negDelta -= 0.5;
    }
  }

  // Sidelane 1v1 Answer vs Enemy Split-Pusher
  const enemySplitter = oppPicks.find((ch) => {
    const m = model.champions[ch];
    return Boolean(m && ((m.sidelane ?? 0) >= 3 || m.archetype === "split_131"));
  });
  if (enemySplitter && (role === "top" || role === "mid")) {
    const curSideOk =
      (lockedByRole.top && (model.champions[lockedByRole.top]?.sidelane ?? 0) >= 2) ||
      (lockedByRole.mid && (model.champions[lockedByRole.mid]?.sidelane ?? 0) >= 2);
    if (!curSideOk && (cm.sidelane ?? 0) >= 2) {
      trackPos(0.38, `Sidelane answer vs ${enemySplitter}`, "economy");
    }
  }

  const total = Math.max(-2.2, Math.min(1.85, posDelta * posScale + negDelta));
  return {
    delta: Number(total.toFixed(4)),
    badges: Array.from(new Set(badges)).slice(0, 2),
    warning,
    driver,
  };
}
