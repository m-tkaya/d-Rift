import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildOpponentBrief, formatBriefMarkdown } from "./brief-engine";
import {
  applyCoachBanDisplayGuard,
  autoFillBo5Series,
  build20TurnSchedule,
  chooseContextualAiMove,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  recommendSlotActions,
  resolveTeamRolesAndFlex,
} from "./draft-engine";
import {
  applyCoachFocusOverlay,
  applyScrimIntelOverlay,
  buildMatchupPoolMatrix,
  buildOfficialVodUrl,
  buildOpponentLockInIntel,
  buildSeason16Whiteboard,
  compareDraftBranches,
  computeAllRolePinchSummary,
  computeCompWinCondition,
  computeContestedPicks,
  computeDraftToMacroLinkages,
  computeFearlessVaultEconomy,
  computeFiveAxisCompAudit,
  computeLaneMatchupReads,
  createScrimIntelEntry,
  createStageRule,
  escapeCsvCell,
  formatRolePinchDirective,
  formatBo5SeriesPlanCsv,
  formatDraftReviewMarkdown,
  formatPlayerDirectoryCsv,
  formatPoolMatrixMarkdown,
  generateAutoStageRules,
  getCoachFocusLabel,
  matchesCoachGridFilter,
  parseCoachPack,
  poolOverrideKey,
  primaryRoleOfChampion,
  serializeCoachPack,
  shortTeamLabel,
  simulateRolePinchStressTest,
  solve2026RoFsMinimax,
  summarizeBo5GameComps,
  summarizeScrimIntelLine,
} from "./pro-coach";
import type { RolePinchStressResult } from "./pro-coach";
import type { DraftModelBundle, TeamDossier, TeamsIndexBundle } from "./types";

const dataDir = path.resolve(__dirname, "../../public/data");
const teamsIndex: TeamsIndexBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams_index.json"), "utf-8")
);
const model: DraftModelBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, "draft_model.json"), "utf-8")
);
const c9: TeamDossier = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams", "47351.json"), "utf-8")
);
const lyon: TeamDossier = JSON.parse(
  fs.readFileSync(path.join(dataDir, "teams", "54198.json"), "utf-8")
);

describe("d-Rift V6.2 Pro-Coach Touches (Scrim Intel, Flex Override, 1v1 Lane & Win-Condition)", () => {
  it("boosts coach-flagged Scrim Intel must_ban threats on our ban turn without altering base parity or overriding closed roles", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const fpB1 = sched[0];
    const baseRecs = recommendSlotActions({
      slot: fpB1,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });
    const guarded = applyCoachBanDisplayGuard({
      suggestions: baseRecs,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      locale: "en",
      limit: 8,
    });

    const auroraScrim = createScrimIntelEntry({
      teamId: lyon.team_id,
      teamName: lyon.team_name,
      playerName: lyon.active_lineup.mid.player_name,
      role: "mid",
      champion: "Aurora",
      threat: "must_ban",
      note: "3-0 in scrims vs TL",
    });

    const boosted = applyScrimIntelOverlay({
      suggestions: guarded,
      targetTeamScrimIntel: [auroraScrim],
      mode: "our_ban",
      unavailable: new Set(),
      openRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      model,
      locale: "en",
      limit: 6,
    });

    expect(boosted[0].champion).toBe("Aurora");
    expect(boosted[0].scrimAlert?.note).toBe("3-0 in scrims vs TL");

    // Once Aurora is already banned/picked, overlay must NOT recommend it
    const whenBanned = applyScrimIntelOverlay({
      suggestions: guarded,
      targetTeamScrimIntel: [auroraScrim],
      mode: "our_ban",
      unavailable: new Set(["Aurora"]),
      openRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      model,
      locale: "en",
      limit: 6,
    });
    expect(whenBanned.some((r) => r.champion === "Aurora")).toBe(false);

    // Once enemy Mid is already locked (openRoleProbs.mid < 0.08), a Mid scrim read stops surfacing
    const whenMidClosed = applyScrimIntelOverlay({
      suggestions: guarded,
      targetTeamScrimIntel: [auroraScrim],
      mode: "opp_pick",
      unavailable: new Set(),
      openRoleProbs: { top: 1, jungle: 1, mid: 0.01, bot: 1, support: 1 },
      model,
      locale: "en",
      limit: 6,
    });
    expect(whenMidClosed.some((r) => r.scrimAlert?.champion === "Aurora")).toBe(false);

    // Brief summary + Markdown export carry Scrim Intel in both EN and TR
    const summaryEn = summarizeScrimIntelLine([auroraScrim], lyon.team_name, "en");
    const summaryTr = summarizeScrimIntelLine([auroraScrim], lyon.team_name, "tr");
    expect(summaryEn?.headline).toContain("Aurora");
    expect(summaryTr?.headline).toContain("Scrim İstihbaratı");

    const briefItems = buildOpponentBrief({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      teamsIndex,
      locale: "en",
    });
    const md = formatBriefMarkdown({
      ourTeam: c9,
      oppTeam: lyon,
      items: briefItems,
      locale: "en",
      scrimIntel: [auroraScrim],
    });
    expect(md).toContain("Scrim / Pocket-Pick Intel");
    expect(md).toContain("3-0 in scrims vs TL");
  });

  it("supports manual Flex role overrides with constraint propagation and maintains strict Draft Edge symmetry", () => {
    // Aurora is a true Top/Mid flex in pro LoL
    const autoRes = resolveTeamRolesAndFlex(["Aurora"], model, c9, c9.active_lineup, "en");
    const autoAurora = autoRes.resolvedPicks[0];
    expect(autoAurora.viableRoles.length).toBeGreaterThanOrEqual(2);
    expect(autoAurora.manualOverride).toBe(false);

    const forcedTop = resolveTeamRolesAndFlex(
      ["Aurora", "Rumble"],
      model,
      c9,
      c9.active_lineup,
      "en",
      { Aurora: "mid" }
    );
    expect(forcedTop.resolvedPicks.find((r) => r.champion === "Aurora")?.primaryRole).toBe("mid");
    expect(forcedTop.resolvedPicks.find((r) => r.champion === "Aurora")?.manualOverride).toBe(true);
    expect(forcedTop.resolvedPicks.find((r) => r.champion === "Rumble")?.primaryRole).toBe("top");

    // Symmetry check with manual role overrides active on both sides
    const edgeA = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: ["Aurora", "Rumble"],
      oppPicks: ["Orianna", "Renekton"],
      ourRoleOverrides: { Aurora: "mid" },
      oppRoleOverrides: {},
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    const edgeB = computeEloDeconfoundedDraftEdge({
      ourTeam: lyon,
      oppTeam: c9,
      ourLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      ourMapSide: "red",
      ourIsFirstPick: false,
      ourPicks: ["Orianna", "Renekton"],
      oppPicks: ["Aurora", "Rumble"],
      ourRoleOverrides: {},
      oppRoleOverrides: { Aurora: "mid" },
      burnedFearless: new Set(),
      comfortSlider: 50,
      model,
    });
    expect(Math.abs(edgeA.projectedProb + edgeB.projectedProb - 1.0)).toBeLessThan(0.001);
  });

  it("computes live 1v1 lane matchups from GRID lane_counters and classifies contrasting comp Win Conditions", () => {
    // Pick a real lane_counter pair from the actual GRID bundle so the test verifies real telemetry lookup
    const topPair = model.lane_counters.find((lc) => lc.role === "top" && lc.games >= 3)!;
    expect(topPair).toBeTruthy();

    const ourRes = resolveTeamRolesAndFlex(
      [topPair.champ, "Orianna"],
      model,
      c9,
      c9.active_lineup,
      "en",
      { [topPair.champ]: "top" }
    ).resolvedPicks;
    const oppRes = resolveTeamRolesAndFlex(
      [topPair.vs, "Azir"],
      model,
      lyon,
      lyon.active_lineup,
      "en",
      { [topPair.vs]: "top" }
    ).resolvedPicks;

    const lanes = computeLaneMatchupReads({
      ourResolved: ourRes,
      oppResolved: oppRes,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
      locale: "en",
    });

    const topLane = lanes.find((l) => l.role === "top")!;
    expect(topLane.ourChamp).toBe(topPair.champ);
    expect(topLane.oppChamp).toBe(topPair.vs);
    expect(topLane.ourManualLock).toBe(true);
    expect(topLane.directPro).not.toBeNull();
    expect(topLane.directPro!.games).toBe(topPair.games);
    expect(topLane.summaryLine).toContain(`${topPair.games} games`);
    expect(topLane.objectiveNote.length).toBeGreaterThan(15);

    // Win Condition: Early/All-AD comp vs Heavy Front-to-Back Scaling comp
    const winConEn = computeCompWinCondition({
      ourPicks: ["Renekton", "Lee Sin", "Jayce", "Lucian", "Pyke"],
      oppPicks: ["Ornn", "Sejuani", "Azir", "Jinx", "Braum"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(winConEn.ready).toBe(true);
    expect(winConEn.clockOwner).toBe("opp");
    expect(winConEn.callouts.some((c) => c.label.includes("4+ AD"))).toBe(true);

    const winConTr = computeCompWinCondition({
      ourPicks: ["Ornn", "Sejuani", "Azir", "Jinx", "Braum"],
      oppPicks: ["Renekton", "Lee Sin", "Jayce", "Lucian", "Pyke"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "tr",
    });
    expect(winConTr.ready).toBe(true);
    expect(winConTr.clockOwner).toBe("ours");
    expect(winConTr.headline.length).toBeGreaterThan(10);
    expect(winConTr.clashPlan.length).toBeGreaterThan(20);
  });

  it("solves 2026 RoFS 2-Stage Minimax with exact symmetry, computes Draft-to-Macro causal deltas, and builds valid VOD URLs", () => {
    const solUs = solve2026RoFsMinimax({
      ourTeam: c9,
      oppTeam: lyon,
      gameNumber: 2,
      selector: "us",
      model,
      locale: "en",
    });
    const solOppPerspective = solve2026RoFsMinimax({
      ourTeam: lyon,
      oppTeam: c9,
      gameNumber: 2,
      selector: "us",
      model,
      locale: "en",
    });

    expect(solUs.branches).toHaveLength(4);
    expect(solUs.branches[0].isOptimal).toBe(true);
    // Minimax branches sorted descending when selector === "us"
    for (let i = 1; i < solUs.branches.length; i++) {
      expect(solUs.branches[i].ourMinimaxProb).toBeLessThanOrEqual(
        solUs.branches[i - 1].ourMinimaxProb
      );
    }

    // Strict symmetry across all 4 opposite terminal cells: P_c9(blue_fp) + P_lyon(red_sp) === 1.0
    expect(
      Math.abs(
        solUs.terminalMatrix.blue_fp.ourWinProb +
          solOppPerspective.terminalMatrix.red_sp.ourWinProb -
          1.0
      )
    ).toBeLessThan(0.001);
    expect(
      Math.abs(
        solUs.terminalMatrix.blue_sp.ourWinProb +
          solOppPerspective.terminalMatrix.red_fp.ourWinProb -
          1.0
      )
    ).toBeLessThan(0.001);

    // Opponent selector mode returns branches sorted by lowest ourWinProb (opponent's best)
    const solOppSelects = solve2026RoFsMinimax({
      ourTeam: c9,
      oppTeam: lyon,
      gameNumber: 2,
      selector: "opp",
      model,
      locale: "tr",
    });
    expect(solOppSelects.branches[0].ourMinimaxProb).toBeLessThanOrEqual(
      solOppSelects.branches[1].ourMinimaxProb
    );
    expect(solOppSelects.summaryHeadline).toContain("LYON");

    // Draft-to-Macro causal linkages from LYON real GRID data
    const causal = computeDraftToMacroLinkages(lyon, "en");
    expect(causal.junglerShifts.length).toBeGreaterThan(0);
    expect(causal.championGoldShifts.length).toBeGreaterThan(0);
    const viShift = causal.junglerShifts.find((j) => j.champion === "Vi");
    expect(viShift).toBeTruthy();
    expect(viShift!.grubsDeltaPp).toBeGreaterThan(0);
    expect(viShift!.primaryGankLane).toBe("bot");

    // Official VOD URL bridge
    const vod = buildOfficialVodUrl({
      team1: "Cloud9 Kia",
      team2: "LYON",
      gameNumber: 2,
      date: "2026-10-03",
      event: "LCS - Split 3 2026",
    });
    expect(vod).toContain("https://www.youtube.com/results?search_query=");
    expect(decodeURIComponent(vod)).toContain("Cloud9 Kia vs LYON Game 2");
  });

  it("builds Interactive Stage Whiteboard contested picks, Season 16 timeline, IF-THEN rules, and round-trips Coach Pack JSON", () => {
    const contested = computeContestedPicks(c9.active_lineup, lyon.active_lineup);
    expect(contested.length).toBeGreaterThan(0);
    // Both starters must have >= 2 games on every contested pick
    for (const cp of contested) {
      expect(cp.ourGames).toBeGreaterThanOrEqual(2);
      expect(cp.oppGames).toBeGreaterThanOrEqual(2);
    }

    const timelineEn = buildSeason16Whiteboard({ oppTeam: lyon, oppLineup: lyon.active_lineup, locale: "en" });
    const timelineTr = buildSeason16Whiteboard({ oppTeam: lyon, oppLineup: lyon.active_lineup, locale: "tr" });
    expect(timelineEn.map((c) => c.timeLabel)).toEqual(["0:55", "2:55", "3:30", "8:00"]);
    expect(timelineTr.map((c) => c.timeLabel)).toEqual(["0:55", "2:55", "3:30", "8:00"]);

    const rofs = solve2026RoFsMinimax({
      ourTeam: c9,
      oppTeam: lyon,
      gameNumber: 2,
      selector: "us",
      model,
      locale: "en",
    });
    const autoRules = generateAutoStageRules({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      rofsMinimax: rofs,
      locale: "en",
    });
    expect(autoRules.length).toBeGreaterThanOrEqual(2);

    const customRule = createStageRule(lyon.team_id, "They ban Orianna", "Lock Azir + Vi");
    const bo5 = autoFillBo5Series("comfort_first", c9, lyon, model);
    const jsonStr = serializeCoachPack({
      ourTeamId: c9.team_id,
      ourTeamName: c9.team_name,
      oppTeamId: lyon.team_id,
      oppTeamName: lyon.team_name,
      bo5Plans: bo5,
      scrimIntel: [],
      coachNotes: [],
      stageRules: [customRule],
    });
    const parsed = parseCoachPack(jsonStr);
    expect(parsed).not.toBeNull();
    expect(parsed!.ourTeamId).toBe(c9.team_id);
    expect(parsed!.bo5Plans).toHaveLength(5);
    expect(parsed!.stageRules[0].ifCondition).toBe("They ban Orianna");
    expect(parseCoachPack("{invalid")).toBeNull();
  });

  it("computes symmetric 5-Axis Comp Audit, flags structural risks, formats Discord Draft Review, filters ChampionGrid, and builds 5-lane Pool Matrix", () => {
    const earlyAllAd = ["Renekton", "Lee Sin", "Jayce", "Lucian", "Pyke"];
    const frontToBack = ["Ornn", "Sejuani", "Azir", "Jinx", "Braum"];

    const auditA = computeFiveAxisCompAudit({
      ourPicks: earlyAllAd,
      oppPicks: frontToBack,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const auditB = computeFiveAxisCompAudit({
      ourPicks: frontToBack,
      oppPicks: earlyAllAd,
      ourTeam: lyon,
      oppTeam: c9,
      model,
      locale: "en",
    });

    expect(auditA.ready).toBe(true);
    expect(auditA.axes).toHaveLength(5);
    // Strict symmetry across all 5 axes
    for (let i = 0; i < 5; i++) {
      expect(auditA.axes[i].ourScore).toBe(auditB.axes[i].oppScore);
      expect(auditA.axes[i].oppScore).toBe(auditB.axes[i].ourScore);
    }
    // Front-to-back must win frontline & scaling; Full AD must trigger armor red flag
    expect(auditA.axes.find((a) => a.key === "frontline")!.winner).toBe("opp");
    expect(auditA.axes.find((a) => a.key === "scaling")!.winner).toBe("opp");
    expect(auditA.redFlags.some((f) => f.side === "our" && f.label.includes("Full AD"))).toBe(true);
    expect(auditB.executionDifficulty.ours).toBe("low");

    const winCon = computeCompWinCondition({
      ourPicks: earlyAllAd,
      oppPicks: frontToBack,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "tr",
    });
    const lanes = computeLaneMatchupReads({
      ourResolved: resolveTeamRolesAndFlex(earlyAllAd, model, c9, c9.active_lineup, "tr").resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(frontToBack, model, lyon, lyon.active_lineup, "tr").resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
      locale: "tr",
    });
    const mdReview = formatDraftReviewMarkdown({
      ourTeam: c9,
      oppTeam: lyon,
      gameNumber: 1,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourBans: ["Ryze", "Nautilus", "Vi"],
      oppBans: ["Nocturne", "Bard", "Orianna"],
      ourPicks: earlyAllAd,
      oppPicks: frontToBack,
      laneMatchups: lanes,
      winCondition: winCon,
      fiveAxis: auditA,
      locale: "tr",
    });
    expect(mdReview).toContain("5 Eksenli Kompozisyon Denetimi");
    expect(mdReview).toContain("Cloud9 Kia");
    expect(mdReview).toContain("LYON");

    // Smart ChampionGrid filters
    const aurora = model.champions["Aurora"];
    expect(
      matchesCoachGridFilter({
        champ: aurora,
        filter: "flex",
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        oppTeam: lyon,
      })
    ).toBe(true);
    const ryze = model.champions["Ryze"];
    expect(
      matchesCoachGridFilter({
        champ: ryze,
        filter: "opp_threats",
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        oppTeam: lyon,
      })
    ).toBe(true);

    // 5-Lane Matchup Pool & Tier Matrix + Coach Override + Coach Pack round-trip
    const overrideKey = poolOverrideKey(lyon.team_id, "mid", "Ryze");
    const scrimPocket = createScrimIntelEntry({
      teamId: lyon.team_id,
      teamName: lyon.team_name,
      playerName: lyon.active_lineup.mid.player_name,
      role: "mid",
      champion: "Hwei",
      threat: "must_ban",
      note: "Hidden scrim pick",
    });
    const matrix = buildMatchupPoolMatrix({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
      overrides: { [overrideKey]: "ban" },
      scrimIntel: [scrimPocket],
    });
    expect(matrix).toHaveLength(5);
    const midRow = matrix.find((r) => r.role === "mid")!;
    expect(midRow.oppChamps.some((c) => c.champion === "Ryze" && c.coachOverride === "ban")).toBe(true);
    expect(midRow.oppChamps.some((c) => c.champion === "Hwei" && c.scrimAlert?.threat === "must_ban")).toBe(true);

    const poolMd = formatPoolMatrixMarkdown({ ourTeam: c9, oppTeam: lyon, rows: matrix, locale: "en" });
    expect(poolMd).toContain("5-Lane Champion Pool & Tier Sheet");
    expect(poolMd).not.toMatch(/\[(BAN|S|A|POCKET)\][A-Za-z]/);

    const poolMdTr = formatPoolMatrixMarkdown({ ourTeam: c9, oppTeam: lyon, rows: matrix, locale: "tr" });
    expect(poolMdTr).toContain("konfor");
    expect(poolMdTr).not.toContain("comfort)");
    expect(mdReview).toContain("Seçimler:");
    expect(mdReview).toContain("Yasaklar:");
    expect(mdReview).not.toContain("Picks:");
    expect(mdReview).not.toContain("Bans:");

    const packWithOverrides = parseCoachPack(
      serializeCoachPack({
        ourTeamId: c9.team_id,
        ourTeamName: c9.team_name,
        oppTeamId: lyon.team_id,
        oppTeamName: lyon.team_name,
        bo5Plans: autoFillBo5Series("comfort_first", c9, lyon, model),
        scrimIntel: [scrimPocket],
        coachNotes: [],
        stageRules: [],
        poolOverrides: { [overrideKey]: "ban" },
      })
    );
    expect(packWithOverrides?.poolOverrides?.[overrideKey]).toBe("ban");
  });

  it("hardens Phase 1 edge cases: zero cross-role tag bleed, collision-free team labels, partial lineups, scrim dedup, role-scoped filters, and strict JSON validation", () => {
    // 1. shortTeamLabel collision safety
    expect(
      shortTeamLabel(
        { team_name: "Team Liquid Alienware" },
        { team_name: "Team Vitality" },
        "Us"
      )
    ).toBe("Liquid");
    expect(
      shortTeamLabel(
        { team_name: "Team Vitality" },
        { team_name: "Team Liquid Alienware" },
        "Opp"
      )
    ).toBe("Vitality");
    expect(
      shortTeamLabel(
        { team_name: "Karmine Corp" },
        { team_name: "Karmine Corp Blue" },
        "Us"
      )
    ).toBe("Karmine Corp");
    expect(
      shortTeamLabel(
        { team_name: "Karmine Corp Blue" },
        { team_name: "Karmine Corp" },
        "Opp"
      )
    ).toBe("Karmine Corp Blue");

    // 2. Zero cross-role bleed on REAL shipped GRID dossiers (KC Varus & NAVI Aatrox)
    const kcCard = teamsIndex.teams.find((t) => t.team_name === "Karmine Corp");
    const naviCard = teamsIndex.teams.find((t) => t.team_name === "Natus Vincere");
    if (kcCard && naviCard) {
      const kc: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${kcCard.team_id}.json`), "utf-8")
      );
      const navi: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${naviCard.team_id}.json`), "utf-8")
      );
      const crossMatrix = buildMatchupPoolMatrix({
        ourTeam: kc,
        oppTeam: navi,
        ourLineup: kc.active_lineup,
        oppLineup: navi.active_lineup,
        model,
        maxPerSide: 20,
      });
      const topRow = crossMatrix.find((r) => r.role === "top")!;
      // KC Top Varus (if present) must NOT inherit Bot Caliste's protect_our_picks priority badge
      const kcTopVarus = topRow.ourChamps.find((c) => c.champion === "Varus");
      if (kcTopVarus && kcTopVarus.games < 3) {
        expect(kcTopVarus.autoBadge).not.toBe("priority");
      }
      // NAVI Top Aatrox (if present with <4 games) must NOT inherit JGL Rhilech's priority_denial ban badge
      const naviTopAatrox = topRow.oppChamps.find((c) => c.champion === "Aatrox");
      if (naviTopAatrox && naviTopAatrox.games < 4) {
        expect(naviTopAatrox.autoBadge).not.toBe("ban");
      }
    }

    // 3. Partial / empty lineup null safety in buildMatchupPoolMatrix
    const emptyMatrix = buildMatchupPoolMatrix({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: {},
      oppLineup: {},
      model,
    });
    expect(emptyMatrix).toHaveLength(5);
    expect(emptyMatrix.every((r) => r.ourPlayer.player_name === "—" && r.oppChamps.length === 0)).toBe(true);

    // 4. Scrim dedup: must_ban beats watch, zero duplicate 0-game cards, hotStreak: false, contested: false
    const scrimMust = createScrimIntelEntry({
      teamId: lyon.team_id,
      teamName: lyon.team_name,
      playerName: lyon.active_lineup.mid.player_name,
      role: "mid",
      champion: "Zoe",
      threat: "must_ban",
      note: "First entry must_ban",
    });
    const scrimWatch = createScrimIntelEntry({
      teamId: lyon.team_id,
      teamName: lyon.team_name,
      playerName: lyon.active_lineup.mid.player_name,
      role: "mid",
      champion: "Zoe",
      threat: "watch",
      note: "Later watch must not downgrade must_ban",
    });
    const scrimMatrix = buildMatchupPoolMatrix({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
      scrimIntel: [scrimMust, scrimWatch],
    });
    const midOppZoes = scrimMatrix.find((r) => r.role === "mid")!.oppChamps.filter((c) => c.champion === "Zoe");
    expect(midOppZoes).toHaveLength(1);
    expect(midOppZoes[0].scrimAlert?.threat).toBe("must_ban");
    expect(midOppZoes[0].hotStreak).toBe(false);
    expect(midOppZoes[0].contested).toBe(false);

    // 5. Role-scoped matchesCoachGridFilter prevents off-role comfort leakage
    const midOnlyComfort = c9.active_lineup.mid.pool.find(
      (p) => p.games >= 2 && !c9.active_lineup.top.pool.some((tp) => tp.champion === p.champion && tp.games >= 2)
    );
    if (midOnlyComfort && model.champions[midOnlyComfort.champion]) {
      expect(
        matchesCoachGridFilter({
          champ: model.champions[midOnlyComfort.champion],
          filter: "our_comfort",
          roleFilter: "top",
          ourLineup: c9.active_lineup,
          oppLineup: lyon.active_lineup,
          oppTeam: lyon,
        })
      ).toBe(false);
      expect(
        matchesCoachGridFilter({
          champ: model.champions[midOnlyComfort.champion],
          filter: "our_comfort",
          roleFilter: "mid",
          ourLineup: c9.active_lineup,
          oppLineup: lyon.active_lineup,
          oppTeam: lyon,
        })
      ).toBe(true);
    }

    // 6. Strict Coach Pack JSON poolOverrides validation (rejects array & malformed keys)
    const bo5 = autoFillBo5Series("comfort_first", c9, lyon, model);
    const packWithArray = parseCoachPack(
      JSON.stringify({
        schema: "draftedge_coach_pack_v1",
        ourTeamId: c9.team_id,
        oppTeamId: lyon.team_id,
        bo5Plans: bo5,
        poolOverrides: ["S", "ban"],
      })
    );
    expect(packWithArray?.poolOverrides).toBeUndefined();

    const packWithMixedKeys = parseCoachPack(
      JSON.stringify({
        schema: "draftedge_coach_pack_v1",
        ourTeamId: c9.team_id,
        oppTeamId: lyon.team_id,
        bo5Plans: bo5,
        poolOverrides: {
          "malformed": "S",
          "54198:badrole:Ryze": "ban",
          "54198:mid:Ryze": "ban",
        },
      })
    );
    expect(packWithMixedKeys?.poolOverrides).toEqual({ "54198:mid:Ryze": "ban" });

    // 7. Exact 2.2 range-diff float boundary (4.6 - 2.4 = 2.1999999999999997 in IEEE-754)
    const syntheticModel: DraftModelBundle = {
      ...model,
      champions: {
        ...model.champions,
        __PokeA: { ...model.champions["Azir"], name: "__PokeA", range_poke: 1.38, early_prio: 2, frontline: 2, engage: 2, scaling: 2, damage: "AP" },
        __ShortB: { ...model.champions["Ornn"], name: "__ShortB", range_poke: 0.72, early_prio: 2, frontline: 2, engage: 2, scaling: 2, damage: "AD" },
      },
    };
    const floatAudit = computeFiveAxisCompAudit({
      ourPicks: ["__ShortB", "__ShortB", "__ShortB"],
      oppPicks: ["__PokeA", "__PokeA", "__PokeA"],
      ourTeam: c9,
      oppTeam: lyon,
      model: syntheticModel,
      locale: "en",
    });
    const rangeAxis = floatAudit.axes.find((a) => a.key === "range")!;
    expect(rangeAxis.oppScore).toBe(4.6);
    expect(rangeAxis.ourScore).toBe(2.4);
    expect(floatAudit.redFlags.some((rf) => rf.side === "our" && rf.label.includes("Out-ranged"))).toBe(true);
  });

  it("computes Phase 2 Fearless Vault class economy, Bo5 per-game comp checks, 3-Ban Role Pinch stress tests, and Multi-Branch diffs", () => {
    // 1. Role & Class-Aware Fearless Vault Economy (incl. dedup, T1 Hard Engage accuracy, & isLow)
    expect(primaryRoleOfChampion(undefined)).toBe("mid");
    const burns = [
      { champion: "Ornn", gameNumber: 1, teamId: c9.team_id },
      { champion: "Sejuani", gameNumber: 1, teamId: c9.team_id },
      { champion: "Azir", gameNumber: 1, teamId: c9.team_id },
      { champion: "Jinx", gameNumber: 1, teamId: c9.team_id },
      { champion: "Nautilus", gameNumber: 1, teamId: c9.team_id },
      // Duplicate record should be deduplicated cleanly
      { champion: "Ornn", gameNumber: 2, teamId: lyon.team_id },
    ];
    const vaultBase = computeFearlessVaultEconomy({
      burnedFearless: [],
      unavailable: new Set(),
      model,
      locale: "en",
    });
    const vaultBurned = computeFearlessVaultEconomy({
      burnedFearless: burns,
      unavailable: new Set(burns.map((b) => b.champion)),
      model,
      locale: "tr",
    });
    expect(vaultBurned.uniqueBurned).toHaveLength(5);
    expect(
      vaultBurned.burnedCounts.top +
        vaultBurned.burnedCounts.jungle +
        vaultBurned.burnedCounts.mid +
        vaultBurned.burnedCounts.bot +
        vaultBurned.burnedCounts.support
    ).toBe(5);
    expect(vaultBurned.burnedByRole.bot.some((b) => b.champion === "Jinx")).toBe(true);
    const baseFront = vaultBase.classes.find((c) => c.key === "frontline")!;
    const burnedFront = vaultBurned.classes.find((c) => c.key === "frontline")!;
    const baseEngage = vaultBase.classes.find((c) => c.key === "engage")!;
    expect(baseFront.total).toBeGreaterThan(0);
    // T1 Hard Engage must strictly represent hard-engage champs (engage >= 3, not 74% of the meta)
    expect(baseEngage.total).toBeGreaterThanOrEqual(8);
    expect(baseEngage.total).toBeLessThanOrEqual(20);
    expect(burnedFront.remaining).toBeLessThanOrEqual(baseFront.remaining);
    expect(burnedFront.label).toBe("T1 Ön Saf");

    // Heavy burn triggers isLow cleanly on Hard Engage
    const allHardEngage = Object.values(model.champions)
      .filter((c) => c.patch_presence >= 0.14 && c.engage >= 3)
      .map((c) => c.name);
    const depletedVault = computeFearlessVaultEconomy({
      burnedFearless: allHardEngage.slice(0, allHardEngage.length - 2).map((ch) => ({
        champion: ch,
        gameNumber: 3,
        teamId: c9.team_id,
      })),
      unavailable: new Set(allHardEngage.slice(0, allHardEngage.length - 2)),
      model,
      locale: "en",
    });
    expect(depletedVault.classes.find((c) => c.key === "engage")!.isLow).toBe(true);

    // 2. Bo5 Per-Game Comp Identity + Red-Flag Checks (Balanced, All-AD + Thin Front, Heavy AP, <3 picks, Unknown)
    const bo5 = autoFillBo5Series("comfort_first", c9, lyon, model);
    const customPlans = bo5.map((gp, i) =>
      i === 0
        ? {
            ...gp,
            ourPicks: { top: "Ornn", jungle: "Sejuani", mid: "Azir", bot: "Jinx", support: "Braum" },
          }
        : i === 1
          ? {
              ...gp,
              ourPicks: { top: "Quinn", jungle: "Kindred", mid: "Tristana", bot: "Lucian", support: "Pyke" },
            }
          : i === 2
            ? {
                ...gp,
                ourPicks: { top: "Aurora", jungle: "Nidalee", mid: "Xerath", bot: "Ziggs", support: "Milio" },
              }
            : i === 3
              ? {
                  ...gp,
                  ourPicks: { top: "Ornn", jungle: "UnknownChampXYZ" },
                }
              : gp
    );
    const compReads = summarizeBo5GameComps({ plans: customPlans, model, locale: "en" });
    expect(compReads).toHaveLength(5);
    expect(compReads[0].ready).toBe(true);
    expect(compReads[0].isBalanced).toBe(true);
    expect(compReads[1].warnings.some((w) => w.code === "all_ad")).toBe(true);
    expect(compReads[1].warnings.some((w) => w.code === "thin_front")).toBe(true);
    expect(compReads[2].warnings.some((w) => w.code === "heavy_ap")).toBe(true);
    expect(compReads[2].warnings.some((w) => w.code === "low_engage")).toBe(true);
    expect(compReads[3].ready).toBe(false);
    expect(compReads[3].warnings).toHaveLength(0);

    // 3. Role Pinch Stress Test (G1 empty prior burns, G4 burns, zero overlap, empty lineup safety, TR verdicts)
    const pinchG1 = simulateRolePinchStressTest({
      team: lyon,
      plans: bo5,
      gameNumber: 1,
      role: "mid",
      banCount: 3,
      model,
      locale: "en",
    });
    expect(pinchG1.burnedPrior).toHaveLength(0);

    const pinchG4 = simulateRolePinchStressTest({
      team: lyon,
      plans: bo5,
      gameNumber: 4,
      role: "mid",
      banCount: 3,
      model,
      locale: "tr",
    });
    const priorSet = new Set(pinchG4.burnedPrior);
    const banSet = new Set(pinchG4.simulatedBans.map((b) => b.champion));
    for (const b of pinchG4.simulatedBans) {
      expect(priorSet.has(b.champion)).toBe(false);
    }
    for (const s of [...pinchG4.survivingComfort, ...pinchG4.survivingFallback]) {
      expect(priorSet.has(s.champion)).toBe(false);
      expect(banSet.has(s.champion)).toBe(false);
    }
    expect(["broken", "strained", "safe"]).toContain(pinchG4.severity);
    expect(pinchG4.verdictLine).toContain("Maç 4'te");

    const pinchEmpty = simulateRolePinchStressTest({
      team: lyon,
      lineup: {},
      plans: bo5,
      gameNumber: 4,
      role: "top",
      banCount: 3,
      model,
      locale: "en",
    });
    expect(pinchEmpty.playerName).toBe(lyon.active_lineup.top.player_name);

    const allRolesPinch = computeAllRolePinchSummary({
      team: lyon,
      plans: bo5,
      gameNumber: 4,
      banCount: 3,
      model,
      locale: "tr",
    });
    expect(Object.keys(allRolesPinch)).toHaveLength(5);

    // 4. Multi-Branch Scenario Diff Engine (identical, turn divergence, FP<->SP flip, Flex-only eval diff, 1-decimal pp)
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const actionsA = Array(20).fill("");
    actionsA[0] = "Ryze";
    actionsA[1] = "Nautilus";
    actionsA[6] = "Orianna";
    const actionsB = actionsA.slice();
    actionsB[6] = "Azir";

    const identicalDiff = compareDraftBranches({
      branchA: {
        name: "Branch A",
        actions: actionsA,
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: ["Orianna"],
        oppPicks: [],
        projectedProb: 0.54,
        netDraftEdgePct: 1.2,
        ourAxesWon: 2,
        oppAxesWon: 1,
      },
      branchB: {
        name: "Live Board",
        actions: actionsA.slice(),
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: ["Orianna"],
        oppPicks: [],
        projectedProb: 0.54,
        netDraftEdgePct: 1.2,
        ourAxesWon: 2,
        oppAxesWon: 1,
      },
      schedule: sched,
      locale: "en",
    });
    expect(identicalDiff.identical).toBe(true);
    expect(identicalDiff.firstDivergence).toBeNull();

    // Same actions & side/order, but Flex override changed win prob -> NOT identical!
    const flexDiff = compareDraftBranches({
      branchA: {
        name: "Branch A",
        actions: actionsA,
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: ["Orianna"],
        oppPicks: [],
        projectedProb: 0.54,
        netDraftEdgePct: 1.2,
        ourAxesWon: 2,
        oppAxesWon: 1,
      },
      branchB: {
        name: "Live Board",
        actions: actionsA.slice(),
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: ["Orianna"],
        oppPicks: [],
        projectedProb: 0.56,
        netDraftEdgePct: 2.0,
        ourAxesWon: 2,
        oppAxesWon: 1,
      },
      schedule: sched,
      locale: "en",
    });
    expect(flexDiff.identical).toBe(false);
    expect(flexDiff.summaryLine).toContain("+2.0pp");

    // Pick order flipped (FP -> SP) must report pick order flip cleanly instead of misattributing turns
    const flippedDiff = compareDraftBranches({
      branchA: {
        name: "Branch A",
        actions: actionsA,
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: ["Orianna"],
        oppPicks: [],
        projectedProb: 0.54,
        netDraftEdgePct: 1.2,
        ourAxesWon: 2,
        oppAxesWon: 1,
      },
      branchB: {
        name: "Branch B",
        actions: actionsA.slice(),
        ourMapSide: "red",
        ourIsFirstPick: false,
        ourPicks: [],
        oppPicks: ["Orianna"],
        projectedProb: 0.51,
        netDraftEdgePct: -0.5,
        ourAxesWon: 1,
        oppAxesWon: 2,
      },
      schedule: sched,
      locale: "en",
    });
    expect(flippedDiff.identical).toBe(false);
    expect(flippedDiff.summaryLine).toContain("Pick order flipped (FP → SP)");
    expect(flippedDiff.summaryLine).toContain("-3.0pp");

    const branchDiff = compareDraftBranches({
      branchA: {
        name: "Branch A",
        actions: actionsA,
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: ["Orianna"],
        oppPicks: [],
        projectedProb: 0.54,
        netDraftEdgePct: 1.2,
        ourAxesWon: 2,
        oppAxesWon: 1,
      },
      branchB: {
        name: "Branch B",
        actions: actionsB,
        ourMapSide: "blue",
        ourIsFirstPick: true,
        ourPicks: ["Azir"],
        oppPicks: [],
        projectedProb: 0.565,
        netDraftEdgePct: 2.5,
        ourAxesWon: 3,
        oppAxesWon: 1,
      },
      schedule: sched,
      locale: "tr",
    });
    expect(branchDiff.identical).toBe(false);
    expect(branchDiff.sharedMoves).toBe(2);
    expect(branchDiff.firstDivergence?.index).toBe(6);
    expect(branchDiff.firstDivergence?.champA).toBe("Orianna");
    expect(branchDiff.firstDivergence?.champB).toBe("Azir");
    expect(branchDiff.ourPicksOnlyA).toEqual(["Orianna"]);
    expect(branchDiff.ourPicksOnlyB).toEqual(["Azir"]);
    expect(branchDiff.probDeltaPp).toBe(2.5);
    expect(branchDiff.axisNetDelta).toBe(1);
    expect(branchDiff.summaryLine).toContain("Tur 7");
    expect(branchDiff.summaryLine).toContain("+2.5p");
  });

  it("exports Excel-safe RFC-4180 CSVs for Player Directory and Bo5 Series Plan with UTF-8 BOM and formula-injection protection", () => {
    // 1. Escaping & CSV formula-injection neutralization
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(-245)).toBe("-245");
    expect(escapeCsvCell("-120.5")).toBe("-120.5");
    expect(escapeCsvCell("=SUM(A1:A5)")).toBe("'=SUM(A1:A5)");
    expect(escapeCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(escapeCsvCell('=HYPERLINK("http://x","click")')).toBe('"\'=HYPERLINK(""http://x"",""click"")"');
    expect(escapeCsvCell('K\'Sante, "Top"')).toBe('"K\'Sante, ""Top"""');

    // 2. Player Directory CSV (EN & TR)
    const samplePlayers = teamsIndex.players_directory.slice(0, 10);
    const playersCsvEn = formatPlayerDirectoryCsv(samplePlayers, "en");
    expect(playersCsvEn.startsWith("\uFEFF")).toBe(true);
    const linesEn = playersCsvEn.slice(1).trim().split("\r\n");
    expect(linesEn).toHaveLength(11); // 1 header + 10 players
    expect(linesEn[0]).toContain("Player,Team,Role,League");
    expect(linesEn[1]).toContain(samplePlayers[0].player_name);

    const playersCsvTr = formatPlayerDirectoryCsv(samplePlayers, "tr");
    expect(playersCsvTr.startsWith("\uFEFF")).toBe(true);
    expect(playersCsvTr).toContain("Oyuncu,Takım,Rol,Lig");

    // 3. Bo5 Series Plan CSV (25 lane rows + 1 header = 26 lines)
    const bo5 = autoFillBo5Series("comfort_first", c9, lyon, model);
    const bo5CsvEn = formatBo5SeriesPlanCsv({
      ourTeam: c9,
      oppTeam: lyon,
      plans: bo5,
      model,
      locale: "en",
    });
    expect(bo5CsvEn.startsWith("\uFEFF")).toBe(true);
    const bo5LinesEn = bo5CsvEn.slice(1).trim().split("\r\n");
    expect(bo5LinesEn).toHaveLength(26);
    expect(bo5LinesEn[0]).toContain("Game,Lane");
    expect(bo5LinesEn[0]).toContain("Comp Identity,Structure Status");

    const bo5CsvTr = formatBo5SeriesPlanCsv({
      ourTeam: c9,
      oppTeam: lyon,
      plans: bo5,
      model,
      locale: "tr",
    });
    expect(bo5CsvTr).toContain("Maç,Koridor");
    expect(bo5CsvTr).toContain("Kompozisyon Kimliği,Yapısal Kontrol");
  });

  it("calibrates AI Opponent with Team DNA (distinct drafts, 0g meta reach damped) and respects structured sparring scenarios", () => {
    const t1Card = teamsIndex.teams.find((t) => t.team_name.toLowerCase() === "t1")!;
    const gengCard = teamsIndex.teams.find((t) => t.team_name.toLowerCase().includes("gen.g"))!;
    const t1: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${t1Card.team_id}.json`), "utf-8")
    );
    const geng: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${gengCard.team_id}.json`), "utf-8")
    );

    // Run full 20-turn C9 vs LYON (team_dna) and verify 5/5 roles & zero 0g reaches
    const runSim = (userT: TeamDossier, aiT: TeamDossier, aiStrategy: "team_dna" | "target_bot") => {
      const sched = build20TurnSchedule(userT.team_id, aiT.team_id);
      const unavailable = new Set<string>();
      const userPicks: string[] = [];
      const aiPicks: string[] = [];
      const userBans: string[] = [];
      const aiBans: string[] = [];
      for (const slot of sched) {
        const isUser = slot.teamId === userT.team_id;
        let champ = "";
        if (isUser) {
          const recs = recommendSlotActions({
            slot,
            actingTeam: userT,
            oppTeam: aiT,
            actingLineup: userT.active_lineup,
            oppLineup: aiT.active_lineup,
            actingPicks: userPicks,
            oppPicks: aiPicks,
            actingBans: userBans,
            unavailable,
            comfortSlider: 50,
            model,
            limit: 6,
            locale: "en",
          });
          champ = recs[0].champion;
        } else {
          const mv = chooseContextualAiMove({
            slot,
            aiTeam: aiT,
            userTeam: userT,
            aiLineup: aiT.active_lineup,
            userLineup: userT.active_lineup,
            aiMapSide: "red",
            aiIsFirstPick: false,
            gameNumber: 1,
            aiPicks,
            userPicks,
            aiBans,
            userBans,
            burnedFearless: new Set(),
            unavailable,
            comfortSlider: 50,
            aiStrategy,
            model,
            locale: "en",
          })!;
          champ = mv.champion;
        }
        unavailable.add(champ);
        if (isUser) {
          if (slot.type === "ban") userBans.push(champ);
          else userPicks.push(champ);
        } else {
          if (slot.type === "ban") aiBans.push(champ);
          else aiPicks.push(champ);
        }
      }
      const resolved = resolveTeamRolesAndFlex(aiPicks, model, aiT, aiT.active_lineup, "en").resolvedPicks;
      const zeroGameCount = resolved.filter((rp) => {
        const g = aiT.active_lineup[rp.primaryRole]?.pool?.find((p) => p.champion === rp.champion)?.games ?? 0;
        return g === 0;
      }).length;
      return { aiPicks, aiBans, distinctRoles: new Set(resolved.map((r) => r.primaryRole)).size, zeroGameCount };
    };

    const lyonSim = runSim(c9, lyon, "team_dna");
    const gengSim = runSim(t1, geng, "team_dna");
    const lyonTargetBot = runSim(c9, lyon, "target_bot");

    expect(lyonSim.distinctRoles).toBe(5);
    expect(gengSim.distinctRoles).toBe(5);
    expect(lyonSim.zeroGameCount).toBe(0);
    expect(gengSim.zeroGameCount).toBe(0);
    // LYON and Gen.G must NOT produce identical SP1+SP2 openings!
    expect(lyonSim.aiPicks.slice(0, 2)).not.toEqual(gengSim.aiPicks.slice(0, 2));
    // Target BOT sparring scenario must target our BOT pool aggressively (bans or steals >= 3 BOT champs)
    const botTargetedCount = [...lyonTargetBot.aiBans, ...lyonTargetBot.aiPicks].filter(
      (ch) => (model.champions[ch]?.role_probs.bot ?? 0) >= 0.3
    ).length;
    expect(botTargetedCount).toBeGreaterThanOrEqual(4);
  });

  it("applies display-layer Coach Tactical Focus without touching base parity or banning our own protected comfort", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const fpB1 = sched[0];
    const baseRecs = recommendSlotActions({
      slot: fpB1,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });
    const guarded = applyCoachBanDisplayGuard({
      suggestions: baseRecs,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      locale: "en",
      limit: 10,
    });

    // Balanced focus is exact identity
    const bal = applyCoachFocusOverlay({
      suggestions: guarded,
      focus: "balanced",
      mode: "our_ban",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: new Set(),
      model,
      locale: "en",
      limit: 6,
    });
    expect(bal.map((r) => r.champion)).toEqual(guarded.slice(0, 6).map((r) => r.champion));

    // Pinch ADC promotes opponent ADC threats with focusNote while respecting our protected comfort
    const pinchBot = applyCoachFocusOverlay({
      suggestions: guarded,
      focus: "pinch_bot",
      mode: "our_ban",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: new Set(),
      model,
      locale: "en",
      limit: 6,
    });
    expect(pinchBot[0].focusNote).toBeTruthy();
    expect((model.champions[pinchBot[0].champion]?.role_probs.bot ?? 0) >= 0.25 || lyon.active_lineup.bot.pool.some((p) => p.champion === pinchBot[0].champion)).toBe(true);
    expect(pinchBot[0].ownComfortWarning).toBeUndefined();
    expect(getCoachFocusLabel("pinch_bot", "en")).toBe("Pinch ADC");
    expect(getCoachFocusLabel("pinch_bot", "tr")).toBe("ADC Sıkıştır");

    // Early tempo vs Late scaling re-ranks picks cleanly
    const fpP1 = sched[6];
    const pickBase = recommendSlotActions({
      slot: fpP1,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });
    const tempoPicks = applyCoachFocusOverlay({
      suggestions: pickBase,
      focus: "early_tempo",
      mode: "our_pick",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: new Set(),
      model,
      locale: "en",
      limit: 6,
    });
    const scalePicks = applyCoachFocusOverlay({
      suggestions: pickBase,
      focus: "late_scaling",
      mode: "our_pick",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: new Set(),
      model,
      locale: "en",
      limit: 6,
    });
    expect(model.champions[tempoPicks[0].champion].early_prio).toBeGreaterThanOrEqual(2);
    expect(model.champions[scalePicks[0].champion].scaling).toBeGreaterThanOrEqual(2);
  });

  it("builds live Opponent Lock-In Intel with Meta vs. Roster flex verdicts, open counters, 2v2 threats, and Jungler 0-14m read", () => {
    // 1. Empty opponent picks -> null
    const emptyIntel = buildOpponentLockInIntel({
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppPicks: [],
      oppResolved: [],
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: new Set(),
      model,
      locale: "en",
    });
    expect(emptyIntel).toBeNull();

    // 2. Opponent locks a Jungler + Lane pick -> surfaces Jungler 0-14m Plan Read + Counters + Synergy Threats
    const oppPicks = ["Nocturne", "Renekton"];
    const oppRes = resolveTeamRolesAndFlex(oppPicks, model, lyon, lyon.active_lineup, "en");
    const ourRes = resolveTeamRolesAndFlex([], model, c9, c9.active_lineup, "en");
    const macro = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: lyon,
      ourPicks: [],
      oppPicks,
      model,
      locale: "en",
    });

    const intel = buildOpponentLockInIntel({
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppPicks,
      oppResolved: oppRes.resolvedPicks,
      ourOpenRoleProbs: ourRes.openRoleProbs,
      oppOpenRoleProbs: oppRes.openRoleProbs,
      unavailable: new Set(oppPicks),
      liveMacro: macro,
      model,
      locale: "en",
    })!;

    expect(intel.champion).toBe("Renekton");
    expect(intel.primaryRole).toBe("top");
    expect(intel.rosterMatches.some((m) => m.playerName === lyon.active_lineup.top.player_name)).toBe(true);
    expect(intel.junglerMacro).not.toBeNull();
    expect(intel.junglerMacro!.junglerName).toBe("Nocturne");
    expect(intel.junglerMacro!.startTopPct).toBeGreaterThanOrEqual(0);
    expect(intel.junglerMacro!.startTopPct).toBeLessThanOrEqual(100);
    expect(intel.synergyThreats.every((th) => th.lift >= 1.2)).toBe(true);

    // 3. Synthetic True Roster Flex vs Fake Flex detection
    const flexChamp = "Aurora";
    const synthFlexLineup = {
      ...lyon.active_lineup,
      top: {
        ...lyon.active_lineup.top,
        pool: [
          { champion: flexChamp, games: 5, wins: 4, raw_wr: 0.8, eb_wr: 0.65, wilson_90: [0.4, 0.95] as [number, number], avg_gd14: 240, recent_games: 2, recent_wins: 2, hot_streak: true, pocket_flex: false, tier: "comfort" as const },
        ],
      },
      mid: {
        ...lyon.active_lineup.mid,
        pool: [
          { champion: flexChamp, games: 6, wins: 4, raw_wr: 0.67, eb_wr: 0.6, wilson_90: [0.35, 0.88] as [number, number], avg_gd14: 180, recent_games: 2, recent_wins: 1, hot_streak: false, pocket_flex: false, tier: "comfort" as const },
        ],
      },
    };
    const flexRes = resolveTeamRolesAndFlex([flexChamp], model, lyon, synthFlexLineup, "en");
    const trueFlexIntel = buildOpponentLockInIntel({
      oppTeam: lyon,
      oppLineup: synthFlexLineup,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppPicks: [flexChamp],
      oppResolved: flexRes.resolvedPicks,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: flexRes.openRoleProbs,
      unavailable: new Set([flexChamp]),
      model,
      locale: "en",
    })!;
    expect(trueFlexIntel.verdict).toBe("true_roster_flex");
    expect(trueFlexIntel.rosterMatches).toHaveLength(2);

    // Fake Flex: meta flexes Top/Mid, but ONLY Mid plays it on this team
    const synthFakeLineup = {
      ...lyon.active_lineup,
      top: { ...lyon.active_lineup.top, pool: [] },
      mid: synthFlexLineup.mid,
    };
    const fakeRes = resolveTeamRolesAndFlex([flexChamp], model, lyon, synthFakeLineup, "en");
    const fakeFlexIntel = buildOpponentLockInIntel({
      oppTeam: lyon,
      oppLineup: synthFakeLineup,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppPicks: [flexChamp],
      oppResolved: fakeRes.resolvedPicks,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: fakeRes.openRoleProbs,
      unavailable: new Set([flexChamp]),
      model,
      locale: "en",
    })!;
    expect(fakeFlexIntel.verdict).toBe("fake_flex");
    expect(fakeFlexIntel.rosterMatches).toHaveLength(1);
  });
});

describe("Fearless Game 4 targeted-ban directive", () => {
  const result = (overrides: Partial<RolePinchStressResult> = {}): RolePinchStressResult => ({
    gameNumber: 4,
    role: "mid",
    teamName: "LYON",
    playerName: "Saint",
    banCount: 3,
    burnedPrior: ["Orianna", "Azir"],
    simulatedBans: [
      { champion: "Syndra", games: 8, wins: 5, wrPct: 63 },
      { champion: "Aurelion Sol", games: 6, wins: 3, wrPct: 50 },
      { champion: "Taliyah", games: 4, wins: 2, wrPct: 50 },
    ],
    survivingComfort: [],
    survivingFallback: [],
    severity: "broken",
    verdictLine: "",
    ...overrides,
  });

  it("reports how prior burns and three targeted bans close the proven pool in English and Turkish", () => {
    const closedPool = result();

    expect(formatRolePinchDirective(closedPool, "en")).toBe(
      "3 targeted bans close Saint (MID)'s proven 3+g pool by Game 4 — 0 proven picks left."
    );
    expect(formatRolePinchDirective(closedPool, "tr")).toBe(
      "3 hedef ban, Saint (ORT) oyuncusunun Maç 4'e kadar 3+ maçlık kanıtlı havuzunu kapatıyor — 0 kanıtlı seçim kaldı."
    );
  });

  it("counts only proven-pick bans when fewer than three targeted bans close a small pool", () => {
    const smallPool = result({
      simulatedBans: [
        { champion: "Syndra", games: 8, wins: 5, wrPct: 63 },
        { champion: "Fallback A", games: 2, wins: 1, wrPct: 50 },
        { champion: "Fallback B", games: 1, wins: 1, wrPct: 100 },
      ],
      survivingComfort: [],
    });

    expect(formatRolePinchDirective(smallPool, "en")).toBe(
      "1 targeted ban closes Saint (MID)'s proven 3+g pool by Game 4 — 0 proven picks left."
    );
    expect(formatRolePinchDirective(smallPool, "tr")).toBe(
      "1 hedef ban, Saint (ORT) oyuncusunun Maç 4'e kadar 3+ maçlık kanıtlı havuzunu kapatıyor — 0 kanıtlı seçim kaldı."
    );
  });

  it("reports surviving proven picks instead of claiming the pool is closed", () => {
    const openPool = result({
      simulatedBans: [
        { champion: "Syndra", games: 8, wins: 5, wrPct: 63 },
        { champion: "Aurelion Sol", games: 6, wins: 3, wrPct: 50 },
        { champion: "Taliyah", games: 4, wins: 2, wrPct: 50 },
      ],
      survivingComfort: [
        { champion: "Orianna", games: 5, wins: 3, wrPct: 60 },
        { champion: "Viktor", games: 3, wins: 2, wrPct: 67 },
      ],
      severity: "safe",
    });

    expect(formatRolePinchDirective(openPool, "en")).toBe(
      "3 targeted bans leave Saint (MID) with 2 proven picks by Game 4."
    );
    expect(formatRolePinchDirective(openPool, "tr")).toBe(
      "3 hedef ban sonrasında Maç 4'te Saint (ORT) için 2 kanıtlı seçim kalıyor."
    );
  });

  it("does not recommend bans when prior burns already exhausted the proven pool", () => {
    const alreadyExhausted = result({
      simulatedBans: [],
      survivingComfort: [],
      burnedPrior: ["Orianna", "Azir", "Syndra", "Aurelion Sol", "Taliyah"],
    });

    expect(formatRolePinchDirective(alreadyExhausted, "en")).toBe(
      "Saint (MID) enters Game 4 with no proven 3+g picks left — no targeted bans needed."
    );
    expect(formatRolePinchDirective(alreadyExhausted, "tr")).toBe(
      "Saint (ORT), Maç 4'e 3+ maçlık kanıtlı seçim kalmadan giriyor — hedef ban gerekmiyor."
    );
  });
});
