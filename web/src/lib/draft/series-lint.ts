import {
  ENGAGE_TANK_SUPS, isTrueCarryThreat, MELEE_CHAMPS
} from "../comp-synergy";
import {
  toPlanWeight
} from "../player-data";
import type {
  Bo5GamePlan, DraftModelBundle,
  Locale, PlayerProfile,
  Role, TeamDossier
} from "../types";
import {
  ROLES
} from "./turn-rules";
import { type Bo5LintIssue, pickBestMultiObjectiveBo5Candidate, buildTeamProtectBanRiskMap, isTrueTankChamp } from "./series-fill";

/**
 * Lint a 5-game Bo5 Series Blueprint for Hard Fearless duplicates, Opponent P1 Ban Risks,
 * unproven off-role picks, damage skew (including 3-tank+1-AD & 0-carry), tankless frontline,
 * low engage, and weak waveclear — offering 1-click multi-objective comp-aware unburned swaps!
 */
export function lintBo5Series(
  plans: Bo5GamePlan[],
  ourTeam: TeamDossier | undefined,
  oppTeam: TeamDossier | undefined,
  model: DraftModelBundle,
  _locale: Locale = "en",
  ourLineupOverride?: Record<Role, PlayerProfile>,
  oppLineupOverride?: Record<Role, PlayerProfile>
): Bo5LintIssue[] {
  const issues: Bo5LintIssue[] = [];
  const allPlanned = new Set<string>();
  for (const gp of plans) {
    for (const r of ROLES) {
      if (gp.ourPicks[r]) allPlanned.add(gp.ourPicks[r]!);
      if (gp.oppExpected[r]) allPlanned.add(gp.oppExpected[r]!);
    }
  }

  const findSafeSwap = (gp: Bo5GamePlan, r: Role, avoidSet: Set<string>): string | undefined =>
    pickBestMultiObjectiveBo5Candidate({
      role: r,
      allyMap: gp.ourPicks,
      enemyMap: gp.oppExpected,
      team: ourTeam,
      lineup: ourLineupOverride,
      oppTeam,
      avoidSet,
      avoidBanRisk: true,
      model,
    });

  const findSafeOppSwap = (gp: Bo5GamePlan, r: Role, avoidSet: Set<string>): string | undefined =>
    pickBestMultiObjectiveBo5Candidate({
      role: r,
      allyMap: gp.oppExpected,
      enemyMap: gp.ourPicks,
      team: oppTeam,
      lineup: oppLineupOverride,
      oppTeam: ourTeam,
      avoidSet,
      avoidBanRisk: false,
      model,
    });

  // 1. Hard Fearless Duplicate Burn detection (across both teams!)
  const firstSeen = new Map<string, { game: number; side: string }>();
  for (const gp of plans) {
    for (const r of ROLES) {
      const checks: Array<{ ch?: string; side: "our" | "opp" }> = [
        { ch: gp.ourPicks[r], side: "our" },
        { ch: gp.oppExpected[r], side: "opp" },
      ];
      for (const { ch, side } of checks) {
        if (!ch) continue;
        const prev = firstSeen.get(ch);
        if (prev && !gp.played) {
          issues.push({
            id: `dup-${gp.gameNumber}-${side}-${r}-${ch}`,
            severity: "error",
            gameNumber: gp.gameNumber,
            side,
            role: r,
            champion: ch,
            title: `Game ${gp.gameNumber} Fearless Conflict${side === "opp" ? " (Opp)" : ""}: ${ch}`,
            detail: `${ch} was already locked in Game ${prev.game} — permanently burned for Game ${gp.gameNumber} under Hard Fearless.`,
            suggestedSwap:
              side === "our"
                ? findSafeSwap(gp, r, allPlanned)
                : findSafeOppSwap(gp, r, allPlanned),
          });
        } else if (!prev) {
          firstSeen.set(ch, { game: gp.gameNumber, side });
        }
      }
    }
  }

  // 2. Opponent Phase-1 Ban Risk + Respect Ban Risk + Off-Role Check on our planned picks
  // Shared SSoT `buildTeamProtectBanRiskMap` (aligned 1-to-1 with Kotlin `DRiftCoachPackAnalyzer`)
  const oppP1Bans = oppTeam ? model.team_habits?.[oppTeam.team_id]?.p1_bans ?? {} : {};
  const ourProtectMap = buildTeamProtectBanRiskMap(ourTeam, ourLineupOverride);

  for (const gp of plans) {
    // A finished game is a result. There is nothing left to fix in it.
    if (gp.played) continue;
    const ourList: string[] = [];
    for (const r of ROLES) {
      const ch = gp.ourPicks[r];
      if (!ch) continue;
      ourList.push(ch);
      const cm = model.champions[ch];
      const starterPool = ourLineupOverride?.[r]?.pool ?? ourTeam?.active_lineup[r]?.pool ?? [];
      const starterGames = toPlanWeight(starterPool.find((p) => p.champion === ch))?.games ?? 0;

      // Coach Veto check: any pick explicitly vetoed in PlayerPoolDrawer must be flagged as an Error with safe non-vetoed swap
      const starterVetoed = ourLineupOverride?.[r]?.vetoed_champions ?? [];
      if (starterVetoed.includes(ch)) {
        issues.push({
          id: `veto-${gp.gameNumber}-our-${r}-${ch}`,
          severity: "error",
          gameNumber: gp.gameNumber,
          side: "our",
          role: r,
          champion: ch,
          title: `Game ${gp.gameNumber} Vetoed Pick: ${ch} (${r.toUpperCase()})`,
          detail: `${ch} is marked Veto (Won't Play) for ${ourLineupOverride?.[r]?.player_name ?? r.toUpperCase()} — swap to an approved pick.`,
          suggestedSwap: findSafeSwap(gp, r, allPlanned),
        });
      }

      // Unproven off-role pick warning (rp < 0.15 && !prior_roles.includes(r) && starterGames < 2)
      const isPriorProRole = Boolean(cm?.prior_roles?.includes(r));
      if (cm && (cm.active_role_probs[r] ?? 0) < 0.15 && !isPriorProRole && starterGames < 2) {
        issues.push({
          id: `offrole-${gp.gameNumber}-${r}-${ch}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: r,
          champion: ch,
          title: `Game ${gp.gameNumber} Off-Role Pick: ${ch} (${r.toUpperCase()})`,
          detail: `${ch} has only ${Math.round((cm.active_role_probs[r] ?? 0) * 100)}% pro ${r.toUpperCase()} share and <2 starter games.`,
          suggestedSwap: findSafeSwap(gp, r, allPlanned),
        });
      }

      const oppBanRate = oppP1Bans[ch] ?? 0;
      const againstUs = ourProtectMap.get(ch) ?? 0;
      if (oppBanRate >= 0.14 || againstUs >= 0.24) {
        const swap = findSafeSwap(gp, r, allPlanned);
        issues.push({
          id: `banrisk-${gp.gameNumber}-${r}-${ch}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: r,
          champion: ch,
          title: `Game ${gp.gameNumber} High Ban Risk: ${ch} (${r.toUpperCase()})`,
          detail: `${oppTeam?.team_name ?? "Opponent"} P1 ban rate ${Math.round(oppBanRate * 100)}% / banned vs us ${Math.round(againstUs * 100)}%.`,
          suggestedSwap: swap,
        });
      }
    }

    // 3. Unfilled / Pool-Exhausted Slot Check (when game is partially filled)
    if (ourList.length > 0 && ourList.length < 5) {
      for (const r of ROLES) {
        if (!gp.ourPicks[r]) {
          const suggestedSwap = findSafeSwap(gp, r, allPlanned);
          issues.push({
            id: `empty-${gp.gameNumber}-${r}`,
            severity: "warning",
            gameNumber: gp.gameNumber,
            role: r,
            title: `Game ${gp.gameNumber} ${suggestedSwap ? "Open Slot" : "Pool Exhausted"} (${r.toUpperCase()})`,
            detail: suggestedSwap
              ? `No champion planned for this lane. Fill the plan again or use the suggestion.`
              : `No role-verified champion is left for this lane — pick a manual pocket option.`,
            suggestedSwap,
          });
        }
      }
    }

    // 4. Full 5-Man Multi-Objective Structural & Synergy Comp Checks
    if (ourList.length === 5) {
      let adW = 0;
      let apW = 0;
      let mixW = 0;
      let trueTanks = 0;
      let maxFront = 0;
      let frontSum = 0;
      let engSum = 0;
      let waveSum = 0;
      let trueCarries = 0;
      for (const r of ROLES) {
        const ch = gp.ourPicks[r];
        const cm = ch ? model.champions[ch] : undefined;
        if (!cm) continue;
        const dmgScale = r === "support" ? 0.25 : 1.0;
        const isSeraBot = r === "bot" && ch === "Seraphine";
        if (isSeraBot) {
          apW += 1.0;
        } else if (cm.damage === "AD") adW += 1.0 * dmgScale;
        else if (cm.damage === "AP") apW += 1.0 * dmgScale;
        else if (cm.damage === "MIX") {
          adW += 0.5 * dmgScale;
          apW += 0.5 * dmgScale;
          mixW += 1;
        }
        if (r !== "support" && (isSeraBot || isTrueCarryThreat(cm))) trueCarries++;
        if (isTrueTankChamp(cm)) trueTanks++;
        if (cm.frontline > maxFront) maxFront = cm.frontline;
        frontSum += cm.frontline;
        engSum += cm.engage;
        waveSum += cm.waveclear ?? cm.range_poke;
      }

      const isZeroCarry = trueCarries === 0 || (adW < 0.5 && apW < 0.5 && mixW === 0);
      const isFullAd = !isZeroCarry && (adW >= 4.0 || (adW >= 1.0 && apW < 0.5 && mixW === 0));
      const isFullAp = !isZeroCarry && (apW >= 4.0 || (apW >= 1.0 && adW < 0.5 && mixW === 0));

      if (isZeroCarry) {
        const pivotRole: Role = "bot";
        issues.push({
          id: `zerocarry-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Zero Primary Carries (0 AD/AP)`,
          detail: "A 5-tank/utility draft lacks sustained DPS to close teamfights.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      } else if (isFullAd || isFullAp) {
        const pivotRole: Role = isFullAd
          ? ((["mid", "jungle", "top"] as Role[]).find(
              (r) => gp.ourPicks[r] && model.champions[gp.ourPicks[r]!]?.damage === "AD"
            ) ?? "mid")
          : ((["bot", "top", "jungle", "mid"] as Role[]).find(
              (r) => gp.ourPicks[r] && model.champions[gp.ourPicks[r]!]?.damage === "AP"
            ) ?? "bot");
        issues.push({
          id: `dmg-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Skewed Damage Profile (${isFullAd ? "Full AD · 0 AP" : "Full AP · 0 AD"})`,
          detail: "Opponent can punish this planned lineup with single-resistance itemization.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      }

      // True tankless / thin frontline check (4-layer SSoT: sumFront <= 2 OR 0 primary tanks with frontSum < 5 or maxFront <= 1)
      if (frontSum <= 2 || (trueTanks === 0 && (frontSum < 5 || maxFront <= 1))) {
        const pivotRole: Role =
          (["support", "top", "jungle"] as Role[]).find(
            (r) => (model.champions[gp.ourPicks[r] ?? ""]?.frontline ?? 0) <= 1
          ) ?? "support";
        issues.push({
          id: `frontline-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Tankless / Fragile Frontline (team total ${frontSum}/15)`,
          detail: "No single primary tank (frontline ≥ 3/3) to facecheck objectives and absorb engage.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      }

      // Sejuani < 2 melee teammates synergy lint
      if (ourList.includes("Sejuani")) {
        const meleeAllies = ourList.filter((c) => c !== "Sejuani" && MELEE_CHAMPS.has(c)).length;
        if (meleeAllies < 2) {
          const pivotRole: Role =
            (["support", "top", "mid"] as Role[]).find(
              (r) => gp.ourPicks[r] && gp.ourPicks[r] !== "Sejuani" && !MELEE_CHAMPS.has(gp.ourPicks[r]!)
            ) ?? "support";
          issues.push({
            id: `sej-melee-${gp.gameNumber}`,
            severity: "warning",
            gameNumber: gp.gameNumber,
            role: pivotRole,
            champion: gp.ourPicks[pivotRole],
            title: `Game ${gp.gameNumber} Sejuani Low Melee Support (${meleeAllies} melee)`,
            detail: `Sejuani needs ≥2 melee teammates to reliably stack E Permafrost (currently ${meleeAllies}).`,
            suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
          });
        }
      }

      // Kalista + non-engage support synergy lint
      if (
        gp.ourPicks.bot === "Kalista" &&
        gp.ourPicks.support &&
        !ENGAGE_TANK_SUPS.has(gp.ourPicks.support) &&
        gp.ourPicks.support !== "Renata Glasc" &&
        gp.ourPicks.support !== "Neeko" &&
        gp.ourPicks.support !== "Taric"
      ) {
        issues.push({
          id: `kalista-sup-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: "support",
          champion: gp.ourPicks.support,
          title: `Game ${gp.gameNumber} Kalista Bot–Sup Mismatch (${gp.ourPicks.support})`,
          detail: `Kalista R Fate's Call requires an engage/frontline support rather than ${gp.ourPicks.support}.`,
          suggestedSwap: findSafeSwap(gp, "support", allPlanned),
        });
      }

      if (engSum <= 4) {
        const pivotRole: Role =
          (["support", "jungle", "top"] as Role[]).find(
            (r) => (model.champions[gp.ourPicks[r] ?? ""]?.engage ?? 0) <= 1
          ) ?? "support";
        issues.push({
          id: `engage-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Low Hard Engage (${engSum}/15)`,
          detail: "Struggles to force objective fights or punish enemy flashes.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      }

      if (waveSum <= 4) {
        const pivotRole: Role =
          (["mid", "bot"] as Role[]).find(
            (r) => (model.champions[gp.ourPicks[r] ?? ""]?.waveclear ?? 1) <= 1
          ) ?? "mid";
        issues.push({
          id: `waveclear-${gp.gameNumber}`,
          severity: "warning",
          gameNumber: gp.gameNumber,
          role: pivotRole,
          champion: gp.ourPicks[pivotRole],
          title: `Game ${gp.gameNumber} Low Waveclear (${waveSum}/15)`,
          detail: "Vulnerable to siege push and Baron defense without reliable waveclear.",
          suggestedSwap: findSafeSwap(gp, pivotRole, allPlanned),
        });
      }
    }
  }

  return issues;
}
