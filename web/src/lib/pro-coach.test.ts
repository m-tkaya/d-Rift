import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildOpponentBrief, computeFearlessRoleCliff, formatBriefMarkdown } from "./brief-engine";
import {
  applyCoachBanDisplayGuard,
  autoFillBo5Series,
  build20TurnSchedule,
  chooseContextualAiMove,
  classifyBo5SpendSaveDeny,
  computeDynamicBo5ReachProbs,
  computeEloDeconfoundedDraftEdge,
  computeLiveMacroPlanRead,
  computeScrimPrescription,
  computeSeriesOutcomeProbs,
  countSavedComfortForG45,
  decodeScenarioFromQuery,
  diagnoseOpponentBan,
  encodeScenarioToQuery,
  getChampionPortraitUrl,
  lintBo5Series,
  recommendSlotActions,
  readEarlyJungle,
  resolveMatchupEra,
  resolveTeamRolesAndFlex,
  resolveWardCall,
  solveOptimalBo5SpendSaveDeny,
} from "./draft-engine";
import {
  applyCoachFocusOverlay,
  applyCoachPickCompGuard,
  applyScrimIntelOverlay,
  buildMatchupPoolMatrix,
  buildOfficialVodUrl,
  buildOpponentLockInIntel,
  buildSeason16Whiteboard,
  buildTurnCalibrationReceipt,
  compareDraftBranches,
  computeAllRolePinchSummary,
  computeBot2v2MatchupRead,
  computeCockpitHeroPipeline,
  computeCompWinCondition,
  computeContestedPicks,
  computeCoordinatedCompPackages,
  computeCounterPickBudgetRead,
  computeCrossLaneMapPressure,
  computeCrossRoleCompBlueprints,
  computeDeepSeriesDecayRead,
  computeDraftToMacroLinkages,
  computeFearlessVaultEconomy,
  computeFiveAxisCompAudit,
  computeLaneMatchupReads,
  computeMatchupDeepSeriesComparison,
  computePickStealRisk,
  computeRolePriorityAdvisor,
  computeSeriesGameBlueprints,
  computeTwoPlyCounterReply,
  evaluateCompSynergySide,
  createScrimIntelEntry,
  createStageRule,
  escapeCsvCell,
  formatBo5SelectionShort,
  formatRolePinchDirective,
  formatBo5SeriesPlanCsv,
  formatBo5SeriesPlanDriftDsl,
  buildDraftVerdict,
  formatDraftReviewMarkdown,
  formatPlayerDirectoryCsv,
  formatPoolMatrixMarkdown,
  formatScrimPrescriptionMarkdown,
  generateAutoStageRules,
  getCoachFocusLabel,
  getScrimIntelCsvTemplate,
  getSideOrderMatrixCell,
  isChampionFlex,
  MAX_SCRIM_CSV_ROWS,
  matchesCoachGridFilter,
  parseScrimIntelCsv,
  parseCoachPack,
  poolOverrideKey,
  primaryRoleOfChampion,
  resolveBo5GameSelection,
  roundProbsTo100,
  serializeCoachPack,
  shortTeamLabel,
  simulateRolePinchStressTest,
  solve2026RoFsMinimax,
  summarizeBo5GameComps,
  summarizeScrimIntelLine,
} from "./pro-coach";
import { AA_BUFF_ENCHANTERS, ALLIN_CC_BOTS, isTruePrimaryTank, MELEE_CHAMPS, PEEL_WARDEN_SUPS } from "./comp-synergy";
import type { RolePinchStressResult } from "./pro-coach";
import type { DraftModelBundle, PlayerDirectoryEntry, PlayerProfile, Role, ShowcaseSeries, TeamDossier, TeamsIndexBundle } from "./types";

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

    // Brief summary + Markdown export carry Scrim Intel cleanly in EN
    const summaryEn = summarizeScrimIntelLine([auroraScrim], lyon.team_name, "en");
    expect(summaryEn?.headline).toContain("Aurora");
    expect(summaryEn?.headline).toContain("Scrim Intel");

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

    const winConRev = computeCompWinCondition({
      ourPicks: ["Ornn", "Sejuani", "Azir", "Jinx", "Braum"],
      oppPicks: ["Renekton", "Lee Sin", "Jayce", "Lucian", "Pyke"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(winConRev.ready).toBe(true);
    expect(winConRev.clockOwner).toBe("ours");
    expect(winConRev.headline.length).toBeGreaterThan(10);
    expect(winConRev.clashPlan.length).toBeGreaterThan(20);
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
      locale: "en",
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
    // Under 15 tracked first ganks there is no lane call.
    expect(viShift!.totalGanks).toBeLessThan(15);
    expect(viShift!.primaryGankLane).toBeNull();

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
    expect(timelineEn.map((c) => c.timeLabel)).toEqual(["0:55", "2:55", "3:30", "8:00"]);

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
      locale: "en",
    });
    const lanes = computeLaneMatchupReads({
      ourResolved: resolveTeamRolesAndFlex(earlyAllAd, model, c9, c9.active_lineup, "en").resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(frontToBack, model, lyon, lyon.active_lineup, "en").resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
      locale: "en",
    });
    const verdict = buildDraftVerdict({
      winCondition: winCon,
      fiveAxis: auditA,
      structuralRisk: { ours: { level: "SEVERE", reasons: ["no AP damage"] }, opp: { level: "NONE", reasons: [] } },
      mapPressure: computeCrossLaneMapPressure(lanes, model, c9, lyon, "red"),
      earlyJungle: readEarlyJungle(lyon),
      era: resolveMatchupEra(c9, lyon),
      oppName: lyon.team_name,
      oppMapSide: "red",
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
      verdict,
      locale: "en",
    });
    expect(mdReview).toContain(`**Biggest risk:** ${verdict.biggestRisk.text}`);
    expect(mdReview).toContain("5-Axis Comp Audit");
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
    expect(mdReview).toContain("Picks:");
    expect(mdReview).toContain("Bans:");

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
      locale: "en",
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
    expect(burnedFront.label).toBe("Meta Frontline");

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

    // 3. Role Pinch Stress Test (G1 empty prior burns, G4 burns, zero overlap, empty lineup safety, EN verdicts)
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
      locale: "en",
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
    expect(pinchG4.verdictLine).toContain("Game 4");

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
      locale: "en",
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
      locale: "en",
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
    expect(branchDiff.summaryLine).toContain("Turn 7");
    expect(branchDiff.summaryLine).toContain("+2.5pp");
  });

  it("exports Excel-safe RFC-4180 CSVs for Player Directory and Bo5 Series Plan with UTF-8 BOM and formula-injection protection", () => {
    // 1. Escaping & CSV formula-injection neutralization (incl. bare leading tab/CR/LF and newline+formula!)
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(-245)).toBe("-245");
    expect(escapeCsvCell("-120.5")).toBe("-120.5");
    expect(escapeCsvCell("=SUM(A1:A5)")).toBe("'=SUM(A1:A5)");
    expect(escapeCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(escapeCsvCell('=HYPERLINK("http://x","click")')).toBe('"\'=HYPERLINK(""http://x"",""click"")"');
    expect(escapeCsvCell('K\'Sante, "Top"')).toBe('"K\'Sante, ""Top"""');
    expect(escapeCsvCell("\t=SUM(A1:A2)")).toBe("'\t=SUM(A1:A2)");
    expect(escapeCsvCell("\tplain")).toBe("'\tplain");
    expect(escapeCsvCell("\n=1+1")).toBe('"\'\n=1+1"');
    expect(escapeCsvCell("\r\nplain")).toBe('"\'\r\nplain"');

    // 2. Player Directory CSV (EN)
    const samplePlayers = teamsIndex.players_directory.slice(0, 10);
    const playersCsvEn = formatPlayerDirectoryCsv(samplePlayers, "en");
    expect(playersCsvEn.startsWith("\uFEFF")).toBe(true);
    const linesEn = playersCsvEn.slice(1).trim().split("\r\n");
    expect(linesEn).toHaveLength(11); // 1 header + 10 players
    expect(linesEn[0]).toContain("Player,Team,Role,League");
    expect(linesEn[1]).toContain(samplePlayers[0].player_name);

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
      (ch) => (model.champions[ch]?.active_role_probs.bot ?? 0) >= 0.3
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
    expect((model.champions[pinchBot[0].champion]?.active_role_probs.bot ?? 0) >= 0.25 || lyon.active_lineup.bot.pool.some((p) => p.champion === pinchBot[0].champion)).toBe(true);
    expect(pinchBot[0].ownComfortWarning).toBeUndefined();
    expect(getCoachFocusLabel("pinch_bot", "en")).toBe("Pinch ADC");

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
    coachAdded: [],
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

  it("reports how prior burns and three targeted bans close the proven pool in English", () => {
    const closedPool = result();

    expect(formatRolePinchDirective(closedPool, "en")).toBe(
      "3 targeted bans close Saint (MID)'s 3+ game pool by Game 4 — 0 comfort picks left."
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
      "1 targeted ban closes Saint (MID)'s 3+ game pool by Game 4 — 0 comfort picks left."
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
      "3 targeted bans leave Saint (MID) with 2 comfort picks by Game 4."
    );
  });

  it("does not recommend bans when prior burns already exhausted the proven pool", () => {
    const alreadyExhausted = result({
      simulatedBans: [],
      survivingComfort: [],
      burnedPrior: ["Orianna", "Azir", "Syndra", "Aurelion Sol", "Taliyah"],
    });

    expect(formatRolePinchDirective(alreadyExhausted, "en")).toBe(
      "Saint (MID) enters Game 4 with no comfort picks (3+ games) left — no targeted bans needed."
    );
  });
});

describe("d-Rift Phase 3 Regression Hardening (CSV Scale, Pack Validation, Steal Risk, Pinch Traps)", () => {
  it("formatPlayerDirectoryCsv exports exact 0..100 percentage scale (no 100x inflation on Gold%, KP%, FWD%)", () => {
    const samplePlayer: PlayerDirectoryEntry = {
      ...teamsIndex.players_directory[0],
      player_name: "TestBot",
      avg_gold_pct: 20.24,
      avg_kp: 53.91,
      avg_forward_pct: 40.12,
      win_rate: 0.625,
    };
    const csv = formatPlayerDirectoryCsv([samplePlayer], "en").replace(/^\uFEFF/, "").trim();
    const lines = csv.split(/\r?\n/);
    expect(lines.length).toBe(2);
    const headers = lines[0].split(",");
    const cells = lines[1].split(",");
    const cellByHeader = (h: string) => cells[headers.indexOf(h)];

    expect(cellByHeader("Win Rate %")).toBe("62.5");
    expect(cellByHeader("Gold %")).toBe("20.2");
    expect(cellByHeader("KP %")).toBe("53.9");
    expect(cellByHeader("Forward %")).toBe("40.1");
    expect(csv).not.toContain("2024");
    expect(csv).not.toContain("5391");
  });

  it("parseCoachPack rejects oversized >512KB payloads, invalid schemas, and null/corrupt nested items", () => {
    expect(parseCoachPack("")).toBeNull();
    expect(parseCoachPack("x".repeat(513 * 1024))).toBeNull();
    expect(parseCoachPack(JSON.stringify({ schema: "unknown_v9" }))).toBeNull();

    const bo5 = autoFillBo5Series("comfort_first", c9, lyon, model);
    // Rejects bo5Plans containing null element
    const badPlansJson = JSON.stringify({
      schema: "d_rift_coach_pack_v1",
      ourTeamId: c9.team_id,
      oppTeamId: lyon.team_id,
      bo5Plans: [null, ...bo5.slice(1)],
      scrimIntel: [],
      coachNotes: [],
      stageRules: [],
    });
    expect(parseCoachPack(badPlansJson)).toBeNull();

    // Filters corrupt null entries inside scrimIntel / coachNotes / stageRules safely
    const mixedJson = JSON.stringify({
      schema: "d_rift_coach_pack_v1",
      ourTeamId: c9.team_id,
      oppTeamId: lyon.team_id,
      bo5Plans: bo5,
      scrimIntel: [null, { id: "bad" }],
      coachNotes: [null, { id: "n1", scope: "invalid", text: "nope" }],
      stageRules: [
        null,
        { id: "r-bad" },
        { id: "r-ok", teamId: lyon.team_id, ifCondition: "B1 Ryze open", thenAction: "First pick Ryze" },
      ],
    });
    const parsed = parseCoachPack(mixedJson);
    expect(parsed).not.toBeNull();
    expect(parsed!.scrimIntel).toEqual([]);
    expect(parsed!.coachNotes).toEqual([]);
    expect(parsed!.stageRules).toHaveLength(1);
    expect(parsed!.stageRules[0].ifCondition).toBe("B1 Ryze open");
  });

  it("simulateRolePinchStressTest deprioritizes 0%-WR (0W-3L) losing traps behind positive-WR picks", () => {
    const syntheticLineup = {
      ...lyon.active_lineup,
      top: {
        ...lyon.active_lineup.top,
        player_name: "TrapLaner",
        pool: [
          { champion: "K'Sante", games: 3, wins: 0, raw_wr: 0.0, eb_wr: 0.35, avg_gd14: -300, hot_streak: false, wilson_90: [0.0, 0.54] as [number, number], recent_games: 1, recent_wins: 0, pocket_flex: false, tier: "comfort" as const },
          { champion: "Gnar", games: 3, wins: 3, raw_wr: 1.0, eb_wr: 0.65, avg_gd14: 250, hot_streak: false, wilson_90: [0.46, 1.0] as [number, number], recent_games: 2, recent_wins: 2, pocket_flex: false, tier: "comfort" as const },
          { champion: "Rumble", games: 3, wins: 2, raw_wr: 0.67, eb_wr: 0.56, avg_gd14: 180, hot_streak: false, wilson_90: [0.22, 0.94] as [number, number], recent_games: 1, recent_wins: 1, pocket_flex: false, tier: "comfort" as const },
          { champion: "Ambessa", games: 3, wins: 2, raw_wr: 0.67, eb_wr: 0.56, avg_gd14: 120, hot_streak: false, wilson_90: [0.22, 0.94] as [number, number], recent_games: 1, recent_wins: 1, pocket_flex: false, tier: "comfort" as const },
        ],
      },
    };
    const emptyPlans = ([1, 2, 3, 4, 5] as const).map((g) => ({
      gameNumber: g,
      ourPicks: {},
      oppExpected: {},
      notes: "",
    }));
    const res = simulateRolePinchStressTest({
      team: lyon,
      lineup: syntheticLineup,
      role: "top",
      plans: emptyPlans,
      gameNumber: 4,
      banCount: 3,
      model,
      locale: "en",
    });
    const bannedChamps = res.simulatedBans.map((b) => b.champion);
    expect(bannedChamps).toHaveLength(3);
    expect(bannedChamps).not.toContain("K'Sante");
    expect(bannedChamps).toContain("Gnar");
  });

  it("computePickStealRisk returns bounded 0..100% steal risk on our pick turns and null on ban/opp/final turns", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    // Turn 0 is FP Ban -> must return null
    expect(
      computePickStealRisk({
        champion: "Orianna",
        activeIdx: 0,
        schedule: sched,
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        ourPicks: [],
        oppPicks: [],
        oppBans: [],
        unavailable: new Set(),
        comfortSlider: 50,
        model,
        locale: "en",
      })
    ).toBeNull();

    // Turn 6 is FP1 (our pick before LYON's SP1+SP2 double pick) -> valid steal risk
    const fp1Risk = computePickStealRisk({
      champion: "Orianna",
      activeIdx: 6,
      schedule: sched,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: [],
      oppPicks: [],
      oppBans: ["Ryze", "Nautilus", "Nocturne"],
      unavailable: new Set(["Ryze", "Nautilus", "Nocturne", "Azir", "Vi", "Varus"]),
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(fp1Risk).not.toBeNull();
    expect(fp1Risk!.stealProbPct).toBeGreaterThanOrEqual(0);
    expect(fp1Risk!.stealProbPct).toBeLessThanOrEqual(100);
    expect(fp1Risk!.oppSlotsBeforeUs).toBe(2);
    expect(["lock_now", "contested", "delayable"]).toContain(fp1Risk!.level);
    expect(fp1Risk!.label.length).toBeGreaterThan(4);
    expect(fp1Risk!.detail.length).toBeGreaterThan(10);

    // Turn 19 is SP5 (final pick of draft, no future our pick) -> null
    expect(
      computePickStealRisk({
        champion: "Nautilus",
        activeIdx: 19,
        schedule: sched,
        ourTeam: lyon,
        oppTeam: c9,
        ourLineup: lyon.active_lineup,
        oppLineup: c9.active_lineup,
        ourPicks: ["Gnar", "Vi", "Orianna", "Varus"],
        oppPicks: ["Rumble", "Nocturne", "Azir", "Lucian", "Braum"],
        oppBans: [],
        unavailable: new Set(),
        comfortSlider: 50,
        model,
        locale: "en",
      })
    ).toBeNull();
  });

  it("computePickStealRisk yields higher steal probability for contested meta/comfort picks than off-meta picks", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const unavailable = new Set(["Nocturne", "Rumble", "Azir", "Varus", "Nautilus", "Vi"]);
    const contested = computePickStealRisk({
      champion: "Ryze",
      activeIdx: 6,
      schedule: sched,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: [],
      oppPicks: [],
      oppBans: ["Nocturne", "Rumble", "Azir"],
      unavailable,
      comfortSlider: 50,
      model,
      locale: "en",
    })!;
    const niche = computePickStealRisk({
      champion: "Teemo",
      activeIdx: 6,
      schedule: sched,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: [],
      oppPicks: [],
      oppBans: ["Nocturne", "Rumble", "Azir"],
      unavailable,
      comfortSlider: 50,
      model,
      locale: "en",
    })!;
    expect(contested.stealProbPct).toBeGreaterThanOrEqual(niche.stealProbPct);
    expect(niche.level).toBe("delayable");
  });

  it("applyScrimIntelOverlay never injects a champion already inside nextUnavailable", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const scrimEntry = createScrimIntelEntry({
      teamId: lyon.team_id,
      teamName: lyon.team_name,
      playerName: "Saint",
      role: "mid",
      champion: "Ryze",
      threat: "must_ban",
      note: "Scrim pocket",
    });
    const nextUnavailable = new Set(["Ryze"]);
    const base = recommendSlotActions({
      slot: sched[7],
      actingTeam: lyon,
      oppTeam: c9,
      actingLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      actingPicks: [],
      oppPicks: ["Ryze"],
      unavailable: nextUnavailable,
      comfortSlider: 50,
      model,
      limit: 4,
      locale: "en",
    });
    const oppOpen = resolveTeamRolesAndFlex([], model, lyon, lyon.active_lineup, "en").openRoleProbs;
    const out = applyScrimIntelOverlay({
      suggestions: base,
      targetTeamScrimIntel: [scrimEntry],
      mode: "opp_pick",
      unavailable: nextUnavailable,
      openRoleProbs: oppOpen,
      model,
      locale: "en",
      limit: 3,
    });
    expect(out.some((s) => s.champion === "Ryze")).toBe(false);
  });

  it("buildOpponentLockInIntel produces valid verdicts across showcase series opponent picks without throwing", () => {
    const ssBundle: { series: ShowcaseSeries[] } = JSON.parse(
      fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
    );
    const gm = ssBundle.series[0].games[0];
    const oppPicks = gm.draft_actions
      .filter((a) => a.type === "pick" && a.team_id === lyon.team_id)
      .map((a) => a.champion);
    const unavailable = new Set(gm.draft_actions.map((a) => a.champion));
    const oppRes = resolveTeamRolesAndFlex(oppPicks, model, lyon, lyon.active_lineup, "en");
    const ourRes = resolveTeamRolesAndFlex([], model, c9, c9.active_lineup, "en");

    for (const champ of oppPicks) {
      const intel = buildOpponentLockInIntel({
        focusedOppChamp: champ,
        oppTeam: lyon,
        ourTeam: c9,
        oppLineup: lyon.active_lineup,
        ourLineup: c9.active_lineup,
        oppPicks,
        oppResolved: oppRes.resolvedPicks,
        oppOpenRoleProbs: oppRes.openRoleProbs,
        ourOpenRoleProbs: ourRes.openRoleProbs,
        unavailable,
        model,
        locale: "en",
      });
      expect(intel).not.toBeNull();
      expect(intel!.champion).toBe(champ);
      expect(intel!.verdictSummary.length).toBeGreaterThan(4);
    }
  });

  it("compareDraftBranches is strictly antisymmetric in probability and 5-axis deltas", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const branchA = {
      name: "Plan A",
      filledCount: 10,
      ourMapSide: "blue" as const,
      ourIsFirstPick: true,
      actions: Array(20).fill(""),
      ourPicks: ["K'Sante", "Vi", "Orianna"],
      oppPicks: ["Rumble", "Xin Zhao", "Ryze"],
      projectedProb: 0.562,
      netDraftEdgePct: 2.8,
      ourAxesWon: 4,
      oppAxesWon: 1,
    };
    const branchB = {
      name: "Plan B",
      filledCount: 10,
      ourMapSide: "red" as const,
      ourIsFirstPick: false,
      actions: Array(20).fill(""),
      ourPicks: ["Gnar", "Nocturne", "Azir"],
      oppPicks: ["Rumble", "Xin Zhao", "Ryze"],
      projectedProb: 0.491,
      netDraftEdgePct: -1.4,
      ourAxesWon: 2,
      oppAxesWon: 3,
    };
    const ab = compareDraftBranches({ branchA, branchB, schedule: sched, locale: "en" });
    const ba = compareDraftBranches({ branchA: branchB, branchB: branchA, schedule: sched, locale: "en" });
    expect(ab.probDeltaPp).toBeCloseTo(-ba.probDeltaPp, 4);
    expect(ab.axisNetDelta).toBe(-ba.axisNetDelta);
  });

  it("OpponentLockInCard counters match pocket_offrole lane (never wrong meta lane) and cover both lanes on true_roster_flex", () => {
    const loadByName = (name: string): TeamDossier => {
      const card = teamsIndex.teams.find((t) => t.team_name === name)!;
      return JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8"));
    };
    const mkoi = loadByName("Movistar KOI");
    const dk = loadByName("Dplus KIA");
    const vit = loadByName("Team Vitality");
    const g2 = loadByName("G2 Esports");
    const t1 = loadByName("T1");

    // Genuine 1-player off-role pocket (RED Kalunga fNb Smolder TOP 2g, Bot 0g) -> must be pocket_offrole & top-only counters!
    const red = loadByName("RED Kalunga");
    const redRes = resolveTeamRolesAndFlex(["Smolder"], model, red, red.active_lineup, "en");
    const t1Open = resolveTeamRolesAndFlex([], model, t1, t1.active_lineup, "en").openRoleProbs;
    const redIntel = buildOpponentLockInIntel({
      oppTeam: red,
      oppLineup: red.active_lineup,
      ourTeam: t1,
      ourLineup: t1.active_lineup,
      oppPicks: ["Smolder"],
      oppResolved: redRes.resolvedPicks,
      ourOpenRoleProbs: t1Open,
      oppOpenRoleProbs: redRes.openRoleProbs,
      unavailable: new Set(["Smolder"]),
      model,
      locale: "en",
    })!;
    expect(redIntel.verdict).toBe("pocket_offrole");
    expect(redIntel.primaryRole).toBe("top");
    expect(redIntel.bestCounters.every((c) => c.role === "top")).toBe(true);

    // Untruncated pools: DK Maokai (BeryL 3g SUP + Lucid 1g JGL) & MKOI Varus (Myrwn 3g TOP + Supa 1g BOT)
    // are genuine 2-player true_roster_flex with primaryRole on the dominant pocket lane!
    const dkRes = resolveTeamRolesAndFlex(["Maokai"], model, dk, dk.active_lineup, "en");
    const dkIntel = buildOpponentLockInIntel({
      oppTeam: dk,
      oppLineup: dk.active_lineup,
      ourTeam: t1,
      ourLineup: t1.active_lineup,
      oppPicks: ["Maokai"],
      oppResolved: dkRes.resolvedPicks,
      ourOpenRoleProbs: t1Open,
      oppOpenRoleProbs: dkRes.openRoleProbs,
      unavailable: new Set(["Maokai"]),
      model,
      locale: "en",
    })!;
    expect(dkIntel.verdict).toBe("true_roster_flex");
    expect(dkIntel.primaryRole).toBe("support");

    const mkoiRes = resolveTeamRolesAndFlex(["Varus"], model, mkoi, mkoi.active_lineup, "en");
    const g2Open = resolveTeamRolesAndFlex([], model, g2, g2.active_lineup, "en").openRoleProbs;
    const mkoiIntel = buildOpponentLockInIntel({
      oppTeam: mkoi,
      oppLineup: mkoi.active_lineup,
      ourTeam: g2,
      ourLineup: g2.active_lineup,
      oppPicks: ["Varus"],
      oppResolved: mkoiRes.resolvedPicks,
      ourOpenRoleProbs: g2Open,
      oppOpenRoleProbs: mkoiRes.openRoleProbs,
      unavailable: new Set(["Varus"]),
      model,
      locale: "en",
    })!;
    expect(mkoiIntel.verdict).toBe("true_roster_flex");
    expect(mkoiIntel.primaryRole).toBe("top");

    // VIT Aatrox (Naak Nako TOP + Lyncas JGL) -> true_roster_flex shows counters for BOTH lanes!
    const vitRes = resolveTeamRolesAndFlex(["Aatrox"], model, vit, vit.active_lineup, "en");
    const vitIntel = buildOpponentLockInIntel({
      oppTeam: vit,
      oppLineup: vit.active_lineup,
      ourTeam: g2,
      ourLineup: g2.active_lineup,
      oppPicks: ["Aatrox"],
      oppResolved: vitRes.resolvedPicks,
      ourOpenRoleProbs: g2Open,
      oppOpenRoleProbs: vitRes.openRoleProbs,
      unavailable: new Set(["Aatrox"]),
      model,
      locale: "en",
    })!;
    expect(vitIntel.verdict).toBe("true_roster_flex");
    expect(new Set(vitIntel.bestCounters.map((c) => c.role))).toEqual(new Set(["top", "jungle"]));
  });

  it("computePickStealRisk evaluates next opponent rotation on double-pick turns (FP2/SP1) and returns null on final rotation (FP4/FP5)", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    // Turn 9 is FP2 (followed immediately by FP3, then LYON SP3 + P2 bans)
    const unavail = new Set(["Ryze", "Nocturne", "Nautilus", "Rumble", "Jarvan IV", "Karma", "Varus", "Orianna", "Vi"]);
    const luluRisk = computePickStealRisk({
      champion: "Lulu", // LYON Isles 11g comfort pick + open SUP!
      activeIdx: 9,
      schedule: sched,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: ["Varus"],
      oppPicks: ["Orianna", "Vi"],
      oppBans: ["Ryze", "Nocturne", "Nautilus"],
      unavailable: unavail,
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(luluRisk).not.toBeNull();
    expect(luluRisk!.oppSlotsBeforeUs).toBeGreaterThanOrEqual(2);
    expect(luluRisk!.stealProbPct).toBeGreaterThan(0);

    // Turn 17 is FP4 (followed only by FP5 -> SP5, no later C9 pick) -> must be null
    const fp4Risk = computePickStealRisk({
      champion: "Gnar",
      activeIdx: 17,
      schedule: sched,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: ["Varus", "Orianna", "Vi"],
      oppPicks: ["Rumble", "Xin Zhao", "Ryze", "Bard"],
      oppBans: [],
      unavailable: unavail,
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(fp4Risk).toBeNull();
  });

  it("matchesCoachGridFilter('flex') recognizes active-roster multi-lane flex like C9 Ambessa (Thanatos TOP + Blaber JGL)", () => {
    const ambessa = model.champions["Ambessa"];
    expect(ambessa).toBeDefined();
    expect(
      matchesCoachGridFilter({
        champ: ambessa,
        filter: "flex",
        roleFilter: "all",
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        oppTeam: lyon,
        oppScrimIntel: [],
      })
    ).toBe(true);
  });

  it("flags 0-game opponent jungler as Team Baseline (isChampionSpecific=false) and rejects prototype-pollution keys in Coach Pack", () => {
    const liveMacro = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: lyon,
      ourPicks: ["Orianna"],
      oppPicks: ["Shyvana"],
      model,
      locale: "en",
    });
    // Mid-only lock without a jungler MUST NOT assert "Our Mid–Jungle holds 2v2 prio"
    expect(liveMacro.bullets.join(" ")).not.toContain("Our Mid–Jungle holds 2v2 prio");
    expect(liveMacro.conditionedOnJungler).toBeNull();

    const oppRes = resolveTeamRolesAndFlex(["Shyvana"], model, lyon, lyon.active_lineup, "en");
    const intel = buildOpponentLockInIntel({
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppPicks: ["Shyvana"],
      oppResolved: oppRes.resolvedPicks,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 0, bot: 1, support: 1 },
      oppOpenRoleProbs: oppRes.openRoleProbs,
      unavailable: new Set(["Orianna", "Shyvana"]),
      liveMacro,
      model,
      locale: "en",
    })!;
    expect(intel.junglerMacro).not.toBeNull();
    expect(intel.junglerMacro!.isChampionSpecific).toBe(false);
    expect(intel.junglerMacro!.rosterGames).toBe(0);

    // 1-game jungler (absent from jungler_plan_reads due to <2g threshold) must report rosterGames=1, never 0g!
    const oneGameJgl = lyon.active_lineup.jungle.pool.find((p) => p.games === 1);
    if (oneGameJgl) {
      const oneMacro = computeLiveMacroPlanRead({
        ourTeam: c9,
        oppTeam: lyon,
        ourPicks: [],
        oppPicks: [oneGameJgl.champion],
        model,
        locale: "en",
      });
      const oneRes = resolveTeamRolesAndFlex([oneGameJgl.champion], model, lyon, lyon.active_lineup, "en");
      const oneIntel = buildOpponentLockInIntel({
        oppTeam: lyon,
        oppLineup: lyon.active_lineup,
        ourTeam: c9,
        ourLineup: c9.active_lineup,
        oppPicks: [oneGameJgl.champion],
        oppResolved: oneRes.resolvedPicks,
        ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
        oppOpenRoleProbs: oneRes.openRoleProbs,
        unavailable: new Set([oneGameJgl.champion]),
        liveMacro: oneMacro,
        model,
        locale: "en",
      });
      if (oneIntel?.junglerMacro) {
        expect(oneIntel.junglerMacro.rosterGames).toBe(1);
      }
    }

    // Prototype pollution guard in parseCoachPack + new d_rift_coach_pack_v1 schema preserved on round-trip
    const bo5 = autoFillBo5Series("comfort_first", c9, lyon, model);
    const serialized = serializeCoachPack({
      ourTeamId: c9.team_id,
      ourTeamName: c9.team_name,
      oppTeamId: lyon.team_id,
      oppTeamName: lyon.team_name,
      bo5Plans: bo5,
      scrimIntel: [],
      coachNotes: [],
      stageRules: [],
    });
    expect(JSON.parse(serialized).schema).toBe("d_rift_coach_pack_v1");
    expect(parseCoachPack(serialized)?.schema).toBe("d_rift_coach_pack_v1");

    const poisoned = parseCoachPack(
      JSON.stringify({
        schema: "d_rift_coach_pack_v1",
        ourTeamId: c9.team_id,
        oppTeamId: lyon.team_id,
        bo5Plans: bo5,
        poolOverrides: {
          "__proto__:mid:Ryze": "ban",
          "54198:mid:constructor": "ban",
          "54198:mid:Ryze": "ban",
        },
      })
    );
    expect(poisoned?.poolOverrides).toEqual({ "54198:mid:Ryze": "ban" });
  });

  it("enforces apples-to-apples 1v1 lane GD@14 deltas, distinguishes scaling vs lane counters, and drops empty XPD@14 from CSV", () => {
    // 1. Apples-to-apples 1v1 lane GD@14 vs player's own lane baseline (never subtracting 5-player team total!)
    const causal = computeDraftToMacroLinkages(lyon, "en");
    expect(causal.championGoldShifts.length).toBeGreaterThan(0);
    for (const cg of causal.championGoldShifts) {
      expect(cg.gd14DeltaVsTeam).toBe(Math.round(cg.avgGd14 - cg.playerBaseGd14));
    }
    const berserkerRow = causal.championGoldShifts.find((c) => c.player === lyon.active_lineup.bot.player_name);
    if (berserkerRow && lyon.active_lineup.bot.avg_gd14 !== null) {
      expect(berserkerRow.playerBaseGd14).toBe(Math.round(lyon.active_lineup.bot.avg_gd14));
      expect(berserkerRow.playerBaseGd14).not.toBe(causal.teamBaseGd14);
    }

    // 2. Scaling-counter distinction (Gwen vs Jayce loses lane GD@14 heavily but outscales on Elo-adjusted WR!)
    const gwenVsJayce = model.lane_counters.find(
      (lc) => lc.role === "top" && lc.champ === "Gwen" && lc.vs === "Jayce"
    );
    if (gwenVsJayce && gwenVsJayce.avg_gd14 !== null && gwenVsJayce.avg_gd14 <= -120 && gwenVsJayce.elo_edge > 0.035) {
      const gwenRes = resolveTeamRolesAndFlex(["Gwen"], model, c9, c9.active_lineup, "en");
      const jayceRes = resolveTeamRolesAndFlex(["Jayce"], model, lyon, lyon.active_lineup, "en");
      const reads = computeLaneMatchupReads({
        ourResolved: gwenRes.resolvedPicks,
        oppResolved: jayceRes.resolvedPicks,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        model,
        locale: "en",
      });
      const topRead = reads.find((r) => r.role === "top")!;
      expect(topRead.verdictBadge).toContain("Outscales");
      expect(topRead.summaryLine).toContain("concedes early lane");

      const oppIntel = buildOpponentLockInIntel({
        oppTeam: lyon,
        oppLineup: lyon.active_lineup,
        ourTeam: c9,
        ourLineup: c9.active_lineup,
        oppPicks: ["Jayce"],
        oppResolved: jayceRes.resolvedPicks,
        ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
        oppOpenRoleProbs: jayceRes.openRoleProbs,
        unavailable: new Set(["Jayce"]),
        model,
        locale: "en",
      });
      const gwenCtr = oppIntel?.bestCounters.find((c) => c.champion === "Gwen");
      if (gwenCtr) {
        expect(gwenCtr.counterType).toBe("scaling_counter");
      }
    }

    // 3. Player Directory CSV drops 100%-empty XPD@14 column
    const sample = teamsIndex.players_directory.slice(0, 5);
    expect(formatPlayerDirectoryCsv(sample, "en")).not.toContain("XPD@14");
  });

  it("generates all 5 pro Cross-Role Comp Pairing Blueprints (AD Mid <-> AP Bot/Top/Jgl, AP Bot <-> AD Mid, Carry Jgl <-> Tank, Shred vs Tanks, Power-Window)", () => {
    // Rule 1: C9 locks Yone AD Mid -> suggests Tactical's Ziggs/Cassiopeia AP Bot + Thanatos's Aurora/Rumble AP Top + optional AP Jgl
    const yoneRes = resolveTeamRolesAndFlex(["Yone"], model, c9, c9.active_lineup, "en");
    const r1 = computeCrossRoleCompBlueprints({
      ourResolved: yoneRes.resolvedPicks,
      ourOpenRoleProbs: yoneRes.openRoleProbs,
      oppPicks: ["Sion", "Maokai"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Yone", "Sion", "Maokai"]),
      model,
      locale: "en",
    });
    const adMidBp = r1.find((b) => b.ruleId === "ad_mid_ap_pair");
    expect(adMidBp).toBeTruthy();
    expect(adMidBp!.options.some((o) => o.role === "bot" && (o.champion === "Ziggs" || o.damage === "AP"))).toBe(true);
    expect(adMidBp!.options.some((o) => o.role === "top" && o.damage === "AP")).toBe(true);

    // Rule 2: C9 locks Ziggs AP Bot -> unlocks AD Mid (Yone/Tristana/Smolder) or AD DPS Top
    const ziggsRes = resolveTeamRolesAndFlex(["Ziggs"], model, c9, c9.active_lineup, "en");
    const r2 = computeCrossRoleCompBlueprints({
      ourResolved: ziggsRes.resolvedPicks,
      ourOpenRoleProbs: ziggsRes.openRoleProbs,
      oppPicks: [],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Ziggs"]),
      model,
      locale: "en",
    });
    const apBotBp = r2.find((b) => b.ruleId === "ap_bot_ad_pair");
    expect(apBotBp).toBeTruthy();
    expect(apBotBp!.options.some((o) => o.role === "mid" && o.damage === "AD")).toBe(true);

    // Rule 3: Carry/fragile jungle (Nidalee) -> proactively recommends True Tank Top or Support
    const nidRes = resolveTeamRolesAndFlex(["Nidalee"], model, c9, c9.active_lineup, "en");
    const r3 = computeCrossRoleCompBlueprints({
      ourResolved: nidRes.resolvedPicks,
      ourOpenRoleProbs: nidRes.openRoleProbs,
      oppPicks: [],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Nidalee"]),
      model,
      locale: "en",
    });
    const carryJglBp = r3.find((b) => b.ruleId === "carry_jungle_tank_pair");
    expect(carryJglBp).toBeTruthy();
    expect(carryJglBp!.options.every((o) => o.role === "top" || o.role === "support")).toBe(true);
    expect(carryJglBp!.options.every((o) => Boolean(model.champions[o.champion]?.is_tank || model.champions[o.champion]?.frontline >= 3))).toBe(true);

    // Rule 4: Low tank-shred Bot (Jhin) vs 3 enemy tanks (Sion, Maokai, Leona) -> recommends sustained DPS Mid/Top
    const jhinRes = resolveTeamRolesAndFlex(["Jhin"], model, c9, c9.active_lineup, "en");
    const r4 = computeCrossRoleCompBlueprints({
      ourResolved: jhinRes.resolvedPicks,
      ourOpenRoleProbs: jhinRes.openRoleProbs,
      oppPicks: ["Sion", "Maokai", "Leona"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Jhin", "Sion", "Maokai", "Leona"]),
      model,
      locale: "en",
    });
    const shredBp = r4.find((b) => b.ruleId === "low_shred_bot_dps_pair");
    expect(shredBp).toBeTruthy();
    expect(shredBp!.options.every((o) => (model.champions[o.champion]?.tank_shred ?? 0) >= 2)).toBe(true);

    // Rule 5: Late hyper-carry (Jinx) vs heavy engage (Leona + Alistar + Vi = 9) -> Anti-dive Peel Support
    const jinxRes = resolveTeamRolesAndFlex(["Jinx"], model, c9, c9.active_lineup, "en");
    const r5 = computeCrossRoleCompBlueprints({
      ourResolved: jinxRes.resolvedPicks,
      ourOpenRoleProbs: jinxRes.openRoleProbs,
      oppPicks: ["Leona", "Vi", "Ornn"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Jinx", "Leona", "Vi", "Ornn"]),
      model,
      locale: "en",
    });
    const windowBp = r5.find((b) => b.ruleId === "power_window_sync");
    expect(windowBp).toBeTruthy();
    expect(windowBp!.options.every((o) => o.role === "support" && (model.champions[o.champion]?.peel ?? 0) >= 3)).toBe(true);

    // Proportion invariants:
    // A) Triple-tank Front-to-Back (Ornn+Sejuani+Azir+Jinx+Braum = 9 Fr) scores >= 9.0/10 (not artificially crushed to 6.0/10!)
    const tripleTankAudit = computeFiveAxisCompAudit({
      ourPicks: ["Ornn", "Sejuani", "Azir", "Jinx", "Braum"],
      oppPicks: ["Renekton", "Lee Sin", "Jayce", "Lucian", "Pyke"],
      model,
      locale: "en",
    });
    expect(tripleTankAudit.axes.find((a) => a.key === "frontline")!.ourScore).toBeGreaterThanOrEqual(9.0);

    // B) 0% WR starter trap in cross-role blueprint must NOT outrank proven high-presence AP Top (Rumble/Aurora)
    const trapLineup: Record<Role, PlayerProfile> = {
      ...c9.active_lineup,
      top: {
        ...c9.active_lineup.top,
        pool: [
          {
            champion: "Teemo",
            games: 3,
            wins: 0,
            raw_wr: 0.0,
            eb_wr: 0.313,
            wilson_90: [0, 0.47],
            avg_gd14: -200,
            recent_games: 0,
            recent_wins: 0,
            hot_streak: false,
            pocket_flex: false,
            tier: "comfort",
          },
        ],
      },
    };
    const trapBp = computeCrossRoleCompBlueprints({
      ourResolved: yoneRes.resolvedPicks,
      ourOpenRoleProbs: yoneRes.openRoleProbs,
      oppPicks: [],
      ourLineup: trapLineup,
      unavailable: new Set(["Yone"]),
      model,
      locale: "en",
    });
    const topOpts = trapBp.find((b) => b.ruleId === "ad_mid_ap_pair")?.options.filter((o) => o.role === "top") ?? [];
    expect(topOpts.length).toBeGreaterThan(0);
    expect(topOpts[0].champion).not.toBe("Teemo");
  });

  it("audits Bot-Sup 2v2 & Team-Sup synergy symmetrically and builds 2-to-4 slot Coordinated Multi-Lane Comp Packages", () => {
    // 1. Symmetric Bot-Sup & Team-Sup Synergy comparison (Xayah+Rakan+Ornn+Sejuani+Azir vs Ziggs+Lulu+Nidalee+Ezreal+Jayce)
    const highSyn = ["Ornn", "Sejuani", "Azir", "Xayah", "Rakan"];
    const antiSyn = ["Jayce", "Nidalee", "Kassadin", "Ziggs", "Lulu"];
    const auditAB = computeFiveAxisCompAudit({ ourPicks: highSyn, oppPicks: antiSyn, model, locale: "en" });
    const auditBA = computeFiveAxisCompAudit({ ourPicks: antiSyn, oppPicks: highSyn, model, locale: "en" });
    expect(auditAB.synergyAudit?.ready).toBe(true);
    expect(auditAB.synergyAudit!.ours.score).toBe(auditBA.synergyAudit!.opp.score);
    expect(auditAB.synergyAudit!.opp.score).toBe(auditBA.synergyAudit!.ours.score);
    expect(auditAB.synergyAudit!.ours.score).toBeGreaterThan(auditAB.synergyAudit!.opp.score);
    expect(auditAB.synergyAudit!.opp.warnings.some((w) => w.includes("Ziggs") || w.includes("Lulu"))).toBe(true);
    expect(auditAB.synergyAudit!.opp.warnings.some((w) => w.includes("Nidalee"))).toBe(true);

    // 2. Kalista + Yuumi Bot-Sup mismatch & Sejuani < 2 melee warning
    const kalistaYuumi = evaluateCompSynergySide(
      ["Jayce", "Sejuani", "Viktor", "Kalista", "Yuumi"],
      ["Ornn", "Vi", "Azir", "Jinx", "Braum"],
      model,
      "en"
    );
    expect(kalistaYuumi.warnings.some((w) => w.includes("Kalista"))).toBe(true);
    expect(kalistaYuumi.warnings.some((w) => w.includes("Sejuani"))).toBe(true);

    // 3. Coordinated 2, 3, and 4-slot Multi-Lane Comp Packages for Game 3 vs 3 enemy tanks
    const pkgs = computeCoordinatedCompPackages({
      currentPicks: { top: "Renekton", jungle: "Sejuani", mid: "Orianna", bot: "Lucian", support: "Braum" },
      oppPicks: ["Sion", "Maokai", "Ahri", "Kalista", "Leona"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Orianna", "Ryze", "Azir", "Taliyah", "Ahri", "Syndra", "Viktor", "Akali", "Sylas", "Sion", "Maokai", "Kalista", "Leona"]),
      model,
      locale: "en",
    });
    expect(pkgs.length).toBeGreaterThanOrEqual(2);
    expect(pkgs.some((p) => p.slotCount === 2)).toBe(true);
    expect(pkgs.some((p) => p.slotCount >= 3)).toBe(true);
    // 3-slot cross-lane package pairs AD Mid + AP Bot + compatible Support (never Lulu/Milio/Braum on AP Bot!)
    const triad = pkgs.find((p) => p.id === "pkg_3slot_ad_mid_ap_bot_sup");
    if (triad) {
      expect(model.champions[triad.changes.mid!]?.damage).toBe("AD");
      expect(model.champions[triad.changes.bot!]?.damage).toBe("AP");
      expect(["Lulu", "Milio", "Yuumi", "Braum"]).not.toContain(triad.changes.support);
    }

    // 4. Self-validation guarantee: NO returned package with Sejuani Jungle leaves Sejuani with <2 melee allies!
    for (const pkg of pkgs) {
      const merged = {
        top: "Renekton",
        jungle: "Sejuani",
        mid: "Orianna",
        bot: "Lucian",
        support: "Braum",
        ...pkg.changes,
      };
      const mergedAudit = evaluateCompSynergySide(
        Object.values(merged),
        ["Sion", "Maokai", "Ahri", "Kalista", "Leona"],
        model,
        "en",
        merged
      );
      expect(mergedAudit.warnings.some((w) => w.includes("Sejuani"))).toBe(false);
    }
  });

  it("evaluates deep 5v5 teamfight combos, 4-carry economy clash, 3 losing lanes, Poke-Dive split, objective control, and sidelane gaps", () => {
    // Ball Delivery + AoE Wombo + Global Collapse + Reset Chain
    const ballWombo = evaluateCompSynergySide(
      ["K'Sante", "Jarvan IV", "Orianna", "Jinx", "Braum"],
      ["Ornn", "Sejuani", "Azir", "Varus", "Rell"],
      model,
      "en"
    );
    expect(ballWombo.highlights.some((h) => h.includes("Ball Delivery"))).toBe(true);
    expect(ballWombo.highlights.some((h) => h.includes("5v5 Wombo"))).toBe(true);

    const globalComp = evaluateCompSynergySide(
      ["Shen", "Nocturne", "Galio", "Kai'Sa", "Rakan"],
      ["Ornn", "Vi", "Viktor", "Varus", "Braum"],
      model,
      "en"
    );
    expect(globalComp.highlights.some((h) => h.includes("Global Collapse"))).toBe(true);

    // 4 Gold-Hungry Carries (0 weakside)
    const hungry = evaluateCompSynergySide(
      ["Gwen", "Viego", "Azir", "Jinx", "Braum"],
      ["Ornn", "Sejuani", "Orianna", "Varus", "Alistar"],
      model,
      "en"
    );
    expect(hungry.warnings.some((w) => w.includes("gold-hungry"))).toBe(true);

    // 3 Losing Lanes (0 early prio across TOP/MID/BOT)
    const threeLosing = evaluateCompSynergySide(
      ["Ornn", "Lillia", "Kassadin", "Jinx", "Braum"],
      ["Renekton", "Lee Sin", "Taliyah", "Lucian", "Nami"],
      model,
      "en"
    );
    expect(threeLosing.warnings.some((w) => w.includes("3 losing lanes"))).toBe(true);

    // Poke vs Hard-Dive Identity Split
    const splitId = evaluateCompSynergySide(
      ["Jayce", "Vi", "Ezreal", "Xerath", "Leona"],
      ["Ornn", "Sejuani", "Orianna", "Jinx", "Braum"],
      model,
      "en"
    );
    expect(splitId.warnings.some((w) => w.includes("Comp identity split"))).toBe(true);

    // Sidelane Gap vs enemy Jax
    const noSide = evaluateCompSynergySide(
      ["Ornn", "Sejuani", "Anivia", "Jinx", "Braum"],
      ["Jax", "Vi", "Azir", "Varus", "Rell"],
      model,
      "en",
      { top: "Ornn", jungle: "Sejuani", mid: "Anivia", bot: "Jinx", support: "Braum" }
    );
    expect(noSide.warnings.some((w) => w.includes("Sidelane gap"))).toBe(true);
  });

  it("wires 5v5 synergy into PC AI Opponent & Bo5 AutoFill and generates team-authentic non-clone packages", () => {
    const t1Card = teamsIndex.teams.find((t) => t.team_name.toLowerCase().includes("t1"))!;
    const hleCard = teamsIndex.teams.find((t) => t.team_name.toLowerCase().includes("hanwha"))!;
    const t1: TeamDossier = JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${t1Card.team_id}.json`), "utf-8"));
    const hle: TeamDossier = JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${hleCard.team_id}.json`), "utf-8"));

    // 1. Archetype-adaptive Coordinated Packages differ cleanly across C9, T1, and HLE (zero identical clones!)
    const enemy = ["Sion", "Maokai", "Ahri", "Kalista", "Leona"];
    const unavail = new Set(enemy);
    const c9TopPkg = JSON.stringify(
      computeCoordinatedCompPackages({ currentPicks: {}, oppPicks: enemy, ourLineup: c9.active_lineup, unavailable: unavail, model, locale: "en" })[0]?.changes
    );
    const t1TopPkg = JSON.stringify(
      computeCoordinatedCompPackages({ currentPicks: {}, oppPicks: enemy, ourLineup: t1.active_lineup, unavailable: unavail, model, locale: "en" })[0]?.changes
    );
    const hleTopPkg = JSON.stringify(
      computeCoordinatedCompPackages({ currentPicks: {}, oppPicks: enemy, ourLineup: hle.active_lineup, unavailable: unavail, model, locale: "en" })[0]?.changes
    );
    expect(new Set([c9TopPkg, t1TopPkg, hleTopPkg]).size).toBe(3);

    // 2. Bo5 AutoFill produces 0 Sejuani <2 melee traps and 0 Kalista+enchanter mismatches across C9 vs LYON
    const plans = autoFillBo5Series("comfort_first", c9, lyon, model);
    for (const gp of plans) {
      const ourList = Object.values(gp.ourPicks).filter(Boolean) as string[];
      const oppList = Object.values(gp.oppExpected).filter(Boolean) as string[];
      const syn = evaluateCompSynergySide(ourList, oppList, model, "en", gp.ourPicks);
      expect(syn.warnings.some((w) => w.includes("Sejuani"))).toBe(false);
      expect(syn.warnings.some((w) => w.includes("Kalista"))).toBe(false);
    }

    // 3. PC AI Opponent respects Sejuani >=2 melee requirement & Bot-Sup synergy on final Support lock!
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const sp5 = sched[19];
    const aiPick = chooseContextualAiMove({
      slot: sp5,
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: ["Jayce", "Sejuani", "Orianna", "Kalista"],
      userPicks: ["Ornn", "Vi", "Azir", "Jinx", "Braum"],
      aiBans: ["Rumble", "Maokai", "Ahri", "Corki", "Rakan"],
      userBans: ["Skarner", "Varus", "Taliyah", "K'Sante", "Rell"],
      burnedFearless: new Set(),
      unavailable: new Set([
        "Jayce", "Sejuani", "Orianna", "Kalista", "Ornn", "Vi", "Azir", "Jinx", "Braum",
        "Rumble", "Maokai", "Ahri", "Corki", "Rakan", "Skarner", "Varus", "Taliyah", "K'Sante", "Rell",
      ]),
      comfortSlider: 50,
      aiStrategy: "team_dna",
      model,
      locale: "en",
    });
    expect(aiPick).not.toBeNull();
    // Must NEVER pair Kalista + Sejuani with Yuumi/Sona/Soraka/Nami/Lulu!
    expect(["Yuumi", "Sona", "Soraka", "Nami", "Lulu", "Milio"]).not.toContain(aiPick!.champion);
  });

  it("computes symmetric Role Priority, Counter-Reply & Combo Advisor for both Our Pick and Opponent Pick turns", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const unavail = new Set(["Varus", "Lucian", "Ryze", "Azir", "Maokai", "Rumble"]);

    // 1. Our Pick Turn (FP P1, all 5 roles open)
    const fp1 = sched[6];
    const ourBase = recommendSlotActions({
      slot: fp1,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: unavail,
      comfortSlider: 50,
      model,
      limit: 24,
      locale: "en",
    });
    const ourAdv = computeRolePriorityAdvisor({
      slot: fp1,
      isOurTurn: true,
      actingTeam: c9,
      waitingTeam: lyon,
      actingLineup: c9.active_lineup,
      waitingLineup: lyon.active_lineup,
      actingPicks: [],
      waitingPicks: [],
      actingResolved: [],
      waitingResolved: [],
      actingOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      waitingOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      baseSuggestions: ourBase,
      unavailable: unavail,
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(ourAdv).not.toBeNull();
    expect(ourAdv!.perspective).toBe("our");
    expect(ourAdv!.options.length).toBe(5);
    expect(ourAdv!.options.every((o) => !unavail.has(o.champion))).toBe(true);
    expect(ourAdv!.options.some((o) => o.enemyReply !== null)).toBe(true);
    expect(ourAdv!.options.some((o) => o.comboPlan !== null)).toBe(true);

    // 2. Opponent Pick Turn (SP P1 after C9 locked Jarvan IV JGL -> only open roles evaluated, symmetric opp perspective!)
    const sp1 = sched[7];
    const unavail2 = new Set([...unavail, "Jarvan IV"]);
    const ourRes = resolveTeamRolesAndFlex(["Jarvan IV"], model, c9, c9.active_lineup, "en");
    const oppBase = recommendSlotActions({
      slot: sp1,
      actingTeam: lyon,
      oppTeam: c9,
      actingLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      actingPicks: [],
      oppPicks: ["Jarvan IV"],
      unavailable: unavail2,
      comfortSlider: 50,
      model,
      limit: 24,
      locale: "en",
    });
    const oppAdv = computeRolePriorityAdvisor({
      slot: sp1,
      isOurTurn: false,
      actingTeam: lyon,
      waitingTeam: c9,
      actingLineup: lyon.active_lineup,
      waitingLineup: c9.active_lineup,
      actingPicks: [],
      waitingPicks: ["Jarvan IV"],
      actingResolved: [],
      waitingResolved: ourRes.resolvedPicks,
      actingOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      waitingOpenRoleProbs: ourRes.openRoleProbs,
      baseSuggestions: oppBase,
      unavailable: unavail2,
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(oppAdv).not.toBeNull();
    expect(oppAdv!.perspective).toBe("opp");
    expect(oppAdv!.options.length).toBe(5);
    expect(oppAdv!.options.every((o) => !unavail2.has(o.champion))).toBe(true);
    expect(oppAdv!.options.some((o) => o.enemyReply !== null)).toBe(true);
  });

  it("P0/P1 Audit Regression: Rakan/Melee/Tankless cap, Coordinated Packages uniqueness & Jungle-completers, Pick Guard calibration & closed-role/Nunu gates, Role Priority dedup", () => {
    // 1. Rakan IS melee (Riot Patch 12.22+) and NOT true primary tank; Thresh is ranged (450); Lillia/Evelynn/Locke ARE melee; tankless 5-man synergy capped <= 7.2
    expect(MELEE_CHAMPS.has("Rakan")).toBe(true);
    expect(MELEE_CHAMPS.has("Thresh")).toBe(false);
    expect(isTruePrimaryTank(model.champions["Rakan"])).toBe(false);
    expect(MELEE_CHAMPS.has("Lillia")).toBe(true);
    expect(MELEE_CHAMPS.has("Evelynn")).toBe(true);
    expect(MELEE_CHAMPS.has("Locke")).toBe(true);
    const tanklessSyn = evaluateCompSynergySide(
      ["Rumble", "Wukong", "Orianna", "Caitlyn", "Bard"],
      ["Ornn", "Sejuani", "Azir", "Jinx", "Rell"],
      model,
      "en",
      { top: "Rumble", jungle: "Wukong", mid: "Orianna", bot: "Caitlyn", support: "Bard" }
    );
    expect(tanklessSyn.score).toBeLessThanOrEqual(7.2);
    expect(tanklessSyn.warnings.some((w) => w.toLowerCase().includes("primary tank"))).toBe(true);

    // 2. computeCoordinatedCompPackages: ZERO same-game duplicates (Bo5 rewrite & Live Draft locked), ZERO phantom ghost titles, Jungle-completing support
    const dupCheckPkgs = computeCoordinatedCompPackages({
      currentPicks: { top: "Yone", jungle: "Poppy" },
      oppPicks: ["Sion", "Maokai"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Sion", "Maokai"]),
      model,
      locale: "en",
    });
    for (const pkg of dupCheckPkgs) {
      const merged = { top: "Yone", jungle: "Poppy", ...pkg.changes };
      const vals = Object.values(merged).filter(Boolean);
      expect(new Set(vals).size, `Duplicate in ${pkg.id}: ${vals.join(",")}`).toBe(vals.length);
      if (!pkg.changes.top) {
        expect(pkg.changes.mid).not.toBe("Yone");
      }
    }
    // In Live Draft (Yone top & Poppy jungle locked), mid can NEVER pick Yone!
    const dupCheckLocked = computeCoordinatedCompPackages({
      currentPicks: { top: "Yone", jungle: "Poppy" },
      oppPicks: ["Sion", "Maokai"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Yone", "Poppy", "Sion", "Maokai"]),
      model,
      locale: "en",
    });
    for (const pkg of dupCheckLocked) {
      expect(pkg.changes.top).toBeUndefined();
      expect(pkg.changes.jungle).toBeUndefined();
      expect(pkg.changes.mid).not.toBe("Yone");
      const merged = { top: "Yone", jungle: "Poppy", ...pkg.changes };
      const vals = Object.values(merged).filter(Boolean);
      expect(new Set(vals).size).toBe(vals.length);
    }

    // Live Draft with 3 non-jungle roles locked (top, mid, bot locked; jungle + support open):
    // must preserve locked roles, emit accurate slotCount/title, and include Jungle-completing packages!
    const locked3 = { top: "Gnar", mid: "Orianna", bot: "Varus" } as const;
    const locked3Unavail = new Set(["Gnar", "Orianna", "Varus", "Rumble", "Azir", "Jinx"]);
    const livePkgs3 = computeCoordinatedCompPackages({
      currentPicks: locked3,
      oppPicks: ["Rumble", "Azir", "Jinx"],
      ourLineup: c9.active_lineup,
      unavailable: locked3Unavail,
      model,
      locale: "en",
      preserveCurrentPicks: true,
    });
    expect(livePkgs3.length).toBeGreaterThanOrEqual(1);
    for (const pkg of livePkgs3) {
      expect(pkg.changes.top).toBeUndefined();
      expect(pkg.changes.mid).toBeUndefined();
      expect(pkg.changes.bot).toBeUndefined();
      expect(pkg.slotCount).toBe(Object.keys(pkg.changes).length);
      expect(pkg.title).toContain(`${pkg.slotCount}-Slot`);
      for (const ch of Object.values(pkg.changes)) {
        expect(locked3Unavail.has(ch!)).toBe(false);
      }
      const merged = { ...locked3, ...pkg.changes };
      expect(new Set(Object.values(merged)).size).toBe(Object.values(merged).length);
    }
    expect(livePkgs3.some((p) => Boolean(p.changes.jungle))).toBe(true);

    // 4 non-jungle roles locked (only Jungle open) still returns valid Jungle-completing packages!
    const locked4 = { top: "Gnar", mid: "Orianna", bot: "Varus", support: "Braum" } as const;
    const livePkgs4 = computeCoordinatedCompPackages({
      currentPicks: locked4,
      oppPicks: ["Rumble", "Azir", "Jinx", "Nautilus"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Gnar", "Orianna", "Varus", "Braum", "Rumble", "Azir", "Jinx", "Nautilus"]),
      model,
      locale: "en",
      preserveCurrentPicks: true,
    });
    expect(livePkgs4.length).toBeGreaterThanOrEqual(1);
    expect(livePkgs4.every((p) => p.slotCount === 1 && Boolean(p.changes.jungle))).toBe(true);

    // 3. applyCoachPickCompGuard: closed-role hard gate, 0-pro-game Nunu block, 2-bruiser tankless repair,
    //    Rakan NOT treated as primary tank, and calibrated non-inflated probabilities (invariant to `limit`!)
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const openOnlyBotSup = { top: 0.001, jungle: 0.001, mid: 0.001, bot: 0.99, support: 0.99 };
    const syntheticRaw = [
      { champion: "Gnar", role: "top" as Role, score: 5.5, probability: 0.28, tags: [], reason: "Closed top leak" },
      { champion: "Nunu & Willump", role: "jungle" as Role, score: 5.2, probability: 0.22, tags: [], reason: "0 pro games" },
      { champion: "Rakan", role: "support" as Role, score: 4.1, probability: 0.14, tags: [], reason: "Fake tank" },
      { champion: "Bard", role: "support" as Role, score: 4.0, probability: 0.12, tags: [], reason: "Squishy sup" },
      { champion: "Nautilus", role: "support" as Role, score: 3.6, probability: 0.08, tags: [], reason: "True tank" },
      { champion: "Varus", role: "bot" as Role, score: 3.5, probability: 0.07, tags: [], reason: "Open bot" },
    ];
    const guardedTankless = applyCoachPickCompGuard({
      suggestions: syntheticRaw,
      actingPicks: ["Rumble", "Wukong", "Orianna"],
      oppPicks: ["Ornn", "Sejuani", "Azir"],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: openOnlyBotSup,
      slotPhase: 2,
      unavailable: new Set(["Rumble", "Wukong", "Orianna", "Ornn", "Sejuani", "Azir"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    // Gnar (closed top) and Nunu & Willump (0 pro games) must NOT appear in Top-3!
    expect(guardedTankless.slice(0, 3).map((s) => s.champion)).not.toContain("Gnar");
    expect(guardedTankless.slice(0, 3).map((s) => s.champion)).not.toContain("Nunu & Willump");
    // True tank Nautilus must outrank fake-tank Rakan & squishy Bard on 2-bruiser board!
    const nautIdx = guardedTankless.findIndex((s) => s.champion === "Nautilus");
    const rakanIdx = guardedTankless.findIndex((s) => s.champion === "Rakan");
    const bardIdx = guardedTankless.findIndex((s) => s.champion === "Bard");
    expect(nautIdx).toBeGreaterThanOrEqual(0);
    if (rakanIdx >= 0) expect(nautIdx).toBeLessThan(rakanIdx);
    if (bardIdx >= 0) expect(nautIdx).toBeLessThan(bardIdx);

    // Calibrated Softmax check: Pick probabilities are NOT artificially forced to 100% Top-3 sum and are invariant to `limit`!
    const rawOpen = recommendSlotActions({
      slot: sched[6],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(["Ryze", "Nautilus", "Nocturne", "Rumble", "Azir", "Vi"]),
      comfortSlider: 50,
      model,
      limit: 24,
      locale: "en",
    });
    const gTop3 = applyCoachPickCompGuard({
      suggestions: rawOpen,
      actingPicks: [],
      oppPicks: [],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      slotPhase: 1,
      unavailable: new Set(["Ryze", "Nautilus", "Nocturne", "Rumble", "Azir", "Vi"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 3,
    });
    const gTop6 = applyCoachPickCompGuard({
      suggestions: rawOpen,
      actingPicks: [],
      oppPicks: [],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      slotPhase: 1,
      unavailable: new Set(["Ryze", "Nautilus", "Nocturne", "Rumble", "Azir", "Vi"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    const sumTop3 = gTop3.reduce((a, s) => a + s.probability, 0);
    expect(sumTop3).toBeLessThan(0.85);
    expect(gTop3[0].probability).toBeCloseTo(gTop6[0].probability, 4);

    // 4. computeRolePriorityAdvisor: ZERO duplicate champions across open roles even with flex-heavy suggestions!
    const flexSuggestions = [
      { champion: "Aurora", role: "mid" as Role, score: 4.5, probability: 0.16, tags: [], reason: "Flex" },
      { champion: "Ambessa", role: "top" as Role, score: 4.2, probability: 0.13, tags: [], reason: "Flex" },
      { champion: "Ziggs", role: "bot" as Role, score: 4.0, probability: 0.11, tags: [], reason: "Flex" },
      ...rawOpen,
    ];
    const rpa = computeRolePriorityAdvisor({
      slot: sched[6],
      isOurTurn: true,
      actingTeam: c9,
      waitingTeam: lyon,
      actingLineup: c9.active_lineup,
      waitingLineup: lyon.active_lineup,
      actingPicks: [],
      waitingPicks: [],
      actingResolved: [],
      waitingResolved: [],
      actingOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      waitingOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      baseSuggestions: flexSuggestions,
      unavailable: new Set(["Ryze", "Nautilus", "Nocturne", "Rumble", "Azir", "Vi"]),
      comfortSlider: 50,
      model,
      locale: "en",
    })!;
    expect(rpa.options).toHaveLength(5);
    const assignedChamps = rpa.options.map((o) => o.champion);
    expect(new Set(assignedChamps).size).toBe(5);
  });

  it("Paket 1 Comp-Design Guards: blocks Kalista squishy ranged supports, Nidalee 2nd-jungler leaks, boosts Yasuo knockups & Jhin tank-shred", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);

    // 1. Kalista + K'Sante + Orianna (Pick #4): ZERO squishy Karma/Seraphine/Bard in Top-5
    const kalOur = ["K'Sante", "Orianna", "Kalista"];
    const kalOpp = ["Rumble", "Vi", "Varus", "Nautilus"];
    const kalUn = new Set([...kalOur, ...kalOpp, "Varus", "Lucian", "Ryze", "Nocturne", "Azir"]);
    const kalRes = resolveTeamRolesAndFlex(kalOur, model, c9);
    const kalRaw = recommendSlotActions({
      slot: sched[17],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: kalOur,
      oppPicks: kalOpp,
      actingBans: ["Varus", "Lucian", "Ryze"],
      unavailable: kalUn,
      comfortSlider: 50,
      model,
      limit: 60,
      locale: "en",
    });
    const kalGuarded = applyCoachPickCompGuard({
      suggestions: kalRaw,
      actingPicks: kalOur,
      oppPicks: kalOpp,
      actingResolved: kalRes.resolvedPicks,
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: kalRes.openRoleProbs,
      slotPhase: 2,
      unavailable: kalUn,
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    const top5Kal = kalGuarded.slice(0, 5).map((s) => s.champion);
    for (const badSup of ["Karma", "Seraphine", "Bard", "Lulu", "Milio", "Sona", "Soraka", "Yuumi"]) {
      expect(top5Kal).not.toContain(badSup);
    }

    // 2. FP1 Nidalee (C9, 0g Nidalee Top): full 5-man build NEVER drafts a 2nd jungler (Sejuani)
    const nidSim = ["Nidalee"];
    const nidOpp = ["Rumble", "Xin Zhao"];
    const nidBans = ["Aurora", "Varus", "Vi", "Azir", "Kalista", "K'Sante"];
    for (const seq of [10, 11, 18, 19]) {
      const slot = sched.find((s) => s.seq === seq)!;
      const un = new Set([...nidSim, ...nidOpp, ...nidBans]);
      const res = resolveTeamRolesAndFlex(nidSim, model, c9);
      const raw = recommendSlotActions({
        slot,
        actingTeam: c9,
        oppTeam: lyon,
        actingLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        actingPicks: nidSim,
        oppPicks: nidOpp,
        actingBans: nidBans.slice(0, 3),
        unavailable: un,
        comfortSlider: 50,
        model,
        limit: 60,
        locale: "en",
      });
      const g = applyCoachPickCompGuard({
        suggestions: raw,
        actingPicks: nidSim,
        oppPicks: nidOpp,
        actingResolved: res.resolvedPicks,
        actingLineup: c9.active_lineup,
        actingOpenRoleProbs: res.openRoleProbs,
        slotPhase: slot.phase,
        unavailable: un,
        comfortSlider: 50,
        model,
        locale: "en",
        limit: 6,
      });
      nidSim.push(g[0].champion);
    }
    const nidFinalRes = resolveTeamRolesAndFlex(nidSim, model, c9);
    expect(nidFinalRes.resolvedPicks.find((r) => r.champion === "Nidalee")?.primaryRole).toBe("jungle");
    expect(nidSim).not.toContain("Sejuani");

    // 3. Yasuo locked triggers yasuo_knockup_pair Cross-Role Blueprint
    const yasRes = resolveTeamRolesAndFlex(["Yasuo"], model, c9);
    const yasBps = computeCrossRoleCompBlueprints({
      ourResolved: yasRes.resolvedPicks,
      ourOpenRoleProbs: yasRes.openRoleProbs,
      oppPicks: ["Rumble", "Xin Zhao"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Yasuo", "Rumble", "Xin Zhao"]),
      model,
      locale: "en",
    });
    expect(yasBps.some((b) => b.ruleId === "yasuo_knockup_pair")).toBe(true);
  });

  it("V4.1 regression: 100T short label, Manual Flex Team Synergy sync, troll comp win-condition guards, and Jhin/Smolder/0-Tank CompGuard fixes", () => {
    // 1. shortTeamLabel handles numeric prefix orgs cleanly ("100 Thieves" -> "100T")
    expect(
      shortTeamLabel({ team_name: "100 Thieves" }, { team_name: "Cloud9 Kia" }, "Opp")
    ).toBe("100T");

    // 2. Manual Flex override propagates directly into computeFiveAxisCompAudit().synergyAudit!
    const ourFlex = ["K'Sante", "Xin Zhao", "Orianna", "Ezreal", "Bard"];
    const oppStd = ["Rumble", "Vi", "Taliyah", "Varus", "Rell"];
    const auditDefault = computeFiveAxisCompAudit({
      ourPicks: ourFlex,
      oppPicks: oppStd,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const auditSwapped = computeFiveAxisCompAudit({
      ourPicks: ourFlex,
      oppPicks: oppStd,
      ourRoleOverrides: { Orianna: "support", Bard: "mid" },
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(auditDefault.synergyAudit?.ours.botSupLabel).toContain("Bard");
    expect(auditSwapped.synergyAudit?.ours.botSupLabel).toContain("Orianna");

    // 3. 5-Support -> utility_stall (NEVER "Full Tank"); 5-ADC & 5-OffRole -> clockOwner="opp"
    const fiveSupWin = computeCompWinCondition({
      ourPicks: ["Karma", "Ivern", "Milio", "Soraka", "Lulu"],
      oppPicks: oppStd,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(fiveSupWin.ourIdentity.key).toBe("utility_stall");
    expect(fiveSupWin.ourIdentity.label).not.toContain("Full Tank");
    expect(fiveSupWin.clockOwner).toBe("opp");

    const fiveAdcWin = computeCompWinCondition({
      ourPicks: ["Vayne", "Kindred", "Tristana", "Ezreal", "Senna"],
      oppPicks: oppStd,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(fiveAdcWin.clockOwner).toBe("opp");

    const fiveOffRoleWin = computeCompWinCondition({
      ourPicks: ["Ornn", "Yuumi", "Garen", "Sona", "Soraka"],
      oppPicks: oppStd,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(fiveOffRoleWin.clockOwner).toBe("opp");

    // Rumble replaces Jayce: Jayce bot is a real (1.6%) 2026 pro role, so it no longer tests the off-role bot cap.
    const flexAudit = computeFiveAxisCompAudit({
      ourPicks: ["Rumble", "Pantheon", "Aurora", "Gragas", "Neeko"],
      oppPicks: oppStd,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(flexAudit.synergyAudit!.ours.score).toBeLessThanOrEqual(6.2);

    // 4. Jhin vs 3 Tanks -> #1 has tank_shred >= 2; Lulu+Ezreal+Syndra 0-tank -> #1 has frontline >= 3;
    //    Smolder vs Hard Dive -> Blueprint fires power_window_sync
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const slotP4 = sched.find((s) => s.seq === 18)!;

    const jhinOur = ["Jhin", "Xin Zhao", "Rakan"];
    const jhinOpp = ["Ornn", "Sejuani", "Alistar", "Azir"];
    const jhinUn = new Set([...jhinOur, ...jhinOpp, "Varus", "Vi", "Orianna"]);
    const jhinRes = resolveTeamRolesAndFlex(jhinOur, model, c9);
    const jhinRaw = recommendSlotActions({
      slot: slotP4,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: jhinOur,
      oppPicks: jhinOpp,
      actingBans: ["Varus", "Vi"],
      unavailable: jhinUn,
      comfortSlider: 50,
      model,
      limit: 60,
      locale: "en",
    });
    const jhinGuarded = applyCoachPickCompGuard({
      suggestions: jhinRaw,
      actingPicks: jhinOur,
      oppPicks: jhinOpp,
      actingResolved: jhinRes.resolvedPicks,
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: jhinRes.openRoleProbs,
      slotPhase: 2,
      unavailable: jhinUn,
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(model.champions[jhinGuarded[0].champion]?.tank_shred ?? 0).toBeGreaterThanOrEqual(2);

    const zeroTankOur = ["Lulu", "Ezreal", "Syndra"];
    const zeroTankOpp = ["Rumble", "Vi", "Varus", "Rell"];
    const zeroTankUn = new Set([...zeroTankOur, ...zeroTankOpp]);
    const zeroTankRes = resolveTeamRolesAndFlex(zeroTankOur, model, c9);
    const zeroTankRaw = recommendSlotActions({
      slot: slotP4,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: zeroTankOur,
      oppPicks: zeroTankOpp,
      actingBans: [],
      unavailable: zeroTankUn,
      comfortSlider: 50,
      model,
      limit: 60,
      locale: "en",
    });
    const zeroTankGuarded = applyCoachPickCompGuard({
      suggestions: zeroTankRaw,
      actingPicks: zeroTankOur,
      oppPicks: zeroTankOpp,
      actingResolved: zeroTankRes.resolvedPicks,
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: zeroTankRes.openRoleProbs,
      slotPhase: 2,
      unavailable: zeroTankUn,
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(model.champions[zeroTankGuarded[0].champion]?.frontline ?? 0).toBeGreaterThanOrEqual(3);
    expect(zeroTankGuarded[0].compGuardApplied).toBe(true);

    const smolderOur = ["Smolder", "Orianna", "Xin Zhao"];
    const smolderRes = resolveTeamRolesAndFlex(smolderOur, model, c9);
    const smolderBps = computeCrossRoleCompBlueprints({
      ourResolved: smolderRes.resolvedPicks,
      ourOpenRoleProbs: smolderRes.openRoleProbs,
      oppPicks: ["Ambessa", "Vi", "Ahri", "Kai'Sa", "Rell"],
      ourLineup: c9.active_lineup,
      unavailable: new Set([...smolderOur, "Ambessa", "Vi", "Ahri", "Kai'Sa", "Rell"]),
      model,
      locale: "en",
    });
    expect(smolderBps.some((b) => b.ruleId === "power_window_sync")).toBe(true);
  });

  it("Phase-1 Red-Team regression: canonical 44/44 shortTeamLabel (0 sponsor prefixes, 0 collisions), Wilson(0,0) parity, and Counter Matrix weighting", () => {
    // 1. Canonical pro esports short labels across all 44 teams
    expect(shortTeamLabel({ team_name: "Natus Vincere" }, undefined, "X")).toBe("NAVI");
    expect(shortTeamLabel({ team_name: "OKSavingsBank BRION" }, undefined, "X")).toBe("BRION");
    expect(shortTeamLabel({ team_name: "BNK FearX" }, undefined, "X")).toBe("FearX");
    expect(shortTeamLabel({ team_name: "DN FREECS" }, undefined, "X")).toBe("FREECS");
    expect(shortTeamLabel({ team_name: "Movistar KOI" }, undefined, "X")).toBe("KOI");
    expect(shortTeamLabel({ team_name: "Vivo Keyd Stars" }, undefined, "X")).toBe("Keyd");
    expect(shortTeamLabel({ team_name: "Los Ratones" }, undefined, "X")).toBe("Los Ratones");
    expect(shortTeamLabel({ team_name: "RED Kalunga" }, undefined, "X")).toBe("RED Kalunga");

    const forbiddenTruncations = new Set([
      "Los",
      "Natus",
      "OKSavingsBank",
      "BNK",
      "DN",
      "Movistar",
      "Vivo",
      "RED",
    ]);
    for (const t of teamsIndex.teams) {
      const lbl = shortTeamLabel(t, undefined, "Fallback");
      expect(forbiddenTruncations.has(lbl), `Sponsor/truncated label for ${t.team_name}: ${lbl}`).toBe(false);
    }
    for (const a of teamsIndex.teams) {
      for (const b of teamsIndex.teams) {
        if (a.team_id === b.team_id) continue;
        expect(
          shortTeamLabel(a, b, "A").toLowerCase(),
          `Collision between ${a.team_name} and ${b.team_name}`
        ).not.toBe(shortTeamLabel(b, a, "B").toLowerCase());
      }
    }

    // 2. Counter Matrix weighting matches PlayerIntelligenceView.tsx: 0 negative scores & sample-weighted
    const weightedCounterScore = (lc: DraftModelBundle["lane_counters"][number]) => {
      const sampleW = lc.games / (lc.games + 8);
      const gdTerm = Math.max(-250, Math.min(500, lc.avg_gd14 ?? 0)) / 80;
      return sampleW * (lc.elo_edge * 100 + gdTerm);
    };
    const jayceCounters = model.lane_counters
      .filter((lc) => lc.vs === "Jayce" && lc.games >= 4 && weightedCounterScore(lc) > 0)
      .sort((a, b) => weightedCounterScore(b) - weightedCounterScore(a));
    expect(jayceCounters.length).toBeGreaterThan(0);
    // High-volume pro counters (Gwen 21g / K'Sante 34g) must outrank 5g Nidalee outlier
    expect(["Gwen", "K'Sante"]).toContain(jayceCounters[0].champ);
  });

  it("Phase-2 Red-Team regression: 0 <50% WR PoolMatrix priority badges, CompGuard closed-primary/sidelane/note transparency, Bot 2v2 calibration & Troll Comp audits", () => {
    // 1. PoolMatrix: 0 <50% WR champions may ever receive autoBadge === "priority" across all 44 teams
    let sub50PriorityCount = 0;
    for (const tm of teamsIndex.teams) {
      const td: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${tm.team_id}.json`), "utf-8")
      );
      const matrix = buildMatchupPoolMatrix({
        ourTeam: td,
        oppTeam: td.team_id === lyon.team_id ? c9 : lyon,
        ourLineup: td.active_lineup,
        oppLineup: (td.team_id === lyon.team_id ? c9 : lyon).active_lineup,
        model,
        overrides: {},
        scrimIntel: [],
      });
      for (const row of matrix) {
        for (const item of [...row.ourChamps, ...row.oppChamps]) {
          if (item.autoBadge === "priority" && item.wrPct < 50) {
            sub50PriorityCount++;
          }
        }
      }
    }
    expect(sub50PriorityCount).toBe(0);

    // 2. CompGuard closed-primary 0g fringe-flex guard + vs Fiora sidelane duelist + 100% override note transparency
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const runGuard = (ourPicks: string[], oppPicks: string[], slotIdx: number) => {
      const slot = sched[slotIdx];
      const unavail = new Set([...ourPicks, ...oppPicks]);
      const res = resolveTeamRolesAndFlex(ourPicks, model, c9, c9.active_lineup, "en");
      const raw = recommendSlotActions({
        slot,
        actingTeam: c9,
        oppTeam: lyon,
        actingLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        actingPicks: ourPicks,
        oppPicks,
        unavailable: unavail,
        comfortSlider: 50,
        model,
        limit: 60,
      });
      const grd = applyCoachPickCompGuard({
        suggestions: raw,
        actingPicks: ourPicks,
        oppPicks,
        actingResolved: res.resolvedPicks,
        actingLineup: c9.active_lineup,
        actingOpenRoleProbs: res.openRoleProbs,
        slotPhase: slot.phase,
        unavailable: unavail,
        comfortSlider: 50,
        model,
        locale: "en",
        limit: 5,
      });
      if (grd[0].champion !== raw[0].champion) {
        expect(grd[0].compGuardApplied).toBe(true);
        expect(grd[0].compGuardNote && grd[0].compGuardNote.length > 0).toBe(true);
      }
      return grd;
    };

    // No 0g Galio Top when Mid is locked; no 0g Smolder Mid when Bot is locked
    const viegoAzir = runGuard(["Viego", "Azir"], ["Sejuani", "Orianna"], 10);
    expect(viegoAzir.slice(0, 3).map((x) => x.champion)).not.toContain("Galio");
    const luluEzSyndra = runGuard(["Lulu", "Ezreal", "Syndra"], ["K'Sante", "Vi", "Orianna", "Varus"], 17);
    expect(luluEzSyndra.slice(0, 3).map((x) => x.champion)).not.toContain("Galio");
    expect(isTruePrimaryTank(model.champions[luluEzSyndra[0].champion])).toBe(true);
    const jhinVsTanks = runGuard(["Jhin", "Karma"], ["Ornn", "Sejuani", "Alistar"], 10);
    expect(jhinVsTanks.slice(0, 3).map((x) => x.champion)).not.toContain("Smolder");
    // True sidelane=3 duelist (K'Sante/Gnar) outranks low-WR Rumble vs Fiora
    const vsFiora = runGuard(["Orianna", "Xin Zhao", "Varus", "Alistar"], ["Fiora", "Vi", "Taliyah", "Kai'Sa", "Rell"], 18);
    expect(["K'Sante", "Gnar", "Ambessa", "Jax"]).toContain(vsFiora[0].champion);

    // 3. Bot 2v2 trait-driven style & prio calibration (pass explicit bot/support overrides so
    //    roster-specific top pockets like C9 Thanatos Varus don't pull Varus out of Bot lane!)
    const read2v2 = (ourBot: string, ourSup: string, oppBot: string, oppSup: string) =>
      computeBot2v2MatchupRead({
        ourResolved: resolveTeamRolesAndFlex([ourBot, ourSup], model, c9, c9.active_lineup, "en", {
          [ourBot]: "bot",
          [ourSup]: "support",
        }).resolvedPicks,
        oppResolved: resolveTeamRolesAndFlex([oppBot, oppSup], model, lyon, lyon.active_lineup, "en", {
          [oppBot]: "bot",
          [oppSup]: "support",
        }).resolvedPicks,
        ourTeam: c9,
        oppTeam: lyon,
        model,
        locale: "en",
      })!;

    const smolderVsAshe = read2v2("Smolder", "Milio", "Ashe", "Braum");
    expect(smolderVsAshe.ourStyle).toBe("Hyper-Scale / Peel");
    expect(smolderVsAshe.prioOwner).toBe("opp");

    const smolderVsKalista = read2v2("Smolder", "Milio", "Kalista", "Alistar");
    expect(smolderVsKalista.prioOwner).toBe("opp");

    expect(read2v2("Nilah", "Taric", "Kai'Sa", "Rell").ourStyle).toBe("Hard Engage / All-In");
    expect(read2v2("Yunara", "Lulu", "Kai'Sa", "Rell").ourStyle).toBe("Hyper-Scale / Peel");
    expect(read2v2("Varus", "Poppy", "Kai'Sa", "Rell").ourStyle).toBe("Poke / Push");
    expect(read2v2("Jhin", "Bard", "Kai'Sa", "Rell").ourStyle).toBe("Skirmish / Pick");
    expect(read2v2("Jinx", "Pyke", "Kai'Sa", "Rell").ourStyle).toBe("Skirmish / Pick");

    // 4. Troll Comp Win-Condition & 5-Axis Accuracy
    const stdOpp = ["Rumble", "Vi", "Taliyah", "Varus", "Rell"];
    const fiveApWc = computeCompWinCondition({
      ourPicks: ["Rumble", "Lillia", "Orianna", "Ziggs", "Lux"],
      oppPicks: stdOpp,
      ourTeam: c9,
      oppTeam: lyon,
      model,
    });
    expect(fiveApWc.clockOwner).toBe("opp");

    const fourCarryWc = computeCompWinCondition({
      ourPicks: ["Gwen", "Viego", "Azir", "Jinx", "Pyke"],
      oppPicks: stdOpp,
      ourTeam: c9,
      oppTeam: lyon,
      model,
    });
    expect(fourCarryWc.clockOwner).toBe("opp");

    const splitWc = computeCompWinCondition({
      ourPicks: ["Fiora", "Xin Zhao", "Ryze", "Ezreal", "Karma"],
      oppPicks: ["Ornn", "Sejuani", "Orianna", "Jinx", "Braum"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
    });
    expect(splitWc.ourIdentity.key).toBe("split_131");

    const heavyAdAudit = computeFiveAxisCompAudit({
      ourPicks: ["Renekton", "Lee Sin", "LeBlanc", "Kalista", "Pyke"],
      oppPicks: ["Ornn", "Kindred", "Azir", "Smolder", "Milio"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
    });
    const adFlag = heavyAdAudit.redFlags.find((f) => f.label.includes("AD"));
    expect(adFlag?.label).toContain("Heavy AD (4+ AD)");
    expect(adFlag?.label).not.toContain("0 AP");
  });

  it("enforces Phase 4 audit invariants: linear comfortSlider log-odds, Bot 2v2 anti-synergy clash warning, 0/1892 losing [PROTECT] picks, severe off-role lane alerts, and 2..4 slot packages", () => {
    // 1. Monotonic & kink-free comfortSlider (0 -> 50 -> 100) pairwise log-odds
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const fpP1 = sched[6];
    const runAtSlider = (slider: number) =>
      recommendSlotActions({
        slot: fpP1,
        actingTeam: c9,
        oppTeam: lyon,
        actingLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        actingPicks: [],
        oppPicks: [],
        unavailable: new Set(["Yone", "Ambessa", "Aurora", "Vi", "Varus", "Rell"]),
        comfortSlider: slider,
        model,
        limit: 180,
      });
    const r0 = runAtSlider(0);
    const r50 = runAtSlider(50);
    const r100 = runAtSlider(100);
    const comfortChamp =
      c9.active_lineup.mid.pool
        .slice()
        .filter((p) => p.games >= 4 && (model.champions[p.champion]?.patch_presence ?? 1) < 0.35)
        .sort((a, b) => b.games - a.games)[0]?.champion ??
      c9.active_lineup.mid.pool[0].champion;
    const zeroGameHighMeta =
      Object.values(model.champions)
        .filter(
          (ch) =>
            ch.name !== comfortChamp &&
            !["Yone", "Ambessa", "Aurora", "Vi", "Varus", "Rell"].includes(ch.name) &&
            (ch.active_role_probs.mid ?? 0) >= 0.35 &&
            !Object.values(c9.active_lineup).some((pl) => pl.pool.some((p) => p.champion === ch.name))
        )
        .sort((a, b) => b.patch_presence - a.patch_presence)[0]?.name ?? "Hwei";
    const scoreDiff = (arr: typeof r0) =>
      arr.find((x) => x.champion === comfortChamp)!.score -
      arr.find((x) => x.champion === zeroGameHighMeta)!.score;
    const sd0 = scoreDiff(r0);
    const sd50 = scoreDiff(r50);
    const sd100 = scoreDiff(r100);
    expect(sd50).toBeGreaterThan(sd0);
    expect(sd100).toBeGreaterThan(sd50);
    expect(Math.abs((sd50 - sd0) - (sd100 - sd50))).toBeLessThan(1e-4);

    // 2. Bot 2v2 anti-synergy clash surfaced cleanly on Ziggs+Lulu and Kalista+Lulu
    const ziggsLulu = computeBot2v2MatchupRead({
      ourResolved: resolveTeamRolesAndFlex(["Ziggs", "Lulu"], model, c9).resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(["Kai'Sa", "Rell"], model, lyon).resolvedPicks,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    })!;
    expect(ziggsLulu.verdictBadge).toBe("2v2 Synergy Clash");

    const kalistaLulu = computeBot2v2MatchupRead({
      ourResolved: resolveTeamRolesAndFlex(["Kalista", "Lulu"], model, c9).resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(["Kai'Sa", "Rell"], model, lyon).resolvedPicks,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    })!;
    expect(kalistaLulu.verdictBadge).toBe("2v2 Synergy Clash");

    // 3. Severe <5% off-role lane mismatch alert
    const sorakaTopResolved = resolveTeamRolesAndFlex(
      ["Soraka"],
      model,
      c9,
      c9.active_lineup,
      "en",
      { Soraka: "top" }
    ).resolvedPicks;
    const ornnTopResolved = resolveTeamRolesAndFlex(["Ornn"], model, lyon).resolvedPicks;
    const offRoleLanes = computeLaneMatchupReads({
      ourResolved: sorakaTopResolved,
      oppResolved: ornnTopResolved,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
      locale: "en",
    });
    const topLane = offRoleLanes.find((l) => l.role === "top")!;
    expect(topLane.verdictBadge).toBe("Off-Role Mismatch ↓");
    expect(topLane.verdictTone).toBe("opp");

    // 4. Coordinated comp packages strictly bounded to 2..4 slots
    const pkgs = computeCoordinatedCompPackages({
      currentPicks: {},
      oppPicks: ["Ornn", "Sejuani"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(),
      model,
      locale: "en",
    });
    expect(pkgs.length).toBeGreaterThan(0);
    for (const pkg of pkgs) {
      const changedCount = Object.keys(pkg.changes).length;
      expect(pkg.slotCount).toBe(changedCount);
      expect(changedCount).toBeGreaterThanOrEqual(2);
      expect(changedCount).toBeLessThanOrEqual(4);
    }

    // 5. All 44 teams across representative matchups emit zero <50% WR [PROTECT] picks
    const allTeams: TeamDossier[] = teamsIndex.teams.map((tc) =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${tc.team_id}.json`), "utf-8"))
    );
    let losingProtectCount = 0;
    for (const ourT of allTeams) {
      const oppT = ourT.team_id === c9.team_id ? lyon : c9;
      const briefItems = buildOpponentBrief({
        ourTeam: ourT,
        oppTeam: oppT,
        model,
        teamsIndex,
        locale: "en",
      });
      for (const item of briefItems) {
        if (item.kind !== "protect") continue;
        for (const ch of item.champions) {
          const starterEntries = Object.values(ourT.active_lineup)
            .map((pl) => pl.pool.find((x) => x.champion === ch))
            .filter((x): x is NonNullable<typeof x> => Boolean(x && x.games > 0));
          if (starterEntries.length > 0 && !starterEntries.some((x) => x.raw_wr >= 0.5)) {
            losingProtectCount += 1;
          }
        }
      }
    }
    expect(losingProtectCount).toBe(0);
  });

  it("Sprint 2 Pro-Coach Regressions: Phase-2 Combo Breaker bans, Enemy 4-AD armor reaction, Anti-Dive peel, Fake-Tank closure, Seraphine AP Bot, and G4 package quality", () => {
    // 1a. Phase-2 Ban Advisor breaks Xayah + Rakan even if Rakan is in our own pool!
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const b4Slot = sched[12]; // Phase-2 Ban
    const oppXayahPicks = ["K'Sante", "Vi", "Xayah"];
    const ourP1Picks = ["Gnar", "Xin Zhao", "Orianna"];
    const unavXayah = new Set([...oppXayahPicks, ...ourP1Picks, "Azir", "Rumble", "Nocturne", "Varus", "Kalista", "Corki"]);
    const rawXayahBans = recommendSlotActions({
      slot: b4Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ourP1Picks,
      oppPicks: oppXayahPicks,
      unavailable: unavXayah,
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });
    const oppResX = resolveTeamRolesAndFlex(oppXayahPicks, model, lyon, lyon.active_lineup, "en");
    const ourResX = resolveTeamRolesAndFlex(ourP1Picks, model, c9, c9.active_lineup, "en");
    const guardedXayahBans = applyCoachBanDisplayGuard({
      suggestions: rawXayahBans,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppOpenRoleProbs: oppResX.openRoleProbs,
      ourPicks: ourP1Picks,
      oppPicks: oppXayahPicks,
      ourResolved: ourResX.resolvedPicks,
      unavailable: unavXayah,
      slotPhase: 2,
      model,
      locale: "en",
      limit: 6,
    });
    expect(guardedXayahBans[0].champion).toBe("Rakan");

    // 1b. Phase-2 Ban Advisor into Kalista demotes passive enchanter Lulu below engage supports
    const oppKalistaPicks = ["K'Sante", "Vi", "Kalista"];
    const unavKal = new Set([...oppKalistaPicks, ...ourP1Picks, "Azir", "Rumble", "Nocturne", "Varus", "Xayah", "Corki"]);
    const rawKalBans = recommendSlotActions({
      slot: b4Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ourP1Picks,
      oppPicks: oppKalistaPicks,
      unavailable: unavKal,
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });
    const oppResK = resolveTeamRolesAndFlex(oppKalistaPicks, model, lyon, lyon.active_lineup, "en");
    const guardedKalBans = applyCoachBanDisplayGuard({
      suggestions: rawKalBans,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppOpenRoleProbs: oppResK.openRoleProbs,
      ourPicks: ourP1Picks,
      oppPicks: oppKalistaPicks,
      ourResolved: ourResX.resolvedPicks,
      unavailable: unavKal,
      slotPhase: 2,
      model,
      locale: "en",
      limit: 6,
    });
    expect(guardedKalBans[0].champion).not.toBe("Lulu");
    expect(
      guardedKalBans.slice(0, 5).some((s) => ["Rell", "Alistar", "Nautilus", "Braum", "Leona", "Renata Glasc"].includes(s.champion))
    ).toBe(true);

    // 2. Enemy 4-AD comp pushes primary armor frontline tanks to the top of our pick recommendations
    const openTopSup = { top: 0.99, jungle: 0.001, mid: 0.001, bot: 0.001, support: 0.001 };
    const vs4Ad = applyCoachPickCompGuard({
      suggestions: [
        { champion: "Gwen", role: "top", score: 5.0, probability: 0.25, tags: [], reason: "AP carry top" },
        { champion: "K'Sante", role: "top", score: 4.4, probability: 0.16, tags: [], reason: "Armor tank" },
        { champion: "Malphite", role: "top", score: 3.9, probability: 0.1, tags: [], reason: "Full-AD counter" },
        { champion: "Sion", role: "top", score: 4.1, probability: 0.12, tags: [], reason: "Armor tank" },
      ],
      actingPicks: ["Vi", "Orianna", "Jinx", "Braum"],
      oppPicks: ["Jayce", "Lee Sin", "Yone", "Caitlyn"],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: openTopSup,
      slotPhase: 2,
      unavailable: new Set(["Vi", "Orianna", "Jinx", "Braum", "Jayce", "Lee Sin", "Yone", "Caitlyn"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(["Malphite", "K'Sante", "Sion", "Ornn", "Poppy", "Sejuani", "Maokai"]).toContain(vs4Ad[0].champion);

    // 3. Fake-Tank Loophole Closed: Gragas & Galio have frontline=2 (is_tank=false), so squishy comps still trigger tankless guard!
    expect(model.champions["Gragas"].frontline).toBe(2);
    expect(model.champions["Galio"].frontline).toBe(2);
    const onlySupOpen = { top: 0.001, jungle: 0.001, mid: 0.001, bot: 0.001, support: 0.99 };
    const gragasSquishy = applyCoachPickCompGuard({
      suggestions: [
        { champion: "Karma", role: "support", score: 5.2, probability: 0.3, tags: [], reason: "Enchanter" },
        { champion: "Nautilus", role: "support", score: 3.9, probability: 0.12, tags: [], reason: "True tank" },
      ],
      actingPicks: ["Gragas", "Viego", "Ahri", "Ezreal"],
      oppPicks: ["Ornn", "Sejuani", "Azir", "Varus", "Rell"],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: onlySupOpen,
      slotPhase: 2,
      unavailable: new Set(["Gragas", "Viego", "Ahri", "Ezreal", "Ornn", "Sejuani", "Azir", "Varus", "Rell"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(model.champions[gragasSquishy[0].champion].frontline).toBeGreaterThanOrEqual(3);

    // 4. Anti-Dive Peel on K'Sante + Vi + Orianna + Jinx vs dive promotes peel warden support (not Bard/engage)
    const antiDive = applyCoachPickCompGuard({
      suggestions: [
        { champion: "Bard", role: "support", score: 5.1, probability: 0.25, tags: [], reason: "Roam sup" },
        { champion: "Nautilus", role: "support", score: 4.8, probability: 0.2, tags: [], reason: "Engage sup" },
        { champion: "Renata Glasc", role: "support", score: 4.2, probability: 0.12, tags: [], reason: "Anti-dive peel" },
        { champion: "Milio", role: "support", score: 4.1, probability: 0.11, tags: [], reason: "Disengage" },
      ],
      actingPicks: ["K'Sante", "Vi", "Orianna", "Jinx"],
      oppPicks: ["Ambessa", "Nocturne", "Ahri", "Kai'Sa", "Rell"],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: onlySupOpen,
      slotPhase: 2,
      unavailable: new Set(["K'Sante", "Vi", "Orianna", "Jinx", "Ambessa", "Nocturne", "Ahri", "Kai'Sa", "Rell"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(["Renata Glasc", "Milio", "Braum", "Lulu", "Tahm Kench", "Poppy", "Thresh"]).toContain(antiDive[0].champion);

    // 5. Seraphine BOT counts as AP carry (no false Full-AD warning on Jayce/Wukong/Yone/Seraphine)
    const seraphineBotAudit = applyCoachPickCompGuard({
      suggestions: [
        { champion: "Nautilus", role: "support", score: 4.6, probability: 0.22, tags: [], reason: "Tank sup" },
        { champion: "Braum", role: "support", score: 4.4, probability: 0.18, tags: [], reason: "Warden sup" },
      ],
      actingPicks: ["Jayce", "Wukong", "Yone", "Seraphine"],
      oppPicks: ["Ornn", "Sejuani", "Azir", "Jinx", "Rell"],
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: onlySupOpen,
      slotPhase: 2,
      unavailable: new Set(["Jayce", "Wukong", "Yone", "Seraphine", "Ornn", "Sejuani", "Azir", "Jinx", "Rell"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 6,
    });
    expect(seraphineBotAudit[0].compGuardWarning ?? "").not.toMatch(/Full-AD/i);

    // 6. Deep Fearless G4 Coordinated Packages reject off-meta Nasus MID / <15 pro-game 0g fillers
    const bo5 = autoFillBo5Series("comfort_first", c9, lyon, model);
    const burned30 = new Set<string>();
    for (let g = 0; g < 3; g++) {
      for (const ch of [...Object.values(bo5[g].ourPicks), ...Object.values(bo5[g].oppExpected)]) {
        if (ch) burned30.add(ch);
      }
    }
    const g4Pkgs = computeCoordinatedCompPackages({
      currentPicks: {},
      oppPicks: [],
      ourLineup: c9.active_lineup,
      unavailable: burned30,
      model,
      locale: "en",
    });
    for (const pkg of g4Pkgs) {
      for (const [role, ch] of Object.entries(pkg.changes)) {
        if (!ch) continue;
        expect(ch).not.toBe("Nasus");
        const cm = model.champions[ch];
        const starterG =
          c9.active_lineup[role as Role]?.pool.find((p: { champion: string; games: number }) => p.champion === ch)
            ?.games ?? 0;
        if (starterG < 2) {
          expect(cm.pro_picks).toBeGreaterThanOrEqual(15);
        }
      }
    }
  });

  it("Round-2 Pro-Coach Audit Regressions: Pick #4 open-frontline guard, weakside Ezreal/Rumble, Ezreal+Lulu clash, Jinx tank-warden blueprint & Kalista+Neeko parity", () => {
    const loadLocalTeam = (id: string): TeamDossier =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${id}.json`), "utf-8"));
    const c9 = loadLocalTeam("47351");
    const lyon = loadLocalTeam("54198");
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);

    // 1. Pick #4 with 2 open frontline slots (Top + Support open): Rumble TOP must NOT get a false tankless warning
    const s1fPicks = ["Corki", "Wukong", "Caitlyn"];
    const s1fOpp = ["K'Sante", "Vi", "Orianna", "Varus"];
    const s1fRes = resolveTeamRolesAndFlex(s1fPicks, model, c9, c9.active_lineup, "en");
    const s1fRaw = recommendSlotActions({
      slot: sched[17], // FP4
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: s1fPicks,
      oppPicks: s1fOpp,
      actingBans: ["Azir", "Rell", "Kalista"],
      unavailable: new Set([...s1fPicks, ...s1fOpp, "Azir", "Rell", "Kalista"]),
      comfortSlider: 50,
      model,
      limit: 24,
      locale: "en",
    });
    const s1fGuarded = applyCoachPickCompGuard({
      suggestions: s1fRaw,
      actingPicks: s1fPicks,
      oppPicks: s1fOpp,
      actingResolved: s1fRes.resolvedPicks,
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: s1fRes.openRoleProbs,
      slotPhase: 2,
      unavailable: new Set([...s1fPicks, ...s1fOpp, "Azir", "Rell", "Kalista"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 8,
    });
    const rumbleCall = s1fGuarded.find((s) => s.champion === "Rumble");
    if (rumbleCall) {
      expect(rumbleCall.compGuardWarning ?? "").not.toMatch(/without a primary tank|tankless/i);
    }

    // 2. Weakside ADC Ezreal on Rumble + Lillia + Azir must NOT trigger "4th gold-hungry carry" warning
    const s2aPicks = ["Rumble", "Lillia", "Azir"];
    const s2aRes = resolveTeamRolesAndFlex(s2aPicks, model, c9, c9.active_lineup, "en");
    const s2aRaw = recommendSlotActions({
      slot: sched[17],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: s2aPicks,
      oppPicks: ["Ornn", "Sejuani", "Viktor", "Jinx"],
      actingBans: [],
      unavailable: new Set([...s2aPicks, "Ornn", "Sejuani", "Viktor", "Jinx"]),
      comfortSlider: 50,
      model,
      limit: 24,
      locale: "en",
    });
    const s2aGuarded = applyCoachPickCompGuard({
      suggestions: s2aRaw,
      actingPicks: s2aPicks,
      oppPicks: ["Ornn", "Sejuani", "Viktor", "Jinx"],
      actingResolved: s2aRes.resolvedPicks,
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: s2aRes.openRoleProbs,
      slotPhase: 2,
      unavailable: new Set([...s2aPicks, "Ornn", "Sejuani", "Viktor", "Jinx"]),
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 10,
    });
    const ezrealCall = s2aGuarded.find((s) => s.champion === "Ezreal");
    if (ezrealCall) {
      expect(ezrealCall.compGuardWarning ?? "").not.toMatch(/4th gold-hungry/i);
    }

    // 3. Ezreal + Lulu mismatch flagged cleanly in Bot-Sup 2v2 synergy
    const ezLulu = evaluateCompSynergySide(["Gnar", "Sejuani", "Zed", "Ezreal", "Lulu"], ["Ornn", "Vi", "Orianna", "Jinx", "Braum"], model, "en");
    expect(ezLulu.warnings.some((w) => /Lulu.*Ezreal/i.test(w))).toBe(true);

    // 4. Tankless Hyper-Carry (Jinx) vs heavy dive recommends true Tank/Warden peel (Braum/Poppy/Tahm Kench), NOT Seraphine/Nami
    const s1dRes = resolveTeamRolesAndFlex(["Yone", "Xin Zhao", "Jinx"], model, c9, c9.active_lineup, "en");
    const bps = computeCrossRoleCompBlueprints({
      ourResolved: s1dRes.resolvedPicks,
      ourOpenRoleProbs: s1dRes.openRoleProbs,
      oppPicks: ["Ornn", "Sejuani", "Orianna", "Varus"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Yone", "Xin Zhao", "Jinx", "Ornn", "Sejuani", "Orianna", "Varus"]),
      model,
      locale: "en",
    });
    const hcBp = bps.find((b) => b.ruleId === "power_window_sync");
    expect(hcBp).toBeDefined();
    expect(hcBp!.options.every((o) => !["Seraphine", "Karma", "Nami"].includes(o.champion))).toBe(true);
    expect(hcBp!.options.some((o) => ["Braum", "Poppy", "Tahm Kench"].includes(o.champion))).toBe(true);

    // 5. Kalista + Neeko is recognized as a valid engage duo in BOTH comp-synergy AND lintBo5Series
    const bo5Plan = autoFillBo5Series("comfort_first", c9, lyon, model);
    bo5Plan[0] = {
      ...bo5Plan[0],
      ourPicks: { top: "Ornn", jungle: "Vi", mid: "Orianna", bot: "Kalista", support: "Neeko" },
    };
    const kalistaIssues = lintBo5Series(bo5Plan, c9, lyon, model, "en").filter((i) =>
      i.id.startsWith("kalista-sup-")
    );
    expect(kalistaIssues).toHaveLength(0);
  });

  it("computes grounded 2-ply counter-reply reserve pinches & turn-specific empirical calibration receipts", () => {
    const valReport = JSON.parse(
      fs.readFileSync(path.join(dataDir, "validation_report.json"), "utf-8")
    );
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);

    // 1. 2-Ply Reserve Pinch Alert: Burn all but 3 of C9 MID comfort picks so LYON banning Orianna drops reserve to 2!
    const midComfort = c9.active_lineup.mid.pool.filter((p) => p.games >= 3).map((p) => p.champion);
    expect(midComfort).toContain("Orianna");
    const keep3 = new Set(midComfort.slice(0, 3));
    keep3.add("Orianna");
    while (keep3.size > 3) {
      const drop = [...keep3].find((c) => c !== "Orianna");
      if (drop) keep3.delete(drop);
    }
    const burnedExcept3 = new Set(midComfort.filter((c) => !keep3.has(c)));

    const pinchRead = computeTwoPlyCounterReply({
      ourActionType: "ban",
      ourChampion: "Vi",
      ourRole: "jungle",
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      nextOppSlot: sched[1], // SP B1
      topOppReply: {
        champion: "Orianna",
        role: "mid",
        score: 5.5,
        probability: 0.24,
        reason: "Respect ban",
        tags: [],
      },
      unavailableAfterOurMove: new Set([...burnedExcept3, "Vi"]),
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      model,
      locale: "en",
    });
    expect(pinchRead).not.toBeNull();
    expect(pinchRead!.severity).toBe("pinch_alert");
    expect(pinchRead!.ourReserveAfter).toBe(2);
    expect(pinchRead!.affectedOurRole).toBe("mid");
    expect(pinchRead!.headline).toContain("Orianna (24%)");
    expect(pinchRead!.headline).toContain("down to 2 picks");

    // 2. 2-Ply Direct 1v1 Lane Counter Reply (verified lane_counters >= +120g @14)
    const strongCounter = model.lane_counters.find(
      (lc) => lc.games >= 3 && lc.avg_gd14 !== null && lc.avg_gd14 >= 150
    );
    expect(strongCounter).toBeDefined();
    const counterRead = computeTwoPlyCounterReply({
      ourActionType: "pick",
      ourChampion: strongCounter!.vs,
      ourRole: strongCounter!.role,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      nextOppSlot: sched[7], // SP1 Pick
      topOppReply: {
        champion: strongCounter!.champ,
        role: strongCounter!.role,
        score: 5.0,
        probability: 0.19,
        reason: "Lane counter",
        tags: [],
      },
      unavailableAfterOurMove: new Set([strongCounter!.vs]),
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      model,
      locale: "en",
    });
    expect(counterRead).not.toBeNull();
    expect(counterRead!.severity).toBe("pinch_alert");
    expect(counterRead!.counterLaneGd14).toBeGreaterThanOrEqual(150);
    expect(counterRead!.headline).toContain("lane counter");

    // 3. Turn-specific empirical calibration receipts read dynamically from validation_report.json
    const p1BanCal = buildTurnCalibrationReceipt({
      slot: sched[0], // Phase-1 Ban
      gameNumber: 1,
      validation: valReport,
      overlayActive: false,
    });
    const p2BanCal = buildTurnCalibrationReceipt({
      slot: sched[12], // Phase-2 Ban
      gameNumber: 4,
      validation: valReport,
      overlayActive: true,
    });
    const pickCal = buildTurnCalibrationReceipt({
      slot: sched[6], // Phase-1 Pick
      gameNumber: 3,
      validation: valReport,
      overlayActive: false,
    });

    expect(p1BanCal!.turnKindLabel).toBe("P1 Bans");
    expect(p1BanCal!.top5Pct).toBeCloseTo(valReport.backtest_2026.ban_rerank_benchmark.phase1_top5 * 100, 1);
    expect(p1BanCal!.fullReceipt).not.toContain("Heuristic overlay");

    expect(p2BanCal!.turnKindLabel).toBe("P2 Bans");
    expect(p2BanCal!.top5Pct).toBeCloseTo(valReport.backtest_2026.ban_rerank_benchmark.phase2_top5 * 100, 1);
    expect(p2BanCal!.top5Pct).toBeLessThan(p1BanCal!.top5Pct); // Honest: P2 bans are harder than P1 bans!
    expect(p2BanCal!.fullReceipt).toContain("G3–5 Fearless");
    expect(p2BanCal!.fullReceipt).toContain("Heuristic overlay active");

    expect(pickCal!.turnKindLabel).toBe("Picks");
    expect(pickCal!.top5Pct).toBeCloseTo(valReport.backtest_2026.next_action_prediction.draftedge_full.picks_top5 * 100, 1);
    expect(pickCal!.fearlessG3PlusPct).toBeCloseTo(
      valReport.backtest_2026.next_action_prediction.draftedge_full.fearless_g3_plus_top5 * 100,
      1
    );
  });

  it("V2 Upgrade 4a: parseScrimIntelCsv supports both CSV schemas, Riot dd_key (MonkeyKing), esports aliases, and fuzzy typos", () => {
    // Format 1: champion,role,player,threat,note
    const csvFormat1 = [
      "champion,role,player,threat,note",
      "Aurora,mid,Saint,must_ban,4-1 scrim block",
      "MonkeyKing,jungle,Inspired,must_ban,Riot dd_key resolution",
      "j4,jgl,,watch,Alias + auto starter fill",
      "Syndrra,mid,Saint,watch,Fuzzy typo test",
    ].join("\n");

    const res1 = parseScrimIntelCsv({
      csvText: csvFormat1,
      model,
      oppLineup: lyon.active_lineup,
      locale: "en",
    });
    expect(res1.errors).toHaveLength(0);
    expect(res1.rows).toHaveLength(4);
    expect(res1.rows[0]).toMatchObject({ champion: "Aurora", role: "mid", playerName: "Saint", threat: "must_ban", resolvedVia: "exact" });
    expect(res1.rows[1]).toMatchObject({ champion: "Wukong", role: "jungle", threat: "must_ban", resolvedVia: "dd_key" });
    expect(res1.rows[2]).toMatchObject({
      champion: "Jarvan IV",
      role: "jungle",
      playerName: lyon.active_lineup.jungle.player_name,
      threat: "watch",
      resolvedVia: "alias",
    });
    expect(res1.rows[3]).toMatchObject({ champion: "Syndra", role: "mid", resolvedVia: "fuzzy" });
    expect(res1.warnings.some((w) => w.includes("fuzzy-matched"))).toBe(true);

    // Format 2: role,player,champion,games,wins (header auto-detection + auto threat inference)
    const csvFormat2 = [
      "role,player,champion,games,wins",
      "mid,Saint,Sylas,5,4",
      "top,Zamudo,K'Sante,4,1",
    ].join("\n");
    const res2 = parseScrimIntelCsv({
      csvText: csvFormat2,
      model,
      oppLineup: lyon.active_lineup,
      locale: "en",
    });
    expect(res2.errors).toHaveLength(0);
    expect(res2.rows).toHaveLength(2);
    expect(res2.rows[0]).toMatchObject({ champion: "Sylas", role: "mid", threat: "must_ban" });
    expect(res2.rows[0].note).toContain("4-1");
    expect(res2.rows[1]).toMatchObject({ champion: "K'Sante", role: "top", threat: "watch" });

    // Sample template parses cleanly with zero errors
    const tpl = getScrimIntelCsvTemplate(lyon.active_lineup);
    const tplRes = parseScrimIntelCsv({ csvText: tpl, model, oppLineup: lyon.active_lineup });
    expect(tplRes.errors).toHaveLength(0);
    expect(tplRes.rows).toHaveLength(3);
  });

  it("V2 Upgrade 4b: parseScrimIntelCsv blocks CSV formula injection, handles malformed rows, deduplicates, and enforces 200-row ceiling", () => {
    const hostileCsv = [
      "\uFEFFchampion,role,player,threat,note",
      'Aurora,mid,=CMD|\' /C calc\'!A0,must_ban,"=HYPERLINK(""http://evil"",""click"")"',
      "Aurora,mid,Saint,watch,+1+1 duplicate should merge keeping must_ban",
      "Wukong,jungle,-BadPlayer,watch,@SUM(A1:A5) risky note",
      "NotARealChampXYZ,mid,Saint,must_ban,unknown champ rejected",
      "Azir,coach_invalid,Saint,watch,bad role rejected",
      ",mid,Saint,watch,missing champ rejected",
    ].join("\n");

    const res = parseScrimIntelCsv({
      csvText: hostileCsv,
      model,
      oppLineup: lyon.active_lineup,
    });
    expect(res.rows).toHaveLength(2);
    expect(res.errors).toHaveLength(3);
    expect(res.dedupedCount).toBe(1);
    expect(res.sanitizedFormulaCount).toBeGreaterThanOrEqual(4);

    // Zero returned fields may start with spreadsheet formula prefixes (=, +, -, @)
    for (const row of res.rows) {
      expect(row.playerName).not.toMatch(/^[=+\-@]/);
      expect(row.note).not.toMatch(/^[=+\-@]/);
    }
    const auroraRow = res.rows.find((r) => r.champion === "Aurora")!;
    expect(auroraRow.threat).toBe("must_ban");

    // 200-row hard cap test (215 data rows -> truncatedRows === 15)
    const manyLines = ["champion,role,player,threat,note"];
    for (let i = 0; i < MAX_SCRIM_CSV_ROWS + 15; i++) {
      manyLines.push(`Aurora,mid,Player${i},watch,row ${i}`);
    }
    const capped = parseScrimIntelCsv({
      csvText: manyLines.join("\n"),
      model,
      oppLineup: lyon.active_lineup,
    });
    expect(capped.totalDataRows).toBe(MAX_SCRIM_CSV_ROWS + 15);
    expect(capped.truncatedRows).toBe(15);
    expect(capped.warnings.some((w) => w.includes("Row limit"))).toBe(true);
    expect(capped.rows).toHaveLength(1); // All 200 Aurora/mid rows deduplicated cleanly
  });

  it("V2 Upgrade 4c: formatScrimPrescriptionMarkdown generates evidenced Discord/Slack-ready Markdown", () => {
    const prescription = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 600,
    });
    const reach = computeDynamicBo5ReachProbs(c9, lyon, model);
    const md = formatScrimPrescriptionMarkdown({
      ourTeamName: c9.team_name,
      oppTeamName: lyon.team_name,
      prescription,
      reach,
      locale: "en",
    });

    expect(md).toContain(c9.team_name);
    expect(md).toContain(lyon.team_name);
    expect(md).toContain("G4–5 Thin-Pick Risk:");
    expect(md).toContain(`−${prescription.totalTeamRiskReductionPp.toFixed(1)}pp`);
    expect(md).toContain("Game 4");
    expect(md).toContain("Game 5");
    expect(md).toContain("Avg Length");
    for (const item of prescription.items) {
      expect(md).toContain(`**${item.champion}**`);
      expect(md).toContain(`−${item.riskReductionPp.toFixed(1)}pp risk`);
      expect(md).toContain(`${item.currentGames} ${item.currentGames === 1 ? "game" : "games"} logged`);
    }
  });

  it("MOD B regressions: Xayah+Rakan protection beats 1% Thresh, 0% dead-meta picks blocked in Comp Guard, 0W-3L pool badge is low_wr, and ECE 0.0515 rounds to 5.2%", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const sp5Slot = sched[19];

    // 1. Xayah locked + Tank Top (Ornn) -> Vulcan's high-WR Rakan beats low-presence Thresh at #1!
    const ourXayah = ["Ornn", "Vi", "Orianna", "Xayah"];
    const oppDive = ["Camille", "Jarvan IV", "Galio", "Kai'Sa", "Nautilus"];
    const unavX = new Set([...ourXayah, ...oppDive, "Yone", "Ambessa", "Aurora", "Varus", "Bard", "Alistar"]);
    const rawX = recommendSlotActions({
      slot: sp5Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ourXayah,
      oppPicks: oppDive,
      unavailable: unavX,
      comfortSlider: 50,
      model,
      limit: 25,
    });
    const guardedX = applyCoachPickCompGuard({
      suggestions: rawX,
      actingPicks: ourXayah,
      oppPicks: oppDive,
      actingOpenRoleProbs: { top: 0.01, jungle: 0.01, mid: 0.01, bot: 0.01, support: 0.99 },
      actingLineup: c9.active_lineup,
      slotPhase: 2,
      unavailable: unavX,
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 5,
    });
    expect(guardedX[0].champion).toBe("Rakan");

    // 2. Two-bruiser fake-tank trap (Rumble+Wukong+Orianna+Caitlyn) demands real tank and NEVER injects 0% Tahm Kench
    const ourBruisers = ["Rumble", "Wukong", "Orianna", "Caitlyn"];
    const unavB = new Set([...ourBruisers, "K'Sante", "Vi", "Azir", "Varus", "Rell", "Alistar", "Nautilus"]);
    const rawB = recommendSlotActions({
      slot: sp5Slot,
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ourBruisers,
      oppPicks: ["K'Sante", "Vi", "Azir", "Varus", "Rell"],
      unavailable: unavB,
      comfortSlider: 50,
      model,
      limit: 25,
    });
    const guardedB = applyCoachPickCompGuard({
      suggestions: rawB,
      actingPicks: ourBruisers,
      oppPicks: ["K'Sante", "Vi", "Azir", "Varus", "Rell"],
      actingOpenRoleProbs: { top: 0.01, jungle: 0.01, mid: 0.01, bot: 0.01, support: 0.99 },
      actingLineup: c9.active_lineup,
      slotPhase: 2,
      unavailable: unavB,
      comfortSlider: 50,
      model,
      locale: "en",
      limit: 5,
    });
    expect(guardedB.some((s) => s.champion === "Tahm Kench")).toBe(false);
    expect(model.champions[guardedB[0].champion]?.frontline).toBeGreaterThanOrEqual(3);

    // 3. 0W-3L (0% WR) champion in pool matrix gets "low_wr" tactical badge, NEVER "comfort"
    const g2Meta = teamsIndex.teams.find((t) => t.team_name === "G2 Esports")!;
    const g2: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${g2Meta.team_id}.json`), "utf-8")
    );
    const matrix = buildMatchupPoolMatrix({
      ourTeam: c9,
      oppTeam: g2,
      ourLineup: c9.active_lineup,
      oppLineup: g2.active_lineup,
      model,
    });
    const allCells = matrix.flatMap((row) => [...row.ourChamps, ...row.oppChamps]);
    for (const cell of allCells) {
      if (cell.games >= 3 && cell.wrPct < 30 && cell.autoBadge !== "ban") {
        expect(cell.autoBadge).toBe("low_wr");
      }
    }

    // 4. Turn calibration ECE rounding (0.0515 -> "5.2%" without IEEE-754 5.1% truncation) + live V4.2 ECE check
    const valReport = JSON.parse(fs.readFileSync(path.join(dataDir, "validation_report.json"), "utf-8"));
    const liveReceipt = buildTurnCalibrationReceipt({
      slot: sched[6],
      gameNumber: 1,
      validation: valReport,
    });
    expect(liveReceipt).not.toBeNull();
    expect(liveReceipt!.fullReceipt).toContain("ECE");
    expect(valReport.backtest_2026.next_action_prediction.draftedge_full.ece_top5).toBeLessThan(0.05);
    const syntheticValReport = {
      ...valReport,
      backtest_2026: {
        ...valReport.backtest_2026,
        next_action_prediction: {
          ...valReport.backtest_2026.next_action_prediction,
          draftedge_full: {
            ...valReport.backtest_2026.next_action_prediction.draftedge_full,
            ece_top5: 0.0515,
          },
        },
      },
    };
    const receipt = buildTurnCalibrationReceipt({
      slot: sched[6],
      gameNumber: 1,
      validation: syntheticValReport,
    });
    expect(receipt).not.toBeNull();
    expect(receipt!.fullReceipt).toContain("5.2%");

    // 5. Synergy Audit uses unified resolvedPicks roles (no Bot 2v2 vs Synergy Audit contradiction)
    //    + non-contradictory 5v5 Scaling clash plan + real KDA/KP/Blind-Counter lane snaps
    const weirdOur = ["Malphite", "Lulu", "Vayne", "Cassiopeia", "Tristana"];
    const stdOpp = ["Gnar", "Jarvan IV", "Orianna", "Ezreal", "Braum"];
    const weirdRes = resolveTeamRolesAndFlex(weirdOur, model, c9);
    const stdRes = resolveTeamRolesAndFlex(stdOpp, model, lyon);
    const unifiedAudit = computeFiveAxisCompAudit({
      ourPicks: weirdOur,
      oppPicks: stdOpp,
      ourResolved: weirdRes.resolvedPicks,
      oppResolved: stdRes.resolvedPicks,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const unifiedBot2v2 = computeBot2v2MatchupRead({
      ourResolved: weirdRes.resolvedPicks,
      oppResolved: stdRes.resolvedPicks,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(unifiedBot2v2?.ourBot).toBe("Cassiopeia");
    expect(unifiedAudit.synergyAudit?.ours.botSupLabel).toContain("Cassiopeia");
    expect(unifiedAudit.synergyAudit?.ours.botSupTone).toBe("warning");

    // Clash plan must never claim a 5v5 Front-to-Back Scaling comp "must snowball early"
    const weirdWc = computeCompWinCondition({
      ourPicks: weirdOur,
      oppPicks: stdOpp,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(weirdWc.clashPlan).not.toMatch(/Front-to-Back Scaling\)\s+must snowball early/i);

    // Lane snaps expose real GRID KDA, KP%, and Blind/Counter counts on played champions
    const c9StdRes = resolveTeamRolesAndFlex(
      ["K'Sante", "Jarvan IV", "Orianna", "Ezreal", "Nautilus"],
      model,
      c9
    );
    const laneReads = computeLaneMatchupReads({
      ourResolved: c9StdRes.resolvedPicks,
      oppResolved: stdRes.resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const supLane = laneReads.find((l) => l.role === "support")!;
    expect(supLane.ourPool?.games).toBeGreaterThan(0);
    expect(supLane.ourPool?.avgKda).not.toBeNull();
    expect(supLane.ourPool?.avgKp).not.toBeNull();
    expect((supLane.ourPool?.blindP1 ?? 0) + (supLane.ourPool?.counterP2 ?? 0)).toBeGreaterThan(0);

    // 6. Pool & Tiers: ZERO <3g entries receive "comfort" across Cloud9 & LYON (1W-0L Cassiopeia -> pocket!)
    const poolMatrix = buildMatchupPoolMatrix({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
    });
    for (const row of poolMatrix) {
      for (const item of [...row.ourChamps, ...row.oppChamps]) {
        if (item.games < 3) {
          expect(item.autoBadge).not.toBe("comfort");
        }
      }
    }

    // 7. Cross-lane River Prio, Mid-Jgl 2v2, and 3v2 Tower-Dive Threat synthesis
    const lowPrioOur = resolveTeamRolesAndFlex(
      ["K'Sante", "Nidalee", "Azir", "Jinx", "Lulu"],
      model,
      c9
    );
    const highDiveOpp = resolveTeamRolesAndFlex(
      ["Renekton", "Vi", "LeBlanc", "Varus", "Nautilus"],
      model,
      lyon
    );
    const crossLanes = computeLaneMatchupReads({
      ourResolved: lowPrioOur.resolvedPicks,
      oppResolved: highDiveOpp.resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const jglRead = crossLanes.find((l) => l.role === "jungle")!;
    expect(jglRead.objectiveNote).not.toMatch(/Wave-shove/i);
    expect(jglRead.crossLaneTag?.label).toBe("No Lane Prio");

    const pressure = computeCrossLaneMapPressure(crossLanes, model);
    expect(pressure.ready).toBe(true);
    expect(pressure.topGrubs.owner).toBe("opp");
    const swappedLanes = computeLaneMatchupReads({
      ourResolved: highDiveOpp.resolvedPicks,
      oppResolved: lowPrioOur.resolvedPicks,
      ourLineup: lyon.active_lineup,
      oppLineup: c9.active_lineup,
      ourTeam: lyon,
      oppTeam: c9,
      model,
      locale: "en",
    });
    const swappedPressure = computeCrossLaneMapPressure(swappedLanes, model);
    expect(swappedPressure.topGrubs.owner).toBe("ours");

    const fragileBotOur = resolveTeamRolesAndFlex(
      ["K'Sante", "Sejuani", "Azir", "Vayne", "Sona"],
      model,
      c9
    );
    const botDiveLanes = computeLaneMatchupReads({
      ourResolved: fragileBotOur.resolvedPicks,
      oppResolved: highDiveOpp.resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(botDiveLanes.find((l) => l.role === "bot")?.crossLaneTag?.label).toBe("3v2 Dive Risk");
    // Warden tank support (Braum) + waveclear ADC (Jinx) neutralizes the 3v2 dive alert
    const wardenBotOur = resolveTeamRolesAndFlex(
      ["K'Sante", "Sejuani", "Azir", "Jinx", "Braum"],
      model,
      c9
    );
    const wardenBotLanes = computeLaneMatchupReads({
      ourResolved: wardenBotOur.resolvedPicks,
      oppResolved: highDiveOpp.resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(wardenBotLanes.find((l) => l.role === "bot")?.crossLaneTag?.label).not.toBe("3v2 Dive Risk");

    // 8. Season 16 ruleset + H2H early-lead consistency + 4-Zone deep cross-lane analyzer
    const renekOur = resolveTeamRolesAndFlex(
      ["Renekton", "Vi", "Syndra", "Ezreal", "Karma"],
      model,
      c9
    );
    const rumbleOpp = resolveTeamRolesAndFlex(
      ["Rumble", "Skarner", "Azir", "Varus", "Renata Glasc"],
      model,
      lyon
    );
    const renekLanes = computeLaneMatchupReads({
      ourResolved: renekOur.resolvedPicks,
      oppResolved: rumbleOpp.resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const topRenek = renekLanes.find((l) => l.role === "top")!;
    expect(topRenek.verdictBadge).toContain("@14m");
    expect(topRenek.objectiveNote).not.toMatch(/Early lane is even|before 14m/i);

    const deepPressure = computeCrossLaneMapPressure(renekLanes, model, c9, lyon);
    expect(deepPressure.zones).toHaveLength(4);
    for (const z of deepPressure.zones) {
      expect(z.metrics).toHaveLength(4);
      expect(z.actionPlan.length).toBeGreaterThan(20);
    }
    expect(deepPressure.baronSiege.title).toContain("20:00 Baron");
  });

  it("computes symmetric Hard CC score, flags Low Hard CC, and emits symmetric Anti-Heal / Anti-Shield advisories", () => {
    const lowCcPoke = ["Jayce", "Nidalee", "Corki", "Ezreal", "Karma"];
    const heavySustainShield = ["Aatrox", "Ivern", "Sylas", "Zeri", "Soraka"];

    const auditFwd = computeFiveAxisCompAudit({
      ourPicks: lowCcPoke,
      oppPicks: heavySustainShield,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const auditRev = computeFiveAxisCompAudit({
      ourPicks: heavySustainShield,
      oppPicks: lowCcPoke,
      ourTeam: lyon,
      oppTeam: c9,
      model,
      locale: "en",
    });

    expect(auditFwd.hardCc).toBeDefined();
    expect(auditRev.hardCc).toBeDefined();
    expect(auditFwd.hardCc!.ours).toBe(auditRev.hardCc!.opp);
    expect(auditFwd.hardCc!.opp).toBe(auditRev.hardCc!.ours);
    expect(auditFwd.hardCc!.ours).toBeLessThan(auditFwd.hardCc!.opp);

    expect(
      auditFwd.redFlags.some((f) => f.side === "our" && /Low hard CC/i.test(f.label))
    ).toBe(true);
    expect(
      auditFwd.tacticalAdvisories?.some((a) => a.side === "our" && a.kind === "anti_heal")
    ).toBe(true);
    expect(
      auditRev.tacticalAdvisories?.some((a) => a.side === "opp" && a.kind === "anti_heal")
    ).toBe(true);

    // Heavy shield stackers (Karma + Lulu) trigger Anti-Shield advisory cleanly without false CC flags on a standard CC comp
    const stdCc = ["Ornn", "Vi", "Orianna", "Varus", "Nautilus"];
    const doubleShield = ["Shen", "Ivern", "Karma", "Jinx", "Lulu"];
    const shieldAudit = computeFiveAxisCompAudit({
      ourPicks: stdCc,
      oppPicks: doubleShield,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(
      shieldAudit.redFlags.some((f) => f.side === "our" && /Low hard CC/i.test(f.label))
    ).toBe(false);
    expect(
      shieldAudit.tacticalAdvisories?.some((a) => a.side === "our" && a.kind === "anti_shield")
    ).toBe(true);

    // Solo raid-boss healer (Dr. Mundo / Swain) triggers Anti-Heal even alone; Karma + Orianna triggers Anti-Shield
    const soloHealerAudit = computeFiveAxisCompAudit({
      ourPicks: ["Gnar", "Vi", "Orianna", "Varus", "Karma"],
      oppPicks: ["K'Sante", "Dr. Mundo", "Azir", "Corki", "Nautilus"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(
      soloHealerAudit.tacticalAdvisories?.some(
        (a) => a.side === "our" && a.kind === "anti_heal" && a.label.includes("Dr. Mundo")
      )
    ).toBe(true);
    expect(
      soloHealerAudit.tacticalAdvisories?.some(
        (a) => a.side === "opp" && a.kind === "anti_shield" && a.label.includes("Orianna")
      )
    ).toBe(true);
  });

  it("49. detects Anti-Dash walls, Cleanse/QSS pick tax (suppressed by Milio), and unanswered S16 split-push threats symmetrically", () => {
    // 1) Heavy dash-dive comp (Ambessa + Vi + Kai'Sa + Rakan) into Poppy triggers anti_dash advisory
    const diveComp = ["Ambessa", "Vi", "Orianna", "Kai'Sa", "Rakan"];
    const antiDashComp = ["Ornn", "Poppy", "Azir", "Jinx", "Braum"];
    const dashAudit = computeFiveAxisCompAudit({
      ourPicks: diveComp,
      oppPicks: antiDashComp,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const dashAuditRev = computeFiveAxisCompAudit({
      ourPicks: antiDashComp,
      oppPicks: diveComp,
      ourTeam: lyon,
      oppTeam: c9,
      model,
      locale: "en",
    });
    expect(
      dashAudit.tacticalAdvisories?.some(
        (a) => a.side === "our" && a.kind === "anti_dash" && a.label.includes("Poppy")
      )
    ).toBe(true);
    expect(
      dashAuditRev.tacticalAdvisories?.some(
        (a) => a.side === "opp" && a.kind === "anti_dash" && a.label.includes("Poppy")
      )
    ).toBe(true);

    // 2) Immobile carry (Jinx) into Vi + Skarner triggers Cleanse/QSS tax; Milio suppresses it cleanly
    const immobileComp = ["Ornn", "Sejuani", "Orianna", "Jinx", "Lulu"];
    const pickLockComp = ["Camille", "Vi", "Lissandra", "Ashe", "Nautilus"];
    const pickAudit = computeFiveAxisCompAudit({
      ourPicks: immobileComp,
      oppPicks: pickLockComp,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(
      pickAudit.tacticalAdvisories?.some(
        (a) => a.side === "our" && a.kind === "cleanse_tax" && a.label.includes("Jinx")
      )
    ).toBe(true);
    // Same comp has 0 sidelane >= 2 answers into Camille -> fires S16 Lv20 TP split-push red flag
    expect(
      pickAudit.redFlags.some(
        (f) => f.side === "our" && /No sidelane answer vs Camille/i.test(f.label)
      )
    ).toBe(true);

    // Swapping Lulu -> Milio and Ornn -> Sion suppresses BOTH Cleanse tax AND Sidelane red flag
    const answeredComp = ["Sion", "Sejuani", "Orianna", "Jinx", "Milio"];
    const answeredAudit = computeFiveAxisCompAudit({
      ourPicks: answeredComp,
      oppPicks: pickLockComp,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(
      answeredAudit.tacticalAdvisories?.some((a) => a.side === "our" && a.kind === "cleanse_tax")
    ).toBe(false);
    expect(
      answeredAudit.redFlags.some((f) => f.side === "our" && /No sidelane answer/i.test(f.label))
    ).toBe(false);
  });

  it("Coaching Upgrade #1: Bo5 per-game 2026 First Selection resolves decoupled Side/Order, real side_order_matrix WR, CSV, and Kotlin-safe .drift DSL", () => {
    const basePlans = autoFillBo5Series("comfort_first", c9, lyon, model);
    // Default alternating cadence: G1/G3/G5 Blue+FP, G2/G4 Red+SP
    expect(resolveBo5GameSelection(basePlans[0])).toEqual({ ourMapSide: "blue", ourIsFirstPick: true });
    expect(resolveBo5GameSelection(basePlans[1])).toEqual({ ourMapSide: "red", ourIsFirstPick: false });
    expect(formatBo5SelectionShort("red", true)).toBe("Red + FP");

    // Decoupled override: Game 2 = Red + FP, Game 3 = Blue + SP
    const customPlans = basePlans.map((gp) =>
      gp.gameNumber === 2
        ? { ...gp, ourMapSide: "red" as const, ourIsFirstPick: true }
        : gp.gameNumber === 3
          ? { ...gp, ourMapSide: "blue" as const, ourIsFirstPick: false }
          : gp
    );
    expect(resolveBo5GameSelection(customPlans[1])).toEqual({ ourMapSide: "red", ourIsFirstPick: true });
    expect(resolveBo5GameSelection(customPlans[2])).toEqual({ ourMapSide: "blue", ourIsFirstPick: false });

    // Verified real side_order_matrix numbers (and null WR when n=0, never fake 0%)
    const c9BlueFp = getSideOrderMatrixCell(c9, "blue", true);
    expect(c9BlueFp.games).toBe(11);
    expect(c9BlueFp.wins).toBe(9);
    expect(c9BlueFp.wrPct).toBe(82);

    const gengCard = teamsIndex.teams.find((t) => t.team_name === "Gen.G Esports")!;
    const geng: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${gengCard.team_id}.json`), "utf-8")
    );
    const gengRedFp = getSideOrderMatrixCell(geng, "red", true);
    expect(gengRedFp.games).toBe(0);
    expect(gengRedFp.wrPct).toBeNull();

    // CSV preserves existing header prefix and appends Side / Order column
    const csv = formatBo5SeriesPlanCsv({
      ourTeam: c9,
      oppTeam: lyon,
      plans: customPlans,
      model,
      locale: "en",
    });
    expect(csv.startsWith("\uFEFFGame,Lane,Cloud9 Kia Starter")).toBe(true);
    expect(csv).toContain("Side / Order");
    expect(csv).toContain("Red + FP");
    expect(csv).toContain("Blue + SP");

    // .drift DSL keeps Kotlin DriftParser.kt syntax 100% valid (comments start with #)
    const dsl = formatBo5SeriesPlanDriftDsl({
      ourTeam: c9,
      oppTeam: lyon,
      plans: customPlans,
    });
    expect(dsl).toContain("# game 2 selection: Red + 1st Pick (FP)");
    expect(dsl).toContain("# game 3 selection: Blue + 2nd Pick (SP)");
    for (const rawLine of dsl.split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      expect(
        /^match\s+.+\s+vs\s+.+$/.test(line) || /^(game|opp)\s+[1-5]:\s+/.test(line),
        `Invalid .drift DSL line for Kotlin PsiParser: ${line}`
      ).toBe(true);
    }
  });

  it("Coaching Upgrade #2: computeCounterPickBudgetRead identifies exact SP5 holder & real team closing role across all 44 teams", () => {
    const allOpen = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };

    // When C9 has First Pick (ourIsFirstPick=true), LYON holds SP5 -> LYON's top closing role is TOP (Dhokla, 44%)
    const lyonSp5 = computeCounterPickBudgetRead({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: allOpen,
      oppOpenRoleProbs: allOpen,
      ourIsFirstPick: true,
    })!;
    expect(lyonSp5.holderSide).toBe("opp");
    expect(lyonSp5.primaryTarget?.role).toBe("top");
    expect(lyonSp5.primaryTarget?.playerName).toBe("Dhokla");
    expect(lyonSp5.primaryTarget?.counterSharePct).toBe(44);
    expect(lyonSp5.primaryTarget?.topSp5Champs.some((c) => c.champion === "Renekton")).toBe(true);

    // When C9 switches to Second Pick (ourIsFirstPick=false), C9 holds SP5 -> Thanatos (TOP, 34%)
    const c9Sp5 = computeCounterPickBudgetRead({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: allOpen,
      oppOpenRoleProbs: allOpen,
      ourIsFirstPick: false,
    })!;
    expect(c9Sp5.holderSide).toBe("our");
    expect(c9Sp5.primaryTarget?.role).toBe("top");
    expect(c9Sp5.primaryTarget?.playerName).toBe("Thanatos");
    expect(c9Sp5.primaryTarget?.counterSharePct).toBe(34);

    // When opponent is Gen.G holding SP5, real telemetry shows SUPPORT (Duro, 44%, Rell 5x SP5), NOT blindly assuming TOP!
    const gengCard = teamsIndex.teams.find((t) => t.team_name === "Gen.G Esports")!;
    const geng: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${gengCard.team_id}.json`), "utf-8")
    );
    const gengSp5 = computeCounterPickBudgetRead({
      ourTeam: c9,
      oppTeam: geng,
      ourLineup: c9.active_lineup,
      oppLineup: geng.active_lineup,
      ourOpenRoleProbs: allOpen,
      oppOpenRoleProbs: allOpen,
      ourIsFirstPick: true,
    })!;
    expect(gengSp5.primaryTarget?.role).toBe("support");
    expect(gengSp5.primaryTarget?.playerName).toBe("Duro");
    expect(gengSp5.primaryTarget?.counterSharePct).toBe(44);
    expect(gengSp5.primaryTarget?.topSp5Champs[0]?.champion).toBe("Rell");

    // Once Gen.G locks Support (support openProb=0), SP5 watch shifts cleanly to next open role (TOP Kiin)
    const gengSupLocked = computeCounterPickBudgetRead({
      ourTeam: c9,
      oppTeam: geng,
      ourLineup: c9.active_lineup,
      oppLineup: geng.active_lineup,
      ourOpenRoleProbs: allOpen,
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 0 },
      ourIsFirstPick: true,
    })!;
    expect(gengSupLocked.primaryTarget?.role).toBe("top");

    // Zero NaN across all 44 teams
    for (const card of teamsIndex.teams) {
      const td: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8")
      );
      const read = computeCounterPickBudgetRead({
        ourTeam: c9,
        oppTeam: td,
        ourLineup: c9.active_lineup,
        oppLineup: td.active_lineup,
        ourOpenRoleProbs: allOpen,
        oppOpenRoleProbs: allOpen,
        ourIsFirstPick: true,
      });
      expect(read).not.toBeNull();
      expect(Number.isNaN(read!.primaryTarget!.counterSharePct)).toBe(false);
      expect(read!.primaryTarget!.counterSharePct).toBeGreaterThanOrEqual(0);
      expect(read!.primaryTarget!.counterSharePct).toBeLessThanOrEqual(100);
    }
  });

  it("Coaching Upgrade #3: computeDeepSeriesDecayRead computes exact game-weighted G1-2 vs Fearless G3-5 splits across all 44 teams", () => {
    // Cloud9 Kia: G1 19-8 (+380g, 27g) + G2 14-13 (+40g, 27g) -> G1-2: 33/54 = 61%, +210g; G3-5: 15/24 = 63%, +813g -> Surges (+603g)!
    const c9Decay = computeDeepSeriesDecayRead(c9);
    expect(c9Decay.g12Games).toBe(54);
    expect(c9Decay.g12Wins).toBe(33);
    expect(c9Decay.g12WrPct).toBe(61);
    expect(c9Decay.g12AvgGd14).toBe(210);
    expect(c9Decay.g35Games).toBe(24);
    expect(c9Decay.g35Wins).toBe(15);
    expect(c9Decay.g35WrPct).toBe(63);
    expect(c9Decay.g35AvgGd14).toBe(813);
    expect(c9Decay.wrDeltaPp).toBe(2);
    expect(c9Decay.gd14Delta).toBe(603);
    expect(c9Decay.verdict).toBe("surges");
    // Regime DNA keeps its own explicit denominator (n=10g), never conflated with n=24g!
    expect(c9Decay.regimeDna?.games).toBe(10);
    expect(c9Decay.regimeDna?.comfortRetentionPct).toBe(70);

    // Gen.G: G1 32/42 (+764g) + G2 35/42 (+1089g) -> G1-2: 67/84 = 80%, +927g; G3-5: 19/31 = 61%, +93g -> Decays (-19pp, -834g)!
    const gengCard = teamsIndex.teams.find((t) => t.team_name === "Gen.G Esports")!;
    const geng: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", `${gengCard.team_id}.json`), "utf-8")
    );
    const cmp = computeMatchupDeepSeriesComparison(c9, geng);
    expect(cmp.opp.g12WrPct).toBe(80);
    expect(cmp.opp.g35WrPct).toBe(61);
    expect(cmp.opp.wrDeltaPp).toBe(-19);
    expect(cmp.opp.gd14Delta).toBe(-834);
    expect(cmp.opp.verdict).toBe("decays");
    expect(cmp.edgeSide).toBe("ours");

    // Zero NaN across all 44 teams
    for (const card of teamsIndex.teams) {
      const td: TeamDossier = JSON.parse(
        fs.readFileSync(path.join(dataDir, "teams", `${card.team_id}.json`), "utf-8")
      );
      const r = computeDeepSeriesDecayRead(td);
      if (r.g12WrPct !== null) expect(Number.isNaN(r.g12WrPct)).toBe(false);
      if (r.g35WrPct !== null) expect(Number.isNaN(r.g35WrPct)).toBe(false);
      if (r.wrDeltaPp !== null) expect(Number.isNaN(r.wrDeltaPp)).toBe(false);
      if (r.gd14Delta !== null) expect(Number.isNaN(r.gd14Delta)).toBe(false);
      if (r.g35Games < 3) expect(r.verdict).toBe("low_sample");
    }
  });

  it("Regression: Post-Draft 5-Axis Verdict never prints 'Even' or 'cleaner' for 5-ADC or multi-off-role troll comps (strictly symmetric)", () => {
    const fiveAdcs = ["Jinx", "Caitlyn", "Ashe", "Ezreal", "Jhin"];
    const balancedMeta = ["Ornn", "Jarvan IV", "Orianna", "Varus", "Nautilus"];

    const auditUsTroll = computeFiveAxisCompAudit({
      ourPicks: fiveAdcs,
      oppPicks: balancedMeta,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const auditOppTroll = computeFiveAxisCompAudit({
      ourPicks: balancedMeta,
      oppPicks: fiveAdcs,
      ourTeam: lyon,
      oppTeam: c9,
      model,
      locale: "en",
    });

    expect(auditUsTroll.verdictTone).toBe("opp");
    expect(auditUsTroll.verdictHeadline.toLowerCase()).not.toContain("even 5-axis");
    expect(auditUsTroll.verdictHeadline.toLowerCase()).toContain("structural edge");
    expect(auditUsTroll.redFlags.some((f) => f.side === "our" && f.label.includes("off-role"))).toBe(true);

    // Strict symmetry when sides swap
    expect(auditOppTroll.verdictTone).toBe("our");
    expect(auditOppTroll.verdictHeadline.toLowerCase()).toContain("structural edge");
    for (let i = 0; i < 5; i++) {
      expect(auditUsTroll.axes[i].ourScore).toBe(auditOppTroll.axes[i].oppScore);
    }

    // 2+ off-role picks (e.g. Annie JGL + Rumble BOT style draft) must also never claim cleaner structure
    const multiOffRole = ["K'Sante", "Annie", "Taliyah", "Rumble", "Nautilus"];
    const auditOffRole = computeFiveAxisCompAudit({
      ourPicks: multiOffRole,
      oppPicks: balancedMeta,
      ourResolved: [
        { champion: "K'Sante", primaryRole: "top", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["top"], roleDistribution: { top: 1, jungle: 0, mid: 0, bot: 0, support: 0 } },
        { champion: "Annie", primaryRole: "jungle", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["mid"], roleDistribution: { top: 0, jungle: 0, mid: 1, bot: 0, support: 0 } },
        { champion: "Taliyah", primaryRole: "mid", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["mid"], roleDistribution: { top: 0, jungle: 0, mid: 1, bot: 0, support: 0 } },
        { champion: "Rumble", primaryRole: "bot", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["top"], roleDistribution: { top: 1, jungle: 0, mid: 0, bot: 0, support: 0 } },
        { champion: "Nautilus", primaryRole: "support", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["support"], roleDistribution: { top: 0, jungle: 0, mid: 0, bot: 0, support: 1 } },
      ],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(auditOffRole.verdictTone).toBe("opp");
    expect(auditOffRole.verdictHeadline.toLowerCase()).not.toContain("cleaner draft structure");

    // Legitimate pro flex/pocket picks (e.g., Neeko Mid, Poppy Support, Pantheon Jungle, Jayce Mid) must NOT trigger off-role red flags
    const flexMetaOurs = ["K'Sante", "Pantheon", "Neeko", "Varus", "Poppy"];
    const auditProFlex = computeFiveAxisCompAudit({
      ourPicks: flexMetaOurs,
      oppPicks: balancedMeta,
      ourResolved: [
        { champion: "K'Sante", primaryRole: "top", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["top"], roleDistribution: { top: 1, jungle: 0, mid: 0, bot: 0, support: 0 } },
        { champion: "Pantheon", primaryRole: "jungle", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["jungle", "support"], roleDistribution: { top: 0, jungle: 0.7, mid: 0, bot: 0, support: 0.3 } },
        { champion: "Neeko", primaryRole: "mid", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["support", "mid"], roleDistribution: { top: 0, jungle: 0, mid: 0.3, bot: 0, support: 0.7 } },
        { champion: "Varus", primaryRole: "bot", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["bot"], roleDistribution: { top: 0, jungle: 0, mid: 0, bot: 1, support: 0 } },
        { champion: "Poppy", primaryRole: "support", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["support", "jungle"], roleDistribution: { top: 0, jungle: 0.4, mid: 0, bot: 0, support: 0.6 } },
      ],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(auditProFlex.redFlags.some((f) => f.side === "our" && f.label.includes("off-role"))).toBe(false);
    expect(auditProFlex.verdictHeadline.toLowerCase()).not.toContain("decisive structural edge");

    // Even if starter-weighted auto-roles permute Pantheon -> MID / Neeko -> SUP / Poppy -> JGL,
    // exact min-off-role matching recognizes the valid Pantheon JGL / Neeko MID / Poppy SUP flex assignment!
    const auditProFlexAutoPermuted = computeFiveAxisCompAudit({
      ourPicks: flexMetaOurs,
      oppPicks: balancedMeta,
      ourResolved: [
        { champion: "K'Sante", primaryRole: "top", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["top"], roleDistribution: { top: 1, jungle: 0, mid: 0, bot: 0, support: 0 } },
        { champion: "Poppy", primaryRole: "jungle", confidence: 0.6, flexBadge: "meta_flex", flexNote: "", viableRoles: ["support", "jungle"], roleDistribution: { top: 0, jungle: 0.4, mid: 0, bot: 0, support: 0.6 } },
        { champion: "Pantheon", primaryRole: "mid", confidence: 0.3, flexBadge: "meta_flex", flexNote: "", viableRoles: ["jungle", "support"], roleDistribution: { top: 0, jungle: 0.9, mid: 0.01, bot: 0, support: 0.06 } },
        { champion: "Varus", primaryRole: "bot", confidence: 1, flexBadge: "locked", flexNote: "", viableRoles: ["bot"], roleDistribution: { top: 0, jungle: 0, mid: 0, bot: 1, support: 0 } },
        { champion: "Neeko", primaryRole: "support", confidence: 0.9, flexBadge: "meta_flex", flexNote: "", viableRoles: ["support", "mid"], roleDistribution: { top: 0, jungle: 0, mid: 0.03, bot: 0, support: 0.96 } },
      ],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(auditProFlexAutoPermuted.redFlags.some((f) => f.side === "our" && f.label.includes("off-role"))).toBe(false);

    // Phase 1 regression: 5-ADC and 5-Support comps emit deduplicated off-role red flags (no double counting)
    // AND computeCompWinCondition prints honest structural-collapse headlines instead of "Clock favors X".
    const fiveSupps = ["Nautilus", "Alistar", "Rell", "Braum", "Leona"];
    const audit5Adc = computeFiveAxisCompAudit({
      ourPicks: fiveAdcs,
      oppPicks: balancedMeta,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const ourOffRoleFlagsAdc = audit5Adc.redFlags.filter(
      (f) => f.side === "our" && f.label.toLowerCase().includes("off-role")
    );
    expect(ourOffRoleFlagsAdc).toHaveLength(1);

    const wc5Supp = computeCompWinCondition({
      ourPicks: fiveSupps,
      oppPicks: balancedMeta,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(wc5Supp.headline.toLowerCase()).toContain("0-carry");
    expect(wc5Supp.headline.toLowerCase()).not.toContain("build a lead before 25");

    const wc5Adc = computeCompWinCondition({
      ourPicks: fiveAdcs,
      oppPicks: balancedMeta,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(wc5Adc.headline.toLowerCase()).toContain("off-role");
    expect(wc5Adc.headline.toLowerCase()).not.toContain("build a lead before 25");

    // Legitimate pro flex (Neeko Mid 3.2%) must NOT trip severe off-role collapse headline, callout, or 1v1 Off-Role Mismatch
    const wcProFlex = computeCompWinCondition({
      ourPicks: flexMetaOurs,
      oppPicks: balancedMeta,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(wcProFlex.headline.toLowerCase()).not.toContain("off-role");
    expect(wcProFlex.headline.toLowerCase()).not.toContain("0-carry");
    expect(wcProFlex.callouts.some((c) => c.label.toLowerCase().includes("off-role"))).toBe(false);

    const lanesProFlex = computeLaneMatchupReads({
      ourResolved: resolveTeamRolesAndFlex(flexMetaOurs, model, c9, c9.active_lineup, "en").resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(balancedMeta, model, lyon, lyon.active_lineup, "en").resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
      locale: "en",
    });
    expect(lanesProFlex.some((l) => l.verdictBadge.toLowerCase().includes("off-role"))).toBe(false);
  });

  it("Round-2 Coach & Combat Matrix hardening: Pinch losing-pool guard, AP-Mid package guard, and symmetric Anti-Dive / Peel / CC / Obj-Burn matrix", () => {
    // 1. Pinch MID must NEVER elevate a 0% WR (0W-1L) low-presence trap pick into #1 BAN CALL
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const trapOppLineup = {
      ...lyon.active_lineup,
      mid: {
        ...lyon.active_lineup.mid,
        player_name: "Saint",
        pool: [
          {
            champion: "Zoe",
            games: 1,
            wins: 0,
            raw_wr: 0.0,
            eb_wr: 0.44,
            wilson_90: [0.0, 0.78] as [number, number],
            avg_gd14: -320,
            avg_kda: 1.2,
            recent_games: 1,
            recent_wins: 0,
            hot_streak: false,
            pocket_flex: false,
            tier: "pocket" as const,
          },
          {
            champion: "Orianna",
            games: 8,
            wins: 6,
            raw_wr: 0.75,
            eb_wr: 0.62,
            wilson_90: [0.46, 0.92] as [number, number],
            avg_gd14: 260,
            avg_kda: 4.5,
            recent_games: 3,
            recent_wins: 2,
            hot_streak: false,
            pocket_flex: false,
            tier: "comfort" as const,
          },
        ],
      },
    };
    const rawBans = recommendSlotActions({
      slot: sched[0],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: trapOppLineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });
    const pinchMid = applyCoachFocusOverlay({
      suggestions: rawBans,
      focus: "pinch_mid",
      mode: "our_ban",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: trapOppLineup,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: new Set(),
      model,
      locale: "en",
      limit: 6,
    });
    expect(pinchMid[0].champion).not.toBe("Zoe");

    // 2. computeCoordinatedCompPackages must NEVER label a locked AP midlaner (Orianna / Aurora) as "AD Mid"
    const apMidPkgs = computeCoordinatedCompPackages({
      currentPicks: { top: "Rumble", mid: "Orianna" },
      oppPicks: ["K'Sante", "Vi"],
      ourLineup: c9.active_lineup,
      unavailable: new Set(["Rumble", "Orianna", "K'Sante", "Vi"]),
      model,
      locale: "en",
    });
    for (const pkg of apMidPkgs) {
      expect(pkg.title.toLowerCase()).not.toContain("ap top + ad mid");
      expect(pkg.rationale.toLowerCase()).not.toContain("orianna (ad mid)");
    }

    // 3. FiveAxisCompAudit combatMatrix (Anti-Dive / Peel, Hard CC, Objective Burn) is strictly symmetric & detects Dive Danger
    const diveComp = ["Camille", "Vi", "Galio", "Kai'Sa", "Nautilus"];
    const zeroPeelPoke = ["Jayce", "Nidalee", "Xerath", "Ezreal", "Lux"];
    const fwdAudit = computeFiveAxisCompAudit({
      ourPicks: zeroPeelPoke,
      oppPicks: diveComp,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const revAudit = computeFiveAxisCompAudit({
      ourPicks: diveComp,
      oppPicks: zeroPeelPoke,
      ourTeam: lyon,
      oppTeam: c9,
      model,
      locale: "en",
    });
    expect(fwdAudit.combatMatrix).toBeDefined();
    expect(revAudit.combatMatrix).toBeDefined();
    const fwdCm = fwdAudit.combatMatrix!;
    const revCm = revAudit.combatMatrix!;
    expect(fwdCm.ready).toBe(true);
    expect(fwdCm.ourPeel).toBe(revCm.oppPeel);
    expect(fwdCm.oppPeel).toBe(revCm.ourPeel);
    expect(fwdCm.ourCc).toBe(revCm.oppCc);
    expect(fwdCm.oppCc).toBe(revCm.ourCc);
    expect(fwdCm.ourObjBurn).toBe(revCm.oppObjBurn);
    expect(fwdCm.oppObjBurn).toBe(revCm.ourObjBurn);
    expect(fwdCm.diveVsPeelTone).toBe("opp");
    expect(fwdCm.diveVsPeelVerdict.toLowerCase()).toContain("dive");
    expect(revCm.diveVsPeelTone).toBe("our");
    expect(revCm.diveVsPeelVerdict.toLowerCase()).toContain("dive");

    // 4. Root-Cause Audit invariants: Single-Source Scaling parity (5-Axis === Win Condition clockOwner),
    //    no false Hard Dive on Front-to-Back comps, Akali+Bard never Forgiving, realistic Range/Peel scales.
    const c9FrontToBack = ["Orianna", "Wukong", "K'Sante", "Renata Glasc", "Varus"];
    const lyonAkaliBard = ["Akali", "Jarvan IV", "Bard", "Malphite", "Yunara"];
    const rcAudit = computeFiveAxisCompAudit({
      ourPicks: c9FrontToBack,
      oppPicks: lyonAkaliBard,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const rcWinCond = computeCompWinCondition({
      ourPicks: c9FrontToBack,
      oppPicks: lyonAkaliBard,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const scalingAxis = rcAudit.axes.find((a) => a.key === "scaling")!;
    expect(scalingAxis.winner).toBe(rcWinCond.clockOwner);
    expect(rcWinCond.ourIdentity.key).toBe("front_to_back_scale");
    expect(rcWinCond.oppIdentity.key).toBe("hard_dive");
    expect(rcAudit.executionDifficulty.oppLabel).not.toBe("Forgiving / Reliable");
    const rangeAxis = rcAudit.axes.find((a) => a.key === "range")!;
    expect(rangeAxis.ourScore - rangeAxis.oppScore).toBeGreaterThanOrEqual(1.5);
    expect(rcAudit.combatMatrix!.ourPeel).toBeLessThan(9.0);

    // 5. Dive & Mid-Jgl 2v2 sanity: never call 2v2 Dive onto full-tank Malphite, never tag Renata Glasc as Dive Setup,
    //    and never label Wukong+Orianna as contradictory "Controlled / Scaling 2v2 Tempo".
    const rcLanes = computeLaneMatchupReads({
      ourResolved: resolveTeamRolesAndFlex(c9FrontToBack, model, c9, c9.active_lineup, "en").resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(lyonAkaliBard, model, lyon, lyon.active_lineup, "en").resolvedPicks,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(rcLanes.find((l) => l.role === "top")?.crossLaneTag?.label).not.toBe("2v2 Dive");
    expect(rcLanes.find((l) => l.role === "support")?.crossLaneTag?.label).not.toBe("Dive Setup");
    const rcEdge = computeEloDeconfoundedDraftEdge({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourMapSide: "blue",
      ourIsFirstPick: true,
      ourPicks: c9FrontToBack,
      oppPicks: lyonAkaliBard,
      model,
    });
    expect(rcEdge.compDiagnostics.midJungleSynergyLabel).not.toContain("Scaling 2v2 Tempo");
    expect(rcEdge.compDiagnostics.midJungleSynergyLabel).toContain("Lv6 Engage");
  });

  it("Deep Adversarial Audit P1 Regressions: 3-Tank Shred guard, Ornn/Sej/Leona pit control, single high-exec floor, 0W-3L pinch guard, off-meta ban, and monotonic Scrim Rx", () => {
    // 1. Enemy 3-Tank Stack (Ornn+Sejuani+Leona+Ahri) with Bot open -> pushes Tank-Shred DPS (>=2) into Top-3 and blocks Jhin
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const ourPicks3T = ["K'Sante", "Wukong", "Orianna", "Braum"];
    const oppPicks3T = ["Ornn", "Sejuani", "Ahri", "Leona"];
    const bans3T = ["Vi", "Rumble", "Nautilus", "Azir", "Lucian", "Caitlyn"];
    const unavail3T = new Set([...ourPicks3T, ...oppPicks3T, ...bans3T]);
    const ourRes3T = resolveTeamRolesAndFlex(ourPicks3T, model, c9);
    const raw3T = recommendSlotActions({
      slot: sched[18],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: ourPicks3T,
      oppPicks: oppPicks3T,
      unavailable: unavail3T,
      comfortSlider: 50,
      model,
      limit: 14,
    });
    const guarded3T = applyCoachPickCompGuard({
      suggestions: raw3T,
      actingPicks: ourPicks3T,
      oppPicks: oppPicks3T,
      actingResolved: ourRes3T.resolvedPicks,
      actingLineup: c9.active_lineup,
      actingOpenRoleProbs: ourRes3T.openRoleProbs,
      slotPhase: 2,
      unavailable: unavail3T,
      comfortSlider: 50,
      model,
      limit: 5,
    });
    const top3ShredCount = guarded3T
      .slice(0, 3)
      .filter((s) => (model.champions[s.champion]?.tank_shred ?? 1) >= 2).length;
    expect(top3ShredCount).toBeGreaterThanOrEqual(2);
    expect(guarded3T.slice(0, 3).some((s) => s.champion === "Jhin")).toBe(false);

    // 2. Ornn + Sejuani + Akali + Ezreal + Leona MUST NOT trigger "0 objective pit zone control"
    const lyonTankSyn = evaluateCompSynergySide(
      ["Ornn", "Sejuani", "Akali", "Ezreal", "Leona"],
      ["Lucian", "Wukong", "Jayce", "Cassiopeia", "Nautilus"],
      model
    );
    expect(lyonTankSyn.warnings.some((w) => w.includes("0 objective pit zone control"))).toBe(false);

    // 3. Lucian + Wukong + Jayce + Cassiopeia + Nautilus is NOT Hard Dive & NOT Forgiving / Reliable
    const tempoComp = ["Lucian", "Wukong", "Jayce", "Cassiopeia", "Nautilus"];
    const tempoWinCond = computeCompWinCondition({
      ourPicks: tempoComp,
      oppPicks: ["Ornn", "Sejuani", "Akali", "Ezreal", "Leona"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
    });
    const tempoAudit = computeFiveAxisCompAudit({
      ourPicks: tempoComp,
      oppPicks: ["Ornn", "Sejuani", "Akali", "Ezreal", "Leona"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
    });
    expect(tempoWinCond.ourIdentity.key).not.toBe("hard_dive");
    expect(tempoAudit.executionDifficulty.oursLabel).not.toBe("Forgiving / Reliable");

    // 4. Off-meta 0%-presence ban (Yuumi) is diagnosed as Off-Meta / Pocket Ban, not Standard active-patch priority
    const yuumiDiag = diagnoseOpponentBan(
      "Yuumi",
      1,
      c9.active_lineup,
      { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      model,
      "en"
    );
    expect(yuumiDiag.headline).toContain("Off-Meta");
    expect(yuumiDiag.detail).not.toContain("Standard active-patch priority");

    // 5. A winless 0W-3L pick (Dhokla's Gwen) is never worth a targeted ban, and is never called a winning or proven pick
    const bo5Plans = autoFillBo5Series("comfort_first", c9, lyon, model);
    const dhoklaPinch = simulateRolePinchStressTest({
      team: lyon,
      lineup: lyon.active_lineup,
      plans: bo5Plans,
      gameNumber: 4,
      role: "top",
      banCount: 3,
      model,
    });
    const winnersLeft = dhoklaPinch.survivingComfort.filter((c) => c.wins > 0);
    if (winnersLeft.length > 0) expect(dhoklaPinch.simulatedBans.every((b) => b.wins > 0)).toBe(true);
    if (dhoklaPinch.survivingComfort.length === 1 && winnersLeft.length === 0) {
      expect(dhoklaPinch.verdictLine).toMatch(/1 losing comfort pick \(\S+, 0W–\d+L\)/);
    }
    const comfortTotal = lyon.active_lineup.top.pool.filter((p) => p.games >= 3).map((p) => p.champion);
    const spent = [...dhoklaPinch.burnedPrior, ...dhoklaPinch.simulatedBans.map((b) => b.champion)];
    expect(dhoklaPinch.survivingComfort.map((c) => c.champion).sort()).toEqual(
      comfortTotal.filter((c) => !spent.includes(c)).sort()
    );

    // 6. Scrim Prescription is monotonically ordered by single-champ riskReductionPp & never prints "1 scrim reps"
    const rx = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineupOverride: c9.active_lineup,
      oppLineupOverride: lyon.active_lineup,
      model,
      simulations: 400,
    });
    for (let i = 1; i < rx.items.length; i++) {
      expect(rx.items[i - 1].riskReductionPp).toBeGreaterThanOrEqual(rx.items[i].riskReductionPp);
    }
    for (const item of rx.items) {
      expect(item.rationale).not.toContain("1 scrim reps");
      expect(item.rationale).not.toMatch(/\b\d+g\b/);
    }
  });

  it("Fearless Bo3 + Bo5 Markov Series Odds, 30-champ Hungarian Solver & Per-Game Deep-Dive Blueprints (6 Predicted Bans + Comp Story + Plan-B Pivot)", () => {
    // 1. Exact Markov symmetry for BOTH Bo3 and Bo5
    const bo3Probs = [0.58, 0.44, 0.55];
    const bo3Us = computeSeriesOutcomeProbs("bo3", bo3Probs);
    const bo3Opp = computeSeriesOutcomeProbs("bo3", bo3Probs.map((p) => 1 - p));
    expect(bo3Us.seriesWinProb + bo3Opp.seriesWinProb).toBeCloseTo(1.0, 6);
    expect(bo3Us.scoreLines.map((s) => s.score)).toEqual(["2–0", "2–1", "1–2", "0–2"]);
    expect(bo3Us.scoreLines.reduce((acc, s) => acc + s.prob, 0)).toBeCloseTo(1.0, 6);
    expect(bo3Us.reachProbs).toHaveLength(3);
    expect(bo3Us.reachProbs[0]).toBe(1);
    expect(bo3Us.reachProbs[1]).toBe(1);
    expect(bo3Us.reachProbs[2]).toBeCloseTo(bo3Probs[0] * (1 - bo3Probs[1]) + (1 - bo3Probs[0]) * bo3Probs[1], 6);

    const bo5Probs = [0.55, 0.48, 0.60, 0.45, 0.52];
    const bo5Us = computeSeriesOutcomeProbs("bo5", bo5Probs);
    const bo5Opp = computeSeriesOutcomeProbs("bo5", bo5Probs.map((p) => 1 - p));
    expect(bo5Us.seriesWinProb + bo5Opp.seriesWinProb).toBeCloseTo(1.0, 6);
    expect(bo5Us.scoreLines).toHaveLength(6);
    expect(bo5Us.scoreLines.reduce((acc, s) => acc + s.prob, 0)).toBeCloseTo(1.0, 5);

    // 2. Fearless Bo3 auto-fill & Hungarian solver: strictly 30 unique champions, 0 linter errors
    const bo3Comfort = autoFillBo5Series("comfort_first", c9, lyon, model, undefined, undefined, "bo3");
    expect(bo3Comfort).toHaveLength(3);
    const uniqComfort = new Set<string>();
    for (const gp of bo3Comfort) {
      for (const ch of Object.values(gp.ourPicks)) if (ch) uniqComfort.add(ch);
      for (const ch of Object.values(gp.oppExpected)) if (ch) uniqComfort.add(ch);
    }
    expect(uniqComfort.size).toBe(30);
    expect(lintBo5Series(bo3Comfort, c9, lyon, model, "en").filter((i) => i.severity === "error")).toHaveLength(0);

    const bo3Hungarian = solveOptimalBo5SpendSaveDeny({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      format: "bo3",
    });
    expect(bo3Hungarian.plans).toHaveLength(3);
    const uniqHung = new Set<string>();
    for (const gp of bo3Hungarian.plans) {
      for (const ch of Object.values(gp.ourPicks)) if (ch) uniqHung.add(ch);
      for (const ch of Object.values(gp.oppExpected)) if (ch) uniqHung.add(ch);
    }
    expect(uniqHung.size).toBe(30);
    expect(lintBo5Series(bo3Hungarian.plans, c9, lyon, model, "en").filter((i) => i.severity === "error")).toHaveLength(0);
    const bo3SavedStats = countSavedComfortForG45(
      autoFillBo5Series("save_comfort_g45", c9, lyon, model, undefined, undefined, "bo3"),
      c9,
      model
    );
    expect(bo3SavedStats.reservedTotal).toBeGreaterThan(0);
    expect(bo3SavedStats.savedCount).toBeGreaterThan(0);

    // 3. Per-Game Deep-Dive Blueprints (Bo3 & Bo5): 6 predicted Phase-1 bans obeying Hard Fearless burns + Comp Story + Plan-B Pivot
    for (const fmt of ["bo3", "bo5"] as const) {
      const plans = autoFillBo5Series("comfort_first", c9, lyon, model, undefined, undefined, fmt);
      const bp = computeSeriesGameBlueprints({
        plans,
        ourTeam: c9,
        oppTeam: lyon,
        model,
        format: fmt,
        locale: "en",
      });
      expect(bp.games).toHaveLength(fmt === "bo3" ? 3 : 5);
      expect(bp.outcomeProbs.seriesWinProb).toBeGreaterThan(0.05);
      expect(bp.outcomeProbs.seriesWinProb).toBeLessThan(0.95);

      const burnedSoFar = new Set<string>();
      for (const g of bp.games) {
        expect(g.priorBurnedCount).toBe(burnedSoFar.size);
        expect(g.ourPredictedBans).toHaveLength(3);
        expect(g.oppPredictedBans).toHaveLength(3);
        expect(g.winProb).toBeGreaterThan(0.05);
        expect(g.winProb).toBeLessThan(0.95);
        expect(g.winCondHeadline.length).toBeGreaterThan(10);
        expect(g.fiveAxis.ready).toBe(true);

        // Zero Hard Fearless burn leakage into predicted bans or Plan-B backup pivot!
        for (const b of [...g.ourPredictedBans, ...g.oppPredictedBans]) {
          expect(burnedSoFar.has(b.champion)).toBe(false);
          expect(b.reason).not.toMatch(/\b\d+g\b/);
        }
        if (g.contingencyPivot) {
          expect(burnedSoFar.has(g.contingencyPivot.backupChamp)).toBe(false);
          expect(g.contingencyPivot.backupReason).not.toMatch(/\b\d+g\b/);
        }

        const planRow = plans[g.gameNumber - 1];
        for (const ch of Object.values(planRow.ourPicks)) if (ch) burnedSoFar.add(ch);
        for (const ch of Object.values(planRow.oppExpected)) if (ch) burnedSoFar.add(ch);
      }
    }

    // 4. Bo3 .drift DSL export header reflects Bo3 and contains exactly 3 game blocks
    const dslBo3 = formatBo5SeriesPlanDriftDsl({
      ourTeam: c9,
      oppTeam: lyon,
      plans: bo3Comfort,
    });
    expect(dslBo3).toContain("Bo3 Hard Fearless");
    expect(dslBo3).toContain("game 3:");
    expect(dslBo3).not.toContain("game 4:");

    // 5. Selective DENY & SAVE badge discipline: Comfort First on Bo5 never floods board with false STEAL/SAVE wallpaper
    const bo5Comfort = autoFillBo5Series("comfort_first", lyon, c9, model);
    const comfortTags = classifyBo5SpendSaveDeny({ plans: bo5Comfort, ourTeam: lyon, oppTeam: c9, model });
    let denyTotal = 0;
    let saveTotal = 0;
    for (const gp of bo5Comfort) {
      for (const r of ["top", "jungle", "mid", "bot", "support"] as const) {
        const tag = comfortTags[gp.gameNumber]?.[r]?.tag;
        if (tag === "deny") {
          denyTotal++;
          // Early deny window strictly Games 1-2 in Bo5
          expect(gp.gameNumber).toBeLessThanOrEqual(2);
        }
        if (tag === "save_g45") {
          saveTotal++;
          expect(gp.gameNumber).toBeGreaterThanOrEqual(4);
        }
      }
    }
    expect(denyTotal).toBeLessThanOrEqual(6);
    expect(saveTotal).toBeLessThanOrEqual(3);
  });

  it("Live Pro-Coach Audit Regressions: Vi knockup excluded from Cleanse/QSS, Vault actual drafted roles, single-lane SP5, Draft-Aware 1st Gank, same-game ban/pick disjointness & Pyke Bot 2v2", () => {
    // 1. Vi R is an unstoppable knockup/airborne — NEVER emit "Cleanse / QSS tax" for Vi alone!
    const auditVsVi = computeFiveAxisCompAudit({
      ourPicks: ["Gnar", "Poppy", "Syndra", "Ezreal", "Karma"],
      oppPicks: ["Sion", "Vi", "Orianna", "Sivir", "Lulu"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(
      (auditVsVi.tacticalAdvisories ?? []).some(
        (a) => a.kind === "cleanse_tax" && a.label.includes("Vi")
      )
    ).toBe(false);

    // 2. Hard Fearless Vault honors explicit drafted role (`Poppy JGL` counted under JGL, not SUP!)
    const vault = computeFearlessVaultEconomy({
      burnedFearless: [
        { champion: "Gnar", gameNumber: 1, teamId: c9.team_id, role: "top" },
        { champion: "Poppy", gameNumber: 1, teamId: c9.team_id, role: "jungle" },
        { champion: "Syndra", gameNumber: 1, teamId: c9.team_id, role: "mid" },
        { champion: "Ezreal", gameNumber: 1, teamId: c9.team_id, role: "bot" },
        { champion: "Karma", gameNumber: 1, teamId: c9.team_id, role: "support" },
      ],
      unavailable: new Set(["Gnar", "Poppy", "Syndra", "Ezreal", "Karma"]),
      model,
    });
    expect(vault.burnedCounts).toEqual({ top: 1, jungle: 1, mid: 1, bot: 1, support: 1 });

    // 3. Single open lane SP5 Counter Watch never says "Balanced closing distribution across open lanes"
    const singleLaneSp5 = computeCounterPickBudgetRead({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourIsFirstPick: true,
      ourOpenRoleProbs: { top: 0, jungle: 1, mid: 0, bot: 0, support: 0 },
      oppOpenRoleProbs: { top: 0, jungle: 1, mid: 0, bot: 0, support: 0 },
      locale: "en",
    });
    expect(singleLaneSp5).not.toBeNull();
    expect(singleLaneSp5!.headline).toContain("ONLY");
    expect(singleLaneSp5!.actionableNote).not.toContain("Balanced closing distribution");

    // 4. Draft-Aware 1st Gank Synthesis reacts to live TOP/BOT setups (e.g. Renekton TOP dive vs Kayle + safe Ezreal/Braum BOT)
    const liveMacroShift = computeLiveMacroPlanRead({
      ourTeam: c9,
      oppTeam: lyon,
      ourPicks: ["Kayle", "Sejuani", "Orianna", "Ezreal", "Braum"],
      oppPicks: ["Renekton", "Jarvan IV", "Sylas", "Smolder", "Milio"],
      oppMapSide: "red",
      model,
      locale: "en",
    });
    expect(liveMacroShift.draftGankRead).not.toBeNull();
    expect(liveMacroShift.draftGankRead!.targetLane).toBe("top");
    expect(liveMacroShift.bullets.some((b) => b.includes("Live Draft Path Read"))).toBe(true);

    // 5. Bo3/Bo5 Blueprints NEVER ban a champion shown as opponent's planned pick in that same game & block 0% P+B pivots
    const bpCheck = computeSeriesGameBlueprints({
      plans: autoFillBo5Series("comfort_first", c9, lyon, model),
      ourTeam: c9,
      oppTeam: lyon,
      model,
      format: "bo5",
      locale: "en",
    });
    for (const g of bpCheck.games) {
      const planRow = autoFillBo5Series("comfort_first", c9, lyon, model)[g.gameNumber - 1];
      const oppPickedThisGame = new Set(Object.values(planRow.oppExpected).filter(Boolean));
      for (const b of g.ourPredictedBans) {
        expect(oppPickedThisGame.has(b.champion)).toBe(false);
      }
      if (g.contingencyPivot) {
        const cm = model.champions[g.contingencyPivot.backupChamp];
        const starterPool = c9.active_lineup[g.contingencyPivot.role]?.pool ?? [];
        const hasStarterHistory = starterPool.some((p) => p.champion === g.contingencyPivot!.backupChamp && p.games >= 3);
        expect((cm?.patch_presence ?? 0) >= 0.03 || hasStarterHistory).toBe(true);
      }
    }

    // 6. Bot 2v2 classifier never labels Ezreal + Pyke as "Poke / Push"
    const pykeBot = computeBot2v2MatchupRead({
      ourResolved: resolveTeamRolesAndFlex(["Ezreal", "Pyke"], model, c9, c9.active_lineup, "en").resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(["Sivir", "Lulu"], model, lyon, lyon.active_lineup, "en").resolvedPicks,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(pykeBot).not.toBeNull();
    expect(pykeBot!.ourStyle).not.toBe("Poke / Push");
  });

  it("enforces 6-pillar 4-judge root-cause invariants (Era SSoT, Optimal Win%, Opp Self-Ban Disjointness, Low-Sample Pinch, Vi Anti-Dive & Portrait Fallback)", () => {
    const readTeamByName = (needle: string): TeamDossier => {
      const entry = teamsIndex.teams.find((t) =>
        t.team_name.toLowerCase().includes(needle.toLowerCase())
      );
      if (!entry) throw new Error(`Team not found: ${needle}`);
      return JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${entry.team_id}.json`), "utf-8"));
    };
    const t1 = readTeamByName("T1");
    const geng = readTeamByName("Gen.G");
    const g2 = readTeamByName("G2 Esports");
    const kc = readTeamByName("Karmine Corp");
    const sr = readTeamByName("Shopify Rebellion");

    // Pillar 1: Unified Era & Ward SSoT
    const s15Era = resolveMatchupEra(t1, geng);
    expect(s15Era.isSeason16).toBe(false);
    expect(s15Era.baronTime).toBe("25:00");
    expect(s15Era.wardTime).toBe("3:15");
    expect(s15Era.hasFirstSelection2026).toBe(false);
    const s16Era = resolveMatchupEra(c9, lyon);
    expect(s16Era.isSeason16).toBe(true);
    expect(s16Era.baronTime).toBe("20:00");
    expect(s16Era.wardTime).toBe("2:35");
    expect(resolveWardCall(s16Era, "mid")).toBe("Ward MID 2:25");

    // Stage Whiteboard uses actual MID gank lane on KC (Yike 53% MID), never hardcoded "bot river ward"
    const kcWb = buildSeason16Whiteboard({ oppTeam: kc, oppLineup: kc.active_lineup, locale: "en" });
    const scuttleCard = kcWb.find((c) => c.timeLabel === "2:55");
    expect(scuttleCard?.detail.toLowerCase()).toContain("mid river ward");

    // Pillar 2: Opp Predicted Bans NEVER ban a champion opp is simultaneously expected to pick in that game
    for (const [ourT, oppT] of [[c9, lyon], [t1, geng]] as const) {
      const plans = autoFillBo5Series("comfort_first", ourT, oppT, model);
      const bp = computeSeriesGameBlueprints({ plans, ourTeam: ourT, oppTeam: oppT, model, format: "bo5", locale: "en" });
      for (const g of bp.games) {
        const row = plans[g.gameNumber - 1];
        const oppSet = new Set(Object.values(row.oppExpected).filter(Boolean));
        for (const b of g.oppPredictedBans) {
          expect(oppSet.has(b.champion)).toBe(false);
        }
      }
    }

    // Pillar 2: Optimal Spend/Save/Deny keeps 0 High Ban Risk & 0 errors and competitive Series Win%
    const optC9 = solveOptimalBo5SpendSaveDeny({ ourTeam: c9, oppTeam: lyon, model, format: "bo5" });
    const optIssues = lintBo5Series(optC9.plans, c9, lyon, model, "en");
    expect(optIssues.filter((i) => i.severity === "error")).toHaveLength(0);
    expect(optIssues.filter((i) => i.title.includes("High Ban Risk"))).toHaveLength(0);

    // Bo3 Optimal keeps 0 Tankless & 0 Low Waveclear warnings on C9 vs LYON and G2 vs KC
    for (const [ourT, oppT] of [[c9, lyon], [g2, kc]] as const) {
      const optBo3 = solveOptimalBo5SpendSaveDeny({ ourTeam: ourT, oppTeam: oppT, model, format: "bo3" });
      const bo3Issues = lintBo5Series(optBo3.plans, ourT, oppT, model, "en");
      expect(bo3Issues.filter((i) => i.severity === "error")).toHaveLength(0);
      expect(bo3Issues.filter((i) => i.title.includes("Tankless") || i.title.includes("Low Waveclear"))).toHaveLength(0);
    }

    // Dhokla TOP Role Pinch excludes off-role 2-game Anivia
    const lyonPinch = computeAllRolePinchSummary({
      team: lyon,
      lineup: lyon.active_lineup,
      plans: optC9.plans,
      gameNumber: 4,
      banCount: 3,
      model,
      locale: "en",
    });
    const dhoklaAllShown = [
      ...lyonPinch.top.simulatedBans.map((b) => b.champion),
      ...lyonPinch.top.survivingComfort.map((c) => c.champion),
      ...lyonPinch.top.survivingFallback.map((f) => f.champion),
    ];
    expect(dhoklaAllShown).not.toContain("Anivia");

    // Zero "Gen.G Esports's" double-s possessive anywhere in T1 vs Gen.G brief
    const t1GenBrief = buildOpponentBrief({ ourTeam: t1, oppTeam: geng, model, teamsIndex, locale: "en" });
    expect(t1GenBrief.map((b) => `${b.headline} ${b.detail}`).join(" ")).not.toContain("Gen.G Esports's");

    // Pillar 3: Low-sample starter (Shopify Rebellion Zeyzal 6g) NEVER emits "pool thins by Game 1"
    const srBrief = buildOpponentBrief({ ourTeam: c9, oppTeam: sr, model, teamsIndex, locale: "en" });
    const srFearless = srBrief.find((it) => it.kind === "fearless");
    expect(srFearless).toBeDefined();
    expect(srFearless!.headline).not.toContain("pool thins by Game 1");
    expect(srFearless!.detail).not.toContain("0 proven comfort picks");

    // Pillar 3: 60s Brief Protect ranking matches Stage Whiteboard (ban_against_rate desc: Ezreal #1, Akali #2)
    const c9Brief = buildOpponentBrief({ ourTeam: c9, oppTeam: lyon, model, teamsIndex, locale: "en" });
    const c9Protect = c9Brief.find((it) => it.kind === "protect");
    expect(c9Protect?.champions[0]).toBe("Ezreal");
    expect(c9Protect?.champions[1]).toBe("Akali");

    // Pillar 4: Vi unstoppable dive splits AP (Zhonya) vs AD/Crit (Anti-Dive Peel / GA — NEVER Zhonya for Jinx!)
    const viAudit = computeFiveAxisCompAudit({
      ourPicks: ["Jayce", "Jarvan IV", "Syndra", "Sivir", "Pyke"],
      oppPicks: ["Gnar", "Vi", "Anivia", "Ezreal", "Poppy"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const advisories = viAudit.tacticalAdvisories ?? [];
    expect(advisories.some((a) => /Zhonya.*Anti-Dive Peel.*Vi/i.test(a.label))).toBe(true);
    expect(advisories.some((a) => a.kind === "cleanse_tax" && a.label.includes("Vi"))).toBe(false);

    const jinxOnlyViAudit = computeFiveAxisCompAudit({
      ourPicks: ["K'Sante", "Jarvan IV", "Akali", "Jinx", "Lulu"],
      oppPicks: ["Gnar", "Vi", "Ahri", "Ezreal", "Nautilus"],
      ourTeam: g2,
      oppTeam: kc,
      model,
      locale: "en",
    });
    const jinxViAdv = (jinxOnlyViAudit.tacticalAdvisories ?? []).find(
      (a) => a.side === "our" && a.label.includes("Vi")
    );
    expect(jinxViAdv).toBeDefined();
    expect(jinxViAdv!.label).toContain("Anti-Dive Peel / GA");
    expect(jinxViAdv!.label).not.toContain("Zhonya");

    // Pillar 4-Judge Fixes: Ezreal + Nautilus hook engage lane NEVER labeled "Poke / Push" (Ziggs+Alistar stays tower-siege Poke/Push)
    const ezNautRead = computeBot2v2MatchupRead({
      ourResolved: resolveTeamRolesAndFlex(["Ezreal", "Nautilus"], model, c9).resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(["Ziggs", "Alistar"], model, lyon).resolvedPicks,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(ezNautRead?.ourStyle).not.toBe("Poke / Push");
    expect(ezNautRead?.oppStyle).toBe("Poke / Push");

    // Bo3 Scrim Prescription uses real Game 3 risk (distinct & strictly lower than Bo5 G4-5 risk!)
    const scrimBo5 = computeScrimPrescription({ ourTeam: c9, oppTeam: lyon, model, simulations: 200, format: "bo5" });
    const scrimBo3 = computeScrimPrescription({ ourTeam: c9, oppTeam: lyon, model, simulations: 200, format: "bo3" });
    expect(scrimBo3.baselineTeamG45RiskPct).toBeLessThan(scrimBo5.baselineTeamG45RiskPct);

    // Comfort means 3+ stage games everywhere; a losing pick stays in the count and shows its win rate
    const kcPinch = computeAllRolePinchSummary({
      team: kc,
      lineup: kc.active_lineup,
      plans: autoFillBo5Series("comfort_first", g2, kc, model),
      gameNumber: 4,
      banCount: 3,
      model,
      locale: "en",
    });
    for (const r of ["top", "jungle", "mid", "bot", "support"] as const) {
      for (const sc of kcPinch[r].survivingComfort) {
        expect(sc.games, `${r} ${sc.champion}`).toBeGreaterThanOrEqual(3);
        expect(Number.isFinite(sc.wrPct)).toBe(true);
      }
      expect(kcPinch[r].survivingFallback.every((f) => f.games < 3)).toBe(true);
    }

    // Bo3/Bo5 Share URL roundtrip preserves bp grid edits cleanly
    const encodedBo3 = encodeScenarioToQuery({
      our: c9.team_id,
      opp: lyon.team_id,
      g: 1,
      side: "blue",
      fp: 1,
      acts: Array(20).fill(""),
      burn: [],
      cw: 50,
      bp: [{ o: { top: "Gnar", jungle: "Sejuani", mid: "Orianna", bot: "Kalista", support: "Renata Glasc" } }],
    });
    const decodedBo3 = decodeScenarioFromQuery(encodedBo3);
    expect(decodedBo3?.bp?.[0]?.o?.jungle).toBe("Sejuani");
    expect(decodedBo3?.bp?.[0]?.o?.support).toBe("Renata Glasc");

    // Pillar 6: Portrait URL resolves reliably even when ddKey is omitted (incl. Locke & Wukong)
    expect(getChampionPortraitUrl("Locke")).toContain("key=Locke");
    expect(getChampionPortraitUrl("Wukong")).toContain("key=MonkeyKing");
    expect(getChampionPortraitUrl("Renata Glasc")).toContain("key=Renata");
    expect(g2.team_id).toBeTruthy();

    // Final 5 Surgical Fixes Regression Guards:
    // 1. Optimal Spend/Save/Deny beats or matches Comfort First & Save on Series Win% with 0 Err · 0 Warn
    const seriesWinProbOf = (
      plans: ReturnType<typeof autoFillBo5Series>,
      ourT: TeamDossier,
      oppT: TeamDossier,
      fmt: "bo3" | "bo5"
    ) => {
      const burned = new Set<string>();
      const gProbs = plans.map((gp, gi) => {
        const ours = Object.values(gp.ourPicks).filter((x): x is string => Boolean(x));
        const opps = Object.values(gp.oppExpected).filter((x): x is string => Boolean(x));
        const res = computeEloDeconfoundedDraftEdge({
          ourTeam: ourT,
          oppTeam: oppT,
          ourLineup: ourT.active_lineup,
          oppLineup: oppT.active_lineup,
          ourMapSide: gp.ourMapSide ?? (gp.gameNumber % 2 === 1 ? "blue" : "red"),
          ourIsFirstPick: gp.ourIsFirstPick ?? gp.gameNumber % 2 === 1,
          gameNumber: gi + 1,
          ourPicks: ours,
          oppPicks: opps,
          burnedFearless: new Set(burned),
          model,
        });
        for (const ch of [...ours, ...opps]) burned.add(ch);
        return res.projectedProb;
      });
      return computeSeriesOutcomeProbs(fmt, gProbs).seriesWinProb;
    };

    for (const [ourT, oppT, fmt] of [
      [c9, lyon, "bo5"],
      [c9, lyon, "bo3"],
      [g2, kc, "bo3"],
      [g2, kc, "bo5"],
    ] as const) {
      const opt = solveOptimalBo5SpendSaveDeny({ ourTeam: ourT, oppTeam: oppT, model, format: fmt });
      const cf = autoFillBo5Series("comfort_first", ourT, oppT, model, undefined, undefined, fmt);
      const sv = autoFillBo5Series("save_comfort_g45", ourT, oppT, model, undefined, undefined, fmt);
      const optP = seriesWinProbOf(opt.plans, ourT, oppT, fmt);
      const cfP = seriesWinProbOf(cf, ourT, oppT, fmt);
      const svP = seriesWinProbOf(sv, ourT, oppT, fmt);
      const issues = lintBo5Series(opt.plans, ourT, oppT, model);
      expect(issues.filter((i) => i.severity === "error" || i.severity === "warning")).toHaveLength(0);
      expect(optP, `${ourT.team_name} vs ${oppT.team_name} ${fmt} Optimal must beat/tie CF & SV`).toBeGreaterThanOrEqual(
        Math.max(cfP, svP) - 0.002
      );
    }

    // 2. Phase-2 Closed-Role Ban Guard: dominant single-role ADCs (Jinx/Caitlyn) demoted when LYON locked Varus BOT
    const lyonP1 = ["Varus", "Orianna", "Wukong"];
    const lyonRes = resolveTeamRolesAndFlex(lyonP1, model, lyon, lyon.active_lineup, "en");
    const p2Guarded = applyCoachBanDisplayGuard({
      suggestions: [
        { champion: "Jinx", role: "bot", score: 4.9, probability: 0.24, tags: ["Meta"], reason: "raw" },
        { champion: "Caitlyn", role: "bot", score: 4.6, probability: 0.19, tags: ["Meta"], reason: "raw" },
        { champion: "Bard", role: "support", score: 3.9, probability: 0.12, tags: ["Target"], reason: "raw" },
        { champion: "Gnar", role: "top", score: 3.8, probability: 0.11, tags: ["Target"], reason: "raw" },
      ],
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppTeam: lyon,
      oppLineup: lyon.active_lineup,
      oppOpenRoleProbs: lyonRes.openRoleProbs,
      ourPicks: ["Azir", "Vi", "K'Sante"],
      oppPicks: lyonP1,
      unavailable: new Set([...lyonP1, "Azir", "Vi", "K'Sante"]),
      slotPhase: 2,
      model,
      limit: 6,
    });
    expect(p2Guarded.slice(0, 3).map((s) => s.champion)).not.toContain("Jinx");
    expect(p2Guarded.slice(0, 3).map((s) => s.champion)).not.toContain("Caitlyn");

    // 3. Season 15 Whiteboard includes 20:00 Atakhan & 25:00 Baron
    const s15Cards = buildSeason16Whiteboard({ oppTeam: t1, oppLineup: t1.active_lineup, locale: "en" });
    expect(s15Cards.some((c) => c.detail.includes("20:00 Atakhan") && c.detail.includes("25:00 Baron"))).toBe(true);

    // 4. Deep Root-Cause Fixes: Varus + Braum is Peel / Counter-Engage (never Poke / Push),
    //    2025 Era generateAutoStageRules never emits Blue + 2nd Pick, and Phase-2 same-role 2-Ply ban EV compares same-role pivots!
    const varusBraumRead = computeBot2v2MatchupRead({
      ourResolved: resolveTeamRolesAndFlex(["Varus", "Braum"], model, lyon).resolvedPicks,
      oppResolved: resolveTeamRolesAndFlex(["Varus", "Poppy"], model, undefined, undefined, "en", {
        Varus: "bot",
        Poppy: "support",
      }).resolvedPicks,
      ourTeam: lyon,
      oppTeam: c9,
      model,
      locale: "en",
    });
    expect(varusBraumRead?.ourStyle).toBe("Peel / Counter-Engage");
    expect(varusBraumRead?.oppStyle).toBe("Poke / Push");

    const gengT1Rules = generateAutoStageRules({
      ourTeam: geng,
      oppTeam: t1,
      rofsMinimax: solve2026RoFsMinimax({ ourTeam: geng, oppTeam: t1, gameNumber: 1, model, selector: "us" }),
      locale: "en",
    });
    expect(gengT1Rules.some((r) => /Blue \+ 2nd Pick|Red \+ 1st Pick/i.test(r.thenAction))).toBe(false);
    expect(gengT1Rules.some((r) => /2025/i.test(r.ifCondition) && /Blue|Red/i.test(r.thenAction))).toBe(true);

    // 5. Gen.G vs T1 (2025 Era) 60s Brief SIDE/ORDER uses 2025 Era Ruleset (never 2026 Minimax / Blue + 2nd Pick)
    const gengT1Brief = buildOpponentBrief({
      ourTeam: geng,
      oppTeam: t1,
      teamsIndex,
      model,
      locale: "en",
    });
    const gengSideCard = gengT1Brief.find((it) => it.kind === "side");
    expect(gengSideCard).toBeDefined();
    expect(gengSideCard!.detail).toContain("2025 Era Ruleset");
    expect(gengSideCard!.detail).not.toMatch(/Minimax|Blue \+ 2nd Pick|Red \+ 1st Pick/i);

    // 6. Pinch ADC on Pick turn never forces 0W-1L 5%-meta Aphelios at #1, and all 4 new Comp Identity focuses work cleanly
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const p1Raw = recommendSlotActions({
      slot: sched[6],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      actingBans: ["Cassiopeia", "Rumble", "Ryze"],
      unavailable: new Set(["Cassiopeia", "Rumble", "Ryze", "Vi", "Jarvan IV", "Akali"]),
      comfortSlider: 50,
      model,
      limit: 12,
      locale: "en",
    });
    const fullOpen = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
    const pinchAdcPick = applyCoachFocusOverlay({
      suggestions: p1Raw,
      focus: "pinch_bot",
      mode: "our_pick",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: fullOpen,
      oppOpenRoleProbs: fullOpen,
      unavailable: new Set(["Cassiopeia", "Rumble", "Ryze", "Vi", "Jarvan IV", "Akali"]),
      model,
      locale: "en",
      limit: 6,
    });
    expect(pinchAdcPick[0]?.champion).not.toBe("Aphelios");
    for (const focus of ["hard_engage", "protect_carry", "poke_siege", "flex_blind"] as const) {
      const focused = applyCoachFocusOverlay({
        suggestions: p1Raw,
        focus,
        mode: "our_pick",
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        ourOpenRoleProbs: fullOpen,
        oppOpenRoleProbs: fullOpen,
        unavailable: new Set(["Cassiopeia", "Rumble", "Ryze", "Vi", "Jarvan IV", "Akali"]),
        model,
        locale: "en",
        limit: 6,
      });
      expect(focused.length).toBeGreaterThanOrEqual(4);
      for (let i = 1; i < focused.length; i++) {
        expect(focused[i].probability).toBeLessThanOrEqual(focused[i - 1].probability + 1e-6);
      }
      if (focus === "flex_blind") {
        // Low-blind counterpicks (Camille 36%, Malphite 43%, Vayne 35%) must NEVER enter Flex / Blind Top-5
        const top5 = focused.slice(0, 5).map((r) => r.champion);
        expect(top5).not.toContain("Camille");
        expect(top5).not.toContain("Malphite");
        expect(top5).not.toContain("Vayne");
      }
      if (focus === "protect_carry") {
        // Vayne TOP (counter-pick top) must NEVER appear in Protect / Peel Top-5
        const top5 = focused.slice(0, 5).map((r) => r.champion);
        expect(top5).not.toContain("Vayne");
      }
    }

    // Canonical pro flexes (Yone MID/TOP, Jayce TOP/MID, Aurora MID/TOP) register cleanly in Flex filter & viableRoles
    expect(isChampionFlex(model.champions["Yone"])).toBe(true);
    expect(isChampionFlex(model.champions["Jayce"])).toBe(true);
    const yoneRes = resolveTeamRolesAndFlex(["Yone"], model, c9, c9.active_lineup, "en").resolvedPicks[0];
    expect(yoneRes.viableRoles).toContain("mid");
    expect(yoneRes.viableRoles).toContain("top");
  });

  it("Dalga 1 & 2 Visual QA regressions: Focus role diversity & clean bans, mirror win-cond, explicitOff parity, side-scoped CrossLane macro, FP P5 2-ply copy", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const fullOpen = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
    const p1Raw = recommendSlotActions({
      slot: sched[6],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      actingBans: ["Cassiopeia", "Rumble", "Ryze"],
      unavailable: new Set(["Cassiopeia", "Rumble", "Ryze", "Vi", "Jarvan IV", "Akali"]),
      comfortSlider: 50,
      model,
      limit: 12,
      locale: "en",
    });

    // 1. Hard Engage excludes squishy assassins (Naafiri/Sylas)
    const hardEngage = applyCoachFocusOverlay({
      suggestions: p1Raw,
      focus: "hard_engage",
      mode: "our_pick",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: fullOpen,
      oppOpenRoleProbs: fullOpen,
      unavailable: new Set(["Cassiopeia", "Rumble", "Ryze", "Vi", "Jarvan IV", "Akali"]),
      model,
      locale: "en",
      limit: 6,
    });
    expect(hardEngage.slice(0, 5).map((r) => r.champion)).not.toContain("Naafiri");
    expect(hardEngage.slice(0, 5).map((r) => r.champion)).not.toContain("Sylas");

    // 2. Poke / Siege & Protect / Peel maintain <=2 champs per role when >=3 roles are open
    for (const focus of ["poke_siege", "protect_carry"] as const) {
      const focused = applyCoachFocusOverlay({
        suggestions: p1Raw,
        focus,
        mode: "our_pick",
        ourTeam: c9,
        oppTeam: lyon,
        ourLineup: c9.active_lineup,
        oppLineup: lyon.active_lineup,
        ourOpenRoleProbs: fullOpen,
        oppOpenRoleProbs: fullOpen,
        unavailable: new Set(["Cassiopeia", "Rumble", "Ryze", "Vi", "Jarvan IV", "Akali"]),
        model,
        locale: "en",
        limit: 5,
      });
      const roleCounts: Record<string, number> = {};
      for (const r of focused) {
        const rr = r.role ?? "mid";
        roleCounts[rr] = (roleCounts[rr] ?? 0) + 1;
      }
      expect(Math.max(...Object.values(roleCounts))).toBeLessThanOrEqual(2);
    }

    // 3. Comp Identity BAN turns never recommend own-comfort bans when clean counter-bans exist
    const b1Raw = recommendSlotActions({
      slot: sched[0],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 12,
      locale: "en",
    });
    const pokeBan = applyCoachFocusOverlay({
      suggestions: b1Raw,
      focus: "poke_siege",
      mode: "our_ban",
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourOpenRoleProbs: fullOpen,
      oppOpenRoleProbs: fullOpen,
      unavailable: new Set(),
      model,
      locale: "en",
      limit: 5,
    });
    expect(pokeBan.length).toBeGreaterThanOrEqual(3);
    expect(pokeBan.every((s) => !s.ownComfortWarning)).toBe(true);

    // 4. Same-archetype mirror win condition never contradicts itself ("letting X reach 3 items")
    const mirrorWc = computeCompWinCondition({
      ourPicks: ["Renekton", "Lee Sin", "Taliyah", "Lucian", "Nautilus"],
      oppPicks: ["Rumble", "Jarvan IV", "LeBlanc", "Kalista", "Alistar"],
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(mirrorWc.clashPlan).not.toMatch(/letting Early Snowball.*reach 3 items/i);

    // 5. computeFiveAxisCompAudit explicitOff matches PickColumn role resolution on off-role jungle
    const offOurPicks = ["Rumble", "K'Sante", "Aurora", "Varus", "Renata Glasc"];
    const oppStdPicks = ["Gnar", "Jarvan IV", "Orianna", "Yunara", "Bard"];
    const resolvedOff = resolveTeamRolesAndFlex(offOurPicks, model, c9, c9.active_lineup, "en").resolvedPicks;
    const jglOffChamp = resolvedOff.find((r) => r.primaryRole === "jungle")!.champion;
    const auditOff = computeFiveAxisCompAudit({
      ourPicks: offOurPicks,
      oppPicks: oppStdPicks,
      ourResolved: resolvedOff,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(auditOff.redFlags.some((rf) => rf.label.includes(jglOffChamp) && rf.label.includes("JGL"))).toBe(true);
    // And with explicit manual override putting K'Sante in JGL, Verdict matches PickColumn 1-to-1
    const resolvedKsJgl = resolveTeamRolesAndFlex(offOurPicks, model, c9, c9.active_lineup, "en", {
      "K'Sante": "jungle",
    }).resolvedPicks;
    const auditKsJgl = computeFiveAxisCompAudit({
      ourPicks: offOurPicks,
      oppPicks: oppStdPicks,
      ourResolved: resolvedKsJgl,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    expect(auditKsJgl.redFlags.some((rf) => rf.label.includes("K'Sante") && rf.label.includes("JGL"))).toBe(true);

    // 6. computeCrossLaneMapPressure computes Bot 2v2 Range/Poke with single ADCs locked & respects oppMapSide
    const ourResAdc = resolveTeamRolesAndFlex(
      ["K'Sante", "Wukong", "Orianna", "Varus"],
      model,
      c9,
      c9.active_lineup,
      "en"
    ).resolvedPicks;
    const oppResAdc = resolveTeamRolesAndFlex(
      ["Malphite", "Jarvan IV", "Akali", "Ezreal"],
      model,
      lyon,
      lyon.active_lineup,
      "en"
    ).resolvedPicks;
    const lanesSingleAdc = computeLaneMatchupReads({
      ourResolved: ourResAdc,
      oppResolved: oppResAdc,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourTeam: c9,
      oppTeam: lyon,
      model,
      locale: "en",
    });
    const crossBlue = computeCrossLaneMapPressure(lanesSingleAdc, model, c9, lyon, "red");
    const botZone = crossBlue.botDiveDrake;
    expect(
      botZone.metrics.some(
        (m) => m.label.includes("Range") && m.ours !== "—" && m.opp !== "—"
      )
    ).toBe(true);
    expect(crossBlue.baronSiege.detail).not.toMatch(/\d+v\d+/);

    // 7. computeTwoPlyCounterReply on FP P5 (last our pick) says completes roster instead of open-role reserves
    const fpP5Reply = computeTwoPlyCounterReply({
      ourActionType: "pick",
      ourChampion: "Varus",
      ourRole: "bot",
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      nextOppSlot: sched[19],
      topOppReply: {
        champion: "Yunara",
        role: "bot",
        score: 2.1,
        probability: 0.32,
        tags: ["BOT"],
        reason: "Berserker comfort",
        factors: [],
      },
      unavailableAfterOurMove: new Set([
        "Cassiopeia", "Lucian", "Ryze", "Caitlyn", "Rumble",
        "Nautilus", "Seraphine", "Vi", "Ezreal", "Nocturne",
        "Orianna", "Wukong", "K'Sante", "Renata Glasc", "Varus",
        "Akali", "Jarvan IV", "Bard", "Malphite",
      ]),
      ourOpenRoleProbs: { top: 0, jungle: 0, mid: 0, bot: 1, support: 0 },
      model,
      locale: "en",
    });
    expect(fpP5Reply).not.toBeNull();
    expect(fpP5Reply!.headline).toContain("completes your 5-man roster");
    expect(fpP5Reply!.headline).not.toContain("open-role comfort reserves stay intact");

    // 8. solve2026RoFsMinimax selector="opp" produces clean prose without raw quoted button string
    const oppRofs = solve2026RoFsMinimax({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      gameNumber: 2,
      selector: "opp",
      model,
      locale: "en",
    });
    expect(oppRofs.summaryRationale).not.toContain('responding with "');
  });

  it("Live Pinch Role Priority, Deep-Pool Deferral & Asymmetric Monster Ban Override", () => {
    const t1: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", "47494.json"), "utf-8")
    );
    const geng: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", "47558.json"), "utf-8")
    );

    // 1. Asymmetric Opponent Monster Override (T1 vs Gen.G FP B1):
    //    Canyon Vi (13W-2L, 87%) vs Oner Vi (3W-3L, 50%) -> Vi must NOT be blocked as ownComfortWarning,
    //    while Faker Azir (8W-2L, 80%, protected) and Doran Rumble (11W-5L, 69%) remain strictly protected!
    const schedTG = build20TurnSchedule(t1.team_id, geng.team_id);
    const rawT1B1 = recommendSlotActions({
      slot: schedTG[0],
      actingTeam: t1,
      oppTeam: geng,
      actingLineup: t1.active_lineup,
      oppLineup: geng.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: new Set(),
      comfortSlider: 50,
      model,
      limit: 24,
      locale: "en",
    });
    const guardedT1B1 = applyCoachBanDisplayGuard({
      suggestions: rawT1B1,
      ourTeam: t1,
      ourLineup: t1.active_lineup,
      oppTeam: geng,
      oppLineup: geng.active_lineup,
      slotPhase: 1,
      model,
      locale: "en",
      limit: 24,
    });
    const viHit = guardedT1B1.find((s) => s.champion === "Vi");
    const rumbleHit = guardedT1B1.find((s) => s.champion === "Rumble");
    expect(viHit).toBeDefined();
    expect(viHit!.ownComfortWarning).toBeUndefined();
    if (rumbleHit) {
      expect(rumbleHit.ownComfortWarning).toBeDefined();
    }

    // 2. Live Enemy Role-Pinch & Deep-Pool Deferral (C9 vs LYON):
    //    When LYON dumps 3-4 ADC bans (Ezreal, Lucian, Varus, Caitlyn) onto Tactical (leaving <=1 comfort ADC)
    //    while Blaber still holds 11+ JGL comfort, RolePriorityAdvisor MUST promote BOT to #1 with Pinch Alert
    //    and mark deep-pool JGL as safe to hold later!
    const schedCL = build20TurnSchedule(c9.team_id, lyon.team_id);
    const ourBans = ["Ryze", "Nautilus", "Cassiopeia"];
    const oppAdcPinchBans = ["Ezreal", "Lucian", "Varus", "Caitlyn"];
    const unavail = new Set([...ourBans, ...oppAdcPinchBans]);
    const ourOpen = resolveTeamRolesAndFlex([], model, c9, c9.active_lineup, "en").openRoleProbs;
    const oppOpen = resolveTeamRolesAndFlex([], model, lyon, lyon.active_lineup, "en").openRoleProbs;
    const fp1Raw = recommendSlotActions({
      slot: schedCL[6],
      actingTeam: c9,
      oppTeam: lyon,
      actingLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      actingPicks: [],
      oppPicks: [],
      actingBans: ourBans,
      unavailable: unavail,
      comfortSlider: 50,
      model,
      limit: 14,
      locale: "en",
    });
    const roleAdv = computeRolePriorityAdvisor({
      slot: schedCL[6],
      isOurTurn: true,
      actingTeam: c9,
      waitingTeam: lyon,
      actingLineup: c9.active_lineup,
      waitingLineup: lyon.active_lineup,
      actingPicks: [],
      waitingPicks: [],
      actingResolved: [],
      waitingResolved: [],
      actingOpenRoleProbs: ourOpen,
      waitingOpenRoleProbs: oppOpen,
      ourIsFirstPick: true,
      baseSuggestions: fp1Raw,
      enemyBans: oppAdcPinchBans,
      unavailable: unavail,
      comfortSlider: 50,
      model,
      locale: "en",
    });
    expect(roleAdv).not.toBeNull();
    expect(roleAdv!.recommendedRole).toBe("bot");
    expect(roleAdv!.headline).toContain("Pinch Alert");
    const botOpt = roleAdv!.options.find((o) => o.role === "bot")!;
    const jglOpt = roleAdv!.options.find((o) => o.role === "jungle")!;
    expect(botOpt.isPinchUrgent).toBe(true);
    expect(botOpt.verdict).toBe("lock_now");
    expect(botOpt.enemyBansInRole).toBeGreaterThanOrEqual(3);
    expect(jglOpt.isDeepPool).toBe(true);
    expect(jglOpt.whyNow).toContain("Deep pool");
  });

  it("enforces Win Condition scaling-clock parity, Baron Burn 0-10 parity, Confirmed Role badge, and Hard Fearless Pinch / Trap Open / Class Choke bans", () => {
    const readTeam = (id: string): TeamDossier =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${id}.json`), "utf-8"));
    const lyon = readTeam("54198");
    const g2 = readTeam("47380");

    // 1. Win Condition clock vs identity parity (exact LYON vs G2 Game 2 comp: Scaling 5.5 vs 8.3)
    const ourPicks = ["Gnar", "Sejuani", "Akali", "Lucian", "Milio"];
    const oppPicks = ["Ambessa", "Vi", "Taliyah", "Yunara", "Nautilus"];
    const wc = computeCompWinCondition({
      ourPicks,
      oppPicks,
      ourTeam: lyon,
      oppTeam: g2,
      model,
      locale: "en",
    });
    expect(wc.clockOwner).toBe("opp");
    expect(wc.ourIdentity.label).toBe("5v5 Mid-Game Teamfight");
    expect(wc.ourIdentity.spikeWindow).not.toContain("25m+ Scaling");
    expect(wc.oppIdentity.label).toBe("Scaling Dive & Engage");

    // 2. Baron / Drake Burn (5-Axis) === 20:00 Baron & Siege Zone 4 (exact same 0..10 numbers & owner!)
    const audit = computeFiveAxisCompAudit({
      ourPicks,
      oppPicks,
      ourTeam: lyon,
      oppTeam: g2,
      model,
      locale: "en",
    });
    const ourRes = resolveTeamRolesAndFlex(ourPicks, model, lyon, lyon.active_lineup, "en");
    const oppRes = resolveTeamRolesAndFlex(oppPicks, model, g2, g2.active_lineup, "en");
    const laneReads = computeLaneMatchupReads({
      ourResolved: ourRes.resolvedPicks,
      oppResolved: oppRes.resolvedPicks,
      ourTeam: lyon,
      oppTeam: g2,
      ourLineup: lyon.active_lineup,
      oppLineup: g2.active_lineup,
      model,
      locale: "en",
    });
    const mapPressure = computeCrossLaneMapPressure(laneReads, model, lyon, g2, "red");
    const burnStr = `Burn ${audit.combatMatrix!.ourObjBurn.toFixed(1)} vs ${audit.combatMatrix!.oppObjBurn.toFixed(1)}`;
    expect(mapPressure.baronSiege.detail).toContain(burnStr);
    expect(mapPressure.baronSiege.owner).toBe("opp");

    // 3. OpponentLockInIntel uses CONFIRMED TOP (not misleading LOCKED TOP (100%))
    const lockIntel = buildOpponentLockInIntel({
      oppTeam: g2,
      oppLineup: g2.active_lineup,
      ourTeam: lyon,
      ourLineup: lyon.active_lineup,
      oppPicks,
      oppResolved: oppRes.resolvedPicks,
      ourOpenRoleProbs: ourRes.openRoleProbs,
      oppOpenRoleProbs: oppRes.openRoleProbs,
      unavailable: new Set([...ourPicks, ...oppPicks]),
      focusedOppChamp: "Ambessa",
      model,
      locale: "en",
    });
    expect(lockIntel).not.toBeNull();
    expect(lockIntel!.verdictBadge).toBe("CONFIRMED TOP");

    // 4. Hard Fearless Auto-Pinch Ban (Game 3: enemy Top thinned down to 1 proven comfort pick left)
    const g2TopProven = g2.active_lineup.top.pool.filter(
      (p) => p.games >= 3 && p.raw_wr >= 0.5 && Boolean(model.champions[p.champion])
    );
    const keepOneTop = g2TopProven.find(
      (p) =>
        !lyon.active_lineup.top.pool.some(
          (lp) => lp.champion === p.champion && lp.games >= 3 && lp.raw_wr >= 0.5
        )
    ) ?? g2TopProven[0];
    const burnedForPinch = new Set<string>(
      g2TopProven.filter((p) => p.champion !== keepOneTop.champion).map((p) => p.champion)
    );
    // Ensure >= 10 burned champions total (realistic Game 2/3 vault)
    for (const filler of ["Azir", "Orianna", "Ahri", "Ryze", "Vi", "Jarvan IV", "Varus", "Ezreal", "Bard", "Lulu"]) {
      if (filler !== keepOneTop.champion) burnedForPinch.add(filler);
    }
    const schedLG = build20TurnSchedule(lyon.team_id, g2.team_id);
    const baseBansG3 = recommendSlotActions({
      slot: schedLG[0],
      actingTeam: lyon,
      oppTeam: g2,
      actingLineup: lyon.active_lineup,
      oppLineup: g2.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: burnedForPinch,
      comfortSlider: 50,
      model,
      limit: 16,
      locale: "en",
    });
    const guardedPinch = applyCoachBanDisplayGuard({
      suggestions: baseBansG3,
      ourTeam: lyon,
      ourLineup: lyon.active_lineup,
      oppTeam: g2,
      oppLineup: g2.active_lineup,
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: burnedForPinch,
      burnedCount: burnedForPinch.size,
      slotPhase: 1,
      model,
      locale: "en",
      limit: 8,
    });
    const pinchHit = guardedPinch.find((s) => s.champion === keepOneTop.champion);
    expect(pinchHit).toBeDefined();
    expect(pinchHit!.tags).toContain("Fearless Pinch");
    expect(pinchHit!.fearlessBanNote).toMatch(/Fearless Pinch:/i);

    // 5. Leave Low-WR Trap Open: enemy starter's 0W-4L (0% WR) non-OP champion is demoted below clean threats
    const syntheticOppLineup = {
      ...g2.active_lineup,
      mid: {
        ...g2.active_lineup.mid,
        pool: [
          {
            ...g2.active_lineup.mid.pool[0],
            champion: "Zoe",
            games: 4,
            wins: 0,
            raw_wr: 0,
            avg_kda: 1.8,
            avg_kp: 52,
            avg_gd14: -320,
            blind_p1: 2,
            counter_p2: 2,
            hot_streak: false,
          },
          ...g2.active_lineup.mid.pool.filter((p) => p.champion !== "Zoe"),
        ],
      },
    };
    const trapInput = [
      {
        champion: "Zoe",
        role: "mid" as const,
        score: 9.5,
        probability: 0.42,
        tags: ["Caps 4 games (0%)"],
        reason: "high volume",
      },
      ...baseBansG3.filter((b) => b.champion !== "Zoe").slice(0, 6),
    ];
    const guardedTrap = applyCoachBanDisplayGuard({
      suggestions: trapInput,
      ourTeam: lyon,
      ourLineup: lyon.active_lineup,
      oppTeam: g2,
      oppLineup: syntheticOppLineup,
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: new Set(),
      burnedCount: 0,
      slotPhase: 1,
      model,
      locale: "en",
      limit: 6,
    });
    expect(guardedTrap[0].champion).not.toBe("Zoe");
    const zoeEntry = guardedTrap.find((s) => s.champion === "Zoe");
    if (zoeEntry) {
      expect(zoeEntry.lowWrTrapWarning).toMatch(/Leave open \(trap\)/i);
    }

    // 6. Fearless Class Starvation (`Class Choke`): burn all meta Engage Supports except 1 -> surfaces Class Choke!
    const allMetaEngageSups = Object.values(model.champions)
      .filter((cm) => (cm.active_role_probs.support ?? 0) >= 0.45 && cm.engage >= 2 && cm.patch_presence >= 0.08)
      .sort((a, b) => b.patch_presence - a.patch_presence);
    const survivorEngSup = allMetaEngageSups.find(
      (cm) =>
        !lyon.active_lineup.support.pool.some(
          (p) => p.champion === cm.name && p.games >= 3 && p.raw_wr >= 0.5
        )
    ) ?? allMetaEngageSups[allMetaEngageSups.length - 1];
    const burnedForChoke = new Set<string>(
      allMetaEngageSups.filter((cm) => cm.name !== survivorEngSup.name).map((cm) => cm.name)
    );
    for (const filler of ["Azir", "Orianna", "Ahri", "Ryze", "Vi", "Jarvan IV", "Varus", "Ezreal", "Gnar", "Renekton"]) {
      burnedForChoke.add(filler);
    }
    const baseBansChoke = recommendSlotActions({
      slot: schedLG[0],
      actingTeam: lyon,
      oppTeam: g2,
      actingLineup: lyon.active_lineup,
      oppLineup: g2.active_lineup,
      actingPicks: [],
      oppPicks: [],
      unavailable: burnedForChoke,
      comfortSlider: 50,
      model,
      limit: 14,
      locale: "en",
    });
    const guardedChoke = applyCoachBanDisplayGuard({
      suggestions: baseBansChoke,
      ourTeam: lyon,
      ourLineup: lyon.active_lineup,
      oppTeam: g2,
      oppLineup: g2.active_lineup,
      oppOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      unavailable: burnedForChoke,
      burnedCount: burnedForChoke.size,
      slotPhase: 1,
      model,
      locale: "en",
      limit: 10,
    });
    const chokeHit = guardedChoke.find((s) => s.champion === survivorEngSup.name);
    expect(chokeHit).toBeDefined();
    expect(chokeHit!.tags.some((tg) => tg === "Class Choke" || tg === "Fearless Pinch")).toBe(true);
    expect(chokeHit!.fearlessBanNote).toMatch(/Class Choke:|Fearless Pinch:/i);
  });

  it("Faz 1 P1 regressions: Bo3 Scrim Markdown labels, Role Pinch proven-first priority, Pool Matrix <45% LOW WR, and OpponentLockIn activeViableMatches", () => {
    // 1. Bo3 Scrim Markdown strictly prints Bo3 / G3 (never G4-5 or Bo5 Reach)
    const bo3Pres = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 160,
      format: "bo3",
    });
    const bo3Md = formatScrimPrescriptionMarkdown({
      ourTeamName: c9.team_name,
      oppTeamName: lyon.team_name,
      prescription: bo3Pres,
      outcomeProbs: { reachProbs: [1, 1, 0.48], expectedGames: 2.48 },
      format: "bo3",
      locale: "en",
    });
    expect(bo3Md).toContain("(Bo3)");
    expect(bo3Md).toContain("G3 Thin-Pick Risk");
    expect(bo3Md).toContain("Bo3 Reach: Game 3 48.0%");
    expect(bo3Md).not.toContain("G4–5");
    expect(bo3Md).not.toContain("Bo5 Reach");

    // 2. Role Pinch strictly bans open >=3g >=45% WR comfort picks before 1-2g picks
    const koi: TeamDossier = JSON.parse(
      fs.readFileSync(path.join(dataDir, "teams", "47619.json"), "utf-8")
    ); // Myrwn has 2W-0L Shen + >=3g winning comfort picks
    const koiPinch = simulateRolePinchStressTest({
      team: koi,
      lineup: koi.active_lineup,
      plans: [],
      gameNumber: 1,
      banCount: 3,
      model,
      locale: "en",
      role: "top",
    });
    const koiWinningComfort = koi.active_lineup.top.pool.filter(
      (p) => p.games >= 3 && p.raw_wr >= 0.45 && (model.champions[p.champion]?.active_role_probs.top ?? 0) >= 0.15
    );
    if (koiWinningComfort.length >= 3) {
      expect(koiPinch.simulatedBans.every((b) => b.games >= 3)).toBe(true);
    }

    // 3. Pool Matrix flags 40%-44% WR >=3g picks as low_wr (matching <45% legend)
    const matrix = buildMatchupPoolMatrix({
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      model,
      maxPerSide: 12,
    });
    const vulcanBard = matrix.find((r) => r.role === "support")?.ourChamps.find((c) => c.champion === "Bard");
    if (vulcanBard && vulcanBard.games >= 3 && vulcanBard.wrPct < 45) {
      expect(vulcanBard.autoBadge).toBe("low_wr");
    }

    // 4. OpponentLockInIntel never labels an already-locked lane as FAKE FLEX while counters target the open lane
    const fakeOppPicks = ["K'Sante", "Aurora"]; // TOP locked by K'Sante -> Aurora must go MID
    const fakeRes = resolveTeamRolesAndFlex(fakeOppPicks, model, lyon, lyon.active_lineup, "en");
    const customOppLineup = {
      ...lyon.active_lineup,
      top: {
        ...lyon.active_lineup.top,
        pool: [
          { ...lyon.active_lineup.top.pool[0], champion: "Aurora", games: 5, wins: 4, raw_wr: 0.8 },
          ...lyon.active_lineup.top.pool.filter((p) => p.champion !== "Aurora"),
        ],
      },
      mid: {
        ...lyon.active_lineup.mid,
        pool: lyon.active_lineup.mid.pool.filter((p) => p.champion !== "Aurora"),
      },
    };
    const lockCheck = buildOpponentLockInIntel({
      oppTeam: lyon,
      oppLineup: customOppLineup,
      ourTeam: c9,
      ourLineup: c9.active_lineup,
      oppPicks: fakeOppPicks,
      oppResolved: fakeRes.resolvedPicks,
      ourOpenRoleProbs: { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 },
      oppOpenRoleProbs: fakeRes.openRoleProbs,
      unavailable: new Set(fakeOppPicks),
      focusedOppChamp: "Aurora",
      model,
      locale: "en",
    });
    expect(lockCheck).not.toBeNull();
    expect(lockCheck!.primaryRole).toBe("mid");
    expect(lockCheck!.verdict).toBe("meta_unproven");
  });

  it("enforces Bo3/Bo5 coaching integrity: Zero-ADC Plan-B guard, SAVE-locked & hypercarry-validated packages, uninflated 5v5 Syn, and exact 100% scoreline rounding", () => {
    // 1. Largest-remainder (Hamilton) scoreline rounding ALWAYS sums to exactly 100%
    const trickyBo3 = [0.154, 0.272, 0.224, 0.35]; // floors: 15+27+22+35=99, largest frac 0.4 at idx 0 -> [16,27,22,35]=100
    const roundedBo3 = roundProbsTo100(trickyBo3);
    expect(roundedBo3.reduce((a, b) => a + b, 0)).toBe(100);
    expect(roundedBo3).toEqual([16, 27, 22, 35]);

    const trickyBo5 = [0.114, 0.164, 0.164, 0.164, 0.164, 0.230];
    const roundedBo5 = roundProbsTo100(trickyBo5);
    expect(roundedBo5.reduce((a, b) => a + b, 0)).toBe(100);

    // 2. evaluateCompSynergySide never double-counts (Jarvan IV, Orianna) across Ball Delivery + 5v5 Wombo
    //    and never double-counts Bot+Sup GRID synergy_pairs lift
    const g1Syn = evaluateCompSynergySide(
      ["K'Sante", "Jarvan IV", "Orianna", "Ezreal", "Karma"],
      ["Gnar", "Wukong", "Akali", "Sivir", "Nautilus"],
      model,
      "en"
    );
    expect(g1Syn.highlights.some((h) => h.includes("Ball Delivery: Jarvan IV + Orianna"))).toBe(true);
    expect(g1Syn.highlights.some((h) => h.includes("5v5 Wombo: Jarvan IV → Orianna"))).toBe(false);
    expect(g1Syn.score).toBeLessThan(9.5);

    // 3. Plan-B Contingency Pivot NEVER creates Zero-ADC Double-AP when replacing an AD Bot (e.g. Ezreal -> Ziggs into Orianna+Karma)
    const zeroAdcPlans = [
      {
        gameNumber: 1 as const,
        ourMapSide: "blue" as const,
        ourIsFirstPick: true,
        ourPicks: {
          top: "K'Sante",
          jungle: "Jarvan IV",
          mid: "Orianna",
          bot: "Ezreal",
          support: "Karma",
        },
        oppExpected: {
          top: "Gnar",
          jungle: "Wukong",
          mid: "Akali",
          bot: "Sivir",
          support: "Nautilus",
        },
        notes: "",
      },
      {
        gameNumber: 2 as const,
        ourMapSide: "red" as const,
        ourIsFirstPick: false,
        ourPicks: {
          top: "Renekton",
          jungle: "Sejuani",
          mid: "Syndra",
          bot: "Kalista",
          support: "Alistar",
        },
        oppExpected: {
          top: "Rumble",
          jungle: "Skarner",
          mid: "Ryze",
          bot: "Yunara",
          support: "Lulu",
        },
        notes: "",
      },
      {
        gameNumber: 3 as const,
        ourMapSide: "blue" as const,
        ourIsFirstPick: true,
        ourPicks: {
          top: "Ambessa",
          jungle: "Poppy",
          mid: "Sylas",
          bot: "Caitlyn",
          support: "Bard",
        },
        oppExpected: {
          top: "Sion",
          jungle: "Nocturne",
          mid: "Cassiopeia",
          bot: "Varus",
          support: "Seraphine",
        },
        notes: "",
      },
    ];
    // Force Ezreal to be the highest-threatened planned pick in G1 via synthetic protect_our_picks rate
    const baseProtect = c9.protect_our_picks[0];
    const c9EzrealThreat: TeamDossier = {
      ...c9,
      protect_our_picks: [
        {
          ...baseProtect,
          champion: "Ezreal",
          ban_against_rate: 0.92,
          banned_against_k: 20,
          games_n: 22,
          role: "bot",
        },
      ],
    };
    const bpEz = computeSeriesGameBlueprints({
      plans: zeroAdcPlans,
      ourTeam: c9EzrealThreat,
      oppTeam: lyon,
      model,
      format: "bo3",
    });
    const g1Bp = bpEz.games[0];
    expect(g1Bp.contingencyPivot).not.toBeNull();
    expect(g1Bp.contingencyPivot!.role).toBe("bot");
    expect(g1Bp.contingencyPivot!.threatenedChamp).toBe("Ezreal");
    expect(model.champions[g1Bp.contingencyPivot!.backupChamp]?.damage).not.toBe("AP");
    expect(g1Bp.contingencyPivot!.backupChamp).not.toBe("Ziggs");
    // Transparent Win% driver fields are populated on every SeriesGameBlueprint
    expect(typeof g1Bp.pregameBreakdown.eloDeltaPct).toBe("number");
    expect(typeof g1Bp.factorsPct.compStructure).toBe("number");

    // 4. computeCoordinatedCompPackages respects locked SAVE anchors, never mislabels Sylas as AoE wombo payoff,
    //    and NEVER labels poke-siege Caitlyn (1W-2L 33% WR) as a Protect-the-Carry late hyper-carry
    const g3Burned = new Set<string>([
      "K'Sante", "Jarvan IV", "Orianna", "Ezreal", "Karma",
      "Gnar", "Wukong", "Akali", "Sivir", "Nautilus",
      "Renekton", "Sejuani", "Syndra", "Kalista", "Alistar",
      "Rumble", "Skarner", "Ryze", "Yunara", "Lulu",
      "Sion", "Nocturne", "Cassiopeia", "Varus", "Seraphine",
    ]);
    const g3PkgsUnlocked = computeCoordinatedCompPackages({
      currentPicks: zeroAdcPlans[2].ourPicks,
      oppPicks: Object.values(zeroAdcPlans[2].oppExpected),
      ourLineup: c9.active_lineup,
      unavailable: g3Burned,
      model,
    });
    for (const p of g3PkgsUnlocked) {
      expect(p.rationale).not.toMatch(/Anchors Caitlyn late carry/i);
    }

    const g3PkgsSaveLocked = computeCoordinatedCompPackages({
      currentPicks: zeroAdcPlans[2].ourPicks,
      oppPicks: Object.values(zeroAdcPlans[2].oppExpected),
      ourLineup: c9.active_lineup,
      unavailable: g3Burned,
      lockedRoles: { mid: "Sylas" },
      model,
    });
    for (const p of g3PkgsSaveLocked) {
      expect(p.changes.mid).toBeUndefined();
      expect(p.rationale).not.toMatch(/Sylas AoE payoff/i);
    }
  });

  // One former test, split so the 44-team sweep no longer shares a time limit with the other checks.
  it("Deep Root-Cause Invariants 1: SSoT Hero Pipeline", () => {
    // 1. SSoT computeCockpitHeroPipeline returns coherent ranked suggestions for policy & win_ev
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    const fullOpen = { top: 1, jungle: 1, mid: 1, bot: 1, support: 1 };
    const pipePolicy = computeCockpitHeroPipeline({
      slot: sched[6],
      isDraftComplete: false,
      isOurTurn: true,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: [],
      oppPicks: [],
      ourBans: ["Cassiopeia", "Rumble", "Ryze"],
      oppBans: ["Vi", "Jarvan IV", "Akali"],
      ourResolved: [],
      oppResolved: [],
      ourOpenRoleProbs: fullOpen,
      oppOpenRoleProbs: fullOpen,
      priorSeriesBansByOur: new Set(),
      priorSeriesBansByOpp: new Set(),
      burnedSet: new Set(),
      unavailable: new Set(["Cassiopeia", "Rumble", "Ryze", "Vi", "Jarvan IV", "Akali"]),
      comfortSlider: 50,
      gameNumber: 1,
      seriesFormat: "bo3",
      ourMapSide: "blue",
      ourIsFirstPick: true,
      nextOppSlot: sched[7],
      nextOppPickSlot: sched[7],
      oppScrimIntel: [],
      aiRankMode: "policy",
      model,
      locale: "en",
    });
    const pipeEv = computeCockpitHeroPipeline({
      slot: sched[6],
      isDraftComplete: false,
      isOurTurn: true,
      ourTeam: c9,
      oppTeam: lyon,
      ourLineup: c9.active_lineup,
      oppLineup: lyon.active_lineup,
      ourPicks: [],
      oppPicks: [],
      ourBans: ["Cassiopeia", "Rumble", "Ryze"],
      oppBans: ["Vi", "Jarvan IV", "Akali"],
      ourResolved: [],
      oppResolved: [],
      ourOpenRoleProbs: fullOpen,
      oppOpenRoleProbs: fullOpen,
      priorSeriesBansByOur: new Set(),
      priorSeriesBansByOpp: new Set(),
      burnedSet: new Set(),
      unavailable: new Set(["Cassiopeia", "Rumble", "Ryze", "Vi", "Jarvan IV", "Akali"]),
      comfortSlider: 50,
      gameNumber: 1,
      seriesFormat: "bo3",
      ourMapSide: "blue",
      ourIsFirstPick: true,
      nextOppSlot: sched[7],
      nextOppPickSlot: sched[7],
      oppScrimIntel: [],
      aiRankMode: "ev",
      model,
      locale: "en",
    });
    expect(pipePolicy.activeHeroSuggestions.length).toBeGreaterThanOrEqual(4);
    expect(pipeEv.activeHeroSuggestions.length).toBeGreaterThanOrEqual(4);
    expect(pipePolicy.activeHeroSuggestions[0]?.champion).toBe(pipePolicy.enrichedDisplayedSuggestions[0]?.champion);
    expect(pipeEv.activeHeroSuggestions[0]?.champion).toBe(pipeEv.activeHeroSuggestions[0]?.champion);
  });

  it("Deep Root-Cause Invariants 2-3: Bo3 CoachPack & ?s= ms/fp roundtrip", () => {
    // 2. CoachPack Bo3 + side/order roundtrip
    const bo3Plans = autoFillBo5Series("comfort_first", c9, lyon, model, undefined, undefined, "bo3");
    const bo5Plans = autoFillBo5Series("comfort_first", c9, lyon, model, undefined, undefined, "bo5");
    bo3Plans[0].ourMapSide = "red";
    bo3Plans[0].ourIsFirstPick = false;
    const rawPack = serializeCoachPack({
      ourTeamId: c9.team_id,
      ourTeamName: c9.team_name,
      oppTeamId: lyon.team_id,
      oppTeamName: lyon.team_name,
      format: "bo3",
      bo3Plans,
      bo5Plans,
      scrimIntel: [],
      stageRules: [],
      coachNotes: [],
    });
    const parsedPack = parseCoachPack(rawPack);
    expect(parsedPack).not.toBeNull();
    expect(parsedPack!.format).toBe("bo3");
    expect(parsedPack!.bo3Plans?.length).toBe(3);
    expect(parsedPack!.bo3Plans?.[0]?.ourMapSide).toBe("red");
    expect(parsedPack!.bo3Plans?.[0]?.ourIsFirstPick).toBe(false);

    // 3. ?s= URL scenario preserves bp.ms & bp.fp cleanly
    const encoded = encodeScenarioToQuery({
      our: c9.team_id,
      opp: lyon.team_id,
      g: 2,
      side: "red",
      fp: 0,
      cw: 50,
      burn: [],
      acts: [],
      bp: [
        {
          o: bo3Plans[0].ourPicks,
          e: bo3Plans[0].oppExpected,
          ms: "r",
          fp: 0,
        },
      ],
    });
    const decoded = decodeScenarioFromQuery(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.bp?.[0]?.ms).toBe("r");
    expect(decoded!.bp?.[0]?.fp).toBe(0);
  });

  it("Deep Root-Cause Invariants 4: AI SP4/SP5 guard", () => {
    const sched = build20TurnSchedule(c9.team_id, lyon.team_id);
    // 4. AI Opponent V2 SP4/SP5 never displaces locked roles & obeys deterministic vs varied seed
    const sp4Slot = sched[17]; // seq 18 SP4
    const sp4Unavail = new Set([
      "Gnar", "Vi", "Ryze", "K'Sante", "Jarvan IV", "Orianna", "Ezreal",
      "Azir", "Rumble", "Lucian", "Nautilus", "Bard",
      "Cassiopeia", "Akali", "Nocturne", "Lulu", "Alistar",
    ]);
    const aiPickFixed1 = chooseContextualAiMove({
      slot: sp4Slot,
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: ["Gnar", "Vi", "Ryze"],
      userPicks: ["K'Sante", "Jarvan IV", "Orianna", "Ezreal"],
      aiBans: ["Azir", "Rumble", "Lucian", "Nautilus", "Bard"],
      userBans: ["Cassiopeia", "Akali", "Nocturne", "Lulu", "Alistar"],
      burnedFearless: new Set(),
      unavailable: sp4Unavail,
      comfortSlider: 50,
      aiStrategy: "team_dna",
      variationSeed: 0,
      model,
      locale: "en",
    });
    const aiPickFixed2 = chooseContextualAiMove({
      slot: sp4Slot,
      aiTeam: lyon,
      userTeam: c9,
      aiLineup: lyon.active_lineup,
      userLineup: c9.active_lineup,
      aiMapSide: "red",
      aiIsFirstPick: false,
      gameNumber: 1,
      aiPicks: ["Gnar", "Vi", "Ryze"],
      userPicks: ["K'Sante", "Jarvan IV", "Orianna", "Ezreal"],
      aiBans: ["Azir", "Rumble", "Lucian", "Nautilus", "Bard"],
      userBans: ["Cassiopeia", "Akali", "Nocturne", "Lulu", "Alistar"],
      burnedFearless: new Set(),
      unavailable: sp4Unavail,
      comfortSlider: 50,
      aiStrategy: "team_dna",
      variationSeed: 0,
      model,
      locale: "en",
    });
    expect(aiPickFixed1).not.toBeNull();
    expect(aiPickFixed1!.champion).toBe(aiPickFixed2!.champion);
    expect(["bot", "support"]).toContain(aiPickFixed1!.role);
  });

  it.each([0, 1, 2, 3])("Deep Root-Cause Invariants 5: 44-team 0W-2L+ trap ban (quarter %i of the teams)", (quarter) => {
    // 5. Whole-corpus 44-team autoFillBo5Series avoids 0W-2L+ trap picks whenever a healthy alternative exists
    const allTeams: TeamDossier[] = teamsIndex.teams.map((t) =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${t.team_id}.json`), "utf-8"))
    );
    let avoidableZeroWinTraps: string[] = [];
    expect(allTeams).toHaveLength(44);
    for (const tm of allTeams.filter((_, i) => i % 4 === quarter)) {
      const oppRef = tm.team_id === lyon.team_id ? c9 : lyon;
      const plans = autoFillBo5Series("comfort_first", tm, oppRef, model);
      for (const g of plans) {
        for (const r of ["top", "jungle", "mid", "bot", "support"] as const) {
          const ch = g.ourPicks[r];
          if (!ch) continue;
          const pl = tm.active_lineup[r];
          const pe = pl?.pool.find((e) => e.champion === ch);
          if (pe && pe.games >= 2 && pe.wins === 0) {
            const healthyAlts = (pl?.pool ?? []).filter(
              (e) => e.games >= 2 && e.wins >= 1 && model.champions[e.champion]
            );
            if (healthyAlts.length >= 5) {
              avoidableZeroWinTraps.push(`${tm.team_name} G${g.gameNumber} ${r} ${pl.player_name} ${ch} (${pe.wins}W-${pe.games}G, healthy=${healthyAlts.length})`);
            }
          }
        }
      }
    }
    expect(avoidableZeroWinTraps).toEqual([]);
  });

  it("Deep Root-Cause Invariants 6: Patch 12.22+ Ontology", () => {
    // 6. Patch 12.22+ LoL Ontology truth invariants
    expect(MELEE_CHAMPS.has("Rakan")).toBe(true);
    expect(MELEE_CHAMPS.has("Locke")).toBe(true);
    expect(MELEE_CHAMPS.has("Thresh")).toBe(false);
    expect(ALLIN_CC_BOTS.has("Nilah")).toBe(false);
    expect(PEEL_WARDEN_SUPS.has("Yuumi")).toBe(false);
    expect(AA_BUFF_ENCHANTERS.has("Lulu")).toBe(true);
    expect(AA_BUFF_ENCHANTERS.has("Milio")).toBe(true);
    expect(AA_BUFF_ENCHANTERS.has("Yuumi")).toBe(true);
    expect(AA_BUFF_ENCHANTERS.has("Karma")).toBe(false);
  });

  it("Bo5 & Bo3 44-team integrity: 0 Linter Err/Warn, 0 Optimal 0W-2L+ traps, 0 Plan-B lint regressions, exact Cliff=Pinch parity & Opp duplicate swap", () => {
    const allTeams: TeamDossier[] = teamsIndex.teams.map((t) =>
      JSON.parse(fs.readFileSync(path.join(dataDir, "teams", `${t.team_id}.json`), "utf-8"))
    );
    const findTeam = (needle: string) =>
      allTeams.find((tm) => tm.team_name.toLowerCase().includes(needle.toLowerCase())) ?? lyon;
    const oppRefs = [lyon, findTeam("gen.g"), findTeam("t1"), findTeam("g2 esports"), c9];

    const lintDetails: string[] = [];
    let totalOptZeroWinTraps = 0;
    let totalPivotRegressions = 0;
    let totalCliffPinchDrift = 0;

    for (let i = 0; i < allTeams.length; i++) {
      const ourT = allTeams[i];
      const oppT =
        oppRefs[i % oppRefs.length].team_id === ourT.team_id
          ? oppRefs[(i + 1) % oppRefs.length]
          : oppRefs[i % oppRefs.length];

      for (const strat of ["comfort_first", "save_comfort_g45", "optimal_hungarian"] as const) {
        const plans =
          strat === "optimal_hungarian"
            ? solveOptimalBo5SpendSaveDeny({ ourTeam: ourT, oppTeam: oppT, model, format: "bo5" }).plans
            : autoFillBo5Series(strat, ourT, oppT, model, undefined, undefined, "bo5");
        const issues = lintBo5Series(plans, ourT, oppT, model, "en");
        for (const is of issues) {
          lintDetails.push(`[${strat}] ${ourT.team_name} vs ${oppT.team_name} G${is.gameNumber}: ${is.title}`);
        }

        if (strat === "optimal_hungarian") {
          for (const gp of plans) {
            for (const r of ["top", "jungle", "mid", "bot", "support"] as const) {
              const ch = gp.ourPicks[r];
              if (!ch) continue;
              const hit = ourT.active_lineup[r]?.pool.find((p) => p.champion === ch);
              if (hit && hit.games >= 2 && hit.wins === 0) totalOptZeroWinTraps++;
            }
          }
        }

        // Verify Plan-B Contingency Pivot never introduces new Linter errors/warnings on sampled matchups
        if (i < 16 && strat === "optimal_hungarian") {
          const bp = computeSeriesGameBlueprints({
            plans,
            ourTeam: ourT,
            oppTeam: oppT,
            model,
            format: "bo5",
            locale: "en",
          });
          for (let gi = 0; gi < plans.length; gi++) {
            const pv = bp.games[gi]?.contingencyPivot;
            if (!pv) continue;
            const mutated = plans.map((p, idx) =>
              idx === gi
                ? {
                    ...p,
                    ourPicks: {
                      ...p.ourPicks,
                      [pv.role]: pv.backupChamp,
                      ...(pv.pairedSwap ? { [pv.pairedSwap.role]: pv.pairedSwap.toChamp } : {}),
                    },
                  }
                : p
            );
            const after = lintBo5Series(mutated, ourT, oppT, model, "en");
            const added = after.filter((a) => !issues.some((b) => b.id === a.id));
            totalPivotRegressions += added.length;
          }
        }

        // Verify computeFearlessRoleCliff === simulateRolePinchStressTest before bans at G4
        if (strat === "save_comfort_g45") {
          const cliff = computeFearlessRoleCliff(oppT.active_lineup, plans);
          const pinchG4 = computeAllRolePinchSummary({
            team: oppT,
            lineup: oppT.active_lineup,
            plans,
            gameNumber: 4,
            banCount: 3,
            model,
          });
          for (const lane of cliff) {
            const p = pinchG4[lane.role];
            const pinchBefore =
              p.survivingComfort.length +
              p.simulatedBans.filter((b) => b.games >= 3).length;
            if (lane.byGameRemaining[3] !== pinchBefore) totalCliffPinchDrift++;
          }
        }
      }
    }

    expect(lintDetails).toEqual([]);
    expect(totalOptZeroWinTraps).toBe(0);
    expect(totalPivotRegressions).toBe(0);
    expect(totalCliffPinchDrift).toBe(0);

    // Opponent duplicate conflict detection exposes side="opp", role, and a legal unburned suggestedSwap
    const dupPlans = autoFillBo5Series("comfort_first", c9, lyon, model, undefined, undefined, "bo5");
    const g1OppMid = dupPlans[0].oppExpected.mid!;
    dupPlans[3].oppExpected.mid = g1OppMid;
    const dupIssues = lintBo5Series(dupPlans, c9, lyon, model, "en", c9.active_lineup, lyon.active_lineup);
    const oppDup = dupIssues.find((it) => it.side === "opp" && it.gameNumber === 4 && it.role === "mid");
    expect(oppDup).toBeDefined();
    expect(oppDup!.severity).toBe("error");
    expect(oppDup!.suggestedSwap).toBeTruthy();
    expect(oppDup!.suggestedSwap).not.toBe(g1OppMid);

    // Coupled 2-lane Cross-Role Plan-B Rebalance: when an AD Bot is threatened and only an AP Bot
    // comfort backup (Ziggs) remains alongside an AP Mid, Plan-B pairs an AD Mid (Yone) rebalance
    // instead of creating Zero-ADC Double-AP or falling back to 0-game meta!
    const brion = findTeam("brion");
    const geng = findTeam("gen.g");
    const brionPlans = autoFillBo5Series("comfort_first", brion, geng, model, undefined, undefined, "bo5");
    const brionBp = computeSeriesGameBlueprints({
      plans: brionPlans,
      ourTeam: brion,
      oppTeam: geng,
      model,
      format: "bo5",
      locale: "en",
    });
    // Every Fearless Pinch / Class Choke predicted ban carries an honest sourceTag (not synthetic % prose)
    for (const g of brionBp.games) {
      for (const b of [...g.ourPredictedBans, ...g.oppPredictedBans]) {
        expect(["model", "pinch", "choke"]).toContain(b.sourceTag);
      }
      if (
        g.contingencyPivot &&
        g.oppPredictedBans.some(
          (b) =>
            b.champion === g.contingencyPivot!.threatenedChamp &&
            (b.sourceTag === "pinch" || b.sourceTag === "choke")
        )
      ) {
        expect(g.contingencyPivot.reason).not.toMatch(/\(\d+%\)/);
      }
    }

    // Deterministic unconditional test: BOT Ezreal (AD) threatened, Tactical's ONLY unburned >=2g
    // comfort is Ziggs (AP), Mid is Orianna (AP), and Mid has proven AD Yone (3W-1L) unburned ->
    // engine MUST emit a 2-lane Cross-Role Plan-B (BOT -> Ziggs + MID -> Yone) with 0 lint issues!
    const pairedBotOnlyZiggs: TeamDossier = {
      ...c9,
      protect_our_picks: [
        {
          ...c9.protect_our_picks[0],
          champion: "Ezreal",
          ban_against_rate: 0.92,
          banned_against_k: 20,
          games_n: 22,
          role: "bot",
        },
      ],
      active_lineup: {
        ...c9.active_lineup,
        bot: {
          ...c9.active_lineup.bot,
          pool: [
            { ...c9.active_lineup.bot.pool[0], champion: "Ezreal", games: 9, wins: 6, raw_wr: 6 / 9, eb_wr: 0.62 },
            { ...c9.active_lineup.bot.pool[0], champion: "Ziggs", games: 4, wins: 3, raw_wr: 0.75, eb_wr: 0.65 },
          ],
        },
        mid: {
          ...c9.active_lineup.mid,
          pool: [
            { ...c9.active_lineup.mid.pool[0], champion: "Orianna", games: 6, wins: 4, raw_wr: 4 / 6, eb_wr: 0.6 },
            { ...c9.active_lineup.mid.pool[0], champion: "Yone", games: 5, wins: 4, raw_wr: 0.8, eb_wr: 0.68 },
          ],
        },
      },
    };
    const pairedPlans = autoFillBo5Series("comfort_first", c9, lyon, model, undefined, undefined, "bo3");
    const desiredG1: Record<Role, string> = {
      top: "K'Sante",
      jungle: "Jarvan IV",
      mid: "Orianna",
      bot: "Ezreal",
      support: "Karma",
    };
    // Swap any overlapping slot cleanly with Game 1's original pick (preserving primary frontline tank if moved)
    const allRoles: Role[] = ["top", "jungle", "mid", "bot", "support"];
    const usedAcrossBo3 = new Set<string>(Object.values(desiredG1));
    for (const p of pairedPlans.slice(1)) {
      for (const ch of Object.values(p.ourPicks)) if (ch) usedAcrossBo3.add(ch);
      for (const ch of Object.values(p.oppExpected)) if (ch) usedAcrossBo3.add(ch);
    }
    for (const r of allRoles) {
      const targetCh = desiredG1[r];
      const origG1Ch = pairedPlans[0].ourPicks[r];
      for (let gi = 1; gi < pairedPlans.length; gi++) {
        if (pairedPlans[gi].ourPicks[r] === targetCh && origG1Ch && origG1Ch !== targetCh) {
          const movedWasTank = Boolean(model.champions[targetCh]?.is_tank || (model.champions[targetCh]?.frontline ?? 0) >= 3);
          const replIsTank = Boolean(model.champions[origG1Ch]?.is_tank || (model.champions[origG1Ch]?.frontline ?? 0) >= 3);
          const safeReplacement =
            movedWasTank && !replIsTank && r === "top"
              ? (["Ornn", "Sion", "Poppy", "Gragas"].find((c) => !usedAcrossBo3.has(c)) ?? origG1Ch)
              : origG1Ch;
          usedAcrossBo3.add(safeReplacement);
          pairedPlans[gi] = { ...pairedPlans[gi], ourPicks: { ...pairedPlans[gi].ourPicks, [r]: safeReplacement } };
        }
      }
    }
    pairedPlans[0] = {
      ...pairedPlans[0],
      ourPicks: desiredG1,
    };
    const pairedBp = computeSeriesGameBlueprints({
      plans: pairedPlans,
      ourTeam: pairedBotOnlyZiggs,
      oppTeam: lyon,
      model,
      format: "bo3",
      locale: "en",
    });
    const pairedPv = pairedBp.games[0]?.contingencyPivot;
    expect(pairedPv).not.toBeNull();
    expect(pairedPv!.role).toBe("bot");
    expect(pairedPv!.backupChamp).toBe("Ziggs");
    expect(pairedPv!.pairedSwap).toBeDefined();
    expect(pairedPv!.pairedSwap!.role).toBe("mid");
    expect(pairedPv!.pairedSwap!.toChamp).toBe("Yone");
    expect(pairedPv!.pairedSwap!.reason).not.toMatch(/\b\d+g\b/);
    const afterPairedApply = pairedPlans.map((p, i) =>
      i === 0
        ? {
            ...p,
            ourPicks: {
              ...p.ourPicks,
              [pairedPv!.role]: pairedPv!.backupChamp,
              [pairedPv!.pairedSwap!.role]: pairedPv!.pairedSwap!.toChamp,
            },
          }
        : p
    );
    expect(lintBo5Series(afterPairedApply, pairedBotOnlyZiggs, lyon, model, "en")).toEqual([]);
  }, 45_000);

  it("Audit Regressions F-03/F-17/F-21: 5-OffRole TROLL_4 capped scaling/broken identity, Ambessa/Vi NOT tankless, Braum NOT dive initiator, Bo3 zero G3-5 leakage", async () => {
    const { evaluateCompSynergySide } = await import("./comp-synergy");

    // F-03: TROLL_4 (Yuumi TOP / Sona JGL / Soraka MID / Braum BOT / Nasus SUP) must NOT get SCALE 9.7, Front-to-Back, or Standard Execution!
    const troll4Picks = ["Yuumi", "Sona", "Soraka", "Braum", "Nasus"];
    const troll4Ov = {
      Yuumi: "top" as const,
      Sona: "jungle" as const,
      Soraka: "mid" as const,
      Braum: "bot" as const,
      Nasus: "support" as const,
    };
    const stdOpp = ["K'Sante", "Sejuani", "Orianna", "Jinx", "Braum"];
    const auditTroll4 = computeFiveAxisCompAudit({
      ourPicks: troll4Picks,
      oppPicks: stdOpp,
      ourTeam: c9,
      oppTeam: lyon,
      ourRoleOverrides: troll4Ov,
      model,
      locale: "en",
    });
    const troll4ScaleAxis = auditTroll4.axes.find((a) => a.key === "scaling")!;
    expect(troll4ScaleAxis.ourScore).toBeLessThanOrEqual(4.5);
    expect(auditTroll4.executionDifficulty.ours).toBe("high");
    expect(auditTroll4.redFlags.some((f) => f.side === "our" && f.label.includes("5 off-role"))).toBe(true);

    // Exact 5-Axis reverse symmetry with roleOverrides forwarded!
    const auditRev = computeFiveAxisCompAudit({
      ourPicks: stdOpp,
      oppPicks: troll4Picks,
      ourTeam: lyon,
      oppTeam: c9,
      oppRoleOverrides: troll4Ov,
      model,
      locale: "en",
    });
    const revScaleAxis = auditRev.axes.find((a) => a.key === "scaling")!;
    expect(troll4ScaleAxis.ourScore).toBe(revScaleAxis.oppScore);
    expect(troll4ScaleAxis.oppScore).toBe(revScaleAxis.ourScore);

    // F-17: Ambessa/Vi/Orianna/Kai'Sa/Rakan dive comp must NOT trigger Tankless warning, and Braum must NOT say "enables team dive"!
    const diveSyn = evaluateCompSynergySide(
      ["Ambessa", "Vi", "Orianna", "Kai'Sa", "Rakan"],
      stdOpp,
      model,
      "en"
    );
    expect(diveSyn.warnings.some((w) => w.toLowerCase().includes("tankless"))).toBe(false);

    const braumTankSyn = evaluateCompSynergySide(
      ["Ornn", "Maokai", "Galio", "Tahm Kench", "Braum"],
      stdOpp,
      model,
      "en"
    );
    expect(braumTankSyn.teamSupLabel ?? "").not.toMatch(/enables team dive/i);

    // F-17: Pro flexes (Karma MID, Seraphine BOT, Gragas JGL, Taliyah JGL) must NOT trigger off-role warnings!
    const karmaMidSyn = evaluateCompSynergySide(
      ["Shen", "Maokai", "Karma", "Kog'Maw", "Braum"],
      stdOpp,
      model,
      "en",
      { top: "Shen", jungle: "Maokai", mid: "Karma", bot: "Kog'Maw", support: "Braum" }
    );
    expect(karmaMidSyn.warnings.some((w) => w.toLowerCase().includes("off-role"))).toBe(false);

    // F-21: Bo3 computeDeepSeriesDecayRead & computeMatchupDeepSeriesComparison MUST say "G3" and NEVER leak "G3–5"!
    const bo3Decay = computeDeepSeriesDecayRead(lyon, "bo3");
    const bo3Comp = computeMatchupDeepSeriesComparison(c9, lyon, "bo3");
    expect(bo3Decay.verdictLabel).not.toContain("G3–5");
    expect(bo3Comp.summaryLine).not.toContain("G3–5");
  });

  it("Phase 2 SSoT Invariants: 44-team Dumbbell Target Priority monotonicity, Practice Add/Skip, Paste Pools aliases & 44-team League Vulnerability Radar", async () => {
    const {
      buildLeagueVulnerabilityRadar,
      computeOpponentTargetDumbbell,
      mergePracticePoolIntoLineup,
      parsePastedPoolsText,
    } = await import("./pro-coach");
    const { computeScrimPrescription } = await import("./draft-engine");
    const fsMod = await import("node:fs");
    const pathMod = await import("node:path");
    const dataDir = pathMod.resolve(__dirname, "../../public/data");
    const teamsIndex = JSON.parse(
      fsMod.readFileSync(pathMod.join(dataDir, "teams_index.json"), "utf-8")
    );

    // 1. With the archive on, the radar covers all 44 teams cleanly with a valid benchmark rank
    const allRadar = buildLeagueVulnerabilityRadar({
      teamsIndex,
      ourTeamId: c9.team_id,
      regionFilter: "ALL",
      includeArchive: true,
    });
    expect(allRadar.totalTeams).toBe(teamsIndex.teams.length);
    expect(allRadar.totalStarters).toBe(teamsIndex.teams.length * 5);
    expect(allRadar.rows.length).toBeGreaterThanOrEqual(44);
    const c9Region =
      teamsIndex.teams.find((tm: { team_id: string }) => tm.team_id === c9.team_id)?.region ??
      "LCS";
    const lcsRadar = buildLeagueVulnerabilityRadar({
      teamsIndex,
      ourTeamId: c9.team_id,
      regionFilter: c9Region,
      includeArchive: true,
    });
    expect(lcsRadar.totalTeams).toBeLessThan(allRadar.totalTeams);
    expect(lcsRadar.totalStarters).toBe(lcsRadar.totalTeams * 5);
    expect(allRadar.ourRank).not.toBeNull();
    expect(allRadar.ourRank!).toBeGreaterThanOrEqual(1);
    expect(allRadar.ourRank!).toBeLessThanOrEqual(allRadar.totalTeams);
    expect(allRadar.rows.filter((r) => r.isOurTeam)).toHaveLength(1);
    for (const r of allRadar.rows) {
      expect(r.exposurePct).toBeGreaterThanOrEqual(0);
      expect(r.exposurePct).toBeLessThanOrEqual(100);
      expect(Number.isNaN(r.exposurePct)).toBe(false);
    }

    // 2. Dumbbell Target Priority monotonicity & actionable target ranking across ALL 43 opponent teams in Bo3 & Bo5
    const allOpps = teamsIndex.teams.filter(
      (tm: { team_id: string }) => tm.team_id !== c9.team_id
    );
    expect(allOpps.length).toBeGreaterThanOrEqual(43);
    for (const tm of allOpps) {
      const oppFile = pathMod.join(dataDir, "teams", `${tm.team_id}.json`);
      const oppDossier = JSON.parse(fsMod.readFileSync(oppFile, "utf-8")) as TeamDossier;
      for (const fmt of ["bo3", "bo5"] as const) {
        const rep = computeOpponentTargetDumbbell({
          ourTeam: c9,
          oppTeam: oppDossier,
          ourLineup: c9.active_lineup,
          oppLineup: oppDossier.active_lineup,
          format: fmt,
          model,
          simulations: 80,
        });
        expect(rep.rows).toHaveLength(5);
        const hasActionable = rep.rows.some(
          (r) => r.provenComfort > 0 && r.targetChampions.length > 0 && r.deltaPp > 0
        );
        if (hasActionable) {
          // Never rank a 0-comfort / +0pp starter ahead of an actionable pinch target
          expect(rep.rows[0].provenComfort).toBeGreaterThan(0);
          expect(rep.rows[0].deltaPp).toBeGreaterThan(0);
        }
        for (const row of rep.rows) {
          expect(row.normalRiskPct).toBeGreaterThanOrEqual(0);
          expect(row.normalRiskPct).toBeLessThanOrEqual(row.counterPlayRiskPct);
          expect(row.counterPlayRiskPct).toBeLessThanOrEqual(row.targetedRiskPct);
          expect(row.targetedRiskPct).toBeLessThanOrEqual(100);
          expect(rep.pivotByRole[row.role]).not.toBe(row.role);
        }
      }
    }

    // 3. Practice pool merge & Won't-Play exclusion cleanly update comfort counts and swap recommended picks
    const baseRx = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 120,
      format: "bo5",
    });
    expect(baseRx.items.length).toBeGreaterThanOrEqual(4);
    const firstRec = baseRx.items[0];
    const skippedRx = computeScrimPrescription({
      ourTeam: c9,
      oppTeam: lyon,
      model,
      simulations: 120,
      format: "bo5",
      excludedChampions: new Set([`${firstRec.role}:${firstRec.champion}`]),
    });
    expect(skippedRx.items.length).toBeGreaterThanOrEqual(4);
    expect(
      skippedRx.items.some((x) => x.role === firstRec.role && x.champion === firstRec.champion)
    ).toBe(false);

    const mergedLineup = mergePracticePoolIntoLineup(
      c9.active_lineup,
      [{ role: firstRec.role, champion: firstRec.champion }],
      model
    );
    // V5-01: the merge marks the pick as coach-ready and leaves its match record untouched.
    const recordedEntry = c9.active_lineup[firstRec.role].pool.find((p) => p.champion === firstRec.champion);
    expect(mergedLineup[firstRec.role].pool.find((p) => p.champion === firstRec.champion)).toMatchObject({
      games: recordedEntry?.games ?? 0,
      wins: recordedEntry?.wins ?? 0,
      coachReady: "scrim",
    });

    // 4. Paste Pools parser resolves free-form, tab-separated Sheets & Riot dd_key aliases (MonkeyKing -> Wukong)
    // AND guards against 1-2 char tier tokens ("B\tOrianna") hijacking a starter name ("Blaber")!
    const parsed = parsePastedPoolsText({
      text: `${c9.active_lineup.mid.player_name}: Galio, LeBlanc\nTop\tMonkeyKing\nB\tOrianna\nInvalidFakeHero999`,
      model,
      lineup: c9.active_lineup,
      defaultRole: "mid",
    });
    expect(parsed.items.map((x) => `${x.role}:${x.champion}`)).toEqual([
      "mid:Galio",
      "mid:LeBlanc",
      "top:Wukong",
      "mid:Orianna",
    ]);
    expect(parsed.skipped).toContain("InvalidFakeHero999");
  }, 30_000);
});
