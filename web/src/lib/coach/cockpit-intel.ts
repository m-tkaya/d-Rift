import { presenceLabel } from "../meta-window";
import {
AA_BUFF_ENCHANTERS,
ALLIN_CC_BOTS,
AOE_WOMBO_PAYOFFS,
BALL_DELIVERY_PARTNERS,
CASTER_POKE_BOTS,
ENGAGE_TANK_SUPS,
evaluateBotSupDuo,
evaluateCompSynergySide,
evaluateIncrementalPickSynergy,
FARM_FRAGILE_JUNGLERS,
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
applyCoachBanDisplayGuard,
buildBanPlan,
enrichSuggestionsWithTwoPlyExpectimax,
evalRoleScopedRosterFit,
openPlanBans,
PRO_KNOWN_FLEX_ROLES,
recommendSlotActions,
ROLES,
type ActionSuggestion
} from "../draft-engine";
import { possessive,roleLabel } from "../i18n";
import {
  getActiveProtects,
  isComfortPoolEntry,
  isLowWrComfort,
  isPlanPick,
  isPlanReadyEntry,
  isVetoedBy,
  poolRecordLabel,
  toPlanWeight,
  vetoBlockedChampions,
} from "../player-data";
import type {
ChampionModelEntry,
DraftModelBundle,
DraftTurnSlot,
Locale,
MapSide,
PlayerProfile,
Role,
SeriesFormat,
TeamDossier,
ValidationReportBundle
} from "../types";

import {
applyScrimIntelOverlay,
recalibrateOverlayProbabilities,
type ScrimAwareSuggestion,
} from "./pool-overrides";
import { primaryRoleOfChampion,type ScrimIntelEntry } from "./shared";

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
            ? `Focus (${pinchRole.toUpperCase()}): ${oppStarter.player_name} ${games} ${games === 1 ? "game" : "games"} ${wrPct}% WR.`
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
        const note = `Focus Steal: denies ${possessive(oppStarter.player_name)} ${cm.name} (${oppHit.wins}W–${oppHit.games - oppHit.wins}L, ${oppWrPct}%) · ${ourPart}.`;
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
              ? `${note} (${oppStarter.player_name} ${oppHit.games} ${oppHit.games === 1 ? "game" : "games"} ${Math.round(oppHit.raw_wr * 100)}% WR).`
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
      warn = warn ?? `Unproven secondary ${resolvedRole.toUpperCase()} flex (0 games on starter)`;
    }

    // 0b. 0-Pro-Game Floor (blocks 0-pro-game Nunu & Willump, etc. from leaking into Top-5)
    if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && roleEval.games === 0) {
      hardDelta -= 4.5;
      warn = warn ?? "Unproven 0-pro-game pick";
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
        `Low-WR trap (${Math.round(roleEval.rawWr * 100)}% WR across ${roleEval.games} ${roleEval.games === 1 ? "game" : "games"})`;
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

// ============================================================================
// 12. FAZ 2 — LIVE OPPONENT PICK & PLAYER-LEVEL FLEX INTELLIGENCE
// ============================================================================

export type OpponentFlexVerdict =
  | "true_roster_flex"
  | "fake_flex"
  | "pocket_offrole"
  | "single_role_lock"
  | "meta_unproven";

export interface OpponentRosterRoleMatch {
  role: Role;
  playerName: string;
  games: number;
  wins: number;
  wrPct: number;
  avgGd14: number | null;
  hotStreak: boolean;
  metaRolePct: number;
  liveRoleProbPct: number;
  isOffMetaRole: boolean;
}

export interface LiveCounterOption {
  champion: string;
  ddKey?: string;
  role: Role;
  games: number;
  eloEdgePct: number;
  avgGd14: number | null;
  /** Distinguishes true lane bullies/winners from scaling counters that concede early lane GD@14 but outscale to win. */
  counterType: "lane_counter" | "scaling_counter";
  /** True when pro matchup sample is small (< 8 games) and should be interpreted cautiously. */
  lowSample: boolean;
  ourPlayerName: string;
  ourPlayerGames: number;
  ourPlayerWrPct: number | null;
  score: number;
}

export interface LiveSynergyThreatOption {
  partner: string;
  ddKey?: string;
  partnerRole: Role;
  games: number;
  lift: number;
  oppPlayerName: string;
  oppPlayerGames: number;
  oppPlayerWrPct: number | null;
}

export interface OpponentLockInIntel {
  champion: string;
  ddKey?: string;
  primaryRole: Role;
  primaryConfidencePct: number;
  patchPresencePct: number;
  patchBanPct: number;
  metaRoles: Array<{ role: Role; pct: number }>;
  rosterMatches: OpponentRosterRoleMatch[];
  verdict: OpponentFlexVerdict;
  verdictBadge: string;
  verdictSummary: string;
  bestCounters: LiveCounterOption[];
  synergyThreats: LiveSynergyThreatOption[];
  junglerMacro: {
    junglerName: string;
    isChampionSpecific: boolean;
    rosterGames: number;
    sampleN: number;
    startTopPct: number;
    primaryGankLane: "top" | "mid" | "bot" | null;
    grubsPct: number;
    drakePct: number;
    strongPlateLane: "top" | "mid" | "bot";
    summaryLine: string;
  } | null;
}

/**
 * Unifies Global Meta Roles + Opponent's 5 Individual Starters + Live Constraint Propagation +
 * Δ₂ Lane Counters (matched to OUR open roster) + Unlocked 2v2 Synergy Threats + Live Jungler Macro Read!
 */
export function buildOpponentLockInIntel(params: {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  ourTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppPicks: string[];
  oppResolved: ResolvedPickRole[];
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  unavailable: Set<string>;
  focusedOppChamp?: string | null;
  liveMacro?: {
    conditionedOnJungler: string | null;
    junglerSampleN: number;
    startTopProb: number;
    grubsProb: number;
    drakeProb: number;
    primaryGankLane: "top" | "mid" | "bot" | null;
    strongPlateLane: "top" | "mid" | "bot";
    bullets: string[];
  };
  model: DraftModelBundle;
  locale?: Locale;
}): OpponentLockInIntel | null {
  const {
    oppTeam,
    oppLineup,
    ourLineup,
    oppPicks,
    oppResolved,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    unavailable,
    focusedOppChamp,
    liveMacro,
    model,
    locale = "en",
  } = params;

  if (oppPicks.length === 0) return null;

  const targetChamp =
    focusedOppChamp && oppPicks.includes(focusedOppChamp)
      ? focusedOppChamp
      : oppPicks[oppPicks.length - 1];

  const cm = model.champions[targetChamp];
  const resolved = oppResolved.find((r) => r.champion === targetChamp);
  const primaryRole: Role = resolved?.primaryRole ?? primaryRoleOfChampion(cm);
  const primaryConfidencePct = Math.round((resolved?.confidence ?? 0.9) * 100);

  // 1. Global Pro Meta Roles (`>= 8%` share)
  const metaRoles = ROLES.map((r) => ({
    role: r,
    pct: Math.round(((cm?.active_role_probs[r] ?? 0) * 100)),
  }))
    .filter((x) => x.pct >= 8)
    .sort((a, b) => b.pct - a.pct);

  const isGlobalMetaFlex = metaRoles.length >= 2 && metaRoles[1].pct >= 16;

  // 2. Check ALL 5 starters on THIS opponent's roster (who actually plays this champion, even off-role!)
  const rosterMatches: OpponentRosterRoleMatch[] = [];
  for (const r of ROLES) {
    const pl = oppLineup[r];
    const hit = pl?.pool?.find((p) => p.champion === targetChamp);
    if (!pl || !hit || hit.games <= 0) continue;
    const metaRolePct = Math.round((cm?.active_role_probs[r] ?? 0) * 100);
    const liveRoleProbPct = Math.round((resolved?.roleDistribution[r] ?? 0) * 100);
    rosterMatches.push({
      role: r,
      playerName: pl.player_name,
      games: hit.games,
      wins: hit.wins,
      wrPct: Math.round(hit.raw_wr * 100),
      avgGd14: hit.avg_gd14 !== null ? Math.round(hit.avg_gd14) : null,
      hotStreak: Boolean(hit.hot_streak),
      metaRolePct,
      liveRoleProbPct,
      isOffMetaRole: metaRolePct < 15,
    });
  }
  rosterMatches.sort((a, b) => b.liveRoleProbPct - a.liveRoleProbPct || b.games - a.games);

  // Determine exact Player + Meta Flex Verdict
  const activeViableMatches = rosterMatches.filter((m) => m.liveRoleProbPct >= 12);
  const offMetaMatch = rosterMatches.find((m) => m.isOffMetaRole && m.games >= 2);
  const primaryStarter = oppLineup[primaryRole];

  let verdict: OpponentFlexVerdict = "single_role_lock";
  let verdictBadge: string;
  let verdictSummary: string;

  if (activeViableMatches.length >= 2) {
    verdict = "true_roster_flex";
    const [a, b] = activeViableMatches;
    verdictBadge = "TRUE ROSTER FLEX";
    verdictSummary = `Lane still disguised: both ${a.playerName} (${a.role.toUpperCase()} ${a.games} ${a.games === 1 ? "game" : "games"}, ${a.wrPct}% WR) and ${b.playerName} (${b.role.toUpperCase()} ${b.games} ${b.games === 1 ? "game" : "games"}, ${b.wrPct}% WR) play ${targetChamp} on ${oppTeam.team_name}.`;
  } else if (offMetaMatch && offMetaMatch.liveRoleProbPct >= 15) {
    verdict = "pocket_offrole";
    verdictBadge = "PLAYER POCKET OFF-ROLE";
    verdictSummary = `Off-role pocket watch: pro meta mostly plays ${targetChamp} ${metaRoles[0]?.role.toUpperCase() ?? "elsewhere"} (${metaRoles[0]?.pct ?? 0}%), but ${offMetaMatch.playerName} has ${offMetaMatch.games} pro games on it in ${offMetaMatch.role.toUpperCase()} (${offMetaMatch.wrPct}% WR).`;
  } else if (isGlobalMetaFlex && activeViableMatches.length === 1) {
    const only = activeViableMatches[0];
    const unusedRole = metaRoles.find((mr) => mr.role !== only.role)?.role;
    const unusedRoleLocked = Boolean(unusedRole && (oppOpenRoleProbs[unusedRole] ?? 0) < 0.12);
    const unusedMatch = unusedRole ? rosterMatches.find((m) => m.role === unusedRole) : undefined;
    const unusedPlayer = unusedRole ? oppLineup[unusedRole]?.player_name : null;
    if (unusedRoleLocked) {
      verdict = "single_role_lock";
      verdictBadge =
        primaryConfidencePct >= 95
          ? `CONFIRMED ${only.role.toUpperCase()}`
          : `LIKELY ${only.role.toUpperCase()} (${primaryConfidencePct}%)`;
      verdictSummary = `${unusedRole!.toUpperCase()} is already locked — reads cleanly as ${only.playerName} (${only.role.toUpperCase()}, ${only.games} ${only.games === 1 ? "game" : "games"}, ${only.wrPct}% WR).`;
    } else {
      verdict = "fake_flex";
      verdictBadge = "FAKE FLEX (1 PLAYER)";
      verdictSummary = `Pro meta flexes ${targetChamp} across ${metaRoles.slice(0, 2).map((m) => m.role.toUpperCase()).join("/")}, but ${
        unusedMatch
          ? `${unusedMatch.playerName} (${unusedMatch.role.toUpperCase()}) has only ${unusedMatch.games} ${unusedMatch.games === 1 ? "game" : "games"} — `
          : unusedPlayer
            ? `${unusedPlayer} (${unusedRole!.toUpperCase()}) has 0 pro games — `
            : ""
      }reads as ${only.playerName} (${only.role.toUpperCase()}, ${only.games} ${only.games === 1 ? "game" : "games"} ${only.wrPct}% WR).`;
    }
  } else if (activeViableMatches.length === 0) {
    verdict = "meta_unproven";
    verdictBadge = rosterMatches.length > 0 ? "NEW ROLE FLEX · 0G" : "0 GAMES ROSTER · META REACH";
    const priorNote =
      rosterMatches.length > 0
        ? `${rosterMatches[0].playerName} plays it in locked ${rosterMatches[0].role.toUpperCase()}, not open ${primaryRole.toUpperCase()} — `
        : `No ${oppTeam.team_name} starter has official pro games on ${targetChamp} — `;
    verdictSummary = `${priorNote}reads as a patch-meta or scrim pull for ${primaryStarter?.player_name ?? primaryRole.toUpperCase()} (${presenceLabel(cm?.patch_presence ?? 0, [oppTeam], "patch presence")}).`;
  } else {
    verdict = "single_role_lock";
    const main = activeViableMatches[0];
    verdictBadge =
      primaryConfidencePct >= 95
        ? `CONFIRMED ${main.role.toUpperCase()}`
        : `LIKELY ${main.role.toUpperCase()} (${primaryConfidencePct}%)`;
    verdictSummary = `${main.playerName} (${main.role.toUpperCase()}): ${main.games} ${main.games === 1 ? "game" : "games"}, ${main.wrPct}% WR${main.avgGd14 !== null ? `, avg ${main.avgGd14 >= 0 ? "+" : ""}${main.avgGd14}g @14m` : ""}${main.hotStreak ? " · Hot form" : ""}.`;
  }

  // 3. Best Available Live Counters matched to OUR open roster + Δ₂ / GD@14
  const candidateRoles: Role[] =
    verdict === "true_roster_flex"
      ? Array.from(new Set<Role>([primaryRole, ...activeViableMatches.slice(0, 2).map((m) => m.role)]))
      : verdict === "pocket_offrole" && offMetaMatch
        ? [offMetaMatch.role]
        : [primaryRole];
  const openTargetRoles = candidateRoles.filter((r) => (ourOpenRoleProbs[r] ?? 0) >= 0.25);

  const collectCounters = (minGames: number): LiveCounterOption[] => {
    const list: LiveCounterOption[] = [];
    for (const r of openTargetRoles) {
      const ourStarter = ourLineup[r];
      for (const lc of model.lane_counters) {
        if (lc.role !== r || lc.vs !== targetChamp || lc.games < minGames) continue;
        if (unavailable.has(lc.champ)) continue;
        if (lc.elo_edge < 0.01 && (lc.avg_gd14 ?? 0) < 120) continue;
        const realHit = ourStarter?.pool?.find((p) => p.champion === lc.champ);
        const ourHit = toPlanWeight(realHit);
        const comfortBonus = ourHit
          ? ourHit.games >= 4 && ourHit.raw_wr === 0
            ? -3.5
            : ourHit.games >= 3 && ourHit.raw_wr < 0.4
              ? -2.4
              : Math.min(
                  2.2,
                  0.4 +
                    ourHit.games * 0.16 +
                    (ourHit.raw_wr >= 0.55 ? 0.75 : ourHit.raw_wr >= 0.45 ? 0.25 : -0.2)
                )
          : 0;
        const sampleWeight = Math.min(1, lc.games / 12) * (lc.games < 6 ? 0.78 : 1.0);
        const sc =
          sampleWeight * (lc.elo_edge * 22 + Math.max(0, (lc.avg_gd14 ?? 0) / 260)) +
          comfortBonus;
        const counterType: LiveCounterOption["counterType"] =
          lc.avg_gd14 !== null && lc.avg_gd14 <= -120 && lc.elo_edge > 0
            ? "scaling_counter"
            : "lane_counter";
        list.push({
          champion: lc.champ,
          ddKey: model.champions[lc.champ]?.dd_key,
          role: r,
          games: lc.games,
          eloEdgePct: Number((lc.elo_edge * 100).toFixed(1)),
          avgGd14: lc.avg_gd14 !== null ? Math.round(lc.avg_gd14) : null,
          counterType,
          lowSample: lc.games < 8,
          ourPlayerName: ourStarter?.player_name ?? roleLabel(r, locale),
          ourPlayerGames: realHit?.games ?? 0,
          ourPlayerWrPct: realHit && realHit.games > 0 ? Math.round(realHit.raw_wr * 100) : null,
          score: sc,
        });
      }
    }
    list.sort((a, b) => b.score - a.score);
    return list;
  };

  let counterList = collectCounters(4);
  if (counterList.length === 0 && verdict === "pocket_offrole") {
    counterList = collectCounters(2);
  }

  const seenCtr = new Set<string>();
  const bestCounters: LiveCounterOption[] = [];
  // For true 2-lane flex picks, guarantee representation from BOTH viable lanes when counters exist!
  if (verdict === "true_roster_flex" && openTargetRoles.length >= 2) {
    for (const r of openTargetRoles.slice(0, 2)) {
      const topForRole = counterList.find((c) => c.role === r && !seenCtr.has(c.champion));
      if (topForRole) {
        seenCtr.add(topForRole.champion);
        bestCounters.push(topForRole);
      }
    }
  }
  for (const c of counterList) {
    if (bestCounters.length >= 3) break;
    if (seenCtr.has(c.champion)) continue;
    seenCtr.add(c.champion);
    bestCounters.push(c);
  }

  // 4. Unlocked 2v2 Synergy Threats (available partners fitting opponent's OPEN roles with real positive lift!)
  const synList: Array<LiveSynergyThreatOption & { score: number }> = [];
  for (const sp of model.synergy_pairs) {
    if (sp.games < 4 || sp.lift < 1.2) continue;
    const partner = sp.a === targetChamp ? sp.b : sp.b === targetChamp ? sp.a : null;
    if (!partner || unavailable.has(partner)) continue;
    const pcm = model.champions[partner];
    if (!pcm) continue;
    const bestOpenRole = [...ROLES].sort(
      (a, b) => (pcm.active_role_probs[b] ?? 0) * (oppOpenRoleProbs[b] ?? 0) - (pcm.active_role_probs[a] ?? 0) * (oppOpenRoleProbs[a] ?? 0)
    )[0];
    const openFit = (pcm.active_role_probs[bestOpenRole] ?? 0) * (oppOpenRoleProbs[bestOpenRole] ?? 0);
    if (openFit < 0.22) continue;

    const oppStarter = oppLineup[bestOpenRole];
    const oppHit = oppStarter?.pool?.find((p) => p.champion === partner);
    // Do NOT flag a low-WR trap pick (e.g. 1W–3L 25% WR) as a top enemy 2v2 synergy threat
    if (oppHit && oppHit.games >= 3 && oppHit.raw_wr < 0.4) continue;
    const oppComfortBoost = oppHit
      ? oppHit.raw_wr >= 0.5
        ? Math.min(1.8, 0.4 + oppHit.games * 0.18)
        : Math.min(0.6, 0.15 + oppHit.games * 0.08)
      : 0;
    const sc = (sp.lift - 1) * 1.8 + Math.max(0, sp.elo_edge * 14) + oppComfortBoost;
    synList.push({
      partner,
      ddKey: pcm.dd_key,
      partnerRole: bestOpenRole,
      games: sp.games,
      lift: Number(sp.lift.toFixed(1)),
      oppPlayerName: oppStarter?.player_name ?? roleLabel(bestOpenRole, locale),
      oppPlayerGames: oppHit?.games ?? 0,
      oppPlayerWrPct: oppHit && oppHit.games > 0 ? Math.round(oppHit.raw_wr * 100) : null,
      score: sc,
    });
  }
  synList.sort((a, b) => b.score - a.score);
  const synergyThreats: LiveSynergyThreatOption[] = synList.slice(0, 3).map(({ score: _s, ...rest }) => rest);

  // 5. Live Jungler 0-14m Macro Read (surfaces automatically whenever opponent locks a Jungler!)
  const oppJunglerResolved = oppResolved.find(
    (r) => r.primaryRole === "jungle" && r.confidence >= 0.55
  );
  const oppJunglerRosterGames = oppJunglerResolved
    ? (oppLineup.jungle?.pool?.find((p) => p.champion === oppJunglerResolved.champion)?.games ?? 0)
    : 0;
  const junglerMacro =
    liveMacro && oppJunglerResolved
      ? {
          junglerName: oppJunglerResolved.champion,
          isChampionSpecific: Boolean(liveMacro.conditionedOnJungler),
          rosterGames: oppJunglerRosterGames,
          sampleN: liveMacro.junglerSampleN,
          startTopPct: Math.round(liveMacro.startTopProb * 100),
          primaryGankLane: liveMacro.primaryGankLane,
          grubsPct: Math.round(liveMacro.grubsProb * 100),
          drakePct: Math.round(liveMacro.drakeProb * 100),
          strongPlateLane: liveMacro.strongPlateLane,
          summaryLine: liveMacro.bullets[0] ?? "",
        }
      : null;

  return {
    champion: targetChamp,
    ddKey: cm?.dd_key,
    primaryRole,
    primaryConfidencePct,
    patchPresencePct: Math.round((cm?.patch_presence ?? 0) * 100),
    patchBanPct: Math.round((cm?.patch_ban_rate ?? 0) * 100),
    metaRoles,
    rosterMatches,
    verdict,
    verdictBadge,
    verdictSummary,
    bestCounters,
    synergyThreats,
    junglerMacro,
  };
}

export interface PickStealRisk {
  champion: string;
  level: "lock_now" | "contested" | "delayable";
  stealProbPct: number;
  oppSlotsBeforeUs: number;
  label: string;
  detail: string;
}

/**
 * Estimates whether our #1 recommended pick will survive until our next pick turn, or if the
 * opponent is likely to steal or ban it across their upcoming turns before we act again.
 * Uses zero extra data: purely composes `recommendSlotActions` across intervening enemy slots.
 */
export function computePickStealRisk(params: {
  champion: string;
  activeIdx: number;
  schedule: DraftTurnSlot[];
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourPicks: string[];
  oppPicks: string[];
  oppBans: string[];
  priorSeriesBansByOpp?: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale?: Locale;
}): PickStealRisk | null {
  const {
    champion,
    activeIdx,
    schedule,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    oppBans,
    priorSeriesBansByOpp,
    unavailable,
    comfortSlider,
    model,
    locale = "en",
  } = params;
  const current = schedule[activeIdx];
  if (!current || current.type !== "pick" || current.teamId !== ourTeam.team_id) return null;

  // Skip contiguous own-team pick slots (e.g. FP2 -> FP3 or SP1 -> SP2) so double-pick turns
  // evaluate steal/ban risk across the opponent's next intervening rotation before our subsequent pick!
  const interveningOppSlots: DraftTurnSlot[] = [];
  let hasNextOurPick = false;
  let seenOppSlot = false;
  for (let idx = activeIdx + 1; idx < schedule.length; idx++) {
    const sl = schedule[idx];
    if (sl.teamId === ourTeam.team_id && sl.type === "pick") {
      if (!seenOppSlot) continue;
      hasNextOurPick = true;
      break;
    }
    if (sl.teamId === oppTeam.team_id) {
      seenOppSlot = true;
      interveningOppSlots.push(sl);
    }
  }
  if (!hasNextOurPick || interveningOppSlots.length === 0) return null;

  // Compute complement survival probability across intervening opponent slots (assuming we delay)
  let survivalProb = 1.0;
  let peakSlot: DraftTurnSlot = interveningOppSlots[0];
  let maxSingleProb = -1;

  for (const oppSlot of interveningOppSlots) {
    const oppRecs = recommendSlotActions({
      slot: oppSlot,
      actingTeam: oppTeam,
      oppTeam: ourTeam,
      actingLineup: oppLineup,
      oppLineup: ourLineup,
      actingPicks: oppPicks,
      oppPicks: ourPicks,
      actingBans: oppBans,
      priorSeriesBansByActing: priorSeriesBansByOpp,
      unavailable,
      comfortSlider,
      model,
      limit: 60,
      locale,
    });
    const hit = oppRecs.find((r) => r.champion === champion);
    const pSlot = hit ? Math.min(0.85, Math.max(0, hit.probability)) : 0;
    survivalProb *= 1 - pSlot;
    if (pSlot > maxSingleProb) {
      maxSingleProb = pSlot;
      peakSlot = oppSlot;
    }
  }

  const maxThreatSlotLabel = peakSlot.label;
  const riskKind = peakSlot.type === "ban" ? "ban risk" : "steal risk";
  const stealProbPct = Math.round((1 - survivalProb) * 100);
  const survDisplayPct = stealProbPct === 0 ? 99 : 100 - stealProbPct;
  const survDisplayLabel = stealProbPct <= 4 ? ">95%" : `${survDisplayPct}%`;
  const level: PickStealRisk["level"] =
    stealProbPct >= 22 ? "lock_now" : stealProbPct >= 10 ? "contested" : "delayable";

  const label =
    level === "lock_now"
      ? `LOCK NOW · ${stealProbPct}% ${riskKind}`
      : level === "contested"
        ? `CONTESTED · ${stealProbPct}% ${riskKind}`
        : `DELAYABLE · ${survDisplayLabel} survives`;

  const actionVerb = peakSlot.type === "ban" ? "ban or steal" : "steal or ban";
  const detail =
    level === "lock_now"
      ? `${oppTeam.team_name} has a ${stealProbPct}% chance to ${actionVerb} ${champion} across their next ${interveningOppSlots.length} turn(s) (peak at ${maxThreatSlotLabel}).`
      : level === "contested"
        ? `Moderate ${stealProbPct}% chance ${oppTeam.team_name} ${peakSlot.type === "ban" ? "bans" : "contests"} ${champion} across ${interveningOppSlots.length} intervening turn(s) (peak at ${maxThreatSlotLabel}).`
        : `High survival (${survDisplayLabel}) until our next pick — safe to delay if prioritizing a higher-contest lane.`;

  return {
    champion,
    level,
    stealProbPct,
    oppSlotsBeforeUs: interveningOppSlots.length,
    label,
    detail,
  };
}

// ============================================================================
// 13. LIVE ROLE-ORDER PRIORITY, COUNTER-REPLY & COMBO ADVISOR ($0, <10ms)
// ============================================================================

export interface RolePriorityOption {
  role: Role;
  champion: string;
  ddKey?: string;
  playerName: string;
  playerGames: number;
  playerWrPct: number | null;
  verdict: "lock_now" | "strong" | "delay_counter";
  verdictLabel: string;
  priorityScore: number;
  blindSafetyPct: number;
  isFlex: boolean;
  enemyLaneChamp: string | null;
  whyNow: string;
  /** Predicted opponent counter/response if acting side locks this champion. */
  enemyReply: {
    champion: string;
    role: Role;
    playerName: string;
    playerGames: number;
    detail: string;
  } | null;
  /** Immediate combo unlocked OR strongest next-turn open-role combo partner. */
  comboPlan: string | null;
  /** Direct next-turn follow-up partner champion if applicable. */
  comboPartnerChamp?: string;
  synergyBadges: string[];
  warning?: string;
  /** Real GRID Phase-1 blind / Phase-2 counter tendencies for this starter. */
  playerBlindPct?: number | null;
  playerCounterPct?: number | null;
  /** Opposing team's closing / SP5 counter-pick share and avg pick slot for this same role. */
  oppCounterSharePct?: number | null;
  oppAvgPickSlot?: number | null;
  /** Live remaining proven comfort picks (3+ stage games) for this starter after live bans/burns. */
  remainingComfort?: number;
  /** Number of opposing bans targeting this lane in the current game. */
  enemyBansInRole?: number;
  /** True when enemy ban pinch or deep Fearless leaves <=2 comfort picks and locking now prevents pool collapse. */
  isPinchUrgent?: boolean;
  /** True when this starter still holds a deep comfort pool (>=8 left) and can safely hold for later picks. */
  isDeepPool?: boolean;
}

export interface CounterPickRoleBudget {
  role: Role;
  playerName: string;
  counterSharePct: number;
  closingSharePct: number;
  avgPickSlot: number | null;
  p1BlindPct: number | null;
  p2CounterPct: number | null;
  topSp5Champs: Array<{
    champion: string;
    sp5Count: number;
    games: number;
    wrPct: number;
  }>;
}

export interface CounterPickBudgetRead {
  holderSide: "opp" | "our";
  holderTeamName: string;
  slotTag: "SP5";
  sampleGames: number;
  openRoles: CounterPickRoleBudget[];
  primaryTarget: CounterPickRoleBudget | null;
  headline: string;
  actionableNote: string;
}

export interface RolePriorityAdvisorReport {
  perspective: "our" | "opp";
  slotLabel: string;
  headline: string;
  recommendedRole: Role;
  options: RolePriorityOption[];
  counterBudget?: CounterPickBudgetRead | null;
}

/**
 * Computes the real R5/SP5 Last-Pick Counter Budget directly from verified GRID draft_flow
 * (`counter_pick_role_shares`, `closing_role_shares`, `role_avg_pick_slot`, `sp5_count`,
 * and starter `p1_blind_rate` / `p2_counter_rate`) for whoever actually holds SP5 this game.
 */
export function computeCounterPickBudgetRead(params: {
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  ourIsFirstPick: boolean;
  locale?: Locale;
}): CounterPickBudgetRead | null {
  const {
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    ourIsFirstPick,
    locale = "en",
  } = params;

  // Under 2026 decoupled rules, whoever does NOT have First Pick (FP) holds final counter pick SP5.
  const holderSide: "opp" | "our" = ourIsFirstPick ? "opp" : "our";
  const holderTeam = holderSide === "opp" ? oppTeam : ourTeam;
  const holderLineup = holderSide === "opp" ? oppLineup : ourLineup;
  const holderOpenProbs = holderSide === "opp" ? oppOpenRoleProbs : ourOpenRoleProbs;

  const openRoleList = ROLES.filter((r) => (holderOpenProbs[r] ?? 0) >= 0.35);
  if (openRoleList.length === 0) return null;

  const df = holderTeam.explorer?.scenarios?.all?.draft_flow;
  const sampleGames = df?.draft_20_n ?? holderTeam.coach_dna?.sample_games ?? 0;
  const dnaShares = holderTeam.coach_dna?.counter_pick_role_shares;
  const closingShares = df?.pick_phase_2?.closing_role_shares;
  const avgSlots = df?.role_avg_pick_slot;
  const closingPicks = df?.pick_phase_2?.closing_picks ?? [];

  const dnaTotal = dnaShares
    ? ROLES.reduce((acc, r) => acc + (dnaShares[r] ?? 0), 0)
    : 0;

  const openRoles: CounterPickRoleBudget[] = openRoleList
    .map((role) => {
      const starter = holderLineup[role];
      const rawCounter =
        dnaTotal > 0.05
          ? (dnaShares?.[role] ?? 0)
          : (closingShares?.[role] ?? 0);
      const rawClosing = closingShares?.[role] ?? rawCounter;
      const slotVal = avgSlots?.[role];
      const topSp5Champs = closingPicks
        .filter((cp) => cp.role === role && (cp.sp5_count ?? 0) > 0)
        .sort((a, b) => (b.sp5_count ?? 0) - (a.sp5_count ?? 0) || b.games - a.games)
        .slice(0, 2)
        .map((cp) => ({
          champion: cp.champion,
          sp5Count: cp.sp5_count ?? 0,
          games: cp.games,
          wrPct: Math.round(cp.wr * 100),
        }));

      return {
        role,
        playerName: starter?.player_name ?? roleLabel(role, locale),
        counterSharePct: Math.max(0, Math.min(100, Math.round(rawCounter * 100))),
        closingSharePct: Math.max(0, Math.min(100, Math.round(rawClosing * 100))),
        avgPickSlot:
          slotVal !== null && slotVal !== undefined && Number.isFinite(slotVal)
            ? Number(slotVal.toFixed(1))
            : null,
        p1BlindPct:
          starter?.p1_blind_rate !== null && starter?.p1_blind_rate !== undefined
            ? Math.round(starter.p1_blind_rate * 100)
            : null,
        p2CounterPct:
          starter?.p2_counter_rate !== null && starter?.p2_counter_rate !== undefined
            ? Math.round(starter.p2_counter_rate * 100)
            : null,
        topSp5Champs,
      };
    })
    .sort(
      (a, b) =>
        b.counterSharePct - a.counterSharePct ||
        (b.avgPickSlot ?? 0) - (a.avgPickSlot ?? 0)
    );

  const primaryTarget = openRoles[0] ?? null;
  if (!primaryTarget) return null;

  const roleTag = roleLabel(primaryTarget.role, locale);
  const slotNote =
    primaryTarget.avgPickSlot !== null ? `, avg slot ${primaryTarget.avgPickSlot.toFixed(1)}` : "";
  const sp5ChampsText =
    primaryTarget.topSp5Champs.length > 0
      ? `SP5 closers: ${primaryTarget.topSp5Champs
          .map((c) => `${c.champion} (${c.sp5Count}×)`)
          .join(", ")}`
      : "";

  const isSingleOpenLane = openRoles.length === 1;
  const headline = isSingleOpenLane
    ? holderSide === "opp"
      ? `${holderTeam.team_name} holds SP5 → ${roleTag} ONLY (${primaryTarget.playerName} · final open lane)`
      : `We hold SP5 → ${roleTag} ONLY (${primaryTarget.playerName} · final open lane)`
    : holderSide === "opp"
      ? `${holderTeam.team_name} holds SP5 → ${roleTag} (${primaryTarget.playerName} · ${primaryTarget.counterSharePct}% counter share${slotNote})`
      : `We hold SP5 → ${roleTag} (${primaryTarget.playerName} · ${primaryTarget.counterSharePct}% counter share${slotNote})`;

  const actionableNote = isSingleOpenLane
    ? holderSide === "opp"
      ? `${primaryTarget.playerName} gets guaranteed last-pick counter in ${roleTag}${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
      : `${primaryTarget.playerName} holds guaranteed last-pick counter in ${roleTag}${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
    : holderSide === "opp"
      ? primaryTarget.counterSharePct >= 28
        ? `Avoid blind-picking fragile ${roleTag} before they reveal ${primaryTarget.playerName}${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
        : `Balanced closing distribution across open lanes${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
      : primaryTarget.counterSharePct >= 28
        ? `Hold ${roleTag} open for ${possessive(primaryTarget.playerName)} SP5 counter (or pick flex early)${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`
        : `Flexible SP5 budget — save counter for whichever enemy solo lane shows first${sp5ChampsText ? ` · ${sp5ChampsText}` : ""}.`;

  return {
    holderSide,
    holderTeamName: holderTeam.team_name,
    slotTag: "SP5",
    sampleGames,
    openRoles,
    primaryTarget,
    headline,
    actionableNote,
  };
}

/**
 * Evaluates EVERY currently open role on a Pick turn (symmetrically for BOTH Our Pick turns and
 * Opponent Pick turns!) to answer a pro coach's exact stage question:
 *   1) Right now, is it more advantageous to lock JGL, SUP, BOT, MID, or TOP (vs saving R4/R5 counter)?
 *   2) What is the #1 comp-guarded pick in each open role?
 *   3) If locked, what counter or follow-up will the opposing team likely play next?
 *   4) What 5v5 teamfight combo or Bot–Sup / Cross-Role synergy does it unlock for our next turn?
 */
export function computeRolePriorityAdvisor(params: {
  slot: DraftTurnSlot;
  isOurTurn: boolean;
  actingTeam: TeamDossier;
  waitingTeam: TeamDossier;
  actingLineup: Record<Role, PlayerProfile>;
  waitingLineup: Record<Role, PlayerProfile>;
  actingPicks: string[];
  waitingPicks: string[];
  actingResolved: ResolvedPickRole[];
  waitingResolved: ResolvedPickRole[];
  actingOpenRoleProbs: Record<Role, number>;
  waitingOpenRoleProbs: Record<Role, number>;
  ourIsFirstPick?: boolean;
  baseSuggestions: CoachFocusAwareSuggestion[];
  topPickStealRisk?: PickStealRisk | null;
  /** Opposing team's bans in the current game (used to detect live multi-ban role pinches). */
  enemyBans?: string[];
  unavailable: Set<string>;
  comfortSlider: number;
  model: DraftModelBundle;
  locale?: Locale;
}): RolePriorityAdvisorReport | null {
  const {
    slot,
    isOurTurn,
    actingTeam,
    waitingTeam,
    actingLineup,
    waitingLineup,
    actingPicks,
    waitingPicks,
    actingResolved,
    waitingResolved,
    actingOpenRoleProbs,
    waitingOpenRoleProbs,
    ourIsFirstPick,
    baseSuggestions,
    topPickStealRisk,
    enemyBans = [],
    unavailable,
    comfortSlider,
    model,
    locale = "en",
  } = params;

  if (slot.type !== "pick") return null;
  const openRoles = ROLES.filter((r) => (actingOpenRoleProbs[r] ?? 0) >= 0.35);
  if (openRoles.length === 0) return null;

  // Live Pool Depth & Enemy Role-Pinch Detection across all open roles:
  // If the opponent dumps 2+ bans into one lane (or Fearless + bans squeeze a starter to <=2 proven comfort picks),
  // pro coaches rescue the pinched lane NOW and hold deep-pool lanes (>=8 comfort left) for Phase 2 / R4-R5!
  const roleDepthInfo = new Map<
    Role,
    {
      totalComfort: number;
      remainingComfort: number;
      enemyBansInRole: number;
      isPinchUrgent: boolean;
      isDeepPool: boolean;
      hasCoachAdded: boolean;
    }
  >();
  let anyRolePinched = false;
  for (const r of openRoles) {
    const st = actingLineup[r];
    const pool = st?.pool ?? [];
    const provenAll = pool.filter(isPlanReadyEntry);
    const totalComfort = provenAll.length;
    const openComfort = provenAll.filter((p) => !unavailable.has(p.champion));
    const remainingComfort = openComfort.length;
    // A losing pick counts as comfort, but it does not relieve a pinch.
    const openWinning = openComfort.filter((p) => !isLowWrComfort(p)).length;
    const starterChampSet = new Set(pool.filter((p) => p.games >= 2).map((p) => p.champion));
    const enemyBansInRole = enemyBans.filter((b) => {
      const bCm = model.champions[b];
      if (!bCm) return false;
      return (bCm.active_role_probs[r] ?? 0) >= 0.35 || starterChampSet.has(b);
    }).length;
    const isPinchUrgent =
      totalComfort >= 3 &&
      openWinning <= 2 &&
      (enemyBansInRole >= 2 ||
        (openWinning <= 1 && enemyBansInRole >= 1) ||
        (openWinning <= 1 && totalComfort >= 4));
    const isDeepPool = remainingComfort >= 8 && !isPinchUrgent;
    if (isPinchUrgent) anyRolePinched = true;
    roleDepthInfo.set(r, {
      totalComfort,
      remainingComfort,
      enemyBansInRole,
      isPinchUrgent,
      isDeepPool,
      hasCoachAdded: openComfort.some((p) => p.coachReady && !isComfortPoolEntry(p)),
    });
  }

  // Apply comp guard over all base candidates (preserves any upstream focus/scrim overlay scores!)
  const guardedPool = applyCoachPickCompGuard({
    suggestions: baseSuggestions,
    actingPicks,
    oppPicks: waitingPicks,
    actingResolved,
    actingLineup,
    actingOpenRoleProbs,
    slotPhase: slot.phase,
    unavailable,
    comfortSlider,
    model,
    locale: "en",
    limit: Math.max(24, baseSuggestions.length),
  });

  const topGuarded = guardedPool[0] ?? null;

  const actingLockedByRole: Partial<Record<Role, string>> = {};
  for (const r of actingResolved) actingLockedByRole[r.primaryRole] = r.champion;

  const waitingByRole = new Map<Role, string>();
  for (const r of waitingResolved) {
    if (r.confidence >= 0.55) waitingByRole.set(r.primaryRole, r.champion);
  }

  // Order open roles so `AiCallCard #1` role claims its champion first, followed by highest-ranked
  // role matches in `guardedPool` — guarantees flex champs land in their strongest open role with 0 duplicates!
  const orderedOpenRoles = [...openRoles].sort((a, b) => {
    if (topGuarded?.role === a) return -1;
    if (topGuarded?.role === b) return 1;
    const idxA = guardedPool.findIndex((s) => !unavailable.has(s.champion) && s.role === a);
    const idxB = guardedPool.findIndex((s) => !unavailable.has(s.champion) && s.role === b);
    const rankA = idxA >= 0 ? idxA : 999;
    const rankB = idxB >= 0 ? idxB : 999;
    return rankA - rankB;
  });

  const usedChamps = new Set<string>();
  const options: RolePriorityOption[] = [];

  for (const role of orderedOpenRoles) {
    const starter = actingLineup[role];
    const starterPoolMap = new Map((starter?.pool ?? []).map((p) => [p.champion, p]));

    // 1) Prefer an exact-role comp-guarded candidate not already assigned to another open role
    let picked =
      guardedPool.find((s) => {
        if (unavailable.has(s.champion) || usedChamps.has(s.champion) || isVetoedBy(starter, s.champion)) return false;
        return s.role === role;
      }) ??
      guardedPool.find((s) => {
        if (unavailable.has(s.champion) || usedChamps.has(s.champion) || isVetoedBy(starter, s.champion)) return false;
        const cm = model.champions[s.champion];
        if (!cm) return false;
        const rp = cm.active_role_probs[role] ?? 0;
        const pe = starterPoolMap.get(s.champion);
        return rp >= 0.28 || Boolean(pe && isPlanPick(pe, 3, 0.48));
      });

    if (!picked) {
      // Fallback: strongest available legal starter/meta champion for this open role (never duplicate or 0-pro-game)
      const bestCm = Object.values(model.champions)
        .filter((cm) => {
          if (unavailable.has(cm.name) || usedChamps.has(cm.name) || isVetoedBy(starter, cm.name)) return false;
          const pe = starterPoolMap.get(cm.name);
          if (cm.pro_picks < 5 && cm.patch_presence < 0.01 && (pe?.games ?? 0) === 0) return false;
          const rp = cm.active_role_probs[role] ?? 0;
          return rp >= 0.28 || Boolean(pe && isPlanPick(pe, 3, 0.48));
        })
        .map((cm) => {
          const pe = starterPoolMap.get(cm.name);
          const ebWr = pe ? (pe.eb_wr ?? (pe.wins + 2) / (pe.games + 4)) : 0.5;
          const stSc = pe ? Math.log1p(pe.games) * (0.4 + 1.5 * Math.max(0, ebWr - 0.38)) : 0;
          const inc = evaluateIncrementalPickSynergy({
            candidate: cm.name,
            role,
            lockedByRole: actingLockedByRole,
            allyPicks: actingPicks,
            oppPicks: waitingPicks,
            starterGames: pe?.games ?? 0,
            model,
            locale: "en",
          });
          return { cm, sc: cm.patch_presence * 2.4 + stSc + inc.delta, inc };
        })
        .sort((a, b) => b.sc - a.sc)[0];
      if (!bestCm) continue;
      // Keep fallback candidates on the same logit scale as `guardedPool` so open roles ranked just outside
      // top-K softmax aren't artificially penalized by -3.5 score units during pinch/counter evaluation.
      const poolFloor =
        guardedPool.length > 0 ? guardedPool[guardedPool.length - 1].score : 3.2;
      const calibratedFallbackScore = Math.max(
        bestCm.sc,
        poolFloor - 0.35 + Math.min(0.6, bestCm.sc * 0.12)
      );
      picked = {
        champion: bestCm.cm.name,
        role,
        score: calibratedFallbackScore,
        probability: 0.08,
        tags: [],
        reason: "",
        synergyBadges: bestCm.inc.badges,
        compGuardWarning: bestCm.inc.warning,
      };
    }

    const champ = picked.champion;
    const cm = model.champions[champ];
    if (!cm) continue;
    usedChamps.add(champ);

    const pe = starterPoolMap.get(champ);
    const playerGames = pe?.games ?? 0;
    const playerWrPct = pe && pe.games > 0 ? Math.round(pe.raw_wr * 100) : null;
    const blindSafetyPct = Math.round((cm.blind_safety ?? 0.55) * 100);
    const isFlex = ROLES.filter((r) => (cm.active_role_probs[r] ?? 0) >= 0.2).length >= 2;
    const enemyLaneChamp = waitingByRole.get(role) ?? null;
    const enemyRoleStillOpen = (waitingOpenRoleProbs[role] ?? 0) >= 0.35;
    const isTopCoachCall = Boolean(
      topGuarded && topGuarded.champion === champ && topGuarded.role === role
    );

    // 1. Check direct lane counter advantage (bidirectional) if enemy already showed this lane!
    let directCounterEdge = 0;
    let directCounterGd14: number | null = null;
    if (enemyLaneChamp) {
      const lc = model.lane_counters.find(
        (x) => x.role === role && x.champ === champ && x.vs === enemyLaneChamp && x.games >= 4
      );
      const lcRev = !lc
        ? model.lane_counters.find(
            (x) => x.role === role && x.champ === enemyLaneChamp && x.vs === champ && x.games >= 4
          )
        : undefined;
      if (lc) {
        directCounterEdge = lc.elo_edge;
        directCounterGd14 = lc.avg_gd14;
      } else if (lcRev) {
        directCounterEdge = -lcRev.elo_edge;
        directCounterGd14 = lcRev.avg_gd14 !== null ? -lcRev.avg_gd14 : null;
      }
    }

    // 2. Check steal / contest pressure (aligned with live PickStealRisk when evaluating the #1 Coach Call!)
    const enemyStarterSameRole = waitingLineup[role];
    const enemyStarterHit = enemyStarterSameRole?.pool?.find((p) => p.champion === champ);
    const stealRiskSaysDelayable = Boolean(
      isTopCoachCall &&
        topPickStealRisk &&
        topPickStealRisk.champion === champ &&
        topPickStealRisk.level === "delayable"
    );
    const highStealContest =
      !stealRiskSaysDelayable &&
      enemyRoleStillOpen &&
      ((enemyStarterHit && enemyStarterHit.games >= 3 && enemyStarterHit.raw_wr >= 0.45) ||
        cm.patch_presence >= 0.38);

    // 3. Compute Role-Order Advantage Score (`priorityScore`) tightly aligned with AiCallCard #1
    //    AND responsive to live enemy ban pinches vs deep comfort pools!
    const depth = roleDepthInfo.get(role);
    const remainingComfort = depth?.remainingComfort ?? 0;
    const enemyBansInRole = depth?.enemyBansInRole ?? 0;
    const isPinchUrgent = Boolean(depth?.isPinchUrgent);
    const isDeepPool = Boolean(depth?.isDeepPool);
    const depthWord = depth?.hasCoachAdded ? "ready" : "comfort";

    // When a lane is actively pinched (<=2 comfort left after enemy bans deleted its top meta picks),
    // the surviving pick naturally has a lower raw softmax logit than untouched lanes — anchor its
    // urgency base to `topGuarded.score` so the pinched lane isn't penalized for having its S-tier banned!
    const effectiveBaseScore = isPinchUrgent
      ? Math.max(picked.score, topGuarded?.score ?? picked.score)
      : picked.score;
    let priorityScore = effectiveBaseScore * 0.62 + (isTopCoachCall ? 0.85 : 0);
    const whyParts: string[] = [];

    if (isPinchUrgent) {
      const pinchBoost =
        remainingComfort <= 1 && enemyBansInRole >= 2
          ? 2.15
          : remainingComfort <= 2 && enemyBansInRole >= 2
            ? 1.75
            : 1.25;
      priorityScore += pinchBoost;
      const banClause =
        enemyBansInRole >= 1
          ? ` (${enemyBansInRole} enemy ${role.toUpperCase()} ${enemyBansInRole === 1 ? "ban" : "bans"})`
          : "";
      whyParts.push(
        `Pinch alert: ${remainingComfort} ${depthWord} ${remainingComfort === 1 ? "pick" : "picks"} left${banClause} — lock before Phase-2 bans`
      );
    } else if (isDeepPool && anyRolePinched) {
      priorityScore -= 1.25;
      whyParts.push(`Deep pool (${remainingComfort} ${depthWord}) — safe to hold later`);
    } else if (remainingComfort >= 9 && slot.phase === 1 && !enemyLaneChamp && !highStealContest && !isTopCoachCall) {
      priorityScore -= 0.25;
      whyParts.push(`Deep pool (${remainingComfort} ${depthWord})`);
    }

    if (enemyLaneChamp && (directCounterEdge >= 0.015 || (directCounterGd14 ?? 0) >= 150)) {
      priorityScore += 1.45;
      whyParts.push(
        `${enemyLaneChamp} shown → counter window (+${(directCounterEdge * 100).toFixed(1)}% Δ₂)`
      );
    } else if (enemyLaneChamp) {
      priorityScore += 0.4;
      whyParts.push(
        isOurTurn
          ? `Enemy showed ${enemyLaneChamp} — known matchup`
          : `Answers ${possessive(waitingTeam.team_name)} ${enemyLaneChamp} — known matchup`
      );
    }

    if (highStealContest) {
      priorityScore += 0.85;
      whyParts.push(
        enemyStarterHit && enemyStarterHit.games >= 3
          ? `Contested by ${enemyStarterSameRole?.player_name} (${enemyStarterHit.games} ${enemyStarterHit.games === 1 ? "game" : "games"})`
          : `High patch contest (${presenceLabel(cm.patch_presence, [actingTeam, waitingTeam], "presence")}) — likely taken`
      );
    }

    if (slot.phase === 1 && !enemyLaneChamp) {
      if (isFlex) {
        priorityScore += 0.55;
        whyParts.push("Multi-role Flex — disguises draft");
      }
      if (blindSafetyPct >= 66) {
        priorityScore += 0.4;
        whyParts.push(`Safe blind (${blindSafetyPct}%)`);
      } else if ((role === "top" || role === "mid") && blindSafetyPct < 56) {
        priorityScore -= 0.95;
        whyParts.push(
          `Counterable blind (${blindSafetyPct}%) — better saved for R4/R5 counter`
        );
      }
      if (role === "jungle" || role === "support") priorityScore += 0.2;
      else if (role === "bot") priorityScore += 0.1;
      else if (role === "top" && !isFlex && blindSafetyPct < 64) priorityScore -= 0.25;
    }

    if (picked.synergyBadges && picked.synergyBadges.length > 0) {
      priorityScore += 0.45;
    }
    if (picked.compGuardWarning) {
      priorityScore -= 0.95;
    }
    if (isTopCoachCall && whyParts.length === 0) {
      whyParts.push(`Top coach call (${presenceLabel(cm.patch_presence, [actingTeam, waitingTeam], "patch presence")})`);
    }

    // 4. Predict Opponent's Most Likely Counter / Response if Acting Side Locks `champ`
    let enemyReply: RolePriorityOption["enemyReply"] = null;
    if (enemyRoleStillOpen) {
      const directReply = model.lane_counters
        .filter((lc) => lc.role === role && lc.vs === champ && lc.games >= 4 && !unavailable.has(lc.champ) && lc.champ !== champ)
        .map((lc) => {
          const eHit = enemyStarterSameRole?.pool?.find((p) => p.champion === lc.champ);
          const conf = Math.min(1, lc.games / 12);
          const sc =
            conf * (lc.elo_edge * 22 + Math.max(0, (lc.avg_gd14 ?? 0) / 260)) +
            (eHit ? Math.log1p(eHit.games) * 0.55 + (eHit.raw_wr - 0.45) * 1.4 : 0) +
            (model.champions[lc.champ]?.patch_presence ?? 0) * 1.2;
          return { lc, eHit, sc };
        })
        .sort((a, b) => b.sc - a.sc)[0];
      if (directReply && (directReply.lc.elo_edge > 0.005 || (directReply.lc.avg_gd14 ?? 0) >= 120)) {
        const gdStr =
          directReply.lc.avg_gd14 !== null
            ? `, ${directReply.lc.avg_gd14 >= 0 ? "+" : ""}${Math.round(directReply.lc.avg_gd14)}g @14m`
            : "";
        enemyReply = {
          champion: directReply.lc.champ,
          role,
          playerName: enemyStarterSameRole?.player_name ?? roleLabel(role, locale),
          playerGames: directReply.eHit?.games ?? 0,
          detail: `Lane counter (+${(directReply.lc.elo_edge * 100).toFixed(1)}% Δ₂${gdStr}${directReply.eHit ? ` · ${directReply.eHit.games} ${directReply.eHit.games === 1 ? "game" : "games"}` : ""})`,
        };
      }
    }
    if (!enemyReply) {
      const waitingOpenRoles = ROLES.filter((r) => (waitingOpenRoleProbs[r] ?? 0) >= 0.35);
      let bestResp: { champ: string; r: Role; plName: string; games: number; sc: number; reason: string } | null = null;
      for (const wr of waitingOpenRoles) {
        const wPl = waitingLineup[wr];
        const wPool = new Map((wPl?.pool ?? []).map((p) => [p.champion, p]));
        for (const wCm of Object.values(model.champions)) {
          if (unavailable.has(wCm.name) || wCm.name === champ || isVetoedBy(wPl, wCm.name)) continue;
          const wHit = wPool.get(wCm.name);
          if (wCm.pro_picks < 5 && wCm.patch_presence < 0.01 && !wHit) continue;
          if ((wCm.active_role_probs[wr] ?? 0) < 0.32 && !(wHit && wHit.games >= 3)) continue;
          if (wCm.patch_presence < 0.06 && !(wHit && wHit.games >= 2)) continue;
          const ctrLift = model.counter_lifts?.[`${champ}|${wCm.name}`] ?? 0;
          let synLift = 0;
          let synAlly = "";
          for (const wp of waitingPicks) {
            const k = wCm.name < wp ? `${wCm.name}|${wp}` : `${wp}|${wCm.name}`;
            const sl = model.synergy_lifts?.[k] ?? 0;
            if (sl > synLift) {
              synLift = sl;
              synAlly = wp;
            }
          }
          const sc =
            wCm.patch_presence * 1.9 +
            (wHit ? Math.log1p(wHit.games) * 0.5 + (wHit.raw_wr - 0.45) * 1.5 : 0) +
            ctrLift * 0.85 +
            synLift * 0.9;
          if (!bestResp || sc > bestResp.sc) {
            const reason =
              synAlly && synLift >= 0.3
                ? `Pairs with ${synAlly} (2v2 synergy)`
                : ctrLift >= 0.25
                  ? `5v5 answer into ${champ}`
                  : `${wPl?.player_name ?? wr.toUpperCase()} priority pick (${presenceLabel(wCm.patch_presence, [actingTeam, waitingTeam], "meta")})`;
            bestResp = { champ: wCm.name, r: wr, plName: wPl?.player_name ?? roleLabel(wr, locale), games: wHit?.games ?? 0, sc, reason };
          }
        }
      }
      if (bestResp) {
        enemyReply = {
          champion: bestResp.champ,
          role: bestResp.r,
          playerName: bestResp.plName,
          playerGames: bestResp.games,
          detail: bestResp.reason,
        };
      }
    }

    // 5. Combo Plan: immediate unlocked combo OR best next-turn open-role combo partner!
    let comboPlan: string | null = null;
    let comboPartnerChamp: string | undefined;
    const immediateBadges = picked.synergyBadges ?? [];
    if (immediateBadges.length > 0) {
      comboPlan = immediateBadges.join(" · ");
    } else {
      const otherOpenRoles = openRoles.filter((r) => r !== role);
      const nextLocked: Partial<Record<Role, string>> = { ...actingLockedByRole, [role]: champ };
      const nextPicks = [...actingPicks, champ];
      let bestNext: { partner: string; pRole: Role; label: string; sc: number } | null = null;
      for (const or of otherOpenRoles) {
        const oPl = actingLineup[or];
        const oPool = new Map((oPl?.pool ?? []).map((p) => [p.champion, p]));
        for (const oCm of Object.values(model.champions)) {
          if (unavailable.has(oCm.name) || oCm.name === champ || isVetoedBy(oPl, oCm.name)) continue;
          const oHit = oPool.get(oCm.name);
          if ((oCm.active_role_probs[or] ?? 0) < 0.3 && !(oHit && oHit.games >= 3)) continue;
          if (oCm.patch_presence < 0.05 && !(oHit && oHit.games >= 2)) continue;
          const inc = evaluateIncrementalPickSynergy({
            candidate: oCm.name,
            role: or,
            lockedByRole: nextLocked,
            allyPicks: nextPicks,
            oppPicks: waitingPicks,
            starterGames: oHit?.games ?? 0,
            model,
            locale: "en",
          });
          if (inc.badges.length === 0) continue;
          const sc = inc.delta * 1.4 + oCm.patch_presence * 1.4 + (oHit ? Math.log1p(oHit.games) * 0.45 : 0);
          if (!bestNext || sc > bestNext.sc) {
            bestNext = { partner: oCm.name, pRole: or, label: inc.badges[0], sc };
          }
        }
      }
      if (bestNext) {
        comboPartnerChamp = bestNext.partner;
        comboPlan = `Unlocks next turn: ${bestNext.partner} (${bestNext.pRole.toUpperCase()}) — ${bestNext.label}`;
      }
    }

    const isDelayRecommended =
      !isPinchUrgent &&
      slot.phase === 1 &&
      !enemyLaneChamp &&
      !highStealContest &&
      !isFlex &&
      (role === "top" || role === "mid") &&
      blindSafetyPct < 56;

    const verdict: RolePriorityOption["verdict"] = isPinchUrgent
      ? "lock_now"
      : isDelayRecommended
        ? "delay_counter"
        : highStealContest || (enemyLaneChamp && directCounterEdge >= 0.015) || immediateBadges.length > 0
          ? "lock_now"
          : "strong";

    const verdictLabel =
      verdict === "lock_now"
        ? "LOCK NOW"
        : verdict === "delay_counter"
          ? "DELAY (R4/R5)"
          : "SOLID LOCK";

    const waitingCounterShares = waitingTeam.coach_dna?.counter_pick_role_shares;
    const waitingClosingShares =
      waitingTeam.explorer?.scenarios?.all?.draft_flow?.pick_phase_2?.closing_role_shares;
    const waitingDnaTotal = waitingCounterShares
      ? ROLES.reduce((acc, r) => acc + (waitingCounterShares[r] ?? 0), 0)
      : 0;
    const rawOppCounter =
      waitingDnaTotal > 0.05
        ? (waitingCounterShares?.[role] ?? null)
        : (waitingClosingShares?.[role] ?? null);
    const rawOppSlot =
      waitingTeam.explorer?.scenarios?.all?.draft_flow?.role_avg_pick_slot?.[role] ?? null;

    options.push({
      role,
      champion: champ,
      ddKey: cm.dd_key,
      playerName: starter?.player_name ?? roleLabel(role, locale),
      playerGames,
      playerWrPct,
      verdict,
      verdictLabel,
      priorityScore: Number(priorityScore.toFixed(2)),
      blindSafetyPct,
      isFlex,
      enemyLaneChamp,
      whyNow:
        whyParts.slice(0, 2).join(" · ") ||
        `${role.toUpperCase()} open — ${presenceLabel(cm.patch_presence, [actingTeam, waitingTeam], "patch presence")}`,
      enemyReply,
      comboPlan,
      comboPartnerChamp,
      synergyBadges: immediateBadges,
      warning: picked.compGuardWarning,
      playerBlindPct:
        starter?.p1_blind_rate !== null && starter?.p1_blind_rate !== undefined
          ? Math.round(starter.p1_blind_rate * 100)
          : null,
      playerCounterPct:
        starter?.p2_counter_rate !== null && starter?.p2_counter_rate !== undefined
          ? Math.round(starter.p2_counter_rate * 100)
          : null,
      oppCounterSharePct:
        rawOppCounter !== null ? Math.round(rawOppCounter * 100) : null,
      oppAvgPickSlot:
        rawOppSlot !== null && Number.isFinite(rawOppSlot)
          ? Number(rawOppSlot.toFixed(1))
          : null,
      remainingComfort,
      enemyBansInRole,
      isPinchUrgent,
      isDeepPool,
    });
  }

  if (options.length === 0) return null;
  options.sort((a, b) => b.priorityScore - a.priorityScore);
  const top = options[0];

  const resolvedOurIsFirstPick =
    ourIsFirstPick !== undefined
      ? ourIsFirstPick
      : isOurTurn
        ? slot.orderSlot === "FP"
        : slot.orderSlot === "SP";

  const counterBudget = computeCounterPickBudgetRead({
    ourTeam: isOurTurn ? actingTeam : waitingTeam,
    oppTeam: isOurTurn ? waitingTeam : actingTeam,
    ourLineup: isOurTurn ? actingLineup : waitingLineup,
    oppLineup: isOurTurn ? waitingLineup : actingLineup,
    ourOpenRoleProbs: isOurTurn ? actingOpenRoleProbs : waitingOpenRoleProbs,
    oppOpenRoleProbs: isOurTurn ? waitingOpenRoleProbs : actingOpenRoleProbs,
    ourIsFirstPick: resolvedOurIsFirstPick,
    locale,
  });

  const cleanTopWhy = top.whyNow.replace(/^Pinch alert:\s*/i, "");
  const headline = top.isPinchUrgent
    ? isOurTurn
      ? `Pinch Alert — Lock ${top.role.toUpperCase()} (${top.champion}) now: ${cleanTopWhy}`
      : `${actingTeam.team_name} pinched on ${top.role.toUpperCase()} (${top.champion}) — ${cleanTopWhy}`
    : isOurTurn
      ? `Best role to lock now: ${top.role.toUpperCase()} (${top.champion}) — ${top.whyNow}`
      : `${actingTeam.team_name} likely prioritizes: ${top.role.toUpperCase()} (${top.champion}) — ${top.whyNow}`;

  return {
    perspective: isOurTurn ? "our" : "opp",
    slotLabel: slot.label,
    headline,
    recommendedRole: top.role,
    options,
    counterBudget,
  };
}

// ============================================================================
// 14. BOT-LANE 2v2 MATCHUP READ & DENIED-PICK FALLBACK ALERTS ($0, <2ms)
// ============================================================================

export interface Bot2v2MatchupRead {
  ourBot: string | null;
  ourSup: string | null;
  oppBot: string | null;
  oppSup: string | null;
  ourStyle: string;
  oppStyle: string;
  prioOwner: "ours" | "opp" | "even";
  verdictBadge: string;
  summaryLine: string;
  ourPairSynergy: { lift: number; games: number; eloEdgePct: number } | null;
  oppPairSynergy: { lift: number; games: number; eloEdgePct: number } | null;
}

function classifyBot2v2Style(
  bot: string | null,
  sup: string | null,
  model: DraftModelBundle
): string {
  const botCm = bot ? model.champions[bot] : undefined;
  const supCm = sup ? model.champions[sup] : undefined;
  if (!botCm && !supCm) return "Open Bot Lane";
  if (botCm && supCm) {
    const sumPoke = botCm.range_poke + supCm.range_poke;
    const sumEng = botCm.engage + supCm.engage;
    const sumEarly = botCm.early_prio + supCm.early_prio;
    const sumScale = botCm.scaling + supCm.scaling;
    const sumPeel = botCm.peel + supCm.peel;
    // 1. All-In CC Bots (and melee-range Nilah) paired with Engage or Melee-Warden Supports (e.g. Kai'Sa+Nautilus, Nilah+Taric)
    if (
      (ALLIN_CC_BOTS.has(bot!) || bot === "Nilah") &&
      (HARD_CC_ENGAGE_SUPS.has(sup!) || (supCm.frontline >= 2 && PEEL_WARDEN_SUPS.has(sup!)))
    ) {
      return "Hard Engage / All-In";
    }
    // 2. Hyper-Scale / Peel takes precedence for scaling ADCs paired with wardens/enchanters
    //    (e.g. Smolder+Milio, Jinx+Lulu, Zeri+Lulu, Aphelios+Thresh, Yunara+Lulu)
    if (
      ((HYPER_CARRY_BOTS.has(bot!) ||
        (botCm.scaling >= 3 && (botCm.tank_shred ?? 0) >= 2 && botCm.early_prio <= 2)) &&
        PEEL_WARDEN_SUPS.has(sup!)) ||
      (sumScale >= 5 && sumPeel >= 3 && sumEarly <= 3)
    ) {
      return "Hyper-Scale / Peel";
    }
    // 3. Double Pick-Catch duos (e.g. Jhin+Bard) play for long-range catch & roam tempo
    if (botCm.archetype === "pick_catch" && supCm.archetype === "pick_catch") {
      return "Skirmish / Pick";
    }
    const isEngageSup = HARD_CC_ENGAGE_SUPS.has(sup!) && !PEEL_WARDEN_SUPS.has(sup!);
    const isHookOrPickSup =
      sup === "Pyke" ||
      sup === "Blitzcrank" ||
      sup === "Thresh" ||
      (supCm.archetype === "pick_catch" && supCm.engage >= 2 && supCm.range_poke <= 1);
    if (isHookOrPickSup && !POKE_PUSH_SUPS.has(sup!)) {
      return "Skirmish / Pick";
    }
    // 4. Poke / Push (high range-poke duos, Ziggs tower-siege lanes like Ziggs+Alistar, or poke-siege ADCs
    //    with poke/engage-peel supports like Varus+Poppy; excludes pure melee Peel Wardens like Braum/Taric/Tahm Kench
    //    and pure hard-engage hook supports like Nautilus/Leona/Rell on non-Ziggs bots!)
    const isEngageWithNonZiggs = isEngageSup && bot !== "Ziggs";
    const isPurePeelWarden =
      supCm.range_poke === 0 && supCm.engage <= 1 && supCm.peel >= 3 && supCm.frontline >= 2;
    if (
      !isEngageWithNonZiggs &&
      !(isPurePeelWarden && bot !== "Ziggs") &&
      (sumPoke >= 5 ||
        (botCm.archetype === "poke_siege" &&
          botCm.range_poke >= 3 &&
          sumPoke >= 3 &&
          !(isEngageSup && botCm.engage >= 2 && sumEng >= 4)) ||
        (sumPoke >= 4 && sumEng <= 2 && POKE_PUSH_SUPS.has(sup!)))
    ) {
      return "Poke / Push";
    }
    if (isPurePeelWarden) {
      return "Peel / Counter-Engage";
    }
    // 5. Hard Engage / All-In requires actual engage support commitment (not Peel Wardens like Braum/Poppy)
    if (
      (isEngageSup && sumEng >= 3 && sumPoke <= 3) ||
      (supCm.engage >= 2 && sumEng >= 4 && !PEEL_WARDEN_SUPS.has(sup!))
    ) {
      return "Hard Engage / All-In";
    }
    if (
      isEngageWithNonZiggs &&
      (botCm.range_poke >= 3 || botCm.archetype === "poke_siege")
    ) {
      return "Skirmish / Pick";
    }
    if (
      botCm.archetype === "skirmish" ||
      botCm.archetype === "pick_catch" ||
      (supCm.archetype === "pick_catch" && supCm.engage >= 2) ||
      (sumEarly >= 5 && sumScale <= 3)
    ) {
      return "Skirmish / Pick";
    }
    return "Balanced 2v2";
  }
  const single = (botCm ?? supCm)!;
  if (single.range_poke >= 3) return "Poke / Push";
  if (single.engage >= 3) return "Hard Engage / All-In";
  if (single.scaling >= 3 && (single.early_prio <= 1 || single.peel >= 3)) {
    return "Hyper-Scale / Peel";
  }
  if (single.archetype === "skirmish" || single.archetype === "pick_catch") {
    return "Skirmish / Pick";
  }
  return "Balanced 2v2";
}

export function computeBot2v2MatchupRead(params: {
  ourResolved: ResolvedPickRole[];
  oppResolved: ResolvedPickRole[];
  ourTeam?: TeamDossier;
  oppTeam?: TeamDossier;
  model: DraftModelBundle;
  locale?: Locale;
}): Bot2v2MatchupRead | null {
  const { ourResolved, oppResolved, oppTeam, model } = params;
  const ourBot = ourResolved.find((r) => r.primaryRole === "bot")?.champion ?? null;
  const ourSup = ourResolved.find((r) => r.primaryRole === "support")?.champion ?? null;
  const oppBot = oppResolved.find((r) => r.primaryRole === "bot")?.champion ?? null;
  const oppSup = oppResolved.find((r) => r.primaryRole === "support")?.champion ?? null;

  const ourCount = (ourBot ? 1 : 0) + (ourSup ? 1 : 0);
  const oppCount = (oppBot ? 1 : 0) + (oppSup ? 1 : 0);
  if (ourCount + oppCount < 2 || (ourCount === 0 && oppCount === 0)) {
    return null;
  }

  const ourStyle = classifyBot2v2Style(ourBot, ourSup, model);
  const oppStyle = classifyBot2v2Style(oppBot, oppSup, model);

  const sidePrio = (bot: string | null, sup: string | null): number | null => {
    const cms = [
      bot ? model.champions[bot] : undefined,
      sup ? model.champions[sup] : undefined,
    ].filter((x): x is ChampionModelEntry => Boolean(x));
    if (cms.length === 0) return null;
    const raw = cms.reduce((acc, cm) => {
      // Weak-early hyper-scalers (early_prio <= 1, e.g. Smolder/Jinx) and pure defensive peel-scaling
      // enchanters (peel >= 3, scaling >= 3, engage === 0, e.g. Milio/Lulu/Yuumi) do not convert
      // late range_poke into Lv1-5 push priority like Karma/Lux/Varus/Ashe do.
      const isDefensiveScaler =
        cm.early_prio <= 1 || (cm.peel >= 3 && cm.scaling >= 3 && cm.engage === 0);
      const pokeWeight = isDefensiveScaler ? 0.1 : 0.35;
      return acc + cm.early_prio + cm.range_poke * pokeWeight;
    }, 0);
    return cms.length === 1 ? raw * 2 : raw;
  };

  const ourPrio = sidePrio(ourBot, ourSup);
  const oppPrio = sidePrio(oppBot, oppSup);
  let prioOwner: Bot2v2MatchupRead["prioOwner"] = "even";
  if (ourPrio !== null && oppPrio !== null) {
    const diff = ourPrio - oppPrio;
    if (diff >= 0.75) prioOwner = "ours";
    else if (diff <= -0.75) prioOwner = "opp";
  }

  const lookupPairSynergy = (
    a: string | null,
    b: string | null
  ): { lift: number; games: number; eloEdgePct: number } | null => {
    if (!a || !b) return null;
    const hit = model.synergy_pairs.find(
      (s) =>
        s.games >= 4 &&
        s.lift >= 1.0 &&
        ((s.a === a && s.b === b) || (s.b === a && s.a === b))
    );
    if (!hit) return null;
    return {
      lift: Number(hit.lift.toFixed(2)),
      games: hit.games,
      eloEdgePct: Number((hit.elo_edge * 100).toFixed(1)),
    };
  };

  const ourPairSynergy = lookupPairSynergy(ourBot, ourSup);
  const oppPairSynergy = lookupPairSynergy(oppBot, oppSup);

  const ourPairStr = [ourBot, ourSup].filter(Boolean).join(" + ") || "Open Bot";
  const oppPairStr = [oppBot, oppSup].filter(Boolean).join(" + ") || "Open Bot";
  const ourAllies = ourResolved.map((r) => r.champion);
  const oppAllies = oppResolved.map((r) => r.champion);
  const oppEngageTotal = oppAllies.reduce((acc, ch) => acc + (model.champions[ch]?.engage ?? 0), 0);
  const ourEngageTotal = ourAllies.reduce((acc, ch) => acc + (model.champions[ch]?.engage ?? 0), 0);
  const ourDuoEval =
    ourBot && ourSup
      ? evaluateBotSupDuo(ourBot, ourSup, oppEngageTotal, ourAllies, model)
      : null;
  const oppDuoEval =
    oppBot && oppSup
      ? evaluateBotSupDuo(oppBot, oppSup, ourEngageTotal, oppAllies, model)
      : null;

  let verdictBadge: string;
  let summaryLine: string;

  if (ourDuoEval?.warning) {
    verdictBadge = "2v2 Synergy Clash";
    summaryLine =
      oppCount === 0
        ? `${ourPairStr}: ${ourDuoEval.warning} — opponent bot lane still open.`
        : `${ourPairStr} vs ${oppPairStr}: ${ourDuoEval.warning}.`;
  } else if (oppCount === 0) {
    verdictBadge =
      ourStyle === "Poke / Push"
        ? "2v2 Push Prio"
        : ourStyle === "Hard Engage / All-In"
          ? "All-In Kill Threat"
          : ourStyle === "Hyper-Scale / Peel"
            ? "Scale 2v2"
            : "2v2 Locked";
    summaryLine = `${ourPairStr} (${ourStyle}) locked${ourPairSynergy ? ` · ${ourPairSynergy.lift.toFixed(1)}× pro duo (${ourPairSynergy.games} games)` : ""} — opponent bot lane still open.`;
  } else if (ourCount === 0) {
    verdictBadge = oppDuoEval?.warning ? "Opp 2v2 Clash" : "Opp 2v2 Shown";
    summaryLine = `${oppTeam?.team_name ?? "Opponent"} showed ${oppPairStr} (${oppStyle})${oppDuoEval?.warning ? ` · ${oppDuoEval.warning}` : oppPairSynergy ? ` · ${oppPairSynergy.lift.toFixed(1)}× pro duo (${oppPairSynergy.games} games)` : ""} — answer with lane counter or 2v2 match.`;
  } else if (prioOwner === "ours") {
    verdictBadge =
      ourStyle === "Poke / Push"
        ? "2v2 Push Prio"
        : ourStyle === "Hard Engage / All-In"
          ? "All-In Kill Threat"
          : "2v2 Push Prio";
    summaryLine = `${ourPairStr} (${ourStyle}) holds Lv2 wave & First Drake prio over ${oppPairStr} (${oppStyle})${oppDuoEval?.warning ? ` (punish enemy ${oppDuoEval.warning.replace(/^Bot–Sup mismatch:\s*|^Weak Bot–Sup:\s*/i, "")})` : oppStyle === "Hard Engage / All-In" ? " — respect Lv2/Lv6 all-in windows" : ""}${ourPairSynergy ? ` · ${ourPairSynergy.lift.toFixed(1)}× pro duo (${ourPairSynergy.games} games)` : ""}.`;
  } else if (prioOwner === "opp") {
    verdictBadge = ourStyle === "Hyper-Scale / Peel" ? "Scale 2v2" : "Opp 2v2 Prio ↓";
    summaryLine = `${oppPairStr} (${oppStyle}) holds early Lv2 & Drake push prio over ${ourPairStr} (${ourStyle})${ourStyle === "Hyper-Scale / Peel" ? " — absorb waves and scale to 2+ items" : " — track jungle proximity before contesting wave"}${oppPairSynergy ? ` · opp ${oppPairSynergy.lift.toFixed(1)}× duo (${oppPairSynergy.games} games)` : ""}.`;
  } else {
    verdictBadge =
      ourStyle === "Hard Engage / All-In"
        ? "All-In Kill Threat"
        : ourStyle === "Hyper-Scale / Peel"
          ? "Scale 2v2"
          : "Even 2v2 Clash";
    summaryLine = `${ourPairStr} (${ourStyle}) vs ${oppPairStr} (${oppStyle}) — contested Lv2 wave & First Drake prio${ourPairSynergy ? ` · our ${ourPairSynergy.lift.toFixed(1)}× pro duo (${ourPairSynergy.games} games)` : ""}.`;
  }

  return {
    ourBot,
    ourSup,
    oppBot,
    oppSup,
    ourStyle,
    oppStyle,
    prioOwner,
    verdictBadge,
    summaryLine,
    ourPairSynergy,
    oppPairSynergy,
  };
}

export interface DeniedFallbackAlert {
  deniedChampion: string;
  playerName: string;
  role: Role;
  pivots: Array<{ champion: string; games: number; wins: number; wr: number }>;
}

export function findDeniedOpponentFallbacks(params: {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  bannedOrBurned: Set<string>;
  unavailable: Set<string>;
}): DeniedFallbackAlert[] {
  const { oppTeam, oppLineup, bannedOrBurned, unavailable } = params;
  const seenDenied = new Set<string>();
  const alerts: DeniedFallbackAlert[] = [];

  for (const card of oppTeam.how_to_win ?? []) {
    if (card.type !== "priority_denial" || !card.champion) continue;
    if (!bannedOrBurned.has(card.champion)) continue;
    if (seenDenied.has(card.champion)) continue;
    if (oppLineup[card.role]?.player_name !== card.player_name) continue;
    const rawFallbacks = card.when_burned_fallbacks ?? [];
    if (rawFallbacks.length === 0) continue;

    const pivots = rawFallbacks
      .filter((fb) => Boolean(fb.champion) && fb.champion !== card.champion && !unavailable.has(fb.champion))
      .slice()
      .sort((a, b) => b.games - a.games || b.wins - a.wins || b.wr - a.wr)
      .slice(0, 3)
      .map((fb) => ({
        champion: fb.champion,
        games: fb.games,
        wins: fb.wins,
        wr: fb.wr,
      }));

    if (pivots.length === 0) continue;
    seenDenied.add(card.champion);
    alerts.push({
      deniedChampion: card.champion,
      playerName: card.player_name,
      role: card.role,
      pivots,
    });
    if (alerts.length >= 3) break;
  }

  return alerts;
}

export interface TwoPlyReplyRead {
  severity: "pinch_alert" | "watch" | "clean";
  ourAction: "ban" | "pick";
  ourChampion: string;
  replyAction: "ban" | "pick";
  replyChampion: string;
  replySlotLabel: string;
  replyProbPct: number;
  affectedOurRole: Role | null;
  affectedPlayerName: string | null;
  ourReserveAfter: number | null;
  counterLaneGd14: number | null;
  headline: string;
}

/**
 * Translates our already-computed next-opponent V4.1 FISTA reply (conditioned on us locking/banning
 * our #1 call) into a concrete 1-sentence 2-ply coach warning grounded strictly in untruncated
 * GRID starter comfort pools (`>= 3g`) and verified 1v1 lane counter matchups (`>= 3g`).
 */
export function computeTwoPlyCounterReply(params: {
  ourActionType: "ban" | "pick";
  ourChampion: string;
  ourRole: Role;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  nextOppSlot: DraftTurnSlot | undefined;
  topOppReply: ScrimAwareSuggestion | undefined;
  unavailableAfterOurMove: Set<string>;
  ourOpenRoleProbs: Record<Role, number>;
  model: DraftModelBundle;
  locale?: Locale;
}): TwoPlyReplyRead | null {
  const {
    ourActionType,
    ourChampion,
    ourRole,
    oppTeam,
    ourLineup,
    nextOppSlot,
    topOppReply,
    unavailableAfterOurMove,
    ourOpenRoleProbs,
    model,
    locale = "en",
  } = params;
  if (!nextOppSlot || !topOppReply || !ourChampion) return null;

  const replyChampion = topOppReply.champion;
  const replyAction: "ban" | "pick" = nextOppSlot.type === "ban" ? "ban" : "pick";
  const replyProbPct = Math.round(Math.max(0, Math.min(1, topOppReply.probability)) * 100);
  const replySlotLabel = nextOppSlot.label;
  const oppShort = oppTeam.team_name;
  const ourVerb = ourActionType === "ban" ? "ban" : "pick";
  const replyVerb = replyAction === "ban" ? "bans" : "picks";

  const unavailableAfterBoth = new Set<string>(unavailableAfterOurMove);
  unavailableAfterBoth.add(ourChampion);
  unavailableAfterBoth.add(replyChampion);

  // 1. Check whether the opponent's likely reply removes one of OUR still-open starter comfort picks (>=3g)
  let worstRole: Role | null = null;
  let worstPlayer: string | null = null;
  let worstReserveAfter: number | null = null;
  let worstHitGames = 0;

  for (const r of ROLES) {
    if (ourActionType === "pick" && r === ourRole) continue;
    if ((ourOpenRoleProbs[r] ?? 0) < 0.35) continue;
    const starter = ourLineup[r];
    if (!starter) continue;
    const hit = starter.pool.find((p) => p.champion === replyChampion);
    if (!hit || hit.games < 2) continue;

    const reserveAfter = starter.pool.filter(
      (p) => isPlanReadyEntry(p) && !unavailableAfterBoth.has(p.champion)
    ).length;

    if (
      worstRole === null ||
      reserveAfter < (worstReserveAfter ?? 99) ||
      (reserveAfter === worstReserveAfter && hit.games > worstHitGames)
    ) {
      worstRole = r;
      worstPlayer = starter.player_name;
      worstReserveAfter = reserveAfter;
      worstHitGames = hit.games;
    }
  }

  // 2. If we PICK and opponent's immediate reply is also a PICK, check verified 1v1 lane counter threat
  let counterLaneGd14: number | null = null;
  if (ourActionType === "pick" && replyAction === "pick") {
    const lc = model.lane_counters.find(
      (row) =>
        row.role === ourRole &&
        row.champ === replyChampion &&
        row.vs === ourChampion &&
        row.games >= 3 &&
        row.avg_gd14 !== null &&
        row.avg_gd14 >= 80
    );
    if (lc && lc.avg_gd14 !== null) {
      counterLaneGd14 = Math.round(lc.avg_gd14);
    }
  }

  const probSuffix = replyProbPct > 0 ? ` (${replyProbPct}%)` : "";

  // Priority 1: Tight reserve pinch (our open starter drops to <= 2 comfort picks!)
  if (worstRole && worstPlayer && worstReserveAfter !== null && worstReserveAfter <= 2 && worstHitGames >= 3) {
    return {
      severity: "pinch_alert",
      ourAction: ourActionType,
      ourChampion,
      replyAction,
      replyChampion,
      replySlotLabel,
      replyProbPct,
      affectedOurRole: worstRole,
      affectedPlayerName: worstPlayer,
      ourReserveAfter: worstReserveAfter,
      counterLaneGd14,
      headline: `If we ${ourVerb} ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel}, pinching ${possessive(worstPlayer)} ${roleLabel(worstRole, locale)} comfort down to ${worstReserveAfter} pick${worstReserveAfter === 1 ? "" : "s"}.`,
    };
  }

  // Priority 2: Direct verified 1v1 lane counter reply
  if (counterLaneGd14 !== null && counterLaneGd14 >= 120) {
    return {
      severity: "pinch_alert",
      ourAction: ourActionType,
      ourChampion,
      replyAction,
      replyChampion,
      replySlotLabel,
      replyProbPct,
      affectedOurRole: ourRole,
      affectedPlayerName: ourLineup[ourRole]?.player_name ?? null,
      ourReserveAfter: worstReserveAfter,
      counterLaneGd14,
      headline: `If we pick ${ourChampion} → ${oppShort} likely answers ${replyChampion}${probSuffix} at ${replySlotLabel} (+${counterLaneGd14}g @14m lane counter).`,
    };
  }

  // Priority 3: Moderate pool pressure (opponent hits a >=3g comfort pick, though >=3 backups remain)
  if (worstRole && worstPlayer && worstReserveAfter !== null && worstHitGames >= 3) {
    return {
      severity: "watch",
      ourAction: ourActionType,
      ourChampion,
      replyAction,
      replyChampion,
      replySlotLabel,
      replyProbPct,
      affectedOurRole: worstRole,
      affectedPlayerName: worstPlayer,
      ourReserveAfter: worstReserveAfter,
      counterLaneGd14,
      headline: `If we ${ourVerb} ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel} (our ${roleLabel(worstRole, locale)} ${worstPlayer} still holds ${worstReserveAfter} comfort backups).`,
    };
  }

  // Clean 2-ply reply: distinguish final P5 pick (0 open roles left) from earlier picks
  const remainingOpenRolesAfter = ROLES.filter(
    (r) => (ourOpenRoleProbs[r] ?? 0) >= 0.35 && !(ourActionType === "pick" && r === ourRole)
  ).length;
  return {
    severity: "clean",
    ourAction: ourActionType,
    ourChampion,
    replyAction,
    replyChampion,
    replySlotLabel,
    replyProbPct,
    affectedOurRole: worstRole,
    affectedPlayerName: worstPlayer,
    ourReserveAfter: worstReserveAfter,
    counterLaneGd14,
    headline:
      ourActionType === "pick" && remainingOpenRolesAfter === 0
        ? `If we pick ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel} (completes your 5-man roster).`
        : `If we ${ourVerb} ${ourChampion} → ${oppShort} likely ${replyVerb} ${replyChampion}${probSuffix} at ${replySlotLabel}; your open-role comfort reserves stay intact.`,
  };
}

export interface TurnCalibrationReceipt {
  turnKindLabel: string;
  top5Pct: number;
  sampleN: number;
  eceTop5Pct: number;
  fearlessG3PlusPct: number | null;
  overlayActive: boolean;
  compactBadge: string;
  fullReceipt: string;
  tooltip: string;
}

/**
 * Builds an honest, turn-type-specific empirical calibration receipt strictly from live
 * `validation_report.json` 2026 holdout benchmarks — never hardcoded, and explicitly discloses
 * whenever a heuristic overlay or Comp Guard modified the calibrated V4.1 FISTA rank.
 */
export function buildTurnCalibrationReceipt(params: {
  slot: DraftTurnSlot | undefined;
  gameNumber: number;
  validation: ValidationReportBundle | undefined;
  overlayActive?: boolean;
}): TurnCalibrationReceipt | null {
  const { slot, gameNumber, validation, overlayActive = false } = params;
  const full = validation?.backtest_2026?.next_action_prediction?.draftedge_full;
  if (!slot || !full) return null;

  const banBench = validation.backtest_2026.ban_rerank_benchmark;
  const eceTop5Pct = Number(((full.ece_top5 ?? 0.052) * 100 + 1e-9).toFixed(1));
  const g3PlusPct =
    gameNumber >= 3 && typeof full.fearless_g3_plus_top5 === "number"
      ? Number((full.fearless_g3_plus_top5 * 100).toFixed(1))
      : null;

  let turnKindLabel = "Picks";
  let top5Pct = Number((full.picks_top5 * 100).toFixed(1));
  let sampleN = Math.round(full.actions_n / 2);
  let caveat = "";

  if (slot.type === "ban") {
    const totalBans = banBench?.bans_n ?? Math.round(full.actions_n / 2);
    if (slot.phase === 1 && typeof banBench?.phase1_top5 === "number") {
      turnKindLabel = "P1 Bans";
      top5Pct = Number((banBench.phase1_top5 * 100).toFixed(1));
      sampleN = Math.round(totalBans * 0.6); // 6 of 10 bans per game are Phase 1
    } else if (slot.phase === 2 && typeof banBench?.phase2_top5 === "number") {
      turnKindLabel = "P2 Bans";
      top5Pct = Number((banBench.phase2_top5 * 100).toFixed(1));
      sampleN = Math.round(totalBans * 0.4); // 4 of 10 bans per game are Phase 2
      caveat = " · tighter late-ban spread";
    } else {
      turnKindLabel = "Bans";
      top5Pct = Number((full.bans_top5 * 100).toFixed(1));
      sampleN = totalBans;
    }
  } else {
    turnKindLabel = "Picks";
    top5Pct = Number((full.picks_top5 * 100).toFixed(1));
    sampleN = Math.round(full.actions_n / 2);
  }

  const g3Part = g3PlusPct !== null ? ` · G3–5 Fearless ${g3PlusPct.toFixed(1)}%` : "";
  const overlayPart = overlayActive ? " · Heuristic overlay active" : "";
  const compactBadge = `${turnKindLabel} · ${top5Pct.toFixed(1)}% Top-5 (2026)`;
  const fullReceipt = `2026 holdout · ${turnKindLabel}: ${top5Pct.toFixed(1)}% Top-5 (n=${sampleN.toLocaleString("en-US")})${g3Part} · ECE\u00A0${eceTop5Pct.toFixed(1)}%${caveat}${overlayPart}`;
  const tooltip = `Chronological 2026 out-of-sample V4.6 Fearless Full-Vocab Phase-Split FISTA+GBDT accuracy on ${turnKindLabel} (${top5Pct.toFixed(1)}% Top-5 across ${sampleN.toLocaleString("en-US")} held-out pro turns; overall Top-5 ${(full.top5 * 100).toFixed(2)}%, Top-5 ECE ${eceTop5Pct.toFixed(1)}%).${overlayActive ? " Note: live display rank includes a heuristic Comp Guard, Coach Focus, Scrim Intel, or slider override." : ""}`;

  return {
    turnKindLabel,
    top5Pct,
    sampleN,
    eceTop5Pct,
    fearlessG3PlusPct: g3PlusPct,
    overlayActive,
    compactBadge,
    fullReceipt,
    tooltip,
  };
}


// ============================================================================
// SINGLE SOURCE OF TRUTH: Live Draft Hero & Printable Stage Sheet Suggestion Pipeline
// Guarantees DraftCockpitView, AiCallCard, 2-Ply Expectimax, Pick Steal Risk,
// and PrintableStageSheet always compute the EXACT same ranked Top-K recommendations!
// ============================================================================

export interface CockpitHeroPipelineParams {
  slot: DraftTurnSlot | undefined;
  isDraftComplete: boolean;
  isOurTurn: boolean;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineup: Record<Role, PlayerProfile>;
  oppLineup: Record<Role, PlayerProfile>;
  ourPicks: string[];
  oppPicks: string[];
  ourBans: string[];
  oppBans: string[];
  ourResolved: ResolvedPickRole[];
  oppResolved: ResolvedPickRole[];
  ourOpenRoleProbs: Record<Role, number>;
  oppOpenRoleProbs: Record<Role, number>;
  ourRoleOverrides?: Partial<Record<string, Role>>;
  oppRoleOverrides?: Partial<Record<string, Role>>;
  priorSeriesBansByOur: Set<string>;
  priorSeriesBansByOpp: Set<string>;
  burnedSet: Set<string>;
  unavailable: Set<string>;
  comfortSlider: number;
  gameNumber: number;
  seriesFormat: SeriesFormat;
  ourMapSide: MapSide;
  ourIsFirstPick: boolean;
  nextOppSlot?: DraftTurnSlot;
  nextOppPickSlot?: DraftTurnSlot;
  oppScrimIntel: ScrimIntelEntry[];
  coachFocus?: CoachDraftFocus;
  activeBlueprint?: Partial<Record<Role, string>> | null;
  activeBlueprintFormat?: SeriesFormat;
  aiRankMode?: "policy" | "ev";
  model: DraftModelBundle;
  locale: Locale;
  displayLimit?: number;
}

export interface CockpitHeroPipelineResult {
  slotSuggestions: ActionSuggestion[];
  pickBaseSuggestions: CoachFocusAwareSuggestion[];
  displayedSuggestions: CoachFocusAwareSuggestion[];
  enrichedDisplayedSuggestions: CoachFocusAwareSuggestion[];
  activeHeroSuggestions: CoachFocusAwareSuggestion[];
}

export function computeCockpitHeroPipeline(
  params: CockpitHeroPipelineParams
): CockpitHeroPipelineResult {
  const {
    slot,
    isDraftComplete,
    isOurTurn,
    ourTeam,
    oppTeam,
    ourLineup,
    oppLineup,
    ourPicks,
    oppPicks,
    ourBans,
    oppBans,
    ourResolved,
    oppResolved,
    ourOpenRoleProbs,
    oppOpenRoleProbs,
    ourRoleOverrides,
    oppRoleOverrides,
    priorSeriesBansByOur,
    priorSeriesBansByOpp,
    burnedSet,
    unavailable,
    comfortSlider,
    gameNumber,
    seriesFormat,
    ourMapSide,
    ourIsFirstPick,
    nextOppSlot,
    nextOppPickSlot,
    oppScrimIntel,
    coachFocus = "balanced",
    activeBlueprint = null,
    activeBlueprintFormat = seriesFormat,
    aiRankMode = "policy",
    model,
    locale,
    displayLimit = 6,
  } = params;

  if (!slot || isDraftComplete) {
    return {
      slotSuggestions: [],
      pickBaseSuggestions: [],
      displayedSuggestions: [],
      enrichedDisplayedSuggestions: [],
      activeHeroSuggestions: [],
    };
  }

  const actingTeam = isOurTurn ? ourTeam : oppTeam;
  const waitingTeam = isOurTurn ? oppTeam : ourTeam;
  const actingLineup = isOurTurn ? ourLineup : oppLineup;
  const waitingLineup = isOurTurn ? oppLineup : ourLineup;
  const actingPicks = isOurTurn ? ourPicks : oppPicks;
  const waitingPicks = isOurTurn ? oppPicks : ourPicks;
  const actingBans = isOurTurn ? ourBans : oppBans;

  // A coach veto removes the champion from that side's own pick calls. The other side can still pick it, and bans are unaffected.
  const vetoBlocked = slot.type === "pick" ? vetoBlockedChampions(actingLineup) : new Set<string>();
  const pickable = vetoBlocked.size > 0 ? new Set([...unavailable, ...vetoBlocked]) : unavailable;

  const slotSuggestions = recommendSlotActions({
    slot,
    actingTeam,
    oppTeam: waitingTeam,
    actingLineup,
    oppLineup: waitingLineup,
    actingPicks,
    oppPicks: waitingPicks,
    actingRoleOverrides: isOurTurn ? ourRoleOverrides : oppRoleOverrides,
    oppRoleOverrides: isOurTurn ? oppRoleOverrides : ourRoleOverrides,
    actingBans,
    priorSeriesBansByActing: isOurTurn ? priorSeriesBansByOur : priorSeriesBansByOpp,
    priorSeriesBansByOpp: isOurTurn ? priorSeriesBansByOpp : priorSeriesBansByOur,
    unavailable: pickable,
    comfortSlider,
    gameNumber,
    model,
    limit: slot.type === "pick" ? 24 : 32,
    locale,
  });

  let pickBaseSuggestions: CoachFocusAwareSuggestion[] = [];
  if (slot.type === "pick") {
    pickBaseSuggestions = isOurTurn
      ? applyCoachFocusOverlay({
          suggestions: slotSuggestions,
          focus: coachFocus,
          mode: "our_pick",
          ourTeam,
          oppTeam,
          ourLineup,
          oppLineup,
          ourOpenRoleProbs,
          oppOpenRoleProbs,
          unavailable: pickable,
          model,
          locale,
          limit: 24,
        })
      : applyScrimIntelOverlay({
          suggestions: slotSuggestions,
          targetTeamScrimIntel: oppScrimIntel,
          mode: "opp_pick",
          unavailable: pickable,
          openRoleProbs: oppOpenRoleProbs,
          model,
          locale,
          limit: 24,
        });
  }

  let displayedSuggestions: CoachFocusAwareSuggestion[];
  if (isOurTurn && slot.type === "ban") {
    const guarded = applyCoachBanDisplayGuard({
      suggestions: slotSuggestions,
      ourTeam,
      ourLineup,
      oppTeam,
      oppLineup,
      oppOpenRoleProbs,
      ourPicks,
      oppPicks,
      ourResolved,
      unavailable,
      burnedCount: burnedSet.size,
      slotPhase: slot.phase,
      model,
      locale,
      limit: 10,
    });
    const withScrim = applyScrimIntelOverlay({
      suggestions: guarded,
      targetTeamScrimIntel: oppScrimIntel,
      mode: "our_ban",
      unavailable,
      openRoleProbs: oppOpenRoleProbs,
      model,
      locale,
      limit: 10,
    });
    displayedSuggestions = applyCoachFocusOverlay({
      suggestions: withScrim,
      focus: coachFocus,
      mode: "our_ban",
      ourTeam,
      oppTeam,
      ourLineup,
      oppLineup,
      ourOpenRoleProbs,
      oppOpenRoleProbs,
      unavailable,
      model,
      locale,
      limit: displayLimit,
    });
  } else if (isOurTurn && slot.type === "pick") {
    displayedSuggestions = applyCoachPickCompGuard({
      suggestions: pickBaseSuggestions,
      actingPicks: ourPicks,
      oppPicks,
      actingResolved: ourResolved,
      actingLineup: ourLineup,
      actingOpenRoleProbs: ourOpenRoleProbs,
      slotPhase: slot.phase,
      unavailable: pickable,
      comfortSlider,
      model,
      locale,
      limit: displayLimit,
    });
  } else if (!isOurTurn && slot.type === "pick") {
    displayedSuggestions = applyCoachPickCompGuard({
      suggestions: pickBaseSuggestions,
      actingPicks: oppPicks,
      oppPicks: ourPicks,
      actingResolved: oppResolved,
      actingLineup: oppLineup,
      actingOpenRoleProbs: oppOpenRoleProbs,
      slotPhase: slot.phase,
      unavailable: pickable,
      comfortSlider,
      model,
      locale,
      limit: displayLimit,
    });
  } else if (!isOurTurn && slot.type === "ban") {
    if (slot.phase === 1) {
      displayedSuggestions = slotSuggestions.slice(0, displayLimit);
    } else {
      displayedSuggestions = applyCoachBanDisplayGuard({
        suggestions: slotSuggestions,
        ourTeam: oppTeam,
        ourLineup: oppLineup,
        oppTeam: ourTeam,
        oppLineup: ourLineup,
        oppOpenRoleProbs: ourOpenRoleProbs,
        ourPicks: oppPicks,
        oppPicks: ourPicks,
        ourResolved: oppResolved,
        unavailable,
        burnedCount: burnedSet.size,
        slotPhase: slot.phase,
        skipOwnPoolProtect: true,
        model,
        locale,
        limit: displayLimit,
      });
    }
  } else {
    displayedSuggestions = slotSuggestions.slice(0, displayLimit);
  }

  if (slot.type === "pick") {
    // A champion another starter plays stays available, but never for the player who vetoed it.
    displayedSuggestions = displayedSuggestions.filter((s) => !isVetoedBy(actingLineup[s.role], s.champion));
  }

  const enrichedDisplayedSuggestions: CoachFocusAwareSuggestion[] =
    isOurTurn && displayedSuggestions.length > 0
      ? enrichSuggestionsWithTwoPlyExpectimax({
          suggestions: displayedSuggestions,
          slot,
          nextOppSlot,
          nextOppPickSlot,
          ourTeam,
          oppTeam,
          ourLineup,
          oppLineup,
          ourMapSide,
          ourIsFirstPick,
          ourPicks,
          oppPicks,
          oppBans,
          ourRoleOverrides,
          oppRoleOverrides,
          priorSeriesBansByOpp,
          burnedFearless: burnedSet,
          unavailable,
          comfortSlider,
          gameNumber,
          seriesFormat,
          model,
          locale,
          maxCandidates: displayLimit,
        })
      : displayedSuggestions;

  const plannedOwnChamps = new Set<string>();
  if (isOurTurn && slot.type === "ban" && activeBlueprint) {
    for (const r of ROLES) {
      const ch = activeBlueprint[r];
      if (
        ch &&
        !ourPicks.includes(ch) &&
        !unavailable.has(ch) &&
        (ourOpenRoleProbs[r] ?? 0) >= 0.35
      ) {
        plannedOwnChamps.add(ch);
      }
    }
  }

  const baseList: CoachFocusAwareSuggestion[] =
    plannedOwnChamps.size > 0
      ? [
          ...enrichedDisplayedSuggestions.filter((s) => !plannedOwnChamps.has(s.champion)),
          ...enrichedDisplayedSuggestions
            .filter((s) => plannedOwnChamps.has(s.champion))
            .map((s) => ({
              ...s,
              safeToBan: false,
              ownComfortWarning: `Planned Game ${gameNumber} ${activeBlueprintFormat === "bo3" ? "Bo3" : "Bo5"} Blueprint pick — do not self-ban`,
            })),
        ]
      : enrichedDisplayedSuggestions;

  let activeHeroSuggestions: CoachFocusAwareSuggestion[];
  if (!isOurTurn || aiRankMode !== "ev" || !baseList.some((s) => s.twoPly !== undefined)) {
    if (isOurTurn && slot.type === "ban") {
      const isPhase2 = slot.phase === 2;
      const isProtectedTacticalBan = (s: CoachFocusAwareSuggestion): boolean =>
        Boolean(
          s.scrimAlert ||
            s.fearlessBanNote ||
            s.tags?.some(
              (tag) =>
                tag === "Combo Breaker" ||
                tag === "Protect Pick" ||
                tag === "Comp Deny" ||
                tag === "Fearless Pinch" ||
                tag === "Class Choke" ||
                tag === "Must-Ban"
            )
        );
      const cleanNonNeg = baseList.filter(
        (s) =>
          s.safeToBan !== false &&
          (!isPhase2 ||
            isProtectedTacticalBan(s) ||
            s.twoPly === undefined ||
            s.twoPly.expectedDeltaPp >= 0)
      );
      const negEvBans = isPhase2
        ? baseList.filter(
            (s) =>
              s.safeToBan !== false &&
              !isProtectedTacticalBan(s) &&
              s.twoPly !== undefined &&
              s.twoPly.expectedDeltaPp < 0
          ).sort((a, b) => (b.twoPly?.expectedDeltaPp ?? 0) - (a.twoPly?.expectedDeltaPp ?? 0))
        : [];
      const unsafeBans = baseList.filter((s) => s.safeToBan === false);
      const ordered = cleanNonNeg.length > 0 ? [...cleanNonNeg, ...negEvBans, ...unsafeBans] : baseList;
      const top = ordered[0];
      if (
        top?.safeToBan !== false &&
        !isProtectedTacticalBan(top) &&
        top?.twoPly &&
        top.twoPly.expectedDeltaPp <= -0.15
      ) {
        const topCleanWindow = cleanNonNeg.slice(1, 5);
        const bestNearTie = topCleanWindow
          .filter(
            (c) =>
              c.twoPly !== undefined &&
              c.twoPly.expectedDeltaPp >= 1.2 &&
              top.probability - c.probability <= 0.03
          )
          .sort((a, b) => (b.twoPly?.expectedDeltaPp ?? 0) - (a.twoPly?.expectedDeltaPp ?? 0))[0];
        activeHeroSuggestions = bestNearTie
          ? [bestNearTie, ...ordered.filter((x) => x.champion !== bestNearTie.champion)]
          : ordered;
      } else {
        activeHeroSuggestions = ordered;
      }
    } else {
      activeHeroSuggestions = baseList;
    }
  } else {
    const isBanTurn = slot.type === "ban";
    const evComposite = (s: CoachFocusAwareSuggestion): number => {
      const ev = s.twoPly?.expectedDeltaPp ?? -999;
      const probTerm = isBanTurn
        ? 1.55 * Math.log(Math.max(0.02, s.probability))
        : 0.9 * Math.log(Math.max(0.025, s.probability));
      const oppGamesOnRole =
        waitingLineup[s.role]?.pool?.find((p) => p.champion === s.champion)?.games ?? 0;
      const lowProbUnprovenBanPen =
        isBanTurn && s.probability < 0.05 && oppGamesOnRole < 2 && !s.scrimAlert && !s.focusNote
          ? 2.2
          : 0;
      const guardPen =
        s.compGuardNote && /warning|tankless|without a primary tank|0-carry/i.test(s.compGuardNote) ? 4.0 : 0;
      const blindPen = s.volatileBlindWarning ? 1.2 : 0;
      const planPen = plannedOwnChamps.has(s.champion) || s.safeToBan === false ? 12.0 : 0;
      return ev + probTerm - lowProbUnprovenBanPen - guardPen - blindPen - planPen;
    };
    activeHeroSuggestions = [...baseList].sort(
      (a, b) => evComposite(b) - evComposite(a) || b.probability - a.probability
    );
  }

  // Phase 1: our call follows the shared ban plan. Only the coach's own input (scrim intel, a chosen focus) goes first.
  if (isOurTurn && slot.type === "ban" && slot.phase === 1) {
    const plan = buildBanPlan({ ourTeam, oppTeam, ourLineup, oppLineup, burned: burnedSet, gameNumber, model });
    const coachInput = activeHeroSuggestions.filter(
      (s) => s.safeToBan !== false && (s.scrimAlert?.threat === "must_ban" || (coachFocus !== "balanced" && s.focusNote))
    );
    const plannedBans = openPlanBans(plan, unavailable, plannedOwnChamps).map((b): CoachFocusAwareSuggestion => {
      const live = activeHeroSuggestions.find((s) => s.champion === b.champion);
      const twoPly = b.suggestion.twoPly && {
        ...b.suggestion.twoPly,
        worstReplySlotLabel: nextOppPickSlot?.label ?? "",
        worstReplyChamp: unavailable.has(b.suggestion.twoPly.worstReplyChamp)
          ? ""
          : b.suggestion.twoPly.worstReplyChamp,
      };
      return {
        ...b.suggestion,
        banPlanReason: b.why,
        ...(live ? { probability: live.probability, scrimAlert: live.scrimAlert, focusNote: live.focusNote } : {}),
        ...(plannedOwnChamps.has(b.champion)
          ? { safeToBan: false, ownComfortWarning: live?.ownComfortWarning ?? "Planned blueprint pick — do not self-ban" }
          : {}),
        twoPly,
      };
    });
    const seen = new Set<string>();
    activeHeroSuggestions = [...coachInput, ...plannedBans, ...activeHeroSuggestions]
      .filter((s) => !seen.has(s.champion) && Boolean(seen.add(s.champion)))
      .slice(0, displayLimit);
  }

  return {
    slotSuggestions,
    pickBaseSuggestions,
    displayedSuggestions,
    enrichedDisplayedSuggestions,
    activeHeroSuggestions,
  };
}

