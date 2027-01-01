import {
  AA_BUFF_ENCHANTERS, AOE_WOMBO_PAYOFFS,
  BALL_DELIVERY_PARTNERS,
  CASTER_POKE_BOTS,
  ENGAGE_TANK_SUPS,
  evaluateBotSupDuo,
  evaluateCompSynergySide, FARM_FRAGILE_JUNGLERS,
  HARD_CC_ENGAGE_SUPS,
  HYPER_CARRY_BOTS,
  isTruePrimaryTank,
  KNOCKUP_ENABLERS,
  MELEE_CHAMPS,
  OBJECTIVE_ZONE_CONTROLLERS,
  PEEL_WARDEN_SUPS,
  POKE_PUSH_SUPS,
  PRIMARY_INITIATORS
} from "../comp-synergy";
import type {
  ResolvedPickRole
} from "../draft-engine";
import {
  ROLES
} from "../draft-engine";
import { roleLabel } from "../i18n";
import {
  isVetoedBy
} from "../player-data";
import type {
  ChampionModelEntry,
  DraftModelBundle, Locale, PlayerProfile,
  Role
} from "../types";

// ============================================================================
// 11B. 5-RULE PRO CROSS-ROLE COMP PAIRING BLUEPRINT ENGINE ($0 deterministic)
// ============================================================================

export type CrossRoleRuleId =
  | "ad_mid_ap_pair"
  | "ap_bot_ad_pair"
  | "carry_jungle_tank_pair"
  | "low_shred_bot_dps_pair"
  | "power_window_sync"
  | "yasuo_knockup_pair";

export interface CrossRolePairingOption {
  champion: string;
  role: Role;
  playerName: string;
  playerGames: number;
  playerWrPct: number | null;
  damage: string;
  tag: string;
}

export interface CrossRoleCompBlueprint {
  ruleId: CrossRoleRuleId;
  tone: "info" | "warning" | "positive";
  triggerLabel: string;
  headline: string;
  options: CrossRolePairingOption[];
}

/**
 * Generates Tier-1 pro cross-lane pairing recommendations directly from locked board state,
 * this team's actual 5-starter pools, and active GRID meta:
 *  1) AD Mid (Yone/Jayce/Tristana/Smolder) -> Pair with AP Bot (Ziggs/Cassiopeia/Mel/Kai'Sa), AP Top (Aurora/Rumble/Gwen), or secondary AP Jungle (Lillia/Zyra/Nidalee)
 *  2) AP Bot (Ziggs/Mel/Cassiopeia/Seraphine) -> Unlock AD Mid (Yone/Tristana/Smolder/Jayce) or AD DPS Top
 *  3) Carry/Fragile Jungle (Nidalee/Lillia/Zyra/Viego/Kindred/Graves) -> Lock True Tank Top or Support early
 *  4) Low Tank-Shred Bot (Jhin/Ezreal/Ziggs/Lucian) vs >=2 Enemy Tanks -> Pair Sustained Tank-Shred Mid/Top (shred>=2)
 *  5) Double-Carry Power-Window Sync (Early snowball vs Late hyper-carry peel)
 */
export function computeCrossRoleCompBlueprints(params: {
  ourResolved: ResolvedPickRole[];
  ourOpenRoleProbs: Record<Role, number>;
  oppPicks: string[];
  ourLineup: Record<Role, PlayerProfile>;
  unavailable: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
}): CrossRoleCompBlueprint[] {
  const { ourResolved, ourOpenRoleProbs, oppPicks, ourLineup, unavailable, model, locale = "en" } = params;
  if (ourResolved.length === 0) return [];

  const byRole = new Map<Role, { champ: string; cm: ChampionModelEntry }>();
  let allyAd = 0;
  let allyAp = 0;
  let allyTrueTanks = 0;
  let allyShred = 0;
  let allyEarlyOnly = 0;
  let allyLateHyper: string | null = null;
  let allyPeel = 0;

  for (const r of ourResolved) {
    const cm = model.champions[r.champion];
    if (!cm) continue;
    byRole.set(r.primaryRole, { champ: r.champion, cm });
    const dmgScale = r.primaryRole === "support" ? 0.25 : 1.0;
    if (cm.damage === "AD") allyAd += dmgScale;
    else if (cm.damage === "AP") allyAp += dmgScale;
    else if (cm.damage === "MIX") {
      allyAd += 0.5 * dmgScale;
      allyAp += 0.5 * dmgScale;
    }
    if (isTruePrimaryTank(cm)) allyTrueTanks++;
    allyShred += cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    allyPeel += cm.peel;
    if (cm.early_prio >= 3 && cm.scaling <= 1) allyEarlyOnly++;
    if (
      cm.scaling >= 3 &&
      cm.early_prio <= 1 &&
      (r.primaryRole === "bot" || r.primaryRole === "mid" || r.primaryRole === "top") &&
      (cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX")
    ) {
      allyLateHyper = r.champion;
    }
  }

  let enemyTanks = 0;
  let enemyEngage = 0;
  for (const ch of oppPicks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    if (isTruePrimaryTank(cm)) enemyTanks++;
    enemyEngage += cm.engage;
  }

  const isRoleOpen = (r: Role) => (ourOpenRoleProbs[r] ?? 0) >= 0.35 && !byRole.has(r);

  const pickBestForRole = (
    role: Role,
    predicate: (cm: ChampionModelEntry, pe?: { games: number; raw_wr: number }) => boolean,
    tagFn: (cm: ChampionModelEntry, role: Role) => string,
    maxPerRole = 2
  ): CrossRolePairingOption[] => {
    const pl = ourLineup[role];
    const poolMap = new Map(pl?.pool?.map((p) => [p.champion, p]) ?? []);
    const cands: Array<{ opt: CrossRolePairingOption; rank: number }> = [];
    for (const cm of Object.values(model.champions)) {
      if (unavailable.has(cm.name) || isVetoedBy(pl, cm.name)) continue;
      const pe = poolMap.get(cm.name);
      // Never suggest a starter's proven 0W-2L+ or <45% WR (3+g) losing trap inside an optional Synergy Upgrade package!
      if (pe && ((pe.games >= 2 && pe.wins === 0) || (pe.games >= 3 && pe.raw_wr < 0.45))) continue;
      const rp = cm.active_role_probs[role] ?? 0;
      const legalRole =
        (pe !== undefined && pe.games >= 2) ||
        (rp >= 0.3 && (cm.patch_presence >= 0.04 || cm.pro_picks >= 35));
      if (!legalRole) continue;
      if (!predicate(cm, pe)) continue;

      const ebWr = pe ? (pe.eb_wr ?? (pe.wins + 2.0) / (pe.games + 4.0)) : 0.5;
      const starterScore = pe
        ? Math.log1p(pe.games) * (0.3 + 1.45 * Math.max(0, ebWr - 0.38)) + (ebWr - 0.5) * 3.4
        : 0;
      const metaScore = cm.patch_presence * 3.0 + Math.min(1.0, cm.pro_picks / 120) * 0.75 + rp * 0.65;
      cands.push({
        opt: {
          champion: cm.name,
          role,
          playerName: pl?.player_name ?? roleLabel(role, locale),
          playerGames: pe?.games ?? 0,
          playerWrPct: pe && pe.games > 0 ? Math.round(pe.raw_wr * 100) : null,
          damage: cm.damage,
          tag: tagFn(cm, role),
        },
        rank: starterScore + metaScore,
      });
    }
    cands.sort((a, b) => b.rank - a.rank);
    return cands.slice(0, maxPerRole).map((x) => x.opt);
  };

  const out: CrossRoleCompBlueprint[] = [];

  // Rule 1: AD Mid -> Cross-Lane AP Balance (AP/MIX Bot -> AP Top -> Secondary AP Jungle)
  const midPick = byRole.get("mid");
  if (midPick && midPick.cm.damage === "AD" && allyAp < 0.5) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("bot")) {
      options.push(
        ...pickBestForRole(
          "bot",
          (cm) => cm.damage === "AP" || cm.damage === "MIX",
          (cm) => (cm.damage === "AP" ? "AP Bot" : "MIX Bot"),
          2
        )
      );
    }
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => cm.damage === "AP",
          () => "AP Top",
          2
        )
      );
    }
    if (isRoleOpen("jungle")) {
      options.push(
        ...pickBestForRole(
          "jungle",
          (cm) => cm.damage === "AP" && (cm.active_role_probs.jungle ?? 0) >= 0.35,
          () => "AP Jgl (Opt.)",
          1
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "ad_mid_ap_pair",
        tone: "info",
        triggerLabel: `AD Mid (${midPick.champ})`,
        headline: `With ${midPick.champ} AD Mid locked, balance magic damage via AP Bot, AP Top, or optional AP Jungle:`,
        options: options.slice(0, 5),
      });
    }
  }

  // Rule 2: AP Bot -> Unlock AD Mid or AD DPS Top
  const botPick = byRole.get("bot");
  if (botPick && botPick.cm.damage === "AP" && allyAd < 0.5) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("mid")) {
      options.push(
        ...pickBestForRole(
          "mid",
          (cm) => cm.damage === "AD" && (cm.active_role_probs.mid ?? 0) >= 0.2,
          () => "AD Mid",
          2
        )
      );
    }
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => cm.damage === "AD" && (cm.tank_shred ?? 1) >= 2,
          () => "AD DPS Top",
          2
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "ap_bot_ad_pair",
        tone: "positive",
        triggerLabel: `AP Bot (${botPick.champ})`,
        headline: `${botPick.champ} AP Bot unlocks AD Mid or physical-DPS Top for tower/Baron balance:`,
        options: options.slice(0, 4),
      });
    }
  }

  // Rule 3: Fragile / Carry Jungle -> Proactive Primary Tank Lock in Top or Support
  const jglPick = byRole.get("jungle");
  if (
    jglPick &&
    !isTruePrimaryTank(jglPick.cm) &&
    jglPick.cm.frontline <= 1 &&
    allyTrueTanks === 0
  ) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => isTruePrimaryTank(cm),
          () => "Tank Top",
          2
        )
      );
    }
    if (isRoleOpen("support")) {
      options.push(
        ...pickBestForRole(
          "support",
          (cm) => isTruePrimaryTank(cm),
          () => "Tank Sup",
          2
        )
      );
    }
    if (options.length > 0) {
      const isFragileCarry =
        FARM_FRAGILE_JUNGLERS.has(jglPick.champ) || jglPick.cm.frontline === 0;
      out.push({
        ruleId: "carry_jungle_tank_pair",
        tone: "warning",
        triggerLabel: isFragileCarry
          ? `Carry Jungle (${jglPick.champ})`
          : `Skirmisher Jungle (${jglPick.champ})`,
        headline: isFragileCarry
          ? `${jglPick.champ} is a fragile/carry jungler — lock a primary Tank in Top or Support early:`
          : `${jglPick.champ} is a non-tank skirmisher jungler — lock a primary Tank in Top or Support early:`,
        options: options.slice(0, 4),
      });
    }
  }

  // Rule 4: Low Tank-Shred Bot vs >=2 Enemy Tanks -> Sustained Tank-Shred Mid or Top
  if (
    botPick &&
    (botPick.cm.tank_shred ?? 2) <= 1 &&
    enemyTanks >= 2 &&
    allyShred <= 3
  ) {
    const options: CrossRolePairingOption[] = [];
    if (isRoleOpen("mid")) {
      options.push(
        ...pickBestForRole(
          "mid",
          (cm) => (cm.tank_shred ?? 1) >= 2 && cm.damage !== "TANK",
          (cm) => ((cm.tank_shred ?? 1) >= 3 ? "Tank Shred" : "DPS Mid"),
          2
        )
      );
    }
    if (isRoleOpen("top")) {
      options.push(
        ...pickBestForRole(
          "top",
          (cm) => (cm.tank_shred ?? 1) >= 2 && cm.damage !== "TANK",
          (cm) => ((cm.tank_shred ?? 1) >= 3 ? "Tank Shred" : "DPS Top"),
          2
        )
      );
    }
    if (options.length > 0) {
      out.push({
        ruleId: "low_shred_bot_dps_pair",
        tone: "warning",
        triggerLabel: `${botPick.champ} vs ${enemyTanks} Tanks`,
        headline: `${botPick.champ} lacks tank-shred vs ${enemyTanks} enemy tanks — add sustained DPS in Mid or Top:`,
        options: options.slice(0, 4),
      });
    }
  }

  // Rule 5: Double-Carry Power-Window Sync (Late Hyper-Carry + Heavy Enemy Engage -> Peel; Early Snowball -> Tempo)
  if (
    allyLateHyper &&
    enemyEngage >= 7 &&
    (allyPeel <= 3 || (enemyEngage >= 8 && allyPeel <= 4)) &&
    isRoleOpen("support")
  ) {
    const tankPeelOpts =
      allyTrueTanks === 0
        ? pickBestForRole(
            "support",
            (cm) => isTruePrimaryTank(cm) && PEEL_WARDEN_SUPS.has(cm.name),
            () => "Tank Peel Warden",
            3
          )
        : [];
    const wardenOpts = pickBestForRole(
      "support",
      (cm) => PEEL_WARDEN_SUPS.has(cm.name),
      (cm) => (isTruePrimaryTank(cm) ? "Tank Peel Warden" : "Anti-Dive Peel"),
      3
    );
    const seenPeel = new Set<string>();
    const peelOpts = [...tankPeelOpts, ...wardenOpts]
      .filter((o) => {
        if (seenPeel.has(o.champion)) return false;
        seenPeel.add(o.champion);
        return true;
      })
      .slice(0, 3);
    if (peelOpts.length > 0) {
      out.push({
        ruleId: "power_window_sync",
        tone: "info",
        triggerLabel: `Hyper-Carry (${allyLateHyper})`,
        headline:
          allyTrueTanks === 0
            ? `${allyLateHyper} outscales vs heavy enemy engage (${enemyEngage}) with 0 primary tanks — pair with Tank/Warden Peel Support:`
            : `${allyLateHyper} outscales vs heavy enemy engage (${enemyEngage}) — pair with anti-dive Peel Support:`,
        options: peelOpts,
      });
    }
  } else if (allyEarlyOnly >= 2 && (isRoleOpen("mid") || isRoleOpen("bot"))) {
    const tempoOpts: CrossRolePairingOption[] = [];
    if (isRoleOpen("mid")) {
      tempoOpts.push(
        ...pickBestForRole(
          "mid",
          (cm) => cm.early_prio >= 2 && cm.scaling >= 2 && cm.damage !== "TANK",
          () => "Mid-Game Tempo",
          2
        )
      );
    }
    if (isRoleOpen("bot")) {
      tempoOpts.push(
        ...pickBestForRole(
          "bot",
          (cm) => cm.early_prio >= 2 && cm.damage !== "TANK",
          () => "Lane Prio",
          2
        )
      );
    }
    if (tempoOpts.length > 0) {
      out.push({
        ruleId: "power_window_sync",
        tone: "info",
        triggerLabel: "Early Tempo Window",
        headline: `Comp spikes early (${allyEarlyOnly} early picks) — avoid passive late scalers; pair with prio/mid-game tempo:`,
        options: tempoOpts.slice(0, 3),
      });
    }
  }

  // Rule 6: Yasuo Locked with <2 Knockup Enablers -> Reliable Knockup Jungle / Top / Support
  const hasYasuoLocked = ourResolved.some((r) => r.champion === "Yasuo");
  if (hasYasuoLocked) {
    const existingKnockups = ourResolved.filter(
      (r) => r.champion !== "Yasuo" && KNOCKUP_ENABLERS.has(r.champion)
    ).length;
    if (existingKnockups < 2) {
      const knockOpts: CrossRolePairingOption[] = [];
      for (const r of ["jungle", "support", "top"] as const) {
        if (!isRoleOpen(r)) continue;
        knockOpts.push(
          ...pickBestForRole(
            r,
            (cm) => KNOCKUP_ENABLERS.has(cm.name),
            () => "Knockup R",
            2
          )
        );
      }
      if (knockOpts.length > 0) {
        out.push({
          ruleId: "yasuo_knockup_pair",
          tone: "info",
          triggerLabel: "Yasuo Knockup Setup",
          headline: "Yasuo needs reliable knockup enablers for R access — pair in Jungle, Support, or Top:",
          options: knockOpts.slice(0, 4),
        });
      }
    }
  }

  return out.slice(0, 3);
}

// ============================================================================
// 11C. COORDINATED MULTI-LANE COMP PACKAGES (2, 3 & 4-SLOT PRO REWRITES)
// ============================================================================

export interface CoordinatedCompPackage {
  id: string;
  slotCount: number; // 2, 3, or 4 synchronized changes
  title: string;
  changes: Partial<Record<Role, string>>;
  rationale: string;
  synergyTag: string;
}

/**
 * Generates archetype-adaptive 2, 3, and 4-slot synchronized multi-lane pro packages tailored to
 * THIS team's actual starter pools (`eb_wr`), Hard Fearless burns, enemy counter-archetype
 * (anti-dive Protect-the-Carry vs heavy dive, 5v5 Engage/Wombo vs poke/backline, Front-to-Back Tank-Shred
 * vs tanks, Cross-Lane AD Mid + AP Bot, and AP Top + AD Mid Flex), and full 5v5 synergy self-validation!
 */
export function computeCoordinatedCompPackages(params: {
  currentPicks: Partial<Record<Role, string>>;
  oppPicks: string[];
  ourLineup: Record<Role, PlayerProfile>;
  unavailable: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
  /** Optional explicit locked roles (preserved untouched; only open roles are filled). */
  lockedRoles?: Partial<Record<Role, string>>;
  /** When true, treats all entries in `currentPicks` as fixed Live Draft locks. */
  preserveCurrentPicks?: boolean;
}): CoordinatedCompPackage[] {
  const {
    currentPicks,
    oppPicks,
    ourLineup,
    unavailable,
    model,
    lockedRoles,
    preserveCurrentPicks,
  } = params;

  const currentEntries = (Object.entries(currentPicks) as Array<[Role, string]>).filter(
    ([, ch]) => Boolean(ch)
  );
  // Auto-detect Live Draft locked picks when all `currentPicks` (1..4) are already in `unavailable`
  const inferredLiveLocked =
    lockedRoles === undefined &&
    preserveCurrentPicks !== false &&
    currentEntries.length >= 1 &&
    currentEntries.length <= 4 &&
    currentEntries.every(([, ch]) => unavailable.has(ch));

  const effectiveLocked: Partial<Record<Role, string>> = lockedRoles
    ? { ...lockedRoles }
    : preserveCurrentPicks || inferredLiveLocked
      ? (Object.fromEntries(currentEntries) as Partial<Record<Role, string>>)
      : {};

  const openRoleCount = ROLES.filter((r) => !effectiveLocked[r]).length;
  if (openRoleCount === 0) return [];
  const minOpenSlotCount = openRoleCount === 1 ? 1 : 2;

  const enemyTanks = oppPicks.filter((ch) => isTruePrimaryTank(model.champions[ch])).length;
  const enemyEngage = oppPicks.reduce((a, ch) => a + (model.champions[ch]?.engage ?? 0), 0);
  const enemyPoke = oppPicks.filter((ch) => (model.champions[ch]?.range_poke ?? 0) >= 3).length;

  const starterScoreOf = (role: Role, champ: string): number => {
    const pe = ourLineup[role]?.pool?.find((p) => p.champion === champ);
    if (!pe || pe.games <= 0) return 0;
    const ebWr = pe.eb_wr ?? (pe.wins + 2.0) / (pe.games + 4.0);
    return (
      Math.log1p(pe.games) * (0.45 + 1.85 * Math.max(0, ebWr - 0.36)) +
      (ebWr - 0.5) * 4.2 +
      (pe.hot_streak ? 0.35 : 0)
    );
  };

  /**
   * Builds an exclusion set that ALWAYS contains `unavailable`, ALL locked champions,
   * AND ALL unchanged same-game picks from roles not targeted by this archetype.
   * Guarantees zero same-game duplicate champions across every archetype!
   */
  const makeExcludeSet = (targetRoles: Role[]): Set<string> => {
    const targetSet = new Set(targetRoles);
    const ex = new Set(unavailable);
    for (const ch of Object.values(effectiveLocked)) {
      if (ch) ex.add(ch);
    }
    for (const [r, ch] of currentEntries) {
      if (!targetSet.has(r) && ch) ex.add(ch);
    }
    return ex;
  };

  const pickBest = (
    role: Role,
    exclude: Set<string>,
    predicate: (cm: ChampionModelEntry) => boolean,
    bonusFn?: (cm: ChampionModelEntry) => number
  ): string | null => {
    const pl = ourLineup[role];
    const poolMap = new Map(pl?.pool?.map((p) => [p.champion, p]) ?? []);
    let best: { name: string; score: number } | null = null;
    for (const cm of Object.values(model.champions)) {
      if (exclude.has(cm.name) || isVetoedBy(pl, cm.name)) continue;
      const pe = poolMap.get(cm.name);
      // Never suggest a starter's proven 0W-2L+ or <45% WR (3+g) losing trap inside an optional Synergy Upgrade package!
      if (pe && ((pe.games >= 2 && pe.wins === 0) || (pe.games >= 3 && pe.raw_wr < 0.45))) continue;
      const rp = cm.active_role_probs[role] ?? 0;
      const minRp = role === "bot" && cm.damage === "AP" ? 0.16 : role === "jungle" ? 0.35 : 0.3;
      if (rp < minRp && (!pe || pe.games < 2)) continue;
      if ((cm.pro_picks < 15 || (cm.patch_presence < 0.02 && cm.pro_picks < 25)) && (!pe || pe.games < 2)) continue;
      if (!predicate(cm)) continue;
      const isFringeNoPool = !pe && cm.patch_presence < 0.06 && cm.pro_picks < 55;
      const starter = starterScoreOf(role, cm.name);
      const meta = cm.patch_presence * 2.1 + Math.min(1.0, cm.pro_picks / 140) * 0.55 + rp * 0.45;
      const extra = bonusFn ? bonusFn(cm) : 0;
      const sc = starter * 1.35 + meta + extra - (isFringeNoPool ? 1.5 : 0);
      if (!best || sc > best.score) best = { name: cm.name, score: sc };
    }
    return best?.name ?? null;
  };

  const resolveRole = (
    role: Role,
    exclude: Set<string>,
    predicate: (cm: ChampionModelEntry) => boolean,
    bonusFn?: (cm: ChampionModelEntry) => number
  ): string | null => {
    const locked = effectiveLocked[role];
    if (locked) {
      exclude.add(locked);
      return locked;
    }
    const picked = pickBest(role, exclude, predicate, bonusFn);
    if (picked) exclude.add(picked);
    return picked;
  };

  const extractChanges = (
    drafted: Partial<Record<Role, string | null>>
  ): Partial<Record<Role, string>> => {
    const changes: Partial<Record<Role, string>> = {};
    for (const r of ROLES) {
      const ch = drafted[r];
      if (!ch || effectiveLocked[r]) continue;
      if (ch !== currentPicks[r]) changes[r] = ch;
    }
    return changes;
  };

  const formatChangeList = (changes: Partial<Record<Role, string>>): string =>
    ROLES.filter((r) => Boolean(changes[r]))
      .map((r) => changes[r]!)
      .join(" + ");

  interface ScoredCandidatePkg {
    pkg: CoordinatedCompPackage;
    archetypeBonus: number;
    comfortAvg: number;
  }
  const rawCandidates: ScoredCandidatePkg[] = [];

  const registerPkg = (pkg: CoordinatedCompPackage, archetypeBonus: number) => {
    let entries = Object.entries(pkg.changes) as Array<[Role, string]>;
    if (entries.length < minOpenSlotCount) return;
    // Clamp coordinated packages strictly to 2..4 slots (never a 5-slot full-team overwrite)
    if (entries.length > 4) {
      const dropped = entries.slice(4);
      entries = entries.slice(0, 4);
      const trimmedChanges = Object.fromEntries(entries) as Partial<Record<Role, string>>;
      const trimmedListText = formatChangeList(trimmedChanges);
      const mentionsDropped = dropped.some(([, ch]) => pkg.rationale.includes(ch));
      const nextRationale = mentionsDropped
        ? `Coordinates ${trimmedListText} across 4 slots to stabilize 5v5 frontline, engage & damage balance.`
        : pkg.rationale;
      pkg = {
        ...pkg,
        slotCount: 4,
        changes: trimmedChanges,
        title: pkg.title
          .replace(/^5-Slot/, "4-Slot")
          .replace(/\([^)]*\)$/, `(${trimmedListText})`),
        rationale: nextRationale,
      };
    }
    const comfortAvg =
      entries.reduce((acc, [r, ch]) => acc + starterScoreOf(r, ch), 0) / entries.length;
    rawCandidates.push({ pkg, archetypeBonus, comfortAvg });
  };

  // Archetype 1 (2-Slot): Front-to-Back AP Control/Shred Mid + Sustained DPS Bot
  {
    const ex = makeExcludeSet(["mid", "bot"]);
    const curSup = effectiveLocked.support ?? currentPicks.support;
    const apMid = resolveRole(
      "mid",
      ex,
      (cm) =>
        cm.damage === "AP" &&
        (cm.waveclear ?? cm.range_poke) >= 2 &&
        (enemyTanks >= 2 ? (cm.tank_shred ?? 1) >= 2 : true),
      (cm) =>
        (cm.tank_shred ?? 1) * 0.4 +
        cm.peel * 0.25 +
        (OBJECTIVE_ZONE_CONTROLLERS.has(cm.name) ? 0.35 : 0)
    );
    const dpsBot = resolveRole(
      "bot",
      ex,
      (cm) =>
        cm.damage !== "AP" &&
        cm.damage !== "TANK" &&
        (cm.tank_shred ?? 2) >= (enemyTanks >= 2 ? 2 : 1) &&
        (!curSup || cm.name !== "Kalista" || ENGAGE_TANK_SUPS.has(curSup) || curSup === "Renata Glasc"),
      (cm) =>
        (cm.tank_shred ?? 2) * 0.45 +
        (curSup
          ? evaluateBotSupDuo(
              cm.name,
              curSup,
              enemyEngage,
              Object.values(currentPicks).filter(Boolean) as string[],
              model,
              "en"
            ).delta * 0.65
          : 0)
    );
    const changes = extractChanges({ mid: apMid, bot: dpsBot });
    const cnt = Object.keys(changes).length;
    const midIsTrulyAp = Boolean(apMid && model.champions[apMid]?.damage === "AP");
    const botIsTrulyDps = Boolean(
      dpsBot &&
        model.champions[dpsBot]?.damage !== "AP" &&
        model.champions[dpsBot]?.damage !== "TANK"
    );
    if (apMid && midIsTrulyAp && dpsBot && botIsTrulyDps && cnt >= minOpenSlotCount) {
      const synNote = curSup
        ? evaluateBotSupDuo(
            dpsBot,
            curSup,
            enemyEngage,
            Object.values(currentPicks).filter(Boolean) as string[],
            model,
            "en"
          ).label
        : `${apMid} + ${dpsBot}`;
      registerPkg(
        {
          id: "pkg_2slot_ap_mid_shred_bot",
          slotCount: cnt,
          title: `${cnt}-Slot Front-to-Back Core (${formatChangeList(changes)})`,
          changes,
          rationale: `Pairs ${apMid} AP control with ${dpsBot} sustained DPS${enemyTanks >= 2 ? ` into ${enemyTanks} tanks` : ""}${curSup ? ` alongside ${curSup}` : ""}.`,
          synergyTag: synNote,
        },
        enemyTanks >= 2 ? 1.1 : 0.45
      );
    }
  }

  // Archetype 2 (2-3 Slot): Cross-Lane AD Mid + AP Bot + Matching CC/Poke Support
  {
    const ex = makeExcludeSet(["mid", "bot", "support"]);
    const adMid = resolveRole("mid", ex, (cm) => cm.damage === "AD" && (cm.active_role_probs.mid ?? 0) >= 0.2);
    const apBot = resolveRole("bot", ex, (cm) => cm.damage === "AP", (cm) => (cm.waveclear ?? 2) * 0.25);
    const fitSup = resolveRole(
      "support",
      ex,
      (cm) =>
        (HARD_CC_ENGAGE_SUPS.has(cm.name) || POKE_PUSH_SUPS.has(cm.name)) &&
        !AA_BUFF_ENCHANTERS.has(cm.name) &&
        cm.name !== "Braum",
      (cm) =>
        (isTruePrimaryTank(cm) ? 0.75 : 0) +
        (adMid && (adMid === "Yone" || adMid === "Yasuo") && KNOCKUP_ENABLERS.has(cm.name) ? 0.65 : 0) +
        (enemyEngage >= 8 && cm.peel >= 2 ? 0.4 : 0)
    );
    const changes = extractChanges({ mid: adMid, bot: apBot, support: fitSup });
    const cnt = Object.keys(changes).length;
    // Verify locked/resolved lanes truly satisfy Cross-Lane AD Mid + AP Bot + compatible Support
    const midIsTrulyAd = Boolean(adMid && model.champions[adMid]?.damage === "AD");
    const botIsTrulyAp = Boolean(apBot && model.champions[apBot]?.damage === "AP");
    const supIsCrossLaneOk = Boolean(
      fitSup && !AA_BUFF_ENCHANTERS.has(fitSup) && fitSup !== "Braum"
    );
    if (adMid && midIsTrulyAd && apBot && botIsTrulyAp && fitSup && supIsCrossLaneOk && cnt >= minOpenSlotCount) {
      registerPkg(
        {
          id: "pkg_3slot_ad_mid_ap_bot_sup",
          slotCount: cnt,
          title: `${cnt}-Slot Cross-Lane Package (${formatChangeList(changes)})`,
          changes,
          rationale: `Balances ${adMid} AD Mid with ${apBot} AP Bot and aligns ${fitSup} for bot-lane setup & teamfight CC.`,
          synergyTag: `${apBot} + ${fitSup} · ${adMid} setup`,
        },
        0.55
      );
    }
  }

  // Archetype 3 (2-4 Slot): Protect-the-Carry / Anti-Dive Scaling
  {
    const ex = makeExcludeSet(["top", "mid", "bot", "support"]);
    const curJgl = effectiveLocked.jungle ?? currentPicks.jungle;
    const isSejJgl = curJgl === "Sejuani";
    const isTrueHyperCarryBot = (cm: ChampionModelEntry | undefined): boolean =>
      Boolean(
        cm &&
          cm.name !== "Kalista" &&
          cm.name !== "Caitlyn" &&
          !CASTER_POKE_BOTS.has(cm.name) &&
          (HYPER_CARRY_BOTS.has(cm.name) ||
            (cm.damage === "AD" && cm.scaling >= 3 && cm.archetype === "front_to_back"))
      );
    const tankTop = resolveRole(
      "top",
      ex,
      (cm) => isTruePrimaryTank(cm),
      (cm) => (isSejJgl && MELEE_CHAMPS.has(cm.name) ? 0.65 : 0) + cm.peel * 0.25
    );
    const zoneMid = resolveRole(
      "mid",
      ex,
      (cm) => cm.damage === "AP" && (OBJECTIVE_ZONE_CONTROLLERS.has(cm.name) || cm.peel >= 2),
      (cm) => cm.scaling * 0.35 + cm.peel * 0.35
    );
    const hyperBot = resolveRole(
      "bot",
      ex,
      (cm) => isTrueHyperCarryBot(cm),
      (cm) => (cm.tank_shred ?? 2) * 0.4
    );
    const preMelees = [tankTop, zoneMid, hyperBot].filter((c) => Boolean(c && MELEE_CHAMPS.has(c))).length;
    const needMeleeSup = isSejJgl && preMelees < 2;
    const needTankSup = !tankTop || !isTruePrimaryTank(model.champions[tankTop]);
    const peelSup = resolveRole(
      "support",
      ex,
      (cm) =>
        (PEEL_WARDEN_SUPS.has(cm.name) || (needTankSup && isTruePrimaryTank(cm))) &&
        (!needMeleeSup || MELEE_CHAMPS.has(cm.name)) &&
        (!needTankSup || isTruePrimaryTank(cm)),
      (cm) =>
        cm.peel * 0.4 +
        (isTruePrimaryTank(cm) ? 0.45 : 0) +
        (hyperBot
          ? evaluateBotSupDuo(
              hyperBot,
              cm.name,
              enemyEngage,
              [tankTop ?? "", zoneMid ?? "", hyperBot],
              model,
              "en"
            ).delta * 0.65
          : 0)
    );
    const changes = extractChanges({ top: tankTop, mid: zoneMid, bot: hyperBot, support: peelSup });
    const cnt = Object.keys(changes).length;
    const botPoolEntry = hyperBot ? ourLineup.bot?.pool?.find((p) => p.champion === hyperBot) : undefined;
    const isKeepingLosingUnchangedBot = Boolean(
      hyperBot &&
        !changes.bot &&
        currentPicks.bot === hyperBot &&
        botPoolEntry &&
        botPoolEntry.games >= 2 &&
        botPoolEntry.raw_wr < 0.45
    );
    const zoneMidCm = zoneMid ? model.champions[zoneMid] : undefined;
    const midIsTrulyZone = Boolean(
      zoneMidCm &&
        zoneMidCm.damage === "AP" &&
        (OBJECTIVE_ZONE_CONTROLLERS.has(zoneMidCm.name) || zoneMidCm.peel >= 2)
    );
    const botIsTrulyHyper = Boolean(hyperBot && isTrueHyperCarryBot(model.champions[hyperBot]));
    const supIsTrulyPeel = Boolean(
      peelSup && (PEEL_WARDEN_SUPS.has(peelSup) || (model.champions[peelSup]?.peel ?? 0) >= 2)
    );
    if (
      tankTop &&
      zoneMid &&
      midIsTrulyZone &&
      hyperBot &&
      botIsTrulyHyper &&
      !isKeepingLosingUnchangedBot &&
      peelSup &&
      supIsTrulyPeel &&
      cnt >= Math.min(3, Math.max(minOpenSlotCount, openRoleCount))
    ) {
      const topIsFrontline = (model.champions[tankTop]?.frontline ?? 0) >= 2;
      registerPkg(
        {
          id: "pkg_antidive_protect_carry",
          slotCount: cnt,
          title: `${cnt}-Slot Protect-the-Carry (${formatChangeList(changes)})`,
          changes,
          rationale: topIsFrontline
            ? `Anchors ${hyperBot} late carry behind ${tankTop} frontline and ${peelSup} peel, with ${zoneMid} controlling objective chokes.`
            : `Anchors ${hyperBot} late carry with ${peelSup} peel and ${tankTop} side-lane pressure, while ${zoneMid} controls objective chokes.`,
          synergyTag: `${hyperBot} + ${peelSup} · Anti-Dive`,
        },
        enemyEngage >= 8 ? 1.25 : 0.65
      );
    }
  }

  // Archetype 4 (2-4 Slot): 5v5 Engage / Wombo Dive
  {
    const ex = makeExcludeSet(["top", "mid", "bot", "support"]);
    const curJgl = effectiveLocked.jungle ?? currentPicks.jungle;
    const isSejJgl = curJgl === "Sejuani";
    const womboMid = resolveRole(
      "mid",
      ex,
      (cm) => cm.damage === "AP" && AOE_WOMBO_PAYOFFS.has(cm.name),
      (cm) =>
        (curJgl && BALL_DELIVERY_PARTNERS.has(curJgl) && cm.name === "Orianna" ? 0.95 : 0) +
        (cm.waveclear ?? 2) * 0.25
    );
    const initTop = resolveRole(
      "top",
      ex,
      (cm) => PRIMARY_INITIATORS.has(cm.name) || cm.engage >= 2,
      (cm) =>
        (womboMid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.65 : 0) +
        (isTruePrimaryTank(cm) ? 0.65 : cm.frontline >= 2 ? 0.25 : 0) +
        (isSejJgl && MELEE_CHAMPS.has(cm.name) ? 0.6 : 0)
    );
    const hasTankAlready = Boolean(
      (curJgl && isTruePrimaryTank(model.champions[curJgl])) ||
        (initTop && isTruePrimaryTank(model.champions[initTop]))
    );
    const preMelees = [initTop, womboMid].filter((c) => Boolean(c && MELEE_CHAMPS.has(c))).length;
    const needMeleeSup = isSejJgl && preMelees < 2;
    const engageSup = resolveRole(
      "support",
      ex,
      (cm) =>
        HARD_CC_ENGAGE_SUPS.has(cm.name) &&
        (hasTankAlready ? cm.engage >= 2 || isTruePrimaryTank(cm) : isTruePrimaryTank(cm)) &&
        (!needMeleeSup || MELEE_CHAMPS.has(cm.name)),
      (cm) =>
        (womboMid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.6 : 0) +
        cm.engage * 0.25 +
        (isTruePrimaryTank(cm) ? 0.45 : 0)
    );
    const followBot = resolveRole(
      "bot",
      ex,
      (cm) =>
        cm.damage !== "AP" &&
        cm.damage !== "TANK" &&
        (!engageSup ||
          cm.name !== "Kalista" ||
          ENGAGE_TANK_SUPS.has(engageSup) ||
          engageSup === "Renata Glasc"),
      (cm) =>
        (engageSup
          ? evaluateBotSupDuo(
              cm.name,
              engageSup,
              enemyEngage,
              [initTop ?? "", womboMid ?? "", engageSup],
              model,
              "en"
            ).delta * 0.75
          : 0) +
        (cm.tank_shred ?? 2) * 0.35
    );
    const changes = extractChanges({ top: initTop, mid: womboMid, bot: followBot, support: engageSup });
    const cnt = Object.keys(changes).length;
    const initTopIsEngage = Boolean(
      initTop && (PRIMARY_INITIATORS.has(initTop) || (model.champions[initTop]?.engage ?? 0) >= 2)
    );
    const curJglIsEngage = Boolean(
      curJgl && (PRIMARY_INITIATORS.has(curJgl) || (model.champions[curJgl]?.engage ?? 0) >= 2)
    );
    const primaryInitiatorLabel = initTopIsEngage
      ? initTop!
      : curJglIsEngage
        ? curJgl!
        : null;
    const womboMidIsTrueAoe = Boolean(
      womboMid &&
        model.champions[womboMid]?.damage === "AP" &&
        AOE_WOMBO_PAYOFFS.has(womboMid)
    );
    if (
      initTop &&
      womboMid &&
      womboMidIsTrueAoe &&
      followBot &&
      engageSup &&
      (initTopIsEngage || curJglIsEngage) &&
      cnt >= Math.min(3, Math.max(minOpenSlotCount, openRoleCount))
    ) {
      const comboTitle =
        womboMid === "Orianna" &&
        ((initTopIsEngage && BALL_DELIVERY_PARTNERS.has(initTop)) ||
          BALL_DELIVERY_PARTNERS.has(engageSup) ||
          (curJgl && BALL_DELIVERY_PARTNERS.has(curJgl)))
          ? "Ball Delivery"
          : "5v5 Wombo";
      const engagePairText =
        primaryInitiatorLabel && primaryInitiatorLabel !== engageSup
          ? `${primaryInitiatorLabel} + ${engageSup}`
          : engageSup;
      registerPkg(
        {
          id: "pkg_5v5_wombo_engage",
          slotCount: cnt,
          title: `${cnt}-Slot ${comboTitle} (${formatChangeList(changes)})`,
          changes,
          rationale: `Layers ${engagePairText} engage into ${womboMid} AoE payoff while ${followBot} cleans up teamfights & objectives.`,
          synergyTag: `${comboTitle}: ${primaryInitiatorLabel ?? engageSup} → ${womboMid}`,
        },
        enemyPoke >= 2 ? 1.3 : 0.75
      );
    }
  }

  // Archetype 5 (2-4 Slot): AP Top + AD Mid Flex Identity
  {
    const ex = makeExcludeSet(["top", "mid", "bot", "support"]);
    const curJgl = effectiveLocked.jungle ?? currentPicks.jungle;
    const isSejuaniJgl = curJgl === "Sejuani";
    const apTop = resolveRole(
      "top",
      ex,
      (cm) => cm.damage === "AP",
      (cm) =>
        (cm.tank_shred ?? 1) * 0.35 +
        (isSejuaniJgl && MELEE_CHAMPS.has(cm.name) ? 0.8 : 0) +
        (AOE_WOMBO_PAYOFFS.has(cm.name) ? 0.25 : 0)
    );
    const adMid = resolveRole(
      "mid",
      ex,
      (cm) => cm.damage === "AD" && (cm.active_role_probs.mid ?? 0) >= 0.2,
      (cm) => (isSejuaniJgl && MELEE_CHAMPS.has(cm.name) ? 0.45 : 0)
    );
    const shredBot = resolveRole(
      "bot",
      ex,
      (cm) => cm.damage !== "AP" && cm.damage !== "TANK" && (cm.tank_shred ?? 2) >= 2,
      (cm) => (cm.tank_shred ?? 2) * 0.4
    );
    const preMeleeCount = [apTop, adMid, shredBot].filter((c) => Boolean(c && MELEE_CHAMPS.has(c))).length;
    const needMeleeSup = isSejuaniJgl && preMeleeCount < 2;
    const jglIsTank = Boolean(curJgl && isTruePrimaryTank(model.champions[curJgl]));
    const peelTankSup = resolveRole(
      "support",
      ex,
      (cm) =>
        (jglIsTank ? isTruePrimaryTank(cm) || PEEL_WARDEN_SUPS.has(cm.name) : isTruePrimaryTank(cm)) &&
        (!needMeleeSup || MELEE_CHAMPS.has(cm.name)) &&
        (shredBot !== "Kalista" || ENGAGE_TANK_SUPS.has(cm.name) || cm.name === "Renata Glasc" || cm.name === "Neeko" || cm.name === "Taric") &&
        !((shredBot === "Ezreal" || shredBot === "Jhin") && AA_BUFF_ENCHANTERS.has(cm.name)),
      (cm) =>
        (isTruePrimaryTank(cm) ? 0.65 : 0) +
        (shredBot
          ? evaluateBotSupDuo(
              shredBot,
              cm.name,
              enemyEngage,
              [apTop ?? "", adMid ?? "", shredBot],
              model,
              "en"
            ).delta * 0.65
          : 0) +
        ((adMid === "Yone" || adMid === "Yasuo") && KNOCKUP_ENABLERS.has(cm.name) ? 0.5 : 0)
    );
    const changes = extractChanges({ top: apTop, mid: adMid, bot: shredBot, support: peelTankSup });
    const cnt = Object.keys(changes).length;
    const topIsTrulyAp = Boolean(apTop && model.champions[apTop]?.damage === "AP");
    const midIsTrulyAd = Boolean(adMid && model.champions[adMid]?.damage === "AD");
    if (apTop && topIsTrulyAp && adMid && midIsTrulyAd && shredBot && peelTankSup && cnt >= Math.min(3, Math.max(minOpenSlotCount, openRoleCount))) {
      registerPkg(
        {
          id: "pkg_4slot_ap_top_ad_mid_duo",
          slotCount: cnt,
          title: `${cnt}-Slot AP Top + AD Mid Pivot (${formatChangeList(changes)})`,
          changes,
          rationale: `${apTop} AP Top unlocks ${adMid} AD Mid while pairing ${shredBot} + ${peelTankSup} for cohesive Bot–Sup, 5v5 teamfight & frontline.`,
          synergyTag: `${shredBot} + ${peelTankSup} · AP Top + AD Mid`,
        },
        0.55
      );
    }
  }

  // Archetype 6 (Jungle-Completing): Primary Tank Engage Jungle + Open-Role Stabilizer
  // Guarantees boards with 3-4 locked non-jungle roles still receive cohesive Tank Jungle completions!
  if (!effectiveLocked.jungle) {
    const ex = makeExcludeSet(["jungle", "top", "mid", "bot", "support"]);
    const lockedOtherChamps = ROLES.filter((r) => r !== "jungle")
      .map((r) => effectiveLocked[r])
      .filter((x): x is string => Boolean(x));
    const lockedMelees = lockedOtherChamps.filter((c) => MELEE_CHAMPS.has(c)).length;
    const lockedMid = effectiveLocked.mid;
    const tankJgl = resolveRole(
      "jungle",
      ex,
      (cm) =>
        isTruePrimaryTank(cm) &&
        (cm.active_role_probs.jungle ?? 0) >= 0.65 &&
        cm.pro_picks >= 20 &&
        cm.patch_presence >= 0.06 &&
        (cm.name !== "Sejuani" || lockedMelees >= 2 || openRoleCount >= 2),
      (cm) =>
        cm.engage * 0.4 +
        (lockedMid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.85 : 0) +
        (cm.name === "Sejuani" && lockedMelees >= 2 ? 0.75 : 0)
    );
    if (tankJgl) {
      const drafted: Partial<Record<Role, string | null>> = {
        top: effectiveLocked.top ?? null,
        jungle: tankJgl,
        mid: effectiveLocked.mid ?? null,
        bot: effectiveLocked.bot ?? null,
        support: effectiveLocked.support ?? null,
      };
      // Determine damage balance of already locked lanes
      let curAd = 0;
      let curAp = 0;
      for (const r of ROLES) {
        const ch = drafted[r];
        if (!ch) continue;
        const cm = model.champions[ch];
        if (!cm) continue;
        const w = r === "support" ? 0.25 : 1.0;
        if (cm.damage === "AD") curAd += w;
        else if (cm.damage === "AP") curAp += w;
        else if (cm.damage === "MIX") {
          curAd += 0.5 * w;
          curAp += 0.5 * w;
        }
      }
      if (!drafted.mid) {
        drafted.mid = resolveRole(
          "mid",
          ex,
          (cm) => (curAp < 0.5 ? cm.damage === "AP" : cm.damage !== "TANK"),
          (cm) =>
            (BALL_DELIVERY_PARTNERS.has(tankJgl) && cm.name === "Orianna" ? 0.8 : 0) +
            (cm.waveclear ?? 2) * 0.25
        );
      }
      if (!drafted.top) {
        drafted.top = resolveRole(
          "top",
          ex,
          (cm) =>
            (tankJgl === "Sejuani" ? MELEE_CHAMPS.has(cm.name) : true) &&
            (curAp < 0.5 && drafted.mid && model.champions[drafted.mid]?.damage !== "AP"
              ? cm.damage === "AP"
              : true),
          (cm) => (cm.frontline >= 2 ? 0.35 : 0) + (tankJgl === "Sejuani" && MELEE_CHAMPS.has(cm.name) ? 0.6 : 0)
        );
      }
      if (!drafted.bot) {
        const lockedSup = drafted.support;
        drafted.bot = resolveRole(
          "bot",
          ex,
          (cm) =>
            (curAd < 0.5 ? cm.damage === "AD" || cm.damage === "MIX" : cm.damage !== "TANK") &&
            (!lockedSup || cm.name !== "Kalista" || ENGAGE_TANK_SUPS.has(lockedSup) || lockedSup === "Renata Glasc"),
          (cm) => (cm.tank_shred ?? 2) * 0.4
        );
      }
      if (!drafted.support) {
        const curBot = drafted.bot;
        const nonJglMelees = [drafted.top, drafted.mid, drafted.bot].filter(
          (c) => Boolean(c && MELEE_CHAMPS.has(c))
        ).length;
        const needMeleeSup = tankJgl === "Sejuani" && nonJglMelees < 2;
        drafted.support = resolveRole(
          "support",
          ex,
          (cm) =>
            (!needMeleeSup || MELEE_CHAMPS.has(cm.name)) &&
            (curBot !== "Kalista" || ENGAGE_TANK_SUPS.has(cm.name) || cm.name === "Renata Glasc"),
          (cm) =>
            (curBot
              ? evaluateBotSupDuo(curBot, cm.name, enemyEngage, [tankJgl, drafted.top ?? "", drafted.mid ?? ""], model, "en").delta * 0.7
              : 0) +
            cm.peel * 0.25
        );
      }
      const changes = extractChanges(drafted);
      const cnt = Object.keys(changes).length;
      if (cnt >= minOpenSlotCount) {
        registerPkg(
          {
            id: "pkg_jgl_tank_engage_complete",
            slotCount: cnt,
            title: `${cnt}-Slot Tank Jungle Anchor (${formatChangeList(changes)})`,
            changes,
            rationale: `Locks ${tankJgl} primary tank engage in Jungle${cnt > 1 ? ` with ${ROLES.filter((r) => r !== "jungle" && changes[r]).map((r) => changes[r]).join(" + ")}` : ""} to stabilize 5v5 frontline and damage balance.`,
            synergyTag: `${tankJgl} Frontline · Jungle Anchor`,
          },
          0.75
        );
      }
    }
  }

  // Archetype 7 (Jungle-Completing): Skirmish / AP-Balance / Ball-Delivery Jungle + Synergy Partner
  if (!effectiveLocked.jungle) {
    const ex = makeExcludeSet(["jungle", "top", "mid", "bot", "support"]);
    const lockedAll = ROLES.map((r) => effectiveLocked[r]).filter((x): x is string => Boolean(x));
    const lockedHasTank = lockedAll.some((c) => isTruePrimaryTank(model.champions[c]));
    let lockedAd = 0;
    let lockedAp = 0;
    for (const r of ROLES) {
      const ch = effectiveLocked[r];
      if (!ch) continue;
      const cm = model.champions[ch];
      if (!cm) continue;
      const w = r === "support" ? 0.25 : 1.0;
      if (cm.damage === "AD") lockedAd += w;
      else if (cm.damage === "AP") lockedAp += w;
      else if (cm.damage === "MIX") {
        lockedAd += 0.5 * w;
        lockedAp += 0.5 * w;
      }
    }
    const wantApJgl = lockedAd >= 1.5 && lockedAp < 0.5;
    const onlyJungleOpen = openRoleCount === 1;
    const skirmJgl = resolveRole(
      "jungle",
      ex,
      (cm) => {
        if (onlyJungleOpen && !lockedHasTank && !isTruePrimaryTank(cm)) return false;
        if (wantApJgl) return cm.damage === "AP" || cm.damage === "MIX";
        return cm.engage >= 2 || cm.early_prio >= 2 || BALL_DELIVERY_PARTNERS.has(cm.name);
      },
      (cm) =>
        (effectiveLocked.mid === "Orianna" && BALL_DELIVERY_PARTNERS.has(cm.name) ? 0.95 : 0) +
        (wantApJgl && cm.damage === "AP" ? 0.85 : 0) +
        (cm.frontline >= 2 ? 0.45 : 0) +
        cm.early_prio * 0.25
    );
    if (skirmJgl) {
      const drafted: Partial<Record<Role, string | null>> = {
        top: effectiveLocked.top ?? null,
        jungle: skirmJgl,
        mid: effectiveLocked.mid ?? null,
        bot: effectiveLocked.bot ?? null,
        support: effectiveLocked.support ?? null,
      };
      const hasTankNow =
        lockedHasTank || isTruePrimaryTank(model.champions[skirmJgl]);
      const needTankInOpenFront = !hasTankNow;
      if (!drafted.support) {
        const curBot = drafted.bot;
        drafted.support = resolveRole(
          "support",
          ex,
          (cm) =>
            (needTankInOpenFront && !(!drafted.top) ? isTruePrimaryTank(cm) : true) &&
            (curBot !== "Kalista" || ENGAGE_TANK_SUPS.has(cm.name) || cm.name === "Renata Glasc"),
          (cm) => (needTankInOpenFront && isTruePrimaryTank(cm) ? 1.15 : 0) + cm.engage * 0.3
        );
      }
      const hasTankAfterSup =
        hasTankNow || Boolean(drafted.support && isTruePrimaryTank(model.champions[drafted.support]));
      if (!drafted.top) {
        drafted.top = resolveRole(
          "top",
          ex,
          (cm) => (!hasTankAfterSup ? isTruePrimaryTank(cm) : true),
          (cm) => (!hasTankAfterSup && isTruePrimaryTank(cm) ? 1.2 : 0) + cm.engage * 0.25
        );
      }
      if (!drafted.mid) {
        const curApNow =
          lockedAp + (model.champions[skirmJgl]?.damage === "AP" ? 1 : 0);
        drafted.mid = resolveRole(
          "mid",
          ex,
          (cm) => (curApNow < 0.5 ? cm.damage === "AP" : cm.damage !== "TANK"),
          (cm) =>
            (BALL_DELIVERY_PARTNERS.has(skirmJgl) && cm.name === "Orianna" ? 0.9 : 0) +
            (cm.waveclear ?? 2) * 0.25
        );
      }
      if (!drafted.bot) {
        const curSup = drafted.support;
        drafted.bot = resolveRole(
          "bot",
          ex,
          (cm) =>
            cm.damage !== "TANK" &&
            (!curSup || cm.name !== "Kalista" || ENGAGE_TANK_SUPS.has(curSup) || curSup === "Renata Glasc"),
          (cm) => (cm.tank_shred ?? 2) * 0.35
        );
      }
      const changes = extractChanges(drafted);
      const cnt = Object.keys(changes).length;
      if (cnt >= minOpenSlotCount) {
        const label =
          wantApJgl && model.champions[skirmJgl]?.damage === "AP"
            ? "AP Jungle Tempo"
            : effectiveLocked.mid === "Orianna" && BALL_DELIVERY_PARTNERS.has(skirmJgl)
              ? "Ball Delivery Jungle"
              : "Skirmish Jungle Core";
        registerPkg(
          {
            id: "pkg_jgl_skirmish_synergy_complete",
            slotCount: cnt,
            title: `${cnt}-Slot ${label} (${formatChangeList(changes)})`,
            changes,
            rationale: `Completes Jungle with ${skirmJgl} to unlock skirmish tempo & synergy${cnt > 1 ? ` paired with ${ROLES.filter((r) => r !== "jungle" && changes[r]).map((r) => changes[r]).join(" + ")}` : ""}.`,
            synergyTag: `${skirmJgl} · ${label}`,
          },
          wantApJgl ? 0.9 : 0.65
        );
      }
    }
  }

  // Strict Self-Validation Gate + Team-Authenticity Ranking + Anti-Clone Diversity Filter!
  const basePicksList = Object.values(currentPicks).filter((x): x is string => Boolean(x));
  const baseWarnCount =
    basePicksList.length >= 4
      ? evaluateCompSynergySide(basePicksList, oppPicks, model, "en", currentPicks).warnings.length
      : 99;
  const lockedCount = Object.keys(effectiveLocked).length;
  const isSevereCompWarning = (w: string): boolean =>
    /tankless|sejuani|kalista|anti-synergy|clash|yasuo has 0|nidalee has 0/i.test(w);

  const allValidated = rawCandidates
    .map(({ pkg, archetypeBonus, comfortAvg }) => {
      // Assert no unavailable or locked role overrides in changes
      for (const [r, ch] of Object.entries(pkg.changes) as Array<[Role, string]>) {
        if (effectiveLocked[r] || unavailable.has(ch)) return null;
      }

      const merged: Partial<Record<Role, string>> = {
        ...currentPicks,
        ...effectiveLocked,
        ...pkg.changes,
      };
      const mergedList = Object.values(merged).filter((x): x is string => Boolean(x));

      // STRICT UNIQUENESS GATE: never emit same-game duplicate champions!
      if (new Set(mergedList).size !== mergedList.length) return null;

      // STRICT 5-MAN STRUCTURAL GATE: true tank frontline, mixed AD/AP, Sejuani melees, Kalista engage sup
      if (mergedList.length === 5) {
        let maxFront = 0;
        let adW = 0;
        let apW = 0;
        for (const r of ROLES) {
          const ch = merged[r];
          if (!ch) continue;
          const cm = model.champions[ch];
          if (!cm) continue;
          if (cm.frontline > maxFront) maxFront = cm.frontline;
          const w = r === "support" ? 0.25 : 1.0;
          if (cm.damage === "AD") adW += w;
          else if (cm.damage === "AP") apW += w;
          else if (cm.damage === "MIX") {
            adW += 0.5 * w;
            apW += 0.5 * w;
          }
        }
        if (maxFront < 3) return null;
        if (adW < 0.5 || apW < 0.5) return null;
        if (mergedList.includes("Sejuani")) {
          const meleeAllies = mergedList.filter(
            (c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)
          ).length;
          if (meleeAllies < 2) return null;
        }
        if (
          merged.bot === "Kalista" &&
          merged.support &&
          !ENGAGE_TANK_SUPS.has(merged.support) &&
          merged.support !== "Renata Glasc"
        ) {
          return null;
        }
      }

      if (mergedList.length < 4) {
        return { pkg, totalRank: comfortAvg * 1.4 + archetypeBonus + 5.5, warns: 0, severeWarns: 0 };
      }
      const audit = evaluateCompSynergySide(mergedList, oppPicks, model, "en", merged);
      const comboNote = audit.highlights[0] ? ` · ${audit.highlights[0]}` : "";
      const totalRank = audit.score * 0.85 + comfortAvg * 1.45 + archetypeBonus;
      const severeWarns = audit.warnings.filter(isSevereCompWarning).length;
      return {
        pkg: {
          ...pkg,
          synergyTag: `${audit.score.toFixed(1)}/10${comboNote}`,
        },
        totalRank,
        warns: audit.warnings.length,
        severeWarns,
      };
    })
    .filter(
      (
        x
      ): x is {
        pkg: CoordinatedCompPackage;
        totalRank: number;
        warns: number;
        severeWarns: number;
      } => Boolean(x)
    );

  // When 4 picks are already locked, 5-man-only mild checks (e.g. objective pit zone control) did not
  // fire on the 4-pick baseline (`baseWarnCount === 0`), so permit `severeWarns === 0` (preferring 0 warns, then <=1 mild warn)
  // rather than rejecting all valid 5th-pick completions!
  let validated = allValidated.filter((x) => x.warns === 0 || x.warns <= baseWarnCount);
  if (lockedCount === 4 && validated.length === 0) {
    const mildOnly = allValidated.filter((x) => x.severeWarns === 0 && x.warns <= 1);
    validated =
      mildOnly.length > 0
        ? mildOnly
        : allValidated.filter((x) => x.severeWarns === 0);
  }
  validated.sort(
    (a, b) => a.severeWarns - b.severeWarns || a.warns - b.warns || b.totalRank - a.totalRank
  );

  // Pick up to 3 genuinely distinct packages
  const chosen: CoordinatedCompPackage[] = [];
  const isDistinctFromChosen = (pkg: CoordinatedCompPackage): boolean => {
    const candVals = new Set(Object.values(pkg.changes));
    return !chosen.some((prev) => {
      const prevVals = new Set(Object.values(prev.changes));
      let shared = 0;
      for (const c of candVals) if (prevVals.has(c)) shared++;
      if (candVals.size === 1 && prevVals.size === 1) return shared === 1;
      return shared >= Math.min(candVals.size, prevVals.size) - 1 && shared >= 2;
    });
  };
  const bestTwoSlot = validated.find((c) => c.pkg.slotCount === 2);
  const topMultiSlot = validated.filter((c) => c.pkg.slotCount >= 3);
  for (const cand of topMultiSlot) {
    if (chosen.length >= (bestTwoSlot ? 2 : 3)) break;
    if (isDistinctFromChosen(cand.pkg)) chosen.push(cand.pkg);
  }
  if (bestTwoSlot && chosen.length < 3 && isDistinctFromChosen(bestTwoSlot.pkg)) {
    chosen.push(bestTwoSlot.pkg);
  }
  for (const cand of validated) {
    if (chosen.length >= 3) break;
    if (!chosen.includes(cand.pkg) && isDistinctFromChosen(cand.pkg)) {
      chosen.push(cand.pkg);
    }
  }
  return chosen;
}
