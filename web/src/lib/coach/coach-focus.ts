import { presenceLabel } from "../meta-window";
import {
  AOE_WOMBO_PAYOFFS, ENGAGE_TANK_SUPS, evaluateIncrementalPickSynergy, HYPER_CARRY_BOTS,
  isTruePrimaryTank,
  KNOCKUP_ENABLERS,
  MELEE_CHAMPS, PEEL_WARDEN_SUPS
} from "../comp-synergy";
import type {
  ResolvedPickRole
} from "../draft-engine";
import {
  evalRoleScopedRosterFit, PRO_KNOWN_FLEX_ROLES, ROLES
} from "../draft-engine";
import { possessive } from "../i18n";
import {
  getActiveProtects, isPlanPick, poolRecordLabel, stageRecord, stageRecordFromWr
} from "../player-data";
import type {
  ChampionModelEntry,
  DraftModelBundle, Locale, PlayerProfile,
  Role, TeamDossier
} from "../types";
import {
  recalibrateOverlayProbabilities,
  type ScrimAwareSuggestion
} from "./pool-overrides";
import { primaryRoleOfChampion } from "./shared";

export type CoachDraftFocus =
  | "balanced"
  | "pinch_top"
  | "pinch_jungle"
  | "pinch_mid"
  | "pinch_bot"
  | "pinch_support"
  | "early_tempo"
  | "late_scaling"
  | "hard_engage"
  | "protect_carry"
  | "poke_siege"
  | "flex_blind";

export interface CoachFocusAwareSuggestion extends ScrimAwareSuggestion {
  /** Set when the call comes from the shared ban plan. */
  banPlanReason?: string;
  focusNote?: string;
  compGuardNote?: string;
  compGuardWarning?: string;
  compGuardApplied?: boolean;
  synergyBadges?: string[];
}

export function getCoachFocusLabel(focus: CoachDraftFocus, _locale: Locale = "en"): string {
  switch (focus) {
    case "balanced":
      return "Balanced";
    case "pinch_top":
      return "Pinch TOP";
    case "pinch_jungle":
      return "Pinch JGL";
    case "pinch_mid":
      return "Pinch MID";
    case "pinch_bot":
      return "Pinch ADC";
    case "pinch_support":
      return "Pinch SUP";
    case "early_tempo":
      return "Early Tempo";
    case "late_scaling":
      return "Late Scaling";
    case "hard_engage":
      return "Hard Engage";
    case "protect_carry":
      return "Protect / Peel";
    case "poke_siege":
      return "Poke / Siege";
    case "flex_blind":
      return "Flex / Blind";
  }
}

/**
 * Pure display-layer tactical focus overlay for OUR draft turns (`our_ban` / `our_pick`).
 * Keeps `recommendSlotActions()` 100% bit-for-bit identical for Python===TS backtest parity!
 * Respects active open roles, Fearless unavailability, our own comfort-ban protection, and real player pools.
 */
export function applyCoachFocusOverlay(params: {
  suggestions: ScrimAwareSuggestion[];
  focus: CoachDraftFocus;
  mode: "our_ban" | "our_pick";
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  unavailable: Set<string>;
  model: DraftModelBundle;
  locale?: Locale;
  limit?: number;
}): CoachFocusAwareSuggestion[] {
  const {
    suggestions,
    focus,
    mode,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    unavailable,
    model,
    locale = "en",
    limit = 6,
  } = params;

  if (focus === "balanced") {
    const out = suggestions.slice(0, limit);
    let monotone = true;
    for (let i = 1; i < out.length; i++) {
      if (out[i].probability > out[i - 1].probability) {
        monotone = false;
        break;
      }
    }
    if (monotone) return out;
    return recalibrateOverlayProbabilities({
      ranked: suggestions,
      origSuggestions: suggestions,
      unavailableCount: unavailable.size,
      totalChampions: Object.keys(model.champions).length,
      injectedCount: 0,
      policyTemp: model.policy_weights?.policy_temperature ?? 1.0,
    }).slice(0, limit);
  }

  const pinchRole: Role | null = focus.startsWith("pinch_")
    ? (focus.replace("pinch_", "") as Role)
    : null;

  // Never override our own protected comfort picks when focusing bans
  const isOurProtected = (champ: string): boolean => {
    const inPool = Object.values(ourLineup).some((pl) =>
      (pl?.pool ?? []).some((p) => p.champion === champ && isPlanPick(p, 3, 0.5))
    );
    const inProtect = getActiveProtects(ourTeam, ourLineup).some((p) => p.champion === champ);
    return inPool || inProtect;
  };

  const byChamp = new Map<string, CoachFocusAwareSuggestion>();
  for (const s of suggestions) {
    byChamp.set(s.champion, { ...s, tags: [...s.tags] });
  }

  const topBaseScore = suggestions[0]?.score ?? 0;
  const topBaseProb = suggestions[0]?.probability ?? 0.22;
  let injectedCount = 0;

  if (pinchRole) {
    const oppStarter = oppLineup[pinchRole];
    const oppRoleOpen = (oppOpenRoleProbs[pinchRole] ?? 0) >= 0.25;
    const ourRoleOpen = (ourOpenRoleProbs[pinchRole] ?? 0) >= 0.25;

    if (mode === "our_ban" && oppRoleOpen) {
      const focusCands: Array<{ champ: string; boost: number; note: string }> = [];
      for (const cm of Object.values(model.champions)) {
        if (unavailable.has(cm.name)) continue;
        if (isOurProtected(cm.name)) continue;
        const poolHit = oppStarter?.pool?.find((p) => p.champion === cm.name);
        const roleProb = cm.active_role_probs[pinchRole] ?? 0;
        if (!poolHit && roleProb < 0.35) continue;
        if (!poolHit && cm.patch_presence < 0.22) continue;
        // Never inject 0%-presence 1-2 game fringe pockets into targeted Pinch bans
        if (poolHit && cm.patch_presence < 0.05 && poolHit.games < 3) continue;

        const games = poolHit?.games ?? 0;
        const wrPct = poolHit ? Math.round(poolHit.raw_wr * 100) : null;
        // Never spend a targeted focus ban on an opponent's losing (<45% WR) pick (e.g. 1g 0% WR Sylas!)
        // unless the champion itself is a major active-patch threat (>=28% presence)
        const isLosingPoolTrap = Boolean(poolHit && games >= 1 && poolHit.raw_wr < 0.45);
        if (isLosingPoolTrap && cm.patch_presence < 0.28) continue;
        const poolStrength =
          poolHit && !isLosingPoolTrap
            ? Math.min(2.6, 0.85 + poolHit.games * 0.2 + (poolHit.raw_wr >= 0.55 ? 0.55 : 0) + (poolHit.hot_streak ? 0.35 : 0))
            : Math.min(1.55, 0.55 + cm.patch_presence * 1.1 + cm.patch_ban_rate * 0.6);
        const note =
          poolHit && !isLosingPoolTrap && games >= 1
            ? `Focus (${pinchRole.toUpperCase()}): ${oppStarter.player_name} ${stageRecordFromWr(games, (wrPct ?? 0) / 100)}.`
            : `Focus (${pinchRole.toUpperCase()}): ${presenceLabel(cm.patch_presence, [ourTeam, oppTeam], "patch threat")}.`;
        focusCands.push({ champ: cm.name, boost: poolStrength, note });
      }
      focusCands.sort((a, b) => b.boost - a.boost);

      // Explicitly demote non-pinchRole bans when valid pinchRole targets exist so #1 genuinely pinches the selected lane
      if (focusCands.length > 0) {
        for (const s of byChamp.values()) {
          if (s.scrimAlert?.threat === "must_ban") continue;
          const cm = model.champions[s.champion];
          const inOppRolePool = Boolean(oppStarter?.pool?.some((p) => p.champion === s.champion));
          const roleProb = cm?.active_role_probs[pinchRole] ?? 0;
          if (roleProb < 0.25 && !inOppRolePool) {
            s.score = Number((s.score - 2.1).toFixed(5));
          }
        }
      }

      for (const fc of focusCands.slice(0, 8)) {
        const existing = byChamp.get(fc.champ);
        const focusTag = getCoachFocusLabel(focus, locale);
        if (existing) {
          existing.role = pinchRole;
          existing.score = Number((Math.max(existing.score, topBaseScore - 0.2) + fc.boost * 1.25).toFixed(5));
          existing.focusNote = fc.note;
          existing.tags = [focusTag, ...existing.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
          existing.reason = `${fc.note} · ${existing.reason}`;
        } else {
          byChamp.set(fc.champ, {
            champion: fc.champ,
            role: pinchRole,
            score: Number((topBaseScore + fc.boost * 0.9).toFixed(5)),
            probability: Number(Math.min(0.55, Math.max(0.08, topBaseProb * (0.75 + fc.boost * 0.14))).toFixed(5)),
            tags: [focusTag, oppStarter?.player_name ?? pinchRole.toUpperCase()],
            reason: fc.note,
            factors: [{ label: focusTag, value: Number(fc.boost.toFixed(2)) }],
            safeToBan: true,
            focusNote: fc.note,
          });
          injectedCount++;
        }
      }
    } else if (mode === "our_pick" && oppRoleOpen && ourRoleOpen) {
      const ourStarter = ourLineup[pinchRole];
      for (const cm of Object.values(model.champions)) {
        if (unavailable.has(cm.name)) continue;
        const oppHit = oppStarter?.pool?.find((p) => p.champion === cm.name);
        if (!oppHit || oppHit.games < 2) continue;
        // Only steal picks the opponent ACTUALLY wins on (>=45% WR) or contests heavily in the active patch!
        if (oppHit.raw_wr < 0.45 && cm.patch_presence < 0.25) continue;
        const ourHit = ourStarter?.pool?.find((p) => p.champion === cm.name);
        if ((cm.active_role_probs[pinchRole] ?? 0) < 0.25 && !ourHit) continue;
        // Never force our starter onto a 0W-XL winless pocket (e.g. Tactical 0W-1L Aphelios @ 5% meta!)
        // or a dead-meta (<10% presence) champ unless our starter has >=2 proven winning games on it.
        const ourWinless = Boolean(ourHit && ourHit.games >= 1 && ourHit.wins === 0);
        if (ourWinless && cm.patch_presence < 0.22) continue;
        if (!ourHit && cm.patch_presence < 0.18) continue;
        if (ourHit && cm.patch_presence < 0.1 && !(isPlanPick(ourHit, 2, 0.5))) continue;

        const oppThreatVal = Math.min(1.15, oppHit.games * 0.12 * (0.5 + oppHit.raw_wr));
        const metaContestVal = Math.min(0.95, cm.patch_presence * 2.1);
        const ourPlayabilityBonus =
          ourHit && isPlanPick(ourHit, 2, 0.5)
            ? 0.75
            : ourHit && ourHit.wins >= 1
              ? 0.35
              : ourWinless
                ? -0.45
                : 0;
        const stealBoost = Math.max(0.35, 0.45 + oppThreatVal + metaContestVal + ourPlayabilityBonus);
        const focusTag = getCoachFocusLabel(focus, locale);
        const oppWrPct = Math.round(oppHit.raw_wr * 100);
        const ourPart = ourHit
          ? `${ourStarter.player_name} ${poolRecordLabel(ourHit)}`
          : presenceLabel(cm.patch_presence, [ourTeam, oppTeam], "patch priority");
        const note = `Focus Steal: denies ${possessive(oppStarter.player_name)} ${cm.name} (${stageRecord(oppHit.wins, oppHit.games)}) · ${ourPart}.`;
        const existing = byChamp.get(cm.name);
        if (existing) {
          existing.score = Number((existing.score + stealBoost).toFixed(5));
          existing.focusNote = note;
          existing.tags = [focusTag, ...existing.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
          existing.reason = `${note} · ${existing.reason}`;
        } else {
          byChamp.set(cm.name, {
            champion: cm.name,
            role: pinchRole,
            score: Number((topBaseScore + stealBoost * 0.42 - 0.35).toFixed(5)),
            probability: Number(Math.min(0.42, Math.max(0.06, topBaseProb * 0.82)).toFixed(5)),
            tags: [focusTag, `${oppTeam.team_name} ${pinchRole.toUpperCase()}`],
            reason: note,
            factors: [{ label: focusTag, value: Number(stealBoost.toFixed(2)) }],
            focusNote: note,
          });
          injectedCount++;
        }
      }
    }
  } else {
    const focusTag = getCoachFocusLabel(focus, locale);
    const activeRosterFlexChamps = new Set<string>();
    if (focus === "flex_blind") {
      const champRoleHits = new Map<string, number>();
      for (const r of ROLES) {
        for (const p of ourLineup[r]?.pool ?? []) {
          // Require proven roster play (2+ games, or 1W-0L win) — never count 0W-1L off-role experiments (e.g. Vulcan Camille)!
          if (p.games >= 2 || (p.games >= 1 && p.wins >= 1)) {
            champRoleHits.set(p.champion, (champRoleHits.get(p.champion) ?? 0) + 1);
          }
        }
      }
      for (const [ch, cnt] of champRoleHits.entries()) {
        if (cnt >= 2) activeRosterFlexChamps.add(ch);
      }
    }
    const isMetaFlex = (cm: ChampionModelEntry) =>
      (ROLES.filter((r) => (cm.active_role_probs[r] ?? 0) >= 0.12).length >= 2 && cm.pro_picks >= 15) ||
      Boolean(PRO_KNOWN_FLEX_ROLES[cm.name]) ||
      activeRosterFlexChamps.has(cm.name);

    const scoreCompFocusPick = (
      cm: ChampionModelEntry,
      assignedRole?: Role
    ): { delta: number; note: string } => {
      const archLabel = cm.archetype.replace(/_/g, " ");
      const effRole: Role =
        assignedRole ??
        ([...ROLES].sort((a, b) => (cm.active_role_probs[b] ?? 0) - (cm.active_role_probs[a] ?? 0))[0] ?? "mid");
      if (focus === "early_tempo") {
        let d = cm.early_prio >= 3 ? 1.35 : cm.early_prio === 2 ? 0.15 : -0.75;
        if (cm.archetype === "skirmish" || cm.archetype === "dive") d += 0.4;
        return { delta: d, note: `Early Tempo Fit (Prio ${cm.early_prio}/3, ${archLabel}).` };
      }
      if (focus === "late_scaling") {
        let d = cm.scaling >= 3 ? 1.45 : cm.scaling === 2 ? 0.15 : -0.8;
        if (cm.archetype === "front_to_back" || cm.frontline >= 2 || cm.peel >= 2) d += 0.35;
        return { delta: d, note: `Late Scaling Fit (Scale ${cm.scaling}/3, ${archLabel}).` };
      }
      if (focus === "hard_engage") {
        // Require genuine hard-engage / AoE CC / tank-initiator identity — exclude squishy low-CC dive assassins (Naafiri, Sylas)
        const isTrueInitiator =
          cm.engage >= 3 ||
          isTruePrimaryTank(cm) ||
          AOE_WOMBO_PAYOFFS.has(cm.name) ||
          (cm.engage >= 2 && (cm.frontline >= 2 || (cm.lockdown_cc ?? 0) >= 2));
        let d = cm.engage >= 3 ? 1.5 : isTrueInitiator ? 0.9 : -0.85;
        if (isTrueInitiator && (cm.archetype === "dive" || isTruePrimaryTank(cm))) d += 0.35;
        return { delta: d, note: `Hard Engage / Dive Fit (Engage ${cm.engage}/3, ${archLabel}).` };
      }
      if (focus === "protect_carry") {
        // Hyper-carry bots only qualify in BOT lane (never Vayne TOP counter-pick!)
        const isTrueBotHyperCarry =
          HYPER_CARRY_BOTS.has(cm.name) && effRole === "bot" && (cm.active_role_probs.bot ?? 0) >= 0.45;
        const isCore =
          PEEL_WARDEN_SUPS.has(cm.name) ||
          isTrueBotHyperCarry ||
          cm.peel >= 3 ||
          (isTruePrimaryTank(cm) && cm.peel >= 2);
        let d = isCore ? 1.35 : cm.peel >= 2 || (effRole === "bot" && cm.scaling >= 3) ? 0.45 : -0.7;
        if (cm.archetype === "front_to_back" && isCore) d += 0.25;
        return { delta: d, note: `Protect Carry / Peel Fit (Peel ${cm.peel}/3, Scale ${cm.scaling}/3).` };
      }
      if (focus === "poke_siege") {
        let d = cm.range_poke >= 3 ? 1.45 : cm.range_poke === 2 ? 0.45 : -0.75;
        if (cm.archetype === "poke_siege" || (cm.waveclear ?? 0) >= 3) d += 0.35;
        return { delta: d, note: `Poke / Siege Fit (Range ${cm.range_poke}/3, Clear ${cm.waveclear ?? 1}/3).` };
      }
      // flex_blind: require genuine Phase-1 blind safety (>=48% floor) — never push fragile counterpicks
      // like Camille (36% blind), Malphite JGL (43% blind), or Vayne (35% blind)!
      const flex = isMetaFlex(cm);
      const blindPct = Math.round(cm.blind_safety * 100);
      if (cm.blind_safety < 0.48) {
        return {
          delta: -0.95,
          note: `Volatile blind (${blindPct}% blind safety) — hold for counterpick.`,
        };
      }
      if (flex && cm.blind_safety >= 0.55 && cm.patch_presence >= 0.1) {
        let d = 1.65;
        if (activeRosterFlexChamps.has(cm.name)) d += 0.3;
        return {
          delta: d,
          note: `Flex / Blind-Safe Fit (${blindPct}% blind safety · multi-lane flex hides lane on P1–P3).`,
        };
      }
      if (cm.blind_safety >= 0.72 && cm.patch_presence >= 0.18) {
        return {
          delta: 0.75,
          note: `Blind-Safe Priority (${blindPct}% blind safety · ${presenceLabel(cm.patch_presence, [ourTeam, oppTeam], "patch presence")}).`,
        };
      }
      if (flex && cm.patch_presence >= 0.12) {
        return {
          delta: 0.65,
          note: `Flex Priority (${blindPct}% blind safety · multi-lane flex).`,
        };
      }
      return {
        delta: -0.55,
        note: `Standard Priority (${blindPct}% blind safety).`,
      };
    };

    const scoreCompFocusBan = (cm: ChampionModelEntry): { delta: number; note: string } => {
      if (focus === "early_tempo") {
        // Strictly target late-scaling hyperscalers or heavy stall/disengage wardens — NEVER early-tempo champs like Lee Sin/Kalista/Karma!
        return cm.scaling >= 3 || (cm.peel >= 3 && cm.early_prio <= 2)
          ? { delta: 0.75, note: "Protects Early Tempo: removes late-scaling / stall answer." }
          : { delta: 0, note: "" };
      }
      if (focus === "late_scaling") {
        return cm.early_prio >= 3 || cm.archetype === "dive" || cm.archetype === "skirmish"
          ? { delta: 0.9, note: "Protects Late Scaling: removes early-tempo / dive punisher." }
          : { delta: 0, note: "" };
      }
      if (focus === "hard_engage") {
        return PEEL_WARDEN_SUPS.has(cm.name) || cm.peel >= 3 || cm.name === "Poppy" || cm.name === "Milio" || cm.name === "Renata Glasc"
          ? { delta: 1.05, note: "Protects Hard Engage: cuts opponent anti-engage / peel reset." }
          : { delta: 0, note: "" };
      }
      if (focus === "protect_carry") {
        return cm.archetype === "dive" || cm.archetype === "pick_catch" || cm.engage >= 3
          ? { delta: 1.0, note: "Protects Carry: removes dive / backline access threat." }
          : { delta: 0, note: "" };
      }
      if (focus === "poke_siege") {
        return cm.engage >= 3 || cm.archetype === "dive"
          ? { delta: 1.0, note: "Protects Poke / Siege: cuts hard-engage flank punisher." }
          : { delta: 0, note: "" };
      }
      // flex_blind
      return isMetaFlex(cm) || cm.patch_presence >= 0.35
        ? { delta: 0.85, note: "Protects Blind Draft: removes opponent's top flex / counter answer." }
        : { delta: 0, note: "" };
    };

    for (const s of byChamp.values()) {
      const cm = model.champions[s.champion];
      if (!cm) continue;
      if (mode === "our_pick") {
        const { delta, note } = scoreCompFocusPick(cm, s.role);
        if (delta > 0.3) {
          s.score = Number((s.score + delta).toFixed(5));
          s.focusNote = note;
          s.tags = [focusTag, ...s.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
        } else if (delta !== 0) {
          s.score = Number((s.score + delta).toFixed(5));
        }
      } else {
        if (s.ownComfortWarning) continue;
        const { delta, note } = scoreCompFocusBan(cm);
        if (delta > 0) {
          s.score = Number((s.score + delta).toFixed(5));
          s.focusNote = note;
          s.tags = [focusTag, ...s.tags.filter((tg) => tg !== focusTag)].slice(0, 3);
        }
      }
    }

    // In `our_pick` mode for any Comp Identity focus, also scan open-role high-comfort / active-meta
    // champions not already in `byChamp` so each focus genuinely surfaces authentic matching picks!
    if (mode === "our_pick") {
      const openRolesForFocus = ROLES.filter((r) => (ourOpenRoleProbs[r] ?? 0) >= 0.3);
      if (openRolesForFocus.length > 0) {
        const traitExtras: Array<{
          cm: ChampionModelEntry;
          role: Role;
          rankVal: number;
          starterName?: string;
          starterGames: number;
        }> = [];
        for (const cm of Object.values(model.champions)) {
          if (unavailable.has(cm.name) || byChamp.has(cm.name)) continue;
          if (cm.pro_picks < 5) continue;

          const bestRole = [...openRolesForFocus].sort(
            (a, b) =>
              (cm.active_role_probs[b] ?? 0) * (ourOpenRoleProbs[b] ?? 0) -
              (cm.active_role_probs[a] ?? 0) * (ourOpenRoleProbs[a] ?? 0)
          )[0];
          const roleProb = cm.active_role_probs[bestRole] ?? 0;
          const starter = ourLineup[bestRole];
          const ourHit = starter?.pool?.find((p) => p.champion === cm.name);
          const starterGames = ourHit?.games ?? 0;
          if (roleProb < 0.25 && starterGames < 2) continue;
          if (cm.patch_presence < 0.08 && starterGames < 2) continue;
          // Never inject a 0W-XL winless pocket into Comp Identity focus picks
          if (ourHit && ourHit.games >= 1 && ourHit.wins === 0 && cm.patch_presence < 0.22) continue;

          const isTrueBotHyperCarry =
            HYPER_CARRY_BOTS.has(cm.name) && bestRole === "bot" && (cm.active_role_probs.bot ?? 0) >= 0.45;
          const isTrueHardEngage =
            cm.engage >= 3 ||
            isTruePrimaryTank(cm) ||
            AOE_WOMBO_PAYOFFS.has(cm.name) ||
            (cm.engage >= 2 && (cm.frontline >= 2 || (cm.lockdown_cc ?? 0) >= 2));
          const qualifies =
            focus === "early_tempo"
              ? cm.early_prio >= 3
              : focus === "late_scaling"
                ? cm.scaling >= 3
                : focus === "hard_engage"
                  ? isTrueHardEngage
                  : focus === "protect_carry"
                    ? PEEL_WARDEN_SUPS.has(cm.name) ||
                      isTrueBotHyperCarry ||
                      cm.peel >= 3 ||
                      (isTruePrimaryTank(cm) && cm.peel >= 2)
                    : focus === "poke_siege"
                      ? cm.range_poke >= 3 || (cm.archetype === "poke_siege" && cm.range_poke >= 2)
                      : cm.blind_safety >= 0.55 &&
                        cm.patch_presence >= 0.12 &&
                        cm.pro_picks >= 20 &&
                        (isMetaFlex(cm) || cm.blind_safety >= 0.72);
          if (!qualifies) continue;
          // Exclude <3% off-meta pockets from Comp Identity extras (e.g. 1% presence Nidalee in Poke/Siege)
          if (cm.patch_presence < 0.05 && starterGames < 4) continue;

          const wrBonus =
            ourHit && ourHit.games >= 2 ? Math.max(-0.3, (ourHit.raw_wr - 0.45) * 1.35) : 0;
          const comfortScore =
            starterGames > 0
              ? Math.min(1.65, 0.35 + Math.log1p(starterGames) * 0.45 + wrBonus)
              : 0;
          const { delta: traitDelta } = scoreCompFocusPick(cm, bestRole);
          const rankVal =
            cm.patch_presence * 2.2 + cm.patch_pick_rate * 1.2 + comfortScore + Math.max(0, traitDelta * 0.35);
          traitExtras.push({
            cm,
            role: bestRole,
            rankVal,
            starterName: starter?.player_name,
            starterGames,
          });
        }
        traitExtras.sort((a, b) => b.rankVal - a.rankVal);
        // Pick role-diverse extras (at most 2 per role when >=3 roles are open so Poke/Siege & Protect/Peel never flood 5 ADCs or 4 Supports!)
        const selectedExtras: typeof traitExtras = [];
        const extraRoleCounts: Partial<Record<Role, number>> = {};
        const maxPerRole = openRolesForFocus.length >= 3 ? 2 : 6;
        for (const ex of traitExtras) {
          if (selectedExtras.length >= 6) break;
          const curCnt = extraRoleCounts[ex.role] ?? 0;
          if (curCnt >= maxPerRole) continue;
          extraRoleCounts[ex.role] = curCnt + 1;
          selectedExtras.push(ex);
        }
        for (const ex of selectedExtras) {
          const { note: baseNote } = scoreCompFocusPick(ex.cm, ex.role);
          const comfortPart =
            ex.starterName && ex.starterGames >= 2
              ? ` (${ex.starterName} ${ex.starterGames} ${ex.starterGames === 1 ? "game" : "games"})`
              : "";
          const note = `${baseNote.replace(/\.$/, "")}${comfortPart}.`;
          byChamp.set(ex.cm.name, {
            champion: ex.cm.name,
            role: ex.role,
            score: Number((topBaseScore + 0.5 + Math.min(1.25, ex.rankVal * 0.42)).toFixed(5)),
            probability: Number(Math.min(0.45, Math.max(0.06, topBaseProb * 0.9)).toFixed(5)),
            tags: [focusTag, ex.role.toUpperCase()],
            reason: note,
            factors: [{ label: focusTag, value: 1.35 }],
            focusNote: note,
          });
          injectedCount++;
        }
      }
    } else if (mode === "our_ban") {
      // Also surface top matching open-role opponent / patch counter-bans when a Comp Identity focus is active on a ban turn
      const openOppRoles = ROLES.filter((r) => (oppOpenRoleProbs[r] ?? 0) >= 0.3);
      const banExtras: Array<{ cm: ChampionModelEntry; role: Role; rankVal: number; note: string }> = [];
      for (const cm of Object.values(model.champions)) {
        if (unavailable.has(cm.name) || byChamp.has(cm.name)) continue;
        if (isOurProtected(cm.name)) continue;
        if (cm.patch_presence < 0.14) continue;
        const { delta, note } = scoreCompFocusBan(cm);
        if (delta <= 0) continue;
        const bestRole = [...(openOppRoles.length > 0 ? openOppRoles : ROLES)].sort(
          (a, b) => (cm.active_role_probs[b] ?? 0) - (cm.active_role_probs[a] ?? 0)
        )[0];
        if ((cm.active_role_probs[bestRole] ?? 0) < 0.25) continue;
        const oppStarter = oppLineup[bestRole];
        const oppHit = oppStarter?.pool?.find((p) => p.champion === cm.name);
        const oppBonus = oppHit && oppHit.games >= 2 && oppHit.raw_wr >= 0.45 ? 0.6 + oppHit.games * 0.12 : 0;
        banExtras.push({
          cm,
          role: bestRole,
          rankVal: delta + cm.patch_presence * 1.8 + cm.patch_ban_rate * 1.2 + oppBonus,
          note:
            oppHit && oppHit.games >= 2 && oppHit.raw_wr >= 0.45
              ? `${note} (${oppStarter.player_name} ${stageRecordFromWr(oppHit.games, oppHit.raw_wr)}).`
              : note,
        });
      }
      banExtras.sort((a, b) => b.rankVal - a.rankVal);
      for (const bx of banExtras.slice(0, 3)) {
        // Require either opponent pool proof (>=2g >=45% WR) or high active-patch ban threat (>=20% presence)
        const bxOppHit = oppLineup[bx.role]?.pool?.find((p) => p.champion === bx.cm.name);
        const hasOppProof = Boolean(bxOppHit && bxOppHit.games >= 2 && bxOppHit.raw_wr >= 0.45);
        if (!hasOppProof && bx.cm.patch_presence < 0.22) continue;
        byChamp.set(bx.cm.name, {
          champion: bx.cm.name,
          role: bx.role,
          score: Number((topBaseScore + Math.min(0.55, 0.15 + bx.rankVal * 0.18)).toFixed(5)),
          probability: Number(Math.min(0.42, Math.max(0.06, topBaseProb * 0.82)).toFixed(5)),
          tags: [focusTag, bx.role.toUpperCase()],
          reason: bx.note,
          factors: [{ label: focusTag, value: Number(bx.rankVal.toFixed(2)) }],
          safeToBan: true,
          focusNote: bx.note,
        });
        injectedCount++;
      }
    }
  }

  let ranked = Array.from(byChamp.values()).sort((a, b) => {
    const aDemoted = a.ownComfortWarning ? 3 : a.lockedRoleBanWarning ? 2 : a.safeToBan === false ? 1 : 0;
    const bDemoted = b.ownComfortWarning ? 3 : b.lockedRoleBanWarning ? 2 : b.safeToBan === false ? 1 : 0;
    if (aDemoted !== bDemoted) return aDemoted - bDemoted;
    const aScrim = a.scrimAlert?.threat === "must_ban" ? 1 : 0;
    const bScrim = b.scrimAlert?.threat === "must_ban" ? 1 : 0;
    if (aScrim !== bScrim) return bScrim - aScrim;
    return b.score - a.score;
  });

  // On Ban turns, never display `ownComfortWarning` ("Own pool — protect") inside Top-N when enough clean bans exist
  if (mode === "our_ban") {
    const cleanBans = ranked.filter((r) => !r.ownComfortWarning && !r.lockedRoleBanWarning);
    if (cleanBans.length >= Math.min(limit, 5)) {
      ranked = cleanBans;
    }
  }

  // On Comp Identity Pick turns with >=3 open roles, cap final Top-N to <=2 picks per lane so
  // Poke/Siege & Protect/Peel always surface multi-lane options instead of 5 ADCs or 4 Supports!
  if (
    mode === "our_pick" &&
    !pinchRole &&
    ROLES.filter((r) => (ourOpenRoleProbs[r] ?? 0) >= 0.3).length >= 3
  ) {
    const diverse: CoachFocusAwareSuggestion[] = [];
    const overflow: CoachFocusAwareSuggestion[] = [];
    const roleCounts: Partial<Record<Role, number>> = {};
    for (const item of ranked) {
      const cnt = roleCounts[item.role] ?? 0;
      if (cnt < 2) {
        roleCounts[item.role] = cnt + 1;
        diverse.push(item);
      } else {
        overflow.push(item);
      }
    }
    ranked = [...diverse, ...overflow];
  }

  return recalibrateOverlayProbabilities({
    ranked,
    origSuggestions: suggestions,
    unavailableCount: unavailable.size,
    totalChampions: Object.keys(model.champions).length,
    injectedCount,
    policyTemp: model.policy_weights?.policy_temperature ?? 1.0,
  }).slice(0, limit);
}

const HIGH_MOBILITY_POOL = new Set([
  "Ahri", "Akali", "Ambessa", "Aurora", "Camille", "Ezreal", "Irelia",
  "K'Sante", "Kai'Sa", "Kalista", "Kindred", "LeBlanc", "Lee Sin",
  "Lucian", "Sylas", "Viego", "Yone", "Zeri",
]);

/**
 * Pure display-layer Multi-Objective Pro Pick Comp Guard for Live Draft (`our_pick` & `opp_pick`).
 * Preserves `recommendSlotActions()` 100.000% bit-for-bit for Python===TS===MCP 40/40 parity,
 * while guaranteeing live coach recommendations NEVER solve one goal by breaking the team comp:
 *  1) Eliminates cross-role comfort leakage on 0g Meta Reach picks at default slider=50
 *  2) Enforces true tank / frontline floor on picks 4-5 (never suggests #1 Bard with 4 squishies when tanks are open!)
 *  3) Enforces AD/AP split (including 3-tank + 1-AD!) & prevents 0-carry (5-tank) comps
 *  4) Rewards tank-shred DPS vs >=2 enemy tanks, waveclear floor, anti-mobility lockdown CC, anti-dive peel,
 *     Phase-1 flex hiding, and tempo power-window sync!
 */
export function applyCoachPickCompGuard(params: {
  suggestions: CoachFocusAwareSuggestion[];
  actingPicks: string[];
  oppPicks: string[];
  actingResolved?: ResolvedPickRole[];
  actingLineup: Record<Role, PlayerProfile> | undefined;
  actingOpenRoleProbs: Record<Role, number>;
  slotPhase: 1 | 2;
  unavailable: Set<string>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale?: Locale;
  limit?: number;
}): CoachFocusAwareSuggestion[] {
  const {
    suggestions,
    actingPicks,
    oppPicks,
    actingResolved,
    actingLineup,
    actingOpenRoleProbs,
    unavailable,
    comfortSlider,
    model,
    limit = 6,
  } = params;

  if (suggestions.length === 0) return [];

  const rawTop1Champion = suggestions[0]?.champion;
  const policyTemp = Math.max(0.1, model.policy_weights?.policy_temperature ?? 1.0);

  // Recover full-pool unranked tail partition mass from incoming suggestions so post-guard
  // Softmax probabilities remain calibrated across the entire champion pool (never 100% Top-3 inflation!).
  const sumOrigProb = suggestions.reduce((acc, s) => acc + Math.max(0, s.probability), 0);
  const logZEstimates = suggestions
    .filter((s) => s.probability > 1e-5 && s.probability < 0.99 && Number.isFinite(s.score))
    .map((s) => s.score / policyTemp - Math.log(s.probability))
    .sort((a, b) => a - b);
  const logZOrig =
    logZEstimates.length > 0
      ? logZEstimates[Math.floor(logZEstimates.length / 2)]
      : null;

  // Analyze already-locked ally comp & enemy comp
  let allyAd = 0;
  let allyAp = 0;
  let allyMix = 0;
  let allyFront = 0;
  let maxAllyFront = 0;
  let allyTrueTanks = 0;
  let allyEng = 0;
  let allyPeel = 0;
  let allyWave = 0;
  let allyShred = 0;
  let allyLockdown = 0;
  let allyEarlyOnly = 0;
  let allyLateOnly = 0;
  let lockedMidChamp: string | null = null;
  let lockedBotChamp: string | null = null;
  let lockedJglChamp: string | null = null;
  const lockedByRole: Partial<Record<Role, string>> = {};

  for (const ch of actingPicks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    const resRole =
      actingResolved?.find((r) => r.champion === ch)?.primaryRole ?? primaryRoleOfChampion(cm);
    lockedByRole[resRole] = ch;
    if (resRole === "mid") lockedMidChamp = ch;
    else if (resRole === "bot") lockedBotChamp = ch;
    else if (resRole === "jungle") lockedJglChamp = ch;

    // Support damage contributes 0.25 carry weight (matching Bo5 Planner & Comp Audit).
    // Seraphine locked in BOT (APC) counts as full AP damage rather than 0-damage UTIL!
    const dmgScale = resRole === "support" ? 0.25 : 1.0;
    if (ch === "Seraphine" && resRole === "bot") allyAp += 1.0;
    else if (cm.damage === "AD") allyAd += dmgScale;
    else if (cm.damage === "AP") allyAp += dmgScale;
    else if (cm.damage === "MIX") allyMix += dmgScale;
    if (isTruePrimaryTank(cm)) allyTrueTanks++;
    allyFront += cm.frontline;
    if (cm.frontline > maxAllyFront) maxAllyFront = cm.frontline;
    allyEng += cm.engage;
    allyPeel += cm.peel;
    allyWave += cm.waveclear ?? cm.range_poke;
    allyShred += cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    allyLockdown += cm.lockdown_cc ?? cm.engage;
    if (cm.early_prio >= 3 && cm.scaling <= 1) allyEarlyOnly++;
    if (cm.scaling >= 3 && cm.early_prio <= 1) allyLateOnly++;
  }

  let enemyTanks = 0;
  let enemyEngage = 0;
  let enemyMobility = 0;
  let enemyAd = 0;
  let enemyAp = 0;
  let enemyMix = 0;
  let enemyHasSplitPusher = false;
  const SPLIT_PUSH_THREATS = new Set(["Fiora", "Jax", "Camille", "Tryndamere", "Gwen", "Yorick"]);
  const oppByRole = new Map<Role, string>();
  for (const ch of oppPicks) {
    const cm = model.champions[ch];
    if (!cm) continue;
    const oppRole = primaryRoleOfChampion(cm);
    const eScale = oppRole === "support" ? 0.25 : 1.0;
    if (ch === "Seraphine" && oppRole === "bot") enemyAp += 1.0;
    else if (cm.damage === "AD") enemyAd += eScale;
    else if (cm.damage === "AP") enemyAp += eScale;
    else if (cm.damage === "MIX") enemyMix += eScale;
    if (isTruePrimaryTank(cm)) enemyTanks++;
    enemyEngage += cm.engage;
    if (HIGH_MOBILITY_POOL.has(ch)) enemyMobility++;
    if (SPLIT_PUSH_THREATS.has(ch)) enemyHasSplitPusher = true;
    if (!oppByRole.has(oppRole) && (cm.active_role_probs[oppRole] ?? 0) >= 0.45) {
      oppByRole.set(oppRole, ch);
    }
  }
  const enemyHeavyAd = enemyAd >= 2.75 && enemyAp < 0.5 && enemyMix < 0.5;
  const enemyHeavyAp = enemyAp >= 2.75 && enemyAd < 0.5 && enemyMix < 0.5;

  // Occupied-Role Flex Guard: if a role already holds a locked pick (`openRoleProb < 0.60`)
  // whose champion is NOT a real roster flex on this team (starter has <2 games in another open role AND
  // minor alt role prob < 0.40, e.g. Jayce 72% TOP / 28% MID when Caps has 0 Jayce games),
  // prevent Comp Guard from injecting or boosting a duplicate champion into that occupied role!
  const openRoles = ROLES.filter((r) => (actingOpenRoleProbs[r] ?? 0) >= 0.35);
  const softLockedRoles = new Set<Role>();
  for (const r of ROLES) {
    const lockedCh = lockedByRole[r];
    if (!lockedCh) continue;
    const openP = actingOpenRoleProbs[r] ?? 0;
    if (openP >= 0.6) continue;
    const cmLocked = model.champions[lockedCh];
    const hasLegitAltOpenRole = openRoles.some((altR) => {
      if (altR === r) return false;
      const altRp = cmLocked?.active_role_probs[altR] ?? 0;
      const altRosterG = actingLineup?.[altR]?.pool.find((p) => p.champion === lockedCh)?.games ?? 0;
      return altRosterG >= 2 || altRp >= 0.4;
    });
    if (!hasLegitAltOpenRole) {
      softLockedRoles.add(r);
    }
  }
  const effectiveOpenRoles = openRoles.filter((r) => !softLockedRoles.has(r));
  const openFrontRoles = effectiveOpenRoles.filter((r) => r === "top" || r === "jungle" || r === "support");
  const openCarryRoles = effectiveOpenRoles.filter((r) => r !== "support");

  const allyHasKalista = lockedBotChamp === "Kalista" || actingPicks.includes("Kalista");
  const allyHasYasuo = actingPicks.includes("Yasuo");
  const allyKnockupCount = actingPicks.filter((c) => c !== "Yasuo" && KNOCKUP_ENABLERS.has(c)).length;
  const allyHasImmobileHyper = actingPicks.some(
    (c) => HYPER_CARRY_BOTS.has(c) || c === "Viktor" || c === "Orianna"
  );
  const allyHasPeelSupport = actingPicks.some((c) => PEEL_WARDEN_SUPS.has(c));
  const allySidelaneAnswers = actingPicks.filter((c) => {
    const cmA = model.champions[c];
    const rA = actingResolved?.find((x) => x.champion === c)?.primaryRole ?? (cmA ? primaryRoleOfChampion(cmA) : "mid");
    return (rA === "top" || rA === "mid") && (cmA?.sidelane ?? 1) >= 2;
  }).length;

  // Proactive Cross-Role Pairing Flags (fire early on Picks 1..3 before comp breaks!)
  const lockedMidCm = lockedMidChamp ? model.champions[lockedMidChamp] : undefined;
  const lockedBotCm = lockedBotChamp ? model.champions[lockedBotChamp] : undefined;
  const lockedJglCm = lockedJglChamp ? model.champions[lockedJglChamp] : undefined;
  const hasAdMidNeedsApPair = Boolean(lockedMidCm && lockedMidCm.damage === "AD" && allyAp < 0.5);
  const hasApBotNeedsAdPair = Boolean(lockedBotCm && lockedBotCm.damage === "AP" && allyAd < 0.5);
  const hasCarryJglNeedsTankPair = Boolean(
    lockedJglCm && !isTruePrimaryTank(lockedJglCm) && lockedJglCm.frontline <= 1 && allyTrueTanks === 0
  );
  const hasLowShredBotVsTanks = Boolean(
    lockedBotCm &&
      (lockedBotCm.tank_shred ?? 2) <= 1 &&
      enemyTanks >= 2 &&
      allyShred <= 3
  );

  const nPicked = actingPicks.length;
  const isLastFrontSlot = openFrontRoles.length === 1;
  // Tightened primary tank guard: 2 bruisers (frontline <= 2) can NO LONGER bypass tankless protection,
  // including when Top+Jungle already locked 2 bruisers leaving Support as the final open frontline slot!
  const criticalTankless =
    allyTrueTanks === 0 &&
    maxAllyFront <= 2 &&
    openFrontRoles.length > 0 &&
    (nPicked >= 3 || (nPicked >= 2 && (maxAllyFront <= 1 || isLastFrontSlot)));
  const softNeedsFront =
    !criticalTankless &&
    nPicked >= 2 &&
    allyTrueTanks === 0 &&
    maxAllyFront <= 2 &&
    openFrontRoles.length > 0;
  const criticalZeroCarry =
    nPicked >= 3 &&
    allyAd < 0.5 &&
    allyAp < 0.5 &&
    allyMix < 0.5 &&
    openCarryRoles.length > 0;
  const needsAp =
    nPicked >= 3 &&
    !criticalZeroCarry &&
    allyAp < 0.5 &&
    allyMix < 0.5 &&
    allyAd >= (nPicked >= 4 ? 1.0 : 1.75) &&
    openCarryRoles.length > 0;
  const needsAd =
    nPicked >= 3 &&
    !criticalZeroCarry &&
    allyAd < 0.5 &&
    allyMix < 0.5 &&
    allyAp >= (nPicked >= 4 ? 1.0 : 1.75) &&
    openCarryRoles.length > 0;
  const allyCarryTankShredCount = actingPicks.filter((c) => {
    const cmA = model.champions[c];
    if (!cmA || isTruePrimaryTank(cmA)) return false;
    const rA = actingResolved?.find((x) => x.champion === c)?.primaryRole ?? primaryRoleOfChampion(cmA);
    return rA !== "support" && (cmA.tank_shred ?? 1) >= 2 && (rA === "bot" || (cmA.tank_shred ?? 1) >= 3);
  }).length;
  const needsWaveclear =
    nPicked >= 3 && allyWave <= 3 && (openRoles.includes("mid") || openRoles.includes("bot"));
  const needsTankShred =
    nPicked >= 2 &&
    enemyTanks >= 2 &&
    openCarryRoles.length > 0 &&
    (allyShred <= 3 || (enemyTanks >= 3 && allyCarryTankShredCount === 0) || (nPicked >= 3 && allyCarryTankShredCount === 0 && openRoles.includes("bot")));
  const needsLockdown = enemyMobility >= 3 && allyLockdown <= 5;
  const needsAntiDivePeel = enemyEngage >= 9 && allyPeel <= 3;

  const byChamp = new Map<string, CoachFocusAwareSuggestion>();
  for (const s of suggestions) {
    byChamp.set(s.champion, {
      ...s,
      tags: [...s.tags],
      factors: s.factors ? s.factors.map((f) => ({ ...f })) : undefined,
    });
  }

  let injectedCount = 0;
  // If critical structural hole exists (e.g. 4 squishies or 2 bruisers with 0 true tanks),
  // inject the top legal open-role structural repairs directly from `model.champions`!
  const baseAnchor = suggestions[0]?.score ?? 0;
  const injectStructuralCandidates = (predicate: (cm: ChampionModelEntry, role: Role) => boolean) => {
    const extras: Array<{ cm: ChampionModelEntry; role: Role; rankVal: number }> = [];
    for (const cm of Object.values(model.champions)) {
      if (unavailable.has(cm.name) || byChamp.has(cm.name)) continue;
      const bestRole = [...ROLES].sort(
        (a, b) =>
          (cm.active_role_probs[b] ?? 0) * (actingOpenRoleProbs[b] ?? 0) -
          (cm.active_role_probs[a] ?? 0) * (actingOpenRoleProbs[a] ?? 0)
      )[0];
      const openProb = actingOpenRoleProbs[bestRole] ?? 0;
      if (openProb < 0.2 || softLockedRoles.has(bestRole)) continue;
      const pe = actingLineup?.[bestRole]?.pool.find((p) => p.champion === cm.name);
      const starterGames = pe?.games ?? 0;
      // Closed-Primary Fringe-Flex Guard: never inject 0g secondary-role flexes (e.g. Galio Top 23%
      // when Mid is locked, Smolder Mid 37% when Bot is locked) ahead of true primary-role picks.
      const primRole = primaryRoleOfChampion(cm);
      const primProb = cm.active_role_probs[primRole] ?? 0;
      const targetProb = cm.active_role_probs[bestRole] ?? 0;
      const primRoleClosed =
        primRole !== bestRole &&
        (softLockedRoles.has(primRole) || (actingOpenRoleProbs[primRole] ?? 0) < 0.25);
      if (primRoleClosed && starterGames === 0 && (targetProb < 0.38 || primProb - targetProb >= 0.2)) {
        continue;
      }
      // 0-pro-game & dead-meta floor (blocks 0%-presence 0g Tahm Kench, Lillia, Zyra, Cho'Gath, Nunu from leaking into Top-5!)
      if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && starterGames === 0) continue;
      if (cm.patch_presence < 0.025 && starterGames < 2) continue;
      const fit = (cm.active_role_probs[bestRole] ?? 0) * openProb;
      const isProvenStarterPocket = Boolean(pe && pe.games >= 2 && openProb >= 0.35);
      if (fit < 0.22 && !isProvenStarterPocket) continue;
      if (!predicate(cm, bestRole)) continue;
      const ebWr = pe ? (pe.eb_wr ?? (pe.wins + 2.0) / (pe.games + 4.0)) : 0.5;
      const starterBonus = pe ? Math.log1p(pe.games) * (0.35 + 1.15 * Math.max(0, ebWr - 0.38)) : 0;
      const rankVal = cm.patch_presence * 2.2 + cm.patch_pick_rate * 1.4 + starterBonus;
      extras.push({ cm, role: bestRole, rankVal });
    }
    extras.sort((a, b) => b.rankVal - a.rankVal);
    for (const ex of extras.slice(0, 6)) {
      const roleEval = evalRoleScopedRosterFit({
        champion: ex.cm.name,
        targetRole: ex.role,
        roleProbs: ex.cm.active_role_probs,
        openRoleProbs: actingOpenRoleProbs,
        lineup: actingLineup,
        patchPresence: ex.cm.patch_presence,
        comfortSlider,
        locale: "en",
        isBanContext: false,
      });
      byChamp.set(ex.cm.name, {
        champion: ex.cm.name,
        role: ex.role,
        score: Number((baseAnchor - 0.85 + ex.rankVal * 0.4).toFixed(5)),
        probability: 0.02,
        tags: ["Comp Guard"],
        reason: `Structural comp repair for open ${ex.role.toUpperCase()}`,
        factors: [],
        rosterFit: roleEval.badge,
      });
      injectedCount++;
    }
  };

  const allyMeleesTotal = actingPicks.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
  const openSlotsRemainingAfterPick = Math.max(0, 4 - actingPicks.length);

  if (criticalTankless) {
    // ONLY inject genuine primary tanks (frontline >= 3), never Rakan (frontline=1) or Nunu (0 pro games)
    // Also skip Sejuani when remaining open slots can no longer guarantee >= 2 melee allies
    const sejMeleeOpenAfter = openRoles.filter((r) => r !== "jungle" && r !== "bot").length;
    const sejFeasible =
      allyMeleesTotal + Math.min(openSlotsRemainingAfterPick, sejMeleeOpenAfter) >= 2;
    injectStructuralCandidates(
      (cm, r) =>
        (r === "top" || r === "jungle" || r === "support") &&
        isTruePrimaryTank(cm) &&
        (cm.name !== "Sejuani" || sejFeasible)
    );
  }
  if (needsAp || (hasAdMidNeedsApPair && nPicked === 2 && allyAp < 0.5 && allyMix < 0.5)) {
    injectStructuralCandidates((cm, r) => r !== "support" && cm.damage === "AP");
  } else if (needsAd || (hasApBotNeedsAdPair && nPicked === 2 && allyAd < 0.5 && allyMix < 0.5)) {
    injectStructuralCandidates((cm, r) => r !== "support" && cm.damage === "AD");
  } else if (criticalZeroCarry) {
    injectStructuralCandidates(
      (cm, r) => r !== "support" && (cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX")
    );
  }
  if (enemyHeavyAd && openFrontRoles.length > 0) {
    injectStructuralCandidates(
      (cm, r) => (r === "top" || r === "jungle" || r === "support") && (isTruePrimaryTank(cm) || cm.name === "Malphite" || cm.name === "Rammus")
    );
  } else if (enemyHeavyAp && (openFrontRoles.length > 0 || openRoles.includes("mid"))) {
    injectStructuralCandidates(
      (cm, r) =>
        (r === "top" || r === "jungle" || r === "mid" || r === "support") &&
        (cm.name === "Galio" || cm.name === "Dr. Mundo" || isTruePrimaryTank(cm))
    );
  }
  if (hasLowShredBotVsTanks || (needsTankShred && enemyTanks >= 2)) {
    injectStructuralCandidates(
      (cm, r) => r !== "support" && cm.damage !== "TANK" && (cm.tank_shred ?? 1) >= 2
    );
  }
  if (
    allyHasImmobileHyper &&
    enemyEngage >= 7 &&
    !allyHasPeelSupport &&
    !criticalTankless &&
    openRoles.includes("support")
  ) {
    injectStructuralCandidates(
      (cm, r) =>
        r === "support" &&
        PEEL_WARDEN_SUPS.has(cm.name) &&
        (cm.active_role_probs.support ?? 0) >= 0.45
    );
  }

  const guarded: CoachFocusAwareSuggestion[] = [];
  for (const item of byChamp.values()) {
    const cm = model.champions[item.champion];
    if (!cm) {
      guarded.push(item);
      continue;
    }

    let resolvedRole: Role = item.role;
    let hardDelta = 0;
    let softDelta = 0;
    const notes: string[] = [];
    let warn: string | undefined;

    // 0. Closed-Role & Occupied-Role Hard Gate: never surface picks for locked lanes
    // (or non-flex occupied roles like Nidalee Jungle when Top has 0 Nidalee games)
    const initialOpenProb = actingOpenRoleProbs[resolvedRole] ?? 0;
    if (initialOpenProb < 0.2 || softLockedRoles.has(resolvedRole)) {
      const viableAltRoles = ROLES.filter((r) => {
        if ((actingOpenRoleProbs[r] ?? 0) < 0.2 || softLockedRoles.has(r)) return false;
        const rp = cm.active_role_probs[r] ?? 0;
        const peAlt = actingLineup?.[r]?.pool.find((p) => p.champion === item.champion);
        return rp >= 0.2 || Boolean(peAlt && peAlt.games >= 2);
      }).sort(
        (a, b) =>
          (cm.active_role_probs[b] ?? 0) * (actingOpenRoleProbs[b] ?? 0) -
          (cm.active_role_probs[a] ?? 0) * (actingOpenRoleProbs[a] ?? 0)
      );
      if (viableAltRoles.length > 0) {
        resolvedRole = viableAltRoles[0];
      } else if (initialOpenProb < 0.2) {
        hardDelta -= 6.0;
        warn = "Closed role — lane already locked";
      } else {
        hardDelta -= 3.2;
        warn = `Role already occupied by ${lockedByRole[resolvedRole] ?? resolvedRole.toUpperCase()}`;
      }
    }

    const roleEval = evalRoleScopedRosterFit({
      champion: item.champion,
      targetRole: resolvedRole,
      roleProbs: cm.active_role_probs,
      openRoleProbs: actingOpenRoleProbs,
      lineup: actingLineup,
      patchPresence: cm.patch_presence,
      comfortSlider,
      locale: "en",
      isBanContext: false,
    });

    // Off-role legality gate & Closed-Primary Fringe-Flex Guard
    const primRole = primaryRoleOfChampion(cm);
    const primProb = cm.active_role_probs[primRole] ?? 0;
    const targetProb = cm.active_role_probs[resolvedRole] ?? 0;
    const primRoleClosed =
      primRole !== resolvedRole &&
      (softLockedRoles.has(primRole) || (actingOpenRoleProbs[primRole] ?? 0) < 0.25);
    const isUnprovenSecondaryFlex =
      primRoleClosed &&
      roleEval.games === 0 &&
      (targetProb < 0.38 || primProb - targetProb >= 0.2);

    if ((cm.active_role_probs[resolvedRole] ?? 0) < 0.15 && roleEval.games < 2) {
      hardDelta -= 3.5;
      warn = warn ?? "Off-role — low pro role fit";
    } else if (isUnprovenSecondaryFlex) {
      hardDelta -= 1.45;
      warn = warn ?? `Untested secondary ${resolvedRole.toUpperCase()} flex (0 games on starter)`;
    }

    // 0b. 0-Pro-Game Floor (blocks 0-pro-game Nunu & Willump, etc. from leaking into Top-5)
    if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && roleEval.games === 0) {
      hardDelta -= 4.5;
      warn = warn ?? "No pro games on this pick";
    } else if (cm.pro_picks < 20 && cm.patch_presence < 0.025 && roleEval.games === 0) {
      hardDelta -= 1.25;
    }

    // 1. Eliminate cross-role flex comfort leakage on 0g Meta Reach picks & penalize low-WR traps.
    //    In Phase 2 (P4/P5), apply a firmer brake on 0g meta-reaches when the starter still has an
    //    open proven winning champion (>=3g, >=50% WR) in that exact lane.
    if (roleEval.isMetaReach && comfortSlider >= 35) {
      const hasOpenProvenWin = Boolean(
        nPicked >= 3 &&
          actingLineup?.[resolvedRole]?.pool?.some(
            (p) => isPlanPick(p, 3, 0.5) && !unavailable.has(p.champion)
          )
      );
      hardDelta -= hasOpenProvenWin && comfortSlider >= 40 ? 1.08 : 0.62;
      if (item.factors) {
        item.factors = item.factors.filter((f) => f.label !== "Comfort");
      }
    }
    if (roleEval.games >= 3 && roleEval.rawWr < 0.4) {
      hardDelta -= roleEval.rawWr < 0.34 ? 2.15 : 1.75;
      warn =
        warn ??
        `Low-WR trap (${stageRecordFromWr(roleEval.games, roleEval.rawWr)})`;
    } else if (roleEval.games >= 3 && roleEval.rawWr < 0.45) {
      softDelta -= 0.48;
    } else if (roleEval.games === 2 && roleEval.rawWr === 0) {
      softDelta -= 0.65;
    }

    const isFrontRole =
      resolvedRole === "top" || resolvedRole === "jungle" || resolvedRole === "support";
    const isCarryRole = resolvedRole !== "support";
    const isTank = isTruePrimaryTank(cm); // Strictly frontline >= 3 (NEVER Rakan!)
    const wc = cm.waveclear ?? cm.range_poke;
    const shred = cm.tank_shred ?? (cm.damage === "AD" || cm.damage === "MIX" ? 2 : 1);
    const cc = cm.lockdown_cc ?? cm.engage;

    // 2. Hard Primary Tank / Frontline Floor (closes 2-bruiser bypass & Rakan fake-tank)
    if (criticalTankless && isFrontRole) {
      if (isTank && !isUnprovenSecondaryFlex) {
        hardDelta +=
          nPicked >= 4
            ? 3.4
            : isLastFrontSlot
              ? 2.65
              : maxAllyFront === 0 && nPicked >= 3
                ? 2.45
                : 1.75;
        notes.push("Fixes missing primary tank frontline");
        item.tags = ["Adds Tank", ...item.tags.filter((x) => x !== "Adds Tank")].slice(0, 3);
      } else if (cm.frontline === 2) {
        if (nPicked >= 4 || isLastFrontSlot) {
          hardDelta -= 0.65;
          warn = warn ?? "Warning: Bruiser only — leaves comp without a primary tank";
        } else if (maxAllyFront > 0) {
          hardDelta += 0.1;
        }
      } else if (cm.frontline === 1) {
        hardDelta -= nPicked >= 4 ? 2.4 : isLastFrontSlot ? 1.8 : 0.75;
        if (nPicked >= 4 || isLastFrontSlot) {
          warn = warn ?? "Warning: Leaves team without a primary tank frontline";
        }
      } else if (!isTank) {
        hardDelta -= nPicked >= 4 ? 3.8 : isLastFrontSlot ? 2.6 : 1.25;
        if (nPicked >= 4 || isLastFrontSlot) {
          warn = warn ?? "Warning: 0 frontline — leaves team completely tankless";
        }
      }
    } else if (softNeedsFront && isFrontRole && isTank && hasCarryJglNeedsTankPair && !isUnprovenSecondaryFlex) {
      softDelta += 0.75;
      notes.push("Adds 5v5 primary tank frontline");
    }

    // 3. Hard Damage Split (support weighted 0.25) & 0-Carry Protection
    // (Soft early AD/AP pairing is now learned directly by V4.1 `pick_carry_dmg_balance_w`!)
    const isDeadMetaZeroComfort = cm.patch_presence < 0.025 && roleEval.games < 2;
    const damageRepairScale = isDeadMetaZeroComfort ? 0.45 : 1.0;

    if (criticalZeroCarry && isCarryRole) {
      if ((cm.damage === "AD" || cm.damage === "AP" || cm.damage === "MIX") && !isUnprovenSecondaryFlex) {
        hardDelta += 2.6 * damageRepairScale;
        notes.push("Supplies missing carry DPS");
      } else if (cm.damage === "TANK" || cm.damage === "UTIL") {
        hardDelta -= 3.2;
        warn = warn ?? "Warning: Leaves team with 0 primary carries";
      }
    } else if (needsAp && isCarryRole) {
      if ((cm.damage === "AP" || (item.champion === "Seraphine" && resolvedRole === "bot")) && !isUnprovenSecondaryFlex) {
        hardDelta += (2.3 + (enemyTanks >= 2 ? 0.7 : 0)) * damageRepairScale;
        notes.push("Prevents Full-AD comp");
        item.tags = ["Fixes AP Gap", ...item.tags.filter((x) => x !== "Fixes AP Gap")].slice(0, 3);
      } else if (cm.damage === "MIX" && !isUnprovenSecondaryFlex) {
        hardDelta += 1.75 * damageRepairScale;
        notes.push("Adds mixed magic threat vs armor");
      } else if (cm.damage === "AD") {
        hardDelta -= 2.8 + (enemyTanks >= 2 ? 0.9 : 0);
        warn = warn ?? "Warning: Leaves comp Full-AD (0 AP) into armor stacking";
      }
    } else if (needsAd && isCarryRole) {
      if (cm.damage === "AD" && !isUnprovenSecondaryFlex) {
        hardDelta += (2.3 + (enemyTanks >= 2 ? 0.7 : 0)) * damageRepairScale;
        notes.push("Fixes AD damage gap");
      } else if (cm.damage === "MIX" && !isUnprovenSecondaryFlex) {
        hardDelta += 1.75 * damageRepairScale;
        notes.push("Adds mixed physical threat vs MR");
      } else if (cm.damage === "AP") {
        hardDelta -= 2.6;
        warn = warn ?? "Warning: Leaves comp Full-AP (0 AD)";
      }
    } else if (hasAdMidNeedsApPair && nPicked === 2 && allyAp < 0.5 && allyMix < 0.5 && isCarryRole) {
      // Early Pick #3 proactive AD-Mid -> AP Top/Jgl/Bot pairing!
      if ((cm.damage === "AP" || (item.champion === "Seraphine" && resolvedRole === "bot")) && !isUnprovenSecondaryFlex) {
        hardDelta += 1.45;
        notes.push("AD Mid + AP damage balance");
        item.tags = ["AP Pair", ...item.tags.filter((x) => x !== "AP Pair")].slice(0, 3);
      } else if (allyAd >= 1.75 && cm.damage === "AD") {
        hardDelta -= 1.25;
      }
    } else if (hasApBotNeedsAdPair && nPicked === 2 && allyAd < 0.5 && allyMix < 0.5 && isCarryRole) {
      if (cm.damage === "AD" && !isUnprovenSecondaryFlex) {
        hardDelta += 1.45;
        notes.push("AP Bot + AD damage balance");
      } else if (allyAp >= 1.75 && cm.damage === "AP") {
        hardDelta -= 1.25;
      }
    }

    // 3b. Enemy Damage-Skew Armor/MR Countering (punish Full-AD / Full-AP enemy comps!)
    if (enemyHeavyAd && isFrontRole && !isUnprovenSecondaryFlex) {
      if (item.champion === "Malphite" || item.champion === "Rammus") {
        hardDelta += 2.4;
        notes.push("Punishes Full-AD comp (armor stack)");
      } else if (isTank) {
        hardDelta += 1.55;
        notes.push("Armor tank vs Full-AD comp");
      }
    } else if (enemyHeavyAp && (isFrontRole || resolvedRole === "mid") && !isUnprovenSecondaryFlex) {
      if (item.champion === "Galio") {
        hardDelta += 2.4;
        notes.push("Punishes Full-AP comp (anti-magic Galio)");
      } else if (isTank || item.champion === "Dr. Mundo" || item.champion === "Mordekaiser") {
        hardDelta += 1.35;
        notes.push("MR frontline vs Full-AP comp");
      }
    }

    // 4. Secondary Tactical Signals (thinned: V4.1 ML natively learns comfort, lane counter, carry balance & sidelane!)
    const isLowPresenceNiche = cm.patch_presence < 0.08 && cm.pro_picks < 60 && roleEval.games < 2;
    const nichePosScale = isLowPresenceNiche ? 0.5 : roleEval.isMetaReach ? 0.68 : roleEval.games < 2 ? 0.8 : 1.0;

    // Light opponent-tailored direct lane counter tie-breaker (avoids fighting V4.1 learned `pick_ctr_w`)
    const enemyLaneChamp = oppByRole.get(resolvedRole);
    if (enemyLaneChamp) {
      const lcFor = model.lane_counters.find(
        (x) =>
          x.role === resolvedRole &&
          x.champ === item.champion &&
          x.vs === enemyLaneChamp &&
          x.games >= 4
      );
      if (lcFor) {
        const rawCtr =
          (lcFor.elo_edge * 5.0 + (lcFor.avg_gd14 ?? 0) / 1300) * Math.min(1, lcFor.games / 10);
        const boundedCtr = Math.max(-0.35, Math.min(0.35, rawCtr));
        softDelta += boundedCtr > 0 ? boundedCtr * (roleEval.isMetaReach ? 0.65 : 1.0) : boundedCtr;
        if (boundedCtr >= 0.22) {
          notes.push(`Counter vs ${enemyLaneChamp}`);
        }
      } else {
        const lcAgainst = model.lane_counters.find(
          (x) =>
            x.role === resolvedRole &&
            x.champ === enemyLaneChamp &&
            x.vs === item.champion &&
            x.games >= 4
        );
        if (lcAgainst && lcAgainst.elo_edge >= 0.04) {
          softDelta -= Math.min(0.35, lcAgainst.elo_edge * 5.5);
        }
      }
    }

    if ((needsTankShred || hasLowShredBotVsTanks) && isCarryRole && !isUnprovenSecondaryFlex) {
      const strongTankStack = enemyTanks >= 3 || hasLowShredBotVsTanks;
      if (shred >= 3) {
        if (strongTankStack) {
          hardDelta += (enemyTanks >= 3 ? 1.85 : 1.65) * nichePosScale;
        } else {
          hardDelta += 0.95 * nichePosScale;
        }
        notes.push(`High tank-shred vs ${enemyTanks} tanks`);
        item.tags = ["Tank Shred", ...item.tags.filter((x) => x !== "Tank Shred")].slice(0, 3);
      } else if (shred === 2) {
        if (strongTankStack) {
          hardDelta += 0.95 * nichePosScale;
          notes.push(`Sustained DPS vs ${enemyTanks} tanks`);
        } else {
          softDelta += 0.45 * nichePosScale;
        }
      } else if (enemyTanks >= 2 && shred <= 1) {
        const isLowDpsAdc = item.champion === "Jhin" || (resolvedRole === "bot" && cm.damage === "AD");
        if (item.champion === "Jhin") {
          hardDelta -= enemyTanks >= 3 ? 1.85 : 1.25;
          warn = warn ?? `Low tank-shred DPS (${item.champion}) into ${enemyTanks} enemy tanks`;
        } else if (strongTankStack) {
          hardDelta -= isLowDpsAdc ? 1.25 : 0.95;
        } else {
          softDelta -= 0.45;
        }
      }
    }
    if (needsWaveclear && (resolvedRole === "mid" || resolvedRole === "bot")) {
      if (wc >= 2) {
        softDelta += 0.55 * nichePosScale;
        if (wc === 3) notes.push("Strong waveclear");
      } else {
        softDelta -= 0.65;
      }
    }
    if (needsLockdown && cc >= 3) {
      softDelta += 0.45 * nichePosScale;
      notes.push("Point-and-click lockdown vs mobility");
    }
    // Anti-Dive Disengage / Peel preference when protecting an immobile scaling carry vs heavy dive
    // Gate on `!allyHasPeelSupport` (not `allyPeel <= 4`) so K'Sante+Orianna cannot silence Support peel for Jinx!
    // When `criticalTankless` is active, only reward true-tank wardens (Braum/Poppy/Tahm Kench) and NEVER penalize tank engage supports!
    // Never let dead/1% meta supports (e.g. Thresh 1% pres) leapfrog active-meta peel or iconic Xayah+Rakan!
    // Iconic Xayah + Rakan protection (only boost beyond incremental Bot-Sup synergy when Xayah is already locked!)
    const allyHasXayah = lockedBotChamp === "Xayah" || actingPicks.includes("Xayah");
    if (allyHasXayah && item.champion === "Rakan" && resolvedRole === "support" && !criticalTankless) {
      hardDelta += 0.95;
      notes.push("Iconic Xayah + Rakan duo");
    }
    if (
      allyHasImmobileHyper &&
      enemyEngage >= 7 &&
      !allyHasPeelSupport &&
      (resolvedRole === "support" || resolvedRole === "top")
    ) {
      const isPeelGuard =
        resolvedRole === "support"
          ? PEEL_WARDEN_SUPS.has(item.champion) && (!criticalTankless || isTank)
          : cm.peel >= 3 && isTank;
      if (isPeelGuard) {
        const lowPresPeelDamp = cm.patch_presence < 0.05 && roleEval.games < 3 ? 0.35 : 1.0;
        hardDelta += (criticalTankless ? 1.15 : 2.15) * nichePosScale * lowPresPeelDamp;
        notes.push("Anti-dive peel vs heavy engage");
      } else if (
        !criticalTankless &&
        resolvedRole === "support" &&
        (item.champion === "Bard" ||
          item.champion === "Nautilus" ||
          item.champion === "Leona" ||
          item.champion === "Alistar" ||
          item.champion === "Rell")
      ) {
        hardDelta -= item.champion === "Bard" && enemyEngage >= 8 ? 1.25 : 0.75;
      }
    } else if (needsAntiDivePeel && cm.peel >= 2) {
      softDelta += 0.4 * nichePosScale;
    }
    // Mechanical Yasuo Knockup Enabler (avoid double-counting with evaluateIncrementalPickSynergy's +0.45)
    if (allyHasYasuo && allyKnockupCount < 2 && KNOCKUP_ENABLERS.has(item.champion)) {
      softDelta += 0.4 * nichePosScale;
      notes.push("Yasuo R knockup enabler");
    }
    const isLowWrTrap = roleEval.games >= 3 && roleEval.rawWr < 0.4;
    if (
      enemyHasSplitPusher &&
      allySidelaneAnswers === 0 &&
      (resolvedRole === "top" || resolvedRole === "mid") &&
      (cm.sidelane ?? 1) >= 2 &&
      !isLowWrTrap &&
      !isUnprovenSecondaryFlex
    ) {
      if ((cm.sidelane ?? 1) >= 3) {
        softDelta += 0.95 * nichePosScale;
        notes.push("True sidelane duelist vs enemy split-push");
      } else {
        softDelta += 0.15 * nichePosScale;
        notes.push("Side-lane answer vs enemy split-push");
      }
    }
    if (allyEarlyOnly >= 2 && cm.scaling >= 3 && cm.early_prio <= 1) {
      softDelta -= 0.55;
    } else if (allyLateOnly >= 2 && cm.early_prio >= 3 && cm.scaling <= 1) {
      softDelta -= 0.55;
    }

    // 4b. Unified 5v5 Teamfight Combos, Bot-Sup 2v2, Team-Sup, Sejuani/Yone/Nidalee, Cross-Role & Map-Economy
    // Keep negative clash penalties at 1.0x while damping positive nudges so V4.1 ML drives normal picks!
    const synInc = evaluateIncrementalPickSynergy({
      candidate: item.champion,
      role: resolvedRole,
      lockedByRole,
      allyPicks: actingPicks,
      oppPicks,
      starterGames: roleEval.games,
      model,
      locale: "en",
    });
    const synPosScale = roleEval.isMetaReach ? 0.35 : roleEval.games < 2 ? 0.45 : 0.55;
    softDelta += synInc.delta > 0 ? synInc.delta * synPosScale : synInc.delta;
    if (synInc.warning) warn = warn ?? synInc.warning;
    for (const b of synInc.badges) notes.push(b);

    // 4c. Hard Sejuani < 2 Melee Ally Gate (unclamped `hardDelta`, deduplicated from synInc penalty)
    const openMeleeCapableAfter = openRoles.filter(
      (r) => r !== resolvedRole && r !== "bot"
    ).length;
    const maxReachableMelees =
      allyMeleesTotal + Math.min(openSlotsRemainingAfterPick, openMeleeCapableAfter);
    if (
      item.champion === "Sejuani" &&
      actingPicks.length >= 2 &&
      (maxReachableMelees < 2 ||
        (actingPicks.length >= 4 && allyMeleesTotal < 2))
    ) {
      hardDelta -= 3.6;
      warn = `Warning: Not enough melee allies (${allyMeleesTotal}) for Sejuani E Permafrost stacks`;
    } else if (
      actingPicks.includes("Sejuani") &&
      !MELEE_CHAMPS.has(item.champion) &&
      resolvedRole !== "bot" &&
      ((actingPicks.length >= 4 && allyMeleesTotal < 2) || maxReachableMelees < 2)
    ) {
      hardDelta -= 3.2;
      warn = `Warning: Leaves Sejuani with ${allyMeleesTotal} melee ally (<2 needed for E Permafrost stacks)`;
    }

    // 4d. Any-Turn Kalista Support Hard Gate (deduplicated from evaluateBotSupDuo delta!)
    if (allyHasKalista && resolvedRole === "support") {
      if (
        ENGAGE_TANK_SUPS.has(item.champion) ||
        item.champion === "Renata Glasc" ||
        item.champion === "Neeko" ||
        item.champion === "Taric"
      ) {
        hardDelta += 0.65;
        notes.push("Kalista R engage/save duo");
      } else if (cm.frontline === 0) {
        hardDelta -= 1.5;
        warn = `Warning: Squishy ranged ${item.champion} wastes Kalista R throw`;
      }
    }

    const clampedSoft = Math.max(-1.8, Math.min(1.65, softDelta));
    const delta = hardDelta + clampedSoft;

    const nextScore = Number((item.score + delta).toFixed(5));
    if (Math.abs(delta) >= 0.35 && item.factors) {
      item.factors = [
        ...item.factors.filter((f) => f.label !== "Comp Guard"),
        { label: "Comp Guard", value: Number(delta.toFixed(2)) },
      ]
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
        .slice(0, 4);
    }

    guarded.push({
      ...item,
      role: resolvedRole,
      score: nextScore,
      compGuardNote: notes.length > 0 ? Array.from(new Set(notes)).slice(0, 2).join(" · ") : item.compGuardNote,
      compGuardWarning: warn ?? item.compGuardWarning,
      compGuardApplied: Math.abs(delta) >= 0.35 || Boolean(warn),
      synergyBadges: synInc.badges.length > 0 ? synInc.badges : item.synergyBadges,
    });
  }

  guarded.sort((a, b) => b.score - a.score);

  // Never headline a Low-WR Trap at #1 if a clean, non-warned legal candidate sits within 1.25 score points!
  if (
    guarded.length >= 2 &&
    guarded[0].compGuardWarning?.startsWith("Low-WR trap")
  ) {
    const cleanIdx = guarded.findIndex(
      (g, idx) =>
        idx > 0 &&
        !g.compGuardWarning &&
        guarded[0].score - g.score <= 1.25
    );
    if (cleanIdx > 0) {
      const [cleanBest] = guarded.splice(cleanIdx, 1);
      cleanBest.score = Number((guarded[0].score + 0.05).toFixed(5));
      guarded.unshift(cleanBest);
    }
  }

  // Calibrated Full-Pool Softmax BEFORE slicing `.slice(0, limit)`:
  // Preserves the unranked champion tail partition mass so Top-3 never artificially inflates to 100%,
  // and Pick probabilities remain invariant to `limit` and comparable to Ban probabilities.
  const maxS = Math.max(...guarded.map((x) => x.score));
  const expsAll = guarded.map((x) => Math.exp(Math.max(-20, (x.score - maxS) / policyTemp)));
  const sumGuardedExp = expsAll.reduce((a, b) => a + b, 0) || 1;
  const availCount = Math.max(guarded.length, Object.keys(model.champions).length - unavailable.size);

  let tailExp = 0;
  if (availCount > guarded.length) {
    const remainingTailChamps = Math.max(1, availCount - guarded.length);
    if (logZOrig !== null) {
      const pTailOrig = Math.max(0.05, Math.min(0.95, 1 - Math.min(0.95, sumOrigProb)));
      const tailAdjust = Math.max(
        0.5,
        1 - injectedCount / Math.max(10, availCount - suggestions.length)
      );
      tailExp = pTailOrig * tailAdjust * Math.exp(Math.max(-20, Math.min(20, logZOrig - maxS / policyTemp)));
    } else {
      // Fallback tail mass when incoming suggestions have no usable probability calibration
      tailExp = sumGuardedExp * Math.min(3.0, remainingTailChamps / Math.max(8, guarded.length));
    }
  }

  const rawTop1Guarded = rawTop1Champion
    ? guarded.find((g) => g.champion === rawTop1Champion)
    : undefined;
  const totalZ = sumGuardedExp + tailExp;
  return guarded.slice(0, limit).map((x, idx) => {
    const isTop1Override =
      idx === 0 && Boolean(rawTop1Champion) && x.champion !== rawTop1Champion;
      const cm = model.champions[x.champion];
      const warningMismatch =
        Boolean(rawTop1Guarded?.compGuardWarning?.includes("Full-AD")) &&
        cm?.damage !== "AP" &&
        cm?.damage !== "MIX";
      const fallbackOverrideNote =
        isTop1Override && !x.compGuardNote
          ? rawTop1Guarded?.compGuardWarning && !warningMismatch
            ? `Promoted over ${rawTop1Champion} (${rawTop1Guarded.compGuardWarning.replace(/^Warning:\s*/i, "")})`
            : `Promoted over ${rawTop1Champion} on role-fit & comp balance`
          : undefined;
    return {
      ...x,
      compGuardNote: x.compGuardNote ?? fallbackOverrideNote,
      compGuardApplied: x.compGuardApplied || isTop1Override,
      // Guarantee visible Comp Guard factor row whenever CompGuard promotes a candidate to #1
      factors:
        isTop1Override && !(x.factors ?? []).some((f) => f.label === "Comp Guard")
          ? [
              ...(x.factors ?? []).slice(0, 3),
              {
                label: "Comp Guard",
                value: Number(
                  Math.max(0.15, x.score - (rawTop1Guarded?.score ?? x.score - 0.35)).toFixed(2)
                ),
              },
            ]
          : x.factors,
      probability: Number(Math.min(0.85, Math.max(0.005, expsAll[idx] / totalZ)).toFixed(5)),
    };
  });
}
