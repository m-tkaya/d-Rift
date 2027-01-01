import { presenceLabel } from "../meta-window";
import {
  BALL_DELIVERY_PARTNERS, KNOCKUP_ENABLERS,
  LUCIAN_ENABLERS, PASSIVE_ENCHANTERS
} from "../comp-synergy";
import { possessive, roleLabel } from "../i18n";
import {
  getActiveProtects,
  isPlanPick, poolRecordLabel, stageRecord, stageRecordFromWr, reasonWinPct
} from "../player-data";
import type {
  ChampionModelEntry, DraftModelBundle, Locale, PlayerProfile,
  Role, SynergyPair,
  TeamDossier
} from "../types";
import {
  resolveTeamRolesAndFlex,
  ROLES,
  type ResolvedPickRole
} from "./turn-rules";
import { type ActionSuggestion } from "./roster-fit";

export interface CoachGuardedSuggestion extends ActionSuggestion {
  ownComfortWarning?: string;
  lockedRoleBanWarning?: boolean;
  lowWrTrapWarning?: string;
  fearlessBanNote?: string;
}

/**
 * Live-UI display protection layer for the user's own ban turns (keeps `recommendSlotActions`
 * 100% bit-for-bit identical for Python===TS parity & walk-forward backtests!).
 * Demotes our own active starters' protected picks (`protect_our_picks`) and proven comfort picks
 * (`>=3g` and `>=50% WR`) below clean opponent-threat bans and labels them with an explicit warning.
 * In Phase 2 (`slotPhase === 2`), also demotes bans targeting roles the opponent has already locked
 * (`sum_r role_probs[r] * oppOpenRoleProbs[r] < 0.24`) below open-role bans.
 * Also applies three pro Hard Fearless coaching overlays:
 *  - Leave Low-WR Trap Open: demotes enemy losing volume traps (`>=3g, <=38% WR`) unless mandatory patch OP.
 *  - Automatic Fearless Pinch (Games 2–5, `burnedCount >= 8`): elevates bans cutting an open enemy role down to 0 proven picks.
 *  - Fearless Class Starvation (`Class Choke`, `burnedCount >= 10`): elevates bans when `<=2` meta Engage Supports, Primary Frontline, or Blind-Safe ADCs remain unburned.
 */
export function applyCoachBanDisplayGuard(params: {
  suggestions: ActionSuggestion[];
  ourTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppTeam?: TeamDossier;
  oppLineup?: Record<Role, PlayerProfile>;
  oppOpenRoleProbs?: Record<Role, number>;
  ourPicks?: string[];
  oppPicks?: string[];
  ourResolved?: ResolvedPickRole[];
  unavailable?: Set<string>;
  burnedCount?: number;
  slotPhase?: 1 | 2;
  skipOwnPoolProtect?: boolean;
  model?: DraftModelBundle;
  locale?: Locale;
  limit?: number;
}): CoachGuardedSuggestion[] {
  const {
    suggestions,
    ourTeam,
    ourLineup,
    oppTeam,
    oppLineup,
    oppOpenRoleProbs,
    ourPicks = [],
    oppPicks = [],
    ourResolved,
    unavailable,
    burnedCount = 0,
    slotPhase,
    skipOwnPoolProtect = false,
    model,
    locale = "en",
    limit = 6,
  } = params;
  const checkPhase2LockedRole = Boolean(slotPhase === 2 && oppOpenRoleProbs && model);
  const effectiveOurResolved =
    ourResolved ??
    (model && ourPicks.length > 0
      ? resolveTeamRolesAndFlex(ourPicks, model, ourTeam, ourLineup, "en").resolvedPicks
      : []);
  // In Phase 2, roles we have ALREADY locked in Phase 1 can no longer be picked by us —
  // never block Phase-2 combo-breaker bans (e.g. Rakan into Xayah, J4/Vi into Orianna) to "protect" a locked role!
  const ourLockedRoles = new Set<Role>();
  if (slotPhase === 2) {
    for (const rr of effectiveOurResolved) {
      if (rr.confidence >= 0.65) ourLockedRoles.add(rr.primaryRole);
    }
  }
  const openStarterNames = new Set(
    (Object.entries(ourLineup) as Array<[Role, PlayerProfile]>)
      .filter(([r]) => !ourLockedRoles.has(r))
      .map(([, pl]) => pl?.player_name)
      .filter(Boolean)
  );

  const ownWarningByChamp = new Map<string, string>();

  if (!skipOwnPoolProtect) {
    // 1. Protect Our Picks (matches Prep Brief "PROTECT" item, scoped to STILL-OPEN roles in Phase 2 & >=50% WR!)
    for (const p of getActiveProtects(ourTeam, ourLineup)) {
      if (!openStarterNames.has(p.player_name)) continue;
      if (p.player_wr < 0.5) continue;
      const pct = Math.round(p.ban_against_rate * 100);
      ownWarningByChamp.set(
        p.champion,
        `⚠ Own pool — protect: ${p.player_name} ${p.champion} (${pct}% banned vs us)`
      );
    }

    // 2. Proven starter comfort picks (>=3g & >=50% WR) + high-volume staples (>=6g & >=40% WR) in STILL-OPEN roles.
    // Asymmetric Opponent Monster Override: if the opponent's starter in the SAME open role dominates
    // this champion (>=8 games, >=78% WR, >=25pp higher WR than our starter's <=55% WR — e.g. Canyon 13W-2L 87% Vi
    // vs Oner 3W-3L 50% Vi), do NOT suppress banning it just to protect our borderline 50% staple!
    const effectiveOppForGuard = oppLineup ?? oppTeam?.active_lineup;
    for (const [roleKey, pl] of Object.entries(ourLineup) as Array<[Role, PlayerProfile]>) {
      if (ourLockedRoles.has(roleKey)) continue;
      const oppRoleStarter = effectiveOppForGuard?.[roleKey];
      for (const entry of pl?.pool ?? []) {
        const isProven = isPlanPick(entry, 3, 0.5);
        const isHighVolumeStaple = isPlanPick(entry, 6, 0.4);
        if ((isProven || isHighVolumeStaple) && !ownWarningByChamp.has(entry.champion)) {
          const oppSameHit = oppRoleStarter?.pool?.find((p) => p.champion === entry.champion);
          const oppOverwhelmingEdge = Boolean(
            oppSameHit &&
              oppSameHit.games >= 8 &&
              oppSameHit.raw_wr >= 0.78 &&
              entry.raw_wr <= 0.55 &&
              oppSameHit.raw_wr - entry.raw_wr >= 0.25
          );
          if (oppOverwhelmingEdge) continue;
          const wrPct = Math.round(entry.raw_wr * 100);
          ownWarningByChamp.set(
            entry.champion,
            entry.coachReady && entry.games < 3
              ? `⚠ Coach pick — protect: ${pl.player_name} ${poolRecordLabel(entry)}`
              : `⚠ Own comfort — protect: ${pl.player_name} ${stageRecordFromWr(entry.games, wrPct / 100)}`
          );
        }
      }
    }
  }

  // In Phase 2, track opponent roles already locked with >=60% confidence (e.g., Varus locked BOT)
  // so dominant single-role champions (>=70% meta share like Jinx BOT) are never suggested as P2 bans
  // unless an opponent starter in another genuinely open role plays them >=2 games.
  const oppLockedPrimaryRoles = new Set<Role>();
  if (checkPhase2LockedRole && oppPicks.length > 0 && model) {
    const oppRes = resolveTeamRolesAndFlex(oppPicks, model, oppTeam, oppLineup, "en").resolvedPicks;
    for (const rr of oppRes) {
      if (rr.confidence >= 0.65 && (oppOpenRoleProbs?.[rr.primaryRole] ?? 1) < 0.35) {
        oppLockedPrimaryRoles.add(rr.primaryRole);
      }
    }
  }
  const isClosedOppRoleBan = (champ: string): boolean => {
    if (!checkPhase2LockedRole || !oppOpenRoleProbs || !model) return false;
    const cm = model.champions[champ];
    if (!cm) return false;
    const openRoleFit = ROLES.reduce(
      (acc, r) => acc + (cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0),
      0
    );
    if (openRoleFit < 0.24) return true;
    if (oppLockedPrimaryRoles.size > 0) {
      const dominantInLocked = ROLES.some(
        (r) => oppLockedPrimaryRoles.has(r) && (cm.role_probs[r] ?? 0) >= 0.7
      );
      if (dominantInLocked) {
        const effectiveOpp = oppLineup ?? oppTeam?.active_lineup;
        const playedInOpenRole = ROLES.some((r) => {
          if (oppLockedPrimaryRoles.has(r) || (oppOpenRoleProbs[r] ?? 0) < 0.35) return false;
          const hit = effectiveOpp?.[r]?.pool?.find((p) => p.champion === champ);
          return (hit?.games ?? 0) >= 2;
        });
        if (!playedInOpenRole) return true;
      }
    }
    return false;
  };

  const poolByChamp = new Map<string, CoachGuardedSuggestion>();
  for (const rec of suggestions) {
    poolByChamp.set(rec.champion, {
      ...rec,
      tags: [...rec.tags],
      factors: rec.factors ? rec.factors.map((f) => ({ ...f })) : undefined,
    });
  }

  // E. Hard Fearless Pro-Coach Ban Intelligence (Games 2–5: Auto Lane Pinch + Class Starvation)
  // Fires strictly when prior Fearless games have burned >= 8 champions (never perturbs Game 1!).
  const effectiveOppForFearless = oppLineup ?? oppTeam?.active_lineup;
  if (burnedCount >= 8 && model && effectiveOppForFearless && !skipOwnPoolProtect) {
    const blockedFearless = new Set<string>([
      ...ourPicks,
      ...oppPicks,
      ...(unavailable ? Array.from(unavailable) : []),
    ]);
    const baseScoreF = suggestions[0]?.score ?? 3.5;
    const baseProbF = suggestions[0]?.probability ?? 0.08;

    const boostOrInjectFearless = (
      champ: string,
      role: Role,
      delta: number,
      tag: "Fearless Pinch" | "Class Choke",
      reason: string
    ) => {
      if (blockedFearless.has(champ) || ownWarningByChamp.has(champ) || isClosedOppRoleBan(champ)) {
        return;
      }
      const cm = model.champions[champ];
      if (!cm) return;
      const existing = poolByChamp.get(champ);
      if (existing) {
        existing.score = Number((existing.score + delta).toFixed(5));
        existing.tags = [tag, ...existing.tags.filter((x) => x !== tag)].slice(0, 3);
        existing.reason = reason;
        existing.fearlessBanNote = reason;
        if (existing.factors) {
          existing.factors = [
            { label: tag, value: Number(delta.toFixed(2)) },
            ...existing.factors.filter((f) => f.label !== tag),
          ].slice(0, 4);
        }
      } else {
        poolByChamp.set(champ, {
          champion: champ,
          role,
          score: Number((baseScoreF - 0.35 + delta).toFixed(5)),
          probability: Number(Math.min(0.55, Math.max(0.06, baseProbF + (delta - 0.4) * 0.04)).toFixed(5)),
          tags: [tag],
          reason,
          fearlessBanNote: reason,
          factors: [{ label: tag, value: Number(delta.toFixed(2)) }],
        });
      }
    };

    // E1. Automatic Fearless Role Pinch: opponent starter has only 1..3 proven (>=3g, >=50% WR) picks left open
    for (const r of ROLES) {
      if (oppOpenRoleProbs && (oppOpenRoleProbs[r] ?? 0) < 0.45) continue;
      const oppPl = effectiveOppForFearless[r];
      if (!oppPl) continue;
      const totalProven = oppPl.pool.filter((p) => isPlanPick(p, 3, 0.5));
      if (totalProven.length < 2) continue;
      const remProven = totalProven.filter(
        (p) =>
          !blockedFearless.has(p.champion) &&
          Boolean(model.champions[p.champion]) &&
          ((model.champions[p.champion]?.active_role_probs[r] ?? 0) >= 0.15 || p.games >= 4)
      );
      if (remProven.length < 1 || remProven.length > 3) continue;

      const remPlayableCount = oppPl.pool.filter(
        (p) => isPlanPick(p, 2, 0.45) && !blockedFearless.has(p.champion)
      ).length;
      const candidates = remProven
        .filter((p) => !ownWarningByChamp.has(p.champion))
        .sort((a, b) => {
          const sa = a.games * (0.5 + a.raw_wr) + (model.champions[a.champion]?.patch_presence ?? 0) * 2.5;
          const sb = b.games * (0.5 + b.raw_wr) + (model.champions[b.champion]?.patch_presence ?? 0) * 2.5;
          return sb - sa;
        });
      const best = candidates[0];
      if (!best) continue;
      const delta = remProven.length === 1 ? 1.35 : remProven.length === 2 ? 0.95 : 0.55;
      const wrPct = Math.round(best.raw_wr * 100);
      const countLabel =
        remProven.length === 1
          ? "last winning"
          : `top remaining (${remProven.length} left)`;
      const fallbackText =
        remPlayableCount <= 2 ? "off-meta / untested pivot" : "thin backup pool";
      boostOrInjectFearless(
        best.champion,
        r,
        delta,
        "Fearless Pinch",
        `Fearless Pinch: cuts ${possessive(oppPl.player_name)} ${countLabel} ${roleLabel(r, locale)} pick (${best.coachReady ? poolRecordLabel(best) : `${stageRecord(best.wins, best.games)}`}) — forces ${fallbackText}.`
      );
    }

    // E2. Fearless Class Starvation (`Class Choke`): <= 2 unburned meta anchors remain across a critical pro class
    if (burnedCount >= 10) {
      const classChecks: Array<{
        roles: Role[];
        classLabel: string;
        fallbackLabel: string;
        predicate: (cm: ChampionModelEntry) => boolean;
      }> = [
        {
          roles: ["support"],
          classLabel: "Engage Support",
          fallbackLabel: "enchanter or off-meta support",
          predicate: (cm) =>
            (cm.active_role_probs.support ?? 0) >= 0.45 && cm.engage >= 2 && cm.patch_presence >= 0.08,
        },
        {
          roles: ["top", "jungle"],
          classLabel: "Primary Frontline",
          fallbackLabel: "tankless / fragile topside",
          predicate: (cm) =>
            ((cm.active_role_probs.top ?? 0) >= 0.4 || (cm.active_role_probs.jungle ?? 0) >= 0.4) &&
            (cm.is_tank || cm.frontline >= 3) &&
            cm.patch_presence >= 0.08,
        },
        {
          roles: ["bot"],
          classLabel: "Blind-Safe ADC",
          fallbackLabel: "volatile / pocket ADC",
          predicate: (cm) =>
            (cm.active_role_probs.bot ?? 0) >= 0.55 && cm.blind_safety >= 0.62 && cm.patch_presence >= 0.1,
        },
      ];

      for (const cc of classChecks) {
        const oppNeedsRole = cc.roles.some((r) => !oppOpenRoleProbs || (oppOpenRoleProbs[r] ?? 0) >= 0.45);
        if (!oppNeedsRole) continue;
        // Skip if our own team still needs this role AND is critically thin (<= 2 comfort left)
        const ourThinSameRole = cc.roles.some((r) => {
          if (ourLockedRoles.has(r)) return false;
          const ourPl = ourLineup[r];
          if (!ourPl) return false;
          const remOurs = ourPl.pool.filter(
            (p) => isPlanPick(p, 3, 0.5) && !blockedFearless.has(p.champion)
          ).length;
          return remOurs > 0 && remOurs <= 2;
        });
        if (ourThinSameRole) continue;

        const openClass = Object.values(model.champions).filter(
          (cm) => !blockedFearless.has(cm.name) && cc.predicate(cm)
        );
        if (openClass.length < 1 || openClass.length > 2) continue;

        const rankedClass = openClass
          .filter((cm) => !ownWarningByChamp.has(cm.name))
          .map((cm) => {
            const targetRole =
              cc.roles.length === 1
                ? cc.roles[0]
                : [...cc.roles].sort((a, b) => (cm.active_role_probs[b] ?? 0) - (cm.active_role_probs[a] ?? 0))[0];
            const oppHit = effectiveOppForFearless[targetRole]?.pool.find((p) => p.champion === cm.name);
            const score =
              cm.patch_presence * 3.0 +
              (oppHit ? Math.min(2.0, oppHit.games * 0.25 * (0.5 + oppHit.raw_wr)) : 0);
            return { cm, targetRole, score };
          })
          .sort((a, b) => b.score - a.score);

        const topClass = rankedClass[0];
        if (!topClass) continue;
        // Never overwrite an already-assigned Fearless Pinch on the exact same champion
        if (poolByChamp.get(topClass.cm.name)?.tags.includes("Fearless Pinch")) continue;
        const delta = openClass.length === 1 ? 1.15 : 0.75;
        boostOrInjectFearless(
          topClass.cm.name,
          topClass.targetRole,
          delta,
          "Class Choke",
          `Class Choke: only ${openClass.length} meta ${cc.classLabel}${openClass.length === 1 ? "" : "s"} left unburned — banning forces ${cc.fallbackLabel}.`
        );
      }
    }
  }

  // Phase-2 Pro-Coach Tactical Ban Layer (Combo Breaker + Protect Pick):
  // Mirrors AI opponent's live board intelligence so our own #1 Ban Call breaks Xayah+Rakan,
  // Lucian+Milio/Nami, Kalista+Engage Sup, Orianna+Ball Delivery, Yasuo+Knockups, and cuts Δ₂ counters!
  if (checkPhase2LockedRole && oppOpenRoleProbs && model && (oppPicks.length > 0 || ourPicks.length > 0)) {
    const blockedSet = new Set<string>([...ourPicks, ...oppPicks, ...(unavailable ? Array.from(unavailable) : [])]);
    const baseScore = suggestions[0]?.score ?? 3.5;
    const baseProb = suggestions[0]?.probability ?? 0.08;

    const synLookup = new Map<string, SynergyPair>();
    for (const sp of model.synergy_pairs) {
      synLookup.set(`${sp.a}|${sp.b}`, sp);
      synLookup.set(`${sp.b}|${sp.a}`, sp);
    }

    const boostOrInjectBan = (
      champ: string,
      role: Role,
      delta: number,
      tag: string,
      reason: string,
      overrideOwnWarn = false
    ) => {
      if (blockedSet.has(champ)) return;
      if (!overrideOwnWarn && ownWarningByChamp.has(champ)) return;
      if (overrideOwnWarn) ownWarningByChamp.delete(champ);
      const cm = model.champions[champ];
      if (!cm) return;
      if (isClosedOppRoleBan(champ)) return;
      const existing = poolByChamp.get(champ);
      if (existing) {
        existing.score = Number((existing.score + delta).toFixed(5));
        existing.probability = Number(Math.min(0.68, Math.max(existing.probability, baseProb + delta * 0.045)).toFixed(5));
        existing.tags = [tag, ...existing.tags.filter((x) => x !== tag)].slice(0, 3);
        existing.reason = reason;
        if (existing.factors) {
          existing.factors = [
            { label: tag, value: Number(delta.toFixed(2)) },
            ...existing.factors.filter((f) => f.label !== tag),
          ].slice(0, 4);
        }
      } else {
        poolByChamp.set(champ, {
          champion: champ,
          role,
          score: Number((baseScore - 0.55 + delta).toFixed(5)),
          probability: Number(Math.min(0.55, Math.max(0.06, baseProb + (delta - 0.5) * 0.04)).toFixed(5)),
          tags: [tag],
          reason,
          factors: [{ label: tag, value: Number(delta.toFixed(2)) }],
        });
      }
    };

    // A. Iconic Pro Combos on opponent's open roles
    if (oppPicks.includes("Xayah") && (oppOpenRoleProbs.support ?? 0) >= 0.4) {
      boostOrInjectBan("Rakan", "support", 2.85, "Combo Breaker", "Breaks opponent's live Xayah + Rakan bot duo", true);
    }
    if (oppPicks.includes("Lucian") && (oppOpenRoleProbs.support ?? 0) >= 0.4) {
      for (const sup of ["Milio", "Nami", "Braum"]) {
        if (LUCIAN_ENABLERS.has(sup) || sup === "Braum") {
          const boost = sup === "Milio" || sup === "Nami" ? 2.15 : 1.15;
          boostOrInjectBan(sup, "support", boost, "Combo Breaker", `Breaks opponent's Lucian + ${sup} bot synergy`);
        }
      }
    }
    if (oppPicks.includes("Kalista") && (oppOpenRoleProbs.support ?? 0) >= 0.4) {
      for (const sup of ["Renata Glasc", "Nautilus", "Rell", "Alistar", "Braum", "Leona"]) {
        boostOrInjectBan(sup, "support", 1.85, "Combo Breaker", `Denies Kalista R engage/save partner (${sup})`);
      }
      // Demote passive enchanters (e.g. Lulu) when enemy already locked Kalista!
      for (const [cn, rec] of poolByChamp.entries()) {
        if (PASSIVE_ENCHANTERS.has(cn) && rec.role === "support") {
          rec.score = Number((rec.score - 2.1).toFixed(5));
          rec.probability = Number(Math.max(0.01, rec.probability * 0.45).toFixed(5));
        }
      }
    }
    if (oppPicks.includes("Orianna") && (oppOpenRoleProbs.jungle ?? 0) >= 0.4) {
      for (const jgl of ["Vi", "Nocturne", "Jarvan IV", "Wukong", "Xin Zhao", "Maokai"]) {
        if (BALL_DELIVERY_PARTNERS.has(jgl)) {
          boostOrInjectBan(jgl, "jungle", 1.75, "Combo Breaker", `Cuts Orianna ball-delivery engage (${jgl})`);
        }
      }
    }
    if (oppPicks.includes("Yasuo")) {
      const knockupCands: Array<[string, Role]> = [
        ["Malphite", "top"],
        ["Diana", "jungle"],
        ["Wukong", "jungle"],
        ["Vi", "jungle"],
        ["Gragas", "top"],
        ["Alistar", "support"],
        ["Rell", "support"],
        ["Nautilus", "support"],
      ];
      for (const [kn, r] of knockupCands) {
        if (KNOCKUP_ENABLERS.has(kn) && (oppOpenRoleProbs[r] ?? 0) >= 0.35) {
          boostOrInjectBan(kn, r, 1.7, "Combo Breaker", `Cuts Yasuo R knockup enabler (${kn})`);
        }
      }
    }

    // B. Empirical GRID 2v2 synergy pairs (>= 1.55x lift & >= 5g) on open enemy roles
    // Gate on active meta (patch_presence >= 0.05) OR opponent starter history (>= 2g) so dead 0% 2025 pairs never hijack Phase-2 bans!
    const effOppLineupB = oppLineup ?? oppTeam?.active_lineup;
    const oppStarterGamesFor = (champ: string, role: Role): number =>
      effOppLineupB?.[role]?.pool?.find((p) => p.champion === champ)?.games ?? 0;

    for (const up of oppPicks) {
      for (const cm of Object.values(model.champions)) {
        if (blockedSet.has(cm.name) || ownWarningByChamp.has(cm.name)) continue;
        const sp = synLookup.get(`${cm.name}|${up}`);
        if (!sp || sp.games < 5 || sp.lift < 1.55) continue;
        const bestRole = [...ROLES].sort(
          (a, b) => (cm.role_probs[b] ?? 0) * (oppOpenRoleProbs[b] ?? 0) - (cm.role_probs[a] ?? 0) * (oppOpenRoleProbs[a] ?? 0)
        )[0];
        if ((cm.role_probs[bestRole] ?? 0) * (oppOpenRoleProbs[bestRole] ?? 0) < 0.28) continue;
        const oppG = oppStarterGamesFor(cm.name, bestRole);
        if (cm.patch_presence < 0.05 && oppG < 2) continue;
        const nicheScale = cm.patch_presence < 0.1 && oppG < 2 ? 0.55 : 1.0;
        const delta = Math.min(1.45, ((sp.lift - 1.2) * 0.75 + Math.max(0, sp.elo_edge * 8)) * nicheScale);
        if (delta >= 0.65) {
          boostOrInjectBan(
            cm.name,
            bestRole,
            delta,
            "Combo Breaker",
            `Breaks opponent's ${up} + ${cm.name} (${sp.lift.toFixed(1)}× pro synergy)`
          );
        }
      }
    }

    // C. Protect Our Locked Picks: deny strong open-lane Δ₂ counters to our Phase-1 picks
    // Gate on active meta (patch_presence >= 0.05) OR opponent starter games >= 2, and skip severe lane-bleeding noise (gd14 <= -250)!
    for (const ourR of effectiveOurResolved) {
      if ((oppOpenRoleProbs[ourR.primaryRole] ?? 0) < 0.42) continue;
      for (const lc of model.lane_counters) {
        if (
          lc.role !== ourR.primaryRole ||
          lc.vs !== ourR.champion ||
          lc.games < 4 ||
          (lc.elo_edge < 0.045 && (lc.avg_gd14 ?? 0) < 280)
        ) {
          continue;
        }
        if ((lc.avg_gd14 ?? 0) <= -250) continue;
        const cmCtr = model.champions[lc.champ];
        if (!cmCtr) continue;
        const oppG = oppStarterGamesFor(lc.champ, lc.role);
        if (cmCtr.patch_presence < 0.05 && oppG < 2) continue;
        // Avoid double-stacking Combo Breaker + Protect Pick on low-presence (<=10%) 1g niche picks ahead of opponent signature picks
        const alreadyBoosted = poolByChamp.get(lc.champ)?.tags.includes("Combo Breaker") ?? false;
        const nicheScale = cmCtr.patch_presence < 0.1 && oppG < 2 ? (alreadyBoosted ? 0.25 : 0.55) : 1.0;
        const delta = Math.min(
          1.65,
          (Math.max(0, lc.elo_edge * 16) + Math.max(0, (lc.avg_gd14 ?? 0) / 380)) * nicheScale
        );
        if (delta >= 0.65) {
          boostOrInjectBan(
            lc.champ,
            lc.role,
            delta,
            "Protect Pick",
            `Protects ${ourR.champion} (+${(lc.elo_edge * 100).toFixed(1)}% matchup edge${lc.avg_gd14 && lc.avg_gd14 >= 150 ? `, +${lc.avg_gd14}g @14m` : ""})`
          );
        }
      }
    }

    // D. 5-Man Comp-Intent Phase-2 Ban Advisor (`Comp Deny`):
    // Inspects opponent's locked Phase-1 core + 5! flex-propagated open roles (`>= 0.35`)
    // and cuts the missing structural keystone piece (AP damage outlet, frontline/peel anchor,
    // or dive/wombo follow-up) without touching `recommendSlotActions` golden parity.
    if (oppPicks.length >= 2) {
      const effectiveOppLineup = oppLineup ?? oppTeam?.active_lineup;
      const oppAllPickHabits = oppTeam ? model.team_habits?.[oppTeam.team_id]?.all_picks ?? {} : {};
      const oppBansAgainst = oppTeam ? model.team_habits?.[oppTeam.team_id]?.bans_against ?? {} : {};

      let oppAdCount = 0;
      let oppApCount = 0;
      let oppMixCount = 0;
      let oppFrontlineSum = 0;
      let oppTrueTanks = 0;
      let oppEngageSum = 0;
      let oppDiveCount = 0;
      let oppPokeSum = 0;
      let oppPokeCount = 0;
      let oppFragileCarryCount = 0;

      for (const op of oppPicks) {
        const cm = model.champions[op];
        if (!cm) continue;
        if (cm.damage === "AD") oppAdCount++;
        else if (cm.damage === "AP") oppApCount++;
        else if (cm.damage === "MIX") oppMixCount++;
        oppFrontlineSum += cm.frontline;
        if (cm.is_tank || cm.frontline >= 3) oppTrueTanks++;
        oppEngageSum += cm.engage;
        if (cm.archetype === "dive") oppDiveCount++;
        oppPokeSum += cm.range_poke;
        if (cm.archetype === "poke_siege") oppPokeCount++;
        if (cm.frontline <= 1 && (cm.scaling >= 2 || cm.range_poke >= 2)) {
          oppFragileCarryCount++;
        }
      }

      const rankCompDenyCandidates = (
        targetRoles: Role[],
        predicate: (cm: ChampionModelEntry) => boolean,
        maxCount: number
      ): Array<{
        champ: string;
        role: Role;
        score: number;
        playerName: string | null;
        playerGames: number;
      }> => {
        const openTargets = targetRoles.filter((r) => (oppOpenRoleProbs[r] ?? 0) >= 0.35);
        if (openTargets.length === 0) return [];
        const scored: Array<{
          champ: string;
          role: Role;
          score: number;
          playerName: string | null;
          playerGames: number;
        }> = [];
        for (const cm of Object.values(model.champions)) {
          if (blockedSet.has(cm.name) || ownWarningByChamp.has(cm.name)) continue;
          const existing = poolByChamp.get(cm.name);
          if (
            existing &&
            (existing.tags.includes("Combo Breaker") ||
              existing.tags.includes("Protect Pick") ||
              existing.tags.includes("Comp Deny"))
          ) {
            continue;
          }
          if (!predicate(cm)) continue;

          const openFit = ROLES.reduce(
            (acc, r) => acc + (cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0),
            0
          );
          if (openFit < 0.24) continue;

          let bestRole: Role = openTargets[0];
          let bestRoleWeight = -1;
          for (const r of openTargets) {
            const w = (cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0);
            if (w > bestRoleWeight) {
              bestRoleWeight = w;
              bestRole = r;
            }
          }
          if (bestRoleWeight < 0.22) continue;

          let playerGames = 0;
          let playerWr = 0.5;
          let playerAff = 0;
          let playerName: string | null = null;
          for (const r of openTargets) {
            const pl = effectiveOppLineup?.[r];
            if (!pl) continue;
            const hit = pl.pool.find((p) => p.champion === cm.name);
            const aff = pl.affinity_live?.[cm.name] ?? 0;
            const fitHere = (cm.active_role_probs[r] ?? 0) >= 0.16 || (hit?.games ?? 0) >= 2;
            if (!fitHere) continue;
            if ((hit?.games ?? 0) > playerGames || (playerGames === 0 && aff > playerAff)) {
              playerGames = hit?.games ?? 0;
              playerWr = hit?.raw_wr ?? 0.5;
              playerAff = aff;
              playerName = pl.player_name;
              if ((cm.role_probs[r] ?? 0) * (oppOpenRoleProbs[r] ?? 0) >= 0.22) {
                bestRole = r;
              }
            }
          }

          const habitScore = (oppAllPickHabits[cm.name] ?? 0) * 1.4 + (oppBansAgainst[cm.name] ?? 0) * 1.1;
          const hasOppSignal = playerGames >= 1 || playerAff >= 0.03 || habitScore >= 0.06;
          if (!hasOppSignal && cm.patch_presence < 0.12 && !existing) continue;

          const threatScore =
            playerAff * 4.5 +
            (playerGames >= 2
              ? 0.55 + Math.min(1.0, playerGames / 8) * (0.45 + 0.55 * playerWr)
              : playerGames === 1
                ? 0.22
                : 0) +
            habitScore +
            cm.patch_presence * 2.2 +
            (existing ? 0.35 : 0) +
            bestRoleWeight * 0.45;

          scored.push({
            champ: cm.name,
            role: bestRole,
            score: threatScore,
            playerName,
            playerGames,
          });
        }
        return scored.sort((a, b) => b.score - a.score).slice(0, maxCount);
      };

      // D1. 3-AD / 0-AP Phase-1 Core (or 2+ AD + 0 AP across 3 picks) -> cut open AP carry outlet
      if (oppApCount === 0 && oppMixCount === 0 && (oppAdCount >= 3 || (oppAdCount >= 2 && oppPicks.length >= 3))) {
        const apCands = rankCompDenyCandidates(
          ["mid", "top", "jungle"],
          (cm) => cm.damage === "AP" && (cm.active_role_probs.support ?? 0) < 0.55,
          2
        );
        apCands.forEach((cand, idx) => {
          const who = cand.playerName && cand.playerGames >= 1 ? ` (${cand.playerName} ${cand.playerGames} ${cand.playerGames === 1 ? "game" : "games"})` : "";
          boostOrInjectBan(
            cand.champ,
            cand.role,
            idx === 0 ? 1.55 : 1.15,
            "Comp Deny",
            `Cuts opponent's top AP threat${who} in open ${roleLabel(cand.role, locale)} after ${oppAdCount}-AD Phase 1 — forces full-AD comp`
          );
        });
      } else if (
        // D1b. 3-AP / 0-AD Phase-1 Core -> cut open AD carry outlet
        oppAdCount === 0 &&
        oppMixCount === 0 &&
        (oppApCount >= 3 || (oppApCount >= 2 && oppPicks.length >= 3))
      ) {
        const adCands = rankCompDenyCandidates(
          ["bot", "top", "jungle", "mid"],
          (cm) => cm.damage === "AD" && (cm.active_role_probs.support ?? 0) < 0.55,
          2
        );
        adCands.forEach((cand, idx) => {
          const who = cand.playerName && cand.playerGames >= 1 ? ` (${cand.playerName} ${cand.playerGames} ${cand.playerGames === 1 ? "game" : "games"})` : "";
          boostOrInjectBan(
            cand.champ,
            cand.role,
            idx === 0 ? 1.45 : 1.05,
            "Comp Deny",
            `Cuts opponent's AD threat${who} in open ${roleLabel(cand.role, locale)} after ${oppApCount}-AP Phase 1 — locks heavy AP`
          );
        });
      }

      // D2. Tankless / Fragile Hyper-Carry or Poke Phase-1 Core -> deny open frontline/peel anchor
      if (
        oppPicks.length >= 3 &&
        oppTrueTanks === 0 &&
        oppFrontlineSum <= 3 &&
        (oppFragileCarryCount >= 2 || oppPokeSum >= 4 || oppPokeCount >= 1)
      ) {
        const coreLabel = oppPokeSum >= 4 || oppPokeCount >= 1 ? "poke" : "hyper-carry";
        const frontCands = rankCompDenyCandidates(
          ["support", "jungle", "top"],
          (cm) => cm.is_tank || cm.frontline >= 3 || (cm.frontline >= 2 && cm.peel >= 2),
          2
        );
        frontCands.forEach((cand, idx) => {
          const who = cand.playerName && cand.playerGames >= 1 ? ` (${cand.playerName} ${cand.playerGames} ${cand.playerGames === 1 ? "game" : "games"})` : "";
          boostOrInjectBan(
            cand.champ,
            cand.role,
            idx === 0 ? 1.35 : 0.95,
            "Comp Deny",
            `Denies frontline/peel anchor${who} in open ${roleLabel(cand.role, locale)} — leaves opponent's fragile ${coreLabel} core tankless`
          );
        });
      }

      // D3. Dive / Hard-Engage Phase-1 Core -> deny open follow-up / wombo piece
      if (oppPicks.length >= 3 && (oppEngageSum >= 6 || oppDiveCount >= 2)) {
        const diveCands = rankCompDenyCandidates(
          ["mid", "top", "jungle", "support", "bot"],
          (cm) =>
            cm.engage >= 2 ||
            cm.archetype === "dive" ||
            cm.archetype === "pick_catch" ||
            (cm.lockdown_cc ?? 0) >= 2,
          1
        );
        if (diveCands[0]) {
          const cand = diveCands[0];
          const who = cand.playerName && cand.playerGames >= 1 ? ` (${cand.playerName} ${cand.playerGames} ${cand.playerGames === 1 ? "game" : "games"})` : "";
          boostOrInjectBan(
            cand.champ,
            cand.role,
            1.2,
            "Comp Deny",
            `Cuts follow-up dive/wombo threat${who} in open ${roleLabel(cand.role, locale)} against opponent's engage core`
          );
        }
      }
    }
  }

  const cleanCalls: CoachGuardedSuggestion[] = [];
  const demotedTrapCalls: CoachGuardedSuggestion[] = [];
  const demotedLockedRoleCalls: CoachGuardedSuggestion[] = [];
  const demotedOwnCalls: CoachGuardedSuggestion[] = [];

  const effectiveOppForTrap = oppLineup ?? oppTeam?.active_lineup;
  const oppP1HabitsForDisplay = oppTeam && model ? (model.team_habits?.[ourTeam.team_id]?.p1_bans ?? {}) : {};
  const isMandatoryPatchOp = (cm: ChampionModelEntry | undefined): boolean =>
    Boolean(cm && ((cm.patch_ban_rate ?? 0) >= 0.35 || (cm.patch_presence ?? 0) >= 0.5));

  const detectLowWrTrap = (rec: CoachGuardedSuggestion): string | null => {
    if (!model || !effectiveOppForTrap) return null;
    // Never demote tactical Phase-2 overrides or Fearless Pinch / Class Choke calls
    if (
      rec.tags.includes("Combo Breaker") ||
      rec.tags.includes("Protect Pick") ||
      rec.tags.includes("Comp Deny") ||
      rec.tags.includes("Fearless Pinch") ||
      rec.tags.includes("Class Choke")
    ) {
      return null;
    }
    const cm = model.champions[rec.champion];
    if (!cm) return null;
    // Keep mandatory Tier-1 patch OPs ban-eligible regardless of one player's small-sample WR
    if (isMandatoryPatchOp(cm)) return null;
    // Flex-aware rescue: if ANY open opponent starter wins on this champion (>=2g & >=50% WR or hot streak),
    // do NOT demote it as a trap (e.g. Pain Corki Roamer Mid 67% vs TitaN Bot 14%, NS Nidalee Kingen Top 67% vs GIDEON Jgl 33%)!
    for (const r of ROLES) {
      if (oppOpenRoleProbs && (oppOpenRoleProbs[r] ?? 1) < 0.25) continue;
      const flexHit = effectiveOppForTrap[r]?.pool?.find((p) => p.champion === rec.champion);
      if (flexHit && ((flexHit.games >= 2 && flexHit.raw_wr >= 0.5) || flexHit.hot_streak)) {
        return null;
      }
    }
    const oppPl = effectiveOppForTrap[rec.role];
    const hit = oppPl?.pool?.find((p) => p.champion === rec.champion);
    if (!hit || hit.hot_streak) return null;
    const isTrap = (hit.games >= 2 && hit.wins === 0) || (hit.games >= 3 && hit.raw_wr <= 0.4);
    if (!isTrap) return null;
    return `Leave open (trap): ${oppPl.player_name} ${stageRecord(hit.wins, hit.games)}`;
  };

  const rewriteMisleadingPatchOpReason = (rec: CoachGuardedSuggestion): CoachGuardedSuggestion => {
    if (!model) return rec;
    const cm = model.champions[rec.champion];
    const quotedPct = reasonWinPct(rec.reason);
    if (!cm || quotedPct === null || quotedPct >= 45) return rec;
    // Flex-rescued winning starter attribution (e.g. Mid 67% WR rescued a Bot 14% WR champ)
    if (effectiveOppForTrap) {
      let bestWin: { r: Role; name: string; wins: number; games: number; wr: number } | null = null;
      for (const r of ROLES) {
        if (oppOpenRoleProbs && (oppOpenRoleProbs[r] ?? 1) < 0.25) continue;
        const pl = effectiveOppForTrap[r];
        const hit = pl?.pool?.find((p) => p.champion === rec.champion);
        if (hit && hit.games >= 2 && hit.raw_wr >= 0.5) {
          if (!bestWin || hit.games * hit.raw_wr > bestWin.games * bestWin.wr) {
            bestWin = { r, name: pl.player_name, wins: hit.wins, games: hit.games, wr: hit.raw_wr };
          }
        }
      }
      if (bestWin) {
        const banPct = Math.round((cm.patch_ban_rate ?? 0) * 100);
        return {
          ...rec,
          role: bestWin.r,
          reason: `${bestWin.name} (${roleLabel(bestWin.r, locale)}) ${stageRecord(bestWin.wins, bestWin.games)} · ${banPct}% patch ban`,
        };
      }
    }
    if (isMandatoryPatchOp(cm) || (cm.patch_ban_rate ?? 0) >= 0.18) {
      const ourHabit = oppP1HabitsForDisplay[rec.champion] ?? 0;
      const banPct = Math.round((cm.patch_ban_rate ?? 0) * 100);
      const presence = presenceLabel(cm.patch_presence ?? 0, [ourTeam, oppTeam], "Tier-1 presence");
      const honestReason =
        ourHabit >= 0.12
          ? `${ourTeam.team_name} ${Math.round(ourHabit * 100)}% P1 ban habit · ${banPct}% patch ban (${presence})`
          : `${banPct}% patch ban · ${presence} (mandatory meta priority)`;
      return { ...rec, reason: honestReason };
    }
    return rec;
  };

  for (const rec of poolByChamp.values()) {
    const ownWarning = ownWarningByChamp.get(rec.champion);
    const isLockedRoleBan = isClosedOppRoleBan(rec.champion);
    const trapWarn = detectLowWrTrap(rec);

    if (ownWarning) {
      demotedOwnCalls.push({
        ...rec,
        safeToBan: false,
        ownComfortWarning: ownWarning,
        ...(isLockedRoleBan ? { lockedRoleBanWarning: true } : {}),
      });
    } else if (isLockedRoleBan) {
      demotedLockedRoleCalls.push({
        ...rec,
        safeToBan: false,
        lockedRoleBanWarning: true,
      });
    } else if (trapWarn) {
      demotedTrapCalls.push({
        ...rec,
        safeToBan: false,
        lowWrTrapWarning: trapWarn,
        tags: ["Trap — Leave Open", ...rec.tags.filter((x) => x !== "Trap — Leave Open")].slice(0, 3),
        reason: `${trapWarn} · save ban for winning threats`,
      });
    } else {
      // Clear any stale `safeToBan === false` carried over from Phase-1/role-agnostic `recommendSlotActions`
      // and ensure mandatory patch-OP bans never print misleading low-WR player records!
      cleanCalls.push(
        rewriteMisleadingPatchOpReason({
          ...rec,
          safeToBan: true,
        })
      );
    }
  }

  cleanCalls.sort((a, b) => b.score - a.score);
  // If cleanCalls fell below Top-3 because traps/own-comfort were demoted in a real matchup call,
  // backfill genuine clean opponent-threat / Tier-1 patch-ban candidates BEFORE a trap can enter Top-3.
  const backfillTarget = Math.min(3, limit);
  if (
    model &&
    (oppTeam || oppLineup) &&
    cleanCalls.length < backfillTarget &&
    (demotedTrapCalls.length > 0 || demotedOwnCalls.length > 0)
  ) {
    const seenChamps = new Set<string>([
      ...cleanCalls.map((c) => c.champion),
      ...demotedTrapCalls.map((c) => c.champion),
      ...demotedLockedRoleCalls.map((c) => c.champion),
      ...demotedOwnCalls.map((c) => c.champion),
    ]);
    const minCleanScore =
      cleanCalls.length > 0 ? cleanCalls[cleanCalls.length - 1].score - 0.15 : 4.2;
    const backfillCands: Array<{ champ: string; role: Role; prio: number; reason: string }> = [];
    for (const cm of Object.values(model.champions)) {
      if (seenChamps.has(cm.name) || unavailable?.has(cm.name)) continue;
      if (ownWarningByChamp.has(cm.name) || isClosedOppRoleBan(cm.name)) continue;
      const bestRole = ([...ROLES].sort(
        (a, b) => (cm.active_role_probs[b] ?? 0) - (cm.active_role_probs[a] ?? 0)
      )[0] ?? "mid") as Role;
      const oppWinHit = effectiveOppForTrap
        ? ROLES.map((r) => ({ r, pl: effectiveOppForTrap[r], pe: effectiveOppForTrap[r]?.pool?.find((p) => p.champion === cm.name) }))
            .filter((x) => x.pe && x.pe.games >= 2 && x.pe.raw_wr >= 0.5 && (!oppOpenRoleProbs || (oppOpenRoleProbs[x.r] ?? 1) >= 0.25))
            .sort((a, b) => (b.pe!.games * b.pe!.raw_wr) - (a.pe!.games * a.pe!.raw_wr))[0]
        : undefined;
      const oppTrapHit = effectiveOppForTrap?.[bestRole]?.pool?.find((p) => p.champion === cm.name);
      if (
        !isMandatoryPatchOp(cm) &&
        !oppWinHit &&
        oppTrapHit &&
        ((oppTrapHit.games >= 2 && oppTrapHit.wins === 0) || (oppTrapHit.games >= 3 && oppTrapHit.raw_wr <= 0.4))
      ) {
        continue;
      }
      const prio =
        (oppWinHit ? 1.8 + Math.min(1.2, oppWinHit.pe!.games * 0.18) * oppWinHit.pe!.raw_wr : 0) +
        (cm.patch_ban_rate ?? 0) * 3.0 +
        (cm.patch_presence ?? 0) * 1.4;
      if (prio < 0.6) continue;
      const reason = oppWinHit
        ? `${oppWinHit.pl!.player_name} ${stageRecord(oppWinHit.pe!.wins, oppWinHit.pe!.games)} · ${Math.round((cm.patch_ban_rate ?? 0) * 100)}% patch ban`
        : `${Math.round((cm.patch_ban_rate ?? 0) * 100)}% patch ban · ${presenceLabel(cm.patch_presence ?? 0, [ourTeam, oppTeam], "Tier-1 presence")}`;
      backfillCands.push({ champ: cm.name, role: oppWinHit?.r ?? bestRole, prio, reason });
    }
    backfillCands.sort((a, b) => b.prio - a.prio);
    for (let bi = 0; bi < backfillCands.length && cleanCalls.length < backfillTarget; bi++) {
      const bc = backfillCands[bi];
      cleanCalls.push({
        champion: bc.champ,
        role: bc.role,
        probability: 0.02,
        score: minCleanScore - bi * 0.08,
        tags: ["Clean Ban"],
        reason: bc.reason,
        safeToBan: true,
      });
    }
  }
  demotedTrapCalls.sort((a, b) => b.score - a.score);
  demotedLockedRoleCalls.sort((a, b) => b.score - a.score);
  demotedOwnCalls.sort((a, b) => b.score - a.score);
  const ordered = [
    ...cleanCalls,
    ...demotedTrapCalls,
    ...demotedLockedRoleCalls,
    ...demotedOwnCalls,
  ].slice(0, limit);
  if (ordered.length === 0) return [];

  // Calibrated softmax renormalization with policy_temperature (replaces linear unnormalized hacks!)
  const policyTemp = Math.max(0.5, model?.policy_weights?.policy_temperature ?? 1.0);
  const origChamps = new Set(suggestions.map((s) => s.champion));
  const injectedCount = ordered.filter((x) => !origChamps.has(x.champion)).length;
  const sumOrigProb = suggestions.reduce((acc, s) => acc + Math.max(0, s.probability), 0);
  const logZEst = suggestions
    .filter((s) => s.probability > 1e-5 && s.probability < 0.99 && Number.isFinite(s.score))
    .map((s) => s.score / policyTemp - Math.log(s.probability))
    .sort((a, b) => a - b);
  const logZOrig = logZEst.length > 0 ? logZEst[Math.floor(logZEst.length / 2)] : null;
  const minClean =
    cleanCalls.length > 0
      ? Math.min(...cleanCalls.map((c) => c.score))
      : ordered[ordered.length - 1].score;
  const effScores = ordered.map((item) =>
    item.safeToBan === false ? Math.min(item.score, minClean - 0.45) : item.score
  );
  for (let i = 1; i < effScores.length; i++) {
    if (effScores[i] > effScores[i - 1]) effScores[i] = effScores[i - 1];
  }
  const maxScaled = effScores[0] / policyTemp;
  const exps = effScores.map((s) => Math.exp(Math.max(-20, s / policyTemp - maxScaled)));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;
  const totalChamps = model ? Object.keys(model.champions).length : 156;
  const availCount = Math.max(ordered.length, totalChamps - (unavailable?.size ?? 0));
  let tailExp = 0;
  if (availCount > ordered.length) {
    if (logZOrig !== null) {
      const pTailOrig = Math.max(0.12, Math.min(0.95, 1 - Math.min(0.95, sumOrigProb)));
      const tailAdj = Math.max(
        0.5,
        1 - injectedCount / Math.max(10, availCount - suggestions.length)
      );
      tailExp = pTailOrig * tailAdj * Math.exp(Math.max(-20, Math.min(20, logZOrig - maxScaled)));
      if (tailExp < sumExp * 0.35) tailExp = sumExp * 0.35;
    } else {
      tailExp = sumExp * Math.min(3.0, Math.max(1, availCount - ordered.length) / Math.max(8, ordered.length));
    }
  }
  const totalZ = sumExp + tailExp;
  return ordered.map((item, idx) => ({
    ...item,
    probability: Number(Math.min(0.85, Math.max(0.005, exps[idx] / totalZ)).toFixed(5)),
  }));
}
